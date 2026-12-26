import { selectSmartContextMode, type SmartContextMode } from '@shared/ai/denarSmartPolicy'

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

export function projectSmartHistory(rows: CompactionRow[], mode: SmartContextMode): CompactionRow[] | undefined {
  const latest = rows.at(-1)
  if (!latest || latest.role !== 'user' || selectSmartContextMode(latest.parts) !== mode) return undefined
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
              ? !isResearchTool(part) || part.state !== 'output-available'
              : !['text', 'reasoning', 'step-start'].includes(part.type)
          ))
    )
  )
    return undefined
  if (mode === 'standalone') return [latest]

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
