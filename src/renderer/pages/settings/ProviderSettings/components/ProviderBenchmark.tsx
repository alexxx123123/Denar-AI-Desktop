import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Input, ScrollArea } from '@cherrystudio/ui'
import { useModels } from '@renderer/hooks/useModel'
import { useProvider, useProviders } from '@renderer/hooks/useProvider'
import { ipcApi } from '@renderer/ipc'
import {
  BENCHMARK_VERSION,
  benchmarkCases,
  benchmarkComparable,
  benchmarkCustomSchema,
  benchmarkDiagnostics,
  benchmarkEstimate,
  benchmarkRegression,
  benchmarkSummary,
  benchmarkValueRecommendation,
  gradeBenchmark,
  type BenchmarkCustom,
  type BenchmarkEffort,
  type BenchmarkMode,
  type BenchmarkRates,
  type BenchmarkRun
} from '@shared/ai/denarBenchmark'
import type { Model, PricingTier, UniqueModelId } from '@shared/data/types/model'
import { getRawModelId, isNonChatModel } from '@shared/utils/model'

const HISTORY_KEY = 'denar.api-benchmark.history.v1'
const CONTROL = 'rounded-md border border-input bg-background px-2 py-1 text-sm'
const usd = (rate: PricingTier | undefined) =>
  rate &&
  (rate.currency ?? 'USD') === 'USD' &&
  rate.perMillionTokens !== null &&
  Number.isFinite(rate.perMillionTokens) &&
  rate.perMillionTokens >= 0
    ? String(rate.perMillionTokens)
    : ''
const modelRates = (model: Model): BenchmarkRates | null => {
  const { pricing } = model
  const input = usd(pricing?.input),
    output = usd(pricing?.output)
  const cached = usd(pricing?.cacheRead),
    cacheWrite = usd(pricing?.cacheWrite)
  return input && output
    ? {
        input: Number(input),
        output: Number(output),
        ...(cached ? { cached: Number(cached) } : {}),
        ...(cacheWrite ? { cacheWrite: Number(cacheWrite) } : {})
      }
    : null
}
const money = (value: number | null) => (value === null ? '—' : `$${value.toFixed(6)}`)

function readHistory(): BenchmarkRun[] {
  try {
    const records = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]')
    if (Array.isArray(records))
      return records.filter((r) => (r?.version === 1 || r?.version === BENCHMARK_VERSION) && Array.isArray(r.results))
  } catch {
    /* Invalid local history must not prevent using provider settings. */
  }
  return []
}

function exportHistory(history: BenchmarkRun[]) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ schema: BENCHMARK_VERSION, history }, null, 2)], { type: 'application/json' })
  )
  const link = document.createElement('a')
  link.href = url
  link.download = 'denar-api-benchmarks.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function ProviderBenchmark({ providerId }: { providerId: string }) {
  const { t } = useTranslation()
  const { provider } = useProvider(providerId)
  const { models } = useModels({ providerId })
  const chatModels = (Array.isArray(models) ? models : []).filter((model) => !isNonChatModel(model))
  const [chosenModel, setChosenModel] = useState<UniqueModelId | ''>('')
  const model = chatModels.find((entry) => entry.id === chosenModel) ?? chatModels[0]
  const [open, setOpen] = useState(false)
  const { providers } = useProviders({ enabled: true }, { enabled: open })
  const { models: allModels } = useModels(undefined, { fetchEnabled: open })
  const [additional, setAdditional] = useState<UniqueModelId[]>([])
  const [cacheHint, setCacheHint] = useState(false)
  const [mode, setMode] = useState<BenchmarkMode>('standard')
  const [effort, setEffort] = useState<BenchmarkEffort>('medium')
  const [allEfforts, setAllEfforts] = useState(false)
  const [inputRate, setInputRate] = useState('')
  const [outputRate, setOutputRate] = useState('')
  const [cacheRate, setCacheRate] = useState('')
  const [cacheWriteRate, setCacheWriteRate] = useState('')
  const [budget, setBudget] = useState('0.05')
  const [prompt, setPrompt] = useState('')
  const [expected, setExpected] = useState('')
  const [manualReview, setManualReview] = useState(false)
  const [approved, setApproved] = useState<string | null>(null)
  const [history, setHistory] = useState(readHistory)
  const historyRef = useRef(history)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [blind, setBlind] = useState(false)
  const [blindOrder, setBlindOrder] = useState<string[]>([])
  const [sort, setSort] = useState<'quality' | 'speed' | 'cost' | 'reliability'>('quality')
  const [detail, setDetail] = useState<string | null>(null)
  const [bill, setBill] = useState('')
  const cancel = useRef(false)
  const activeRequest = useRef<string | null>(null)
  const mounted = useRef(true)
  const busy = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      cancel.current = true
      if (activeRequest.current)
        void ipcApi.request('ai.text.abort', { requestId: activeRequest.current }).catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    const price = model?.pricing
    setInputRate(usd(price?.input))
    setOutputRate(usd(price?.output))
    setCacheRate(usd(price?.cacheRead))
    setCacheWriteRate(usd(price?.cacheWrite))
    setApproved(null)
    setAdditional([])
  }, [model?.id, model?.pricing])

  const customResult =
    prompt.trim() || expected.trim()
      ? benchmarkCustomSchema.safeParse({ prompt, expected, evaluation: manualReview ? 'manual' : 'exact' })
      : null
  const custom: BenchmarkCustom | undefined = customResult?.success ? customResult.data : undefined
  const cases = benchmarkCases(mode, custom)
  const efforts: BenchmarkEffort[] = allEfforts ? ['medium', 'high', 'xhigh'] : [effort]
  const rateValid = (value: string) => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
  const validRates =
    rateValid(inputRate) &&
    rateValid(outputRate) &&
    (!cacheRate.trim() || rateValid(cacheRate)) &&
    (!cacheWriteRate.trim() || rateValid(cacheWriteRate))
  const rates: BenchmarkRates = {
    input: Number(inputRate),
    output: Number(outputRate),
    ...(cacheRate.trim() ? { cached: Number(cacheRate) } : {}),
    ...(cacheWriteRate.trim() ? { cacheWrite: Number(cacheWriteRate) } : {})
  }
  // Compare the same model across explicitly selected, configured providers; never add paid routes silently.
  const comparableModels = model
    ? (Array.isArray(allModels) ? allModels : []).flatMap((entry) => {
        if (entry.id === model.id || isNonChatModel(entry) || getRawModelId(entry) !== getRawModelId(model)) return []
        const connected = (providers ?? []).find(
          (p) =>
            p.id === entry.providerId && p.id !== providerId && p.isEnabled && p.apiKeys?.some((key) => key.isEnabled)
        )
        const price = modelRates(entry)
        return connected && price ? [{ model: entry, provider: connected.name, rates: price }] : []
      })
    : []
  const additionalCandidates = comparableModels.filter((entry) => additional.includes(entry.model.id))
  const candidates = model ? [{ model, provider: provider?.name ?? providerId, rates }, ...additionalCandidates] : []
  const estimate = candidates.reduce(
    (sum, candidate) =>
      sum +
      efforts.reduce(
        (total, level) =>
          total + cases.reduce((subtotal, item) => subtotal + benchmarkEstimate(item, level, candidate.rates), 0),
        0
      ),
    0
  )
  const maxBudget = Number(budget)
  const eligible =
    !!model &&
    validRates &&
    additionalCandidates.length === additional.length &&
    Number.isFinite(maxBudget) &&
    maxBudget > 0 &&
    estimate <= maxBudget &&
    (!customResult || customResult.success)
  const planKey = JSON.stringify({
    candidates: candidates.map((c) => [c.model.id, c.rates]),
    mode,
    efforts,
    custom,
    maxBudget,
    cacheHint
  })
  const authorized = approved === planKey

  function persist(run: BenchmarkRun) {
    const saved = new Map([...historyRef.current, ...readHistory()].map((record) => [record.id, record]))
    saved.set(run.id, run)
    const next = [...saved.values()].sort((a, b) => b.date.localeCompare(a.date))
    historyRef.current = next
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
    } catch {
      setNotice(t('denar.benchmark.storage_error'))
      if (mounted.current) setHistory(next)
      return
    }
    if (mounted.current) setHistory(next)
  }

  async function start() {
    if (!eligible || !authorized || !model || busy.current) return
    busy.current = true
    cancel.current = false
    setRunning(true)
    setNotice('')
    setApproved(null)
    let reserved = 0
    try {
      batch: for (const candidate of candidates) {
        for (const level of efforts) {
          if (cancel.current) break batch
          const run: BenchmarkRun = {
            version: BENCHMARK_VERSION,
            id: crypto.randomUUID(),
            date: new Date().toISOString(),
            provider: candidate.provider,
            model: candidate.model.id,
            requestedModel: getRawModelId(candidate.model),
            cacheHint,
            effort: level,
            mode,
            rates: candidate.rates,
            planned: cases.length,
            custom,
            results: [],
            status: 'stopped'
          }
          for (const item of cases) {
            if (cancel.current) break
            const ceiling = benchmarkEstimate(item, level, candidate.rates)
            if (reserved + ceiling > maxBudget) {
              run.status = 'budget'
              break
            }
            const requestId = crypto.randomUUID()
            activeRequest.current = requestId
            if (mounted.current)
              setProgress(
                `${candidate.provider} · ${level} · ${run.results.length + 1}/${cases.length} · ${item.category}`
              )
            try {
              const result = await ipcApi.request('ai.provider.benchmark.probe', {
                requestId,
                modelId: candidate.model.id,
                effort: level,
                mode,
                caseId: item.id,
                runId: run.id,
                cacheHint,
                custom
              })
              const graded = gradeBenchmark(item, result, candidate.rates)
              run.results.push(graded)
              reserved += graded.cost === null ? ceiling : Math.max(graded.cost, 0)
              if (!cancel.current && graded.error) run.status = 'provider_error'
              else if (!cancel.current && graded.cost === null) run.status = 'usage_unknown'
              else if (!cancel.current && reserved > maxBudget) run.status = 'budget'
            } catch {
              run.results.push(
                gradeBenchmark(
                  item,
                  {
                    text: '',
                    toolCalls: [],
                    inputTokens: null,
                    outputTokens: null,
                    reasoningTokens: null,
                    cacheReadTokens: null,
                    cacheWriteTokens: null,
                    elapsedMs: 0,
                    ttftMs: null,
                    finishReason: 'error',
                    error: 'Benchmark request failed'
                  },
                  candidate.rates
                )
              )
              reserved += ceiling
              if (!cancel.current) run.status = 'provider_error'
            } finally {
              activeRequest.current = null
            }
            if (run.status === 'stopped' && run.results.length === cases.length && !cancel.current)
              run.status = 'completed'
            persist({ ...run, results: [...run.results] })
            if (run.status === 'provider_error' || run.status === 'usage_unknown' || run.status === 'budget') break
          }
          persist(run)
          if (run.status === 'usage_unknown' || run.status === 'provider_error') {
            if (mounted.current) setNotice(t('denar.benchmark.batch_stopped'))
            break batch
          }
          if (run.status === 'budget' || cancel.current) break batch
        }
      }
    } finally {
      busy.current = false
      if (mounted.current) {
        setRunning(false)
        setProgress('')
      }
    }
  }

  function stop() {
    cancel.current = true
    if (activeRequest.current)
      void ipcApi.request('ai.text.abort', { requestId: activeRequest.current }).catch(() => undefined)
  }

  const base = history.find((run) => selected.includes(run.id)) ?? history.find((run) => run.status === 'completed')
  const ranked = history
    .filter((run) => run.status === 'completed' && base && benchmarkComparable(run, base))
    .filter(
      (run, index, list) =>
        list.findIndex((other) => other.provider === run.provider && other.model === run.model) === index
    )
    .sort((a, b) => {
      const x = benchmarkSummary(a),
        y = benchmarkSummary(b)
      if (sort === 'speed') return (x.medianTtft ?? Infinity) - (y.medianTtft ?? Infinity)
      if (sort === 'cost') return (x.cost ?? Infinity) - (y.cost ?? Infinity)
      if (sort === 'reliability') return y.reliability - x.reliability
      return y.score - x.score || y.reliability - x.reliability || (x.cost ?? Infinity) - (y.cost ?? Infinity)
    })
  const recommended = base ? benchmarkValueRecommendation(history, base) : undefined
  const compared = (blind ? blindOrder : selected)
    .map((id) => history.find((run) => run.id === id))
    .filter((run): run is BenchmarkRun => !!run)
  const activeDetail = history.find((run) => run.id === detail)
  const toggleBlind = () => {
    if (!blind) {
      const shuffled = [...selected]
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
      }
      setBlindOrder(shuffled)
      setDetail(null)
    }
    setBlind(!blind)
  }

  return (
    <section className="rounded-lg border border-border-subtle p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-medium text-sm">{t('denar.benchmark.title')}</h3>
          <p className="text-muted-foreground text-xs">{t('denar.benchmark.subtitle')}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (!open && !running) {
              const next = new Map([...historyRef.current, ...readHistory()].map((record) => [record.id, record]))
              const sorted = [...next.values()].sort((a, b) => b.date.localeCompare(a.date))
              setHistory(sorted)
              historyRef.current = sorted
            }
            setOpen(!open)
          }}>
          {t(open ? 'denar.benchmark.hide' : 'denar.benchmark.open')}
        </Button>
      </div>
      {open && (
        <div className="mt-4 flex flex-col gap-3 text-sm">
          <p className="text-muted-foreground text-xs">{t('denar.benchmark.safety')}</p>
          <fieldset disabled={running} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              {t('denar.benchmark.model')}
              <select
                className={CONTROL}
                value={model?.id ?? ''}
                onChange={(event) => {
                  setChosenModel(event.target.value as UniqueModelId)
                  setApproved(null)
                }}>
                {chatModels.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                {t('denar.benchmark.mode')}
                <select
                  className={CONTROL}
                  value={mode}
                  onChange={(event) => {
                    setMode(event.target.value as BenchmarkMode)
                    setApproved(null)
                  }}>
                  <option value="quick">Quick · 5</option>
                  <option value="standard">Standard · 25</option>
                  <option value="deep">Deep · 100</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                {t('denar.benchmark.effort')}
                <select
                  className={CONTROL}
                  value={effort}
                  disabled={allEfforts}
                  onChange={(event) => {
                    setEffort(event.target.value as BenchmarkEffort)
                    setApproved(null)
                  }}>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="xhigh">Extra High</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={allEfforts}
                onChange={(event) => {
                  setAllEfforts(event.target.checked)
                  setApproved(null)
                }}
              />
              {t('denar.benchmark.all_efforts')}
            </label>
            {comparableModels.length > 0 && (
              <details>
                <summary className="cursor-pointer">{t('denar.benchmark.batch')}</summary>
                <p className="text-muted-foreground text-xs">{t('denar.benchmark.batch_note')}</p>
                <div className="mt-2 flex flex-col gap-1">
                  {comparableModels.map((entry) => (
                    <label key={entry.model.id} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={additional.includes(entry.model.id)}
                        disabled={!additional.includes(entry.model.id) && additional.length >= 3}
                        onChange={(event) => {
                          setAdditional((old) =>
                            event.target.checked ? [...old, entry.model.id] : old.filter((id) => id !== entry.model.id)
                          )
                          setApproved(null)
                        }}
                      />
                      {entry.provider} · {entry.model.name} · {entry.rates.input} / {entry.rates.output} USD/M
                    </label>
                  ))}
                </div>
              </details>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={cacheHint}
                onChange={(event) => {
                  setCacheHint(event.target.checked)
                  setApproved(null)
                }}
              />
              {t('denar.benchmark.cache_hint')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { title: 'denar.benchmark.input', value: inputRate, change: setInputRate },
                  { title: 'denar.benchmark.output', value: outputRate, change: setOutputRate },
                  { title: 'denar.benchmark.cache', value: cacheRate, change: setCacheRate },
                  { title: 'denar.benchmark.cache_write', value: cacheWriteRate, change: setCacheWriteRate },
                  { title: 'denar.benchmark.budget', value: budget, change: setBudget }
                ] as const
              ).map(({ title, value, change }) => (
                <label key={title} className="flex flex-col gap-1">
                  {t(title)}
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={value}
                    onChange={(event) => {
                      change(event.target.value)
                      setApproved(null)
                    }}
                  />
                </label>
              ))}
            </div>
            <details>
              <summary className="cursor-pointer">{t('denar.benchmark.custom')}</summary>
              <div className="mt-2 flex flex-col gap-2">
                <textarea
                  className={CONTROL}
                  rows={3}
                  maxLength={12000}
                  placeholder={t('denar.benchmark.prompt')}
                  value={prompt}
                  onChange={(event) => {
                    setPrompt(event.target.value)
                    setApproved(null)
                  }}
                />
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={manualReview}
                    onChange={(event) => {
                      setManualReview(event.target.checked)
                      setApproved(null)
                    }}
                  />
                  {t('denar.benchmark.manual')}
                </label>
                <Input
                  placeholder={t(manualReview ? 'denar.benchmark.rubric' : 'denar.benchmark.expected')}
                  value={expected}
                  maxLength={2000}
                  onChange={(event) => {
                    setExpected(event.target.value)
                    setApproved(null)
                  }}
                />
              </div>
            </details>
            <p>
              {cases.length * efforts.length * candidates.length} {t('denar.benchmark.requests')} ·{' '}
              {t('denar.benchmark.estimate')}: {validRates ? money(estimate) : '—'}
            </p>
            {!eligible && <p className="text-muted-foreground text-xs">{t('denar.benchmark.invalid')}</p>}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={authorized}
                disabled={!eligible}
                onChange={(event) => setApproved(event.target.checked ? planKey : null)}
              />
              {t('denar.benchmark.consent')}
            </label>
          </fieldset>
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={running || !eligible || !authorized} onClick={() => void start()}>
              {t('denar.benchmark.run')}
            </Button>
            {running && (
              <Button size="sm" variant="outline" onClick={stop}>
                {t('denar.benchmark.stop')}
              </Button>
            )}
            <span role="status" className="text-xs">
              {progress}
            </span>
          </div>
          {notice && (
            <p role="alert" className="text-xs">
              {notice}
            </p>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
            <h4 className="font-medium">{t('denar.benchmark.history')}</h4>
            <Button
              variant="outline"
              size="sm"
              disabled={!history.length || blind}
              onClick={() => exportHistory(history)}>
              {t('denar.benchmark.export')}
            </Button>
          </div>
          {!history.length && <p className="text-muted-foreground text-xs">{t('denar.benchmark.empty')}</p>}
          {!blind && (
            <ScrollArea className="max-h-72 rounded border border-border-subtle">
              {history.map((run) => {
                const summary = benchmarkSummary(run)
                return (
                  <div key={run.id} className="flex items-center gap-2 border-b border-border-subtle p-2">
                    <input
                      aria-label={t('denar.benchmark.compare')}
                      type="checkbox"
                      checked={selected.includes(run.id)}
                      disabled={!selected.includes(run.id) && selected.length >= 4}
                      onChange={(event) =>
                        setSelected((old) =>
                          event.target.checked ? [...old, run.id] : old.filter((id) => id !== run.id)
                        )
                      }
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        setDetail(run.id)
                        setBill(run.billed === undefined ? '' : String(run.billed))
                      }}>
                      <div className="truncate">
                        {run.provider} · {run.model.split('::').at(-1)} · {run.effort}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {new Date(run.date).toLocaleString()} · {run.mode} · {run.status} · {run.results.length}/
                        {run.planned}
                      </div>
                    </button>
                    <div className="text-right tabular-nums">
                      {summary.score}/100<div className="text-xs text-muted-foreground">{money(summary.cost)}</div>
                    </div>
                  </div>
                )
              })}
            </ScrollArea>
          )}
          {selected.length > 0 && (
            <div className="flex flex-col gap-2">
              <Button variant="outline" size="sm" onClick={toggleBlind}>
                {t(blind ? 'denar.benchmark.reveal' : 'denar.benchmark.blind')}
              </Button>
              {compared.length > 1 &&
                compared.some(
                  (run) =>
                    run.mode !== compared[0].mode ||
                    run.version !== compared[0].version ||
                    Boolean(run.cacheHint) !== Boolean(compared[0].cacheHint) ||
                    JSON.stringify(run.custom) !== JSON.stringify(compared[0].custom)
                ) && <p className="text-xs">{t('denar.benchmark.not_comparable')}</p>}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left">{t('denar.benchmark.test')}</th>
                      {compared.map((run, index) => (
                        <th key={run.id}>
                          {blind ? `Candidate ${String.fromCharCode(65 + index)}` : `${run.provider} · ${run.effort}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {!blind &&
                      [
                        { label: 'Score', value: (run: BenchmarkRun) => `${benchmarkSummary(run).score}/100` },
                        {
                          label: 'Reliability',
                          value: (run: BenchmarkRun) => `${Math.round(benchmarkSummary(run).reliability * 100)}%`
                        },
                        {
                          label: 'Input / output',
                          value: (run: BenchmarkRun) => {
                            const stats = benchmarkSummary(run)
                            return `${stats.input.toLocaleString()} / ${stats.output.toLocaleString()}`
                          }
                        },
                        {
                          label: 'Elapsed',
                          value: (run: BenchmarkRun) => `${(benchmarkSummary(run).elapsed / 1000).toFixed(1)}s`
                        },
                        { label: 'Estimated cost', value: (run: BenchmarkRun) => money(benchmarkSummary(run).cost) },
                        {
                          label: t('denar.benchmark.accuracy'),
                          value: (run: BenchmarkRun) => `${benchmarkDiagnostics(run).accuracy ?? '—'}/100`
                        },
                        {
                          label: t('denar.benchmark.reasoning_accuracy'),
                          value: (run: BenchmarkRun) => `${benchmarkDiagnostics(run).reasoningAccuracy ?? '—'}/100`
                        },
                        {
                          label: t('denar.benchmark.cache_hit'),
                          value: (run: BenchmarkRun) => {
                            const { hitRate } = benchmarkDiagnostics(run).cache
                            return hitRate === null ? '—' : `${(hitRate * 100).toFixed(1)}%`
                          }
                        },
                        {
                          label: t('denar.benchmark.cost_per_pass'),
                          value: (run: BenchmarkRun) => money(benchmarkDiagnostics(run).costPerPass)
                        }
                      ].map(({ label, value }) => (
                        <tr className="border-t border-border-subtle" key={label}>
                          <td className="p-1">{label}</td>
                          {compared.map((run) => (
                            <td className="p-1" key={run.id}>
                              {value(run)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    {casesForComparison(compared).map((id) => (
                      <tr key={id} className="border-t border-border-subtle align-top">
                        <td className="p-1">{id}</td>
                        {compared.map((run) => (
                          <td key={run.id} className="max-w-64 whitespace-pre-wrap break-all p-1">
                            {run.results.find((r) => r.id === id)?.text ||
                              run.results
                                .find((r) => r.id === id)
                                ?.toolCalls.map((call) => call.item)
                                .join(', ') ||
                              '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {!blind && ranked.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
              <h4 className="font-medium">{t('denar.benchmark.ranking')}</h4>
              <select className={CONTROL} value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
                <option value="quality">Quality</option>
                <option value="speed">Streaming latency</option>
                <option value="reliability">Reliability</option>
                <option value="cost">Estimated cost</option>
              </select>
              <p className="text-muted-foreground text-xs">
                {base?.mode} · {base?.effort} · {t('denar.benchmark.latest')}
              </p>
              {recommended ? (
                <p className="text-xs">
                  {t('denar.benchmark.recommended')}: {recommended.provider} · {recommended.model.split('::').at(-1)} ·
                  {money(benchmarkDiagnostics(recommended).costPerPass)} / {t('denar.benchmark.passed_task')}
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">{t('denar.benchmark.no_recommendation')}</p>
              )}
              {ranked.map((run, index) => {
                const stats = benchmarkSummary(run)
                return (
                  <div key={run.id} className="flex justify-between gap-2 text-xs">
                    <span>
                      {index + 1}. {run.provider} · {run.model.split('::').at(-1)}
                    </span>
                    <span>
                      {stats.score}/100 · {Math.round(stats.reliability * 100)}% · {stats.medianTtft ?? '—'} ms ·{' '}
                      {money(stats.cost)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
          {!blind &&
            activeDetail &&
            (() => {
              const stats = benchmarkSummary(activeDetail)
              const diagnostic = benchmarkDiagnostics(activeDetail)
              const cache = diagnostic.cache
              return (
                <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
                  <h4 className="font-medium">
                    {activeDetail.provider} · {activeDetail.effort}
                  </h4>
                  <p className="text-xs">
                    {stats.score}/100 · {Math.round(stats.reliability * 100)}% · {stats.input.toLocaleString()} in /{' '}
                    {stats.output.toLocaleString()} out · {stats.cached.toLocaleString()} cached ·{' '}
                    {(stats.elapsed / 1000).toFixed(1)} s · {money(stats.cost)}
                  </p>
                  <div className="rounded border border-border-subtle p-2 text-xs flex flex-col gap-1">
                    <h5 className="font-medium">{t('denar.benchmark.diagnostics')}</h5>
                    <p>
                      {t('denar.benchmark.accuracy')}: {diagnostic.accuracy ?? '—'}/100 · {diagnostic.passed}/
                      {diagnostic.planned} {t('denar.benchmark.passed_task')}
                    </p>
                    <p>
                      {t('denar.benchmark.reasoning_accuracy')}: {diagnostic.reasoningAccuracy ?? '—'}/100 ·{' '}
                      {t('denar.benchmark.reasoning_usage')}: {diagnostic.reasoningTokens ?? '—'} (
                      {diagnostic.reasoningReported}/{activeDetail.results.length})
                    </p>
                    <p>
                      {t('denar.benchmark.cache_hit')}:{' '}
                      {cache.hitRate === null ? '—' : `${(cache.hitRate * 100).toFixed(1)}%`} · {cache.reportedRepeats}/
                      {cache.plannedRepeats} {t('denar.benchmark.cache_observed')} · {cache.hits}{' '}
                      {t('denar.benchmark.cache_hits')}
                    </p>
                    <p>
                      {t('denar.benchmark.cache_write_usage')}: {cache.writeTokens?.toLocaleString() ?? '—'} (
                      {cache.writeReported}/{activeDetail.results.length}) · {money(cache.writeCost)}
                    </p>
                    <p>
                      {t('denar.benchmark.no_cache_cost')}: {money(cache.noCacheCost)} ·{' '}
                      {t('denar.benchmark.cache_savings')}: {money(cache.estimatedSavings)}
                    </p>
                    <p>
                      {t('denar.benchmark.cost_per_pass')}: {money(diagnostic.costPerPass)}
                    </p>
                    <p>
                      {t('denar.benchmark.reported_model')}: {diagnostic.reportedModels.join(', ') || '—'} ·{' '}
                      {t(
                        diagnostic.reportedMatch === 'matches'
                          ? 'denar.benchmark.identity_matches'
                          : diagnostic.reportedMatch === 'different'
                            ? 'denar.benchmark.identity_different'
                            : 'denar.benchmark.identity_unreported'
                      )}{' '}
                      ({diagnostic.reportedCount}/{activeDetail.results.length})
                    </p>
                    <p className="text-muted-foreground">{t('denar.benchmark.evidence_note')}</p>
                    {diagnostic.categories.map((c) => (
                      <p key={c.category}>
                        {c.category}: {c.passed}/{c.planned} · {c.observed} {t('denar.benchmark.observed')}
                      </p>
                    ))}
                  </div>
                  {benchmarkRegression(activeDetail, history.slice(history.indexOf(activeDetail) + 1)).map(
                    (warning) => (
                      <p key={warning} className="text-xs">
                        {warning}
                      </p>
                    )
                  )}
                  <label className="flex flex-col gap-1">
                    {t('denar.benchmark.invoice')}
                    <div className="flex gap-2">
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        value={bill}
                        onChange={(event) => setBill(event.target.value)}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!rateValid(bill) || running}
                        onClick={() => persist({ ...activeDetail, billed: Number(bill) })}>
                        {t('denar.benchmark.save')}
                      </Button>
                    </div>
                  </label>
                  {activeDetail.billed !== undefined && (
                    <p className="text-xs">
                      {t('denar.benchmark.billing_delta')}:{' '}
                      {stats.cost === null ? '—' : money(activeDetail.billed - stats.cost)}
                    </p>
                  )}
                  <ScrollArea className="max-h-80">
                    {activeDetail.results.map((result) => (
                      <details key={result.id} className="border-b border-border-subtle py-1 text-xs">
                        <summary className="cursor-pointer">
                          {result.id} ·{' '}
                          {result.points ? `${result.earned}/${result.points}` : t('denar.benchmark.manual_label')} ·{' '}
                          {(result.elapsedMs / 1000).toFixed(1)}s · {money(result.cost)}
                        </summary>
                        {result.points > 0 && (
                          <p>
                            {t('denar.benchmark.expected')}:{' '}
                            {benchmarkCases(activeDetail.mode, activeDetail.custom)
                              .find((item) => item.id === result.id)
                              ?.calls?.join(', ') ||
                              benchmarkCases(activeDetail.mode, activeDetail.custom).find(
                                (item) => item.id === result.id
                              )?.expected}
                          </p>
                        )}
                        {result.id === 'custom' && activeDetail.custom?.evaluation === 'manual' && (
                          <div className="flex flex-col gap-1">
                            <p>
                              {t('denar.benchmark.rubric')}: {activeDetail.custom.expected}
                            </p>
                            <p>
                              {t('denar.benchmark.manual_label')}: {activeDetail.customReview ?? '—'}
                            </p>
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={running}
                                onClick={() => persist({ ...activeDetail, customReview: 'pass' })}>
                                Pass
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={running}
                                onClick={() => persist({ ...activeDetail, customReview: 'fail' })}>
                                Fail
                              </Button>
                            </div>
                          </div>
                        )}
                        <pre className="whitespace-pre-wrap break-all">
                          {result.error ?? (result.text || JSON.stringify(result.toolCalls))}
                        </pre>
                        {result.reportedModel && (
                          <p>
                            {t('denar.benchmark.reported_model')}: {result.reportedModel}
                          </p>
                        )}
                        <p>
                          {result.inputTokens ?? '—'} in / {result.outputTokens ?? '—'} out ·{' '}
                          {result.reasoningTokens ?? '—'} reasoning · {result.cacheReadTokens ?? '—'} cache read ·{' '}
                          {result.cacheWriteTokens ?? '—'} cache write · TTFT {result.ttftMs ?? '—'} ms
                        </p>
                      </details>
                    ))}
                  </ScrollArea>
                </div>
              )
            })()}
        </div>
      )}
    </section>
  )
}
function casesForComparison(runs: BenchmarkRun[]) {
  return [...new Set(runs.flatMap((run) => run.results.map((result) => result.id)))]
}
