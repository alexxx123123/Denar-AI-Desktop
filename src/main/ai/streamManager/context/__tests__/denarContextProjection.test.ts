import { describe, expect, it } from 'vitest'

import type { CompactionRow } from '../compaction'
import { projectSmartHistory } from '../denarContextProjection'

const user = (id: string, text: string): CompactionRow => ({ id, role: 'user', parts: [{ type: 'text', text }] })
const research: CompactionRow = {
  id: 'a1',
  role: 'assistant',
  modelId: 'p::m',
  parts: [
    { type: 'text', text: 'I will compare the phones.' },
    { type: 'tool-web_search', state: 'output-available', output: 'large browser evidence '.repeat(6000) },
    { type: 'reasoning', text: 'analysis' },
    { type: 'text', text: 'The S25 Ultra has the best ultrawide camera.' }
  ]
}

describe('Denar transient context projection', () => {
  it('drops old search payload from an independent arithmetic request without modifying it', () => {
    const rows = [user('u1', 'Compare Samsung phones'), research, user('u2', 'Calculate 2 + 3')]
    const before = JSON.stringify(rows)
    const projected = projectSmartHistory(rows, 'standalone')
    expect(projected).toEqual([rows[2]])
    expect(JSON.stringify(projected).length).toBeLessThan(JSON.stringify(rows).length / 100)
    expect(JSON.stringify(rows)).toBe(before)
  })

  it('retains the previous question and final answer for a comparison, not the old tool trace', () => {
    const latest = user('u2', 'Going back to the Samsung phones, which has the best camera and why?')
    const rows = [user('u1', 'Compare Samsung phones'), research, latest]
    expect(projectSmartHistory(rows, 'text-followup')).toEqual([
      rows[0],
      { ...research, parts: [research.parts.at(-1)] },
      latest
    ])
    expect(research.parts).toHaveLength(4)
  })

  it.each([
    user('u1', 'Always answer in Macedonian'),
    user('u1', 'Remember my usual report format'),
    { ...user('u1', 'Read this document'), parts: [{ type: 'file', filename: 'report.pdf' }] },
    { ...research, compactionSummary: 'Previous preferences' },
    { ...research, parts: [{ type: 'tool-automation_repl', state: 'approval-requested' }] },
    { ...research, parts: [{ type: 'tool-fs_read', state: 'output-available' }] }
  ])('keeps the original context when the earlier row may be essential: $id', (row) => {
    expect(projectSmartHistory([row, user('u2', 'Calculate 2 + 3')], 'standalone')).toBeUndefined()
  })

  it('recognizes deferred web research and its discovery tool but not arbitrary dynamic tools', () => {
    const dynamic = {
      ...research,
      parts: [
        { type: 'tool-tool_search', state: 'output-available' },
        { type: 'dynamic-tool', toolName: 'web_search', state: 'output-available', output: 'evidence' },
        { type: 'text', text: 'final answer' }
      ]
    }
    const latest = user('u2', 'Calculate 2 + 3')
    expect(projectSmartHistory([dynamic, latest], 'standalone')).toEqual([latest])
    expect(
      projectSmartHistory(
        [{ ...dynamic, parts: [{ type: 'dynamic-tool', toolName: 'fs_read', state: 'output-available' }] }, latest],
        'standalone'
      )
    ).toBeUndefined()
  })

  it('keeps the original context when a tool answer has no trailing final text', () => {
    const noFinal = { ...research, parts: research.parts.slice(0, 2) }
    const latest = user('u2', 'Going back to the Samsung phones, which has the best camera and why?')
    expect(
      projectSmartHistory([user('u1', 'Compare Samsung phones'), noFinal, latest], 'text-followup')
    ).toBeUndefined()
  })

  it('never projects an ambiguous follow-up', () => {
    expect(projectSmartHistory([research, user('u2', 'What about the other one?')], 'standalone')).toBeUndefined()
  })
})
