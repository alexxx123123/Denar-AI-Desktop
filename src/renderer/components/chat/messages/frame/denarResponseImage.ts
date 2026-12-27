import { dataApiService } from '@renderer/data/DataApiService'
import { isAgentSessionTopic } from '@shared/ai/agentSessionTopic'
import type { AiUsageRecordEntry } from '@shared/data/types/aiUsageRecord'

import type { MessageListItem } from '../types'
import { buildMessagePerformanceViewModel } from './messagePerformance'

const number = (value: number | null | undefined) => (value == null ? 'Not recorded' : value.toLocaleString('en-US'))
const milliseconds = (value: number | null | undefined) =>
  value == null ? 'Not recorded' : (value / 1000).toFixed(2) + ' s'

/** Only display non-secret metadata already recorded for this response. No provider requests. */
export function responseStatisticsLines(
  message: MessageListItem,
  records: readonly AiUsageRecordEntry[],
  incomplete = false
): string[] {
  const stats = message.stats
  const route = message.turnOptions?.smartRoute
  const performance = stats ? buildMessagePerformanceViewModel(stats, records) : undefined
  const invocations = records.filter((record) => record.recordKind === 'invocation')
  if (
    message.role === 'assistant' &&
    message.status === 'success' &&
    message.turnOptions?.localExecution &&
    invocations.length === 0
  )
    return [
      'Denar AI | Response statistics',
      'Denar Local · Deterministic on-device execution',
      'API input: 0 · API output: 0 · API requests: 0 · API cost: $0.00'
    ]
  const model = message.model ?? message.messageSnapshot?.model
  const costs = stats?.costs
    ?.map(
      (cost) =>
        `${cost.currency} ${cost.amount.toFixed(6)} (${cost.providerReportedRequestCount ? 'includes provider-reported' : 'estimated'})`
    )
    .join(' · ')
  return [
    'Denar AI | Response statistics',
    'Model: ' +
      (model?.name ?? invocations[0]?.modelName ?? 'Not recorded') +
      ' · Provider: ' +
      (invocations[0]?.providerName ?? model?.provider ?? 'Not recorded'),
    'Input: ' +
      number(stats?.inputTokens) +
      ' · Output: ' +
      number(stats?.outputTokens) +
      ' · Total: ' +
      number(stats?.totalTokens),
    'Cache read: ' +
      number(stats?.inputTokenDetails?.cacheReadTokens) +
      ' · Reasoning: ' +
      number(stats?.outputTokenDetails?.reasoningTokens),
    'Estimated / reported cost: ' +
      (costs || 'Not recorded') +
      (stats?.unpricedRequestCount ? ' · Unpriced requests: ' + stats.unpricedRequestCount : ''),
    'Duration: ' +
      milliseconds(performance?.totalDurationMs) +
      ' · First token: ' +
      milliseconds(performance?.timeFirstTokenMs),
    'End-to-end throughput: ' + (performance?.endToEndTokensPerSecond?.toFixed(1) ?? 'Not recorded') + ' tokens/s',
    'Requested reasoning: ' +
      (message.turnOptions?.reasoningEffort ?? 'default') +
      ' · Routing: ' +
      (route ? (route.automatic ? 'Smart Auto' : 'Manual') : 'Not recorded'),
    'Task: ' +
      (route?.task ?? 'Not recorded') +
      (route ? ' · Routing API tokens: 0 · Model switched: ' + (route.changedModel ? 'Yes' : 'No') : ''),
    'Recorded API invocations: ' + invocations.length + (incomplete ? ' (partial)' : ''),
    ...invocations.map(
      (record, index) =>
        `#${index + 1} ${record.modelName ?? record.modelId ?? 'Model'} | Input ${number(record.inputTokens)} | Output ${number(record.outputTokens)} | Cache ${number(record.cacheReadTokens)} | Reasoning ${number(record.reasoningTokens)} | ${milliseconds(record.timeCompletionMs)} | ${record.cost == null ? 'Cost not recorded' : (record.costCurrency ?? '') + ' ' + record.cost.toFixed(6) + ' (' + (record.costSource ?? 'unknown') + ')'}`
    ),
    ...(incomplete ? ['Some request details could not be loaded; aggregate values are shown as recorded.'] : []),
    'Local usage records; estimated prices and routing are not proof of provider billing or model identity.'
  ]
}

export async function readResponseStatistics(message: MessageListItem): Promise<string[]> {
  const records: AiUsageRecordEntry[] = []
  let cursor: string | undefined
  let incomplete = false
  try {
    for (let page = 0; page < 5; page++) {
      const result = await dataApiService.get('/ai-usage-records', {
        query: {
          messageKind: isAgentSessionTopic(message.topicId) ? 'agent-session' : 'chat',
          messageId: message.sourceMessageId ?? message.id,
          sortBy: 'createdAt',
          sortOrder: 'asc',
          limit: 200,
          cursor
        }
      })
      records.push(...result.items)
      cursor = result.nextCursor
      if (!cursor) break
    }
    incomplete = Boolean(cursor)
  } catch {
    incomplete = true
  }
  return responseStatisticsLines(message, records, incomplete)
}

/** Append a readable diagnostics panel to an existing full-content PNG. */
export async function appendResponseStatistics(dataUrl: string, lines: readonly string[]): Promise<string> {
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image export unavailable')
  const width = Math.max(640, image.naturalWidth)
  const font = Math.max(16, Math.min(24, Math.floor(width / 55)))
  const padding = font * 1.5
  context.font = font + 'px system-ui, sans-serif'
  const wrapped: string[] = []
  for (const line of lines) {
    let current = ''
    for (const word of line.split(/\s+/)) {
      if (current && context.measureText(current + ' ' + word).width > width - padding * 2) {
        wrapped.push(current)
        current = ''
      }
      current += (current ? ' ' : '') + word
    }
    wrapped.push(current)
  }
  const lineHeight = Math.ceil(font * 1.5)
  const height = image.naturalHeight + wrapped.length * lineHeight + padding * 2
  if (height > 32767 || width > 32767 || height * width > 100_000_000)
    throw new Error(
      'Response is too large for one PNG. Export the response without statistics or use smaller sections.'
    )
  canvas.width = width
  canvas.height = height
  context.fillStyle = '#111827'
  context.fillRect(0, 0, width, height)
  context.drawImage(image, Math.floor((width - image.naturalWidth) / 2), 0)
  context.font = font + 'px system-ui, sans-serif'
  context.textBaseline = 'top'
  context.fillStyle = '#f1f5f9'
  wrapped.forEach((line, index) =>
    context.fillText(line, padding, image.naturalHeight + padding + index * lineHeight, width - padding * 2)
  )
  return canvas.toDataURL('image/png')
}
