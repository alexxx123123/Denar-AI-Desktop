const fs = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')
const { inspect } = require('node:util')

/** Probe real packaged native dependencies before loading Denar's services or profile. */
async function probeNative(load, report = console.log) {
  const tests = [
    ['@node-rs/xxhash', ({ xxh3 }) => {
      if (xxh3.xxh64(Buffer.alloc(0), 0n) !== 0x2d06800538d394c2n) throw Error('XXH3 digest mismatch')
    }],
    ['better-sqlite3', (Database) => {
      const db = new Database(':memory:')
      try {
        if (db.prepare('SELECT 42 AS result').get().result !== 42) throw Error('SQLite query failed')
      } finally {
        db.close()
      }
    }],
    ['sharp', async (sharp) => {
      const info = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000000' } }).png().toBuffer()
      if (info.length < 8) throw Error('Sharp PNG conversion failed')
    }],
    ['@napi-rs/canvas', ({ createCanvas }) => {
      const canvas = createCanvas(1, 1)
      if (!canvas.getContext('2d')) throw Error('Canvas context failed')
    }],
    ...['@firecrawl/anydoc', '@napi-rs/system-ocr', 'node-screenshots', 'node-pty', 'koffi', 'node-datachannel'].map(
      (name) => [name, () => {}]
    )
  ]
  const failures = []
  for (const [name, verify] of tests) {
    try {
      await verify(load(name))
      report('OK ' + name)
    } catch (error) {
      failures.push(name)
      // N-API loaders often hide the actual missing DLL in an error.cause array.
      report('FAILED ' + name + ': ' + inspect(error, { depth: 5, maxArrayLength: 12 }))
    }
  }
  return failures
}
module.exports = { probeNative }

if (require.main === module) {
  const root = path.dirname(process.execPath)
  const load = createRequire(path.join(root, 'resources', 'app.asar', 'package.json'))
  const report = (line) => fs.writeSync(1, line + '\n')
  probeNative(load, report).then((failures) => {
    report(failures.length ? 'DENAR_NATIVE_CHECK_FAILED ' + failures.join(', ') : 'DENAR_NATIVE_CHECK_OK')
    // Some native modules create background handles; the bounded probe must terminate.
    process.exit(failures.length ? 1 : 0)
  }).catch((error) => {
    fs.writeSync(2, inspect(error, { depth: 5 }) + '\n')
    process.exit(1)
  })
}
