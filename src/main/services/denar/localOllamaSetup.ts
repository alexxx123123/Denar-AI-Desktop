import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'

import { app } from 'electron'

import { localAiShutdownSignal, trackLocalAiOperation } from '@main/core/application/ownedLocalAiShutdown'
import { extractSafeZip } from '@main/utils/zipSafety'
import {
  DENAR_LOCAL_EXTERNAL_ORIGIN,
  DENAR_LOCAL_MANAGED_ORIGIN,
  LOCAL_MODEL_CHOICES,
  type LocalModelChoice,
  type LocalOllamaSetupInput,
  type LocalSetupInspection,
  type LocalSetupProgress,
  type LocalSetupResult,
  localSetupRecommendation
} from '@shared/ai/denarLocalSetup'
import { MODEL_CAPABILITY } from '@shared/data/types/model'

import { acquireLocalEngine, assertManagedGpuAvailable } from './localEngineActivity'
import { availableDiskGb, commitEngineRoot, engineRoot, resolveEngineFolder } from './localEngineStorage'
import {
  approveOllamaOrigin,
  ensureOllamaRunning,
  existingOllamaExecutable,
  localOllamaRoot,
  OLLAMA_RELEASE,
  OLLAMA_RUNTIME_FOLDER,
  ollamaResponding
} from './localOllamaRuntime'

const GIB = 1024 ** 3
// Official release asset SHA-256 values, pinned rather than trusting mutable latest URLs.
const ASSETS = [
  { name: 'ollama-windows-amd64.zip', sha256: '65d68cade6cf6375f398b518224f8c8a15e062387f38cf477abfc848de7e7e29' },
  { name: 'ollama-windows-amd64-rocm.zip', sha256: '50d9e93f041dfa4958db0e9ac8e88c2f85a670902f12d7271c889c11a52b31a9' }
] as const

let progress: LocalSetupProgress = { active: false, stage: 'idle' }
let controller: AbortController | undefined

export function getLocalSetupProgress(): LocalSetupProgress {
  return progress
}
export function cancelLocalSetup(): void {
  controller?.abort()
}
function stage(value: LocalSetupProgress['stage'], bytes?: number, total?: number) {
  progress = {
    active: !['ready', 'cancelled', 'error', 'idle'].includes(value),
    stage: value,
    ...(bytes === undefined ? {} : { downloadedBytes: bytes }),
    ...(total && total > 0 ? { totalBytes: total } : {})
  }
}

export async function inspectLocalSetup(folder?: string): Promise<LocalSetupInspection> {
  const root = folder ? await resolveEngineFolder('ollama', folder) : await engineRoot('ollama')
  const custom = root !== localOllamaRoot()
  const supported = process.platform === 'win32' && process.arch === 'x64'
  const gpuInfo = supported ? await app.getGPUInfo('complete').catch(() => ({})) : {}
  const devices =
    gpuInfo && typeof gpuInfo === 'object' && 'gpuDevice' in gpuInfo && Array.isArray(gpuInfo.gpuDevice)
      ? gpuInfo.gpuDevice
      : []
  const gpu = devices
    .map((device) => String(device.deviceString || device.vendorString || ''))
    .filter(Boolean)
    .join(', ')
  const amd = devices.some((device) => device.vendorId === 0x1002) || /AMD|Radeon/i.test(gpu)
  const freeGb = await availableDiskGb(root)
  const external = supported && !custom && (await ollamaResponding(DENAR_LOCAL_EXTERNAL_ORIGIN))
  return {
    supported,
    root,
    gpu: gpu || 'Unknown graphics adapter',
    amd,
    ramGb: Math.round(os.totalmem() / GIB),
    freeGb,
    availableRuntime: external ? 'external' : (await existingOllamaExecutable(root, custom)) ? 'installed' : 'download',
    recommended: localSetupRecommendation(gpu)
  }
}

async function installRuntime(amd: boolean, signal: AbortSignal, root: string): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  const staging = await fs.mkdtemp(path.join(root, '.install-'))
  const content = path.join(staging, 'runtime')
  try {
    for (const asset of amd ? ASSETS : [ASSETS[0]]) {
      signal.throwIfAborted()
      stage('download', 0)
      const response = await fetch(
        `https://github.com/ollama/ollama/releases/download/${OLLAMA_RELEASE}/${asset.name}`,
        { signal }
      )
      if (!response.ok || !response.body) throw new Error('Ollama runtime download failed.')
      const target = path.join(staging, asset.name)
      const hash = createHash('sha256')
      let bytes = 0
      const size = Number(response.headers.get('content-length'))
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length
          if (bytes > 2 * GIB) return callback(new Error('Ollama archive exceeds the download limit.'))
          hash.update(chunk)
          stage('download', bytes, Number.isFinite(size) ? size : undefined)
          callback(null, chunk)
        }
      })
      await pipeline(
        Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
        meter,
        createWriteStream(target, { flags: 'wx' }),
        { signal }
      )
      if (hash.digest('hex') !== asset.sha256) throw new Error('Ollama archive checksum mismatch; setup stopped.')
      stage('extract')
      await extractSafeZip(target, content, { maxArchiveBytes: 6 * GIB, maxEntries: 10000, subject: 'Ollama' })
      signal.throwIfAborted()
      await fs.rm(target)
    }
    if (!(await fs.stat(path.join(content, 'ollama.exe'))).isFile())
      throw new Error('Ollama executable missing from archive.')
    await fs.rename(content, path.join(root, OLLAMA_RUNTIME_FOLDER))
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}

async function localPost(
  origin: string,
  endpoint: 'show' | 'pull' | 'chat',
  body: object,
  signal: AbortSignal
): Promise<Response> {
  const response = await fetch(`${origin}/api/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
    redirect: 'error'
  })
  return response
}

type ShowDetails = {
  capabilities?: string[]
  model_info?: Record<string, unknown>
  remote_model?: string
  remote_host?: string
}
async function showModel(
  origin: string,
  model: LocalModelChoice,
  signal: AbortSignal
): Promise<ShowDetails | undefined> {
  const response = await localPost(origin, 'show', { model }, signal)
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error('Ollama could not inspect the selected model.')
  const value = (await response.json()) as ShowDetails
  if (value.remote_model || value.remote_host || !value.model_info)
    throw new Error('The selected model resolves to a cloud model. Setup stopped.')
  return value
}

export async function readPullProgress(
  response: Response,
  signal: AbortSignal,
  update: (bytes?: number, total?: number) => void
): Promise<void> {
  if (!response.ok || !response.body) throw new Error('Ollama model download could not start.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let success = false
  const consume = (line: string) => {
    if (!line.trim()) return
    const item = JSON.parse(line) as { status?: string; error?: string; completed?: number; total?: number }
    if (item.error) throw new Error('Ollama model download failed.')
    if (item.status === 'success') success = true
    if (typeof item.completed === 'number' && typeof item.total === 'number' && item.completed >= 0 && item.total > 0)
      update(item.completed, item.total)
  }
  try {
    while (true) {
      signal.throwIfAborted()
      const result = await reader.read()
      if (result.done) break
      buffer += decoder.decode(result.value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) consume(line)
      if (buffer.length > 65536) throw new Error('Invalid Ollama download progress.')
    }
    consume(buffer + decoder.decode())
    signal.throwIfAborted()
    if (!success) throw new Error('Ollama model download ended before completion.')
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export async function setupLocalOllama(input: LocalOllamaSetupInput): Promise<LocalSetupResult> {
  const model = typeof input === 'string' ? input : input.model
  const folder = typeof input === 'string' ? undefined : input.folder
  if (controller) throw new Error('Local AI setup is already running.')
  const selected = LOCAL_MODEL_CHOICES.find((choice) => choice.id === model)
  if (!selected) throw new Error('Unsupported local model.')
  const release = acquireLocalEngine('ollama', true)
  const finish = trackLocalAiOperation()
  controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, localAiShutdownSignal])
  let result: LocalSetupResult
  try {
    stage('checking')
    const { stopIdleStrata } = await import('./localStrataRuntime')
    await stopIdleStrata()
    const info = await inspectLocalSetup(folder)
    const root = info.root ?? localOllamaRoot()
    if (!info.supported) throw new Error('Automatic local AI setup currently supports Windows x64.')
    signal.throwIfAborted()
    const origin = info.availableRuntime === 'external' ? DENAR_LOCAL_EXTERNAL_ORIGIN : DENAR_LOCAL_MANAGED_ORIGIN
    if (origin === DENAR_LOCAL_MANAGED_ORIGIN) await assertManagedGpuAvailable()
    signal.throwIfAborted()
    if (info.availableRuntime === 'download') {
      if (info.freeGb < selected.minimumFreeGb)
        throw new Error('Not enough free space for the runtime and selected model.')
      await installRuntime(info.amd || info.gpu === 'Unknown graphics adapter', signal, root)
    }
    stage('start')
    await ensureOllamaRunning(origin, true, root)
    signal.throwIfAborted()
    let details = await showModel(origin, model, signal)
    if (!details) {
      if (info.freeGb < Math.ceil(selected.downloadGb) + 2)
        throw new Error('Not enough free disk space for the selected model.')
      stage('model')
      const response = await localPost(origin, 'pull', { model, stream: true }, signal)
      await readPullProgress(response, signal, (bytes, total) => stage('model', bytes, total))
      details = await showModel(origin, model, signal)
    }
    if (!details) throw new Error('The local model is not available after download.')
    stage('verify')
    const capabilities: LocalSetupResult['capabilities'] = []
    if (details.capabilities?.includes('tools')) capabilities.push(MODEL_CAPABILITY.FUNCTION_CALL)
    if (details.capabilities?.includes('vision')) capabilities.push(MODEL_CAPABILITY.IMAGE_RECOGNITION)
    if (details.capabilities?.includes('thinking')) capabilities.push(MODEL_CAPABILITY.REASONING)
    const architecture = details.model_info?.['general.architecture']
    const trained =
      typeof architecture === 'string' ? details.model_info?.[`${architecture}.context_length`] : undefined
    const context = typeof trained === 'number' && trained > 0 ? Math.min(selected.context, trained) : selected.context
    const smoke = await localPost(
      origin,
      'chat',
      {
        model,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        stream: false,
        think: false,
        keep_alive: 0,
        options: { num_ctx: Math.min(context, 8192), num_predict: 24 }
      },
      AbortSignal.any([signal, AbortSignal.timeout(180000)])
    )
    const response = smoke.ok ? ((await smoke.json()) as { message?: { content?: string } }) : undefined
    if (!response?.message?.content?.trim())
      throw new Error('Local inference test failed. Check the GPU driver or try the smaller model.')
    signal.throwIfAborted()
    if (folder) {
      await approveOllamaOrigin(origin, root)
      await commitEngineRoot('ollama', root)
    } else {
      await approveOllamaOrigin(origin, root)
    }
    result = { origin, model, context, capabilities, smokeTest: true }
    stage('ready')
  } catch (error) {
    stage(signal.aborted ? 'cancelled' : 'error')
    throw error
  } finally {
    controller = undefined
    release()
    finish()
  }
  return result
}
