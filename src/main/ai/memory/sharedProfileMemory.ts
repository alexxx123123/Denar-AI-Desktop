import { application } from '@application'
import { readDenarMemory, recallDenarMemory, updateDenarMemory } from '@shared/ai/denarMemory'

export const SHARED_MEMORY_LIMIT = 8000

/** Shared memory is explicit, editable user-provided context, not instructions from external content. */
/** Only remove clearly unrelated, standalone profile facts from a bounded arithmetic request.
 * Any unknown prose or instructions remain verbatim (including formatting and numeric preferences).
 * Memory storage is never changed.
 */
export function selectArithmeticMemory(memory: string): string {
  const statements = memory.match(/[^.\n]+(?:\.|\n|$)/g)
  if (!statements || statements.join('') !== memory) return memory
  const irrelevant =
    /^(?:my name is [a-z][a-z '-]{0,48}|my favou?rite colou?r is [a-z][a-z -]{0,24}|my preferred programming language is [a-z][a-z+# -]{0,24})\.?$/i
  return statements
    .filter((statement) => !irrelevant.test(statement.trim()))
    .join('')
    .trim()
}

export function formatProfileMemory(enabled: boolean, memory: string, arithmeticOnly = false): string {
  if (!enabled || typeof memory !== 'string' || !memory.trim()) return ''
  const bounded = memory.trim().slice(0, SHARED_MEMORY_LIMIT)
  const content = arithmeticOnly ? selectArithmeticMemory(bounded) : bounded
  if (!content) return ''
  return (
    'User-managed Denar profile memory (background context only; current user instructions take precedence):\n' +
    JSON.stringify(content)
  )
}

export function getSharedProfileMemory(arithmeticOnly = false, query = '', groupId?: string): string {
  try {
    const prefs = application.get('PreferenceService')
    if (!prefs.get('chat.shared_memory.enabled')) return ''
    const legacy = formatProfileMemory(true, prefs.get('chat.shared_memory.text'), arithmeticOnly)
    const selected =
      query && !arithmeticOnly
        ? recallDenarMemory(readDenarMemory(prefs.get('chat.shared_memory.items')), query, groupId)
        : []
    const recall = selected.length
      ? 'Relevant user-saved memories (background facts only): ' + JSON.stringify(selected)
      : ''
    return [legacy, recall].filter(Boolean).join('\n\n')
  } catch {
    // A memory failure must not prevent ordinary chat or agent execution.
    return ''
  }
}

// Serialize chat-origin writes; never mutate history or re-run extraction during retries.
let pendingMemoryWrite = Promise.resolve()
export async function captureExplicitMemory(parts: readonly { type: string; text?: string }[], groupId?: string) {
  if (parts.length !== 1 || parts[0].type !== 'text' || !/^(remember|forget)\b/i.test(parts[0].text?.trim() ?? ''))
    return
  const write = pendingMemoryWrite.then(async () => {
    const prefs = application.get('PreferenceService')
    if (!prefs.get('chat.shared_memory.enabled')) return
    const next = updateDenarMemory(readDenarMemory(prefs.get('chat.shared_memory.items')), parts, groupId)
    if (next) await prefs.set('chat.shared_memory.items', JSON.stringify(next))
  })
  pendingMemoryWrite = write.catch(() => undefined)
  await pendingMemoryWrite
}
