import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { skillService } from '@main/ai/skills/SkillService'
import { fetchRemoteBytesWithUrl } from '@main/utils/remoteFetch'
import type { InstalledSkill } from '@shared/data/api/schemas/skills'
import {
  REVIEWED_SKILL_LICENSE,
  REVIEWED_SKILL_REPOSITORY,
  REVIEWED_SKILL_REVISION,
  reviewedSkillFromSource,
  reviewedSkillSource
} from '@shared/utils/denarReviewedSkills'

import type { PluginManagerService } from '../PluginManagerService'
import { installFetchedSkill } from './PluginSkillDistribution'
import { createTempDir, safeRemoveDirectory } from './skillInstallArchive'

const pending = new Map<string, Promise<InstalledSkill>>()
const failedUntil = new Map<string, number>()
const RAW_ROOT = `https://raw.githubusercontent.com/${REVIEWED_SKILL_REPOSITORY}/${REVIEWED_SKILL_REVISION}/`

async function verifiedFile(path: string, sha256: string, signal?: AbortSignal) {
  const url = RAW_ROOT + path
  const response = await fetchRemoteBytesWithUrl(url, {
    allowPrivateNetwork: false,
    maxRedirects: 0,
    maxBytes: 48 * 1024,
    timeoutMs: 8000,
    signal
  })
  if (response.url !== url || createHash('sha256').update(response.body).digest('hex') !== sha256)
    throw new Error('Reviewed skill integrity validation failed.')
  return response.body
}

/** Only pinned, dependency-free markdown and its reviewed license enter the plugin pipeline. */
export async function installReviewedSkill(
  manager: PluginManagerService,
  source: string,
  allowed: () => boolean,
  signal?: AbortSignal
): Promise<InstalledSkill> {
  const skill = reviewedSkillFromSource(source)
  if (!skill) throw new Error('This skill is not in the reviewed installation catalog.')
  const check = () => {
    signal?.throwIfAborted()
    if (!allowed()) throw new Error('Skill installation is disabled or requires approval.')
  }
  check()
  const installed = (await skillService.list()).find(
    (entry) => entry.sourceUrl === reviewedSkillSource(skill) || entry.name.toLowerCase() === skill.id
  )
  if (installed) return installed
  const existing = pending.get(source)
  if (existing) {
    const result = await existing
    check()
    return result
  }
  if ((failedUntil.get(source) ?? 0) > Date.now())
    throw new Error('Reviewed skill download is temporarily unavailable.')
  const task = (async () => {
    const [descriptor, license] = await Promise.all([
      verifiedFile(`skills/${skill.id}/SKILL.md`, skill.sha256, signal),
      verifiedFile('LICENSE', REVIEWED_SKILL_LICENSE.sha256, signal)
    ])
    check()
    const dir = await createTempDir('reviewed-skill')
    try {
      await Promise.all([
        writeFile(join(dir, 'SKILL.md'), descriptor, { flag: 'wx' }),
        writeFile(join(dir, 'LICENSE'), license, { flag: 'wx' })
      ])
      check()
      // Never replace an existing installation, including a disabled or customized copy.
      const found = (await skillService.list()).find(
        (entry) => entry.sourceUrl === reviewedSkillSource(skill) || entry.name.toLowerCase() === skill.id
      )
      if (found) return found
      check()
      return await installFetchedSkill(manager, { skillDir: dir, sourceUrl: reviewedSkillSource(skill) }, false)
    } finally {
      await safeRemoveDirectory(dir)
    }
  })()
  pending.set(source, task)
  try {
    return await task
  } catch (error) {
    if (!signal?.aborted && allowed()) failedUntil.set(source, Date.now() + 60_000)
    throw error
  } finally {
    pending.delete(source)
  }
}
