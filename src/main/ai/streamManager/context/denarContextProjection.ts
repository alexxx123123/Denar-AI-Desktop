import {
  isStandaloneWeather,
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
  'from'
])
function terms(text: string): string[] {
  return [
    ...new Set(
      (text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [])
        .map((word) => word.replace(/s$/, ''))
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
  if (prior?.role === 'user' && answer?.role === 'assistant' && isStandaloneWeather(prior.parts) && finalText(answer))
    return 'temporal-followup'
  return undefined
}

export function projectSmartHistory(rows: CompactionRow[], mode: SmartContextMode): CompactionRow[] | undefined {
  const latest = rows.at(-1)
  if (!latest || latest.role !== 'user' || contextualSmartMode(latest.parts, rows.slice(0, -1)) !== mode)
    return undefined
  const earlier = rows.slice(0, -1)
  if (
    earlier.some(
      (row) =>
        row.compactionSummary ||
        !['user', 'assistant'].includes(row.role) ||
        (row.role === 'user' &&
          row.parts.some((part) => part.type !== 'text' || enduringDirective.test(part.text ?? ''))) ||
        (row.role === 'assistant' &&
          row.parts.some((part) =>
            part.type.startsWith('tool-') || part.type === 'dynamic-tool'
              ? !isResearchTool(part) || !['output-available', 'output-error'].includes(String(part.state))
              : !['text', 'reasoning', 'step-start'].includes(part.type)
          ))
    )
  )
    return undefined
  if (mode === 'standalone') return [latest]
  if (mode === 'temporal-followup') {
    const previous = earlier.at(-2)!
    const answer = finalText(earlier.at(-1)!)
    return answer ? [previous, answer, latest] : undefined
  }
  if (mode === 'recall') {
    const query = terms(textOf(latest))
    const matches: CompactionRow[][] = []
    for (let i = 0; i + 1 < earlier.length; i++) {
      const user = earlier[i],
        assistant = earlier[i + 1]
      if (user.role !== 'user' || assistant.role !== 'assistant') continue
      const answer = finalText(assistant)
      if (!answer) continue
      const evidence = new Set(terms(textOf(user) + ' ' + textOf(answer)))
      if (query.some((word) => evidence.has(word))) matches.push([user, answer])
    }
    // Ambiguous or oversized recall falls back instead of silently excluding evidence.
    if (!matches.length || matches.length > 3) return undefined
    const selected = matches.flat()
    if (selected.reduce((n, row) => n + textOf(row).length, 0) > 16000) return undefined
    return [...selected, latest]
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
    const lastTool = row.parts.findLastIndex(isResearchTool)
    const parts = row.parts.slice(lastTool + 1).filter((part) => part.type === 'text' && part.text?.trim())
    if (!parts.length) return undefined
    projected.push({ ...row, parts })
  }
  return [...projected, latest]
}
