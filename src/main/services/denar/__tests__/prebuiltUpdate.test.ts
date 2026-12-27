import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('original-fs', async () => await import('node:fs'))

import { newerManagedExecutable, parseDenarUpdateProgressLine, verifiedRestartTarget } from '../prebuiltUpdate'

describe('update progress protocol', () => {
  it('accepts measured bytes but rejects malformed and impossible progress', () => {
    const line = (value: object) => 'DENAR_UPDATE_PROGRESS:' + JSON.stringify(value)
    expect(
      parseDenarUpdateProgressLine(
        line({ stage: 'downloading', asset: 'patch', downloadedBytes: 25, totalBytes: 100, bytesPerSecond: 10 })
      )
    ).toEqual({
      stage: 'downloading',
      active: true,
      asset: 'patch',
      downloadedBytes: 25,
      totalBytes: 100,
      bytesPerSecond: 10
    })
    expect(
      parseDenarUpdateProgressLine(line({ stage: 'downloading', downloadedBytes: 101, totalBytes: 100 }))
    ).toBeUndefined()
    expect(parseDenarUpdateProgressLine(line({ stage: 'restarting' }))).toBeUndefined()
    expect(parseDenarUpdateProgressLine('DENAR_UPDATE_PROGRESS:malformed')).toBeUndefined()
    expect(parseDenarUpdateProgressLine(line({ stage: 'waiting-build' }))).toEqual({
      stage: 'waiting-build',
      active: true
    })
  })
})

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
  it('redirects direct downloads only to the same or a newer verified build', () => {
    const raw = path.join(local, 'Downloads')
    mkdirSync(path.join(raw, 'resources'), { recursive: true })
    const identity = { schema: 1, commit: 'a'.repeat(40), runId: 123, runNumber: 5, runAttempt: 1 }
    const writeIdentity = (dir: string, id = identity) =>
      writeFileSync(path.join(dir, 'resources', 'denar-build.json'), JSON.stringify(id))
    writeIdentity(target)
    writeIdentity(raw)
    writeFileSync(
      path.join(target, 'denar-verified.json'),
      JSON.stringify({
        verified: true,
        artifact: { sha: identity.commit, runId: identity.runId },
        files: { 'Denar AI.exe': 3, 'resources/app.asar': 4 }
      })
    )
    expect(newerManagedExecutable(raw, local)).toBe(path.join(target, 'Denar AI.exe'))
    expect(newerManagedExecutable(target, local)).toBeUndefined()
    writeIdentity(raw, { ...identity, runNumber: 4, runId: 100 })
    expect(newerManagedExecutable(raw, local)).toBe(path.join(target, 'Denar AI.exe'))
    writeIdentity(raw, { ...identity, runNumber: 6, runId: 456 })
    expect(newerManagedExecutable(raw, local)).toBeUndefined()
    writeIdentity(raw)
    rmSync(path.join(target, 'resources/app.asar'))
    expect(newerManagedExecutable(raw, local)).toBeUndefined()
  })
})
