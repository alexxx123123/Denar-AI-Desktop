import { readFile, rename, writeFile } from 'node:fs/promises'

import { load } from 'cheerio'

import { application } from '@application'
import { fetchRemoteText } from '@main/utils/remoteFetch'
import {
  emptyMarketSnapshot,
  MARKETPLACE_DAY_MS,
  MARKET_SOURCES,
  marketOfferSchema,
  marketSnapshotSchema,
  mergeMarketRefresh,
  type MarketOffer,
  type MarketSnapshot,
  type MarketSourceStatus
} from '@shared/ai/denarProviderMarketplace'

type Dict = Record<string, unknown>
const dict = (value: unknown): Dict =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {}
const str = (value: unknown, fallback = '') => (typeof value === 'string' ? value.slice(0, 300) : fallback)
const nonnegative = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
function dollarsPerMillion(value: unknown): number | null {
  if (typeof value === 'string' && /^\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value)) value = Number(value)
  const valid = nonnegative(value)
  return valid === null || !Number.isFinite(valid * 1e6) ? null : valid * 1e6
}
function offer(
  source: string,
  provider: string,
  model: string,
  observed: number,
  fields: Partial<MarketOffer>
): MarketOffer | undefined {
  if (!provider || !model || model.includes('*')) return
  const parsed = marketOfferSchema.safeParse({
    id: JSON.stringify([source, provider, model, fields.route ?? '']),
    provider,
    model,
    name: model,
    source,
    input: null,
    output: null,
    cacheRead: null,
    cacheWrite: null,
    context: null,
    tools: null,
    reasoning: null,
    vision: null,
    structured: null,
    observed,
    ...fields
  })
  return parsed.success ? parsed.data : undefined
}

export function parseMarketCatalog(source: string, data: unknown, observed: number): MarketOffer[] {
  const rows: MarketOffer[] = []
  const add = (row: MarketOffer | undefined) => {
    if (row && rows.length < 20000) rows.push(row)
  }
  if (source === 'models.dev') {
    for (const [provider, raw] of Object.entries(dict(data))) {
      for (const [model, value] of Object.entries(dict(dict(raw).models))) {
        const m = dict(value),
          cost = dict(m.cost),
          modalities = dict(m.modalities)
        const outputs = arr(modalities.output)
        if (outputs.length && !outputs.includes('text')) continue
        add(
          offer(source, provider, model, observed, {
            name: str(m.name, model),
            input: nonnegative(cost.input),
            output: nonnegative(cost.output),
            cacheRead: nonnegative(cost.cache_read),
            cacheWrite: nonnegative(cost.cache_write),
            context: nonnegative(dict(m.limit).context),
            tools: bool(m.tool_call),
            reasoning: bool(m.reasoning),
            vision: Array.isArray(modalities.input) ? arr(modalities.input).includes('image') : null,
            structured: bool(m.structured_output)
          })
        )
      }
    }
  } else if (source === 'openrouter') {
    for (const entry of arr(dict(data).data)) {
      const m = dict(entry),
        pricing = dict(m.pricing),
        architecture = dict(m.architecture),
        supported = arr(m.supported_parameters)
      const outputs = arr(architecture.output_modalities)
      if (outputs.length && !outputs.includes('text')) continue
      add(
        offer(source, 'openrouter', str(m.id), observed, {
          name: str(m.name, str(m.id)),
          input: dollarsPerMillion(pricing.prompt),
          output: dollarsPerMillion(pricing.completion),
          cacheRead: dollarsPerMillion(pricing.input_cache_read),
          cacheWrite: dollarsPerMillion(pricing.input_cache_write),
          context: nonnegative(m.context_length),
          tools: Array.isArray(m.supported_parameters) ? supported.includes('tools') : null,
          reasoning: Array.isArray(m.supported_parameters)
            ? supported.includes('reasoning') || supported.includes('include_reasoning')
            : null,
          vision: Array.isArray(architecture.input_modalities)
            ? arr(architecture.input_modalities).includes('image')
            : null,
          structured: Array.isArray(m.supported_parameters) ? supported.includes('structured_outputs') : null
        })
      )
    }
  } else if (source === 'litellm') {
    for (const [id, value] of Object.entries(dict(data))) {
      const m = dict(value),
        provider = str(m.litellm_provider)
      if (id === 'sample_spec' || (m.mode && m.mode !== 'chat' && m.mode !== 'completion')) continue
      const model = id.startsWith(provider + '/') ? id.slice(provider.length + 1) : id
      add(
        offer(source, provider, model, observed, {
          input: dollarsPerMillion(m.input_cost_per_token),
          output: dollarsPerMillion(m.output_cost_per_token),
          cacheRead: dollarsPerMillion(m.cache_read_input_token_cost),
          cacheWrite: dollarsPerMillion(m.cache_creation_input_token_cost),
          context: nonnegative(m.max_input_tokens),
          tools: bool(m.supports_function_calling),
          reasoning: bool(m.supports_reasoning),
          vision: bool(m.supports_vision),
          structured: bool(m.supports_response_schema)
        })
      )
    }
  }
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}

// Only accept explicit USD per-million token table cells, never infer a route or discount from marketing copy.
export function parsePublicPriceTable(source: string, html: string, observed: number): MarketOffer[] {
  if (source !== 'modelflare' && source !== 'xcli') return []
  const $ = load(html)
  const rows: MarketOffer[] = []
  const groups = new Map<string, MarketOffer>()
  $('table').each((_, table) => {
    const headers = $(table)
      .find('tr')
      .first()
      .find('th,td')
      .map((_, cell) => $(cell).text().trim().toLowerCase())
      .get()
    if (source === 'modelflare' && ['group', 'item', 'conditions', 'unit', 'price'].every((h) => headers.includes(h))) {
      $(table)
        .find('tr')
        .slice(1)
        .each((_, tr) => {
          const cells = $(tr)
            .find('td')
            .map((_, cell) => $(cell).text().trim())
            .get()
          const value = (header: string) => cells[headers.indexOf(header)] ?? ''
          if (!/^per\s+1m\s+tokens$/i.test(value('unit'))) return
          const match = /^USD\s+(\d+(?:\.\d+)?)$/i.exec(value('price'))
          const route = [value('group'), value('conditions')].filter(Boolean).join(' · ').slice(0, 150)
          if (!match || !route) return
          const key = route
          const row = groups.get(key) ?? offer(source, source, 'gpt-6.2-sol', observed, { route })
          if (!row) return
          const price = Number(match[1])
          const rateFields: Record<string, 'input' | 'output' | 'cacheRead' | 'cacheWrite'> = {
            input: 'input',
            output: 'output',
            'cache read': 'cacheRead',
            'cache write': 'cacheWrite'
          }
          const field = rateFields[value('item').toLowerCase()]
          if (field) row[field] = price
          groups.set(key, row)
        })
    }
    if (
      source === 'xcli' &&
      headers.includes('model id') &&
      headers.includes('input price') &&
      headers.includes('output price')
    ) {
      $(table)
        .find('tr')
        .slice(1)
        .each((_, tr) => {
          const cells = $(tr).find('td')
          const modelCell = cells.eq(headers.indexOf('model id'))
          const model = modelCell.find('code').first().text().trim()
          if (!model || !/^[a-zA-Z0-9._:/-]+$/.test(model)) return
          const read = (header: string) => {
            const index = headers.indexOf(header)
            if (index < 0) return null
            const match = /^\s*\$(\d+(?:\.\d+)?)\s*\/\s*1M\s*tokens\b/i.exec(cells.eq(index).text())
            return match ? Number(match[1]) : null
          }
          const input = read('input price'),
            output = read('output price')
          if (input === null || output === null) return
          const row = offer(source, source, model, observed, {
            input,
            output,
            cacheRead: read('cache read'),
            cacheWrite: read('cache write'),
            route: 'Displayed group (confirm actual key route)'
          })
          if (row) rows.push(row)
        })
    }
  })
  // Conflicting prices for an identical unresolved Xcli route are not comparable.
  const unique = new Map<string, MarketOffer>()
  const conflicting = new Set<string>()
  for (const row of [...groups.values(), ...rows]) {
    if (row.input === null || row.output === null) continue
    const prior = unique.get(row.id)
    if (prior && (prior.input !== row.input || prior.output !== row.output)) conflicting.add(row.id)
    unique.set(row.id, row)
  }
  return [...unique.values()].filter((row) => !conflicting.has(row.id))
}

let state: MarketSnapshot | undefined
let initialization: Promise<MarketSnapshot> | undefined
let active: Promise<MarketSnapshot> | undefined
let writes = Promise.resolve()
const file = () => application.getPath('app.userdata', 'denar-api-marketplace-v1.json')
export async function getProviderMarketplace(): Promise<MarketSnapshot> {
  if (state) return state
  initialization ??= (async () => {
    try {
      const loaded = marketSnapshotSchema.safeParse(JSON.parse(await readFile(file(), 'utf8')))
      return (state = loaded.success ? loaded.data : emptyMarketSnapshot())
    } catch {
      return (state = emptyMarketSnapshot())
    }
  })()
  return initialization
}
async function persist(snapshot: MarketSnapshot): Promise<MarketSnapshot> {
  const json = JSON.stringify(snapshot)
  state = snapshot
  const pending = writes
    .catch(() => undefined)
    .then(async () => {
      const path = file()
      await writeFile(path + '.tmp', json, { mode: 0o600 })
      await rename(path + '.tmp', path)
    })
  writes = pending
  await pending
  return snapshot
}
export async function setProviderMarketplacePreferences(input: {
  auto?: boolean
  favorite?: string
  enabled?: boolean
}): Promise<MarketSnapshot> {
  const current = await getProviderMarketplace()
  const favorites = new Set(current.favorites)
  if (input.favorite) input.enabled ? favorites.add(input.favorite) : favorites.delete(input.favorite)
  return persist({
    ...current,
    auto: input.auto ?? current.auto,
    favorites: [...favorites].slice(0, 1000),
    alertCount: 0
  })
}

async function fetchSource(
  source: (typeof MARKET_SOURCES)[number],
  now: number
): Promise<{ rows: MarketOffer[]; status: MarketSourceStatus }> {
  try {
    const json = ['models.dev', 'openrouter', 'litellm'].includes(source.id)
    const raw = await fetchRemoteText(source.url, {
      method: 'GET',
      headers: { Accept: json ? 'application/json' : 'text/html' },
      allowPrivateNetwork: false,
      maxRedirects: 0,
      timeoutMs: 20000,
      maxBytes: json ? 24 * 1024 * 1024 : 3 * 1024 * 1024
    })
    const rows = json ? parseMarketCatalog(source.id, JSON.parse(raw), now) : parsePublicPriceTable(source.id, raw, now)
    return {
      rows,
      status: { id: source.id, status: rows.length ? 'ok' : 'no_prices', checked: now, count: rows.length }
    }
  } catch (error) {
    const authorization = error instanceof Error && /HTTP error: (401|403)\b/.test(error.message)
    return {
      rows: [],
      status: { id: source.id, status: authorization ? 'authorization' : 'failed', checked: now, count: 0 }
    }
  }
}

export async function refreshProviderMarketplace(force = false): Promise<MarketSnapshot> {
  const current = await getProviderMarketplace()
  if (active) return active
  const now = Date.now()
  if (
    (!force && (!current.auto || now - current.checked < MARKETPLACE_DAY_MS)) ||
    (force && now - current.checked < 60000)
  )
    return { ...current, alertCount: 0 }
  active = (async () => {
    const results: Awaited<ReturnType<typeof fetchSource>>[] = []
    // Bound concurrency and never pass credentials, user prompts or arbitrary URLs.
    for (let i = 0; i < MARKET_SOURCES.length; i += 3) {
      results.push(...(await Promise.all(MARKET_SOURCES.slice(i, i + 3).map((source) => fetchSource(source, now)))))
    }
    const latest = await getProviderMarketplace()
    const next = mergeMarketRefresh(
      latest,
      results.flatMap((r) => r.rows),
      results.map((r) => r.status),
      now
    )
    return persist(next)
  })()
  try {
    return await active
  } finally {
    active = undefined
  }
}
