// A conservative per-request optimisation, not a permission or model change.
// Only a standalone text greeting without tool history can skip definitions.
// The system/developer instructions, memory, model and conversation are retained.
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function plainText(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.length !== 1) return undefined
  const part = record(content[0])
  return part && (part.type === 'text' || part.type === 'input_text') && typeof part.text === 'string'
    ? part.text
    : undefined
}

export function omitGreetingTools(api: string, payload: unknown): Record<string, unknown> | undefined {
  const body = record(payload)
  if (!body || !Array.isArray(body.tools) || !body.tools.length) return undefined
  if (body.tool_choice !== undefined && body.tool_choice !== 'auto' && body.tool_choice !== 'none') return undefined
  if (body.previous_response_id || body.conversation) return undefined
  const messages = api === 'openai-completions' ? body.messages : api === 'openai-responses' ? body.input : undefined
  if (!Array.isArray(messages)) return undefined
  let user: string | undefined
  for (const value of messages) {
    const item = record(value)
    if (
      !item ||
      (item.type !== undefined && item.type !== 'message') ||
      item.tool_calls ||
      item.tool_call_id ||
      item.function_call
    )
      return undefined
    if (item.role === 'system' || item.role === 'developer') continue
    if (item.role !== 'user' || user !== undefined) return undefined
    user = plainText(item.content)
    if (user === undefined) return undefined
  }
  if (
    !user ||
    !/^(?:hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you)[!.?\s]*$/i.test(user.trim())
  )
    return undefined
  // Preserve all other keys and do not mutate the SDK-owned object.
  const result = { ...body }
  for (const field of ['tools', 'tool_choice', 'parallel_tool_calls', 'tool_stream']) delete result[field]
  return result
}
