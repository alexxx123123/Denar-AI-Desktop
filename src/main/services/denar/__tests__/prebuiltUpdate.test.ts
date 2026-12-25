import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('original-fs', async () => await import('node:fs'))

import { verifiedRestartTarget } from '../prebuiltUpdate'

describe('verified portable restart target', () => {
  let local: string
  let cache: string
  let target: string

  beforeEach(() => {
    local = mkdtempSync(path.join(tmpdir(), 'denar-restart-'))
    cache = path.join(local, 'DenarAI-Prebuilt', 'releases')
    target = path.join(cache, '123-build')
    mkdirSync(path.join(target, 'resources'), { recursive: true })
    writeFileSync(path.join(target, 'Denar AI.exe'), 'exe')
    writeFileSync(
      path.join(target, 'denar-verified.json'),
      JSON.stringify({
        verified: true,
        artifact: { sha: 'a'.repeat(40) },
        files: { 'Denar AI.exe': 3, 'resources/app.asar': 4 }
      })
    )
    writeFileSync(path.join(target, 'resources/app.asar'), 'asar')
  })

  afterEach(() => rmSync(local, { recursive: true, force: true }))

  it('selects the new cached executable, not the running application', () => {
    expect(verifiedRestartTarget(target, local)).toBe(path.join(target, 'Denar AI.exe'))
  })

  it('refuses paths outside the cache or an uncommitted staging tree', () => {
    expect(() => verifiedRestartTarget(local, local)).toThrow()
    expect(() => verifiedRestartTarget(path.join(cache, '.stage-123'), local)).toThrow()
    expect(() => verifiedRestartTarget('relative', local)).toThrow()
  })

  it('refuses an incomplete update', () => {
    rmSync(path.join(target, 'resources/app.asar'))
    expect(() => verifiedRestartTarget(target, local)).toThrow()
  })

  it('refuses an unverified marker or a changed executable', () => {
    writeFileSync(path.join(target, 'Denar AI.exe'), 'changed')
    expect(() => verifiedRestartTarget(target, local)).toThrow()
    writeFileSync(path.join(target, 'Denar AI.exe'), 'exe')
    writeFileSync(path.join(target, 'denar-verified.json'), '{}')
    expect(() => verifiedRestartTarget(target, local)).toThrow()
  })

  it('refuses a redirected version folder', () => {
    const link = path.join(cache, 'redirect')
    symlinkSync(target, link, 'junction')
    expect(() => verifiedRestartTarget(link, local)).toThrow()
  })
})
