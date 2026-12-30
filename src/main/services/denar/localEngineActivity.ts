import type { LocalEngine } from '@shared/ai/denarLocalSetup'

const count = { ollama: 0, strata: 0 }

export function acquireLocalEngine(engine: LocalEngine): () => void {
  const other = engine === 'ollama' ? 'strata' : 'ollama'
  if (count[other] > 0) throw new Error('Another local AI engine is in use. Wait for its response before switching.')
  count[engine]++
  let released = false
  return () => {
    if (!released) {
      released = true
      count[engine]--
    }
  }
}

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
