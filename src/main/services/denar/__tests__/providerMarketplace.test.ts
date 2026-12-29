import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ path: '', fetch: vi.fn() }))
vi.mock('@application', () => ({ application: { getPath: () => mocks.path } }))
vi.mock('@main/utils/remoteFetch', () => ({ fetchRemoteText: mocks.fetch }))

import {
  MARKET_SOURCES,
  estimateMarketplaceCost,
  emptyMarketSnapshot,
  mergeMarketRefresh
} from '@shared/ai/denarProviderMarketplace'

import {
  parseMarketCatalog,
  parsePublicPriceTable,
  getProviderMarketplace,
  refreshProviderMarketplace,
  setProviderMarketplacePreferences
} from '../providerMarketplace'

const data = {
  cheap: {
    models: {
      'gpt-test': {
        name: 'Test',
        cost: { input: 0.06, output: 0.3, cache_read: 0 },
        tool_call: true,
        reasoning: true,
        modalities: { input: ['text', 'image'], output: ['text'] }
      },
      missing: { cost: { input: -1 } },
      image: { modalities: { output: ['image'] } }
    }
  }
}
describe('public provider marketplace', () => {
  it('normalizes Models.dev, skips image-only entries and distinguishes unknown from free', () => {
    const rows = parseMarketCatalog('models.dev', data, 100)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      input: 0.06,
      output: 0.3,
      cacheRead: 0,
      tools: true,
      reasoning: true,
      vision: true
    })
    expect(estimateMarketplaceCost(rows[0], 1, 0.1)).toBeCloseTo(0.09)
    expect(rows[1]).toMatchObject({ input: null, output: null })
    expect(estimateMarketplaceCost(rows[1], 1, 1)).toBeNull()
  })
  it('normalizes per-token rates from OpenRouter and LiteLLM', () => {
    const [router] = parseMarketCatalog(
      'openrouter',
      { data: [{ id: 'a/b', pricing: { prompt: '0.000001', completion: '2e-6' }, supported_parameters: ['tools'] }] },
      42
    )
    expect(router).toMatchObject({ provider: 'openrouter', input: 1, output: 2, tools: true, cacheRead: null })
    const [litellm] = parseMarketCatalog(
      'litellm',
      {
        'vendor/model': {
          litellm_provider: 'vendor',
          input_cost_per_token: 1e-6,
          output_cost_per_token: 3e-6,
          mode: 'chat'
        },
        'vendor/*': { litellm_provider: 'vendor' }
      },
      42
    )
    expect(litellm).toMatchObject({ provider: 'vendor', model: 'model', input: 1, output: 3 })
  })
  it('accepts only explicit USD per-million Modelflare rows and keeps route conditions', () => {
    const html =
      '<table><tr><th>Group</th><th>Item</th><th>Conditions</th><th>Unit</th><th>Price</th></tr>' +
      ['Input|0.06', 'Output|0.30', 'Cache read|0.003']
        .map((v) => {
          const [item, price] = v.split('|')
          return (
            '<tr><td>Award</td><td>' +
            item +
            '</td><td>up to 272k</td><td>per 1M tokens</td><td>USD ' +
            price +
            '</td></tr>'
          )
        })
        .join('') +
      '</table>'
    expect(parsePublicPriceTable('modelflare', html, 100)).toEqual([
      expect.objectContaining({
        model: 'gpt-6.2-sol',
        route: 'Award · up to 272k',
        input: 0.06,
        output: 0.3,
        cacheRead: 0.003
      })
    ])
    expect(parsePublicPriceTable('modelflare', html.replaceAll('per 1M tokens', 'per request'), 100)).toEqual([])
    expect(parsePublicPriceTable('apiko', html, 100)).toEqual([])
  })
  it('retains stale offers on failed fetches and alerts only on watched price changes', () => {
    const rows = parseMarketCatalog('models.dev', data, 100)
    const original = { ...emptyMarketSnapshot(), offers: rows, favorites: ['cheap'] }
    const failed = mergeMarketRefresh(
      original,
      [],
      [{ id: 'models.dev', checked: 200, count: 0, status: 'failed' }],
      200
    )
    expect(failed.offers).toEqual(rows)
    const revised = { ...rows[0], input: 0.08, observed: 300 }
    const next = mergeMarketRefresh(
      failed,
      [revised],
      [{ id: 'models.dev', checked: 300, count: 1, status: 'ok' }],
      300
    )
    expect(next.offers).toEqual([revised])
    expect(next.alertCount).toBe(1)
    expect(next.changes[0]).toMatchObject({ before: [0.06, 0.3, 0, null], after: [0.08, 0.3, 0, null] })
  })
  it('uses bounded allowlisted GETs, keeps cached data and respects disabled automatic refresh', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'denar-market-test-'))
    mocks.path = join(folder, 'market.json')
    try {
      mocks.fetch.mockImplementation(async (url: string) => {
        if (url === MARKET_SOURCES[0].url) return JSON.stringify(data)
        if (url === MARKET_SOURCES[1].url) throw new Error('HTTP error: 401')
        return '<html>No prices</html>'
      })
      await getProviderMarketplace()
      const refreshed = await refreshProviderMarketplace(true)
      expect(refreshed.offers).toHaveLength(2)
      expect(refreshed.sources.find((s) => s.id === 'openrouter')?.status).toBe('authorization')
      expect(mocks.fetch).toHaveBeenCalledTimes(MARKET_SOURCES.length)
      for (const [url, options] of mocks.fetch.mock.calls) {
        expect(MARKET_SOURCES.some((s) => s.url === url)).toBe(true)
        expect(options).toMatchObject({ method: 'GET', allowPrivateNetwork: false, maxRedirects: 0, timeoutMs: 20000 })
        expect(Object.keys(options.headers)).toEqual(['Accept'])
      }
      await setProviderMarketplacePreferences({ auto: false, favorite: 'cheap', enabled: true })
      expect((await refreshProviderMarketplace()).auto).toBe(false)
      await refreshProviderMarketplace(true)
      expect(mocks.fetch).toHaveBeenCalledTimes(MARKET_SOURCES.length)
      expect((await getProviderMarketplace()).favorites).toEqual(['cheap'])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
