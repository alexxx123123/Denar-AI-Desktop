import { jsonSchema, tool } from 'ai'
import { describe, expect, it } from 'vitest'

import { DenarInputStepSchema } from '@shared/data/types/message'

import type { AgentLoopParams } from '../../loop/types'
import { estimateDenarStep } from '../denarInputDiagnostics'

describe('Denar input inspector', () => {
  it('measures the selected schema, memory, current input, history and tool results without retaining text', async () => {
    const memory = 'Personal favourite animal: red panda'
    const params = {
      system: 'A system instruction.\n' + memory,
      denarDiagnostics: { memoryText: memory, memoryMatches: ['keyword'] },
      tools: {
        selected: tool({
          description: 'Describe the object',
          inputSchema: jsonSchema({ type: 'object', properties: { subject: { type: 'string' } } })
        }),
        excluded: tool({ description: 'Do not offer this tool', inputSchema: jsonSchema({ type: 'object' }) })
      }
    } as unknown as AgentLoopParams
    const result = await estimateDenarStep(
      params,
      [
        { role: 'user', content: 'Earlier private question' },
        { role: 'assistant', content: 'Earlier private answer' },
        { role: 'user', content: 'Current private question' },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolName: 'selected',
              toolCallId: 'call',
              output: { type: 'text', value: 'Private tool data' }
            }
          ]
        }
      ],
      0,
      ['selected']
    )
    expect(DenarInputStepSchema.safeParse(result).success).toBe(true)
    for (const key of ['memory', 'system', 'user', 'history', 'tools', 'toolResults'] as const)
      expect(result[key]).toBeGreaterThan(0)
    expect(result.offered).toEqual(['selected'])
    expect(result.memoryMatches).toEqual(['keyword'])
    expect(result.reportedInput).toBeUndefined()
    expect(JSON.stringify(result)).not.toMatch(/red panda|Private|private|Do not offer|Current private/)
    const lean = await estimateDenarStep(params, [{ role: 'user', content: 'Current private question' }], 0, [])
    expect(lean.tools).toBe(0)
    expect(lean.history).toBe(0)
    expect(lean.toolResults).toBe(0)
  })
})
