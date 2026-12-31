import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LocalEngineActivity } from '../localEngineActivity'

describe('managed local AI resource lifetime', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('does not probe at startup and unloads after five idle minutes, not during inference', async () => {
    const busy = vi.fn(async () => false)
    const stop = vi.fn(async () => undefined)
    const activity = new LocalEngineActivity(() => ({ idleMinutes: 5, gamingProtection: true }), busy)
    await vi.advanceTimersByTimeAsync(600000)
    expect(busy).not.toHaveBeenCalled()
    const release = await activity.acquireManaged('ollama')
    const unregister = activity.register('ollama', 42, stop)
    await vi.advanceTimersByTimeAsync(600000)
    expect(stop).not.toHaveBeenCalled()
    release()
    await vi.advanceTimersByTimeAsync(299999)
    expect(stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(stop).toHaveBeenCalledTimes(1)
    unregister()
  })

  it('resets the timer after a new request and respects keep loaded', async () => {
    let idleMinutes = 5
    const stop = vi.fn(async () => undefined)
    const activity = new LocalEngineActivity(
      () => ({ idleMinutes, gamingProtection: false }),
      async () => false
    )
    activity.register('strata', 99, stop)
    await vi.advanceTimersByTimeAsync(240000)
    const release = await activity.acquireManaged('strata')
    release()
    await vi.advanceTimersByTimeAsync(240000)
    expect(stop).not.toHaveBeenCalled()
    idleMinutes = -1
    await vi.advanceTimersByTimeAsync(600000)
    expect(stop).not.toHaveBeenCalled()
    idleMinutes = 0
    await vi.advanceTimersByTimeAsync(15000)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('blocks new managed work under GPU load and releases only idle owned engines', async () => {
    let gaming = false
    const busy = vi.fn(async () => gaming)
    const stop = vi.fn(async () => undefined)
    const activity = new LocalEngineActivity(() => ({ idleMinutes: 5, gamingProtection: true }), busy)
    const release = await activity.acquireManaged('strata')
    activity.register('strata', 99, stop)
    gaming = true
    await vi.advanceTimersByTimeAsync(30000)
    expect(stop).not.toHaveBeenCalled()
    await expect(activity.acquireManaged('strata')).rejects.toThrow('Gaming protection')
    release()
    await vi.advanceTimersByTimeAsync(15000)
    expect(busy).toHaveBeenCalledWith([99])
    expect(stop).toHaveBeenCalledTimes(1)
    // An externally managed runtime uses the ordinary lease and is never registered for shutdown.
    activity.acquire('ollama')()
    await vi.advanceTimersByTimeAsync(300000)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('keeps setup exclusive and rejects switching during shutdown', async () => {
    const activity = new LocalEngineActivity(
      () => ({ idleMinutes: 0, gamingProtection: false }),
      async () => false
    )
    const setup = activity.acquire('ollama', true)
    expect(() => activity.acquire('ollama')).toThrow('busy')
    expect(() => activity.acquire('strata')).toThrow('Another local AI engine')
    let finish!: () => void
    activity.register(
      'ollama',
      42,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    setup()
    await vi.advanceTimersByTimeAsync(1)
    expect(() => activity.acquire('ollama')).toThrow('releasing resources')
    finish()
    await vi.advanceTimersByTimeAsync(1)
    activity.acquire('strata')()
  })

  it('never stops an engine if a new request arrived during the idle GPU sample', async () => {
    let finish!: (busy: boolean) => void
    const probe = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        })
    )
    const stop = vi.fn(async () => undefined)
    const activity = new LocalEngineActivity(() => ({ idleMinutes: 5, gamingProtection: true }), probe)
    activity.register('ollama', 99, stop)
    await vi.advanceTimersByTimeAsync(15000)
    const release = activity.acquire('ollama')
    finish(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(stop).not.toHaveBeenCalled()
    release()
  })
})
