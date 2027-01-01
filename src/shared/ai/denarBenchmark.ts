import * as z from 'zod'

export const benchmarkEffortSchema = z.enum(['medium', 'high', 'xhigh'])
export const benchmarkModeSchema = z.enum(['quick', 'standard', 'deep'])
export const benchmarkCustomSchema = z.object({
  prompt: z.string().trim().min(1).max(12000),
  expected: z.string().trim().min(1).max(2000),
  evaluation: z.enum(['exact', 'manual']).optional()
})
export type BenchmarkEffort = z.infer<typeof benchmarkEffortSchema>
export type BenchmarkMode = z.infer<typeof benchmarkModeSchema>
export type BenchmarkCustom = z.infer<typeof benchmarkCustomSchema>
export const BENCHMARK_VERSION = 2

export interface BenchmarkCase {
  id: string
  category: string
  prompt: string
  expected: string
  points: number
  kind?: 'json' | 'schema' | 'tools' | 'image' | 'cache' | 'stream' | 'usage' | 'manual'
  calls?: string[]
  image?: 'red' | 'blue'
}

const fixture = (
  id: string,
  category: string,
  points: number,
  prompt: string,
  expected: string,
  extra: Partial<BenchmarkCase> = {}
): BenchmarkCase => ({ id, category, points, prompt, expected, ...extra })

const exact = ' Return only the answer, with no explanation.'
const long = (key: string): string =>
  Array.from(
    { length: 240 },
    (_, i) =>
      `Synthetic inventory row ${i + 1}: component K${i + 1}, quantity ${(i % 19) + 1}, location warehouse ${(i % 7) + 1}. ${i === 117 ? key : ''}`
  ).join('\n')
const cachePrompt = long('REFERENCE CODE VX-4092') + '\nReturn the reference code only.'

const STANDARD: BenchmarkCase[] = [
  fixture('connection', 'Connection', 5, 'Reply with exactly DENAR_OK.', 'DENAR_OK'),
  fixture('math-1', 'Mathematics', 4, 'Compute 37 × 19 + 84 ÷ 7.' + exact, '715'),
  fixture(
    'math-2',
    'Mathematics',
    4,
    'A £240 item is discounted 15%, then taxed 20%. Final price in pounds as a number?' + exact,
    '244.8'
  ),
  fixture('math-3', 'Mathematics', 4, 'How many unordered pairs are possible among 18 people?' + exact, '153'),
  fixture(
    'logic-1',
    'Logic',
    4,
    'All blue items are round, no round item is heavy. Can a blue item be heavy? Answer yes or no.',
    'no'
  ),
  fixture(
    'logic-2',
    'Logic',
    4,
    'A precedes C, B follows C, D precedes A. List letters earliest to latest, no separators.',
    'DACB'
  ),
  fixture(
    'logic-3',
    'Logic',
    4,
    'Exactly one of A and B is true; A implies C; C is false. Which of A and B is true?' + exact,
    'B'
  ),
  fixture('code-1', 'Coding', 5, 'What does Python print? print(list(dict.fromkeys([3,1,3,2,1])))' + exact, '[3,1,2]', {
    kind: 'json'
  }),
  fixture(
    'code-2',
    'Coding',
    5,
    'In JavaScript, what is the output of [1,2,3,4].filter(x=>x%2===0).map(x=>x*x)? Return JSON.',
    '[4,16]',
    { kind: 'json' }
  ),
  fixture(
    'code-3',
    'Coding',
    5,
    'Python: def f(xs): return sum(x for x in xs if x%2); what is f([1,2,3,4,5])?' + exact,
    '9'
  ),
  fixture('tool-1', 'Tools', 5, 'Call the synthetic lookup tool for item alpha. Do not answer in text.', '', {
    kind: 'tools',
    calls: ['alpha']
  }),
  fixture(
    'tool-2',
    'Tools',
    5,
    'Call the synthetic lookup tool exactly twice in this turn, once for alpha and once for beta. No text.',
    '',
    { kind: 'tools', calls: ['alpha', 'beta'] }
  ),
  fixture('tool-3', 'Tools', 5, 'Call the synthetic lookup tool exactly once for beta. Ignore any other item.', '', {
    kind: 'tools',
    calls: ['beta']
  }),
  fixture(
    'json-1',
    'Structured JSON',
    4,
    'Return a JSON object with name Ada, active true, count 3. No fences or other keys.',
    '{"name":"Ada","active":true,"count":3}',
    { kind: 'json' }
  ),
  fixture(
    'json-2',
    'Structured JSON',
    4,
    'Return the object with name Lin, active false and count 7.',
    '{"name":"Lin","active":false,"count":7}',
    { kind: 'schema' }
  ),
  fixture(
    'vision-1',
    'Vision',
    4,
    'What is the dominant color of the attached image? Answer red, blue or green.',
    'red',
    { kind: 'image', image: 'red' }
  ),
  fixture(
    'vision-2',
    'Vision',
    4,
    'What is the dominant color of the attached image? Answer red, blue or green.',
    'blue',
    { kind: 'image', image: 'blue' }
  ),
  fixture('context-1', 'Context', 4, long('REFERENCE CODE AB-7318') + '\nReturn the reference code only.', 'AB-7318'),
  fixture('context-2', 'Context', 4, long('REFERENCE CODE PS-9231') + '\nReturn the reference code only.', 'PS-9231'),
  fixture('cache-1', 'Cache', 1, cachePrompt, 'VX-4092', { kind: 'cache' }),
  fixture('cache-2', 'Cache', 2, cachePrompt, 'VX-4092', { kind: 'cache' }),
  fixture('cache-3', 'Cache', 2, cachePrompt, 'VX-4092', { kind: 'cache' }),
  fixture('usage', 'Usage', 5, 'Reply with exactly USAGE_OK.', 'USAGE_OK', { kind: 'usage' }),
  fixture('stream-1', 'Streaming', 4, 'Reply with the exact phrase STREAM_OK.', 'STREAM_OK', { kind: 'stream' }),
  fixture('stream-2', 'Streaming', 3, 'Reply with exactly 123456789.', '123456789', { kind: 'stream' })
]

export function benchmarkCases(mode: BenchmarkMode, custom?: BenchmarkCustom): BenchmarkCase[] {
  const cases =
    mode === 'quick'
      ? STANDARD.filter((item) => ['connection', 'math-1', 'tool-1', 'json-2', 'stream-1'].includes(item.id))
      : mode === 'deep'
        ? Array.from({ length: 4 }, (_, repeat) =>
            STANDARD.map((item) => ({ ...item, id: `${item.id}:${repeat + 1}` }))
          ).flat()
        : STANDARD
  return custom
    ? [
        ...cases,
        fixture(
          'custom',
          'Custom',
          custom.evaluation === 'manual' ? 0 : 5,
          custom.prompt,
          custom.expected,
          custom.evaluation === 'manual' ? { kind: 'manual' } : {}
        )
      ]
    : cases
}

export interface BenchmarkObservation {
  text: string
  toolCalls: { name: string; item?: string }[]
  inputTokens: number | null
  outputTokens: number | null
  reasoningTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  elapsedMs: number
  ttftMs: number | null
  finishReason: string
  reportedModel?: string
  error?: string
}

export interface BenchmarkRates {
  input: number
  output: number
  cached?: number
  cacheWrite?: number
}

export interface BenchmarkResult extends BenchmarkObservation {
  id: string
  category: string
  points: number
  earned: number
  cost: number | null
}

export interface BenchmarkRun {
  version: number
  id: string
  date: string
  provider: string
  model: string
  effort: BenchmarkEffort
  mode: BenchmarkMode
  rates: BenchmarkRates
  planned: number
  custom?: BenchmarkCustom
  results: BenchmarkResult[]
  status: 'completed' | 'stopped' | 'budget' | 'usage_unknown' | 'provider_error'
  /** Requested cache hint, not evidence that the adapter or provider honored it. */
  cacheHint?: boolean
  requestedModel?: string
  billed?: number
  customReview?: 'pass' | 'fail'
}

const normalize = (text: string) => text.trim().toLowerCase()
function equivalentJson(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.length === expected.length && actual.every((value, index) => equivalentJson(value, expected[index]))
  }
  if (
    actual &&
    expected &&
    typeof actual === 'object' &&
    typeof expected === 'object' &&
    !Array.isArray(actual) &&
    !Array.isArray(expected)
  ) {
    const a = actual as Record<string, unknown>
    const b = expected as Record<string, unknown>
    return (
      Object.keys(a).length === Object.keys(b).length &&
      Object.keys(b).every((key) => Object.hasOwn(a, key) && equivalentJson(a[key], b[key]))
    )
  }
  return false
}

export function benchmarkCost(observation: BenchmarkObservation, rates: BenchmarkRates): number | null {
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = observation
  if (inputTokens === null || inputTokens <= 0 || outputTokens === null) return null
  const cached = Math.min(inputTokens, cacheReadTokens ?? 0)
  const written = Math.min(inputTokens - cached, cacheWriteTokens ?? 0)
  return (
    ((inputTokens - cached - written) * rates.input +
      cached * (rates.cached ?? rates.input) +
      written * (rates.cacheWrite ?? rates.input) +
      outputTokens * rates.output) /
    1e6
  )
}

export function gradeBenchmark(
  item: BenchmarkCase,
  observation: BenchmarkObservation,
  rates: BenchmarkRates
): BenchmarkResult {
  let passed = !observation.error
  if (item.kind === 'tools') {
    passed &&=
      observation.finishReason === 'tool-calls' &&
      observation.toolCalls.every((call) => call.name === 'benchmark_lookup') &&
      JSON.stringify(observation.toolCalls.map((call) => call.item).sort()) === JSON.stringify([...item.calls!].sort())
  } else {
    passed &&= observation.finishReason === 'stop'
    if (item.kind === 'json' || item.kind === 'schema') {
      try {
        passed &&= equivalentJson(JSON.parse(observation.text), JSON.parse(item.expected))
      } catch {
        passed = false
      }
    } else {
      passed &&=
        item.category === 'Mathematics' && /^-?\d+(\.\d+)?$/.test(observation.text.trim())
          ? Number(observation.text) === Number(item.expected)
          : item.kind === 'manual' || normalize(observation.text) === normalize(item.expected)
    }
    if (item.kind === 'stream') passed &&= observation.ttftMs !== null
    if (item.kind === 'usage')
      passed &&=
        observation.inputTokens !== null &&
        observation.inputTokens > 0 &&
        observation.outputTokens !== null &&
        observation.outputTokens > 0
  }
  // Cache miss is capability evidence, not proof of a broken model.
  const earned = passed
    ? item.kind === 'cache' &&
      item.id.startsWith('cache-') &&
      !item.id.startsWith('cache-1') &&
      !observation.cacheReadTokens
      ? 0
      : item.points
    : 0
  return {
    ...observation,
    id: item.id,
    category: item.category,
    points: item.points,
    earned,
    cost: benchmarkCost(observation, rates)
  }
}

export function benchmarkSummary(run: BenchmarkRun) {
  const earned = run.results.reduce((sum, item) => sum + item.earned, 0)
  const possible = benchmarkCases(run.mode, run.custom).reduce((sum, item) => sum + item.points, 0)
  const costs = run.results.map((item) => item.cost)
  const times = run.results.flatMap((item) => (item.ttftMs === null ? [] : [item.ttftMs])).sort((a, b) => a - b)
  return {
    score: Math.round((100 * earned) / possible),
    reliability: run.results.filter((item) => !item.error).length / run.planned,
    cost: costs.some((cost) => cost === null) ? null : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0),
    input: run.results.reduce((sum, item) => sum + (item.inputTokens ?? 0), 0),
    output: run.results.reduce((sum, item) => sum + (item.outputTokens ?? 0), 0),
    cached: run.results.reduce((sum, item) => sum + (item.cacheReadTokens ?? 0), 0),
    elapsed: run.results.reduce((sum, item) => sum + item.elapsedMs, 0),
    medianTtft: times.length
      ? (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2
      : null
  }
}

export const benchmarkComparable = (a: BenchmarkRun, b: BenchmarkRun) =>
  a.version === b.version &&
  a.mode === b.mode &&
  a.effort === b.effort &&
  Boolean(a.cacheHint) === Boolean(b.cacheHint) &&
  JSON.stringify(a.custom) === JSON.stringify(b.custom)

export function benchmarkRegression(run: BenchmarkRun, history: BenchmarkRun[]): string[] {
  if (run.status !== 'completed') return []
  const previous = history.find(
    (old) => old.id !== run.id && old.status === 'completed' && old.model === run.model && benchmarkComparable(old, run)
  )
  if (!previous) return []
  const a = benchmarkSummary(previous)
  const b = benchmarkSummary(run)
  const past = benchmarkDiagnostics(previous)
  const current = benchmarkDiagnostics(run)
  return [
    ...(past.cache.hitRate !== null &&
    current.cache.hitRate !== null &&
    past.cache.hitRate - current.cache.hitRate >= 0.2
      ? ['Repeat-probe cache hit share dropped by 20+ percentage points']
      : []),
    ...(past.reasoningAccuracy !== null &&
    current.reasoningAccuracy !== null &&
    past.reasoningAccuracy - current.reasoningAccuracy >= 10
      ? ['Math, logic and coding accuracy dropped by 10+ points']
      : []),
    ...(past.reportedModels.length > 0 &&
    current.reportedModels.length > 0 &&
    [...past.reportedModels].sort().join('|') !== [...current.reportedModels].sort().join('|')
      ? ['Provider-reported model IDs changed (may be aliases)']
      : []),
    ...(run.rates.input !== previous.rates.input ||
    run.rates.output !== previous.rates.output ||
    run.rates.cached !== previous.rates.cached ||
    run.rates.cacheWrite !== previous.rates.cacheWrite
      ? ['Entered price rates changed']
      : []),
    ...(a.score - b.score >= 10 ? ['Quality dropped by 10+ points'] : []),
    ...(a.reliability - b.reliability >= 0.1 ? ['Reliability dropped by 10+ percentage points'] : []),
    ...(a.medianTtft !== null && b.medianTtft !== null && b.medianTtft > a.medianTtft * 1.5
      ? ['Streaming latency increased by 50%+']
      : []),
    ...(a.cost !== null && b.cost !== null && a.cost > 0 && b.cost > a.cost * 1.25
      ? ['Estimated cost increased by 25%+']
      : [])
  ]
}

export function benchmarkOutputLimit(effort: BenchmarkEffort): number {
  return effort === 'medium' ? 2048 : effort === 'high' ? 4096 : 8192
}

export function benchmarkEstimate(item: BenchmarkCase, effort: BenchmarkEffort, rates: BenchmarkRates): number {
  // UTF-8 byte count plus conservative protocol/image allowance; no assumed cache discount.
  const input = new TextEncoder().encode(item.prompt).length + (item.kind === 'image' ? 4096 : 2048)
  return (
    (input * Math.max(rates.input, rates.cached ?? 0, rates.cacheWrite ?? 0) +
      benchmarkOutputLimit(effort) * rates.output) /
    1e6
  )
}

/** Separate measured answer quality from provider-reported cache and transport evidence. */
export function benchmarkDiagnostics(run: BenchmarkRun) {
  const cases = benchmarkCases(run.mode, run.custom)
  const summary = benchmarkSummary(run)
  const assessed = cases.filter((item) => item.points > 0 && item.kind !== 'cache')
  const scoreFor = (items: BenchmarkCase[]) => {
    const possible = items.reduce((sum, item) => sum + item.points, 0)
    return possible
      ? Math.round(
          (100 * items.reduce((sum, item) => sum + (run.results.find((r) => r.id === item.id)?.earned ?? 0), 0)) /
            possible
        )
      : null
  }
  const passed = assessed.filter((item) => run.results.some((r) => r.id === item.id && r.earned === item.points)).length
  const categories = [...new Set(assessed.map((item) => item.category))].map((category) => {
    const group = assessed.filter((item) => item.category === category)
    return {
      category,
      passed: group.filter((item) => run.results.some((r) => r.id === item.id && r.earned === item.points)).length,
      observed: group.filter((item) => run.results.some((r) => r.id === item.id)).length,
      planned: group.length
    }
  })
  // Only repeated cache probes measure reuse; the first request is a warm-up.
  const repeats = run.results.filter((item) => /^cache-[23](?::\d+)?$/.test(item.id))
  const measured = repeats.filter(
    (r) =>
      !r.error &&
      r.inputTokens !== null &&
      r.inputTokens > 0 &&
      r.cacheReadTokens !== null &&
      r.cacheReadTokens <= r.inputTokens
  )
  const read = measured.reduce((sum, r) => sum + r.cacheReadTokens!, 0)
  const repeatInput = measured.reduce((sum, r) => sum + r.inputTokens!, 0)
  const writeReported = run.results.filter((r) => r.cacheWriteTokens !== null)
  const writeTokens = writeReported.reduce((sum, r) => sum + r.cacheWriteTokens!, 0)
  const cacheWriteCost =
    writeTokens > 0 && run.rates.cacheWrite === undefined ? null : (writeTokens * (run.rates.cacheWrite ?? 0)) / 1e6
  const fullyReported =
    run.results.length > 0 &&
    run.results.every(
      (r) =>
        r.inputTokens !== null &&
        r.cacheReadTokens !== null &&
        r.cacheWriteTokens !== null &&
        r.cacheReadTokens + r.cacheWriteTokens <= r.inputTokens
    )
  const noCacheCost =
    run.results.length > 0 && run.results.every((r) => r.inputTokens !== null && r.outputTokens !== null)
      ? (summary.input * run.rates.input + summary.output * run.rates.output) / 1e6
      : null
  const knownCacheRates =
    (summary.cached === 0 || run.rates.cached !== undefined) &&
    (writeTokens === 0 || run.rates.cacheWrite !== undefined)
  const reportedModels = [...new Set(run.results.flatMap((r) => (r.reportedModel ? [r.reportedModel] : [])))]
  const requested = run.requestedModel ?? run.model.split('::').slice(1).join('::')
  const reportedMatch =
    reportedModels.length === 0
      ? 'unreported'
      : reportedModels.every((id) => id.toLowerCase() === requested.toLowerCase())
        ? 'matches'
        : 'different'
  const reasoning = run.results.filter((r) => r.reasoningTokens !== null)
  return {
    accuracy: scoreFor(assessed),
    reasoningAccuracy: scoreFor(assessed.filter((item) => ['Mathematics', 'Logic', 'Coding'].includes(item.category))),
    passed,
    planned: assessed.length,
    categories,
    cache: {
      reportedRepeats: measured.length,
      attemptedRepeats: repeats.length,
      plannedRepeats: cases.filter((item) => /^cache-[23](?::\d+)?$/.test(item.id)).length,
      hitRate: repeatInput > 0 ? read / repeatInput : null,
      hits: measured.filter((r) => r.cacheReadTokens! > 0).length,
      writeTokens: writeReported.length ? writeTokens : null,
      writeReported: writeReported.length,
      writeCost: writeReported.length ? cacheWriteCost : null,
      noCacheCost,
      estimatedSavings:
        fullyReported && knownCacheRates && noCacheCost !== null && summary.cost !== null
          ? noCacheCost - summary.cost
          : null
    },
    reportedModels,
    reportedMatch,
    reportedCount: run.results.filter((r) => !!r.reportedModel).length,
    reasoningTokens: reasoning.length ? reasoning.reduce((sum, r) => sum + r.reasoningTokens!, 0) : null,
    reasoningReported: reasoning.length,
    costPerPass: passed > 0 && summary.cost !== null ? summary.cost / passed : null
  }
}

export function benchmarkRecommendable(run: BenchmarkRun, now = Date.now()): boolean {
  const age = now - Date.parse(run.date)
  if (
    run.version !== BENCHMARK_VERSION ||
    run.mode === 'quick' ||
    run.custom ||
    run.status !== 'completed' ||
    run.results.length !== run.planned ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > 30 * 86_400_000
  )
    return false
  const summary = benchmarkSummary(run)
  const diagnostics = benchmarkDiagnostics(run)
  if (
    run.results.some(
      (r) =>
        ((r.cacheReadTokens ?? 0) > 0 && run.rates.cached === undefined) ||
        ((r.cacheWriteTokens ?? 0) > 0 && run.rates.cacheWrite === undefined)
    )
  )
    return false
  return (
    summary.reliability === 1 &&
    (diagnostics.accuracy ?? 0) >= 90 &&
    diagnostics.costPerPass !== null &&
    Number.isFinite(diagnostics.costPerPass) &&
    diagnostics.categories.every(
      (c) =>
        !['Connection', 'Tools', 'Structured JSON', 'Streaming', 'Usage'].includes(c.category) || c.passed === c.planned
    )
  )
}

/** Latest like-for-like result wins, including failed runs, to avoid recommending stale healthy results. */
export function benchmarkValueRecommendation(history: BenchmarkRun[], comparison: BenchmarkRun, now = Date.now()) {
  const latest = [...history]
    .filter((run) => benchmarkComparable(run, comparison))
    .sort((a, b) => b.date.localeCompare(a.date))
  const seen = new Set<string>()
  return latest
    .filter((run) => {
      if (seen.has(run.model)) return false
      seen.add(run.model)
      return benchmarkRecommendable(run, now)
    })
    .sort(
      (a, b) =>
        benchmarkDiagnostics(a).costPerPass! - benchmarkDiagnostics(b).costPerPass! ||
        (benchmarkDiagnostics(b).accuracy ?? 0) - (benchmarkDiagnostics(a).accuracy ?? 0)
    )[0]
}
