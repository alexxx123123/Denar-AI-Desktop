import type { RuntimeModelPricing } from '@shared/data/types/model'

/** A model name is not evidence of a reseller's price. Match the actual HTTPS host, never a display name. */
export function usesApikoEndpoint(configs: Record<string, { baseUrl?: string } | undefined> | undefined): boolean {
  return Object.values(configs ?? {}).some((config) => {
    try {
      const url = new URL(config?.baseUrl ?? '')
      return url.protocol === 'https:' && url.hostname === 'api.apiko.app'
    } catch {
      return false
    }
  })
}

/**
 * Published APIKO standard GPT-6.2 Sol rates, verified 2026-12-26:
 * https://apiko.app/models/gpt-6.2-sol
 * Only exact model / HTTPS provider routes. Not an invoice or an identity claim.
 * Cached short-context rate is 5% of input ($0.005625; site rounds it).
 * Unknown endpoints/models remain unpriced; user overrides take precedence.
 */
export function getApikoPublishedPricing(
  configs: Record<string, { baseUrl?: string } | undefined> | undefined,
  apiModelId: string
): RuntimeModelPricing | undefined {
  const urls = Object.values(configs ?? {}).filter((config) => config?.baseUrl?.trim())
  if (apiModelId !== 'gpt-6.2-sol' || !urls.length || !urls.every((config) => usesApikoEndpoint({ endpoint: config })))
    return undefined
  const usd = (perMillionTokens: number) => ({ perMillionTokens, currency: 'USD' as const })
  return {
    input: usd(0.1125),
    output: usd(0.5625),
    cacheRead: usd(0.005625),
    inputTokenTiers: [
      {
        minInputTokens: 272001,
        input: usd(0.198),
        output: usd(0.7425),
        cacheRead: usd(0.0099)
      }
    ]
  }
}
