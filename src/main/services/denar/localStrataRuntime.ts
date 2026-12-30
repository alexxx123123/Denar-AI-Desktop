import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { app } from 'electron'
import * as z from 'zod'

import { application } from '@application'
import { killProcessTree } from '@main/utils/processRunner'
import { extractSafeZip } from '@main/utils/zipSafety'
import {
  DENAR_STRATA_ORIGIN,
  isStrataModel,
  type LocalStrataInspection,
  type LocalStrataResult
} from '@shared/ai/denarLocalSetup'
import { MODEL_CAPABILITY } from '@shared/data/types/model'

import { acquireLocalEngine } from './localEngineActivity'
import { availableDiskGb, commitEngineRoot, engineRoot, resolveEngineFolder } from './localEngineStorage'
import { stopManagedOllama } from './localOllamaRuntime'

const RELEASE = 'v0.2.47'
const ASSET = 'strata-control-0.1.99-windows-x86_64.zip'
const ASSET_BYTES = 64452145
// GitHub release asset digest, pinned to v0.2.47; upstream verifies signed engine/model components.
const ASSET_SHA256 = '0be0d8b392bb18b8820d10653b5b49cdcf0bc151e351bbe18a0c18911bb6f79d'
const PROFILE = 'launch-denar-qwen4'
const CONTEXT = 8192
const PORT = '11436'
const GIB = 1024 ** 3
const terminal = (root: string) => path.join(root, 'control-0.1.99')
const approvalFile = () => application.getPath('app.userdata', 'denar-strata-approved.json')
const approvalSchema = z.object({
  root: z.string(),
  key: z.string().regex(/^[a-f0-9]{64}$/),
  model: z.string().refine(isStrataModel),
  result: z.object({ textMs: z.number(), toolsPassed: z.number(), visionPassed: z.boolean() })
})
type Approval = z.infer<typeof approvalSchema>
let setupController: AbortController | undefined
let owned: ChildProcess | undefined
let startPromise: Promise<Approval> | undefined
let active = 0
let idle: ReturnType<typeof setTimeout> | undefined

function requireWindows() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Strata setup requires Windows x64.')
}

export function strataEnvironment(root: string, key: string, inherited = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  // Only operating-system essentials, never provider credentials or overridden Strata feeds.
  for (const [name, value] of Object.entries(inherited)) {
    if (
      /^(systemroot|windir|systemdrive|path|pathext|comspec|temp|tmp|userprofile|homedrive|homepath|programfiles(?:\(x86\))?|programdata|commonprogramfiles|processor_architecture|number_of_processors)$/i.test(
        name
      )
    )
      env[name] = value
  }
  return {
    ...env,
    LOCALAPPDATA: path.join(root, 'state'),
    STRATA_DATA_DIR: path.join(root, 'data'),
    STRATA_INSTALL_DIR: terminal(root),
    STRATA_PROFILE_DIR: path.join(root, 'profiles'),
    STRATA_API_KEY: key,
    PYTHONUTF8: '1',
    PYTHONNOUSERSITE: '1',
    PYTHONHOME: '',
    PYTHONPATH: ''
  }
}

export function strataSetupArgs(root: string): string[] {
  return [
    'launch',
    '--family',
    'qwen4-35b-a3b',
    '--model',
    'Compact',
    '--data-dir',
    path.join(root, 'data'),
    '--context',
    String(CONTEXT),
    '--kv',
    'int8',
    '--parallel',
    '1',
    '--vision',
    'cpu',
    '--vram-reserve-mib',
    '2048',
    '--tune',
    'skip',
    '--drafting',
    'off',
    '--access',
    'local',
    '--port',
    PORT,
    '--api-key-env',
    'STRATA_API_KEY',
    '--save-preset',
    'denar-qwen4',
    '--yes',
    '--no-tui',
    '--output',
    'json'
  ]
}

export function strataServeArgs(): string[] {
  return [
    'serve',
    '--profile',
    PROFILE,
    '--host',
    '127.0.0.1',
    '--port',
    PORT,
    '--parallel',
    '1',
    '--offline',
    '--output',
    'jsonl'
  ]
}

async function readApproval(): Promise<Approval | undefined> {
  try {
    return approvalSchema.parse(JSON.parse(await fs.readFile(approvalFile(), 'utf8')))
  } catch {
    return undefined
  }
}

async function installed(root: string): Promise<boolean> {
  return (
    (await fs.readFile(path.join(terminal(root), 'verified-archive'), 'utf8').catch(() => '')) === ASSET_SHA256 &&
    (await fs.stat(path.join(terminal(root), 'python', 'python.exe')).catch(() => undefined))?.isFile() === true
  )
}

export async function inspectStrata(folder?: string): Promise<LocalStrataInspection> {
  const root = await resolveEngineFolder('strata', folder)
  const supported = process.platform === 'win32' && process.arch === 'x64'
  const gpuInfo = supported ? await app.getGPUInfo('complete').catch(() => ({})) : {}
  const devices =
    gpuInfo && typeof gpuInfo === 'object' && 'gpuDevice' in gpuInfo && Array.isArray(gpuInfo.gpuDevice)
      ? gpuInfo.gpuDevice
      : []
  const gpu = devices
    .map((d) => String(d.deviceString || d.vendorString || ''))
    .filter(Boolean)
    .join(', ')
  const receipt = await readApproval()
  const isInstalled = await installed(root)
  const ready = isInstalled && receipt?.root === root
  return {
    supported,
    root,
    freeGb: await availableDiskGb(root),
    ramGb: Math.round(os.totalmem() / GIB),
    freeRamGb: Math.floor(os.freemem() / GIB),
    gpu: gpu || 'Unknown graphics adapter',
    installed: isInstalled,
    ready,
    report: ready ? receipt?.result : undefined
  }
}

async function install(root: string, signal: AbortSignal): Promise<void> {
  if (await installed(root)) return
  await fs.mkdir(root, { recursive: true })
  const staging = await fs.mkdtemp(path.join(root, '.strata-install-'))
  try {
    const response = await fetch(`https://github.com/Niko1221/Strata/releases/download/${RELEASE}/${ASSET}`, { signal })
    if (!response.ok || !response.body) throw new Error('Strata Terminal download failed.')
    const archive = path.join(staging, ASSET)
    const fd = await fs.open(archive, 'wx')
    const hash = createHash('sha256')
    let bytes = 0
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        signal.throwIfAborted()
        bytes += chunk.byteLength
        if (bytes > ASSET_BYTES) throw new Error('Strata archive exceeds the pinned size.')
        hash.update(chunk)
        await fd.writeFile(chunk)
      }
    } finally {
      await fd.close()
    }
    if (bytes !== ASSET_BYTES || hash.digest('hex') !== ASSET_SHA256)
      throw new Error('Strata archive checksum mismatch.')
    const unpacked = path.join(staging, 'unpacked')
    await extractSafeZip(archive, unpacked, {
      maxArchiveBytes: 1024 ** 3,
      maxEntries: 30000,
      subject: 'Strata Terminal'
    })
    const subdirs = await fs.readdir(unpacked, { withFileTypes: true })
    const candidates = [
      unpacked,
      ...subdirs.filter((entry) => entry.isDirectory()).map((entry) => path.join(unpacked, entry.name))
    ]
    let content: string | undefined
    for (const candidate of candidates) {
      if (
        (await fs.stat(path.join(candidate, 'python', 'python.exe')).catch(() => undefined))?.isFile() &&
        (await fs.stat(path.join(candidate, 'strata.py')).catch(() => undefined))?.isFile()
      ) {
        content = candidate
        break
      }
    }
    if (!content) throw new Error('Verified Strata archive has an unexpected layout.')
    signal.throwIfAborted()
    await fs.writeFile(path.join(content, 'verified-archive'), ASSET_SHA256)
    await fs.rename(content, terminal(root))
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}

function spawnStrata(root: string, key: string, args: string[], stdio: 'pipe' | 'ignore'): ChildProcess {
  const dir = terminal(root)
  return spawn(path.join(dir, 'python', 'python.exe'), [path.join(dir, 'strata.py'), ...args], {
    cwd: dir,
    env: strataEnvironment(root, key),
    shell: false,
    windowsHide: true,
    stdio
  })
}

async function command(root: string, key: string, args: string[], signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawnStrata(root, key, args, 'pipe')
    let stdout = ''
    let settled = false
    child.stdin?.end()
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString()).slice(-1024 * 1024)
    })
    child.stderr?.resume()
    const done = (error?: Error, value?: unknown) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(value)
    }
    const abort = () => {
      killProcessTree(child)
      done(new Error('Strata setup cancelled or timed out.'))
    }
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', () => done(new Error('Could not start the verified Strata Terminal.')))
    child.once('close', (code) => {
      if (code !== 0) {
        done(new Error('Strata command failed. Check the GPU driver, memory and installation folder.'))
        return
      }
      try {
        done(undefined, JSON.parse(stdout.trim()))
      } catch {
        try {
          done(undefined, JSON.parse(stdout.trim().split('\n').at(-1) ?? ''))
        } catch {
          done(new Error('Strata returned an invalid setup receipt.'))
        }
      }
    })
  })
}

async function modelList(key: string): Promise<string[]> {
  const r = await fetch(`${DENAR_STRATA_ORIGIN}/v1/models`, {
    headers: { authorization: `Bearer ${key}` },
    redirect: 'error',
    signal: AbortSignal.timeout(2500)
  })
  if (!r.ok) throw new Error('Strata model inventory is unavailable.')
  const value = z.object({ data: z.array(z.object({ id: z.string() })) }).parse(await r.json())
  return value.data.map((entry) => entry.id)
}

async function portOccupied(): Promise<boolean> {
  // A non-HTTP listener is also a conflict; never adopt it just because the model name matches.
  const { createServer } = await import('node:net')
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(true))
    server.listen(Number(PORT), '127.0.0.1', () => server.close(() => resolve(false)))
  })
}

async function probe(key: string, model: string, body: object, signal: AbortSignal) {
  const response = await fetch(`${DENAR_STRATA_ORIGIN}/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, stream: false, max_tokens: 96, temperature: 0, ...body }),
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(180000)])
  })
  if (!response.ok) throw new Error('Strata local inference probe failed.')
  const json = (await response.json()) as {
    choices?: Array<{
      message?: { content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> }
    }>
  }
  return json.choices?.[0]?.message
}

export function isValidProbeToolCall(value: unknown): boolean {
  const call = z
    .object({ function: z.object({ name: z.literal('denar_probe'), arguments: z.string() }) })
    .safeParse(value)
  if (!call.success) return false
  try {
    return z
      .object({ value: z.literal('DENAR_OK') })
      .strict()
      .safeParse(JSON.parse(call.data.function.arguments)).success
  } catch {
    return false
  }
}

export function cancelStrataSetup() {
  setupController?.abort()
}

export async function setupStrata(folder?: string): Promise<LocalStrataResult> {
  requireWindows()
  if (setupController || owned || active)
    throw new Error('Strata is busy. Wait for the current operation or restart Denar.')
  const release = acquireLocalEngine('strata')
  const controller = new AbortController()
  setupController = controller
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(6 * 60 * 60 * 1000)])
  let root: string | undefined
  let key = ''
  let launched = false
  try {
    await stopManagedOllama()
    const info = await inspectStrata(folder)
    root = info.root
    if (info.ramGb < 15 || info.freeRamGb < 4)
      throw new Error('Not enough available system memory. Close other applications and retry.')
    if (!info.ready && info.freeGb < 70)
      throw new Error('Choose a disk with at least 70 GB free for the Strata model and preparation files.')
    if (await portOccupied()) throw new Error('Denar Strata port 11436 is in use; close the other server first.')
    await install(root, signal)
    key = randomBytes(32).toString('hex')
    const plan = await command(root, key, [...strataSetupArgs(root), '--plan'], signal)
    if (!z.object({ ok: z.literal(true), plan: z.object({}).passthrough() }).safeParse(plan).success)
      throw new Error('The upstream hardware setup plan did not pass.')
    await command(root, key, ['update', '--check', '--output', 'json'], signal)
    launched = true
    const result = z
      .object({
        ok: z.literal(true),
        profile: z.literal(PROFILE),
        urls: z.array(z.string()).refine((urls) => urls.includes(DENAR_STRATA_ORIGIN)),
        api_key: z.literal('set')
      })
      .parse(await command(root, key, strataSetupArgs(root), signal))
    if (result.profile !== PROFILE) throw new Error('Unexpected Strata profile.')
    const models = (await modelList(key)).filter(isStrataModel)
    if (models.length !== 1) throw new Error('Strata did not serve exactly one approved Qwen4 model.')
    const model = models[0]
    const start = performance.now()
    const answer = await probe(
      key,
      model,
      {
        messages: [{ role: 'user', content: 'Reply with exactly DENAR_OK and nothing else.' }],
        reasoning_effort: 'off'
      },
      signal
    )
    if (answer?.content?.trim() !== 'DENAR_OK') throw new Error('Strata failed the text inference test.')
    const textMs = Math.round(performance.now() - start)
    let toolsPassed = 0
    for (let i = 0; i < 3; i++) {
      try {
        const response = await probe(
          key,
          model,
          {
            messages: [{ role: 'user', content: 'Call denar_probe with value DENAR_OK.' }],
            reasoning_effort: 'off',
            tools: [
              {
                type: 'function',
                function: {
                  name: 'denar_probe',
                  description: 'Synthetic test; no side effects',
                  parameters: {
                    type: 'object',
                    properties: { value: { type: 'string' } },
                    required: ['value'],
                    additionalProperties: false
                  }
                }
              }
            ],
            tool_choice: { type: 'function', function: { name: 'denar_probe' } }
          },
          signal
        )
        if (response?.tool_calls?.length === 1 && isValidProbeToolCall(response.tool_calls[0])) toolsPassed++
      } catch {
        signal.throwIfAborted()
      }
    }
    let visionPassed = false
    try {
      const answer = await probe(
        key,
        model,
        {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'What single color fills this image? Reply RED, GREEN, or BLUE.' },
                {
                  type: 'image_url',
                  image_url: {
                    url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC'
                  }
                }
              ]
            }
          ],
          reasoning_effort: 'off'
        },
        signal
      )
      visionPassed = answer?.content?.trim().replace(/[.!]$/, '').toUpperCase() === 'RED'
    } catch {
      signal.throwIfAborted()
    }
    const capabilities: LocalStrataResult['capabilities'] = []
    if (toolsPassed === 3) capabilities.push(MODEL_CAPABILITY.FUNCTION_CALL)
    if (visionPassed) capabilities.push(MODEL_CAPABILITY.IMAGE_RECOGNITION)
    signal.throwIfAborted()
    await command(root, key, ['runtime', 'stop', '--profile', PROFILE, '--output', 'json'], AbortSignal.timeout(60000))
    launched = false
    const receipt: Approval = { root, key, model, result: { textMs, toolsPassed, visionPassed } }
    await fs.writeFile(`${approvalFile()}.tmp`, JSON.stringify(receipt), { mode: 0o600 })
    await fs.rename(`${approvalFile()}.tmp`, approvalFile())
    await commitEngineRoot('strata', root)
    return { model, context: CONTEXT, capabilities, textMs, toolsPassed, visionPassed }
  } finally {
    if (launched && root)
      await command(
        root,
        key,
        ['runtime', 'stop', '--profile', PROFILE, '--output', 'json'],
        AbortSignal.timeout(60000)
      ).catch(() => undefined)
    setupController = undefined
    release()
  }
}

function stopOwned() {
  clearTimeout(idle)
  if (owned && owned.exitCode === null) killProcessTree(owned)
}

export async function stopIdleStrata(): Promise<void> {
  if (active || startPromise || setupController)
    throw new Error('Strata is processing a request. Wait before switching engines.')
  const child = owned
  stopOwned()
  for (let i = 0; child && owned === child && i < 40; i++) await delay(250)
  if (child && owned === child) throw new Error('Strata is still shutting down. Retry shortly.')
}

function resetIdle() {
  clearTimeout(idle)
  if (!active) {
    idle = setTimeout(stopOwned, 120000)
    idle.unref()
  }
}

async function ensureRunning(model: string): Promise<Approval> {
  requireWindows()
  const approval = await readApproval()
  if (
    !approval ||
    approval.model !== model ||
    approval.root !== (await engineRoot('strata')) ||
    !(await installed(approval.root))
  )
    throw new Error('Complete verified Strata setup before using this model.')
  if (setupController) throw new Error('Strata setup is running.')
  if (owned) {
    if ((await modelList(approval.key)).includes(model)) return approval
    throw new Error('Strata is not responding with its approved model.')
  }
  await stopManagedOllama()
  if (await portOccupied()) throw new Error('Denar Strata port 11436 is already occupied.')
  const child = spawnStrata(approval.root, approval.key, strataServeArgs(), 'ignore')
  owned = child
  let failed = false
  const release = () => {
    app.removeListener('will-quit', stopOwned)
    if (owned === child) owned = undefined
  }
  child.once('error', () => {
    failed = true
    release()
  })
  child.once('exit', release)
  // oxlint-disable-next-line lifecycle/no-direct-quit -- Observe exit only to stop Denar's on-demand server.
  app.once('will-quit', stopOwned)
  try {
    for (let i = 0; i < 180; i++) {
      if (failed || owned !== child || child.exitCode !== null) throw new Error('Strata exited before becoming ready.')
      if ((await modelList(approval.key).catch((): string[] => [])).includes(model)) return approval
      await delay(1000)
    }
    throw new Error('Strata startup timed out. Try Ollama or check available memory.')
  } catch (error) {
    stopOwned()
    throw error
  }
}

export async function strataFetch(model: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.href !== `${DENAR_STRATA_ORIGIN}/v1/chat/completions` || !isStrataModel(model))
    throw new Error('Strata request blocked outside the approved endpoint or model.')
  init?.signal?.throwIfAborted()
  const releaseEngine = acquireLocalEngine('strata')
  clearTimeout(idle)
  active++
  let released = false
  const release = () => {
    if (!released) {
      released = true
      active--
      releaseEngine()
      resetIdle()
    }
  }
  try {
    startPromise ??= ensureRunning(model).finally(() => {
      startPromise = undefined
    })
    const receipt = await startPromise
    if (receipt.model !== model) throw new Error('Strata model mismatch.')
    init?.signal?.throwIfAborted()
    const headers = new Headers({ 'content-type': 'application/json' })
    const accept = new Headers(init?.headers).get('accept')
    if (accept) headers.set('accept', accept)
    headers.set('authorization', `Bearer ${receipt.key}`)
    const response = await fetch(input, { ...init, headers, redirect: 'error' })
    if (!response.body) {
      release()
      return response
    }
    const reader = response.body.getReader()
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const result = await reader.read()
          if (result.done) {
            controller.close()
            release()
          } else controller.enqueue(result.value)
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
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
  } catch (error) {
    release()
    throw error
  }
}
