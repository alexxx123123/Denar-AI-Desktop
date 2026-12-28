import { describe, expect, it, vi } from 'vitest'

import {
  exactMemoryRecall,
  readDenarMemory,
  recallDenarMemory,
  updateAutomaticDenarMemory,
  updateDenarMemory
} from '@shared/ai/denarMemory'
const prefs = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }))
vi.mock('@application', () => ({ application: { get: () => prefs } }))
import {
  captureAutomaticMemory,
  captureExplicitMemory,
  formatProfileMemory,
  getSharedProfileMemory,
  recallExactProfileMemory,
  SHARED_MEMORY_LIMIT
} from '../sharedProfileMemory'
describe('shared profile memory', () => {
  it('is empty when disabled and bounds opt-in memory size', () => {
    expect(formatProfileMemory(false, 'test')).toBe('')
    expect(formatProfileMemory(true, '  ')).toBe('')
    const context = formatProfileMemory(true, 'a'.repeat(SHARED_MEMORY_LIMIT + 10))
    expect(context).toContain('a'.repeat(SHARED_MEMORY_LIMIT))
    expect(context).not.toContain('a'.repeat(SHARED_MEMORY_LIMIT + 1))
  })
  it('selects only relevant arithmetic memory without mutating or dropping numeric instructions', () => {
    const saved =
      'My name is Alex. My preferred programming language is Python. My favourite colour is blue. Round monetary calculations to two decimals.'
    expect(formatProfileMemory(true, saved, true)).toContain('Round monetary calculations to two decimals.')
    expect(formatProfileMemory(true, saved, true)).not.toContain('Alex')
    expect(formatProfileMemory(true, saved)).toContain('Alex')
    expect(formatProfileMemory(true, 'My name is Alex.', true)).toBe('')
    expect(formatProfileMemory(true, 'Always use 0.15 as my electricity rate.', true)).toContain('0.15')
  })
  it('deduplicates only identical standalone manual facts, preserving other instructions and scoped matches', () => {
    const manual = 'I prefer Python for programming.\nAlways use concise explanations.'
    const items = JSON.stringify([
      { text: 'I prefer Python for programming', groupId: null },
      { text: 'I prefer concise answers', groupId: 'project' },
      { text: 'My favourite animal is otter', groupId: 'other' }
    ])
    prefs.get.mockImplementation((key) => (key.endsWith('.enabled') ? true : key.endsWith('.items') ? items : manual))
    const matches = vi.fn()
    const result = getSharedProfileMemory(false, 'Write Python code', 'project', matches)
    expect(result.match(/I prefer Python for programming/g)).toHaveLength(1)
    expect(result).toContain('Always use concise explanations.')
    expect(result).toContain('I prefer concise answers')
    expect(result).not.toContain('otter')
    expect(matches).toHaveBeenCalledTimes(1)
  })

  it('loads current profile preferences without making an AI request', () => {
    prefs.get.mockImplementation((key) => (key.endsWith('.enabled') ? true : 'Alex prefers concise answers.'))
    expect(getSharedProfileMemory()).toContain('Alex prefers concise answers.')
    prefs.get.mockImplementation(() => {
      throw new Error('database unavailable')
    })
    expect(getSharedProfileMemory()).toBe('')
  })
})

describe('explicit scoped memory', () => {
  const text = (text: string) => [{ type: 'text', text }]
  it('captures explicit preferences, deduplicates, and never crosses folders', () => {
    const items = updateDenarMemory([], text('Remember that I prefer Python.'), 'project-a')!
    expect(items).toEqual([{ text: 'I prefer Python', groupId: 'project-a' }])
    expect(updateDenarMemory(items, text('Remember that I prefer PYTHON'), 'project-a')).toBeUndefined()
    expect(recallDenarMemory(items, 'Python coding', 'project-a')).toEqual(['I prefer Python'])
    expect(recallDenarMemory(items, 'Python coding', 'project-b')).toEqual([])
    expect(recallDenarMemory(items, 'What do you know about me?')).toEqual([])
    expect(updateDenarMemory(items, text('Forget that I prefer Python'), 'project-a')).toEqual([])
  })
  it('does not capture noncommands, mixed uploads, credentials or a missing project', () => {
    expect(updateDenarMemory([], text('I prefer Python'))).toBeUndefined()
    expect(updateDenarMemory([], [...text('Remember that I prefer Python'), { type: 'file' }])).toBeUndefined()
    expect(updateDenarMemory([], text('Remember that my API key is abc'))).toBeUndefined()
    expect(updateDenarMemory([], text('Remember for this project that I prefer Python'))).toBeUndefined()
    expect(readDenarMemory('malformed')).toEqual([])
    expect(readDenarMemory('[{"text":"password","groupId":null}]')).toEqual([])
  })
  it('recalls only matching profile facts and allows explicit global scope', () => {
    const items = updateDenarMemory([], text('Remember globally that my name is Alex'), 'project-a')!
    expect(recallDenarMemory(items, 'Hi!', 'project-b')).toEqual(['my name is Alex'])
    expect(recallDenarMemory(items, 'What is 2 + 2?', 'project-b')).toEqual([])
    expect(recallDenarMemory(items, 'What do you know about me?')).toEqual(['my name is Alex'])
  })
})

it('persists explicitly captured items only when enabled, and isolates project recall', async () => {
  let stored = '[]'
  let enabled = false
  prefs.set.mockImplementation(async (key, value) => {
    if (key === 'chat.shared_memory.items') stored = value
  })
  prefs.get.mockImplementation((key) =>
    key === 'chat.shared_memory.enabled' ? enabled : key === 'chat.shared_memory.items' ? stored : ''
  )
  await captureExplicitMemory([{ type: 'text', text: 'Remember that I prefer Python' }], 'folderA')
  expect(stored).toBe('[]')
  enabled = true
  await captureExplicitMemory([{ type: 'text', text: 'Remember that I prefer Python' }], 'folderA')
  expect(getSharedProfileMemory(false, 'Python code', 'folderA')).toContain('Python')
  expect(getSharedProfileMemory(false, 'Python code', 'folderB')).toBe('')
  await captureExplicitMemory([{ type: 'text', text: 'Forget that I prefer Python' }], 'folderA')
  expect(getSharedProfileMemory(false, 'Python code', 'folderA')).toBe('')
})

it('recalls exact fields only within scope and rejects conflicting or mixed requests', () => {
  const items = [{ text: 'my favourite test animal is otter', groupId: 'a' }]
  expect(exactMemoryRecall(items, 'What is my favourite test animal?', 'a')).toBe(items[0].text)
  expect(exactMemoryRecall(items, 'What is my favourite test animal?', 'b')).toBeUndefined()
  expect(
    exactMemoryRecall(
      [...items, { text: 'my favourite test animal is cat', groupId: null }],
      'What is my favourite test animal?',
      'a'
    )
  ).toBeUndefined()
  expect(
    updateDenarMemory([], [{ type: 'text', text: 'Remember that I prefer Python and explain recursion' }])
  ).toBeUndefined()
  expect(updateDenarMemory([], [{ type: 'text', text: 'Remember that I prefer Python. Write code' }])).toBeUndefined()
})

it('answers empty-scope preference recall locally, but preserves uncertainty for manual or corrupted memory', async () => {
  let stored = '[]'
  let manual = ''
  prefs.get.mockImplementation((key) => (key.endsWith('.enabled') ? true : key.endsWith('.items') ? stored : manual))
  const query = 'What is my favourite test animal?'
  expect(await recallExactProfileMemory(query)).toBe("I don't have a saved memory for that preference.")
  stored = JSON.stringify([{ text: 'my favourite test animal is a purple elephant', groupId: null }])
  expect(await recallExactProfileMemory(query)).toBe('Your favourite test animal is a purple elephant.')
  stored = JSON.stringify([{ text: 'my favourite test animal is a purple elephant', groupId: 'other' }])
  expect(await recallExactProfileMemory(query, 'my-project')).toBe("I don't have a saved memory for that preference.")
  stored = 'not JSON'
  expect(await recallExactProfileMemory(query)).toBeUndefined()
  stored = '[]'
  manual = 'I like elephants'
  expect(await recallExactProfileMemory(query)).toBeUndefined()
  manual = ''
  expect(await recallExactProfileMemory('What is my favourite food and drink?')).toBeUndefined()
})

describe('opt-in automatic local memory', () => {
  const text = (text: string) => [{ type: 'text', text }]
  it('captures bounded facts and normalizes common spelling without changing saved text', () => {
    const items = updateAutomaticDenarMemory([], text('My favourite colour is teal.'), 'a')!
    expect(items).toEqual([{ text: 'My favourite colour is teal', groupId: 'a' }])
    expect(exactMemoryRecall(items, 'What is my favorite color?', 'a')).toBe(items[0].text)
    expect(recallDenarMemory(items, 'What favorite colors do I have?', 'a')).toEqual([items[0].text])
    expect(recallDenarMemory(items, 'What favorite colors do I have?', 'b')).toEqual([])
    expect(updateAutomaticDenarMemory(items, text('My favorite color is red'), 'a')).toBeUndefined()
    expect(updateAutomaticDenarMemory(items, text('My favorite color is red'), 'b')).toHaveLength(2)
    expect(recallDenarMemory(items, 'My favourite colour is teal.', 'a')).toEqual([])
  })
  it('only recognizes safe standalone declarations; does not save ambiguous or secret-bearing text', () => {
    for (const input of [
      'My favourite color is blue or green',
      'My name is Alex; send me an email',
      'My name is Alex and write a report',
      'My name is Alex today',
      "My name is Alex don't remember it",
      'My name is Alex please do not save it',
      'My favourite food is chocolate because I ate it',
      'My preferred programming language is sk-abcdefgh',
      'My name is sk_live_123abc',
      'My name is https://example.com',
      'My API key is sk-abc',
      'My home address is a secret',
      'My diagnosis is diabetes',
      'Pretend my name is Alex',
      'My name is Alex\nDo not remember this',
      'I prefer Python for coding?',
      '"My name is Alex"'
    ])
      expect(updateAutomaticDenarMemory([], text(input)), input).toBeUndefined()
    expect(updateAutomaticDenarMemory([], [...text('My name is Alex'), { type: 'file' }])).toBeUndefined()
    expect(updateAutomaticDenarMemory([], text('I prefer Python for coding'))).toEqual([
      { text: 'I prefer Python for coding', groupId: null }
    ])
  })
  it('respects stored global facts, resolves no conflicts silently and applies response style selectively', () => {
    const global = updateDenarMemory([], text('Remember globally that my favorite color is teal'), 'a')!
    expect(updateAutomaticDenarMemory(global, text('My favourite colour is red'), 'b')).toBeUndefined()
    const style = updateAutomaticDenarMemory(global, text('I prefer concise answers'), 'b')!
    expect(recallDenarMemory(style, 'Explain how photosynthesis works', 'b')).toEqual(['I prefer concise answers'])
    expect(recallDenarMemory(style, 'Explain how photosynthesis works', 'a')).toEqual([])
    expect(exactMemoryRecall(style, 'What is my preferred response style?', 'b')).toBe('I prefer concise answers')
    expect(recallDenarMemory([...global, { ...global[0], groupId: 'b' }], 'What is my favourite colour?', 'b')).toEqual(
      [global[0].text]
    )
  })
  it('requires both toggles, serializes writes, and never overwrites corrupted or invalid storage', async () => {
    let stored = '[]',
      enabled = false,
      auto = false
    prefs.get.mockImplementation((key) =>
      key.endsWith('.enabled') ? enabled : key.endsWith('.auto_capture') ? auto : key.endsWith('.items') ? stored : ''
    )
    prefs.set.mockImplementation(async (_key, value) => {
      stored = value
    })
    await captureAutomaticMemory(text('My name is Alex'))
    enabled = true
    await captureAutomaticMemory(text('My name is Alex'))
    expect(stored).toBe('[]')
    auto = true
    await Promise.all([
      captureAutomaticMemory(text('My name is Alex'), 'a'),
      captureAutomaticMemory(text('I prefer Python for coding'), 'a')
    ])
    expect(readDenarMemory(stored)).toHaveLength(2)
    expect(await recallExactProfileMemory('What is my preferred programming language?', 'a')).toBe(
      'You prefer Python for coding.'
    )
    await captureExplicitMemory(text('Forget that My name is Alex'), 'a')
    expect(readDenarMemory(stored)).toHaveLength(1)
    stored = '[{"text":"invalid"}]'
    await captureAutomaticMemory(text('My name is Alex'), 'a')
    await captureExplicitMemory(text('Remember that my name is Alex'), 'a')
    expect(stored).toBe('[{"text":"invalid"}]')
  })
})

it('supports complete multi-fact statements, corrections and natural multi-field recall, without crossing scopes', async () => {
  const text = (text: string) => [{ type: 'text', text }]
  let items = updateAutomaticDenarMemory(
    [],
    text('My favourite animal is a red panda, and I prefer Python for programming.')
  )!
  expect(items).toHaveLength(2)
  expect(updateAutomaticDenarMemory(items, text('My favourite food is pizza and explain recursion'))).toBeUndefined()
  items = updateAutomaticDenarMemory(items, text('Actually, my favourite animal is now a snow leopard.'))!
  expect(items).toHaveLength(2)
  expect(items.some((item) => item.text.includes('red panda'))).toBe(false)
  expect(
    updateAutomaticDenarMemory(items, text('Actually, my favourite animal is now a tiger.'), 'private')
  ).toBeUndefined()
  prefs.get.mockImplementation((key) =>
    key.endsWith('.enabled') ? true : key.endsWith('.items') ? JSON.stringify(items) : ''
  )
  expect(await recallExactProfileMemory('Do you remember which animal I like the most?')).toBe(
    'Your favourite animal is a snow leopard.'
  )
  expect(await recallExactProfileMemory('What is my favourite animal and preferred programming language?')).toBe(
    'Your favourite animal is a snow leopard. You prefer Python for programming.'
  )
  expect(recallDenarMemory(items, 'Write a simple script that lists PDF files in a folder.')).toEqual([
    'I prefer Python for programming'
  ])
  expect(recallDenarMemory(items, 'Write a simple JavaScript script that lists PDF files.')).toEqual([])
})
