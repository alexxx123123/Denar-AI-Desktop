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
  importCopy: vi.fn(),
  listTopics: vi.fn(),
  merge: vi.fn(),
  repair: vi.fn(),
  projects: vi.fn(() => []),
  importProject: vi.fn(),
  providers: vi.fn(() => []),
  keys: vi.fn(() => []),
  replaceKeys: vi.fn(),
  notify: vi.fn()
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
  topicService: {
    getById: mocks.topic,
    importDenarTextCopy: mocks.importCopy,
    listByCursor: mocks.listTopics,
    mergeDenarSyncedText: mocks.merge,
    applyDenarSyncMetadata: mocks.repair
  }
}))
vi.mock('@main/data/services/GroupService', () => ({
  groupService: { listByEntityType: mocks.projects, importDenarProject: mocks.importProject }
}))
vi.mock('@main/data/services/MessageService', () => ({ messageService: { getPathToNode: mocks.messages } }))
vi.mock('@main/data/services/ProviderService', () => ({
  providerService: { list: mocks.providers, getApiKeys: mocks.keys, replaceApiKeys: mocks.replaceKeys }
}))
vi.mock('@data/dataApiDataChange', () => ({ notifyDataApiDataChange: mocks.notify }))
import { openChat, sealChat, deriveChatKey, openSyncMeta, sealSyncMeta, autoChatIdentity } from '../chatSync'
import {
  googleSetAutoChat,
  googleVaultBackup,
  googleVaultRestore,
  googleAutoChatNow,
  googleChatPush,
  googleChatPull,
  googleChatList,
  googleChatUnlock,
  googleChatLock,
  googleChatLocal,
  googleBackup,
  googleConnect,
  googleSetAuto,
  googleSignOut,
  googleStatus,
  googleCheckFirebase,
  googleSnapshots,
  googleRestore,
  startGoogleAutoBackup,
  stopGoogleAutoBackup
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
  mocks.projects.mockReset().mockReturnValue([])
  mocks.repair.mockReset()
  mocks.providers.mockReset().mockReturnValue([])
  mocks.keys.mockReset().mockReturnValue([])
  mocks.replaceKeys.mockReset()
  mocks.notify.mockReset()
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(async () => {
  stopGoogleAutoBackup()
  vi.unstubAllGlobals()
  await rm(mocks.profile, { recursive: true, force: true })
})
describe('Denar Google profile snapshot safety', () => {
  it('starts disconnected and requires an account for backup', async () => {
    expect(await googleStatus()).toMatchObject({ email: null, auto: false, lastBackup: null, lastAutoFailure: null })
    await expect(googleBackup()).rejects.toThrow('Connect Google first')
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([
    { granted: true, bundled: false },
    { granted: false, bundled: false },
    { granted: true, bundled: true }
  ])('validates OAuth PKCE callback, Drive scope and bundled OAuth client: %o', async ({ granted, bundled }) => {
    const oldResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', { value: mocks.profile, configurable: true })
    let accountEmail = session.email
    try {
      const clientFile = path.join(mocks.profile, bundled ? 'denar-google-oauth.json' : 'oauth.json')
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
          expect((init?.body as URLSearchParams | undefined)?.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/)
          return Response.json({
            access_token: 'test',
            refresh_token: 'refresh',
            scope: granted ? 'https://www.googleapis.com/auth/drive.appdata' : 'openid email'
          })
        }
        if (String(url).includes('/drive/v3/files')) return Response.json({ files: [] })
        return Response.json({ email: accountEmail, email_verified: true, sub: accountEmail })
      })
      if (granted) {
        expect((await googleConnect()).email).toBe(session.email)
        await createSession({ subject: session.email, chatKey: 'a'.repeat(64), autoChat: true })
        accountEmail = 'other@example.com'
        await expect(googleConnect(true)).rejects.toThrow('Google account changed')
        expect(await googleStatus()).toMatchObject({ email: session.email, autoChat: true, chatUnlocked: true })
        accountEmail = session.email
        expect(await googleConnect(true)).toMatchObject({ email: session.email, autoChat: true, chatUnlocked: true })
        await googleSignOut()
        expect(await googleStatus()).toMatchObject({ email: null, configured: true })
        expect((await googleConnect()).email).toBe(session.email)
        expect(mocks.choose).toHaveBeenCalledTimes(bundled ? 0 : 1)
      } else {
        await expect(googleConnect()).rejects.toThrow('permission was not granted')
        expect((await googleStatus()).email).toBeNull()
      }
    } finally {
      if (oldResources) Object.defineProperty(process, 'resourcesPath', oldResources)
      else Reflect.deleteProperty(process, 'resourcesPath')
    }
  })
  it('keeps Firebase disabled with no bundled configuration and does not contact the cloud', async () => {
    await createSession()
    const oldResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', { value: mocks.profile, configurable: true })
    try {
      expect(await googleCheckFirebase()).toBe('not_configured')
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      if (oldResources) Object.defineProperty(process, 'resourcesPath', oldResources)
      else Reflect.deleteProperty(process, 'resourcesPath')
    }
  })
  it('does not connect Firebase with a different bundled Google client', async () => {
    await createSession()
    const oldResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', { value: mocks.profile, configurable: true })
    try {
      await writeFile(
        path.join(mocks.profile, 'denar-firebase.json'),
        JSON.stringify({
          projectId: 'denar-test',
          apiKey: 'AIza' + 'A'.repeat(35)
        })
      )
      await writeFile(
        path.join(mocks.profile, 'denar-google-oauth.json'),
        JSON.stringify({
          installed: { ...session.client, client_id: 'different.apps.googleusercontent.com' }
        })
      )
      expect(await googleCheckFirebase()).toBe('project_mismatch')
      expect(fetch).not.toHaveBeenCalled()
      expect((await googleStatus()).email).toBe(session.email)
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
      return Response.json({ files: cloud && !String(url).includes('denar-autochat-v2-') ? [cloud] : [] })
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

describe('optional credential vault', () => {
  it('requires confirmation, verifies the account and restores only empty matching providers', async () => {
    const key = randomBytes(32)
    const provider = {
      id: 'test-api',
      name: 'Test API',
      authType: 'api-key',
      endpointConfigs: { 'openai-responses': { baseUrl: 'https://api.example.com/v1' } },
      settings: {}
    }
    mocks.providers.mockReturnValue([provider] as never)
    mocks.keys.mockReturnValue([{ id: 'test', key: 'synthetic-secret', isEnabled: true }] as never)
    await createSession({ chatKey: key.toString('hex'), subject: 'test-subject' })
    let saved: { file: Record<string, string>; body: string } | undefined
    let account = session.email
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const target = String(url)
      if (target.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      if (target.includes('openidconnect.googleapis.com'))
        return Response.json({ email: account, email_verified: true, sub: 'test-subject' })
      if (target.includes('upload/drive')) {
        const parts = String(init?.body).split('\r\n\r\n')
        const meta = JSON.parse(parts[1].split('\r\n')[0])
        const body = parts[2].split('\r\n')[0]
        expect(String(init?.body)).not.toContain('synthetic-secret')
        expect(meta.name).toMatch(/^denar-api-vault-v1-/)
        const file = {
          id: 'vault',
          name: meta.name,
          description: meta.description,
          size: String(Buffer.byteLength(body)),
          md5Checksum: createHash('md5').update(body).digest('hex'),
          createdTime: new Date().toISOString()
        }
        saved = { file, body }
        return Response.json(file)
      }
      if (target.includes('alt=media')) return new Response(saved!.body)
      return Response.json({ files: saved ? [saved.file] : [] })
    })
    mocks.confirm.mockResolvedValue({ response: 0 })
    expect(await googleVaultBackup()).toMatchObject({ status: 'cancelled' })
    expect(saved).toBeUndefined()
    mocks.confirm.mockResolvedValue({ response: 1 })
    expect(await googleVaultBackup()).toMatchObject({ status: 'uploaded', keys: 1, providers: 1 })
    expect(saved).toBeDefined()
    expect(await googleVaultRestore()).toMatchObject({ status: 'restored', keys: 0, skipped: 1 })
    expect(mocks.replaceKeys).not.toHaveBeenCalled()
    mocks.keys.mockReturnValue([])
    const original = saved
    expect(await googleVaultBackup()).toMatchObject({ status: 'no_keys' })
    expect(saved).toBe(original)
    mocks.confirm.mockResolvedValue({ response: 0 })
    expect(await googleVaultRestore()).toMatchObject({ status: 'cancelled' })
    expect(mocks.replaceKeys).not.toHaveBeenCalled()
    mocks.confirm.mockResolvedValue({ response: 1 })
    expect(await googleVaultRestore()).toMatchObject({ status: 'restored', keys: 1 })
    expect(mocks.replaceKeys).toHaveBeenCalledWith('test-api', [
      expect.objectContaining({ key: 'synthetic-secret', isEnabled: true })
    ])
    account = 'different@example.com'
    await expect(googleVaultBackup()).rejects.toThrow('Google account changed')
  })
})

describe('automatic encrypted sync', () => {
  it('requires opt-in, transfers changed conversations only, imports on a second device and retries after offline failure', async () => {
    const key = await deriveChatKey(session.email, 'test passphrase is long')
    const origin = '11111111-1111-4111-8111-111111111111'
    const cloud = new Map<string, { file: Record<string, string>; body: string }>()
    let uploads = 0
    let downloads = 0
    let offline = false
    let local = [{ role: 'user', text: 'Hello' }]
    let topics = [{ id: origin, name: 'Private', activeNodeId: 'node' }]
    mocks.listTopics.mockImplementation(() => ({ items: topics, nextCursor: null }))
    mocks.messages.mockImplementation(() =>
      local.map((m) => ({
        role: m.role,
        status: m.role === 'assistant' ? 'paused' : 'success',
        data: { parts: [{ type: 'text', text: m.text }] }
      }))
    )
    mocks.merge.mockImplementation((data) => {
      local = data.messages
      topics = [{ id: data.origin, name: data.title, activeNodeId: 'node' }]
      return 'imported'
    })
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (offline) throw new Error('offline')
      const target = String(url)
      if (target.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      if (target.includes('upload/drive')) {
        uploads++
        const parts = String(init?.body).split('\r\n\r\n')
        const meta = JSON.parse(parts[1].split('\r\n')[0])
        const body = parts[2].split('\r\n')[0]
        expect(String(init?.body)).not.toContain('Private')
        expect(openChat(key, meta.name, body).messages).toEqual(local)
        const file = {
          id: 'cloud-' + uploads,
          name: meta.name,
          description: meta.description,
          createdTime: new Date(uploads * 1000).toISOString(),
          size: String(Buffer.byteLength(body)),
          md5Checksum: createHash('md5').update(body).digest('hex')
        }
        cloud.set(file.id, { file, body })
        return Response.json(file)
      }
      if (target.includes('alt=media')) {
        downloads++
        const id = new URL(target).pathname.split('/').at(-1)!
        return new Response(cloud.get(id)!.body)
      }
      const q = new URL(target).searchParams.get('q') ?? ''
      return Response.json({
        files: q.includes('denar-autochat-v2-') ? [...cloud.values()].reverse().map((value) => value.file) : []
      })
    })
    await createSession({ chatKey: key.toString('hex') })
    await googleAutoChatNow()
    expect(uploads).toBe(0)
    mocks.confirm.mockResolvedValue({ response: 0 })
    await googleSetAutoChat(true)
    expect((await googleStatus()).autoChat).toBe(false)
    mocks.confirm.mockResolvedValue({ response: 1 })
    await googleSetAutoChat(true)
    await googleAutoChatNow()
    await googleAutoChatNow()
    expect(uploads).toBe(1)
    expect(downloads).toBe(0)
    expect(await googleChatLocal()).toMatchObject([{ id: origin }])
    expect(await googleChatList()).toMatchObject([{ title: 'Private' }])
    expect((await googleStatus()).autoChatCounts).toMatchObject({
      uploaded: 0,
      cloudVersions: 1,
      unchanged: 1,
      scanned: 1
    })
    local.push({ role: 'assistant', text: 'World' })
    offline = true
    await expect(googleAutoChatNow()).rejects.toThrow('offline')
    expect((await googleStatus()).autoChatError).toBe(true)
    offline = false
    await googleAutoChatNow()
    expect(uploads).toBe(2)
    expect((await googleStatus()).autoChatCounts).toMatchObject({ uploaded: 1, cloudVersions: 2 })
    expect((await googleStatus()).autoChatError).toBe(false)
    // Reset only encrypted session/state to simulate a fresh device with no conversations.
    await createSession()
    topics = []
    local = []
    mocks.merge.mockClear()
    mocks.merge
      .mockImplementationOnce((data) => {
        local = data.messages
        topics = [{ id: data.origin, name: data.title, activeNodeId: 'node' }]
        return 'imported'
      })
      .mockImplementationOnce(() => 'existing')
    await expect(googleChatUnlock('a different test passphrase')).rejects.toThrow('Incorrect sync passphrase')
    await googleChatUnlock('test passphrase is long')
    await googleSetAutoChat(true)
    // Startup resumes previously enrolled sync without selecting a conversation.
    startGoogleAutoBackup()
    await vi.waitFor(async () => {
      const status = await googleStatus()
      expect(status.autoChatRunning).toBe(false)
      expect(status.autoChatCounts).toMatchObject({ received: 1, cloudVersions: 2 })
    })
    stopGoogleAutoBackup()
    expect(mocks.merge).toHaveBeenCalledTimes(2)
    expect(local).toEqual([
      { role: 'user', text: 'Hello' },
      { role: 'assistant', text: 'World' }
    ])
    expect(uploads).toBe(2)
    const previousDownloads = downloads
    await googleAutoChatNow()
    expect(downloads).toBe(previousDownloads)
    await googleChatLock()
    expect((await googleStatus()).autoChat).toBe(false)
  })
  it('backfills encrypted project metadata and original timestamps even for already seen chats', async () => {
    const key = randomBytes(32)
    const origin = '11111111-1111-4111-8111-111111111111'
    const projectId = '22222222-2222-4222-8222-222222222222'
    const data = { origin, title: 'Private', messages: [{ role: 'user' as const, text: 'Hello' }] }
    const chat = sealChat(key, data, true)
    const old = Date.parse('2026-12-24T00:00:00Z')
    const cloudTime = old + 1000
    const project = sealSyncMeta(key, { kind: 'project', id: projectId, name: 'Private project' })
    const meta = sealSyncMeta(key, {
      kind: 'topic',
      origin,
      version: autoChatIdentity(key, data),
      createdAt: old,
      lastActivityAt: old,
      projectId
    })
    function file(object: typeof chat) {
      return {
        id: createHash('sha256').update(object.name).digest('hex'),
        name: object.name,
        description: object.description,
        createdTime: new Date(cloudTime).toISOString(),
        size: String(Buffer.byteLength(object.body)),
        md5Checksum: createHash('md5').update(object.body).digest('hex')
      }
    }
    let topic = {
      id: origin,
      name: data.title,
      activeNodeId: 'node',
      createdAt: new Date(cloudTime + 10000).toISOString(),
      lastActivityAt: new Date(cloudTime + 10000).toISOString(),
      groupId: undefined as string | undefined
    }
    mocks.listTopics.mockImplementation(() => ({ items: [topic], nextCursor: null }))
    mocks.topic.mockImplementation(() => topic)
    mocks.messages.mockReturnValue([
      { role: 'user', status: 'success', data: { parts: [{ type: 'text', text: 'Hello' }] } }
    ])
    mocks.repair.mockClear().mockImplementation((_snapshot, dates, id) => {
      topic = {
        ...topic,
        createdAt: new Date(dates.createdAt).toISOString(),
        lastActivityAt: new Date(dates.lastActivityAt).toISOString(),
        groupId: id ?? topic.groupId
      }
      return true
    })
    mocks.importProject.mockClear()
    mocks.projects.mockReturnValue([])
    await createSession({
      chatKey: key.toString('hex'),
      autoChat: true,
      autoChatSeen: { [chat.name]: file(chat).md5Checksum }
    })
    vi.mocked(fetch).mockImplementation(async (url) => {
      const target = String(url)
      if (target.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      const q = new URL(target).searchParams.get('q') ?? ''
      return Response.json({
        files: q.includes('denar-sync-meta-v1-')
          ? [file(project), file(meta)]
          : q.includes('denar-autochat-v2-')
            ? [file(chat)]
            : []
      })
    })
    await googleAutoChatNow()
    expect(mocks.importProject).toHaveBeenCalledWith(projectId, 'Private project')
    expect(mocks.repair).toHaveBeenCalledWith(
      expect.objectContaining({ id: origin }),
      expect.objectContaining({ createdAt: old }),
      projectId
    )
    expect(topic.groupId).toBe(projectId)
    expect(openSyncMeta(key, meta.name, meta.body)).toMatchObject({ projectId })
    await googleAutoChatNow()
    expect(mocks.importProject).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('upload/drive'))).toBe(false)
  })
  it('refuses a corrupt remote version before publishing local data', async () => {
    const key = randomBytes(32)
    const sealed = sealChat(
      key,
      { origin: '11111111-1111-4111-8111-111111111111', title: 'Private', messages: [{ role: 'user', text: 'Hello' }] },
      true
    )
    await createSession({ chatKey: key.toString('hex'), autoChat: true })
    mocks.merge.mockClear()
    vi.mocked(fetch).mockImplementation(async (url) => {
      const target = String(url)
      if (target.includes('oauth2.googleapis.com')) return Response.json({ access_token: 'test' })
      if (target.includes('alt=media')) return new Response('bad')
      return Response.json({
        files: target.includes('denar-autochat-v2-')
          ? [
              {
                id: 'cloud-1',
                name: sealed.name,
                description: sealed.description,
                createdTime: '2026-12-27T00:00:00Z',
                size: String(Buffer.byteLength(sealed.body)),
                md5Checksum: createHash('md5').update(sealed.body).digest('hex')
              }
            ]
          : []
      })
    })
    await expect(googleAutoChatNow()).rejects.toThrow('checksum mismatch')
    expect(mocks.merge).not.toHaveBeenCalled()
    expect((await googleStatus()).autoChatError).toBe(true)
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('upload/drive'))).toBe(false)
  })
})
