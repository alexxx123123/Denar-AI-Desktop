import { describe, expect, it, vi } from 'vitest'

import { OwnedLocalAiShutdown } from '../ownedLocalAiShutdown'

describe('Denar owned local AI final shutdown', () => {
  it('aborts new work, waits for owned cleanup and setup, and is idempotent', async () => {
    const registry = new OwnedLocalAiShutdown()
    const owned = vi.fn(async () => {
      expect(registry.signal.aborted).toBe(true)
    })
    const external = vi.fn(async () => undefined)
    registry.register(owned)
    registry.register(external)()
    const finish = registry.track()
    const first = registry.shutdown()
    expect(registry.shutdown()).toBe(first)
    expect(registry.signal.aborted).toBe(true)
    expect(() => registry.register(owned)).toThrow('shutting down')
    let complete = false
    void first.then(() => {
      complete = true
    })
    await Promise.resolve()
    expect(complete).toBe(false)
    finish()
    expect(await first).toBe(true)
    expect(owned).toHaveBeenCalledTimes(1)
    expect(external).not.toHaveBeenCalled()
  })

  it('does not hang on failure or an unresponsive cleanup', async () => {
    const failure = new OwnedLocalAiShutdown()
    failure.register(async () => {
      throw new Error('stop failed')
    })
    expect(await failure.shutdown()).toBe(false)
    const stuck = new OwnedLocalAiShutdown()
    stuck.register(() => new Promise<void>(() => undefined))
    expect(await stuck.shutdown(5)).toBe(false)
  })
})
