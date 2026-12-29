import { describe, expect, it } from 'vitest'

import type { CompactionRow } from '../compaction'
import { contextualSmartMode, projectSmartHistory } from '../denarContextProjection'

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

describe('V0.2.7 relevant context', () => {
  const weatherUser = user('w1', 'What is the weather like in Skopje?')
  const weatherAnswer: CompactionRow = {
    id: 'w2',
    role: 'assistant',
    parts: [
      { type: 'tool-automation_repl', state: 'output-error', errorText: 'invalid argument' },
      { type: 'tool-automation_repl', state: 'output-available', output: 'browser documentation '.repeat(7000) },
      { type: 'text', text: 'Skopje is cloudy today, 6 degrees.' }
    ]
  }
  it('rewrites a complete inline email without old web traces', () => {
    const latest = user('new', 'Rewrite professionally: Hi John, please send me the report tomorrow.')
    expect(
      projectSmartHistory(
        [user('u1', 'Compare Samsung phones'), research, weatherUser, weatherAnswer, latest],
        'standalone'
      )
    ).toEqual([latest])
  })
  it('identifies a temporal follow-up and keeps only the recent weather exchange', () => {
    const latest = user('new', 'What about tomorrow?')
    const earlier = [user('u1', 'Compare Samsung phones'), research, weatherUser, weatherAnswer]
    expect(contextualSmartMode(latest.parts, earlier)).toBe('temporal-followup')
    expect(projectSmartHistory([...earlier, latest], 'temporal-followup')).toEqual([
      weatherUser,
      { ...weatherAnswer, parts: [weatherAnswer.parts[2]] },
      latest
    ])
    expect(contextualSmartMode(latest.parts, earlier.slice(0, 2))).toBeUndefined()
  })
  it('recalls the relevant phone exchange without transmitting unrelated weather or writing', () => {
    const latest = user('new', 'What phones did we compare earlier?')
    const first = user('u1', 'Compare Samsung phones')
    expect(projectSmartHistory([first, research, weatherUser, weatherAnswer, latest], 'recall')).toEqual([
      first,
      { ...research, parts: [research.parts.at(-1)] },
      latest
    ])
    expect(projectSmartHistory([weatherUser, weatherAnswer, latest], 'recall')).toBeUndefined()
  })
})

describe('V0.2.8 general retrieval', () => {
  const answer = (id: string, text: string): CompactionRow => ({
    id,
    role: 'assistant',
    parts: [{ type: 'text', text }]
  })
  const codePrompt = user(
    'code-u',
    'Write a Python function that removes duplicates from a list while preserving the original order. Include tests.'
  )
  const implementation = answer(
    'code-a',
    'Complete implementation:\n```python\ndef deduplicate(items):\n    return list(dict.fromkeys(items))\n```\nNote: hashable only.'
  )
  const original = [user('old', 'Compare Samsung phones'), research]
  it('keeps the entire implementation and requirements, excluding old research payloads', () => {
    const latest = user(
      'review',
      'Critically review your previous Python implementation. Identify hidden bugs and improve it if necessary.'
    )
    const rows = [...original, codePrompt, implementation, latest]
    const before = JSON.stringify(rows)
    expect(projectSmartHistory(rows, 'previous-text')).toEqual([codePrompt, implementation, latest])
    expect(JSON.stringify(rows)).toBe(before)
  })
  it('drops unrelated context for independent coding without dropping the user prompt', () => {
    expect(projectSmartHistory([...original, codePrompt], 'independent-text')).toEqual([codePrompt])
  })
  it('recalls both relevant dated answers and not an email containing tomorrow', () => {
    const weather = user('weather', 'What is the weather like in Skopje?')
    const today = answer('today', 'Today: 4°C to 9°C.')
    const tomorrowUser = user('tomorrow-u', 'What about tomorrow?')
    const tomorrow = answer('tomorrow-a', 'Tomorrow: 2°C to 8°C.')
    const email = user('email-u', 'Rewrite professionally: Hi John, please send me the report tomorrow.')
    const draft = answer('email-a', 'Dear John, please send the report tomorrow.')
    const recall = user('recall', 'What temperatures did you tell me to expect today and tomorrow?')
    const rows = [...original, weather, today, tomorrowUser, tomorrow, email, draft, recall]
    expect(projectSmartHistory(rows, 'recall')).toEqual([weather, today, tomorrowUser, tomorrow, recall])
  })
  it('includes the numeric values from a completed display card, rather than the browser trace', () => {
    const weather = user('weather', 'What is the weather like in Skopje?')
    const today: CompactionRow = {
      id: 'today',
      role: 'assistant',
      parts: [
        { type: 'tool-web_search', state: 'output-available', output: 'irrelevant raw page '.repeat(2000) },
        {
          type: 'tool-render_ui',
          state: 'output-available',
          input: { elements: [{ type: 'Metric', label: 'Temperature', value: '13°C' }] }
        },
        { type: 'text', text: 'Source: weather forecast.' }
      ]
    }
    const recall = user('recall', 'What temperature did you tell me to expect?')
    const projected = projectSmartHistory([weather, today, recall], 'recall')
    expect(JSON.stringify(projected)).toContain('13°C')
    expect(JSON.stringify(projected)).not.toContain('irrelevant raw page')
  })
  it('recalls the older comparison even with a compound retrospective question', () => {
    const latest = user(
      'recall',
      'Which phones did we compare earlier, and which one did you recommend for camera quality?'
    )
    expect(projectSmartHistory([...original, codePrompt, implementation, latest], 'recall')).toEqual([
      original[0],
      { ...research, parts: [research.parts.at(-1)] },
      latest
    ])
  })
  it('retains the ordinary context when the requested previous code is ambiguous', () => {
    const review = user('review', 'Review your previous Python implementation.')
    expect(
      projectSmartHistory(
        [
          codePrompt,
          implementation,
          user('u3', 'What about the other item?'),
          answer('a3', 'That is different.'),
          review
        ],
        'previous-text'
      )
    ).toBeUndefined()
    expect(projectSmartHistory([...original, review], 'previous-text')).toBeUndefined()
  })
  it('falls back for a matching oversized card rather than losing actual displayed values', () => {
    const prior = user('u', 'Compare phone cameras')
    const card: CompactionRow = {
      id: 'card',
      role: 'assistant',
      parts: [{ type: 'tool-render_ui', state: 'output-available', input: { data: 'x'.repeat(9000) } }]
    }
    expect(
      projectSmartHistory([prior, card, user('r', 'Which phones did we compare earlier?')], 'recall')
    ).toBeUndefined()
  })
})

it('preserves bounded memory facts and relevant older research while dropping unrelated traces', () => {
  const fact = user('f1', 'Remember that my favourite animal is otter.')
  const ack: CompactionRow = { id: 'f2', role: 'assistant', parts: [{ type: 'text', text: 'Saved to memory.' }] }
  const prior = user('u1', 'Compare Samsung phones')
  const latest = user('recall', 'Which phones did we compare earlier?')
  const rows = [fact, ack, prior, research, latest]
  expect(projectSmartHistory(rows, 'recall')).toEqual([
    fact,
    ack,
    prior,
    { ...research, parts: [research.parts.at(-1)] },
    latest
  ])
  const directive = user('directive', 'Remember that my preference is always search online.')
  expect(projectSmartHistory([directive, ack, prior, research, latest], 'recall')).toBeUndefined()
})

it('projects independent public research without losing saved older evidence', () => {
  const latest = user('u2', 'Compare Samsung Galaxy S24 Ultra and S25 Ultra with specifications and photos')
  const rows = [user('u1', 'Compare Samsung phones'), research, latest]
  const before = JSON.stringify(rows)
  expect(projectSmartHistory(rows, 'public-research')).toEqual([latest])
  expect(JSON.stringify(rows)).toBe(before)
})

it('projects misspelled weather questions without rewriting the original or dropping durable user constraints', () => {
  const latest = user('u2', 'whats hte wehaer like in skopjie ?')
  const rows = [user('u1', 'Compare Samsung phones'), research, latest]
  const before = JSON.stringify(rows)
  expect(projectSmartHistory(rows, 'standalone')).toEqual([latest])
  expect(JSON.stringify(rows)).toBe(before)
  expect(projectSmartHistory([user('directive', 'Always answer in Celsius'), ...rows], 'standalone')).toBeUndefined()
})

it('retains naturally stated durable facts without bringing back old web traces', () => {
  const fact = user('f1', 'My favourite animal is otter.')
  const ack: CompactionRow = { id: 'f2', role: 'assistant', parts: [{ type: 'text', text: 'Noted.' }] }
  const latest = user('new', 'Calculate 2 + 3')
  expect(
    projectSmartHistory([fact, ack, user('u1', 'Compare Samsung phones'), research, latest], 'standalone')
  ).toEqual([fact, ack, latest])
})

it('retains rendered comparison data in an ordinary text follow-up without replaying raw tool output', () => {
  const question = user('u1', 'Compare Samsung phones')
  const answer: CompactionRow = {
    id: 'a1',
    role: 'assistant',
    parts: [
      { type: 'tool-web_search', state: 'output-available', output: 'large raw browser data '.repeat(5000) },
      {
        type: 'tool-render_ui',
        state: 'output-available',
        input: { elements: [{ type: 'Metric', label: 'S25 Ultra', value: '5000 mAh' }] }
      },
      { type: 'text', text: 'The S25 Ultra is the newer phone.' }
    ]
  }
  const latest = user('u2', 'Going back to the Samsung phones, which has the best camera and why?')
  const rows = [question, answer, latest]
  const before = JSON.stringify(rows)
  const projected = projectSmartHistory(rows, 'text-followup')
  expect(JSON.stringify(projected)).toContain('5000 mAh')
  expect(JSON.stringify(projected)).not.toContain('large raw browser data')
  expect(JSON.stringify(rows)).toBe(before)
  expect(JSON.stringify(projected).length).toBeLessThan(before.length / 100)
})

describe('standalone connected reads', () => {
  const latest = user('new', 'Use my connected GitHub plugin to list my Denar AI repositories. Do not modify anything.')
  const audit: CompactionRow = {
    id: 'audit',
    role: 'assistant',
    parts: [
      { type: 'text', text: 'I checked the repository.' },
      {
        type: 'dynamic-tool',
        toolName: 'mcp__github__readFile',
        state: 'output-available',
        output: 'source code from audit '.repeat(12_000)
      },
      { type: 'text', text: 'The audit passed. No files modified.' }
    ]
  }
  it('keeps prior directives and all visible answers without resending enormous completed tool output', () => {
    const rows = [user('u1', 'Always respond in English. Audit my code.'), audit, latest]
    const before = JSON.stringify(rows)
    expect(contextualSmartMode(latest.parts, rows.slice(0, -1))).toBe('connector-read')
    const projected = projectSmartHistory(rows, 'connector-read')
    expect(projected).toEqual([rows[0], { ...audit, parts: [audit.parts[0], audit.parts[2]] }, latest])
    expect(JSON.stringify(projected).length).toBeLessThan(before.length / 100)
    expect(JSON.stringify(rows)).toBe(before)
  })
  it.each([
    'List my local GitHub repositories.',
    'List my GitHub repositories and delete the old ones.',
    'List my previous GitHub repositories.',
    'List my GitHub repositories based on the earlier report.',
    'Are you sure?'
  ])('does not omit evidence for ambiguous or compound request %s', (prompt) => {
    expect(contextualSmartMode(user('x', prompt).parts, [audit])).not.toBe('connector-read')
  })
  it('retains full history for unresolved approvals, attachments, UI-only answers and compacted history', () => {
    for (const row of [
      { ...audit, parts: [{ ...audit.parts[1], state: 'approval-requested' }, audit.parts[2]] },
      { ...audit, parts: [audit.parts[1]] },
      { ...audit, parts: [{ ...audit.parts[1], toolName: 'render_ui' }, audit.parts[2]] },
      { ...audit, compactionSummary: 'Earlier context' },
      { ...user('file', 'attachment'), parts: [{ type: 'file' }] }
    ])
      expect(projectSmartHistory([row, latest], 'connector-read')).toBeUndefined()
  })
})
