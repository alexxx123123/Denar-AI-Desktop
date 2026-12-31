import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DENAR_LOCAL_EXTERNAL_ORIGIN,
  DENAR_LOCAL_MANAGED_ORIGIN,
  isDenarLocalOrigin,
  localSetupRecommendation
} from '@shared/ai/denarLocalSetup'

import { ollamaEnvironment, validateDenarLocalModel } from '../localOllamaRuntime'
import { getLocalSetupProgress, readPullProgress } from '../localOllamaSetup'

describe('Denar on-demand local AI', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('has no active setup upon importing the service', () => {
    expect(getLocalSetupProgress()).toEqual({ active: false, stage: 'idle' })
  })

  it('recommends a compact model for unknown adapters and the 9B for RX 9070 XT', () => {
    expect(localSetupRecommendation('AMD Radeon RX 9070 XT')).toBe('qwen3.5:9b')
    expect(localSetupRecommendation('Unknown graphics adapter')).toBe('qwen3.5:4b')
  })

  it('pins managed runtime to localhost, disables cloud, and delegates idle release to Denar', () => {
    expect(
      ollamaEnvironment(DENAR_LOCAL_MANAGED_ORIGIN, {
        OLLAMA_HOST: '0.0.0.0:11434',
        OLLAMA_NO_CLOUD: '0',
        OLLAMA_KEEP_ALIVE: '-1'
      })
    ).toMatchObject({
      OLLAMA_HOST: '127.0.0.1:11435',
      OLLAMA_NO_CLOUD: '1',
      OLLAMA_KEEP_ALIVE: '-1',
      OLLAMA_NUM_PARALLEL: '1'
    })
  })

  it.each([
    'https://ollama.com',
    'http://127.0.0.1.evil.test:11435',
    'http://192.168.1.4:11435',
    'http://127.0.0.1:9000'
  ])('rejects an unapproved origin %s', (origin) => expect(isDenarLocalOrigin(origin)).toBe(false))

  it('validates a local model without sending any chat history', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ model_info: { 'general.architecture': 'qwen' } }))
    )
    vi.stubGlobal('fetch', fetchMock)
    await validateDenarLocalModel(DENAR_LOCAL_EXTERNAL_ORIGIN, 'qwen3.5:9b')
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:11434/api/show',
      expect.objectContaining({ body: '{"model":"qwen3.5:9b"}', redirect: 'error' })
    )
  })

  it('rejects remote aliases on a local server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              model_info: {},
              remote_model: 'cloud-model',
              remote_host: 'https://ollama.com'
            })
          )
      )
    )
    await expect(validateDenarLocalModel(DENAR_LOCAL_EXTERNAL_ORIGIN, 'qwen3.5:9b')).rejects.toThrow(
      'remote or unverified'
    )
  })

  it('does not contact a server for an unsupported model name', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(validateDenarLocalModel(DENAR_LOCAL_EXTERNAL_ORIGIN, 'gpt-oss:cloud')).rejects.toThrow('approved')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads split NDJSON chunks and requires an explicit completed download', async () => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('{"status":"pulling","comple'))
        controller.enqueue(encoder.encode('ted":10,"total":20}\n{"status":"success"}\n'))
        controller.close()
      }
    })
    const update = vi.fn()
    await readPullProgress(new Response(stream), new AbortController().signal, update)
    expect(update).toHaveBeenCalledWith(10, 20)
  })

  it('rejects an interrupted pull even when progress previously reached 100%', async () => {
    const response = new Response('{"status":"pulling","completed":20,"total":20}\n')
    await expect(readPullProgress(response, new AbortController().signal, vi.fn())).rejects.toThrow('before completion')
  })

  it('rejects server errors and cancelled downloads', async () => {
    await expect(
      readPullProgress(new Response('{"error":"network failure"}\n'), new AbortController().signal, vi.fn())
    ).rejects.toThrow('download failed')
    const controller = new AbortController()
    controller.abort()
    await expect(readPullProgress(new Response('{"status":"success"}'), controller.signal, vi.fn())).rejects.toThrow()
  })
})
