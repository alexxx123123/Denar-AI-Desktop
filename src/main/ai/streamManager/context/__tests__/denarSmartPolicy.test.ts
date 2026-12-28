import { describe, expect, it } from 'vitest'

import type { Model } from '@shared/data/types/model'
import { getApikoPublishedPricing, usesApikoEndpoint } from '@shared/utils/denarPricing'
import { computeLanguageCost, createAiUsagePricingSnapshot } from '@shared/utils/usagePricing'

import {
  classifySmartTask,
  isTextOnlyContextMode,
  isExplicitVisualOnly,
  selectSmartContextMode,
  selectSmartEffort,
  shouldOmitInlineUi,
  shouldUseCompactInlineUi,
  shouldUseDraftPresentation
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
    ['Calculate the monthly cost of using 350 kWh of electricity at €0.15 per kWh, plus a fixed €5 fee.', 'simple'],
    ['Estimate the monthly electricity bill based on my previous rates and taxes.', 'recovery'],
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
    expect(shouldUseCompactInlineUi(text('Show a chart of these statistics'))).toBe(true)
    expect(shouldUseCompactInlineUi(text('Make a chart with interactive input controls'))).toBe(false)
    expect(shouldUseCompactInlineUi(text('Show a chart of the attached file'))).toBe(false)
    expect(shouldUseCompactInlineUi(text('Hi'))).toBe(false)
  })
  it('opts into editable drafts only for explicitly requested writing, not code', () => {
    expect(shouldUseDraftPresentation(text('Rewrite professionally: Hi John'))).toBe(true)
    expect(shouldUseDraftPresentation(text('Draft an email to John'))).toBe(true)
    expect(shouldUseDraftPresentation(text('Rewrite this Python function'))).toBe(false)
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

describe('Denar V0.2.8 independent context and reasoning', () => {
  it.each([
    ['What temperatures did you tell me to expect today and tomorrow?', 'recall', 'simple'],
    ['Which phones did we compare earlier, and which one did you recommend for camera quality?', 'recall', 'simple'],
    ['What books did you mention earlier?', 'recall', 'simple'],
    [
      'Write a Python function that removes duplicates from a list while preserving the original order. Support both hashable and unhashable items, include type hints, explain the time complexity and provide tests.',
      'independent-text',
      'complex'
    ],
    [
      'Critically review your previous Python implementation. Identify hidden bugs and improve it if necessary, but do not change its intended behaviour.',
      'previous-text',
      'recovery'
    ],
    ['Explain the difference between RAM and VRAM in simple terms.', 'independent-text', 'simple']
  ] as const)('separates context and effort for %s', (prompt, mode, task) => {
    expect(selectSmartContextMode(text(prompt))).toBe(mode)
    expect(classifySmartTask(text(prompt))).toBe(task)
    expect(isTextOnlyContextMode(mode, text(prompt))).toBe(true)
    expect(shouldOmitInlineUi(text(prompt))).toBe(true)
  })
  it.each([
    'What did we compare earlier and check the prices online?',
    'Write a Python function using the attached file.',
    'Write a function based on our previous discussion.',
    'Write a function to process the data.',
    'Critically review your previous Python function and run the tests.',
    'Explain this again.',
    'Which one is better now?'
  ])('keeps uncertain or tool-dependent tasks on the normal path: %s', (prompt) => {
    expect(selectSmartContextMode(text(prompt))).toBeUndefined()
  })
  it('uses only published rates for the actual APIKO model and preserves uncertainty elsewhere', () => {
    const configs = { responses: { baseUrl: 'https://api.apiko.app/v1' } }
    expect(getApikoPublishedPricing(configs, 'gpt-6.2-sol')).toEqual({
      input: { perMillionTokens: 0.1125, currency: 'USD' },
      output: { perMillionTokens: 0.5625, currency: 'USD' },
      cacheRead: { perMillionTokens: 0.005625, currency: 'USD' },
      inputTokenTiers: [
        {
          minInputTokens: 272001,
          input: { perMillionTokens: 0.198, currency: 'USD' },
          output: { perMillionTokens: 0.7425, currency: 'USD' },
          cacheRead: { perMillionTokens: 0.0099, currency: 'USD' }
        }
      ]
    })
    expect(getApikoPublishedPricing(configs, 'gpt-6.2-astra')).toBeUndefined()
    expect(
      getApikoPublishedPricing({ responses: { baseUrl: 'https://api.apiko.app.example.com' } }, 'gpt-6.2-sol')
    ).toBeUndefined()
    expect(
      getApikoPublishedPricing({ ...configs, chat: { baseUrl: 'https://other.example' } }, 'gpt-6.2-sol')
    ).toBeUndefined()
  })
})

it('estimates APIKO cached and long-context prices per request without double-counting reasoning', () => {
  const pricing = createAiUsagePricingSnapshot(
    getApikoPublishedPricing({ responses: { baseUrl: 'https://api.apiko.app/v1' } }, 'gpt-6.2-sol')
  )!
  expect(pricing.currency).toBe('USD')
  const short = computeLanguageCost(
    { inputTokens: 2000, inputTokenDetails: { cacheReadTokens: 1000 }, outputTokens: 100 },
    pricing
  )
  expect(short?.cost).toBeCloseTo((1000 * 0.1125 + 1000 * 0.005625 + 100 * 0.5625) / 1e6, 12)
  const long = computeLanguageCost(
    { inputTokens: 272001, inputTokenDetails: { cacheReadTokens: 1000 }, outputTokens: 100 },
    pricing
  )
  expect(long?.cost).toBeCloseTo((271001 * 0.198 + 1000 * 0.0099 + 100 * 0.7425) / 1e6, 12)
})

it('routes retrospective weather and standalone public research separately', () => {
  expect(
    selectSmartContextMode(
      text(
        'Going back to the beginning of our conversation, what was the weather in Skopje, and what did you predict for tomorrow?'
      )
    )
  ).toBe('recall')
  expect(selectSmartContextMode(text('Compare Samsung Galaxy S24 Ultra and S25 Ultra with specs and pictures'))).toBe(
    'public-research'
  )
  expect(selectSmartContextMode(text('Compare the two phones with specs and pictures'))).not.toBe('public-research')
  expect(shouldUseCompactInlineUi(text('Create a chart with interactive tabs'))).toBe(true)
  expect(shouldUseCompactInlineUi(text('Create a chart with interactive input controls'))).toBe(false)
  expect(isExplicitVisualOnly(text('Show an interactive chart only with tabs'))).toBe(false)
})

describe('V0.3.4 routing regressions', () => {
  it.each([
    'whats hte wehaer like in skopjie ?',
    'whats the weather like in skopje ?',
    'what is the weater like in London?',
    'whats teh waehter like in Paris?',
    'how is the temperture in Berlin?'
  ])('keeps equivalent named-place weather questions on the efficient route: %s', (prompt) => {
    const parts = text(prompt)
    expect(classifySmartTask(parts)).toBe('simple')
    expect(selectSmartContextMode(parts)).toBe('standalone')
    expect(shouldOmitInlineUi(parts)).toBe(true)
    expect(parts[0].text).toBe(prompt)
  })

  it.each([
    'What is the weather like here?',
    'What is the weather in Skopje and compare with yesterday?',
    'whats hte wehaer like in my city?',
    'whats hte wehaer like in Skopje with charts?',
    'what is the heater like in Skopje?',
    'what is the water like in Skopje?',
    'what is the weather in Skopje tomorrow?',
    'weather in Skopje or Paris',
    'what is the weather in Skopje and show a chart'
  ])('does not narrow ambiguous, multi-intent, or unrelated questions: %s', (prompt) => {
    expect(selectSmartContextMode(text(prompt))).not.toBe('standalone')
  })

  it('keeps public comparisons with an explicit request for a recommendation and pictures on the research route', () => {
    const parts = text(
      'Compare the Samsung Galaxy S24+, S24 Ultra and S25 Ultra. Include actual product pictures, a specification table, advantages, disadvantages and your recommendation.'
    )
    expect(selectSmartContextMode(parts)).toBe('public-research')
    expect(shouldOmitInlineUi(parts)).toBe(false)
    expect(shouldUseCompactInlineUi(parts)).toBe(true)
  })

  it.each([
    'Compare your previous recommendation with the latest specifications',
    'Compare my phone with Samsung Galaxy S25 Ultra and include pictures',
    'Compare the two phones and include specifications and your recommendation.',
    'Compare your recommendation with reviews online'
  ])('retains context for dependent research: %s', (prompt) => {
    expect(selectSmartContextMode(text(prompt))).not.toBe('public-research')
  })

  it.each([
    'Compare Python and JavaScript with diagrams',
    'Explain RAM with pictures',
    'Compare the products with photos',
    'Explain the spreadsheet with screenshots',
    'Explain RAM and include a pciture',
    'Explain RAM and include graphs'
  ])('does not suppress requested visuals: %s', (prompt) => {
    expect(shouldOmitInlineUi(text(prompt))).toBe(false)
  })

  it('keeps full interactive capability for a research request that asks for controls', () => {
    const parts = text('Compare Samsung Galaxy S24 Ultra and S25 Ultra with specifications and interactive sliders')
    expect(shouldOmitInlineUi(parts)).toBe(false)
    expect(shouldUseCompactInlineUi(parts)).toBe(false)
  })

  it('recognises misspelled complex intent without forcing a cheap route', () => {
    const parts = text('Reserach Samsung Galaxy S25 Ultra')
    expect(classifySmartTask(parts)).toBe('complex')
    expect(selectSmartContextMode(parts)).toBeUndefined()
  })
})

it.each([
  'Write a simple Python script that lists all PDF files in a folder.',
  'Write a simple JavaScript script that lists all PDF files in a folder.',
  'Recommend three animals I might enjoy watching documentaries about, based on what you know about me.',
  'What is my favourite animal and preferred programming language?'
])('routes safe text or recall without expensive presentation for %s', (prompt) => {
  expect(classifySmartTask(text(prompt))).toBe('simple')
  expect(shouldOmitInlineUi(text(prompt))).toBe(true)
})
it('keeps execution, attachment, external and prior-code requests out of the standalone drafting shortcut', () => {
  for (const prompt of [
    'Write a script to execute on my PC',
    'Write a script using the attached file',
    'Write a script to search online',
    'Write a script based on your previous answer'
  ]) {
    expect(selectSmartContextMode(text(prompt))).not.toBe('independent-text')
  }
})
