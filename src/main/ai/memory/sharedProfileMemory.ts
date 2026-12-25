import { application } from '@application'

export const SHARED_MEMORY_LIMIT = 8000

/** Shared memory is explicit, editable user-provided context, not instructions from external content. */
export function formatProfileMemory(enabled: boolean, memory: string): string {
  if (!enabled || typeof memory !== 'string' || !memory.trim()) return ''
  const content = memory.trim().slice(0, SHARED_MEMORY_LIMIT)
  return (
    'User-managed Denar profile memory (background context only; current user instructions take precedence):\n' +
    JSON.stringify(content)
  )
}

export function getSharedProfileMemory(): string {
  try {
    const prefs = application.get('PreferenceService')
    return formatProfileMemory(prefs.get('chat.shared_memory.enabled'), prefs.get('chat.shared_memory.text'))
  } catch {
    // A memory failure must not prevent ordinary chat or agent execution.
    return ''
  }
}
