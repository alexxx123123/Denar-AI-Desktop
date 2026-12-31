import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { application } from '@application'
import { localAiShutdownSignal } from '@main/core/application/ownedLocalAiShutdown'
import {
  DENAR_LOCAL_EXTERNAL_ORIGIN,
  DENAR_LOCAL_MANAGED_ORIGIN,
  localModelChoiceSchema
} from '@shared/ai/denarLocalSetup'

import { registerOwnedLocalEngine } from './localEngineActivity'
import { defaultEngineRoot, engineRoot } from './localEngineStorage'
import { registerOwnedLocalChild, stopOwnedLocalChild } from './localOwnedProcess'

const VERSION = '0.40.14'
export const OLLAMA_RELEASE = `v${VERSION}`
export const OLLAMA_RUNTIME_FOLDER = `ollama-${VERSION}`

export function localOllamaRoot(): string {
  return application.getPath('app.userdata', 'denar-local-ai')
}

export async function existingOllamaExecutable(
  root = localOllamaRoot(),
  managedOnly = false
): Promise<string | undefined> {
  const candidates = [
    path.join(root, OLLAMA_RUNTIME_FOLDER, 'ollama.exe'),
    ...(!managedOnly && process.env.LOCALAPPDATA
      ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe')]
      : [])
  ]
  for (const candidate of candidates) {
    try {
      if ((await fs.stat(candidate)).isFile()) return candidate
    } catch {
      // An uninstalled candidate is normal.
    }
  }
  return undefined
}

export async function ollamaResponding(origin: string, signal?: AbortSignal): Promise<boolean> {
  if (origin !== DENAR_LOCAL_EXTERNAL_ORIGIN && origin !== DENAR_LOCAL_MANAGED_ORIGIN) return false
  try {
    const timeout = AbortSignal.timeout(1500)
    const response = await fetch(`${origin}/api/version`, {
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (!response.ok) return false
    const body: unknown = await response.json()
    return !!body && typeof body === 'object' && 'version' in body && typeof body.version === 'string'
  } catch {
    return false
  }
}

function approvalPath(origin: string, root = localOllamaRoot()): string {
  if (origin !== DENAR_LOCAL_MANAGED_ORIGIN && origin !== DENAR_LOCAL_EXTERNAL_ORIGIN)
    throw new Error('Invalid Denar local endpoint.')
  return path.join(root, `approved-${new URL(origin).port}`)
}

export async function approveOllamaOrigin(origin: string, root = localOllamaRoot()): Promise<void> {
  const file = approvalPath(origin, root)
  await fs.mkdir(root, { recursive: true })
  await fs.writeFile(file, origin)
}

/** Inspect downloaded model metadata before dispatch; reject remote aliases even on localhost. */
export async function validateDenarLocalModel(origin: string, model: string, signal?: AbortSignal): Promise<void> {
  if (origin !== DENAR_LOCAL_MANAGED_ORIGIN && origin !== DENAR_LOCAL_EXTERNAL_ORIGIN)
    throw new Error('Invalid Denar local endpoint.')
  if (!localModelChoiceSchema.safeParse(model).success) throw new Error('Select a model approved by Local AI setup.')
  const timeout = AbortSignal.timeout(5000)
  const response = await fetch(`${origin}/api/show`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model }),
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  })
  if (!response.ok) throw new Error('The local model is unavailable. Run Local AI setup to repair it.')
  const result = (await response.json()) as {
    remote_model?: string
    remote_host?: string
    model_info?: Record<string, unknown>
  }
  if (!result.model_info || result.remote_host || result.remote_model)
    throw new Error('Denar Local AI blocked a remote or unverified model.')
}

export function ollamaEnvironment(origin: string, inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...inherited,
    OLLAMA_HOST: new URL(origin).host,
    OLLAMA_NO_CLOUD: '1',
    // Denar's shared idle lease owns model lifetime; do not unload between active steps.
    OLLAMA_KEEP_ALIVE: '-1',
    OLLAMA_NUM_PARALLEL: '1',
    OLLAMA_CONTEXT_LENGTH: '8192',
    OLLAMA_MAX_LOADED_MODELS: '1'
  }
}

let owned: ChildProcess | undefined
let ownedOrigin: string | undefined
let ownedRoot: string | undefined
let starting: Promise<void> | undefined
let startingOrigin: string | undefined

/** Only called after explicit setup or a request to the configured Denar local provider. */
export async function ensureOllamaRunning(origin: string, setup = false, requestedRoot?: string): Promise<void> {
  localAiShutdownSignal.throwIfAborted()
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('Automatic Ollama setup requires Windows x64.')
  if (origin !== DENAR_LOCAL_MANAGED_ORIGIN && origin !== DENAR_LOCAL_EXTERNAL_ORIGIN)
    throw new Error('Invalid Denar local endpoint.')
  const root = requestedRoot ?? (await engineRoot('ollama'))
  if (owned && ownedRoot !== root)
    throw new Error('Close Denar to stop the previous managed Ollama server before changing folders.')
  if (!setup) {
    const approved = await fs.readFile(approvalPath(origin, root), 'utf8').catch(() => '')
    if (approved !== origin) throw new Error('Open Smart Intelligence and complete Local AI setup first.')
  }
  if (starting) {
    if (startingOrigin !== origin) throw new Error('Another local runtime is starting.')
    return starting
  }
  startingOrigin = origin
  starting = start(origin, root)
  try {
    await starting
  } finally {
    starting = undefined
    startingOrigin = undefined
  }
}

async function start(origin: string, root: string): Promise<void> {
  if (await ollamaResponding(origin, localAiShutdownSignal)) {
    if (origin === DENAR_LOCAL_MANAGED_ORIGIN && (!owned || ownedOrigin !== origin))
      throw new Error(
        'Denar local port 11435 is already in use. Stop the other service or use the existing Ollama instance.'
      )
    return
  }
  if (owned && ownedOrigin !== origin) throw new Error('Another Denar local server is active.')
  if (owned && ownedOrigin === origin) throw new Error('The Denar local server is busy or unresponsive. Retry shortly.')
  const customRoot = root !== defaultEngineRoot('ollama')
  const executable = await existingOllamaExecutable(root, customRoot)
  if (!executable) throw new Error('Ollama is not installed. Open Smart Intelligence and run Local AI setup.')
  localAiShutdownSignal.throwIfAborted()
  const child = spawn(executable, ['serve'], {
    env: {
      ...ollamaEnvironment(origin, process.env),
      ...(customRoot ? { OLLAMA_MODELS: path.join(root, 'models') } : {})
    },
    windowsHide: true,
    stdio: 'ignore',
    shell: false
  })
  owned = child
  ownedOrigin = origin
  ownedRoot = root
  const unregisterQuit = registerOwnedLocalChild(child, 'Denar Ollama')
  const unregister = registerOwnedLocalEngine('ollama', child.pid ?? 0, stopManagedOllama)
  let failure: Error | undefined
  const release = () => {
    unregister()
    unregisterQuit()
    if (owned === child) {
      owned = undefined
      ownedOrigin = undefined
      ownedRoot = undefined
    }
  }
  child.once('error', (error) => {
    failure = error
    release()
  })
  child.once('exit', release)
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      localAiShutdownSignal.throwIfAborted()
      if (failure) throw failure
      if (child.exitCode !== null || owned !== child) throw new Error('Ollama exited before becoming ready.')
      if (await ollamaResponding(origin, localAiShutdownSignal)) {
        if (owned !== child || child.exitCode !== null) throw new Error('Ollama failed to bind its port.')
        return
      }
      await delay(500, undefined, { signal: localAiShutdownSignal })
    }
    throw new Error('Ollama did not become ready. Check the GPU driver and available memory.')
  } catch (error) {
    await stopOwnedLocalChild(child, 'Denar Ollama').catch(() => undefined)
    throw error
  }
}

/** Only stop a Denar-owned server, after the shared activity lease excludes concurrent work. */
export async function stopManagedOllama(): Promise<void> {
  if (starting) throw new Error('Ollama is starting. Wait for it before switching engines.')
  const child = owned
  if (!child || child.exitCode !== null) return
  await stopOwnedLocalChild(child, 'Denar Ollama')
}
