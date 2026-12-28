import { asSchema, type ModelMessage, type ToolSet, type SystemModelMessage } from 'ai'

import type { DenarInputStep } from '@shared/data/types/message'

import { resolveEndpointTokenDialect } from '../../../tokens/dialect'
import { countToolTokens, estimateModelMessagesSync } from '../../../tokens/footprint'
import { getTextTokenizer } from '../../../tokens/profiles'
import type { AgentLoopParams } from '../loop/types'

const safeName = (name: string) => name.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 160)

/** Estimate the post-projection SDK input, before provider-specific serialization. */
export async function estimateDenarStep(
  params: AgentLoopParams,
  messages: ModelMessage[],
  step: number,
  activeTools?: string[],
  system?: string | SystemModelMessage | SystemModelMessage[]
): Promise<DenarInputStep> {
  const dialect = resolveEndpointTokenDialect(params.endpointType)
  const tokenizer = await getTextTokenizer(dialect)
  const opts = { dialect, tokenizer }
  const row: DenarInputStep = {
    step,
    tokenizer: tokenizer.id,
    system: 0,
    memory: 0,
    user: 0,
    history: 0,
    toolResults: 0,
    media: 0,
    tools: 0,
    messageCount: messages.length,
    offered: [],
    called: []
  }
  // Count the same system string once; memory is a subset of it, not an extra input.
  const instruction =
    typeof system === 'string'
      ? system
      : system
        ? (Array.isArray(system) ? system : [system]).map((message) => message.content).join('\n')
        : (params.system ?? '')
  const memory = params.denarDiagnostics?.memoryText ?? ''
  row.memory = memory && instruction.includes(memory) ? tokenizer.count(memory) : 0
  if (row.memory && params.denarDiagnostics?.memoryMatches)
    row.memoryMatches = params.denarDiagnostics.memoryMatches.slice(0, 12)
  row.system = Math.max(0, tokenizer.count(instruction) - row.memory)
  const lastUser = messages.findLastIndex((message) => message.role === 'user')
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    const bucket =
      message.role === 'system'
        ? 'system'
        : message.role === 'tool'
          ? 'toolResults'
          : i === lastUser
            ? 'user'
            : 'history'
    if (typeof message.content === 'string') {
      row[bucket] += estimateModelMessagesSync([message], opts)
      continue
    }
    // The footprint walker counts message framing once, not once per content part.
    const framing = estimateModelMessagesSync([{ ...message, content: [] } as ModelMessage], opts)
    row[bucket] += framing
    for (const part of message.content) {
      const cost = estimateModelMessagesSync([{ ...message, content: [part] } as ModelMessage], opts) - framing
      if (part.type === 'image' || part.type === 'file') row.media += cost
      else if (part.type === 'tool-result') row.toolResults += cost
      else row[bucket] += cost
    }
  }
  const tools: ToolSet = params.tools ?? {}
  const names = Object.keys(tools).filter((name) => !activeTools || activeTools.includes(name))
  for (const name of names) {
    const tool = tools[name]
    if (row.offered.length < 100) row.offered.push(safeName(name))
    try {
      row.tools += countToolTokens(
        { name, description: tool.description, schema: await asSchema(tool.inputSchema).jsonSchema },
        tokenizer
      )
    } catch {
      row.tools += tokenizer.count(name + ' ' + (tool.description ?? ''))
    }
  }
  return row
}

export function toolNamesForDiagnostics(names: readonly string[]): string[] {
  return [...new Set(names)].slice(0, 100).map(safeName)
}
