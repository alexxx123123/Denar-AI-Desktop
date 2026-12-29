import { ChevronDown } from 'lucide-react'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'
import { cn } from '@cherrystudio/ui/lib/utils'
import ModelAvatar from '@renderer/components/Avatar/ModelAvatar'
import { useProviderDisplayName } from '@renderer/hooks/useProvider'
import { createDurationFormatter } from '@renderer/utils/time'
import type { LocalAgentTurnUsage } from '@shared/ai/localAgentUsage'
import type { AiUsageRecordEntry } from '@shared/data/types/aiUsageRecord'
import type { DenarInputStep } from '@shared/data/types/message'

import type { MessageListItem } from '../types'
import { getMessageListItemModel } from '../utils/messageListItem'
import {
  buildMessagePerformanceViewModel,
  getMessageTokenUsage,
  type MessagePerformanceLaneId,
  type MessagePerformanceViewModel
} from './messagePerformance'

const PRIMARY_METRIC_FONT_SIZES = [16, 14, 12, 10] as const

function fitPrimaryMetricValue(element: HTMLElement) {
  element.style.whiteSpace = 'nowrap'
  element.style.overflowWrap = 'normal'

  for (const fontSize of PRIMARY_METRIC_FONT_SIZES) {
    element.style.fontSize = `${fontSize}px`
    if (element.scrollWidth <= element.clientWidth) return
  }

  element.style.whiteSpace = 'normal'
  element.style.overflowWrap = 'anywhere'
}

function PrimaryMetric({ label, value, testId }: { label: string; value: string; testId: string }) {
  const valueRef = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const element = valueRef.current
    if (!element) return

    fitPrimaryMetricValue(element)
    const handleResize = () => fitPrimaryMetricValue(element)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [value])

  return (
    <div data-testid={testId} className="min-w-0 rounded-md bg-background-subtle px-3 py-2.5">
      <dt className="truncate text-[11px] text-muted-foreground leading-4" title={label}>
        {label}
      </dt>
      <dd
        ref={valueRef}
        className="mt-1 whitespace-nowrap font-semibold text-base text-foreground tabular-nums leading-5"
        title={value}>
        {value}
      </dd>
    </div>
  )
}

function DetailMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-foreground-tertiary leading-4">{label}</dt>
      <dd className="truncate text-muted-foreground text-xs tabular-nums leading-5" title={value}>
        {value}
      </dd>
    </div>
  )
}

const PERFORMANCE_LANES: readonly MessagePerformanceLaneId[] = ['model', 'tool', 'approval', 'other']

function PerformanceBreakdown({
  performance,
  formatMilliseconds,
  laneLabel,
  legacySegmentLabel
}: {
  performance: MessagePerformanceViewModel
  formatMilliseconds: (value: number) => string
  laneLabel: (lane: MessagePerformanceLaneId) => string
  legacySegmentLabel: (id: string) => string
}) {
  if (
    performance.startedAt === undefined ||
    performance.completedAt === undefined ||
    performance.completedAt <= performance.startedAt
  ) {
    return null
  }

  const totalDuration = performance.completedAt - performance.startedAt
  const legacyIntervals = performance.intervals.filter((interval) => interval.id.startsWith('legacy-'))

  if (legacyIntervals.length > 0) {
    return (
      <div className="space-y-2" data-testid="message-performance-breakdown">
        {legacyIntervals.map((interval) => {
          const duration = interval.completedAt - interval.startedAt
          const width = Math.max(2, (duration / totalDuration) * 100)

          return (
            <div key={interval.id}>
              <div className="mb-1 flex items-center justify-between gap-3 text-[11px] leading-4">
                <span className="truncate text-muted-foreground">{legacySegmentLabel(interval.id)}</span>
                <span className="shrink-0 text-foreground-tertiary tabular-nums">{formatMilliseconds(duration)}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-background-subtle">
                <span className="block h-full rounded-full bg-foreground/55" style={{ width: `${width}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  const visibleLanes = PERFORMANCE_LANES.map((lane) => ({
    lane,
    intervals: performance.intervals.filter((interval) => interval.lane === lane)
  })).filter(({ intervals }) => intervals.length > 0)

  if (visibleLanes.length === 0) return null

  return (
    <div className="space-y-2" data-testid="message-performance-breakdown">
      {visibleLanes.map(({ lane, intervals }) => (
        <div key={lane} className="grid grid-cols-[4rem_1fr] items-center gap-2">
          <span className="truncate text-[11px] text-muted-foreground leading-4">{laneLabel(lane)}</span>
          <div className="relative h-2 overflow-hidden rounded-full bg-background-subtle">
            {intervals.map((interval) => {
              const left = Math.max(0, ((interval.startedAt - performance.startedAt!) / totalDuration) * 100)
              const width = Math.max(0.75, ((interval.completedAt - interval.startedAt) / totalDuration) * 100)
              const label = interval.label ?? laneLabel(interval.lane)

              return (
                <span
                  key={interval.id}
                  className={cn(
                    'absolute inset-y-0 rounded-full',
                    lane === 'other' ? 'bg-foreground/20' : 'bg-foreground/55'
                  )}
                  style={{ left: `${left}%`, width: `${Math.min(width, 100 - left)}%` }}
                  title={`${label} · ${formatMilliseconds(interval.completedAt - interval.startedAt)}`}
                />
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Below this floor a real cost would render as an exact zero, which is
 * indistinguishable from an unpriced request — show it as a "less than" instead.
 */
const COST_DISPLAY_FLOOR = 0.000001

function formatCost(cost: number, currencyFormatter: Intl.NumberFormat): string {
  if (cost > 0 && cost < COST_DISPLAY_FLOOR) {
    return `<${currencyFormatter.format(COST_DISPLAY_FLOOR)}`
  }

  return currencyFormatter.format(cost)
}

function NativeTurnUsage({ summary }: { summary: LocalAgentTurnUsage }) {
  const { t, i18n } = useTranslation()
  return (
    <section className="space-y-2 p-3 text-xs" data-testid="native-turn-usage">
      <h3 className="font-medium">{t('settings.usage.local.turn')}</h3>
      <dl className="grid grid-cols-3 gap-2">
        {(
          [
            ['inputTokens', 'settings.usage.local.inputTokens'],
            ['outputTokens', 'settings.usage.local.outputTokens'],
            ['totalTokens', 'settings.usage.local.totalTokens'],
            ['noCacheTokens', 'chat.message.token_details.uncached'],
            ['cacheReadTokens', 'chat.message.token_details.cache_read'],
            ['cacheWriteTokens', 'chat.message.token_details.cache_write'],
            ['reasoningTokens', 'chat.message.token_details.reasoning']
          ] as const
        ).map(([key, label]) =>
          summary.usage[key] !== undefined ? (
            <DetailMetric key={key} label={t(label)} value={summary.usage[key].toLocaleString(i18n.resolvedLanguage)} />
          ) : null
        )}
      </dl>
      <p className="text-muted-foreground">
        {t(summary.correlation === 'gateway' ? 'settings.usage.local.correlated' : 'settings.usage.local.unknown')}
      </p>
    </section>
  )
}

const INPUT_COMPONENTS = ['system', 'memory', 'user', 'history', 'toolResults', 'media', 'tools'] as const

function InputTokenInspector({
  steps,
  records
}: {
  steps: readonly DenarInputStep[]
  records: readonly AiUsageRecordEntry[]
}) {
  const { t } = useTranslation()
  const [copyStatus, setCopyStatus] = useState('')
  const fmt = (n: number | undefined | null) => (n == null ? '—' : n.toLocaleString())
  const estimate = (step: DenarInputStep) => INPUT_COMPONENTS.reduce((sum, key) => sum + step[key], 0)
  const paired = steps.filter((step) => step.reportedInput !== undefined)
  const pairedEstimate = paired.reduce((sum, step) => sum + estimate(step), 0)
  const pairedReported = paired.reduce((sum, step) => sum + (step.reportedInput ?? 0), 0)
  const reconciliation = {
    inspectedSteps: steps.length,
    pairedSteps: paired.length,
    estimatedInputForPairedSteps: paired.length ? pairedEstimate : null,
    reportedInputForPairedSteps: paired.length ? pairedReported : null,
    reportedMinusEstimated: paired.length ? pairedReported - pairedEstimate : null
  }
  const signed = (n: number | undefined | null) => (n != null && n > 0 ? '+' + fmt(n) : fmt(n))
  const copy = async () => {
    try {
      // Deliberately exclude tool names, provider IDs, credential metadata, input text and outputs.
      const safeSteps = steps.map(({ offered, called, ...counts }) => ({
        ...counts,
        runId: undefined,
        offeredCount: offered.length,
        calledCount: called.length
      }))
      const safeRecords = records.map(
        ({
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          reasoningTokens,
          cost,
          costCurrency,
          costSource,
          timeCompletionMs
        }) => ({
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          reasoningTokens,
          cost,
          costCurrency,
          costSource,
          timeCompletionMs
        })
      )
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            schema: 2,
            reconciliation,
            source: 'estimated SDK steps and recorded provider usage',
            steps: safeSteps,
            records: safeRecords
          },
          null,
          2
        )
      )
      setCopyStatus(t('denar.diagnostics.copied'))
    } catch {
      setCopyStatus(t('denar.diagnostics.copy_error'))
    }
  }
  return (
    <section className="space-y-2 border-t border-border-subtle pt-2 text-xs" data-testid="denar-input-inspector">
      <h3 className="font-medium">{t('denar.diagnostics.title')}</h3>
      <p className="text-[11px] text-muted-foreground">{t('denar.diagnostics.note')}</p>
      {steps.length > 0 && (
        <div className="space-y-1 rounded-md border border-border-subtle p-2" data-testid="denar-input-reconciliation">
          <p>{t('denar.diagnostics.coverage', { paired: paired.length, inspected: steps.length })}</p>
          <div className="flex justify-between gap-2">
            <span>{t('denar.diagnostics.pairedEstimate')}</span>
            <span>{fmt(reconciliation.estimatedInputForPairedSteps)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{t('denar.diagnostics.pairedReported')}</span>
            <span>{fmt(reconciliation.reportedInputForPairedSteps)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>{t('denar.diagnostics.difference')}</span>
            <span>{signed(reconciliation.reportedMinusEstimated)}</span>
          </div>
          {paired.length < steps.length && <p className="text-muted-foreground">{t('denar.diagnostics.missing')}</p>}
        </div>
      )}
      {!steps.length ? (
        <p className="text-muted-foreground">{t('denar.diagnostics.empty')}</p>
      ) : (
        steps.map((step, index) => {
          const estimated = estimate(step)
          return (
            <details
              key={step.runId ? step.runId + ':' + step.step : step.step}
              className="rounded-md border border-border-subtle p-2"
              open={steps.length === 1 || undefined}>
              <summary className="cursor-pointer font-medium">
                {t('denar.diagnostics.step', { step: index + 1 })} · {fmt(step.reportedInput)} /{' '}
                {fmt(step.reportedOutput)}
              </summary>
              <div className="mt-2 space-y-1">
                {INPUT_COMPONENTS.map((key) => (
                  <div key={key} className="space-y-0.5">
                    <div className="flex justify-between gap-2">
                      <span>{t('denar.diagnostics.' + key)}</span>
                      <span className="tabular-nums">{fmt(step[key])}</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded bg-background-subtle">
                      <div
                        className="h-full rounded bg-foreground/50"
                        style={{ width: `${estimated ? (step[key] / estimated) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                ))}
                <div className="flex justify-between gap-2 font-medium">
                  <span>{t('denar.diagnostics.estimate')}</span>
                  <span>{fmt(estimated)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('denar.diagnostics.difference')}</span>
                  <span>{signed(step.reportedInput === undefined ? undefined : step.reportedInput - estimated)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('denar.diagnostics.messages')}</span>
                  <span>{step.messageCount}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('denar.smart.cached')}</span>
                  <span>{fmt(step.cacheRead)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>{t('chat.message.token_details.reasoning')}</span>
                  <span>{fmt(step.reasoning)}</span>
                </div>
                {step.memoryMatches?.length ? (
                  <p className="text-muted-foreground">
                    {t('denar.diagnostics.memoryMatches')} ({step.memoryMatches.length}):{' '}
                    {step.memoryMatches.map((reason) => t('denar.diagnostics.reason.' + reason)).join(', ')}
                  </p>
                ) : null}
                <p className="break-all text-muted-foreground">
                  {t('denar.diagnostics.offered')} ({step.offered.length}): {step.offered.join(', ') || '—'}
                </p>
                <p className="break-all text-muted-foreground">
                  {t('denar.diagnostics.called')} ({step.called.length}): {step.called.join(', ') || '—'}
                </p>
                <p className="text-[11px] text-muted-foreground">{step.tokenizer}</p>
              </div>
            </details>
          )
        })
      )}
      {steps.length >= 20 ? <p className="text-muted-foreground">{t('denar.diagnostics.more')}</p> : null}
      <Button variant="outline" size="sm" className="w-full" onClick={() => void copy()}>
        {t('denar.diagnostics.copy')}
      </Button>
      <span role="status" className="text-muted-foreground">
        {copyStatus}
      </span>
    </section>
  )
}

const MessageTokenDetailsCard = ({
  message,
  records = [],
  showMoreDetails = false,
  showThroughput = true,
  isLoadingDetails = false,
  onShowMoreDetailsChange
}: {
  message: MessageListItem
  records?: readonly AiUsageRecordEntry[]
  showMoreDetails?: boolean
  showThroughput?: boolean
  isLoadingDetails?: boolean
  onShowMoreDetailsChange?: (show: boolean) => void
}) => {
  const { t, i18n } = useTranslation()
  const moreDetailsId = useId()
  const stats = message.stats ?? {}
  const route = message.turnOptions?.smartRoute
  const effort = message.turnOptions?.reasoningEffort
  const model = getMessageListItemModel(message)
  const providerName = useProviderDisplayName(model?.provider)
  const locale = i18n.resolvedLanguage
  const numberFormatter = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const decimalFormatter = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale])
  const durationFormatter = useMemo(() => createDurationFormatter(locale), [locale])
  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }),
    [locale]
  )

  if (message.role === 'assistant' && message.status === 'success' && message.turnOptions?.localExecution) {
    return (
      <div className="space-y-3 p-3 text-popover-foreground">
        <div className="font-semibold">Denar Local</div>
        <p className="text-xs text-muted-foreground">{t('denar.smart.local_execution')}</p>
        <div className="grid grid-cols-2 gap-3">
          <DetailMetric label={t('denar.smart.local_input')} value="0" />
          <DetailMetric label={t('denar.smart.local_output')} value="0" />
          <DetailMetric label={t('denar.smart.local_requests')} value="0" />
          <DetailMetric label={t('denar.smart.local_cost')} value="$0.00" />
        </div>
      </div>
    )
  }

  if (!message.stats && !message.localTurnUsage) return null

  const hasProviderUsage =
    [stats.inputTokens, stats.outputTokens, stats.totalTokens].some((value) => value !== undefined) ||
    !!(stats.requestCount || stats.costs?.length)
  const nativeSummary = hasProviderUsage ? undefined : message.localTurnUsage
  const nativeUsage = nativeSummary?.usage
  const { inputTokens, outputTokens, totalTokens } = nativeUsage ?? getMessageTokenUsage(stats)
  const reasoningTokens = Math.min(
    Math.max(nativeUsage?.reasoningTokens ?? stats.outputTokenDetails?.reasoningTokens ?? 0, 0),
    outputTokens ?? 0
  )
  const cacheReadTokens = nativeUsage?.cacheReadTokens ?? stats.inputTokenDetails?.cacheReadTokens ?? 0
  const cacheWriteTokens = nativeUsage?.cacheWriteTokens ?? stats.inputTokenDetails?.cacheWriteTokens ?? 0
  const noCacheTokens = nativeUsage?.noCacheTokens ?? stats.inputTokenDetails?.noCacheTokens ?? 0
  const performance = buildMessagePerformanceViewModel(stats, records)
  const showTotalTokens =
    totalTokens !== undefined &&
    (nativeUsage !== undefined ||
      (inputTokens === undefined && outputTokens === undefined && performance.modelTokensPerSecond === undefined))
  const createdAt = Date.parse(message.createdAt)
  const createdAtLabel = Number.isFinite(createdAt) ? dateFormatter.format(new Date(createdAt)) : undefined
  const formatTokens = (value: number) =>
    t('chat.message.token_details.tokens', { value: numberFormatter.format(value) })
  const unavailableLabel = t('chat.message.token_details.unavailable')
  const formatOptionalTokens = (value: number | undefined) =>
    value === undefined ? unavailableLabel : formatTokens(value)
  const formatMilliseconds = durationFormatter
  const costLabel = stats.costs
    ?.map((cost) =>
      formatCost(
        cost.amount,
        new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: cost.currency,
          maximumFractionDigits: 6
        })
      )
    )
    .join(' · ')
  const providerReportedRequestCount =
    stats.costs?.reduce((sum, cost) => sum + cost.providerReportedRequestCount, 0) ?? 0
  const computedRequestCount = stats.costs?.reduce((sum, cost) => sum + cost.computedRequestCount, 0) ?? 0
  const costSourceLabel =
    providerReportedRequestCount > 0 && computedRequestCount === 0
      ? t('chat.message.token_details.cost_billed')
      : computedRequestCount > 0 && providerReportedRequestCount === 0
        ? t('chat.message.token_details.cost_estimated')
        : undefined
  const speedLabel =
    !showThroughput || performance.modelTokensPerSecond === undefined
      ? unavailableLabel
      : t('chat.message.token_details.tokens_per_second_value', {
          value: decimalFormatter.format(performance.modelTokensPerSecond)
        })
  const detailMetrics = [
    reasoningTokens > 0
      ? {
          id: 'reasoning',
          label: t('chat.message.token_details.reasoning'),
          value: formatTokens(reasoningTokens)
        }
      : undefined,
    cacheReadTokens > 0
      ? {
          id: 'cache-read',
          label: t('chat.message.token_details.cache_read'),
          value: formatTokens(cacheReadTokens)
        }
      : undefined,
    cacheWriteTokens > 0
      ? {
          id: 'cache-write',
          label: t('chat.message.token_details.cache_write'),
          value: formatTokens(cacheWriteTokens)
        }
      : undefined,
    noCacheTokens > 0
      ? {
          id: 'uncached',
          label: t('chat.message.token_details.uncached'),
          value: formatTokens(noCacheTokens)
        }
      : undefined,
    performance.timeFirstTokenMs !== undefined
      ? {
          id: 'time-to-first-token',
          label: t('chat.message.token_details.time_to_first_token'),
          value: formatMilliseconds(performance.timeFirstTokenMs)
        }
      : undefined,
    showThroughput && performance.endToEndTokensPerSecond !== undefined
      ? {
          id: 'end-to-end-throughput',
          label: t('chat.message.token_details.end_to_end_throughput'),
          value: t('chat.message.token_details.tokens_per_second_value', {
            value: decimalFormatter.format(performance.endToEndTokensPerSecond)
          })
        }
      : undefined,
    performance.totalDurationMs !== undefined
      ? {
          id: 'total-duration',
          label: t('chat.message.token_details.total_duration'),
          value: formatMilliseconds(performance.totalDurationMs)
        }
      : undefined
  ].filter((metric): metric is { id: string; label: string; value: string } => metric !== undefined)
  const hasPerformanceBreakdown =
    performance.startedAt !== undefined &&
    performance.completedAt !== undefined &&
    performance.completedAt > performance.startedAt &&
    performance.intervals.length > 0
  const laneLabels: Record<MessagePerformanceLaneId, string> = {
    model: t('chat.message.token_details.lane_model'),
    tool: t('chat.message.token_details.lane_tool'),
    approval: t('chat.message.token_details.lane_approval'),
    other: t('chat.message.token_details.lane_other')
  }

  return (
    <div className="text-popover-foreground">
      {message.localTurnUsage && !nativeSummary ? <NativeTurnUsage summary={message.localTurnUsage} /> : null}
      <header className="flex min-w-0 items-center gap-2.5 p-3">
        {model ? (
          <ModelAvatar
            model={model}
            size={32}
            className="-outline-offset-1 shrink-0 outline outline-1 outline-border"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-foreground text-sm leading-5" title={model?.name}>
            {nativeSummary
              ? (nativeSummary.model ?? t('settings.usage.local.turn'))
              : (model?.name ?? model?.id ?? message.modelId)}
          </div>
          {nativeSummary ? (
            nativeSummary.model ? (
              <div className="truncate text-muted-foreground text-xs leading-5">{t('settings.usage.local.turn')}</div>
            ) : null
          ) : providerName ? (
            <div className="truncate text-muted-foreground text-xs leading-5" title={providerName}>
              {providerName}
            </div>
          ) : null}
        </div>
        {createdAtLabel ? (
          <time
            dateTime={message.createdAt}
            className="max-w-40 shrink-0 truncate text-right text-[11px] text-foreground-tertiary leading-4"
            title={createdAtLabel}>
            {createdAtLabel}
          </time>
        ) : null}
      </header>

      <div className="space-y-3 border-border-subtle border-t p-3">
        {costLabel || stats.unpricedRequestCount ? (
          <div
            data-testid="message-cost"
            className="flex min-w-0 items-center justify-between gap-3 border-border-subtle border-b pb-3 text-xs leading-5">
            <span className="truncate text-foreground-tertiary">{t('chat.message.token_details.cost')}</span>
            <span className="flex shrink-0 items-center gap-1.5 leading-5">
              {costSourceLabel ? (
                <span className="text-[11px] text-foreground-tertiary leading-5">{costSourceLabel}</span>
              ) : null}
              <span className="font-semibold text-base text-foreground tabular-nums leading-5">
                {costLabel ?? t('settings.provider.billing.unpriced')}
              </span>
              {costLabel && !!stats.unpricedRequestCount && (
                <span className="text-[11px]">{t('denar.smart.partial_cost')}</span>
              )}
            </span>
          </div>
        ) : null}
        <dl className="grid grid-cols-3 gap-2" data-testid="message-primary-metrics">
          <PrimaryMetric
            testId="message-metric-input"
            label={t('chat.message.token_details.input')}
            value={formatOptionalTokens(inputTokens)}
          />
          <PrimaryMetric
            testId="message-metric-output"
            label={t('chat.message.token_details.output')}
            value={formatOptionalTokens(outputTokens)}
          />
          {showTotalTokens ? (
            <PrimaryMetric
              testId="message-metric-total"
              label={t('settings.usage.local.totalTokens')}
              value={formatTokens(totalTokens)}
            />
          ) : (
            <PrimaryMetric
              testId="message-metric-speed"
              label={t('chat.message.token_details.model_throughput')}
              value={speedLabel}
            />
          )}
        </dl>

        {effort || route ? (
          <section className="space-y-2 rounded-md border border-border-subtle p-2" data-testid="denar-routing-receipt">
            <h3 className="text-xs font-medium">{t('denar.smart.receipt')}</h3>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
              <DetailMetric label={t('denar.smart.requested_effort')} value={effort ?? 'default'} />
              <DetailMetric
                label={t('denar.smart.routing_mode')}
                value={
                  route ? t(route.automatic ? 'denar.smart.auto' : 'denar.smart.manual') : t('denar.smart.unknown')
                }
              />
              {route ? (
                <>
                  <DetailMetric label={t('denar.smart.task')} value={t('denar.smart.task.' + route.task)} />
                  <DetailMetric label={t('denar.smart.routing_tokens')} value="0" />
                  {route.omittedHistoryMessages !== undefined ? (
                    <DetailMetric
                      label={t('denar.diagnostics.excluded')}
                      value={numberFormatter.format(route.omittedHistoryMessages)}
                    />
                  ) : null}
                  <DetailMetric
                    label={t('denar.smart.model_changed')}
                    value={t(route.changedModel ? 'denar.smart.yes' : 'denar.smart.no')}
                  />
                  <DetailMetric
                    label={t('denar.smart.tools_omitted')}
                    value={t(route.lean ? 'denar.smart.yes' : 'denar.smart.no')}
                  />
                  {stats.denarInputSteps?.length ? (
                    <DetailMetric
                      label={t('denar.smart.mcp_offered')}
                      value={numberFormatter.format(
                        stats.denarInputSteps[0].offered.filter((name) => name.startsWith('mcp__')).length
                      )}
                    />
                  ) : null}
                </>
              ) : null}
            </dl>
            <p className="text-[11px] text-muted-foreground">{t('denar.smart.receipt_hint')}</p>
          </section>
        ) : null}

        {detailMetrics.length > 0 ? (
          <dl
            className={cn('grid grid-cols-2 gap-x-4 gap-y-2', !costLabel && 'border-border-subtle border-t pt-2')}
            data-testid="message-secondary-metrics">
            {detailMetrics.map((metric) => (
              <DetailMetric key={metric.id} label={metric.label} value={metric.value} />
            ))}
          </dl>
        ) : null}

        {nativeSummary ? (
          <p className="text-[11px] text-muted-foreground leading-4">
            {t(
              nativeSummary.correlation === 'gateway'
                ? 'settings.usage.local.correlated'
                : 'settings.usage.local.unknown'
            )}
          </p>
        ) : null}

        {hasPerformanceBreakdown ||
        !!stats.denarInputSteps?.length ||
        records.length > 0 ||
        (stats.runtimeTiming !== undefined && isLoadingDetails) ? (
          <div className={cn('pt-1', (detailMetrics.length > 0 || !costLabel) && 'border-border-subtle border-t')}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-between px-1 text-muted-foreground shadow-none"
              aria-expanded={showMoreDetails}
              aria-controls={moreDetailsId}
              onClick={() => onShowMoreDetailsChange?.(!showMoreDetails)}>
              {t(
                showMoreDetails ? 'chat.message.token_details.less_details' : 'chat.message.token_details.more_details'
              )}
              <ChevronDown
                aria-hidden="true"
                className={cn('size-3.5 transition-transform duration-150', showMoreDetails && 'rotate-180')}
              />
            </Button>

            {showMoreDetails ? (
              <section id={moreDetailsId} className="space-y-2 pt-2">
                <InputTokenInspector steps={stats.denarInputSteps ?? []} records={records} />
                <h3 className="font-medium text-foreground text-xs leading-5">
                  {t('chat.message.token_details.runtime_breakdown')}
                </h3>
                {isLoadingDetails ? (
                  <div className="text-[11px] text-foreground-tertiary leading-4">{t('common.loading')}</div>
                ) : (
                  <PerformanceBreakdown
                    performance={performance}
                    formatMilliseconds={formatMilliseconds}
                    laneLabel={(lane) => laneLabels[lane]}
                    legacySegmentLabel={(id) => {
                      switch (id) {
                        case 'legacy-waiting-first-token':
                          return t('chat.message.token_details.waiting_first_token')
                        case 'legacy-reasoning-time':
                          return t('chat.message.token_details.reasoning_time')
                        default:
                          return t('chat.message.token_details.text_generation')
                      }
                    }}
                  />
                )}
                {!isLoadingDetails && records.length > 0 ? (
                  <div className="space-y-1 border-t border-border-subtle pt-2" data-testid="denar-request-breakdown">
                    <h3 className="text-xs font-medium">
                      {t('denar.smart.requests')} ({records.reduce((sum, entry) => sum + entry.requestCount, 0)})
                    </h3>
                    {records.slice(0, 20).map((entry, index) => (
                      <div
                        key={entry.requestId}
                        className="flex justify-between gap-2 text-[11px] text-muted-foreground">
                        <span>
                          #{index + 1} {entry.modelName ?? entry.modelId ?? '—'}
                        </span>
                        <span className="tabular-nums">
                          {formatOptionalTokens(entry.inputTokens ?? undefined)} /{' '}
                          {formatOptionalTokens(entry.outputTokens ?? undefined)} · {t('denar.smart.cached')}{' '}
                          {formatOptionalTokens(entry.cacheReadTokens ?? undefined)}
                          {entry.cost != null && entry.costCurrency
                            ? ' · ' +
                              formatCost(
                                entry.cost,
                                new Intl.NumberFormat(locale, {
                                  style: 'currency',
                                  currency: entry.costCurrency,
                                  maximumFractionDigits: 6
                                })
                              )
                            : ''}
                        </span>
                      </div>
                    ))}
                    {records.length > 20 ? (
                      <p className="text-[11px] text-muted-foreground">{t('denar.smart.requests_truncated')}</p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default MessageTokenDetailsCard
