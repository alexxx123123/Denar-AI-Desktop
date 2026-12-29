import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const MANIFEST_NAME = 'Denar-AI-Windows-x64.manifest.json'
export const PATCH_NAME = 'Denar-AI-Windows-x64.patch.zip'
export const MAX_MANIFEST_BYTES = 24 * 1024 ** 2
const MAX_FILES = 200_000
const MAX_BUILD_BYTES = 12 * 1024 ** 3
const HASH = /^[a-f0-9]{64}$/
const SHA = /^[a-f0-9]{40}$/

export function safeRelative(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024 &&
    name !== 'denar-verified.json' && name.split('/').every(part =>
      part.length > 0 && part.length <= 255 && part !== '.' && part !== '..' &&
      // oxlint-disable-next-line no-control-regex -- Windows forbids control characters in filenames.
      !/[<>:"|?*\\\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
      !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])(?:\.|$)/i.test(part)) &&
    name.toLowerCase() !== 'denar-verified.json'
}

export async function hashFile(file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export function validateManifest(m, expectedSha) {
  if (!m || m.schema !== 1 || typeof m.targetSha !== 'string' || !SHA.test(m.targetSha) || m.targetSha !== expectedSha ||
      !Array.isArray(m.files) || m.files.length < 2 || m.files.length > MAX_FILES ||
      !Array.isArray(m.deltaFiles) || m.deltaFiles.length > m.files.length) throw Error('Invalid incremental manifest')
  const files = new Map()
  const paths = new Map()
  const directories = new Set()
  let total = 0
  for (const f of m.files) {
    if (!f || !safeRelative(f.path) || !Number.isSafeInteger(f.size) || f.size < 0 ||
        typeof f.sha256 !== 'string' || !HASH.test(f.sha256)) throw Error('Invalid incremental file')
    total += f.size
    if (total > MAX_BUILD_BYTES) throw Error('Incremental build exceeds size limit')
    const parts = f.path.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const name = parts.slice(0, i).join('/')
      const key = name.toLowerCase()
      if (paths.has(key) && paths.get(key) !== name) throw Error('Case-colliding incremental paths')
      if (i < parts.length) {
        if (files.has(name)) throw Error('File used as directory')
        directories.add(name)
      } else if (directories.has(name) || files.has(name)) throw Error('Duplicate or conflicting incremental path')
      paths.set(key, name)
    }
    files.set(f.path, f)
  }
  if (!files.has('Denar AI.exe') || !files.has('resources/app.asar')) throw Error('Incomplete incremental target')
  const emptyDirs = m.emptyDirs ?? []
  if (!Array.isArray(emptyDirs) || emptyDirs.length > MAX_FILES) throw Error('Invalid empty directories')
  const empty = new Set()
  for (const dir of emptyDirs) {
    if (!safeRelative(dir) || empty.has(dir) || directories.has(dir) || files.has(dir)) throw Error('Conflicting empty directory')
    const parts = dir.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const name = parts.slice(0, i).join('/')
      const key = name.toLowerCase()
      if (files.has(name) || empty.has(name) || (paths.has(key) && paths.get(key) !== name)) throw Error('Conflicting empty directory path')
      if (i < parts.length) directories.add(name)
      paths.set(key, name)
    }
    empty.add(dir)
  }
  const delta = new Set(m.deltaFiles)
  if (delta.size !== m.deltaFiles.length || [...delta].some(name => !files.has(name))) {
    throw Error('Invalid incremental file selection')
  }
  return { files, delta, total, empty }
}

function assertDirectory(dir) {
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe directory: ' + dir)
}
function sourceFile(root, name) {
  if (!safeRelative(name)) throw Error('Unsafe relative path')
  assertDirectory(root)
  let file = root
  const parts = name.split('/')
  for (const [i, part] of parts.entries()) {
    file = path.join(file, part)
    if (i < parts.length - 1) assertDirectory(file)
  }
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Unsafe source file: ' + name)
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(file))
  if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
    throw Error('Source escaped build directory')
  }
  return { file, stat }
}

function scanTree(root) {
  assertDirectory(root)
  const result = []
  const emptyDirs = []
  function visit(dir, prefix) {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    if (!entries.length && prefix) {
      emptyDirs.push(prefix)
      if (emptyDirs.length > MAX_FILES) throw Error('Too many empty directories')
    }
    for (const entry of entries) {
      const name = prefix ? prefix + '/' + entry.name : entry.name
      if (!safeRelative(name) || entry.isSymbolicLink()) throw Error('Unsafe build path: ' + name)
      if (entry.isDirectory()) visit(path.join(dir, entry.name), name)
      else if (entry.isFile()) {
        result.push(name)
        if (result.length > MAX_FILES) throw Error('Too many incremental files')
      } else throw Error('Unsupported build entry: ' + name)
    }
  }
  visit(root, '')
  return { files: result.sort(), emptyDirs: emptyDirs.sort() }
}

export function listFiles(root) { return scanTree(root).files }

export async function createManifest(root, targetSha, previous = null) {
  const files = []
  const tree = scanTree(root)
  for (const name of tree.files) {
    const { file, stat } = sourceFile(root, name)
    files.push({ path: name, size: stat.size, sha256: await hashFile(file) })
  }
  const prior = previous ? validateManifest(previous, previous.targetSha).files : null
  const bootstrap = name => name === 'Denar AI.exe' || name === 'Start Denar AI.cmd' || name === 'resources/app.asar' ||
    /(?:^|\/)(?:msvcp140[^/]*|vcruntime140[^/]*|concrt140[^/]*|vcomp140[^/]*|vccorlib140[^/]*)\.dll$/i.test(name) ||
    name === 'resources/denar-build.json' || name === 'resources/denar-google-oauth.json' || name.startsWith('resources/denar-updater/') ||
    name.startsWith('resources/pi-acp/') || name.startsWith('resources/migrations/') ||
    name.startsWith('resources/provider-registry/')
  const deltaFiles = files.filter(f => {
    if (!prior) return bootstrap(f.path)
    const old = prior.get(f.path)
    return !old || old.size !== f.size || old.sha256 !== f.sha256
  }).map(f => f.path)
  const manifest = { schema: 1, targetSha, files, deltaFiles, emptyDirs: tree.emptyDirs }
  validateManifest(manifest, targetSha)
  return manifest
}

async function copyVerified(root, dest, f) {
  const { file, stat } = sourceFile(root, f.path)
  if (stat.size !== f.size) throw Error('File changed: ' + f.path)
  const target = path.join(dest, ...f.path.split('/'))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL)
  // Hash the copied bytes, not a separate pre-copy read of the source.
  if (fs.statSync(target).size !== f.size || await hashFile(target) !== f.sha256) {
    throw Error('File checksum mismatch: ' + f.path)
  }
}

/** Build only in an empty staging directory, copying and verifying unchanged files first. */
export async function stageReusableFiles(base, dest, manifest, expectedSha) {
  const { files, delta } = validateManifest(manifest, expectedSha)
  assertDirectory(dest)
  if (fs.readdirSync(dest).length) throw Error('Incremental destination must be empty')
  let reusedBytes = 0
  for (const [name, f] of files) {
    if (delta.has(name)) continue
    await copyVerified(base, dest, f)
    reusedBytes += f.size
  }
  return reusedBytes
}

/** Only manifest-listed patch files may enter the staged build. */
export async function finishIncremental(patchRoot, dest, manifest, expectedSha) {
  const { files, delta, empty } = validateManifest(manifest, expectedSha)
  const supplied = listFiles(patchRoot)
  if (supplied.length !== delta.size || supplied.some(name => !delta.has(name))) throw Error('Patch files do not match manifest')
  for (const name of supplied) await copyVerified(patchRoot, dest, files.get(name))
  for (const dir of empty) fs.mkdirSync(path.join(dest, ...dir.split('/')), { recursive: true })
  const final = scanTree(dest)
  if (final.files.length !== files.size || final.files.some(name => !files.has(name)) ||
      final.emptyDirs.length !== empty.size || final.emptyDirs.some(name => !empty.has(name))) throw Error('Staged build does not match manifest')
  // Verify the entire result just before it can be committed to the cache.
  for (const [name, f] of files) {
    const { file, stat } = sourceFile(dest, name)
    if (stat.size !== f.size || await hashFile(file) !== f.sha256) throw Error('Final build checksum mismatch: ' + name)
  }
  return { files: files.size, bytes: [...files.values()].reduce((sum, f) => sum + f.size, 0) }
}

/** Adopt a directly downloaded build without copying anything not in the trusted manifest. */
export async function copyCompleteBuild(source, dest, manifest, expectedSha) {
  const { files, empty } = validateManifest(manifest, expectedSha)
  assertDirectory(dest)
  if (fs.readdirSync(dest).length) throw Error('Adoption destination must be empty')
  for (const f of files.values()) await copyVerified(source, dest, f)
  for (const dir of empty) fs.mkdirSync(path.join(dest, ...dir.split('/')), { recursive: true })
  return files.size
}
