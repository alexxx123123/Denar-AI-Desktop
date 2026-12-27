import { describe, expect, it, vi } from 'vitest'

import { exactMemoryRecall, readDenarMemory, recallDenarMemory, updateDenarMemory } from '@shared/ai/denarMemory'
const prefs = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }))
vi.mock('@application', () => ({ application: { get: () => prefs } }))
import {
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
  expect(await recallExactProfileMemory(query)).toBe('My favourite test animal is a purple elephant.')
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
