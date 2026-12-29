import * as z from 'zod'

export const MARKETPLACE_DAY_MS = 86_400_000
const rate = z.number().finite().nonnegative().nullable()
export const marketOfferSchema = z.object({
  id: z.string().max(600),
  provider: z.string().max(150),
  model: z.string().max(300),
  name: z.string().max(300),
  source: z.string().max(100),
  route: z.string().max(150).optional(),
  input: rate,
  output: rate,
  cacheRead: rate,
  cacheWrite: rate,
  context: z.number().nonnegative().nullable(),
  tools: z.boolean().nullable(),
  reasoning: z.boolean().nullable(),
  vision: z.boolean().nullable(),
  structured: z.boolean().nullable(),
  observed: z.number()
})
export type MarketOffer = z.infer<typeof marketOfferSchema>
export const marketSourceSchema = z.object({
  id: z.string(),
  status: z.enum(['ok', 'failed', 'authorization', 'no_prices']),
  checked: z.number(),
  count: z.number().int().nonnegative()
})
export type MarketSourceStatus = z.infer<typeof marketSourceSchema>
export const marketChangeSchema = z.object({
  id: z.string(),
  provider: z.string(),
  model: z.string(),
  source: z.string(),
  date: z.number(),
  before: z.array(rate).length(4),
  after: z.array(rate).length(4)
})
export type MarketChange = z.infer<typeof marketChangeSchema>
export const marketSnapshotSchema = z.object({
  schema: z.literal(1),
  checked: z.number(),
  auto: z.boolean(),
  favorites: z.array(z.string()).max(1000),
  offers: z.array(marketOfferSchema).max(40000),
  sources: z.array(marketSourceSchema),
  changes: z.array(marketChangeSchema).max(5000),
  alertCount: z.number().int().nonnegative().optional()
})
export type MarketSnapshot = z.infer<typeof marketSnapshotSchema>
export const emptyMarketSnapshot = (): MarketSnapshot => ({
  schema: 1,
  checked: 0,
  auto: true,
  favorites: [],
  offers: [],
  sources: [],
  changes: []
})

export const MARKET_DIRECTORY = [
  {
    id: 'modelflare',
    name: 'Modelflare',
    kind: 'gateway',
    website: 'https://modelflare.dev/pricing',
    docs: 'https://docs.modelflare.dev/quickstart/',
    baseUrl: 'https://modelflare.dev/v1'
  },
  {
    id: 'apiko',
    name: 'APIKO',
    kind: 'gateway',
    website: 'https://apiko.app/',
    docs: 'https://apiko.app/docs/quickstart',
    baseUrl: 'https://api.apiko.app/v1'
  },
  {
    id: 'apione',
    name: 'APIONE',
    kind: 'gateway',
    website: 'https://apione.ai/',
    docs: 'https://apione.ai/docs/en/api/endpoints',
    baseUrl: 'https://api.apione.ai/v1'
  },
  {
    id: 'xcli',
    name: 'Xcli',
    kind: 'gateway',
    website: 'https://xcli.si/pricing',
    docs: 'https://xcli.si/docs',
    baseUrl: 'https://jp.xcli.si/v1'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'gateway',
    website: 'https://openrouter.ai/models',
    docs: 'https://openrouter.ai/docs',
    baseUrl: 'https://openrouter.ai/api/v1'
  },
  {
    id: 'deepinfra',
    name: 'DeepInfra',
    kind: 'inference',
    website: 'https://deepinfra.com/',
    docs: 'https://deepinfra.com/docs'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'official',
    website: 'https://openai.com/api/pricing/',
    docs: 'https://platform.openai.com/docs'
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    kind: 'official',
    website: 'https://www.anthropic.com/pricing',
    docs: 'https://docs.anthropic.com/'
  },
  {
    id: 'google',
    name: 'Google',
    kind: 'official',
    website: 'https://ai.google.dev/gemini-api/docs/pricing',
    docs: 'https://ai.google.dev/gemini-api/docs'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'official',
    website: 'https://api-docs.deepseek.com/quick_start/pricing',
    docs: 'https://api-docs.deepseek.com/'
  },
  { id: 'groq', name: 'Groq', kind: 'inference', website: 'https://groq.com/', docs: 'https://console.groq.com/docs' },
  {
    id: 'togetherai',
    name: 'Together AI',
    kind: 'inference',
    website: 'https://www.together.ai/',
    docs: 'https://docs.together.ai/'
  },
  {
    id: 'mistral',
    name: 'Mistral',
    kind: 'official',
    website: 'https://mistral.ai/',
    docs: 'https://docs.mistral.ai/'
  },
  { id: 'xai', name: 'xAI', kind: 'official', website: 'https://x.ai/', docs: 'https://docs.x.ai/' },
  {
    id: 'fireworks-ai',
    name: 'Fireworks AI',
    kind: 'inference',
    website: 'https://fireworks.ai/',
    docs: 'https://docs.fireworks.ai/'
  }
] as const
export type MarketDirectoryItem = (typeof MARKET_DIRECTORY)[number]

export const MARKET_SOURCES = [
  {
    id: 'models.dev',
    label: 'Models.dev',
    url: 'https://models.dev/api.json',
    license: 'https://github.com/anomalyco/models.dev/blob/dev/LICENSE'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/models',
    license: 'https://openrouter.ai/docs/api_reference/models'
  },
  {
    id: 'litellm',
    label: 'LiteLLM',
    url: 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json',
    license: 'https://github.com/BerriAI/litellm/blob/main/LICENSE'
  },
  { id: 'modelflare', label: 'Modelflare pricing', url: 'https://modelflare.dev/pricing/gpt-6.2-sol?tokenUnit=M' },
  { id: 'apiko', label: 'APIKO public site', url: 'https://apiko.app/models/gpt-6.2-sol' },
  { id: 'apione', label: 'APIONE public site', url: 'https://apione.ai/en/models' },
  { id: 'xcli', label: 'Xcli pricing', url: 'https://xcli.si/pricing' }
] as const

export function estimateMarketplaceCost(
  offer: MarketOffer,
  inputMillions: number,
  outputMillions: number
): number | null {
  return offer.input === null || offer.output === null
    ? null
    : offer.input * inputMillions + offer.output * outputMillions
}

export const marketRates = (offer: MarketOffer) => [offer.input, offer.output, offer.cacheRead, offer.cacheWrite]
export function mergeMarketRefresh(
  previous: MarketSnapshot,
  refreshed: MarketOffer[],
  sources: MarketSourceStatus[],
  now: number
): MarketSnapshot {
  const replaced = new Set(sources.filter((s) => s.status === 'ok').map((s) => s.id))
  const map = new Map(previous.offers.filter((offer) => !replaced.has(offer.source)).map((offer) => [offer.id, offer]))
  const prior = new Map(previous.offers.map((offer) => [offer.id, offer]))
  const changes: MarketChange[] = []
  for (const offer of refreshed) {
    const old = prior.get(offer.id)
    if (old && JSON.stringify(marketRates(old)) !== JSON.stringify(marketRates(offer))) {
      changes.push({
        id: offer.id,
        provider: offer.provider,
        model: offer.model,
        source: offer.source,
        date: now,
        before: marketRates(old),
        after: marketRates(offer)
      })
    }
    map.set(offer.id, offer)
  }
  const alertCount = changes.filter((item) => previous.favorites.includes(item.provider)).length
  return {
    ...previous,
    checked: now,
    offers: [...map.values()].slice(0, 40000),
    sources,
    changes: [...changes, ...previous.changes].slice(0, 5000),
    alertCount
  }
}
