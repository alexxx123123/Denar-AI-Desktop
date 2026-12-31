/** Final-quit barrier for on-demand, Denar-owned runtimes and setup operations. */
export class OwnedLocalAiShutdown {
  private readonly controller = new AbortController()
  private readonly cleanups = new Set<() => Promise<void>>()
  private pending?: Promise<boolean>

  get signal() {
    return this.controller.signal
  }

  register(cleanup: () => Promise<void>): () => void {
    this.signal.throwIfAborted()
    this.cleanups.add(cleanup)
    return () => {
      this.cleanups.delete(cleanup)
    }
  }

  track(): (clean?: boolean) => void {
    let finish!: (clean: boolean) => void
    const done = new Promise<boolean>((resolve) => {
      finish = resolve
    })
    const unregister = this.register(async () => {
      if (!(await done)) throw new Error('Local AI operation cleanup failed.')
    })
    return (clean = true) => {
      unregister()
      finish(clean)
    }
  }

  shutdown(timeoutMs = 15000): Promise<boolean> {
    if (this.pending) return this.pending
    const cleanups = [...this.cleanups]
    // Defer callbacks until the shared promise exists, including reentrant calls.
    this.pending = Promise.resolve().then(async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([
          Promise.allSettled(cleanups.map((cleanup) => Promise.resolve().then(cleanup))).then((results) =>
            results.every((result) => result.status === 'fulfilled')
          ),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), timeoutMs)
          })
        ])
      } finally {
        clearTimeout(timer)
        this.cleanups.clear()
      }
    })
    this.controller.abort(new Error('Denar is shutting down.'))
    return this.pending
  }
}

const localAi = new OwnedLocalAiShutdown()
export const localAiShutdownSignal = localAi.signal
export const registerLocalAiCleanup = (cleanup: () => Promise<void>) => localAi.register(cleanup)
export const trackLocalAiOperation = () => localAi.track()
export const shutdownOwnedLocalAi = () => localAi.shutdown()
