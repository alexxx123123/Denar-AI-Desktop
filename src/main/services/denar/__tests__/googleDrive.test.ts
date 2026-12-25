import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  profile: '',
  confirm: vi.fn(),
  choose: vi.fn(),
  browser: vi.fn(),
  backup: vi.fn(),
  restore: vi.fn(),
  topic: vi.fn(),
  messages: vi.fn(),
  importCopy: vi.fn()
}))
vi.mock('@application', () => ({
  application: {
    getPath: (_root: string, filename: string) => path.join(mocks.profile, filename),
    preventQuit: () => ({ dispose: vi.fn() })
  }
}))
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keyring',
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  },
  dialog: { showMessageBox: mocks.confirm, showOpenDialog: mocks.choose },
  shell: { openExternal: mocks.browser }
}))
vi.mock('../../LegacyBackupManager', () => ({ legacyBackupManager: { backup: mocks.backup, restore: mocks.restore } }))
vi.mock('@main/data/services/TopicService', () => ({
  topicService: { getById: mocks.topic, importDenarTextCopy: mocks.importCopy }
}))
vi.mock('@main/data/services/MessageService', () => ({ messageService: { getPathToNode: mocks.messages } }))
import { openChat } from '../chatSync'
import {
  googleChatPush,
  googleChatPull,
  googleChatList,
  googleChatUnlock,
  googleChatLock,
  googleBackup,
  googleConnect,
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
  mocks.choose.mockReset()
  mocks.browser.mockReset()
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
    expect(await googleStatus()).toMatchObject({ email: null, auto: false, lastBackup: null, lastAutoFailure: null })
    await expect(googleBackup()).rejects.toThrow('Connect Google first')
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([true, false])('validates OAuth PKCE callback and Drive scope granted=%s', async (granted) => {
    const oldResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', { value: mocks.profile, configurable: true })
    try {
      const clientFile = path.join(mocks.profile, 'oauth.json')
      await writeFile(clientFile, JSON.stringify({ installed: session.client }))
      mocks.choose.mockResolvedValue({ canceled: false, filePaths: [clientFile] })
      mocks.browser.mockImplementation(async (target: string) => {
        const auth = new URL(target)
        expect(auth.origin).toBe('https://accounts.google.com')
        expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
        const callback = new URL(auth.searchParams.get('redirect_uri')!)
        callback.searchParams.set('state', auth.searchParams.get('state')!)
        callback.searchParams.set('code', 'test-code')
        await new Promise<void>((resolve, reject) => {
          get(callback, (response) => {
            response.resume()
            response.on('end', resolve)
          }).on('error', reject)
        })
      })
      vi.mocked(fetch).mockImplementation(async (url, init) => {
        if (String(url).includes('oauth2.googleapis.com')) {
          expect((init?.body as URLSearchParams).get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/)
          return Response.json({
            access_token: 'test',
            refresh_token: 'refresh',
            scope: granted ? 'https://www.googleapis.com/auth/drive.appdata' : 'openid email'
          })
        }
        return Response.json({ email: session.email, email_verified: true })
      })
      if (granted) {
        expect((await googleConnect()).email).toBe(session.email)
        await googleSignOut()
        expect(await googleStatus()).toMatchObject({ email: null, configured: true })
        expect((await googleConnect()).email).toBe(session.email)
        expect(mocks.choose).toHaveBeenCalledTimes(1)
      } else {
        await expect(googleConnect()).rejects.toThrow('permission was not granted')
        expect((await googleStatus()).email).toBeNull()
      }
    } finally {
      if (oldResources) Object.defineProperty(process, 'resourcesPath', oldResources)
      else Reflect.deleteProperty(process, 'resourcesPath')
    }
  })
  it('does not expose Google credentials in UI status', async () => {
    await createSession()
    expect(await googleStatus()).toMatchObject({
      email: session.email,
      auto: false,
      lastBackup: null,
      lastAutoFailure: null
    })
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
  it('signs out locally without revoking other devices', async () => {
    await createSession()
    vi.mocked(fetch).mockRejectedValue(new Error('offline'))
    await googleSignOut()
    await expect(readFile(path.join(mocks.profile, 'denar-google-session.bin'))).rejects.toThrow()
    expect((await googleStatus()).email).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('finds snapshots on subsequent pages and deduplicates them', async () => {
    await createSession()
    const older = { ...snapshot, id: 'older', createdTime: '2026-12-24T00:00:00Z' }
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (String(url).includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      return new URL(String(url)).searchParams.has('pageToken')
        ? Response.json({ files: [older, snapshot] })
        : Response.json({ files: [snapshot], nextPageToken: 'next' })
    })
    expect(await googleSnapshots()).toEqual([snapshot, older])
  })
  it('creates local safety backup before applying a verified cloud snapshot', async () => {
    await createSession()
    mocks.confirm.mockResolvedValue({ response: 1 })
    mocks.backup.mockResolvedValue('local-safety.zip')
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (String(url).includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      if (String(url).includes('alt=media')) return new Response('abc')
      return Response.json({ files: [snapshot] })
    })
    await googleRestore(snapshot.id)
    expect(mocks.backup).toHaveBeenCalledWith(
      null,
      expect.stringContaining('before-google-restore-'),
      path.join(mocks.profile, 'denar-recovery'),
      false
    )
    expect(mocks.backup.mock.invocationCallOrder[0]).toBeLessThan(mocks.restore.mock.invocationCallOrder[0])
    mocks.restore.mockClear()
    mocks.backup.mockRejectedValue(new Error('disk full'))
    await expect(googleRestore(snapshot.id)).rejects.toThrow('disk full')
    expect(mocks.restore).not.toHaveBeenCalled()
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

describe('Denar Google encrypted conversation transport', () => {
  it('uploads encrypted text, deduplicates, verifies download, and imports separate copies', async () => {
    const key = randomBytes(32)
    const topicId = '11111111-1111-4111-8111-111111111111'
    await createSession({ chatKey: key.toString('hex') })
    mocks.topic.mockReturnValue({ name: 'Private chat', activeNodeId: 'node' })
    mocks.messages.mockReturnValue([
      { role: 'system', status: 'success', data: { parts: [{ type: 'text', text: 'system secret' }] } },
      {
        role: 'user',
        status: 'success',
        data: {
          parts: [
            { type: 'text', text: 'visible text' },
            { type: 'file', url: 'secret attachment' }
          ]
        }
      },
      {
        role: 'assistant',
        status: 'success',
        data: {
          parts: [
            { type: 'reasoning', text: 'private reasoning' },
            { type: 'text', text: 'visible answer' }
          ]
        }
      }
    ])
    mocks.confirm.mockResolvedValue({ response: 1 })
    mocks.importCopy.mockReturnValue('imported')
    let cloud: Record<string, string> | undefined
    let encrypted = ''
    let uploadCount = 0
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      if (String(url).includes('upload/drive')) {
        uploadCount++
        const multipart = String(init?.body)
        expect(multipart).not.toMatch(
          /Private chat|visible text|visible answer|system secret|secret attachment|private reasoning/
        )
        const sections = multipart.split('\r\n\r\n')
        const meta = JSON.parse(sections[1].split('\r\n')[0])
        encrypted = sections[2].split('\r\n')[0]
        cloud = {
          id: 'cloud-1',
          name: meta.name,
          description: meta.description,
          createdTime: '2026-12-25T00:00:00Z',
          size: String(Buffer.byteLength(encrypted)),
          md5Checksum: createHash('md5').update(encrypted).digest('hex')
        }
        expect(openChat(key, meta.name, encrypted).messages).toEqual([
          { role: 'user', text: 'visible text' },
          { role: 'assistant', text: 'visible answer' }
        ])
        return Response.json(cloud)
      }
      if (String(url).includes('alt=media')) return new Response(encrypted)
      return Response.json({ files: cloud ? [cloud] : [] })
    })
    expect(await googleChatPush(topicId)).toBe('uploaded')
    expect(await googleChatPush(topicId)).toBe('existing')
    expect(uploadCount).toBe(1)
    expect(await googleChatList()).toMatchObject([{ id: 'cloud-1', title: 'Private chat' }])
    expect(await googleChatPull('cloud-1')).toBe('imported')
    expect(mocks.importCopy).toHaveBeenCalledWith(expect.any(String), 'Private chat', [
      { role: 'user', text: 'visible text' },
      { role: 'assistant', text: 'visible answer' }
    ])
    encrypted += 'x'
    await expect(googleChatPull('cloud-1')).rejects.toThrow('expected size')
    expect(mocks.importCopy).toHaveBeenCalledTimes(1)
    await googleChatLock()
    expect((await googleStatus()).chatUnlocked).toBe(false)
    await expect(googleChatUnlock('wrong passphrase for this chat')).rejects.toThrow('Incorrect sync passphrase')
    expect((await googleStatus()).chatUnlocked).toBe(false)
  })
})
