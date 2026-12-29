const assert = require('node:assert/strict')
const test = require('node:test')
const { probeNative } = require('../../resources/denar-updater/native-check.cjs')

function fixture() {
  let sqliteClosed = false
  const modules = {
    '@node-rs/xxhash': { xxh3: { xxh64: () => 0x2d06800538d394c2n } },
    'better-sqlite3': class {
      prepare(sql) {
        assert.equal(sql, 'SELECT 42 AS result')
        return { get: () => ({ result: 42 }) }
      }
      close() {
        sqliteClosed = true
      }
    },
    sharp: () => ({ png: () => ({ toBuffer: async () => Buffer.alloc(10) }) }),
    '@napi-rs/canvas': { createCanvas: () => ({ getContext: () => ({}) }) }
  }
  const logs = []
  const load = (name) => modules[name] ?? {}
  return { load, logs, modules, closed: () => sqliteClosed }
}
void test('passes runnable native bindings and closes the temporary database', async () => {
  const f = fixture()
  const failures = await probeNative(f.load, (line) => f.logs.push(line))
  assert.deepEqual(failures, [])
  assert.ok(f.closed())
  assert.ok(f.logs.includes('OK @node-rs/xxhash'))
})
void test('reports the exact failed native library including hidden DLL cause and continues checking others', async () => {
  const f = fixture()
  const failures = await probeNative(
    (name) => {
      if (name === '@node-rs/xxhash')
        throw Error('Failed to load native binding', { cause: [Error('vcruntime140.dll missing')] })
      return f.load(name)
    },
    (line) => f.logs.push(line)
  )
  assert.deepEqual(failures, ['@node-rs/xxhash'])
  assert.match(
    f.logs.find((line) => line.startsWith('FAILED')),
    /vcruntime140\.dll missing/
  )
  assert.ok(f.closed())
  assert.ok(f.logs.includes('OK sharp'))
})
void test('rejects a binding with an incorrect XXH3 result or unusable SQLite', async () => {
  const f = fixture()
  f.modules['@node-rs/xxhash'].xxh3.xxh64 = () => 0n
  f.modules['better-sqlite3'] = class {
    constructor() {
      throw Error('ABI mismatch')
    }
  }
  assert.deepEqual(await probeNative(f.load, () => {}), ['@node-rs/xxhash', 'better-sqlite3'])
})
