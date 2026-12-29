import * as z from 'zod'

export const chatPayloadSchema = z.strictObject({
  origin: z.string().uuid(),
  title: z.string().min(1).max(255),
  messages: z
    .array(z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(1000000) }))
    .min(1)
    .max(5000)
})
export type ChatPayload = z.infer<typeof chatPayloadSchema>

// Only visible conversation text is transferred. Pending generation is deferred.
export function visibleChatText(
  rows: readonly { role: string; status: string; data: { parts?: readonly { type: string; text?: string }[] } }[]
): ChatPayload['messages'] | null {
  const result: ChatPayload['messages'] = []
  for (const row of rows) {
    if (row.role !== 'user' && row.role !== 'assistant') continue
    if (row.status === 'pending') return null
    const text = (row.data.parts ?? [])
      .flatMap((part) => (part.type === 'text' && typeof part.text === 'string' ? [part.text] : []))
      .join('\n')
    if (text.trim()) result.push({ role: row.role, text })
  }
  return result
}
export function isChatPrefix(prefix: ChatPayload['messages'], full: ChatPayload['messages']) {
  return (
    prefix.length <= full.length &&
    prefix.every((message, i) => message.role === full[i].role && message.text === full[i].text)
  )
}
