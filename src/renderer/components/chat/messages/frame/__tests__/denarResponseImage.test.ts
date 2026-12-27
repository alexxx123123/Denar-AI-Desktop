import { describe, expect, it, vi } from 'vitest'

import type { AiUsageRecordEntry } from '@shared/data/types/aiUsageRecord'

import type { MessageListItem } from '../../types'
import { responseStatisticsLines } from '../denarResponseImage'

vi.mock('@renderer/data/DataApiService', () => ({ dataApiService: {} }))

describe('Denar response image statistics', () => {
  it('uses recorded token breakdown and cost, never credential metadata', () => {
    const message = {
      stats: {
        inputTokens: 120,
        outputTokens: 40,
        totalTokens: 160,
        inputTokenDetails: { cacheReadTokens: 80 },
        outputTokenDetails: { reasoningTokens: 6 },
        costs: [{ currency: 'USD', amount: 0.0012, providerReportedRequestCount: 0, computedRequestCount: 1 }]
      },
      turnOptions: {
        reasoningEffort: 'low',
        smartRoute: { automatic: true, task: 'simple', changedModel: false, lean: true }
      }
    } as MessageListItem
    const record = {
      recordKind: 'invocation',
      modelName: 'Sol',
      providerName: 'APIKO',
      inputTokens: 120,
      outputTokens: 40,
      cacheReadTokens: 80,
      reasoningTokens: 6,
      apiKeyMasked: 'SECRET-MUST-NOT-EXPORT',
      apiKeyId: 'KEY-DO-NOT-EXPORT',
      cost: 0.0012,
      costCurrency: 'USD',
      costSource: 'computed',
      timeCompletionMs: 2000
    } as AiUsageRecordEntry
    const result = responseStatisticsLines(message, [record], true).join('\n')
    expect(result).toContain('Cache read: 80 · Reasoning: 6')
    expect(result).toContain('USD 0.001200')
    expect(result).toContain('Recorded API invocations: 1 (partial)')
    expect(result).not.toContain('SECRET-MUST-NOT-EXPORT')
    expect(result).not.toContain('KEY-DO-NOT-EXPORT')
  })

  it('reports zero API usage only for a successfully recorded local execution', () => {
    const message = { role: 'assistant', status: 'success', turnOptions: { localExecution: true } } as MessageListItem
    const lines = responseStatisticsLines(message, []).join('\n')
    expect(lines).toContain('Denar Local')
    expect(lines).toContain('API requests: 0')
    expect(lines).toContain('$0.00')
    expect(responseStatisticsLines({ ...message, status: 'error' }, []).join('\n')).not.toContain('Denar Local')
  })

  it('labels absent usage as not recorded rather than pretending it was free', () => {
    const result = responseStatisticsLines({} as MessageListItem, []).join('\n')
    expect(result).toContain('Input: Not recorded')
    expect(result).toContain('Estimated / reported cost: Not recorded')
  })
})
