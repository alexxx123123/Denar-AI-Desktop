import { spawn } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

import { app } from 'electron'

import { application } from '@application'

let updateRunning = false

export async function checkDenarUpdate(): Promise<string> {
  if (process.platform !== 'win32' || process.arch !== 'x64' || !app.isPackaged) {
    throw new Error('Denar prebuilt updates require the packaged Windows x64 app.')
  }
  if (updateRunning) throw new Error('Update already running.')
  const script = path.join(process.resourcesPath, 'denar-updater', 'launcher.mjs')
  if (!existsSync(script)) throw new Error('Bundled Denar updater was not found.')
  updateRunning = true
  try {
    const result = await new Promise<{ dir: string }>((resolve, reject) => {
      // Electron's embedded Node runtime runs only this bundled, verified-source helper.
      const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      delete env.NODE_OPTIONS
      const proc = spawn(process.execPath, [script, '--in-app'], {
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let output = ''
      proc.stdout.on('data', (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-32_768)
      })
      proc.stderr.resume()
      proc.once('error', reject)
      proc.once('close', (code) => {
        if (code !== 0) {
          reject(new Error('Denar update failed. Existing build is unchanged.'))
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
    const current = path.dirname(process.execPath)
    if (path.resolve(result.dir).toLowerCase() === path.resolve(current).toLowerCase()) return 'current'
    const exe = verifiedRestartTarget(result.dir, process.env.LOCALAPPDATA)
    return (await application.quitAndRelaunch({ execPath: exe, args: [] })) ? 'restarting' : 'ready'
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
