import { loggerService } from '@logger'
import { readableContentService } from '@main/services/readableContent'
import { isAbortError } from '@main/utils/error'
import { fetchRemoteText } from '@main/utils/remoteFetch'
import { sanitizeRemoteUrl } from '@main/utils/remoteUrlSafety'
import type { WebSearchResult } from '@shared/data/types/webSearch'

const logger = loggerService.withContext('MainWebSearchContentFetcher')

function buildHeaders(headers?: HeadersInit) {
  const resolvedHeaders = new Headers(headers)

  if (!resolvedHeaders.has('User-Agent')) {
    resolvedHeaders.set(
      'User-Agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    )
  }

  return resolvedHeaders
}

/** Use page-declared image candidates without downloading images or launching a browser. */
export async function extractPageImageCandidates(html: string): Promise<string[]> {
  if (!/og:image|twitter:image/i.test(html)) return []
  const { load } = await import('cheerio')
  const $ = load(html)
  const urls = new Set<string>()
  $(
    'meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"]'
  ).each((_, tag) => {
    if (urls.size >= 3) return
    const raw = $(tag).attr('content')?.trim()
    if (!raw || !/^https:\/\//i.test(raw) || raw.length > 800) return
    try {
      sanitizeRemoteUrl(raw)
      urls.add(raw)
    } catch {
      /* Ignore local or invalid image candidates. */
    }
  })
  return [...urls]
}

export async function fetchWebSearchContent(url: string, httpOptions: RequestInit = {}): Promise<WebSearchResult> {
  try {
    // web_fetch is reachable from untrusted channel input and auto-allowed, so
    // direct main-process fetches must bind the connection to validated DNS results.
    const html = await fetchRemoteText(url, {
      headers: buildHeaders(httpOptions.headers),
      signal: httpOptions.signal ?? undefined,
      maxRedirects: 5
    })

    const article = await readableContentService.extractReadableMarkdown(html, {
      signal: httpOptions.signal ?? undefined
    })

    const images = await extractPageImageCandidates(html)
    httpOptions.signal?.throwIfAborted()
    return {
      title: article.title || url,
      url,
      content: article.content + (images.length ? '\n\nPage image candidates (unverified):\n' + images.join('\n') : ''),
      sourceInput: url
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error
    }

    const normalizedError = error instanceof Error ? error : new Error(String(error))
    logger.error(`Failed to fetch ${url}`, normalizedError)
    throw error
  }
}

/** Fetch content for validated search-result URLs, keeping successes and surfacing aborts/total failure. */
export async function fetchSearchResultContents(
  urls: string[],
  options: {
    query: string
    providerLabel: string
    signal?: AbortSignal
    getFallbackResult?: (url: string, index: number) => WebSearchResult | undefined
  }
): Promise<WebSearchResult[]> {
  const { query, providerLabel, signal, getFallbackResult } = options

  const settledResults = await Promise.allSettled(urls.map((url) => fetchWebSearchContent(url, { signal })))

  const rejectedResults = settledResults.filter((item): item is PromiseRejectedResult => item.status === 'rejected')

  const abortResult = rejectedResults.find((item) => isAbortError(item.reason))

  if (abortResult && signal?.aborted) {
    throw abortResult.reason
  }

  if (rejectedResults.length > 0) {
    logger.warn(`Some ${providerLabel} content fetches failed`, {
      query,
      failedCount: rejectedResults.length,
      totalCount: urls.length
    })
  }

  const fulfilledResults = settledResults.filter(
    (item): item is PromiseFulfilledResult<WebSearchResult> => item.status === 'fulfilled'
  )

  const results = settledResults.flatMap((item, index) => {
    if (item.status === 'fulfilled' && item.value.content.trim().length > 0) {
      return [item.value]
    }

    const fallbackResult = getFallbackResult?.(urls[index], index)
    return fallbackResult ? [fallbackResult] : []
  })

  if ((getFallbackResult ? results.length === 0 : fulfilledResults.length === 0) && rejectedResults.length > 0) {
    throw rejectedResults[0].reason
  }

  return results
}
