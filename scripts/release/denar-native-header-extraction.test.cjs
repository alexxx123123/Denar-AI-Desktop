const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const test = require('node:test')
const tar = require('tar')

const run = promisify(execFile)
const sha = (data) => createHash('sha256').update(data).digest('hex')

void test('node-gyp downloads and extracts headers using the locked tar API and verifies the full checksum', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'denar-node-gyp-'))
  const version = '26.15.1'
  const release = 'node-v' + version
  const filename = release + '-headers.tar.gz'
  const source = path.join(root, release, 'include', 'node')
  const header = '// Denar isolated fixture, not real Node headers\n'
  await fs.mkdir(source, { recursive: true })
  await fs.writeFile(path.join(source, 'node.h'), header)
  const archive = path.join(root, filename)
  await tar.create({ cwd: root, file: archive, gzip: true }, [release])
  const archiveBytes = await fs.readFile(archive)
  const windowsLib = Buffer.from('fixture only')
  let wrongChecksum = false
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('/' + filename)) {
      res.end(archiveBytes)
    } else if (req.url.endsWith('/win-x64/node.lib')) {
      res.end(windowsLib)
    } else if (req.url.endsWith('/SHASUMS256.txt')) {
      res.end(
        `${wrongChecksum ? '0'.repeat(64) : sha(archiveBytes)}  ${filename}\n${sha(windowsLib)}  win-x64/node.lib\n`
      )
    } else {
      res.writeHead(404).end()
    }
  })
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const nodeGyp = require.resolve('node-gyp/bin/node-gyp.js')
    const args = [
      'install',
      '--target=' + version,
      '--arch=x64',
      '--dist-url=http://127.0.0.1:' + server.address().port
    ]
    const options = {
      timeout: 30_000,
      env: { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' },
      windowsHide: true
    }
    const valid = path.join(root, 'valid')
    await run(process.execPath, [nodeGyp, ...args, '--devdir=' + valid], options)
    assert.equal(await fs.readFile(path.join(valid, version, 'include/node/node.h'), 'utf8'), header)
    if (process.platform === 'win32') {
      assert.deepEqual(await fs.readFile(path.join(valid, version, 'x64/node.lib')), windowsLib)
    }
    wrongChecksum = true
    const invalid = path.join(root, 'invalid')
    await assert.rejects(
      run(process.execPath, [nodeGyp, ...args, '--devdir=' + invalid], options),
      /checksum.*not match remote/
    )
    await assert.rejects(fs.access(path.join(invalid, version, 'include/node/node.h')))
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    await fs.rm(root, { recursive: true, force: true })
  }
})
