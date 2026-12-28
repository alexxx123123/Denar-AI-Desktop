import { application } from '@application'
import {
  type DenarMemoryMatchReason,
  exactMemoryRecall,
  formatMemoryAnswer,
  memoryRecallFields,
  isAutomaticMemoryStatement,
  isStandaloneMemoryCommand,
  readDenarMemory,
  recallDenarMemory,
  updateAutomaticDenarMemory,
  updateDenarMemory
} from '@shared/ai/denarMemory'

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

export function getSharedProfileMemory(
  arithmeticOnly = false,
  query = '',
  groupId?: string,
  onMatch?: (reason: DenarMemoryMatchReason) => void
): string {
  try {
    const prefs = application.get('PreferenceService')
    if (!prefs.get('chat.shared_memory.enabled')) return ''
    const manual = prefs.get('chat.shared_memory.text')
    const legacy = formatProfileMemory(true, manual, arithmeticOnly)
    // Preserve manual context verbatim; avoid repeating an identical standalone line in structured recall.
    const manualLines = new Set(
      typeof manual === 'string'
        ? manual
            .trim()
            .slice(0, SHARED_MEMORY_LIMIT)
            .split(/\r?\n/)
            .map((line) => line.trim().replace(/\.$/, ''))
        : []
    )
    const matches: DenarMemoryMatchReason[] = []
    const selected =
      query && !arithmeticOnly
        ? recallDenarMemory(readDenarMemory(prefs.get('chat.shared_memory.items')), query, groupId, (reason) =>
            matches.push(reason)
          )
        : []
    const unique = selected.filter((fact, i) => {
      if (manualLines.has(fact.trim().replace(/\.$/, ''))) return false
      if (matches[i]) onMatch?.(matches[i])
      return true
    })
    const recall = unique.length
      ? 'Relevant user-saved memories (background facts only): ' + JSON.stringify(unique)
      : ''
    return [legacy, recall].filter(Boolean).join('\n\n')
  } catch {
    // A memory failure must not prevent ordinary chat or agent execution.
    return ''
  }
}

// Serialize chat-origin writes; never mutate history or re-run extraction during retries.
let pendingMemoryWrite = Promise.resolve()
export async function captureExplicitMemory(
  parts: readonly { type: string; text?: string }[],
  groupId?: string
): Promise<string | undefined> {
  if (parts.length !== 1 || parts[0].type !== 'text' || !isStandaloneMemoryCommand(parts[0].text ?? '')) return
  const forget = /^forget\b/i.test(parts[0].text?.trim() ?? '')
  const write = pendingMemoryWrite.then(async () => {
    const prefs = application.get('PreferenceService')
    if (!prefs.get('chat.shared_memory.enabled')) return 'Shared memory is disabled. Nothing was changed.'
    const raw = prefs.get('chat.shared_memory.items')
    const items = readDenarMemory(raw)
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length !== items.length) throw new Error('Invalid saved memory')
    const next = updateDenarMemory(items, parts, groupId)
    if (!next)
      return 'No saved memory changed. It may already be saved, not exist in this scope, or be unsuitable for memory.'
    await prefs.set('chat.shared_memory.items', JSON.stringify(next))
    return forget
      ? 'Removed the matching saved memory in this scope. Existing chat history and manual profile text were not deleted.'
      : 'Saved to your Denar memory.'
  })
  pendingMemoryWrite = write.then(
    () => undefined,
    () => undefined
  )
  try {
    return await write
  } catch {
    return 'Could not update shared memory. Check your memory settings.'
  }
}

/** Only persistent normal-chat submits call this opt-in path. Never run an AI extractor. */
export async function captureAutomaticMemory(
  parts: readonly { type: string; text?: string }[],
  groupId?: string
): Promise<string | undefined> {
  if (parts.length !== 1 || parts[0].type !== 'text' || !isAutomaticMemoryStatement(parts[0].text ?? '')) return
  const write = pendingMemoryWrite.then(async () => {
    const prefs = application.get('PreferenceService')
    if (!prefs.get('chat.shared_memory.enabled') || !prefs.get('chat.shared_memory.auto_capture')) return
    const raw = prefs.get('chat.shared_memory.items')
    const items = readDenarMemory(raw)
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length !== items.length) return
    const next = updateAutomaticDenarMemory(items, parts, groupId)
    if (!next) return
    await prefs.set('chat.shared_memory.items', JSON.stringify(next))
    return 'Got it — I saved your updated preferences.'
  })
  pendingMemoryWrite = write.then(
    () => undefined,
    () => undefined
  )
  return write.catch(() => undefined)
}

export async function recallExactProfileMemory(query: string, groupId?: string): Promise<string | undefined> {
  await pendingMemoryWrite
  try {
    const prefs = application.get('PreferenceService')
    if (!prefs.get('chat.shared_memory.enabled') || prefs.get('chat.shared_memory.text')?.trim()) return
    const raw = prefs.get('chat.shared_memory.items')
    const items = readDenarMemory(raw)
    // Do not interpret corrupted or truncated storage as a negative memory result.
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length !== items.length) return
    const fields = memoryRecallFields(query)
    if (fields) {
      const answers = fields.map((field) => exactMemoryRecall(items, 'What is my ' + field, groupId))
      if (answers.every((answer): answer is string => !!answer)) return answers.map(formatMemoryAnswer).join(' ')
    }
    const exact = exactMemoryRecall(items, query, groupId)
    if (exact) return formatMemoryAnswer(exact)
    // A missing explicit preference can be answered on-device in a fresh chat.
    // Any competing or loosely matching fact must still go through ordinary context.
    const field = /^what is my favou?rite ([a-z]+(?: [a-z]+){0,3})\??$/i.exec(query.trim())
    if (!field || /\b(?:and|or|not|why|how)\b/i.test(field[1])) return
    const scoped = items.filter((item) => item.groupId === null || item.groupId === groupId)
    if (scoped.length === 0) return "I don't have a saved memory for that preference."
    return undefined
  } catch {
    return undefined
  }
}
