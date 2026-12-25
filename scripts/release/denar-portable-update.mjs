import { createHash } from 'node:crypto'
import fs from 'node:fs'

import {
  createManifest,
  validateManifest,
  MANIFEST_NAME,
  MAX_MANIFEST_BYTES
} from '../../resources/denar-updater/incremental.mjs'

const REPO = 'alexxx123123/Denar-AI-Desktop'
const REPO_ID = 1510470756
const API = 'https://api.github.com/repos/' + REPO
const WORKFLOW = 'denar-windows-baseline.yml'
const fullName = 'Denar-AI-Windows-x64.zip'

async function readJson(url, token) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Denar-Release',
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    },
    redirect: 'error',
    signal: AbortSignal.timeout(12_000)
  })
  if (!response.ok) throw Error('GitHub metadata HTTP ' + response.status)
  return response.json()
}

async function fetchManifest(asset, expectedUrl, sha) {
  if (
    !asset ||
    asset.browser_download_url !== expectedUrl ||
    asset.state !== 'uploaded' ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > MAX_MANIFEST_BYTES
  )
    throw Error('Previous manifest metadata unavailable')
  const response = await fetch(expectedUrl, { redirect: 'follow', signal: AbortSignal.timeout(30_000) })
  if (!response.ok || !response.body) throw Error('Previous manifest unavailable')
  let total = 0
  const buffers = []
  for await (const chunk of response.body) {
    total += chunk.length
    if (total > asset.size) throw Error('Previous manifest exceeded expected size')
    buffers.push(Buffer.from(chunk))
  }
  const content = Buffer.concat(buffers)
  if (total !== asset.size || createHash('sha256').update(content).digest('hex') !== asset.digest.slice(7)) {
    throw Error('Previous manifest checksum mismatch')
  }
  const manifest = JSON.parse(content.toString('utf8'))
  validateManifest(manifest, sha)
  return manifest
}

async function previousManifest() {
  const token = process.env.GH_TOKEN
  if (!token || process.env.GITHUB_REPOSITORY !== REPO || process.env.GITHUB_REF !== 'refs/heads/denar-dev') return null
  const { workflow_runs: runs } = await readJson(
    API + '/actions/workflows/' + WORKFLOW + '/runs?branch=denar-dev&status=success&per_page=5',
    token
  )
  for (const run of runs ?? []) {
    if (
      String(run.id) === process.env.GITHUB_RUN_ID ||
      run.status !== 'completed' ||
      run.conclusion !== 'success' ||
      run.head_branch !== 'denar-dev' ||
      !['push', 'workflow_dispatch'].includes(run.event) ||
      run.repository?.id !== REPO_ID ||
      run.head_repository?.id !== REPO_ID ||
      !Number.isSafeInteger(run.id) ||
      !Number.isSafeInteger(run.run_attempt)
    )
      continue
    try {
      const tag = 'denar-build-' + run.id + '-' + run.run_attempt
      const release = await readJson(API + '/releases/tags/' + tag, token)
      if (
        release.draft !== false ||
        release.tag_name !== tag ||
        release.target_commitish !== run.head_sha ||
        !release.assets?.some((a) => a.name === fullName && a.state === 'uploaded')
      )
        continue
      const asset = release.assets.find((a) => a.name === MANIFEST_NAME)
      const previous = await fetchManifest(
        asset,
        'https://github.com/' + REPO + '/releases/download/' + tag + '/' + MANIFEST_NAME,
        run.head_sha
      )
      console.log('Verified previous manifest from run ' + run.id)
      return previous
    } catch {
      /* A missing or invalid previous release is not a build failure. */
    }
  }
  return null
}

const [root, output, sha = process.env.GITHUB_SHA] = process.argv.slice(2)
if (!root || !output || !/^[a-f0-9]{40}$/.test(sha ?? '')) {
  throw Error('Usage: denar-portable-update.mjs <app-root> <manifest-output> <target-sha>')
}
const started = performance.now()
const previous = await previousManifest().catch(() => null)
const manifest = await createManifest(root, sha, previous)
const serialized = JSON.stringify(manifest)
if (Buffer.byteLength(serialized) > MAX_MANIFEST_BYTES) throw Error('Manifest exceeds size limit')
fs.writeFileSync(output, serialized, { flag: 'wx' })
const delta = new Set(manifest.deltaFiles)
const total = manifest.files.reduce((sum, f) => sum + f.size, 0)
const patchBytes = manifest.files.filter((f) => delta.has(f.path)).reduce((sum, f) => sum + f.size, 0)
console.log(
  JSON.stringify({
    mode: previous ? 'previous-manifest' : 'bootstrap-app-files',
    fileCount: manifest.files.length,
    patchFiles: delta.size,
    fullBytes: total,
    patchBytes,
    manifestBytes: Buffer.byteLength(serialized),
    elapsedMs: Math.round(performance.now() - started)
  })
)
