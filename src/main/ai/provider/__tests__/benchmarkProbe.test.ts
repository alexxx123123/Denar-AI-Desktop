import { describe, expect, it, vi } from 'vitest'

import { runBenchmarkProbe } from '../benchmarkProbe'

const input = {
  requestId: 'a',
  modelId: 'provider::model' as const,
  effort: 'medium' as const,
  mode: 'standard' as const,
  caseId: 'tool-2'
}
const service = () => ({
  runTextRequest: vi.fn().mockResolvedValue({
    text: '',
    finishReason: 'tool-calls',
    callerToolCalls: [
      { name: 'benchmark_lookup', input: { item: 'alpha' } },
      { name: 'benchmark_lookup', input: { item: 'beta' } }
    ],
    usage: {
      inputTokens: 100,
      outputTokens: 25,
      inputTokenDetails: { cacheReadTokens: 0 },
      outputTokenDetails: { reasoningTokens: 6 }
    }
  }),
  runTextStreamRequest: vi.fn(),
  abortRequest: vi.fn()
})

describe('isolated benchmark probes', () => {
  it('uses caller-owned context, standard tier, no retries and only synthetic unexecuted tools', async () => {
    const api = service()
    const result = await runBenchmarkProbe(api, input)
    const request = api.runTextRequest.mock.calls[0][1]
    expect(request).toMatchObject({
      uniqueModelId: input.modelId,
      contextOwner: 'caller',
      serviceTier: 'standard',
      reasoningEffort: 'medium',
      requestOptions: { maxRetries: 0 },
      callOverrides: { maxOutputTokens: 2048 }
    })
    expect(Object.keys(request.callOverrides.tools)).toEqual(['benchmark_lookup'])
    expect(request.callOverrides.tools.benchmark_lookup.execute).toBeUndefined()
    expect(result.toolCalls).toEqual([
      { name: 'benchmark_lookup', item: 'alpha' },
      { name: 'benchmark_lookup', item: 'beta' }
    ])
    expect(result.reasoningTokens).toBe(6)
  })
  it('uses a fresh synthetic cache prefix, preserves it across repeat probes, and only requests a key with opt-in', async () => {
    const api = service()
    const runId = 'a2d04654-6f6d-4733-95b8-d0095a868cd5'
    const request = { ...input, runId, cacheHint: true }
    await runBenchmarkProbe(api, { ...request, caseId: 'cache-1', requestId: 'first' })
    await runBenchmarkProbe(api, { ...request, caseId: 'cache-2', requestId: 'second' })
    await runBenchmarkProbe(api, { ...request, caseId: 'cache-3', requestId: 'third', cacheHint: false })
    await runBenchmarkProbe(api, { ...request, caseId: 'cache-1', runId: 'f2d04654-6f6d-4733-95b8-d0095a868cd5' })
    const [first, second, third, fresh] = api.runTextRequest.mock.calls.map(([, req]) => req)
    expect(first.prompt).toBe(second.prompt)
    expect(first.prompt).toBe(third.prompt)
    expect(first.prompt).not.toBe(fresh.prompt)
    expect(first.conversation.id).toBe(second.conversation.id)
    expect(first.callOverrides.providerOptions.openai.promptCacheKey).toBe(first.conversation.id)
    expect(first.callOverrides.providerOptions.provider.prompt_cache_key).toBe(first.conversation.id)
    expect(third.callOverrides.providerOptions).toBeUndefined()
  })
  it('sends a real image part and disables tools for vision', async () => {
    const api = service()
    await runBenchmarkProbe(api, { ...input, caseId: 'vision-1' })
    const request = api.runTextRequest.mock.calls[0][1]
    expect(request.disableTools).toBe(true)
    expect(request.messages[0].content[1]).toMatchObject({ type: 'image', mediaType: 'image/png' })
  })
  it('does not persist raw errors, credentials or fabricated usage', async () => {
    const api = service()
    api.runTextRequest.mockRejectedValueOnce(new Error('Authorization: Bearer secret'))
    const result = await runBenchmarkProbe(api, input)
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(result.inputTokens).toBeNull()
    expect(result.error).toBeTruthy()
  })
  it('measures first text delta and does not manufacture streaming evidence', async () => {
    const api = service()
    api.runTextStreamRequest.mockImplementationOnce(async (_id, _request, onDelta) => {
      onDelta('STREAM_OK')
      return { text: 'STREAM_OK', finishReason: 'stop' }
    })
    const result = await runBenchmarkProbe(api, { ...input, caseId: 'stream-1' })
    expect(result.ttftMs).not.toBeNull()
    expect(result.text).toBe('STREAM_OK')
  })
})
