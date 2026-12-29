import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const REPO = 'alexxx123123/Denar-AI-Desktop'
const FULL = 'Denar-AI-Windows-x64.zip'
const exec = promisify(execFile)

function configuration(env) {
  if (
    env.GITHUB_REPOSITORY !== REPO ||
    env.GITHUB_REF !== 'refs/heads/denar-dev' ||
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') ||
    !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? '') ||
    !/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT ?? '') ||
    !/^\d+\.\d+\.\d+$/.test(env.DENAR_VERSION ?? '') ||
    !/^[1-9]\d*$/.test(env.DENAR_VERIFIED_ARTIFACT_ID ?? '') ||
    !/^(?:sha256:)?[a-f0-9]{64}$/.test(env.DENAR_VERIFIED_ARTIFACT_DIGEST ?? '')
  ) {
    throw Error('Missing verified Windows artifact or invalid release provenance')
  }
  return {
    sha: env.GITHUB_SHA,
    tag: 'denar-build-' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT,
    version: env.DENAR_VERSION,
    runId: env.GITHUB_RUN_ID,
    artifactId: env.DENAR_VERIFIED_ARTIFACT_ID
  }
}

async function metadata(file) {
  const info = fs.statSync(file)
  if (!info.isFile() || info.size <= 0) throw Error('Release asset missing or empty: ' + path.basename(file))
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return { name: path.basename(file), size: info.size, digest: 'sha256:' + hash.digest('hex') }
}

async function gh(args) {
  try {
    const result = await exec('gh', args, { timeout: 180_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true })
    return { ok: true, stdout: result.stdout }
  } catch (error) {
    // Only classify status codes. Do not echo remote error bodies or credentials.
    const message = String(error.stderr ?? '')
    const http = /\bHTTP (\d{3})\b/i.exec(message)
    return { ok: false, status: http ? Number(http[1]) : null, timedOut: error.killed === true }
  }
}

const retryable = (r) => [401, 403, 429, 500, 502, 503, 504].includes(r.status) || r.timedOut === true

function verifyRelease(release, cfg, full) {
  if (release.tag_name !== cfg.tag || release.target_commitish !== cfg.sha || release.prerelease !== true)
    throw Error('Release tag or target does not match verified build')
  const matching = release.assets?.find((a) => a.name === full.name)
  if (!matching) return false
  if (matching.state !== 'uploaded') return false
  if (matching.size !== full.size || matching.digest !== full.digest) {
    throw Error('Remote portable release asset differs from the verified ZIP')
  }
  return release.draft === false
}

export async function publishVerifiedRelease({ env, archive, optional = [], invoke = gh, pause = sleep }) {
  const cfg = configuration(env)
  const full = await metadata(archive)
  if (full.name !== FULL) throw Error('Unexpected portable archive filename')
  const endpoint = 'repos/' + REPO + '/releases/tags/' + cfg.tag
  const lookup = async () => {
    const result = await invoke(['api', '--method', 'GET', endpoint])
    if (result.ok) return { release: JSON.parse(result.stdout) }
    if (result.status === 404) return { release: null }
    return { error: result }
  }

  let failure
  for (let attempt = 0; attempt < 3; attempt++) {
    const found = await lookup()
    if (found.release) {
      if (verifyRelease(found.release, cfg, full)) {
        return finishPublication(cfg, optional, invoke)
      }
      // Never replace an existing asset by guessing its provenance.
      failure = { status: 409 }
      break
    }
    if (found.error) {
      if (!retryable(found.error)) throw Error('Cannot verify release metadata')
      failure = found.error
    } else {
      const created = await invoke([
        'release',
        'create',
        cfg.tag,
        archive,
        '--repo',
        REPO,
        '--target',
        cfg.sha,
        '--title',
        'Denar AI V' + cfg.version + ' Windows test build (' + cfg.runId + ')',
        '--notes',
        'Verified unpacked Windows x64 build from denar-dev. No application installer required. Bundled signed Microsoft runtime and optional one-click repair.',
        '--prerelease'
      ])
      const check = await lookup()
      if (check.release && verifyRelease(check.release, cfg, full)) {
        return finishPublication(cfg, optional, invoke)
      }
      if (check.release) {
        failure = { status: 409 }
        break
      }
      if (!created.ok && !retryable(created) && !retryable(check.error ?? {})) {
        throw Error('Portable release creation failed unexpectedly')
      }
      failure = check.error ?? created
    }
    if (attempt < 2) await pause(10_000 * (attempt + 1))
  }

  // All required build/ZIP/native/startup checks and the Actions upload already passed.
  // The updater accepts success-only runs and falls back to the exact verified Actions artifact.
  const reason = failure?.status ? 'HTTP ' + failure.status : 'publication unavailable'
  return { status: 'artifact-only', reason, artifactId: cfg.artifactId, runId: cfg.runId }
}

async function finishPublication(cfg, optional, invoke) {
  let incremental = true
  if (optional.length) {
    const upload = await invoke(['release', 'upload', cfg.tag, ...optional, '--repo', REPO])
    incremental = upload.ok
  }
  return { status: 'published', tag: cfg.tag, incremental, runId: cfg.runId }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [archive, ...optional] = process.argv.slice(2)
  if (!archive) throw Error('Usage: denar-publish-release.mjs <verified ZIP> [optional assets...]')
  const result = await publishVerifiedRelease({ env: process.env, archive, optional })
  const link = 'https://github.com/' + REPO + '/actions/runs/' + result.runId
  const summary =
    result.status === 'published'
      ? 'Portable release published and SHA-256 verified: https://github.com/' + REPO + '/releases/tag/' + result.tag
      : 'Windows build verified; **release publication unavailable (' +
        result.reason +
        ')**. ' +
        'The verified Actions artifact remains available: ' +
        link +
        '/artifacts/' +
        result.artifactId +
        '. Automatic public release download is not confirmed; use the signed-in artifact fallback if needed.'
  console.log(summary)
  if (result.status === 'artifact-only') console.log('::warning::' + summary)
  if (result.status === 'published' && !result.incremental) {
    console.log('::warning::Optional incremental upload incomplete; verified full release is available.')
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')
}
