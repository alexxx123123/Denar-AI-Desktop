import { isAutomaticMemoryStatement, isStandaloneMemoryCommand } from '@shared/ai/denarMemory'
import {
  isStandaloneWeather,
  isPreviousTextTask,
  isTemporalFollowup,
  selectSmartContextMode,
  type SmartContextMode
} from '@shared/ai/denarSmartPolicy'

import type { CompactionRow } from './compaction'

// A projection is a per-request view, never a compaction or a database write.
// Instructions in earlier chat are not safely distinguishable from facts in
// general. Conservatively retain the original view if any enduring directive,
// non-text user content, unresolved tool result or durable summary is present.
const enduringDirective =
  /\b(?:always|never|from now|henceforth|remember|keep in mind|every (?:time|answer|response|message)|whenever|for (?:all|future|the rest)|going forward|throughout|until i|my preference|prefer|reply in|respond in|answer in|write in|speak in|call me|address me|use (?:only|metric|imperial|celsius|fahrenheit|british|american)|do not|don't|you must|you should|you are|act as|follow these|instruction|system prompt)\b/i

const researchTools = new Set([
  'tool-web_search',
  'tool-web_fetch',
  'tool-automation_repl',
  'tool-render_ui',
  'tool-webSearch',
  'tool-tool_search'
])

function isResearchTool(part: CompactionRow['parts'][number]): boolean {
  return researchTools.has(part.type === 'dynamic-tool' ? 'tool-' + part.toolName : part.type)
}

function finalText(row: CompactionRow): CompactionRow | undefined {
  const lastTool = row.parts.findLastIndex(isResearchTool)
  const parts = row.parts.slice(lastTool + 1).filter((part) => part.type === 'text' && part.text?.trim())
  return parts.length ? { ...row, parts } : undefined
}

/** A rendered card may contain the only visible answer (e.g. a numeric metric).
 * Keep its bounded input as historical assistant data; never retain browser/tool transcripts.
 * A large or unknown card returns undefined so ordinary context remains available. */
function visibleAnswer(row: CompactionRow): CompactionRow | undefined {
  const text = finalText(row)
  const cards: Array<{ type: 'text'; text: string }> = []
  for (const part of row.parts) {
    const kind = part.type === 'dynamic-tool' ? 'tool-' + part.toolName : part.type
    if (kind !== 'tool-render_ui' || part.state !== 'output-available') continue
    if (!part.input || typeof part.input !== 'object') return undefined
    const payload = JSON.stringify(part.input)
    if (payload.length > 8000) return undefined
    cards.push({ type: 'text', text: 'Previously displayed card data (historical): ' + payload })
  }
  // Include prose before a presentation call as well, because it may be the
  // actual final answer. Exclude earlier reasoning and all tool payloads.
  if (cards.length) {
    const visible = row.parts.filter((part) => part.type === 'text' && part.text?.trim())
    return { ...row, parts: [...visible, ...cards] }
  }
  return text
}

function isBoundedMemoryFact(row: CompactionRow): boolean {
  if (row.role !== 'user' || row.parts.length !== 1 || row.parts[0].type !== 'text') return false
  const text = row.parts[0].text?.trim() ?? ''
  if (isAutomaticMemoryStatement(text)) return true
  if (!isStandaloneMemoryCommand(text) || text.length > 220) return false
  const fact =
    /^(?:remember|forget)(?: (?:globally|for this project))? that (my [\p{L} -]{1,48} (?:is|are) [^\r\n]+)$/iu.exec(
      text
    )?.[1]
  return Boolean(
    fact &&
    !enduringDirective.test(fact) &&
    !/\b(?:password|api[ -]?key|secret|token|tool|search|browse|website|file|send|execute|run|must|should|always|never)\b/i.test(
      fact
    )
  )
}

function textOf(row: CompactionRow): string {
  return row.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join(' ')
}

const genericWords = new Set([
  'what',
  'which',
  'did',
  'we',
  'the',
  'are',
  'was',
  'were',
  'earlier',
  'before',
  'previously',
  'compare',
  'discuss',
  'mention',
  'review',
  'choose',
  'talk',
  'about',
  'this',
  'chat',
  'going',
  'back',
  'returning',
  'best',
  'why',
  'has',
  'one',
  'model',
  'option',
  'and',
  'with',
  'from',
  'you',
  'your',
  'tell',
  'told',
  'said',
  'say',
  'expect',
  'recommend',
  'recommended',
  'suggest',
  'suggested',
  'give',
  'gave',
  'me',
  'how',
  'much',
  'many',
  'that',
  'those',
  'these',
  'our',
  'previous',
  'prior',
  'last',
  'assistant',
  'answer',
  'response',
  'remember',
  'information',
  'recommendation',
  'tell',
  'about',
  'please',
  'quality',
  'earlier',
  'in',
  'for',
  'today',
  'tomorrow',
  'tonight',
  'beginning',
  'start',
  'conversation',
  'discussion',
  'predict',
  'forecast',
  'estimate'
])
function terms(text: string): string[] {
  return [
    ...new Set(
      (text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [])
        .filter((word) => !genericWords.has(word))
        .map((word) => word.replace(/s$/, ''))
        .map((word) => (/^(?:temperature|degree|celsius|fahrenheit)$/.test(word) ? 'temperature' : word))
        .filter((word) => !genericWords.has(word))
    )
  ]
}

/** Only infer a short temporal follow-up when an immediately preceding weather turn is identifiable. */
export function contextualSmartMode(
  parts: CompactionRow['parts'],
  earlier: CompactionRow[]
): SmartContextMode | undefined {
  const direct = selectSmartContextMode(parts)
  if (direct) return direct
  if (!isTemporalFollowup(parts)) return undefined
  const prior = earlier.at(-2)
  const answer = earlier.at(-1)
  if (
    prior?.role === 'user' &&
    answer?.role === 'assistant' &&
    isStandaloneWeather(prior.parts) &&
    visibleAnswer(answer)
  )
    return 'temporal-followup'
  return undefined
}

/** Preserve every visible text message and all directives. Only completed historical tool traffic is
 * omitted for independently answerable connected reads; raw rows remain available on subsequent turns. */
function projectConnectorRead(rows: CompactionRow[]): CompactionRow[] | undefined {
  const projected: CompactionRow[] = []
  let removedChars = 0
  for (const row of rows) {
    if (row.compactionSummary || !['user', 'assistant'].includes(row.role)) return undefined
    if (row.role === 'user') {
      if (row.parts.some((part) => part.type !== 'text')) return undefined
      projected.push(row)
      continue
    }
    const toolParts = row.parts.filter((part) => part.type.startsWith('tool-') || part.type === 'dynamic-tool')
    if (!toolParts.length) {
      if (row.parts.some((part) => !['text', 'reasoning', 'step-start'].includes(part.type))) return undefined
      projected.push(row)
      continue
    }
    if (
      row.parts.some((part) => !toolParts.includes(part) && !['text', 'reasoning', 'step-start'].includes(part.type)) ||
      toolParts.some((part) => !['output-available', 'output-error'].includes(String(part.state))) ||
      toolParts.some(
        (part) =>
          (part.type === 'dynamic-tool' ? part.toolName : part.type) === 'render_ui' || part.type === 'tool-render_ui'
      )
    )
      return undefined
    const lastTool = row.parts.findLastIndex((part) => toolParts.includes(part))
    if (!row.parts.slice(lastTool + 1).some((part) => part.type === 'text' && part.text?.trim())) return undefined
    removedChars += toolParts.reduce((n, part) => n + JSON.stringify(part).length, 0)
    projected.push({ ...row, parts: row.parts.filter((part) => part.type === 'text') })
  }
  return removedChars >= 8_000 ? projected : undefined
}

export function projectSmartHistory(rows: CompactionRow[], mode: SmartContextMode): CompactionRow[] | undefined {
  const latest = rows.at(-1)
  if (!latest || latest.role !== 'user' || contextualSmartMode(latest.parts, rows.slice(0, -1)) !== mode)
    return undefined
  if (mode === 'connector-read') return projectConnectorRead(rows)
  const earlier = rows.slice(0, -1)
  if (
    earlier.some(
      (row) =>
        row.compactionSummary ||
        !['user', 'assistant'].includes(row.role) ||
        (row.role === 'user' &&
          row.parts.some(
            (part) => part.type !== 'text' || (enduringDirective.test(part.text ?? '') && !isBoundedMemoryFact(row))
          )) ||
        (row.role === 'assistant' &&
          row.parts.some((part) =>
            part.type.startsWith('tool-') || part.type === 'dynamic-tool'
              ? !isResearchTool(part) || !['output-available', 'output-error'].includes(String(part.state))
              : !['text', 'reasoning', 'step-start'].includes(part.type)
          ))
    )
  )
    return undefined
  // Explicit bounded profile facts may occur in a long everyday chat. Keep
  // those complete exchanges in original order, rather than forcing all old
  // browser traces back into every later request. Other directives still veto.
  const facts: CompactionRow[] = []
  for (let i = 0; i < earlier.length; i++) {
    if (!isBoundedMemoryFact(earlier[i])) continue
    const answer = earlier[i + 1]
    if (answer?.role !== 'assistant' || answer.parts.some(isResearchTool)) return undefined
    const visible = finalText(answer)
    if (!visible) return undefined
    facts.push(earlier[i], visible)
  }
  if (facts.length > 8 || facts.reduce((n, row) => n + textOf(row).length, 0) > 2000) return undefined
  const withFacts = (selected: CompactionRow[]) => {
    const keep = new Map([...facts, ...selected].map((row) => [row.id, row]))
    return rows.flatMap((row) => (keep.has(row.id) ? [keep.get(row.id)!] : []))
  }
  if (mode === 'standalone' || mode === 'independent-text' || mode === 'public-research') return withFacts([latest])
  if (mode === 'temporal-followup') {
    const previous = earlier.at(-2)!
    const answer = visibleAnswer(earlier.at(-1)!)
    return answer ? withFacts([previous, answer, latest]) : undefined
  }
  // Use complete question/answer exchanges, not individual snippets. This keeps
  // code fences, qualifications, numbers and the original user requirements intact.
  if (mode === 'previous-text') {
    const priorUser = earlier.at(-2)
    const priorAssistant = earlier.at(-1)
    if (priorUser?.role !== 'user' || priorAssistant?.role !== 'assistant') return undefined
    // Reviewing a prior review or an unresolved reference may need the original source.
    if (isPreviousTextTask(priorUser.parts) || isTemporalFollowup(priorUser.parts)) return undefined
    const codeRequested = /\b(?:function|implementation|code|refactor)\b/i.test(textOf(latest))
    // A prior contextual task may rely on older constraints. Only narrow a
    // review when the original user request can stand on its own.
    const priorMode = selectSmartContextMode(priorUser.parts)
    if (priorMode !== 'independent-text' && priorMode !== 'standalone') return undefined
    // For code, never replace the source with a truncated summary or tool evidence.
    if (codeRequested) {
      if (priorAssistant.parts.some(isResearchTool) || !/\x60\x60\x60/.test(textOf(priorAssistant))) return undefined
      const language = /\bprevious (python|javascript|typescript|java|rust|go|ruby|php|sql)\b/i.exec(
        textOf(latest)
      )?.[1]
      if (
        language &&
        !textOf(priorUser).toLowerCase().includes(language.toLowerCase()) &&
        !textOf(priorAssistant).toLowerCase().includes(language.toLowerCase())
      )
        return undefined
    }
    const answer = visibleAnswer(priorAssistant)
    if (!answer || textOf(answer).length + textOf(priorUser).length > 32000) return undefined
    return withFacts([priorUser, answer, latest])
  }
  if (mode === 'recall') {
    const query = new Set(terms(textOf(latest)))
    if (!query.size) return undefined
    const turns: Array<{
      user: CompactionRow
      answer: CompactionRow | undefined
      original: CompactionRow
      score: number
    }> = []
    for (let i = 0; i + 1 < earlier.length; i++) {
      const user = earlier[i],
        original = earlier[i + 1]
      if (user.role !== 'user' || original.role !== 'assistant') continue
      const answer = visibleAnswer(original)
      // Even when a card was too large to safely project, its question can
      // identify a relevant exchange; do not silently drop that evidence.
      const evidence = new Set(terms(textOf(user) + ' ' + textOf(answer ?? original)))
      if (isStandaloneWeather(user.parts)) evidence.add('temperature')
      const score = [...query].filter((word) => evidence.has(word)).length
      turns.push({ user, answer, original, score })
    }
    const picked = new Set<number>()
    for (let i = 0; i < turns.length; i++) {
      if (turns[i].score > 0) picked.add(i)
    }
    if (!picked.size) return undefined
    // Expand bounded adjacent date continuations in either direction. This
    // retrieves the source question for "tomorrow" without reloading other topics.
    for (let i = 1; i < turns.length; i++) {
      if (!isTemporalFollowup(turns[i].user.parts)) continue
      if (picked.has(i - 1) || picked.has(i)) {
        picked.add(i - 1)
        picked.add(i)
      }
    }
    // Confidence/size fallback happens locally before any API request. Never
    // guess at recall when the candidates are incomplete or too numerous.
    if (picked.size > 6) return undefined
    const selected: CompactionRow[] = []
    for (let i = 0; i < turns.length; i++) {
      if (!picked.has(i)) continue
      const turn = turns[i]
      if (!turn.answer) return undefined
      selected.push(turn.user, turn.answer)
    }
    if (selected.reduce((n, row) => n + textOf(row).length, 0) > 24000) return undefined
    return withFacts([...selected, latest])
  }

  // Keep all previous user questions and final assistant text. Do not forward
  // old calls/results, which would reintroduce unrelated browser page payloads.
  // If an old assistant has no final text, this follow-up may depend on a tool
  // artifact; take the normal full-history path instead.
  const projected: CompactionRow[] = []
  for (const row of earlier) {
    if (row.role === 'user') {
      projected.push(row)
      continue
    }
    const answer = visibleAnswer(row)
    if (!answer) return undefined
    projected.push(answer)
  }
  return [...projected, latest]
}
