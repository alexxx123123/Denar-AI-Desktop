import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type * as Electron from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DENAR_LOCAL_EXTERNAL_ORIGIN } from '@shared/ai/denarLocalSetup'
import { MODEL_CAPABILITY } from '@shared/data/types/model'

const mocks = vi.hoisted(() => ({
  root: '',
  gpuInfo: vi.fn(async () => ({ gpuDevice: [{ vendorId: 0x1002, deviceString: 'AMD Radeon RX 9070 XT' }] })),
  responding: vi.fn(),
  executable: vi.fn(),
  start: vi.fn(async () => undefined),
  approve: vi.fn(async () => undefined)
}))

vi.mock('../localGpuPressure', () => ({ windowsGpuBusy: async () => false }))

vi.mock('electron', async (importOriginal) => {
  const original = await importOriginal<typeof Electron>()
  return { ...original, app: { ...original.app, getGPUInfo: mocks.gpuInfo } }
})

vi.mock('../localOllamaRuntime', () => ({
  OLLAMA_RELEASE: 'v0.40.14',
  OLLAMA_RUNTIME_FOLDER: 'ollama-0.40.14',
  localOllamaRoot: () => mocks.root,
  ollamaResponding: mocks.responding,
  existingOllamaExecutable: mocks.executable,
  ensureOllamaRunning: mocks.start,
  approveOllamaOrigin: mocks.approve
}))

vi.mock('../localEngineStorage', () => ({
  engineRoot: async () => mocks.root,
  resolveEngineFolder: async (_engine: string, root: string) => root,
  availableDiskGb: async () => 100,
  commitEngineRoot: vi.fn(async () => undefined)
}))

import { getLocalSetupProgress, inspectLocalSetup, setupLocalOllama } from '../localOllamaSetup'

const modelDetails = {
  model_info: { 'general.architecture': 'qwen', 'qwen.context_length': 262144 },
  capabilities: ['completion', 'tools', 'vision', 'thinking']
}

describe('Local AI setup workflow against an existing Ollama server', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  const architecture = Object.getOwnPropertyDescriptor(process, 'arch')!
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    Object.defineProperty(process, 'arch', { ...architecture, value: 'x64' })
    mocks.root = path.join(mkdtempSync(path.join(os.tmpdir(), 'denar-local-test-')), 'local')
    vi.clearAllMocks()
    mocks.responding.mockResolvedValue(true)
    mocks.executable.mockResolvedValue(undefined)
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform)
    Object.defineProperty(process, 'arch', architecture)
    rmSync(path.dirname(mocks.root), { recursive: true, force: true })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('inspects hardware without starting or downloading anything', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const info = await inspectLocalSetup()
    expect(info).toMatchObject({ supported: true, amd: true, availableRuntime: 'external', recommended: 'qwen3.5:9b' })
    expect(mocks.start).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })

  it('reuses an existing model, verifies actual text inference, and does not download a runtime or model', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/show')) return new Response(JSON.stringify(modelDetails))
      if (url.endsWith('/chat')) return new Response(JSON.stringify({ message: { content: 'OK' } }))
      throw new Error('Unexpected network call')
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await setupLocalOllama('qwen3.5:9b')
    expect(result).toMatchObject({
      origin: DENAR_LOCAL_EXTERNAL_ORIGIN,
      context: 16384,
      capabilities: [MODEL_CAPABILITY.FUNCTION_CALL, MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.REASONING],
      smokeTest: true
    })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:11434/api/show',
      'http://127.0.0.1:11434/api/chat'
    ])
    expect(mocks.approve).toHaveBeenCalledWith(DENAR_LOCAL_EXTERNAL_ORIGIN, mocks.root)
    expect(getLocalSetupProgress()).toEqual({ active: false, stage: 'ready' })
  })

  it('honors selected storage and uses a managed server instead of the existing external server', async () => {
    const folder = path.join(path.dirname(mocks.root), 'chosen')
    mocks.executable.mockResolvedValue('ollama.exe')
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(JSON.stringify(url.endsWith('/show') ? modelDetails : { message: { content: 'OK' } }))
      )
    )
    await setupLocalOllama({ model: 'qwen3.5:9b', folder })
    expect(mocks.start).toHaveBeenCalledWith('http://127.0.0.1:11435', true, folder)
    expect(mocks.approve).toHaveBeenCalledWith('http://127.0.0.1:11435', folder)
  })

  it('does not approve an external server model alias that points to the cloud', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ...modelDetails,
              remote_host: 'https://ollama.com',
              remote_model: 'cloud'
            })
          )
      )
    )
    await expect(setupLocalOllama('qwen3.5:9b')).rejects.toThrow('cloud model')
    expect(mocks.approve).not.toHaveBeenCalled()
    expect(getLocalSetupProgress().stage).toBe('error')
  })

  it('does not approve a model that fails its local smoke test', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(JSON.stringify(url.endsWith('/show') ? modelDetails : { message: { content: '' } }))
      )
    )
    await expect(setupLocalOllama('qwen3.5:9b')).rejects.toThrow('inference test failed')
    expect(mocks.approve).not.toHaveBeenCalled()
  })
})
