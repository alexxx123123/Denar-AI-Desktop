import { describe, expect, it } from 'vitest'

import {
  BENCHMARK_VERSION,
  benchmarkCases,
  benchmarkCost,
  benchmarkDiagnostics,
  benchmarkRecommendable,
  benchmarkValueRecommendation,
  benchmarkRegression,
  benchmarkSummary,
  gradeBenchmark,
  type BenchmarkObservation,
  type BenchmarkRun
} from '../denarBenchmark'

const rates = { input: 0.06, output: 0.3, cached: 0.01 }
const obs = (overrides: Partial<BenchmarkObservation> = {}): BenchmarkObservation => ({
  text: '',
  toolCalls: [],
  inputTokens: 1000,
  outputTokens: 100,
  reasoningTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  elapsedMs: 2000,
  ttftMs: null,
  finishReason: 'stop',
  ...overrides
})

describe('Denar API benchmark', () => {
  it('uses 5/25/100 requests and a 100-point standard suite', () => {
    expect(benchmarkCases('quick')).toHaveLength(5)
    expect(benchmarkCases('standard')).toHaveLength(25)
    expect(benchmarkCases('deep')).toHaveLength(100)
    expect(benchmarkCases('standard').reduce((total, item) => total + item.points, 0)).toBe(100)
  })
  it('rejects wrong or extra tool arguments and truncated correct-looking responses', () => {
    const item = benchmarkCases('standard').find((entry) => entry.id === 'tool-2')!
    expect(
      gradeBenchmark(
        item,
        obs({
          finishReason: 'tool-calls',
          toolCalls: [
            { name: 'benchmark_lookup', item: 'beta' },
            { name: 'benchmark_lookup', item: 'alpha' }
          ]
        }),
        rates
      ).earned
    ).toBe(5)
    expect(
      gradeBenchmark(
        item,
        obs({
          finishReason: 'tool-calls',
          toolCalls: [
            { name: 'benchmark_lookup', item: 'alpha' },
            { name: 'benchmark_lookup', item: 'alpha' }
          ]
        }),
        rates
      ).earned
    ).toBe(0)
    expect(
      gradeBenchmark(benchmarkCases('standard')[0], obs({ text: 'DENAR_OK', finishReason: 'length' }), rates).earned
    ).toBe(0)
  })
  it('validates exact JSON independent of key order, rejects extra fields and requires actual streamed text', () => {
    const cases = benchmarkCases('standard')
    const json = cases.find((entry) => entry.id === 'json-1')!
    expect(gradeBenchmark(json, obs({ text: '{"count":3,"active":true,"name":"Ada"}' }), rates).earned).toBe(4)
    expect(gradeBenchmark(json, obs({ text: '{"count":3,"active":true,"name":"Ada","extra":1}' }), rates).earned).toBe(
      0
    )
    const stream = cases.find((entry) => entry.id === 'stream-1')!
    expect(gradeBenchmark(stream, obs({ text: 'STREAM_OK' }), rates).earned).toBe(0)
    expect(gradeBenchmark(stream, obs({ text: 'STREAM_OK', ttftMs: 100 }), rates).earned).toBe(4)
  })
  it('does not invent billing on missing usage or bill reasoning twice', () => {
    expect(benchmarkCost(obs({ inputTokens: null }), rates)).toBeNull()
    expect(benchmarkCost(obs({ inputTokens: 0 }), rates)).toBeNull()
    expect(benchmarkCost(obs({ cacheReadTokens: 400 }), rates)).toBeCloseTo((600 * 0.06 + 400 * 0.01 + 100 * 0.3) / 1e6)
    expect(benchmarkCost(obs({ cacheReadTokens: 400 }), { input: 0.06, output: 0.3 })).toBeCloseTo(0.00009)
  })
  it('allows manual custom drafts without distorting the automatic score and prices cache writes separately', () => {
    const item = benchmarkCases('standard', {
      prompt: 'Draft a report',
      expected: 'Accurate figures',
      evaluation: 'manual'
    }).at(-1)!
    expect(item.points).toBe(0)
    expect(item.kind).toBe('manual')
    expect(
      benchmarkCost(obs({ cacheReadTokens: 400, cacheWriteTokens: 200 }), { ...rates, cacheWrite: 0.12 })
    ).toBeCloseTo((400 * 0.06 + 400 * 0.01 + 200 * 0.12 + 100 * 0.3) / 1e6)
  })

  it('detects only like-for-like regressions and penalizes incomplete runs', () => {
    const cases = benchmarkCases('quick')
    const makeRun = (id: string): BenchmarkRun => ({
      version: 1,
      id,
      date: '2026-12-29',
      provider: 'P',
      model: 'p::m',
      effort: 'medium',
      mode: 'quick',
      rates,
      planned: cases.length,
      status: 'completed',
      results: cases.map((item) => ({
        ...obs(),
        id: item.id,
        category: item.category,
        points: item.points,
        earned: item.points,
        cost: 0.001
      }))
    })
    const initial = makeRun('initial')
    const worse = makeRun('worse')
    worse.results[0].earned = 0
    expect(benchmarkRegression(worse, [initial])).toContain('Quality dropped by 10+ points')
    expect(benchmarkRegression({ ...worse, effort: 'high' }, [initial])).toEqual([])
    expect(
      benchmarkSummary({ ...initial, results: initial.results.slice(0, 1), status: 'stopped' }).score
    ).toBeLessThan(100)
  })
})

describe('Measured provider diagnostics', () => {
  const now = Date.parse('2027-01-01T10:00:00Z')
  const makeRun = (id: string, model = 'p::gpt-6.2-sol', cost = 0.001): BenchmarkRun => ({
    version: BENCHMARK_VERSION,
    id,
    model,
    provider: model.split('::')[0],
    date: new Date(now - 1000).toISOString(),
    effort: 'medium',
    mode: 'standard',
    rates: { ...rates, cacheWrite: 0.12 },
    planned: 25,
    status: 'completed',
    results: benchmarkCases('standard').map((item) => ({
      ...obs(),
      id: item.id,
      category: item.category,
      points: item.points,
      earned: item.kind === 'cache' ? 0 : item.points,
      cost
    }))
  })

  it('does not turn unknown cache counters into misses or count a warm-up as a repeat', () => {
    const run = makeRun('run')
    const warm = run.results.find((r) => r.id === 'cache-1')!
    warm.cacheReadTokens = 1000
    const first = run.results.find((r) => r.id === 'cache-2')!
    first.cacheReadTokens = null
    const second = run.results.find((r) => r.id === 'cache-3')!
    second.cacheReadTokens = 400
    second.cacheWriteTokens = 200
    second.reportedModel = 'route-alias'
    const result = benchmarkDiagnostics(run)
    expect(result.accuracy).toBe(100)
    expect(result.cache).toMatchObject({
      hitRate: 0.4,
      reportedRepeats: 1,
      plannedRepeats: 2,
      hits: 1,
      writeTokens: 200
    })
    expect(result.cache.writeCost).toBeCloseTo((200 * 0.12) / 1e6)
    expect(result.cache.estimatedSavings).toBeNull()
    expect(result.reportedMatch).toBe('different')
    second.cacheReadTokens = null
    expect(benchmarkDiagnostics(run).cache.hitRate).toBeNull()
    second.cacheReadTokens = 0
    expect(benchmarkDiagnostics(run).cache.hitRate).toBe(0)
  })

  it('recommends lowest measured cost per passed task only after a fresh full suite with reliable core tools', () => {
    const expensive = makeRun('expensive', 'a::gpt-6.2-sol', 0.02)
    const cheap = makeRun('cheap', 'b::gpt-6.2-sol', 0.001)
    expect(benchmarkValueRecommendation([expensive, cheap], expensive, now)?.id).toBe('cheap')
    const newerFailed: BenchmarkRun = {
      ...cheap,
      id: 'failed',
      date: new Date(now).toISOString(),
      status: 'provider_error',
      results: []
    }
    expect(benchmarkValueRecommendation([cheap, expensive, newerFailed], expensive, now)?.id).toBe('expensive')
    cheap.results.find((r) => r.id === 'tool-2')!.earned = 0
    expect(benchmarkRecommendable(cheap, now)).toBe(false)
    expect(benchmarkRecommendable({ ...expensive, date: '2026-10-01' }, now)).toBe(false)
    expect(benchmarkRecommendable({ ...expensive, version: 1 }, now)).toBe(false)
    expect(benchmarkRecommendable({ ...expensive, status: 'usage_unknown' }, now)).toBe(false)
  })

  it('does not assume two different cache hint configurations are comparable', () => {
    const a = makeRun('a')
    const b = { ...makeRun('b', 'b::gpt-6.2-sol', 0), cacheHint: true }
    expect(benchmarkValueRecommendation([a, b], a, now)?.id).toBe('a')
  })
})
