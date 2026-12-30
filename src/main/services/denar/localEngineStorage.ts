import fs from 'node:fs/promises'
import path from 'node:path'

import { dialog } from 'electron'

import { application } from '@application'
import type { LocalEngine } from '@shared/ai/denarLocalSetup'

export function defaultEngineRoot(engine: LocalEngine): string {
  return application.getPath('app.userdata', engine === 'ollama' ? 'denar-local-ai' : 'denar-local-strata')
}

function rootReceipt(engine: LocalEngine): string {
  return application.getPath('app.userdata', `denar-${engine}-storage.json`)
}

export async function engineRoot(engine: LocalEngine): Promise<string> {
  try {
    const value: unknown = JSON.parse(await fs.readFile(rootReceipt(engine), 'utf8'))
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('Invalid local AI storage receipt.')
    return value
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultEngineRoot(engine)
    throw error
  }
}

// A native picker supplies the parent; never select a path from a model response.
const offeredRoots = new Map<LocalEngine, string>()
export async function chooseEngineFolder(engine: LocalEngine): Promise<string | null> {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
  if (result.canceled || !result.filePaths[0]) return null
  const parent = await fs.realpath(result.filePaths[0])
  if (!path.isAbsolute(parent) || parent.startsWith('\\\\')) throw new Error('Choose a folder on a local disk.')
  const root = path.join(parent, `Denar-Local-${engine}`)
  const existing = await fs.lstat(root).catch(() => undefined)
  if (existing && (!existing.isDirectory() || existing.isSymbolicLink()))
    throw new Error('Installation folder must be a normal directory.')
  offeredRoots.set(engine, root)
  return root
}

export async function resolveEngineFolder(engine: LocalEngine, chosen?: string): Promise<string> {
  if (chosen === undefined) return engineRoot(engine)
  if (offeredRoots.get(engine) !== chosen)
    throw new Error('Choose the installation folder with Denar’s folder picker first.')
  return chosen
}

export async function commitEngineRoot(engine: LocalEngine, root: string): Promise<void> {
  const receipt = rootReceipt(engine)
  const temp = `${receipt}.tmp`
  await fs.writeFile(temp, JSON.stringify(root), { mode: 0o600 })
  await fs.rename(temp, receipt)
}

export async function availableDiskGb(root: string): Promise<number> {
  const info = await fs
    .statfs(root)
    .catch(() => fs.statfs(path.dirname(root)))
    .catch(() => undefined)
  return info ? Math.floor((info.bavail * info.bsize) / 1024 ** 3) : 0
}
