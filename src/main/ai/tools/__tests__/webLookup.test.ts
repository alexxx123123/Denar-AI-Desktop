import { afterEach, describe, expect, it, vi } from 'vitest'

import type * as WebSearchModule from '@main/services/webSearch'

vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ debug: vi.fn(), warn: vi.fn(), info: vi.fn(), error: vi.fn() }) }
}))

const { searchKeywordsMock } = vi.hoisted(() => ({
  searchKeywordsMock: vi.fn<() => Promise<{ results: Array<{ title: string; url: string; content: string }> }>>()
}))
vi.mock('@main/services/webSearch', async (importOriginal) => {
  const actual = await importOriginal<typeof WebSearchModule>()
  return {
    ...actual,
    webSearchService: { searchKeywords: searchKeywordsMock }
  }
})

import { compactFetchModelOutput, compactSearchModelOutput, searchWeb } from '../webLookup'

afterEach(() => vi.restoreAllMocks())

describe('searchWeb', () => {
  it('assigns disjoint id sets across calls', async () => {
    const results = [{ title: 'a', url: 'https://a.com', content: 'A' }]
    searchKeywordsMock.mockResolvedValue({ results })
    const first = (await searchWeb('q1')) as Array<{ id: string }>
    const second = (await searchWeb('q2')) as Array<{ id: string }>
    expect(first[0].id).not.toBe(second[0].id)
  })

  it('keeps the error shape on lookup failure', async () => {
    searchKeywordsMock.mockRejectedValueOnce(new Error('provider down'))
    expect(await searchWeb('query')).toEqual({ error: 'provider down', retryable: true })
  })
})

it('batches independent queries, coalesces exact repeated searches within a turn, and isolates other turns', async () => {
  searchKeywordsMock.mockClear()
  searchKeywordsMock.mockResolvedValue({ results: [{ title: 'A', url: 'https://a.com', content: 'A' }] })
  const signal = new AbortController().signal
  const [a, b] = await Promise.all([
    searchWeb(['phone A', 'phone B'], signal),
    searchWeb(['phone A', 'phone B'], signal)
  ])
  expect(a).toEqual(b)
  expect(searchKeywordsMock).toHaveBeenCalledTimes(1)
  expect(searchKeywordsMock).toHaveBeenCalledWith({ keywords: ['phone A', 'phone B'] }, { signal })
  await searchWeb(['phone A', 'phone B'], new AbortController().signal)
  expect(searchKeywordsMock).toHaveBeenCalledTimes(2)
})

it('preserves citation identity and image hints while bounding large search excerpts', () => {
  const original = Array.from({ length: 8 }, (_, i) => ({
    id: 'source-' + i,
    title: 'Result ' + i,
    url: 'https://example.com/' + i,
    content: 'x'.repeat(20_000) + '\n\nPage image candidates (unverified):\nhttps://example.com/photo.jpg'
  }))
  const projected = compactSearchModelOutput(original)
  expect(projected.type).toBe('json')
  if (projected.type !== 'json') throw new Error('expected json')
  expect(projected.value.map((item) => item.id)).toEqual(original.map((item) => item.id))
  expect(projected.value.reduce((n, item) => n + item.content.length, 0)).toBeLessThanOrEqual(12_000)
  expect(projected.value[0].content).toContain('https://example.com/photo.jpg')
  expect(projected.value[0].content).toContain('Excerpt shortened')
  expect(original[0].content.length).toBeGreaterThan(20_000)
})

it('does not cache errors or reuse cached evidence after cancellation', async () => {
  const controller = new AbortController()
  searchKeywordsMock.mockRejectedValueOnce(new Error('offline'))
  searchKeywordsMock.mockResolvedValueOnce({ results: [{ title: 'A', url: 'https://a.com', content: 'A' }] })
  expect(await searchWeb('retry me', controller.signal)).toMatchObject({ retryable: true })
  expect(await searchWeb('retry me', controller.signal)).toBeInstanceOf(Array)
  controller.abort()
  await expect(searchWeb('retry me', controller.signal)).rejects.toThrow()
})

it('caps multi-page fetch model payloads without losing citations or truncating single-page reads', () => {
  const pages = Array.from({ length: 4 }, (_, i) => ({
    id: 'ref-' + i,
    title: 'Page ' + i,
    url: 'https://example.com/' + i,
    content: 'word '.repeat(10000)
  }))
  expect(compactFetchModelOutput([pages[0]])).toEqual({ type: 'json', value: [pages[0]] })
  const output = compactFetchModelOutput(pages)
  expect(output.type).toBe('json')
  if (output.type !== 'json') throw Error('Expected results')
  expect(output.value.map((page) => page.id)).toEqual(pages.map((page) => page.id))
  expect(output.value.reduce((sum, page) => sum + page.content.length, 0)).toBeLessThanOrEqual(32000)
  expect(output.value.every((page) => page.content.includes('Fetch this URL individually'))).toBe(true)
  expect(pages[0].content.length).toBe(50000)
})
