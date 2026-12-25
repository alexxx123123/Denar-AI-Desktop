import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ profile: '', confirm: vi.fn(), backup: vi.fn(), restore: vi.fn() }))
vi.mock('@application', () => ({
  application: { getPath: (_root: string, filename: string) => path.join(mocks.profile, filename) }
}))
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keyring',
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  },
  dialog: { showMessageBox: mocks.confirm },
  shell: { openExternal: vi.fn() }
}))
vi.mock('../../LegacyBackupManager', () => ({ legacyBackupManager: { backup: mocks.backup, restore: mocks.restore } }))
import {
  googleBackup,
  googleSetAuto,
  googleSignOut,
  googleStatus,
  googleSnapshots,
  googleRestore
} from '../googleDrive'
const session = {
  client: { client_id: 'denar-test.apps.googleusercontent.com', client_secret: 'test-client' },
  refresh: 'test-refresh',
  email: 'test@example.com',
  auto: false
}
const snapshot = {
  id: 'file-1',
  name: 'denar-profile-123-abc.zip',
  size: '3',
  createdTime: '2026-12-25T00:00:00Z',
  md5Checksum: '900150983cd24fb0d6963f7d28e17f72'
}
async function createSession(extra: Record<string, unknown> = {}) {
  await writeFile(path.join(mocks.profile, 'denar-google-session.bin'), JSON.stringify({ ...session, ...extra }))
}
beforeEach(async () => {
  mocks.profile = await mkdtemp(path.join(tmpdir(), 'denar-google-test-'))
  mocks.confirm.mockReset()
  mocks.backup.mockReset()
  mocks.restore.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(mocks.profile, { recursive: true, force: true })
})
describe('Denar Google profile snapshot safety', () => {
  it('starts disconnected and requires an account for backup', async () => {
    expect(await googleStatus()).toEqual({ email: null, auto: false, lastBackup: null })
    await expect(googleBackup()).rejects.toThrow('Connect Google first')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('does not expose Google credentials in UI status', async () => {
    await createSession()
    expect(await googleStatus()).toEqual({ email: session.email, auto: false, lastBackup: null })
  })
  it('does not turn on automatic backups before a successful manual backup', async () => {
    await createSession()
    await expect(googleSetAuto(true)).rejects.toThrow('manual backup')
    expect((await googleStatus()).auto).toBe(false)
    await createSession({ lastBackup: '2026-12-25T00:00:00Z' })
    await googleSetAuto(true)
    expect((await googleStatus()).auto).toBe(true)
  })
  it('does not transmit a snapshot if the user cancels the confirmation', async () => {
    await createSession()
    mocks.confirm.mockResolvedValue({ response: 0 })
    await expect(googleBackup()).rejects.toThrow('canceled')
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.backup).not.toHaveBeenCalled()
  })
  it('lists only Denar snapshots and does not restore without confirmation', async () => {
    await createSession()
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes('oauth2.googleapis.com')
        ? Response.json({ access_token: 'test' })
        : Response.json({ files: [snapshot, { ...snapshot, id: 'other', name: 'other.zip' }] })
    )
    expect(await googleSnapshots()).toEqual([snapshot])
    mocks.confirm.mockResolvedValue({ response: 0 })
    await googleRestore(snapshot.id)
    expect(mocks.restore).not.toHaveBeenCalled()
  })
  it('locally signs out even if Google revocation fails', async () => {
    await createSession()
    vi.mocked(fetch).mockRejectedValue(new Error('offline'))
    await googleSignOut()
    await expect(readFile(path.join(mocks.profile, 'denar-google-session.bin'))).rejects.toThrow()
    expect((await googleStatus()).email).toBeNull()
  })
  it('records backup status only after Google confirms the size and digest', async () => {
    await createSession()
    mocks.confirm.mockResolvedValue({ response: 1 })
    mocks.backup.mockImplementation(async (_event, name: string, dir: string) => {
      const file = path.join(dir, name)
      await writeFile(file, 'abc')
      return file
    })
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      if (init?.method === 'POST')
        return new Response(null, {
          headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test' }
        })
      if (init?.body) await new Response(init.body).arrayBuffer()
      return Response.json(snapshot)
    })
    await expect(googleBackup()).resolves.toEqual(snapshot)
    expect((await googleStatus()).lastBackup).not.toBeNull()
  })
})
