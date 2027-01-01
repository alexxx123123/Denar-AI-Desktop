import { Output, tool } from 'ai'
import * as z from 'zod'

import type { AiService, AiGenerateRequest, AsInProcessChat } from '@main/ai/AiService'
import { benchmarkCases, benchmarkOutputLimit, type BenchmarkObservation } from '@shared/ai/denarBenchmark'
import { parseUniqueModelId } from '@shared/data/types/model'
import type { InputFor } from '@shared/ipc/types'

const IMAGES = {
  red: 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==',
  blue: 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAJklEQVR4nO3NsQkAAAjAsP7/tF7hIASyp5pjAoFAIBAIBAKB4EmwOkv8Lm7+zY4AAAAASUVORK5CYII='
}

type Probe = InputFor<'ai.provider.benchmark.probe'>

const activeProbes = new Set<string>()

const tokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null

export async function runBenchmarkProbe(
  service: Pick<AiService, 'runTextRequest' | 'runTextStreamRequest' | 'abortRequest'>,
  input: Probe
): Promise<BenchmarkObservation> {
  const item = benchmarkCases(input.mode, input.custom).find((entry) => entry.id === input.caseId)
  if (!item) throw new Error('Unknown benchmark case')
  // A benchmark must never offer real tools or use the assistant's memory, retries or fallback routing.
  if (activeProbes.size) throw new Error('A benchmark probe is already running')
  activeProbes.add(input.requestId)
  const start = performance.now()
  let ttftMs: number | null = null
  const timer = setTimeout(() => service.abortRequest(input.requestId), 60_000)
  const cacheSession =
    item.kind === 'cache' && input.runId ? `denar-benchmark-${input.runId}-${item.id.split(':')[1] ?? '1'}` : undefined
  const { providerId } = parseUniqueModelId(input.modelId)
  const prompt = cacheSession ? `Synthetic cache session: ${cacheSession}\n${item.prompt}` : item.prompt
  const request: AsInProcessChat<AiGenerateRequest> = {
    uniqueModelId: input.modelId,
    contextOwner: 'caller',
    conversation: { id: cacheSession ?? `benchmark:${input.requestId}`, singleShot: true },
    reasoningEffort: input.effort,
    serviceTier: 'standard',
    requestOptions: { maxRetries: 0, timeout: 55_000 },
    disableTools: item.kind !== 'tools',
    system: 'You are participating in an isolated API benchmark. Follow the requested output format exactly.',
    ...(item.image
      ? {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image', image: IMAGES[item.image], mediaType: 'image/png' }
              ]
            }
          ]
        }
      : { prompt }),
    callOverrides: {
      maxOutputTokens: benchmarkOutputLimit(input.effort),
      ...(cacheSession && input.cacheHint
        ? {
            providerOptions: {
              openai: { promptCacheKey: cacheSession },
              // Custom OpenAI-compatible Chat adapters pass raw options in the provider-id namespace.
              ...(providerId !== 'openai' ? { [providerId]: { prompt_cache_key: cacheSession } } : {})
            }
          }
        : {}),
      ...(item.kind === 'tools'
        ? {
            tools: {
              benchmark_lookup: tool({
                description: 'Simulated lookup; no real access or side effects.',
                inputSchema: z.object({ item: z.enum(['alpha', 'beta']) })
              })
            },
            toolChoice: 'required'
          }
        : {}),
      ...(item.kind === 'schema'
        ? {
            output: Output.object({
              schema: z.object({ name: z.string(), active: z.boolean(), count: z.number().int() })
            })
          }
        : {})
    }
  }
  try {
    const result =
      item.kind === 'stream'
        ? await service.runTextStreamRequest(input.requestId, request, (delta) => {
            if (delta && ttftMs === null) ttftMs = Math.round(performance.now() - start)
          })
        : await service.runTextRequest(input.requestId, request)
    const usage = result.usage
    return {
      text: result.text.slice(0, 12000),
      toolCalls: (result.callerToolCalls ?? []).slice(0, 20).map((call) => {
        const parsed = z.object({ item: z.enum(['alpha', 'beta']) }).safeParse(call.input)
        return {
          name: call.name === 'benchmark_lookup' ? call.name : 'unexpected-tool',
          ...(parsed.success ? parsed.data : {})
        }
      }),
      inputTokens: tokenCount(usage?.inputTokens),
      outputTokens: tokenCount(usage?.outputTokens),
      reasoningTokens: tokenCount(usage?.outputTokenDetails?.reasoningTokens ?? usage?.reasoningTokens),
      cacheReadTokens: tokenCount(usage?.inputTokenDetails?.cacheReadTokens ?? usage?.cachedInputTokens),
      cacheWriteTokens: tokenCount(usage?.inputTokenDetails?.cacheWriteTokens),
      elapsedMs: Math.round(performance.now() - start),
      ttftMs,
      ...(result.callerResponseModelId && /^[a-zA-Z0-9._:@/-]{1,160}$/.test(result.callerResponseModelId)
        ? { reportedModel: result.callerResponseModelId }
        : {}),
      finishReason: result.finishReason
    }
  } catch {
    // Provider errors may contain credential-bearing headers or URLs; never persist raw error messages.
    return {
      text: '',
      toolCalls: [],
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      elapsedMs: Math.round(performance.now() - start),
      ttftMs,
      finishReason: 'error',
      error: 'Provider request failed or was cancelled; check provider usage and connection.'
    }
  } finally {
    clearTimeout(timer)
    activeProbes.delete(input.requestId)
  }
}
