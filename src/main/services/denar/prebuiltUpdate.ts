import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { app } from 'electron'
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'original-fs'

import { application } from '@application'
import { denarUpdateProgressSchema, type DenarUpdateProgress } from '@shared/ipc/schemas/app'

let updateRunning = false
let progress: DenarUpdateProgress = { stage: 'idle', active: false }

export function getDenarUpdateProgress(): DenarUpdateProgress {
  return { ...progress }
}

/** Only bundled updater protocol lines, never arbitrary log text. */
export function parseDenarUpdateProgressLine(line: string): DenarUpdateProgress | undefined {
  const prefix = 'DENAR_UPDATE_PROGRESS:'
  if (!line.startsWith(prefix) || line.length > 1024) return
  try {
    const parsed = denarUpdateProgressSchema.safeParse({ ...JSON.parse(line.slice(prefix.length)), active: true })
    if (!parsed.success) return
    const value = parsed.data
    if (
      ![
        'checking',
        'waiting-build',
        'waiting-lock',
        'downloading',
        'verifying',
        'extracting',
        'staging',
        'fallback',
        'ready'
      ].includes(value.stage) ||
      (value.downloadedBytes !== undefined &&
        (value.totalBytes === undefined || value.downloadedBytes > value.totalBytes))
    )
      return
    return value
  } catch {
    return undefined
  }
}
let cleanupScheduled = false

/** Startup-only cleanup uses the app's own runner, not a renderer-supplied path. */
export function scheduleDenarReleaseCleanup(): void {
  if (cleanupScheduled || process.platform !== 'win32' || process.arch !== 'x64' || !app.isPackaged) return
  cleanupScheduled = true
  updateLog('Startup painted pid=' + process.pid)
  const timer = setTimeout(() => {
    const script = path.join(process.resourcesPath, 'denar-updater', 'launcher.mjs')
    if (!existsSync(script)) return
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DENAR_ACTIVE_PROFILE: app.getPath('userData')
    }
    delete env.NODE_OPTIONS
    const child = spawn(process.execPath, [script, '--prune-after-startup'], {
      env,
      cwd: path.dirname(process.execPath),
      windowsHide: true,
      detached: true,
      stdio: 'ignore'
    })
    child.on('error', (error) => updateLog('Release cleanup unavailable: ' + error.message))
    child.unref()
  }, 15_000)
  timer.unref()
}

function updateLog(message: string) {
  try {
    const local = process.env.LOCALAPPDATA
    if (!local || !path.isAbsolute(local)) return
    const root = path.join(local, 'DenarAI-Prebuilt')
    mkdirSync(root, { recursive: true })
    appendFileSync(path.join(root, 'launcher.log'), new Date().toISOString() + ' In-app: ' + message + '\n')
  } catch {
    // Diagnostics must never block an update.
  }
}

export async function denarReleaseStorage(clean = false): Promise<{ count: number; bytes: number }> {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !app.isPackaged) return { count: 0, bytes: 0 }
  const script = path.join(process.resourcesPath, 'denar-updater', 'launcher.mjs')
  if (!existsSync(script)) throw new Error('Bundled Denar updater was not found.')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DENAR_ACTIVE_PROFILE: app.getPath('userData')
  }
  delete env.NODE_OPTIONS
  const run = (arg: string) =>
    new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [script, arg], {
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      })
      let text = ''
      child.stdout.on('data', (chunk: Buffer) => {
        text = (text + chunk.toString()).slice(-8192)
      })
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error('Storage operation timed out'))
      }, 120_000)
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve(text)
        else reject(new Error('Storage operation failed'))
      })
    })
  if (clean) await run('--prune-after-startup')
  const result = (await run('--storage-status')).split(/\r?\n/).find((line) => line.startsWith('DENAR_STORAGE_RESULT:'))
  if (!result) throw new Error('Storage status unavailable')
  const status = JSON.parse(result.slice('DENAR_STORAGE_RESULT:'.length))
  if (
    !Number.isSafeInteger(status.count) ||
    status.count < 0 ||
    !Number.isSafeInteger(status.bytes) ||
    status.bytes < 0
  )
    throw new Error('Invalid storage status')
  return { count: status.count, bytes: status.bytes }
}

export async function checkDenarUpdate(): Promise<string> {
  updateLog('Check requested.')
  if (process.platform !== 'win32' || process.arch !== 'x64' || !app.isPackaged) {
    throw new Error('Denar prebuilt updates require the packaged Windows x64 app.')
  }
  if (updateRunning) throw new Error('Update already running.')
  const script = path.join(process.resourcesPath, 'denar-updater', 'launcher.mjs')
  if (!existsSync(script)) throw new Error('Bundled Denar updater was not found.')
  updateRunning = true
  progress = { stage: 'checking', active: true }
  let phase = 'starting updater'
  try {
    const result = await new Promise<{ dir: string }>((resolve, reject) => {
      // Electron's embedded Node runtime runs only this bundled, verified-source helper.
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        DENAR_ACTIVE_PROFILE: app.getPath('userData')
      }
      delete env.NODE_OPTIONS
      const proc = spawn(process.execPath, [script, '--in-app'], {
        env,
        cwd: path.dirname(process.execPath),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let output = ''
      proc.stdout.on('data', (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-32_768)
      })
      const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })
      lines.on('line', (line) => {
        const next = parseDenarUpdateProgressLine(line)
        if (next) progress = next
      })
      let stderr = ''
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-2048)
      })
      proc.once('error', reject)
      proc.once('close', (code) => {
        if (code !== 0) {
          const detail = output
            .split(/\r?\n/)
            .reverse()
            .find((line) => line.startsWith('ERROR: '))
          if (stderr) updateLog('Updater stderr: ' + stderr.replace(/[\r\n]+/g, ' ').slice(0, 1000))
          reject(new Error(detail?.slice(7, 307) || 'Updater exited with code ' + String(code)))
          return
        }
        const line = output.split(/\r?\n/).find((item) => item.startsWith('DENAR_UPDATE_RESULT:'))
        if (!line) {
          reject(new Error('No verified update result.'))
          return
        }
        try {
          const result = JSON.parse(line.slice('DENAR_UPDATE_RESULT:'.length)) as { dir: string }
          if (typeof result.dir !== 'string' || !path.isAbsolute(result.dir))
            throw new Error('Invalid update directory')
          resolve(result)
        } catch {
          reject(new Error('Invalid update result.'))
        }
      })
    })
    phase = 'checking verified restart target'
    progress = { stage: 'verifying', active: true }
    const current = path.dirname(process.execPath)
    if (realpathSync(result.dir).toLowerCase() === realpathSync(current).toLowerCase()) {
      updateLog('Current build is up to date.')
      progress = { stage: 'current', active: false }
      return 'current'
    }
    const exe = verifiedRestartTarget(result.dir, process.env.LOCALAPPDATA)
    phase = 'graceful restart'
    progress = { stage: 'restarting', active: true }
    updateLog('Verified restart target selected.')
    const accepted = await application.quitAndRelaunch({ execPath: exe, args: [] })
    updateLog(accepted ? 'Restart accepted.' : 'Restart postponed.')
    progress = { stage: accepted ? 'restarting' : 'ready', active: false }
    return accepted ? 'restarting' : 'ready'
  } catch (error) {
    progress = { stage: 'error', active: false }
    const detail = error instanceof Error ? error.message : 'Unknown error'
    updateLog(phase + ': ' + detail.replace(/[\r\n]+/g, ' ').slice(0, 500))
    throw new Error(phase + ': ' + detail.slice(0, 300))
  } finally {
    updateRunning = false
  }
}

/** Accept only a complete update in the launcher's own version cache, not a path supplied by the renderer. */
export function verifiedRestartTarget(dir: string, localAppData: string | undefined): string {
  if (!localAppData || !path.isAbsolute(localAppData) || !path.isAbsolute(dir)) throw new Error('Invalid update path')
  const root = path.join(localAppData, 'DenarAI-Prebuilt', 'releases')
  const folder = path.resolve(dir)
  if (path.dirname(folder).toLowerCase() !== root.toLowerCase() || path.basename(folder).startsWith('.')) {
    throw new Error('Update is outside the verified version cache')
  }
  const stat = lstatSync(folder)
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    path.dirname(realpathSync(folder)).toLowerCase() !== realpathSync(root).toLowerCase()
  ) {
    throw new Error('Unsafe update directory')
  }
  const resources = lstatSync(path.join(folder, 'resources'))
  if (!resources.isDirectory() || resources.isSymbolicLink()) throw new Error('Unsafe update resources')
  const markerFile = path.join(folder, 'denar-verified.json')
  const markerStat = lstatSync(markerFile)
  if (!markerStat.isFile() || markerStat.isSymbolicLink() || markerStat.size > 1024 * 1024) {
    throw new Error('Invalid update verification marker')
  }
  const marker = JSON.parse(readFileSync(markerFile, 'utf8'))
  if (marker?.verified !== true || !/^[a-f0-9]{40}$/.test(marker.artifact?.sha)) {
    throw new Error('Invalid update verification marker')
  }
  for (const name of ['Denar AI.exe', 'resources/app.asar']) {
    const file = lstatSync(path.join(folder, name))
    if (!file.isFile() || file.isSymbolicLink() || file.size !== marker.files?.[name]) {
      throw new Error('Incomplete verified update')
    }
  }
  return path.join(folder, 'Denar AI.exe')
}

type BuildIdentity = { commit: string; runId: number; runNumber: number; runAttempt: number }

function readBuildIdentity(dir: string): BuildIdentity | undefined {
  try {
    const file = path.join(dir, 'resources', 'denar-build.json')
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) return
    const id = JSON.parse(readFileSync(file, 'utf8'))
    if (
      id.schema === 1 &&
      /^[a-f0-9]{40}$/.test(id.commit) &&
      [id.runId, id.runNumber, id.runAttempt].every((n) => Number.isSafeInteger(n) && n > 0)
    )
      return id
  } catch {
    // Older builds lack ordering metadata; do not guess and potentially downgrade.
  }
  return undefined
}

/** Resolve an ordinary launch to the same or a newer verified managed release, never an older one. */
export function newerManagedExecutable(current: string, local: string | undefined): string | undefined {
  const identity = readBuildIdentity(current)
  if (!identity || !local || !path.isAbsolute(local)) return
  const root = path.join(local, 'DenarAI-Prebuilt', 'releases')
  const candidates: { exe: string; identity: BuildIdentity }[] = []
  try {
    const active = realpathSync(current).toLowerCase()
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue
      const dir = path.join(root, entry.name)
      try {
        const exe = verifiedRestartTarget(dir, local)
        if (realpathSync(dir).toLowerCase() === active) continue
        const id = readBuildIdentity(dir)
        if (!id) continue
        const marker = JSON.parse(readFileSync(path.join(dir, 'denar-verified.json'), 'utf8'))
        if (id.commit !== marker.artifact.sha || id.runId !== marker.artifact.runId) continue
        if (
          id.runNumber > identity.runNumber ||
          (id.runNumber === identity.runNumber &&
            id.runId === identity.runId &&
            (id.runAttempt > identity.runAttempt ||
              (id.runAttempt === identity.runAttempt &&
                id.commit === identity.commit &&
                path.dirname(active) !== realpathSync(root).toLowerCase())))
        )
          candidates.push({ exe, identity: id })
      } catch {
        // An incomplete or unverified candidate must not redirect startup.
      }
    }
  } catch {
    return
  }
  return candidates.sort(
    (a, b) => b.identity.runNumber - a.identity.runNumber || b.identity.runAttempt - a.identity.runAttempt
  )[0]?.exe
}

/** Called before the single-instance lock; special-purpose launches stay on their requested executable. */
export function redirectDenarStartup(): boolean {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !app.isPackaged || process.argv.length !== 1)
    return false
  const target = newerManagedExecutable(path.dirname(process.execPath), process.env.LOCALAPPDATA)
  if (!target) return false
  try {
    const child = spawn(target, [], { cwd: path.dirname(target), detached: true, stdio: 'ignore' })
    child.on('error', (error) => updateLog('Startup redirect unavailable: ' + error.message))
    if (!child.pid) return false
    child.unref()
    updateLog('Redirected stale executable to verified managed release.')
    return true
  } catch {
    return false
  }
}
