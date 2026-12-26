export interface DenarMemoryItem {
  text: string
  groupId: string | null
}

const MAX_ITEMS = 100
const MAX_TEXT = 240
const MAX_RECALL_CHARS = 1200
const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const sensitive =
  /\b(?:password|passphrase|api[ -]?key|secret|access token|private key|credit card|social security|bearer)\b|\b(?:sk-|ghp_|github_pat_|AIza)[\w-]+/i

export function readDenarMemory(raw: string): DenarMemoryItem[] {
  try {
    const items: unknown = JSON.parse(raw)
    if (!Array.isArray(items)) return []
    return items
      .filter(
        (item): item is DenarMemoryItem =>
          !!item &&
          typeof item.text === 'string' &&
          item.text.length > 0 &&
          item.text.length <= MAX_TEXT &&
          !sensitive.test(item.text) &&
          (item.groupId === null || (typeof item.groupId === 'string' && item.groupId.length <= 128 && !!item.groupId))
      )
      .slice(0, MAX_ITEMS)
  } catch {
    return []
  }
}

/** Strict local command recognition: never swallow combined requests or questions. */
export function isStandaloneMemoryCommand(text: string): boolean {
  return (
    /^(?:remember|forget)(?: (?:globally|for this project))? that [^\r\n?!;]+[.!]?$/i.test(text.trim()) &&
    !/\b(?:and (?:also |then )?(?:explain|tell|show|calculate|search|look|write|compare|remember|forget|answer|find|create|send|check|what|why|how)|then (?:explain|tell|show|calculate|search|write|find|create|send|check))\b/i.test(
      text
    ) &&
    !/\.\s+\S/.test(text)
  )
}

/** Exact field recall; conflicting saved facts fall back to normal context. */
export function exactMemoryRecall(
  items: readonly DenarMemoryItem[],
  query: string,
  groupId?: string
): string | undefined {
  const question = /^what is my ([a-z][a-z -]{0,60})[?]?$/i.exec(query.trim())
  if (!question) return
  const prefix = normalize('my ' + question[1] + ' is ')
  const matches = items.filter(
    (item) =>
      (item.groupId === null || item.groupId === groupId) &&
      normalize(item.text).startsWith(prefix + ' ') &&
      /^[a-z0-9][a-z0-9 ,'+#-]{0,80}$/i.test(item.text.slice(prefix.length + 1))
  )
  const distinct = new Set(matches.map((item) => normalize(item.text)))
  return distinct.size === 1 ? matches[0].text : undefined
}

/** Only a user's explicit, standalone save/forget request can change automatic memory. */
export function updateDenarMemory(
  items: readonly DenarMemoryItem[],
  parts: readonly { type: string; text?: string }[],
  groupId?: string
): DenarMemoryItem[] | undefined {
  if (parts.length !== 1 || parts[0].type !== 'text' || !isStandaloneMemoryCommand(parts[0].text ?? '')) return
  const match = /^(remember|forget)(?: (globally|for this project))? that ([^\r\n]+)$/i.exec(
    parts[0].text?.trim() ?? ''
  )
  if (!match) return
  const text = match[3].trim().replace(/[.!]$/, '').trim()
  if (!text || text.length > MAX_TEXT || sensitive.test(text) || /[<>`]/.test(text)) return
  const scope = match[2]?.toLowerCase()
  if (scope === 'for this project' && !groupId) return
  const target = scope === 'globally' ? null : (groupId ?? null)
  const same = (item: DenarMemoryItem) => item.groupId === target && normalize(item.text) === normalize(text)
  if (match[1].toLowerCase() === 'forget') {
    return items.some(same) ? items.filter((item) => !same(item)) : undefined
  }
  if (items.some(same) || items.length >= MAX_ITEMS) return
  return [...items, { text, groupId: target }]
}

const words = (text: string) => new Set(normalize(text).match(/[\p{L}\p{N}+#]{3,}/gu) ?? [])
const stopWords = new Set([
  'the',
  'and',
  'for',
  'you',
  'your',
  'what',
  'that',
  'with',
  'remember',
  'forget',
  'this',
  'have',
  'about',
  'from',
  'are',
  'know',
  'can',
  'prefer',
  'preferred',
  'please'
])

export function recallDenarMemory(items: readonly DenarMemoryItem[], query: string, groupId?: string): string[] {
  const scoped = items.filter((item) => item.groupId === null || item.groupId === groupId)
  const all =
    /^(?:what do you (?:know|remember) about me|what are my preferences|what do you remember about this project)[?.!\s]*$/i.test(
      query.trim()
    )
  const greeting = /^(?:hi|hello|hey|good morning|good afternoon|good evening)\b/i.test(query.trim())
  const queryWords = words(query)
  const ranked = scoped
    .map((item) => ({
      item,
      score: all
        ? 1
        : [...words(item.text)].filter((word) => !stopWords.has(word) && queryWords.has(word)).length +
          (greeting && /\b(?:my name is|call me)\b/i.test(item.text) ? 2 : 0)
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
  const result: string[] = []
  let used = 0
  for (const { item } of ranked) {
    if (result.length >= (all ? 12 : 5) || used + item.text.length > MAX_RECALL_CHARS) break
    result.push(item.text)
    used += item.text.length
  }
  return result
}
