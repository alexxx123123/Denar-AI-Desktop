/**
 * Web search / fetch core — runtime-agnostic.
 *
 * Single source of truth for "look something up on the web" shared by the
 * AI-SDK builtin tools (`web_search` / `web_fetch`) and the Claude Code
 * in-process MCP bridge. Both runtimes are thin formatters over these
 * functions; the provider is resolved inside `WebSearchService` from the
 * user's configured default for each capability.
 *
 * Never throws on lookup failure: a failed lookup returns a structured error
 * so callers can distinguish transient failures from failures that cannot
 * succeed without a configuration change. A cancellation (aborted signal) is
 * the exception — it rethrows so it propagates as the cancellation it is.
 */

import * as z from 'zod'

import { loggerService } from '@logger'
import { citeId, newCitePrefix } from '@main/ai/utils/citationIds'
import {
  isPermanentWebSearchConfigError,
  type WebSearchConfigErrorCode,
  webSearchService
} from '@main/services/webSearch'
import { isAbortError } from '@main/utils/error'
import type { WebSearchOutput } from '@shared/ai/builtinTools'
import type { WebSearchResponse } from '@shared/data/types/webSearch'

const logger = loggerService.withContext('WebLookup')

export const WEB_SEARCH_TITLE = 'Search the web'
export const WEB_SEARCH_DESCRIPTION = `Search the web for current or uncertain facts. Batch independent queries in additionalQueries; use existing evidence before repeating a search. Cite with [cite:id].`

export const WEB_FETCH_TITLE = 'Fetch web pages'
export const WEB_FETCH_DESCRIPTION = `Fetch readable text from known URLs. Use after web_search when snippets are insufficient; cite with [cite:id].`

/**
 * A failed lookup must be distinguishable from "ran fine, found nothing": both
 * would otherwise be `[]`. Success returns the results array (matching
 * `webSearchOutputSchema`); failure returns `{ error }`.
 */
export const webLookupErrorSchema = z.object({
  error: z.string(),
  retryable: z.boolean().optional(),
  terminal: z.literal(true).optional(),
  browserFallback: z.literal(true).optional(),
  userMessage: z.string().optional(),
  i18nKey: z.string().optional()
})
export type WebLookupError = z.infer<typeof webLookupErrorSchema>
export type WebLookupResult = WebSearchOutput | WebLookupError

/** Transient failure (network/provider hiccup) — a retry can succeed. Covers web_search and web_fetch. */
export const WEB_LOOKUP_ERROR_NOTE = 'Web lookup failed (network/provider error); retry or inform the user.'

/**
 * Permanent failure: no usable web-search provider for the requested capability. Retrying can never
 * succeed, so the note must steer away from a retry loop.
 */
export const WEB_PROVIDER_NOT_CONFIGURED_NOTE =
  'No usable web search provider for this capability (none configured, or the configured one does not support it). Tell the user to configure one in Settings (Web Search); do not retry — it cannot succeed until then.'

export const WEB_PROVIDER_CONFIGURATION_ERROR_NOTE =
  'The configured web search provider has a missing API key or a missing/invalid API host. Tell the user to fix it in Settings (Web Search); do not retry — it cannot succeed until then.'

/** Keep the model-facing guidance generic while the internal classifier handles Fake-IP details. */
export const WEB_NETWORK_ERROR_NOTE =
  'Web access failed because of the current network environment. Tell the user to check their network connection and try again; do not retry automatically or provide configuration-specific guidance.'

const WEB_NETWORK_ERROR_MESSAGE = 'Web access failed. Check your network connection and try again.'
const WEB_PROVIDER_NOT_CONFIGURED_MESSAGE =
  'Web search is unavailable because no compatible provider is configured. Configure one in Settings → Web Search, then try again.'
const WEB_API_KEY_MISSING_MESSAGE =
  'Web search is unavailable because the configured provider is missing an API key. Add one in Settings → Web Search, then try again.'
const WEB_API_HOST_MISSING_MESSAGE =
  'Web search is unavailable because the configured provider is missing an API host. Add one in Settings → Web Search, then try again.'
const WEB_API_HOST_INVALID_MESSAGE =
  "Web search is unavailable because the configured provider's API host is invalid. Enter a valid HTTP(S) URL in Settings → Web Search, then try again."

const WEB_CONFIG_ERROR_PRESENTATION: Record<WebSearchConfigErrorCode, { userMessage: string; i18nKey: string }> = {
  provider_not_configured: {
    userMessage: WEB_PROVIDER_NOT_CONFIGURED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable'
  },
  provider_unknown: {
    userMessage: WEB_PROVIDER_NOT_CONFIGURED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable'
  },
  capability_unsupported: {
    userMessage: WEB_PROVIDER_NOT_CONFIGURED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable'
  },
  api_key_missing: {
    userMessage: WEB_API_KEY_MISSING_MESSAGE,
    i18nKey: 'web_search_api_key_missing'
  },
  api_host_missing: {
    userMessage: WEB_API_HOST_MISSING_MESSAGE,
    i18nKey: 'web_search_api_host_missing'
  },
  api_host_invalid: {
    userMessage: WEB_API_HOST_INVALID_MESSAGE,
    i18nKey: 'web_search_api_host_invalid'
  }
}

/** Clash Fake-IP addresses use the RFC 2544 benchmarking range (198.18.0.0/15). */
function isProxyFakeIpError(message: string): boolean {
  return (
    /Unsafe remote url: DNS resolved to local or private address/i.test(message) &&
    /\b198\.(?:18|19)\.(?:\d{1,3})\.(?:\d{1,3})\b/.test(message)
  )
}

function classifyWebLookupError(error: unknown): WebLookupError {
  const message = error instanceof Error ? error.message : String(error)

  if (isPermanentWebSearchConfigError(error)) {
    const presentation = WEB_CONFIG_ERROR_PRESENTATION[error.code]
    return {
      error: message,
      retryable: false,
      terminal: true,
      ...presentation
    }
  }

  if (isProxyFakeIpError(message)) {
    return {
      error: WEB_NETWORK_ERROR_MESSAGE,
      retryable: false,
      terminal: true,
      userMessage: WEB_NETWORK_ERROR_MESSAGE,
      i18nKey: 'web_lookup_network_error'
    }
  }

  return { error: message, retryable: true }
}

/** Only configuration failures can use an already-enabled browser alternative.
 * Never turn network/private-address safety failures into a browser bypass.
 */
export function allowBrowserLookupFallback(output: WebLookupResult, browserAvailable = false): WebLookupResult {
  if (
    browserAvailable &&
    !Array.isArray(output) &&
    output.terminal === true &&
    output.i18nKey?.startsWith('web_search_')
  ) {
    const error = { ...output, browserFallback: true as const }
    delete error.terminal
    return error
  }
  return output
}

/** Branch the model-facing note: permanent failures must not trigger a retry loop. */
function webLookupNote(error: WebLookupError): string {
  if (error.browserFallback) {
    return 'The configured search/fetch provider is unavailable. Do not retry that provider. If current facts are required, use the already-enabled browser for a reputable public source with targeted reads. Do not accept optional tracking cookies or guess missing facts. If that also fails, explain the limitation.'
  }
  if (error.i18nKey === 'web_lookup_network_error' || isProxyFakeIpError(error.error)) {
    return WEB_NETWORK_ERROR_NOTE
  }
  if (error.i18nKey === 'web_search_provider_unavailable') {
    return WEB_PROVIDER_NOT_CONFIGURED_NOTE
  }
  if (
    error.i18nKey === 'web_search_api_key_missing' ||
    error.i18nKey === 'web_search_api_host_missing' ||
    error.i18nKey === 'web_search_api_host_invalid'
  ) {
    return WEB_PROVIDER_CONFIGURATION_ERROR_NOTE
  }
  return WEB_LOOKUP_ERROR_NOTE
}

export function isWebLookupError(output: WebLookupResult): output is WebLookupError {
  // Success is always the results array; the error object is the only non-array shape. (A non-strict
  // zod object-parse would misclassify a future object-shaped success that happened to carry `error`.)
  return !Array.isArray(output)
}

/** Shared model-output projection: an error renders the matching note; results pass through as json. */
export function webLookupModelOutput(
  output: WebLookupResult
): { type: 'text'; value: string } | { type: 'json'; value: WebSearchOutput } {
  if (isWebLookupError(output)) {
    return { type: 'text', value: webLookupNote(output) }
  }
  return { type: 'json', value: output }
}

function mapResponse(response: WebSearchResponse): WebSearchOutput {
  const prefix = newCitePrefix()
  return response.results.map((result, index) => {
    // Partial batches lose positional alignment. Record the request slot without copying a signed URL.
    const sourceUrlIndex =
      response.capability === 'fetchUrls' && result.sourceInput !== result.url
        ? response.inputs.indexOf(result.sourceInput)
        : -1
    return {
      id: citeId(prefix, index),
      ...(response.providerId && !response.providerIds?.length && { webProviderId: response.providerId }),
      ...(sourceUrlIndex >= 0 && { sourceUrlIndex }),
      title: result.title,
      url: result.url,
      content: result.content
    }
  })
}

/** Keep only concise excerpts in the model-facing search result, preserving every citation and image hint. */
export function compactSearchModelOutput(output: WebLookupResult): ReturnType<typeof webLookupModelOutput> {
  return compactLookupOutput(output, 1800, 12_000, 'Fetch this URL for more detail.')
}

/** Preserve full single-page reads; cap only multi-page batches, without changing recorded evidence. */
export function compactFetchModelOutput(output: WebLookupResult): ReturnType<typeof webLookupModelOutput> {
  if (isWebLookupError(output) || output.length < 2) return webLookupModelOutput(output)
  return compactLookupOutput(output, 12_000, 32_000, 'Fetch this URL individually for the full text.')
}

function compactLookupOutput(
  output: WebLookupResult,
  cap: number,
  batch: number,
  instruction: string
): ReturnType<typeof webLookupModelOutput> {
  if (isWebLookupError(output) || !output.length) return webLookupModelOutput(output)
  const perResult = Math.min(cap, Math.max(100, Math.floor(batch / output.length)))
  return webLookupModelOutput(
    output.map((item) => {
      if (item.content.length <= perResult) return item
      const marker = '\n[Excerpt shortened. ' + instruction + ']'
      const imageSection =
        item.content.match(/\n\nPage image candidates \(unverified\):[^\n]*(?:\n[^\n]+){0,3}$/)?.[0] ?? ''
      const imageHint = imageSection.length <= Math.min(1000, perResult - marker.length) ? imageSection : ''
      return {
        ...item,
        content: item.content.slice(0, Math.max(0, perResult - marker.length - imageHint.length)) + marker + imageHint
      }
    })
  )
}

// Cache exact successful lookups only within the same request signal. No cross-chat or account cache.
const searchCache = new WeakMap<AbortSignal, Map<string, Promise<WebLookupResult>>>()

export async function searchWeb(query: string | readonly string[], signal?: AbortSignal): Promise<WebLookupResult> {
  const keywords = [
    ...new Set((typeof query === 'string' ? [query] : query).map((value) => value.trim()).filter(Boolean))
  ]
  signal?.throwIfAborted()
  if (!signal) return runSearchWeb(keywords, signal)
  let cache = searchCache.get(signal)
  if (!cache) {
    cache = new Map()
    searchCache.set(signal, cache)
  }
  const key = JSON.stringify(keywords)
  const existing = cache.get(key)
  if (existing) return existing
  if (cache.size >= 24) return runSearchWeb(keywords, signal)
  const pending = runSearchWeb(keywords, signal)
  cache.set(key, pending)
  try {
    const result = await pending
    if (isWebLookupError(result) || result.length === 0) cache.delete(key)
    return result
  } catch (error) {
    cache.delete(key)
    throw error
  }
}

async function runSearchWeb(keywords: string[], signal?: AbortSignal): Promise<WebLookupResult> {
  try {
    const response = await webSearchService.searchKeywords({ keywords }, { signal })
    return mapResponse(response)
  } catch (error) {
    // A cancellation isn't a provider failure — rethrow so it propagates instead of looking like a
    // retryable error that keeps the tool loop running after the request was already aborted.
    if (signal?.aborted || isAbortError(error)) throw error
    logger.error('webSearchService.searchKeywords failed', error as Error, { keywords })
    return classifyWebLookupError(error)
  }
}

export async function fetchWeb(urls: string[], signal?: AbortSignal): Promise<WebLookupResult> {
  try {
    const response = await webSearchService.fetchUrls({ urls }, { signal })
    return mapResponse(response)
  } catch (error) {
    // A cancellation isn't a provider failure — rethrow so it propagates instead of looking like a
    // retryable error that keeps the tool loop running after the request was already aborted.
    if (signal?.aborted || isAbortError(error)) throw error
    logger.error('webSearchService.fetchUrls failed', error as Error, { urls })
    return classifyWebLookupError(error)
  }
}
