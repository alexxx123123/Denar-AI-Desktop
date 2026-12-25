import { application } from '@application'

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

export function getSharedProfileMemory(arithmeticOnly = false): string {
  try {
    const prefs = application.get('PreferenceService')
    return formatProfileMemory(
      prefs.get('chat.shared_memory.enabled'),
      prefs.get('chat.shared_memory.text'),
      arithmeticOnly
    )
  } catch {
    // A memory failure must not prevent ordinary chat or agent execution.
    return ''
  }
}
