import { describe, expect, it } from 'vitest'

import type { Model } from '@shared/data/types/model'
import { usesApikoEndpoint } from '@shared/utils/denarPricing'

import {
  classifySmartTask,
  isExplicitVisualOnly,
  selectSmartContextMode,
  selectSmartEffort,
  shouldOmitInlineUi,
  useCompactInlineUi,
  useDraftPresentation
} from '../denarSmartPolicy'

const text = (text: string) => [{ type: 'text', text }]
const model = {
  capabilities: [],
  reasoning: { selectableEfforts: ['none', 'low', 'medium', 'high'] }
} as unknown as Model

describe('Denar local smart routing', () => {
  it.each([
    ['Hi! How are you today?', 'greeting'],
    ['Calculate 2 + 3', 'simple'],
    ['What do you know about me?', 'simple'],
    ['What is my favourite test animal?', 'simple'],
    ['Remember that my favourite test animal is otter', 'simple'],
    ['Forget that my favourite test animal is otter', 'simple'],
    ['Calculate 2 + 3 and search online', 'complex'],
    ['Explain the difference between RAM and VRAM in simple terms.', 'simple'],
    ['Rewrite this professionally: Hi John, can you fix the report today?', 'simple'],
    ['Calculate the monthly cost of using 350 kWh of electricity at €0.15 per kWh, plus a fixed €5 fee.', 'complex'],
    ['Compare Python and JavaScript for building a Windows desktop application.', 'complex'],
    ['Write a Python function that removes duplicates from a list.', 'complex'],
    ['Review your previous Python function for potential bugs and improve it with type hints.', 'recovery'],
    ['Hi, build a desktop application', 'complex'],
    ['What about the other one?', 'general']
  ] as const)('classifies %s as %s', (prompt, task) => {
    expect(classifySmartTask(text(prompt))).toBe(task)
  })
  it('does not skip tools for attachments or mixed messages', () => {
    expect(classifySmartTask([...text('Hi'), { type: 'file' }])).toBe('complex')
  })
  it.each([
    'Hi! How are you?',
    'What is 350 × 0.15 + 5?',
    'Explain RAM vs VRAM.',
    'Compare Python and JavaScript for building Windows desktop applications. Give three advantages of each.',
    'Write a Python function that removes duplicates from a list while preserving the original order.',
    'Review your previous Python function for potential bugs and improve it with type hints.',
    'Rewrite professionally: Hi John, please send me the report tomorrow.',
    'What do you know about me?',
    'Remember that my favourite test animal is otter',
    'What is my favourite test animal?'
  ])('omits optional UI for text-only live regression prompt %s', (prompt) => {
    expect(shouldOmitInlineUi(text(prompt))).toBe(true)
  })
  it.each([
    'Draw a chart of this',
    'Compare these with a graph',
    'Explain the attached file',
    'What about the other one?',
    'Search online for recent prices',
    'Create an interactive form'
  ])('retains normal tools for %s', (prompt) => {
    expect(shouldOmitInlineUi(text(prompt))).toBe(false)
  })
  it('does not hide UI for attachments or other modalities', () => {
    expect(shouldOmitInlineUi([...text('Explain RAM'), { type: 'file' }])).toBe(false)
  })
  it('uses only declared reasoning tiers and never overrides explicit choices', () => {
    expect(selectSmartEffort(model, 'greeting', 'default')).toBe('none')
    expect(selectSmartEffort(model, 'simple', undefined)).toBe('low')
    expect(selectSmartEffort(model, 'complex', 'default')).toBe('medium')
    expect(selectSmartEffort(model, 'recovery', 'default')).toBe('high')
    expect(selectSmartEffort(model, 'recovery', 'low')).toBe('low')
    expect(selectSmartEffort(model, 'greeting', 'high')).toBe('high')
    expect(selectSmartEffort(model, 'general', 'default')).toBe('default')
    expect(selectSmartEffort({ capabilities: [] } as unknown as Model, 'complex', 'default')).toBe('default')
  })
  it('identifies actual APIKO endpoints, not name or lookalike domains', () => {
    expect(usesApikoEndpoint({ responses: { baseUrl: 'https://api.apiko.app/v1' } })).toBe(true)
    expect(usesApikoEndpoint({ responses: { baseUrl: 'https://api.apiko.app.example.com/v1' } })).toBe(false)
    expect(usesApikoEndpoint({ responses: { baseUrl: 'https://api.apiko.app@other.com/v1' } })).toBe(false)
    expect(usesApikoEndpoint(undefined)).toBe(false)
  })
})

describe('Denar presentation routing', () => {
  it('loads a compact visual catalog for a standalone chart, not normal text or interactive forms', () => {
    expect(useCompactInlineUi(text('Show a chart of these statistics'))).toBe(true)
    expect(useCompactInlineUi(text('Make a chart with interactive input controls'))).toBe(false)
    expect(useCompactInlineUi(text('Show a chart of the attached file'))).toBe(false)
    expect(useCompactInlineUi(text('Hi'))).toBe(false)
  })
  it('opts into editable drafts only for explicitly requested writing, not code', () => {
    expect(useDraftPresentation(text('Rewrite professionally: Hi John'))).toBe(true)
    expect(useDraftPresentation(text('Draft an email to John'))).toBe(true)
    expect(useDraftPresentation(text('Rewrite this Python function'))).toBe(false)
    expect(shouldOmitInlineUi(text('Draft an email to John'))).toBe(true)
  })
})

it('terminates presentation-only turns only when explicitly requested', () => {
  expect(isExplicitVisualOnly(text('Show a bar chart only'))).toBe(true)
  expect(isExplicitVisualOnly(text('Show a bar chart and explain why'))).toBe(false)
  expect(isExplicitVisualOnly(text('Show an interactive chart only with buttons'))).toBe(false)
  expect(isExplicitVisualOnly(text('Show a bar chart'))).toBe(false)
})

describe('Denar V0.2.6 benchmark routing', () => {
  it.each([
    'what shte weahter like in skopje',
    'whats heawhthe rlike in skopje',
    'What is the weather like in Skopje?',
    'Write a professional email asking John to send me the report tomorrow',
    'Calculate 350 × 0.15 + 5'
  ])('uses low effort and a standalone projection: %s', (prompt) => {
    expect(classifySmartTask(text(prompt))).toBe('simple')
    expect(selectSmartContextMode(text(prompt))).toBe('standalone')
    expect(shouldOmitInlineUi(text(prompt))).toBe(true)
  })

  it('uses medium effort and textual continuity for a named comparison', () => {
    const prompt = text('Going back to the Samsung phones, which has the best camera and why?')
    expect(classifySmartTask(prompt)).toBe('complex')
    expect(selectSmartContextMode(prompt)).toBe('text-followup')
    expect(shouldOmitInlineUi(prompt)).toBe(true)
  })

  it.each([
    'What is the weather here?',
    'What is the weather in Skopje and compare with yesterday?',
    'What is the weather like there?',
    'Draft an email based on the previous report',
    'Write a professional email asking John to send me the attached report tomorrow',
    'Going back to the Samsung phones, which has the best price today?',
    'Calculate 2 + 3 and explain the previous answer'
  ])('retains ordinary context for %s', (prompt) => {
    expect(selectSmartContextMode(text(prompt))).toBeUndefined()
  })
})
