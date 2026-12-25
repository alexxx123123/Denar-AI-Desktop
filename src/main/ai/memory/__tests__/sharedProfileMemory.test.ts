import { describe, expect, it, vi } from 'vitest'
const prefs = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@application', () => ({ application: { get: () => prefs } }))
import { formatProfileMemory, getSharedProfileMemory, SHARED_MEMORY_LIMIT } from '../sharedProfileMemory'
describe('shared profile memory', () => {
  it('is empty when disabled and bounds opt-in memory size', () => {
    expect(formatProfileMemory(false, 'test')).toBe('')
    expect(formatProfileMemory(true, '  ')).toBe('')
    const context = formatProfileMemory(true, 'a'.repeat(SHARED_MEMORY_LIMIT + 10))
    expect(context).toContain('a'.repeat(SHARED_MEMORY_LIMIT))
    expect(context).not.toContain('a'.repeat(SHARED_MEMORY_LIMIT + 1))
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
