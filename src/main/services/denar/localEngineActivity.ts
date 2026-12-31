import { application } from '@application'
import { localAiShutdownSignal } from '@main/core/application/ownedLocalAiShutdown'
import type { LocalEngine } from '@shared/ai/denarLocalSetup'

import { windowsGpuBusy } from './localGpuPressure'

export const IDLE_CHOICES = [0, 2, 5, 10, 30, -1] as const

type Policy = { idleMinutes: number; gamingProtection: boolean }
type Owned = { pid: number; stop: () => Promise<void>; idleSince: number }

function readPolicy(): Policy {
  try {
    const preferences = application.get('PreferenceService')
    const minutes = preferences.get('chat.local_ai.idle_minutes')
    return {
      idleMinutes: IDLE_CHOICES.some((value) => value === minutes) ? minutes : 5,
      gamingProtection: preferences.get('chat.local_ai.gaming_protection') !== false
    }
  } catch {
    return { idleMinutes: 5, gamingProtection: true }
  }
}

/** Owns only processes Denar starts; all inference and setup hold a lease. */
export class LocalEngineActivity {
  private readonly count = { ollama: 0, strata: 0 }
  private readonly owned = new Map<LocalEngine, Owned>()
  private readonly timers = new Map<LocalEngine, ReturnType<typeof setTimeout>>()
  private readonly stopping = new Set<LocalEngine>()
  private readonly exclusive = new Set<LocalEngine>()
  private closed = false
  private probe: Promise<boolean> | undefined

  constructor(
    private readonly policy: () => Policy,
    private readonly gpuBusy: (roots: readonly number[]) => Promise<boolean>
  ) {}

  private clear(engine: LocalEngine) {
    clearTimeout(this.timers.get(engine))
    this.timers.delete(engine)
  }

  private schedule(engine: LocalEngine, delayFloor = 0) {
    this.clear(engine)
    const entry = this.owned.get(engine)
    if (this.closed || !entry || this.count[engine] || this.stopping.has(engine)) return
    const { idleMinutes } = this.policy()
    const remaining = idleMinutes < 0 ? 15000 : idleMinutes * 60000 - (Date.now() - entry.idleSince)
    const timer = setTimeout(() => void this.checkIdle(engine, entry), Math.max(delayFloor, Math.min(15000, remaining)))
    timer.unref()
    this.timers.set(engine, timer)
  }

  private busy(): Promise<boolean> {
    this.probe ??= this.gpuBusy([...this.owned.values()].map((entry) => entry.pid)).finally(() => {
      this.probe = undefined
    })
    return this.probe
  }

  private async checkIdle(engine: LocalEngine, entry: Owned) {
    if (this.closed || this.owned.get(engine) !== entry || this.count[engine] || this.stopping.has(engine)) return
    const policy = this.policy()
    const expired = policy.idleMinutes >= 0 && Date.now() - entry.idleSince >= policy.idleMinutes * 60000
    const busy = !expired && policy.gamingProtection && (await this.busy().catch(() => false))
    // A request may have acquired a lease while the GPU sample was running.
    if (this.closed || this.owned.get(engine) !== entry || this.count[engine] || this.stopping.has(engine)) return
    if (expired || busy) {
      this.stopping.add(engine)
      try {
        await entry.stop()
        if (this.owned.get(engine) === entry) this.owned.delete(engine)
      } catch {
        entry.idleSince = Date.now()
        this.stopping.delete(engine)
        this.schedule(engine, 15000)
        return
      } finally {
        this.stopping.delete(engine)
      }
    }
    this.schedule(engine)
  }

  register(engine: LocalEngine, pid: number, stop: () => Promise<void>): () => void {
    const entry = { pid, stop, idleSince: Date.now() }
    this.owned.set(engine, entry)
    this.schedule(engine)
    return () => {
      if (this.owned.get(engine) === entry) {
        this.owned.delete(engine)
        this.clear(engine)
      }
    }
  }

  close(): void {
    this.closed = true
    for (const engine of this.timers.keys()) this.clear(engine)
  }

  acquire(engine: LocalEngine, exclusive = false): () => void {
    if (this.closed) throw new Error('Denar is shutting down.')
    const other = engine === 'ollama' ? 'strata' : 'ollama'
    if (this.count[other] > 0)
      throw new Error('Another local AI engine is in use. Wait for its response before switching.')
    if (this.exclusive.has(engine) || (exclusive && this.count[engine]))
      throw new Error('The local engine is busy with setup or another request.')
    if (this.stopping.size) throw new Error('A local AI engine is releasing resources. Retry shortly.')
    if (exclusive) this.exclusive.add(engine)
    this.clear(engine)
    this.count[engine]++
    let released = false
    return () => {
      if (released) return
      released = true
      this.count[engine]--
      if (exclusive) this.exclusive.delete(engine)
      const entry = this.owned.get(engine)
      if (!this.count[engine] && entry) {
        entry.idleSince = Date.now()
        this.schedule(engine)
      }
    }
  }

  async assertGpuAvailable(): Promise<void> {
    if (this.policy().gamingProtection && (await this.busy().catch(() => false))) {
      throw new Error(
        'Gaming protection: the GPU is busy with another application. Retry after it finishes or disable gaming protection in Smart Intelligence.'
      )
    }
  }

  async acquireManaged(engine: LocalEngine): Promise<() => void> {
    const release = this.acquire(engine)
    try {
      await this.assertGpuAvailable()
      if (this.closed) throw new Error('Denar is shutting down.')
      return release
    } catch (error) {
      release()
      throw error
    }
  }
}

const activity = new LocalEngineActivity(readPolicy, windowsGpuBusy)
if (localAiShutdownSignal.aborted) activity.close()
else localAiShutdownSignal.addEventListener('abort', () => activity.close(), { once: true })
export const acquireLocalEngine = (engine: LocalEngine, exclusive = false) => activity.acquire(engine, exclusive)
export const assertManagedGpuAvailable = () => activity.assertGpuAvailable()
export const acquireManagedLocalEngine = (engine: LocalEngine) => activity.acquireManaged(engine)
export const registerOwnedLocalEngine = (engine: LocalEngine, pid: number, stop: () => Promise<void>) =>
  activity.register(engine, pid, stop)

export function trackLocalResponse(response: Response, release: () => void): Response {
  if (!response.body) {
    release()
    return response
  }
  const reader = response.body.getReader()
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const part = await reader.read()
        if (part.done) {
          controller.close()
          release()
        } else controller.enqueue(part.value)
      } catch (error) {
        controller.error(error)
        release()
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason)
      } finally {
        release()
      }
    }
  })
  return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
}
