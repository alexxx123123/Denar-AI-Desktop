import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { publishVerifiedRelease } from './denar-publish-release.mjs'

const env = {
  GITHUB_REPOSITORY: 'alexxx123123/Denar-AI-Desktop',
  GITHUB_REF: 'refs/heads/denar-dev',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_RUN_ID: '123',
  GITHUB_RUN_ATTEMPT: '1',
  DENAR_VERSION: '0.3.24',
  DENAR_VERIFIED_ARTIFACT_ID: '456',
  DENAR_VERIFIED_ARTIFACT_DIGEST: 'b'.repeat(64)
}
const content = 'verified ZIP fixture'
const release = {
  tag_name: 'denar-build-123-1',
  target_commitish: env.GITHUB_SHA,
  prerelease: true,
  draft: false,
  assets: [
    {
      name: 'Denar-AI-Windows-x64.zip',
      size: Buffer.byteLength(content),
      digest: 'sha256:' + createHash('sha256').update(content).digest('hex'),
      state: 'uploaded'
    }
  ]
}
const missing = { ok: false, status: 404 }
const denied = { ok: false, status: 403 }
const ok = { ok: true }
const found = { ok: true, stdout: JSON.stringify(release) }

async function fixture(t, results, args = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'denar-publish-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const archive = path.join(dir, 'Denar-AI-Windows-x64.zip')
  fs.writeFileSync(archive, content)
  const calls = []
  const delays = []
  const run = () =>
    publishVerifiedRelease({
      env,
      archive,
      invoke: async (command) => {
        calls.push(command)
        assert.ok(results.length, 'unexpected CLI call')
        return results.shift()
      },
      pause: async (ms) => {
        delays.push(ms)
      },
      ...args
    })
  return { run, calls, delays }
}

void test('publishes and verifies a full release before adding optional assets', async (t) => {
  const { run, calls } = await fixture(t, [missing, ok, found, ok], { optional: ['manifest.json'] })
  assert.deepEqual(await run(), { status: 'published', tag: 'denar-build-123-1', incremental: true, runId: '123' })
  assert.equal(calls[1][0], 'release')
  assert.equal(calls[1][1], 'create')
  assert.ok(calls[1].includes(env.GITHUB_SHA))
  assert.equal(calls[3][1], 'upload')
})

void test('recovers from a transient refused release create without rebuilding or duplicating the release', async (t) => {
  const { run, calls, delays } = await fixture(t, [missing, denied, missing, missing, ok, found])
  assert.equal((await run()).status, 'published')
  assert.deepEqual(delays, [10000])
  assert.equal(calls.filter((c) => c[1] === 'create').length, 2)
})

void test('persistent GitHub 403 reports artifact-only explicitly, with bounded retries', async (t) => {
  const { run, calls, delays } = await fixture(t, [
    missing,
    denied,
    missing,
    missing,
    denied,
    missing,
    missing,
    denied,
    missing
  ])
  assert.deepEqual(await run(), { status: 'artifact-only', reason: 'HTTP 403', artifactId: '456', runId: '123' })
  assert.equal(calls.filter((c) => c[1] === 'create').length, 3)
  assert.deepEqual(delays, [10000, 20000])
})

void test('refuses to publish or fall back without a verified artifact receipt', async (t) => {
  const { run, calls } = await fixture(t, [], { env: { ...env, DENAR_VERIFIED_ARTIFACT_DIGEST: '' } })
  await assert.rejects(run, /Missing verified Windows artifact/)
  assert.equal(calls.length, 0)
})

void test('does not accept a different or corrupt release at the same tag', async (t) => {
  const corrupt = { ...release, assets: [{ ...release.assets[0], digest: 'sha256:' + 'c'.repeat(64) }] }
  const { run, calls } = await fixture(t, [{ ok: true, stdout: JSON.stringify(corrupt) }])
  await assert.rejects(run, /differs from the verified ZIP/)
  assert.equal(calls.length, 1)
})

void test('does not conceal unexpected CLI errors', async (t) => {
  const { run } = await fixture(t, [missing, { ok: false, status: 422 }, missing])
  await assert.rejects(run, /failed unexpectedly/)
})

void test('uses already verified release after a lost response, without creating it again', async (t) => {
  const { run, calls } = await fixture(t, [found])
  assert.equal((await run()).status, 'published')
  assert.equal(calls.length, 1)
})
