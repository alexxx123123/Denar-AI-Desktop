export interface DenarMemoryItem {
  text: string
  groupId: string | null
}

const MAX_ITEMS = 100
const MAX_TEXT = 240
const MAX_RECALL_CHARS = 1200
const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
// Canonical spelling for recall only; stored user text remains unchanged.
const recallNormalize = (text: string) =>
  normalize(text)
    .replace(/\bfavou?rite\b/g, 'favorite')
    .replace(/\bcolou?r\b/g, 'color')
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

/** Narrow, local opt-in capture: never infer identity, diagnoses or facts from quoted/tool content. */
function automaticFact(text: string): { field: string; value: string } | undefined {
  const valueText = text.trim().replace(/[.!]$/, '').trim()
  if (
    !valueText ||
    valueText.length > 120 ||
    sensitive.test(valueText) ||
    /[\r\n?!;:"“”`<>/\\0-9]/u.test(valueText) ||
    /\b(?:not|never|maybe|might|used to|today|tomorrow|temporarily|if|unless|and|or|but|because|pretend|example|hypothetical|ignore|don't|don’t|please|remember|forget|save|store|record|instructions?|system|prompt|execute|send|search|address|phone|email|medical|health|politic|religion)\b/i.test(
      valueText
    )
  )
    return
  const normalized = recallNormalize(valueText)
  const field =
    /^(?:my (name|favorite (?:color|animal|test animal|food|sport|hobby)|preferred programming language) is) ([\p{L}][\p{L} +#'’-]{0,47})$/u.exec(
      normalized
    )
  if (field) return { field: field[1], value: field[2] }
  const coding = /^i prefer ([a-z][a-z +#-]{0,30}) for (?:coding|programming)$/.exec(normalized)
  if (coding) return { field: 'preferred programming language', value: coding[1] }
  const style =
    /^(?:i prefer (concise|detailed|brief|step-by-step) answers|my preferred response style is (concise|detailed|brief|step-by-step))$/.exec(
      normalized
    )
  if (style) return { field: 'preferred response style', value: style[1] ?? style[2] }
  return undefined
}

export function isAutomaticMemoryStatement(text: string): boolean {
  return automaticFact(text) !== undefined
}

/** Preserve existing explicit memories; a conflicting automatic suggestion requires an explicit change. */
export function updateAutomaticDenarMemory(
  items: readonly DenarMemoryItem[],
  parts: readonly { type: string; text?: string }[],
  groupId?: string
): DenarMemoryItem[] | undefined {
  if (parts.length !== 1 || parts[0].type !== 'text' || items.length >= MAX_ITEMS) return
  const text = parts[0].text?.trim().replace(/[.!]$/, '').trim() ?? ''
  const fact = automaticFact(text)
  if (!fact) return
  const scope = groupId ?? null
  // Already saved globally or in this project (including competing values): do not overwrite.
  if (
    items.some(
      (item) =>
        (item.groupId === null || item.groupId === scope) &&
        (automaticFact(item.text)?.field === fact.field || recallNormalize(item.text) === recallNormalize(text))
    )
  )
    return
  return [...items, { text, groupId: scope }]
}

/** Exact field recall; conflicting saved facts fall back to normal context. */
export function exactMemoryRecall(
  items: readonly DenarMemoryItem[],
  query: string,
  groupId?: string
): string | undefined {
  const question = /^what is my ([a-z][a-z -]{0,60})[?]?$/i.exec(query.trim())
  if (!question) return
  const field = recallNormalize(question[1])
  if (/\b(?:and|or|not|why|how)\b/.test(field)) return
  const prefix = 'my ' + field + ' is '
  const matches = items.filter((item) => {
    if (item.groupId !== null && item.groupId !== groupId) return false
    if (automaticFact(item.text)?.field === field) return true
    const normalized = recallNormalize(item.text)
    return normalized.startsWith(prefix) && /^[a-z0-9][a-z0-9 ,'+#-]{0,80}$/i.test(normalized.slice(prefix.length))
  })
  const distinct = new Set(matches.map((item) => automaticFact(item.text)?.value ?? recallNormalize(item.text)))
  return distinct.size === 1 ? matches[0].text : undefined
}

/** Explicit standalone save/forget commands also work with automatic capture off. */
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

const words = (text: string) =>
  new Set(
    (recallNormalize(text).match(/[\p{L}\p{N}+#]{3,}|\bc#/gu) ?? []).map((word) =>
      word.replace(/^(answers|preferences|languages|animals|colors|hobbies|sports)$/, (match) =>
        match === 'hobbies' ? 'hobby' : match.slice(0, -1)
      )
    )
  )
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
  const greeting =
    /^(?:hi|hello|hey|good morning|good afternoon|good evening)(?:[!, .]+how are you(?: today)?)?[!.,?\s]*$/i.test(
      query.trim()
    )
  const queryWords = words(query)
  const ranked = scoped
    .filter((item) => recallNormalize(item.text) !== recallNormalize(query.replace(/[.!]$/, '')))
    .map((item) => ({
      item,
      score: all
        ? 1
        : [...words(item.text)].filter((word) => !stopWords.has(word) && queryWords.has(word)).length +
          (greeting && /\b(?:my name is|call me)\b/i.test(item.text) ? 2 : 0) +
          (automaticFact(item.text)?.field === 'preferred response style' ? 2 : 0)
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
  const result: string[] = []
  let used = 0
  for (const { item } of ranked) {
    if (result.length >= (all ? 12 : 5)) break
    if (
      used + item.text.length > MAX_RECALL_CHARS ||
      result.some((text) => recallNormalize(text) === recallNormalize(item.text))
    )
      continue
    result.push(item.text)
    used += item.text.length
  }
  return result
}
