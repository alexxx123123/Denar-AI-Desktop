import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchRemoteTextMock = vi.hoisted(() => vi.fn())
const extractReadableMarkdownMock = vi.hoisted(() => vi.fn())

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    })
  }
}))

vi.mock('@main/utils/remoteFetch', () => ({
  fetchRemoteText: fetchRemoteTextMock
}))

vi.mock('@main/services/readableContent', () => ({
  readableContentService: { extractReadableMarkdown: extractReadableMarkdownMock }
}))

import { fetchWebSearchContent } from '../fetchContent'

describe('fetchWebSearchContent', () => {
  beforeEach(() => {
    fetchRemoteTextMock.mockReset()
    extractReadableMarkdownMock.mockReset()
    extractReadableMarkdownMock.mockResolvedValue({ title: '', content: '' })
  })

  it('normalizes empty readability output to an empty string', async () => {
    fetchRemoteTextMock.mockResolvedValue('<html><body><div></div></body></html>')

    const result = await fetchWebSearchContent('https://example.com/article')

    expect(result).toEqual({
      title: 'https://example.com/article',
      url: 'https://example.com/article',
      content: '',
      sourceInput: 'https://example.com/article'
    })
  })

  it('parses fetched HTML in the shared worker and passes through the abort signal', async () => {
    const html = '<html><body><article><p>hello</p></article></body></html>'
    const controller = new AbortController()
    fetchRemoteTextMock.mockResolvedValue(html)
    extractReadableMarkdownMock.mockResolvedValue({ title: 'Worker title', content: 'hello' })

    const result = await fetchWebSearchContent('https://example.com/article', { signal: controller.signal })

    expect(extractReadableMarkdownMock).toHaveBeenCalledWith(html, { signal: controller.signal })
    expect(result.title).toBe('Worker title')
    expect(result.content).toBe('hello')
  })

  it('follows a redirect instead of dropping the search result', async () => {
    // Mirrors fetchRemoteText: hops are opt-in, and 0 turns any 3xx into an error.
    fetchRemoteTextMock.mockImplementation(async (_url: string, options: { maxRedirects?: number }) => {
      if (!options.maxRedirects) throw new Error('HTTP error: 301')
      return '<html><body><article><p>hello</p></article></body></html>'
    })
    extractReadableMarkdownMock.mockResolvedValue({ title: 'Moved article', content: 'hello' })

    await expect(fetchWebSearchContent('https://example.com/article')).resolves.toMatchObject({
      title: 'Moved article',
      content: 'hello'
    })
  })

  it('throws when fetching content fails', async () => {
    fetchRemoteTextMock.mockRejectedValue(new Error('HTTP error: 500'))

    await expect(fetchWebSearchContent('https://example.com/article')).rejects.toThrow('HTTP error: 500')
  })

  it('propagates remote fetch safety errors', async () => {
    fetchRemoteTextMock.mockRejectedValue(new Error('Unsafe remote url: local or private addresses are not allowed'))

    await expect(fetchWebSearchContent('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/local or private/)
  })

  it('propagates caller aborts from the shared worker', async () => {
    const abortError = Object.assign(new Error('request aborted'), { name: 'AbortError' })
    fetchRemoteTextMock.mockResolvedValue('<html><body><article><p>hello</p></article></body></html>')
    extractReadableMarkdownMock.mockRejectedValue(abortError)

    await expect(fetchWebSearchContent('https://example.com/article')).rejects.toBe(abortError)
  })
})

it('returns compact public page image candidates without a second network call', async () => {
  fetchRemoteTextMock.mockClear()
  fetchRemoteTextMock.mockResolvedValue(
    '<html><head><meta property="og:image" content="https://cdn.example.com/phone.jpg"><meta name="twitter:image" content="https://cdn.example.com/phone.jpg"><meta property="og:image" content="https://127.0.0.1/private.png"><meta property="og:image" content="data:image/png;base64,fake"></head></html>'
  )
  extractReadableMarkdownMock.mockResolvedValue({ title: 'Phone', content: 'Specifications' })
  const result = await fetchWebSearchContent('https://example.com/product')
  expect(result.content).toBe(
    'Specifications\n\nPage image candidates (unverified):\nhttps://cdn.example.com/phone.jpg'
  )
  expect(fetchRemoteTextMock).toHaveBeenCalledTimes(1)
})
