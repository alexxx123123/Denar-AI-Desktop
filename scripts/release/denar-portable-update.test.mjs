import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  createManifest,
  copyCompleteBuild,
  validateManifest,
  stageReusableFiles,
  finishIncremental,
  listFiles,
  hashFile
} from '../../resources/denar-updater/incremental.mjs'

const oldSha = 'a'.repeat(40)
const newSha = 'b'.repeat(40)
function write(root, name, data) {
  const target = path.join(root, name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, data)
}
async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'denar-incremental-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const [base, target, patch, dest] = ['base', 'target', 'patch', 'dest'].map((name) => path.join(root, name))
  for (const dir of [base, target, patch, dest]) fs.mkdirSync(dir)
  for (const dir of [base, target]) {
    write(dir, 'Denar AI.exe', 'same electron binary')
    write(dir, 'resources/runtime.dll', 'same native library')
    write(dir, 'resources/empty.dat', '')
  }
  write(base, 'resources/app.asar', 'old application')
  write(base, 'resources/stale.txt', 'removed by new build')
  write(target, 'resources/app.asar', 'new application')
  write(target, 'resources/denar-updater/incremental.mjs', 'new helper')
  fs.mkdirSync(path.join(base, 'resources/old-empty'))
  fs.mkdirSync(path.join(target, 'resources/new-empty/nested'), { recursive: true })
  const previous = await createManifest(base, oldSha)
  const manifest = await createManifest(target, newSha, previous)
  for (const name of manifest.deltaFiles) write(patch, name, fs.readFileSync(path.join(target, name)))
  return { root, base, target, patch, dest, previous, manifest }
}
void test('creates only changed files and reconstructs exact target without mutating cached build', async (t) => {
  const { base, target, patch, dest, manifest } = await fixture(t)
  assert.deepEqual(manifest.deltaFiles, ['resources/app.asar', 'resources/denar-updater/incremental.mjs'])
  const original = await hashFile(path.join(base, 'resources/app.asar'))
  assert.ok((await stageReusableFiles(base, dest, manifest, newSha)) > 0)
  await finishIncremental(patch, dest, manifest, newSha)
  assert.deepEqual(listFiles(dest), listFiles(target))
  for (const name of listFiles(dest))
    assert.equal(await hashFile(path.join(dest, name)), await hashFile(path.join(target, name)))
  assert.equal(await hashFile(path.join(base, 'resources/app.asar')), original)
  assert.ok(fs.existsSync(path.join(base, 'resources/stale.txt')))
  assert.ok(!fs.existsSync(path.join(dest, 'resources/stale.txt')))
  assert.ok(!fs.existsSync(path.join(dest, 'resources/old-empty')))
  assert.ok(fs.statSync(path.join(dest, 'resources/new-empty/nested')).isDirectory())
  assert.throws(() => validateManifest({ ...manifest, emptyDirs: ['resources', 'resources/app.asar'] }, newSha))
})
void test('bootstrap supports app-only changes without previous manifest', async (t) => {
  const { target } = await fixture(t)
  const manifest = await createManifest(target, newSha)
  assert.ok(manifest.deltaFiles.includes('Denar AI.exe'))
  assert.ok(manifest.deltaFiles.includes('resources/app.asar'))
  assert.ok(!manifest.deltaFiles.includes('resources/runtime.dll'))
})
void test('rejects incorrect target commit, traversal, reserved Windows paths, case collisions and duplicate entries', async (t) => {
  const { manifest } = await fixture(t)
  assert.throws(() => validateManifest(manifest, oldSha))
  const sample = manifest.files[0]
  for (const name of [
    '../evil',
    '/evil',
    'resources/../evil',
    'C:/evil',
    'resources\\evil',
    'resources/CON.txt',
    'resources/CONIN$',
    'resources/evil.',
    'resources/evil ',
    'resources/App.asar',
    'denar-verified.json'
  ]) {
    assert.throws(
      () => validateManifest({ ...manifest, files: [...manifest.files, { ...sample, path: name }] }, newSha),
      name
    )
  }
  assert.throws(() => validateManifest({ ...manifest, files: [...manifest.files, sample] }, newSha))
  assert.throws(() => validateManifest({ ...manifest, deltaFiles: ['not-present'] }, newSha))
  assert.throws(() =>
    validateManifest({ ...manifest, deltaFiles: [...manifest.deltaFiles, manifest.deltaFiles[0]] }, newSha)
  )
})
void test('rejects cached same-size corruption before patch download, keeping old cache intact', async (t) => {
  const { base, dest, manifest } = await fixture(t)
  const file = path.join(base, 'resources/runtime.dll')
  fs.writeFileSync(file, 'x'.repeat(fs.statSync(file).size))
  await assert.rejects(stageReusableFiles(base, dest, manifest, newSha), /checksum mismatch/)
  assert.ok(fs.existsSync(path.join(base, 'Denar AI.exe')))
})
void test('rejects a missing reusable file and refuses a nonempty staging destination', async (t) => {
  const { base, dest, manifest } = await fixture(t)
  fs.rmSync(path.join(base, 'resources/runtime.dll'))
  await assert.rejects(stageReusableFiles(base, dest, manifest, newSha))
  await assert.rejects(stageReusableFiles(base, dest, manifest, newSha), /empty/)
})
void test('rejects extra files in patch', async (t) => {
  const { base, patch, dest, manifest } = await fixture(t)
  await stageReusableFiles(base, dest, manifest, newSha)
  write(patch, 'unexpected.exe', 'not in manifest')
  await assert.rejects(finishIncremental(patch, dest, manifest, newSha), /do not match/)
})
void test('rejects same-size corrupt patch bytes', async (t) => {
  const { base, patch, dest, manifest } = await fixture(t)
  await stageReusableFiles(base, dest, manifest, newSha)
  const file = path.join(patch, 'resources/app.asar')
  fs.writeFileSync(file, 'x'.repeat(fs.statSync(file).size))
  await assert.rejects(finishIncremental(patch, dest, manifest, newSha), /checksum mismatch/)
})
void test('rejects corruption of staged reused file before commit', async (t) => {
  const { base, patch, dest, manifest } = await fixture(t)
  await stageReusableFiles(base, dest, manifest, newSha)
  write(dest, 'Denar AI.exe', 'x'.repeat(fs.statSync(path.join(dest, 'Denar AI.exe')).size))
  await assert.rejects(finishIncremental(patch, dest, manifest, newSha), /Final build checksum mismatch/)
})
void test('rejects symlink or junction source path', async (t) => {
  const { root, base, dest, manifest } = await fixture(t)
  const elsewhere = path.join(root, 'elsewhere')
  fs.renameSync(path.join(base, 'resources'), elsewhere)
  fs.symlinkSync(elsewhere, path.join(base, 'resources'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(stageReusableFiles(base, dest, manifest, newSha), /Unsafe directory/)
})
void test(
  'Windows .NET ZIP to existing hardened extractor to verified staging',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { root, base, patch, dest, manifest } = await fixture(t)
    const zip = path.join(root, 'patch.zip')
    const extracted = path.join(root, 'extracted')
    fs.mkdirSync(extracted)
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:DENAR_TEST_PATCH,$env:DENAR_TEST_ZIP)'
      ],
      { env: { ...process.env, DENAR_TEST_PATCH: patch, DENAR_TEST_ZIP: zip } }
    )
    const extractor = fileURLToPath(new URL('../../resources/denar-updater/Extract-Denar.ps1', import.meta.url))
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      extractor,
      '-ZipPath',
      zip,
      '-Destination',
      extracted
    ])
    await stageReusableFiles(base, dest, manifest, newSha)
    await finishIncremental(extracted, dest, manifest, newSha)
  }
)

void test('adopts only manifest-listed direct-download files and preserves the source', async (t) => {
  const { target, dest, manifest } = await fixture(t)
  write(target, 'personal-notes.txt', 'do not copy or delete')
  assert.equal(await copyCompleteBuild(target, dest, manifest, newSha), manifest.files.length)
  assert.equal(fs.readFileSync(path.join(target, 'personal-notes.txt'), 'utf8'), 'do not copy or delete')
  assert.ok(!fs.existsSync(path.join(dest, 'personal-notes.txt')))
  assert.deepEqual(
    listFiles(dest),
    manifest.files.map((f) => f.path)
  )
  assert.ok(fs.statSync(path.join(dest, 'resources/new-empty/nested')).isDirectory())
})
void test('refuses direct-download adoption with same-size corrupt files', async (t) => {
  const { target, dest, manifest } = await fixture(t)
  const file = path.join(target, 'resources/app.asar')
  fs.writeFileSync(file, 'x'.repeat(fs.statSync(file).size))
  await assert.rejects(copyCompleteBuild(target, dest, manifest, newSha), /checksum mismatch/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'x'.repeat(fs.statSync(file).size))
})

void test('includes portable runtime and recovery in patch and bootstrap, verifies every new file', async (t) => {
  const { base, target, patch, dest, previous } = await fixture(t)
  const newFiles = [
    'vcruntime140.dll',
    'resources/app.asar.unpacked/node_modules/@node-rs/xxhash-win32-x64-msvc/msvcp140.dll',
    'resources/denar-updater/vc_redist.x64.exe',
    'resources/denar-updater/native-check.cjs',
    'Start Denar AI.cmd'
  ]
  for (const name of newFiles) write(target, name, 'new runtime or recovery ' + name)
  const manifest = await createManifest(target, newSha, previous)
  const bootstrap = await createManifest(target, newSha)
  for (const name of newFiles) {
    assert.ok(manifest.deltaFiles.includes(name))
    assert.ok(bootstrap.deltaFiles.includes(name))
    write(patch, name, fs.readFileSync(path.join(target, name)))
  }
  await stageReusableFiles(base, dest, manifest, newSha)
  await finishIncremental(patch, dest, manifest, newSha)
  assert.deepEqual(listFiles(dest), listFiles(target))
  for (const name of newFiles) {
    assert.equal(await hashFile(path.join(dest, name)), await hashFile(path.join(target, name)))
    assert.ok(!fs.existsSync(path.join(base, name)))
  }
})
