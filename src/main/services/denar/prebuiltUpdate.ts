import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

import { app } from 'electron'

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
    return await new Promise<string>((resolve, reject) => {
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
          const result = JSON.parse(line.slice('DENAR_UPDATE_RESULT:'.length)) as { dir: string; name: string }
          const current = path.dirname(process.execPath)
          resolve(path.resolve(result.dir).toLowerCase() === path.resolve(current).toLowerCase() ? 'current' : 'ready')
        } catch {
          reject(new Error('Invalid update result.'))
        }
      })
    })
  } finally {
    updateRunning = false
  }
}
