import { useNavigate } from '@tanstack/react-router'
import { ExternalLink, RefreshCw, Star } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Input } from '@cherrystudio/ui'
import { useProviders } from '@renderer/hooks/useProvider'
import { ipcApi } from '@renderer/ipc'
import { openExternalWebsite } from '@renderer/services/website'
import {
  BENCHMARK_VERSION,
  benchmarkRecommendable,
  benchmarkSummary,
  type BenchmarkRun
} from '@shared/ai/denarBenchmark'
import {
  emptyMarketSnapshot,
  estimateMarketplaceCost,
  MARKET_DIRECTORY,
  MARKET_SOURCES,
  type MarketDirectoryItem,
  type MarketOffer,
  type MarketSnapshot
} from '@shared/ai/denarProviderMarketplace'
import { ENDPOINT_TYPE } from '@shared/data/types/model'
import type { Provider } from '@shared/data/types/provider'

const control = 'rounded-md border border-input bg-background px-2 py-1 text-sm'
const price = (amount: number | null | undefined) =>
  amount == null ? '—' : '$' + Number(amount.toPrecision(7)).toString()
const clean = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
const PAGE_SIZE = 50

function configuredProvider(id: string, providers: readonly Provider[]) {
  const directory = MARKET_DIRECTORY.find((entry) => entry.id === id)
  return providers.find(
    (p) => p.id === id || p.presetProviderId === id || clean(p.name) === clean(directory?.name ?? id)
  )
}

function readBenchmarks(): BenchmarkRun[] {
  try {
    const records = JSON.parse(localStorage.getItem('denar.api-benchmark.history.v1') ?? '[]')
    return Array.isArray(records)
      ? records.filter((r) => r?.version === BENCHMARK_VERSION && Array.isArray(r.results))
      : []
  } catch {
    return []
  }
}

export default function DenarProviderMarketplace({ query }: { query: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { providers: rawProviders, createProvider, hasLoaded } = useProviders()
  const providers = Array.isArray(rawProviders) ? rawProviders : []
  const [snapshot, setSnapshot] = useState<MarketSnapshot>(emptyMarketSnapshot)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [providerFilter, setProviderFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [capability, setCapability] = useState<'all' | 'tools' | 'reasoning' | 'vision' | 'structured'>('all')
  const [sort, setSort] = useState<'cost' | 'input' | 'output' | 'model' | 'quality'>('cost')
  const [inputs, setInputs] = useState('1')
  const [outputs, setOutputs] = useState('0.1')
  const [page, setPage] = useState(0)
  const [pending, setPending] = useState<MarketDirectoryItem | null>(null)
  const [benchmarks, setBenchmarks] = useState(readBenchmarks)
  const operation = useRef(false)
  const mounted = useRef(true)

  const refresh = useCallback(async (force: boolean) => {
    if (operation.current) return
    operation.current = true
    setBusy(true)
    setError(false)
    try {
      const next = await ipcApi.request('ai.provider.marketplace.refresh', { force })
      if (mounted.current) {
        setSnapshot(next)
        setBenchmarks(readBenchmarks())
      }
    } catch {
      if (mounted.current) setError(true)
    } finally {
      operation.current = false
      if (mounted.current) setBusy(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void ipcApi
      .request('ai.provider.marketplace.get')
      .then((cached) => {
        if (mounted.current) {
          setSnapshot(cached)
          if (cached.auto) void refresh(false)
        }
      })
      .catch(() => {
        if (mounted.current) setError(true)
      })
    return () => {
      mounted.current = false
    }
  }, [refresh])

  useEffect(() => setPage(0), [query, providerFilter, sourceFilter, favoriteOnly, capability, sort, inputs, outputs])

  const providerList = useMemo(() => {
    const list = new Map<string, { id: string; name: string; count: number; directory?: MarketDirectoryItem }>()
    for (const entry of MARKET_DIRECTORY)
      list.set(entry.id, { id: entry.id, name: entry.name, count: 0, directory: entry })
    for (const row of snapshot.offers) {
      const entry = list.get(row.provider) ?? { id: row.provider, name: row.provider, count: 0 }
      entry.count++
      list.set(row.provider, entry)
    }
    return [...list.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [snapshot.offers])

  const inputsValid = inputs.trim() !== '' && Number.isFinite(Number(inputs)) && Number(inputs) >= 0
  const outputsValid = outputs.trim() !== '' && Number.isFinite(Number(outputs)) && Number(outputs) >= 0
  const cost = (row: MarketOffer) =>
    inputsValid && outputsValid ? estimateMarketplaceCost(row, Number(inputs), Number(outputs)) : null
  const benchmarkMap = useMemo(() => {
    const result = new Map<string, BenchmarkRun>()
    for (const run of [...benchmarks].sort((a, b) => b.date.localeCompare(a.date))) {
      if (run.mode !== 'standard' || run.effort !== 'medium' || run.custom || run.cacheHint) continue
      const key = run.model
      if (!result.has(key)) result.set(key, run)
    }
    return result
  }, [benchmarks])
  const benchmark = (row: MarketOffer) => {
    const provider = configuredProvider(row.provider, providers)
    return provider ? benchmarkMap.get(provider.id + '::' + row.model) : undefined
  }
  const score = (row: MarketOffer) => {
    const run = benchmark(row)
    return run?.status === 'completed' ? benchmarkSummary(run).score : null
  }

  const filtered = snapshot.offers.filter((row) => {
    const q = query.trim().toLowerCase()
    return (
      (!providerFilter || row.provider === providerFilter) &&
      (!sourceFilter || row.source === sourceFilter) &&
      (!favoriteOnly || snapshot.favorites.includes(row.provider)) &&
      (capability === 'all' || row[capability] === true) &&
      (!q || [row.provider, row.model, row.name, row.route].join(' ').toLowerCase().includes(q))
    )
  })
  const value = (row: MarketOffer) =>
    sort === 'input'
      ? row.input
      : sort === 'output'
        ? row.output
        : sort === 'quality'
          ? score(row) === null
            ? null
            : -score(row)!
          : cost(row)
  filtered.sort((a, b) =>
    sort === 'model'
      ? a.model.localeCompare(b.model)
      : (value(a) ?? Number.MAX_VALUE) - (value(b) ?? Number.MAX_VALUE) || a.provider.localeCompare(b.provider)
  )
  const maxPage = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1)
  const shownPage = Math.min(page, maxPage)
  const shown = filtered.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE)
  const currentProvider = providerList.find((entry) => entry.id === providerFilter)
  const recommended =
    new Set(filtered.map((row) => row.model)).size === 1
      ? filtered
          .filter((row) => {
            const run = benchmark(row)
            if (!run || row.route || snapshot.sources.find((s) => s.id === row.source)?.status !== 'ok') return false
            return benchmarkRecommendable(run) && cost(row) !== null
          })
          .sort((a, b) => cost(a)! - cost(b)!)[0]
      : undefined

  async function preferences(input: { auto?: boolean; favorite?: string; enabled?: boolean }) {
    try {
      setSnapshot(await ipcApi.request('ai.provider.marketplace.preferences', input))
    } catch {
      setError(true)
    }
  }

  function openProvider(id: string) {
    void navigate({ to: '/settings/provider', search: { id } })
  }
  function configure(id: string) {
    const existing = configuredProvider(id, providers)
    if (existing) return openProvider(existing.id)
    const entry = MARKET_DIRECTORY.find((item) => item.id === id)
    if (entry && 'baseUrl' in entry) setPending(entry)
    else void navigate({ to: '/settings/provider' })
  }
  async function createDraft() {
    if (!pending || !('baseUrl' in pending) || operation.current || !hasLoaded) return
    const existing = configuredProvider(pending.id, providers)
    if (existing) {
      setPending(null)
      return openProvider(existing.id)
    }
    operation.current = true
    setBusy(true)
    try {
      const entry = await createProvider({
        providerId: crypto.randomUUID(),
        name: pending.name,
        defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
        endpointConfigs: { [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: pending.baseUrl } }
      })
      setPending(null)
      openProvider(entry.id)
    } catch {
      setError(true)
    } finally {
      operation.current = false
      setBusy(false)
    }
  }

  const toggleFavorite = (id: string) => void preferences({ favorite: id, enabled: !snapshot.favorites.includes(id) })

  return (
    <section className="flex min-w-0 flex-col gap-4 text-sm" aria-label={t('denar.market.title')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-base">{t('denar.market.title')}</h2>
          <p className="text-muted-foreground text-xs">{t('denar.market.subtitle')}</p>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void refresh(true)}>
          <RefreshCw className="size-4" />
          {t('denar.market.refresh')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
        <span className="font-medium">
          {providerList.length} {t('denar.market.providers')} · {snapshot.offers.length.toLocaleString()}{' '}
          {t('denar.market.offers')}
        </span>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={snapshot.auto}
            onChange={(event) => void preferences({ auto: event.target.checked })}
          />
          {t('denar.market.auto')}
        </label>
        <span className="text-muted-foreground text-xs">
          {snapshot.checked ? new Date(snapshot.checked).toLocaleString() : t('denar.market.not_refreshed')}
        </span>
        {busy && <span role="status">{t('denar.market.refreshing')}</span>}
      </div>
      {error && (
        <p role="alert" className="text-xs">
          {t('denar.market.error')}
        </p>
      )}
      <details open={!snapshot.offers.length}>
        <summary className="cursor-pointer font-medium">{t('denar.market.sources')}</summary>
        <div className="mt-2 grid gap-2 @2xl:grid-cols-2">
          {MARKET_SOURCES.map((source) => {
            const status = snapshot.sources.find((item) => item.id === source.id)
            return (
              <div
                key={source.id}
                className="flex items-center justify-between gap-2 rounded-md border border-border-subtle p-2">
                <div>
                  <p>{source.label}</p>
                  <p className="text-muted-foreground text-xs">
                    {status
                      ? t('denar.market.status.' + status.status) +
                        ' · ' +
                        status.count +
                        ' · ' +
                        new Date(status.checked).toLocaleString()
                      : t('denar.market.not_refreshed')}
                  </p>
                </div>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={source.label}
                  onClick={() => void openExternalWebsite(source.url)}>
                  <ExternalLink className="size-4" />
                </Button>
              </div>
            )
          })}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t('denar.market.source_note')}</p>
      </details>
      <div className="grid gap-2 @2xl:grid-cols-3">
        <label className="flex flex-col gap-1">
          {t('denar.market.provider')}
          <select
            className={control}
            value={providerFilter}
            onChange={(event) => setProviderFilter(event.target.value)}>
            <option value="">{t('denar.market.all')}</option>
            {providerList.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} ({entry.count})
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t('denar.market.source')}
          <select className={control} value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
            <option value="">{t('denar.market.all')}</option>
            {MARKET_SOURCES.map((source) => (
              <option key={source.id} value={source.id}>
                {source.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t('denar.market.capability')}
          <select
            className={control}
            value={capability}
            onChange={(event) => setCapability(event.target.value as typeof capability)}>
            <option value="all">{t('denar.market.all')}</option>
            <option value="tools">Tools</option>
            <option value="reasoning">Reasoning</option>
            <option value="vision">Vision</option>
            <option value="structured">JSON schema</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t('denar.market.input_workload')}
          <Input type="number" min="0" step="any" value={inputs} onChange={(event) => setInputs(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          {t('denar.market.output_workload')}
          <Input
            type="number"
            min="0"
            step="any"
            value={outputs}
            onChange={(event) => setOutputs(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t('denar.market.sort')}
          <select className={control} value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
            <option value="cost">{t('denar.market.cost')}</option>
            <option value="input">Input</option>
            <option value="output">Output</option>
            <option value="quality">{t('denar.market.score')}</option>
            <option value="model">Model</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-1">
        <input type="checkbox" checked={favoriteOnly} onChange={(event) => setFavoriteOnly(event.target.checked)} />
        {t('denar.market.favorites')}
      </label>
      {currentProvider && (
        <div className="flex flex-wrap items-center gap-2 rounded border border-border p-2">
          <span className="font-medium">{currentProvider.name}</span>
          <Button size="sm" variant="ghost" onClick={() => toggleFavorite(currentProvider.id)}>
            <Star className={snapshot.favorites.includes(currentProvider.id) ? 'size-4 fill-current' : 'size-4'} />
            {t('denar.market.favorite')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!hasLoaded || busy}
            onClick={() => configure(currentProvider.id)}>
            {t(configuredProvider(currentProvider.id, providers) ? 'denar.market.benchmark' : 'denar.market.setup')}
          </Button>
          {currentProvider.directory && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void openExternalWebsite(currentProvider.directory!.website)}>
              {t('denar.market.website')}
            </Button>
          )}
        </div>
      )}
      {!providerFilter && (
        <details open={!snapshot.offers.length}>
          <summary className="cursor-pointer font-medium">{t('denar.market.directory')}</summary>
          <div className="mt-2 grid gap-2 @2xl:grid-cols-2">
            {providerList
              .filter(
                (entry) =>
                  entry.directory &&
                  (!query || entry.name.toLowerCase().includes(query.toLowerCase())) &&
                  (!favoriteOnly || snapshot.favorites.includes(entry.id))
              )
              .map((entry) => (
                <article
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-subtle p-2">
                  <div>
                    <button type="button" className="font-medium text-left" onClick={() => setProviderFilter(entry.id)}>
                      {entry.name}
                    </button>
                    <p className="text-xs text-muted-foreground">
                      {entry.directory?.kind} · {entry.count || t('denar.market.unknown_prices')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={entry.name + ' ' + t('denar.market.favorite')}
                      onClick={() => toggleFavorite(entry.id)}>
                      <Star className={snapshot.favorites.includes(entry.id) ? 'size-4 fill-current' : 'size-4'} />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!hasLoaded || busy}
                      onClick={() => configure(entry.id)}>
                      {t(configuredProvider(entry.id, providers) ? 'denar.market.benchmark' : 'denar.market.setup')}
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={entry.name + ' ' + t('denar.market.website')}
                      onClick={() => void openExternalWebsite(entry.directory!.website)}>
                      <ExternalLink className="size-4" />
                    </Button>
                  </div>
                </article>
              ))}
          </div>
        </details>
      )}
      {pending && 'baseUrl' in pending && (
        <div className="flex flex-col gap-2 border border-border rounded-md p-3">
          <p className="font-medium">
            {pending.name}: {t('denar.market.confirm_setup')}
          </p>
          <code className="break-all">{pending.baseUrl}</code>
          <p className="text-xs">{t('denar.market.setup_safety')}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void createDraft()}>
              {t('denar.market.create_draft')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPending(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void openExternalWebsite(pending.docs)}>
              {t('denar.market.docs')}
            </Button>
          </div>
        </div>
      )}
      {recommended && (
        <p className="rounded border border-border p-2 text-xs">
          {t('denar.market.recommended')}: {recommended.provider} · {recommended.model} · {score(recommended)}/100.{' '}
          {t('denar.market.recommendation_note')}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t('denar.market.price_note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left">
              <th className="p-2">Provider / model</th>
              <th>Input</th>
              <th>Output</th>
              <th>Cache read / write</th>
              <th>{t('denar.market.cost')}</th>
              <th>{t('denar.market.score')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id} className="border-t border-border-subtle align-top">
                <td className="p-2">
                  <button
                    type="button"
                    className="text-left font-medium"
                    onClick={() => setProviderFilter(row.provider)}>
                    {row.provider} · {row.model}
                  </button>
                  <p className="text-muted-foreground">
                    {row.source} · {new Date(row.observed).toLocaleDateString()} {row.route ? ' · ' + row.route : ''}
                  </p>
                  <p className="text-muted-foreground">
                    {[
                      row.tools && 'Tools',
                      row.reasoning && 'Reasoning',
                      row.vision && 'Vision',
                      row.structured && 'JSON',
                      row.context !== null && row.context.toLocaleString() + ' context'
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </td>
                <td className="p-1">{price(row.input)}</td>
                <td className="p-1">{price(row.output)}</td>
                <td className="p-1">
                  {price(row.cacheRead)} / {price(row.cacheWrite)}
                </td>
                <td className="p-1">{price(cost(row))}</td>
                <td className="p-1">{score(row) === null ? '—' : score(row) + '/100'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <p className="p-2 text-muted-foreground">{t('denar.market.empty')}</p>}
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={!shownPage} onClick={() => setPage(shownPage - 1)}>
          {t('denar.market.previous')}
        </Button>
        <span className="text-xs">
          {shownPage + 1}/{maxPage + 1} · {filtered.length}
        </span>
        <Button size="sm" variant="outline" disabled={shownPage >= maxPage} onClick={() => setPage(shownPage + 1)}>
          {t('denar.market.next')}
        </Button>
      </div>
      <details>
        <summary className="cursor-pointer font-medium">
          {t('denar.market.history')} ({snapshot.changes.length})
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          {snapshot.changes
            .filter((change) => !favoriteOnly || snapshot.favorites.includes(change.provider))
            .slice(0, 100)
            .map((change, i) => (
              <div key={change.id + '-' + i} className="border-b border-border-subtle pb-1 text-xs">
                <p>
                  {change.provider} · {change.model} · {change.source} · {new Date(change.date).toLocaleString()}
                </p>
                <p>
                  {change.before.map(price).join(' / ')} → {change.after.map(price).join(' / ')}
                </p>
              </div>
            ))}
          {!snapshot.changes.length && <p className="text-muted-foreground text-xs">{t('denar.market.no_changes')}</p>}
        </div>
      </details>
    </section>
  )
}
