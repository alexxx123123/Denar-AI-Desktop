import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

import { denarFirebaseConfigSchema } from '@shared/utils/denarFirebase'

export async function configuredFirebase() {
  try {
    if (!process.resourcesPath) return null
    const file = path.join(process.resourcesPath, 'denar-firebase.json')
    if ((await stat(file)).size > 4096) return null
    return denarFirebaseConfigSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return null
  }
}
