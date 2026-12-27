import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { dialog, safeStorage, shell } from 'electron'
import * as z from 'zod'

import { application } from '@application'
import { checkDenarFirebase, type DenarFirebaseStatus } from '@shared/utils/denarFirebase'

import {
  AUTO_CHAT_PREFIX,
  autoChatNameSchema,
  autoChatIdentity,
  visibleChatText,
  CHAT_LIMIT,
  CHAT_PREFIX,
  chatNameSchema,
  copyId,
  deriveChatKey,
  openChat,
  openTitle,
  sealChat,
  type ChatPayload,
  SYNC_META_PREFIX,
  syncMetaNameSchema,
  syncMetaIdentity,
  sealSyncMeta,
  openSyncMeta,
  type SyncMeta,
  type TopicSyncMeta,
  VAULT_PREFIX,
  VAULT_DESCRIPTION,
  vaultNameSchema,
  sealCredentialVault,
  openCredentialVault
} from './chatSync'
import { collectCredentials, credentialRestorePlan, restoreCredentials } from './credentialVault'
import { configuredFirebase } from './firebaseConfig'

const clientSchema = z.object({
  client_id: z.string().regex(/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/),
  client_secret: z.string().min(1).max(512)
})
const sessionSchema = z.object({
  client: clientSchema,
  refresh: z.string().min(1),
  email: z.string().email(),
  subject: z.string().min(1).optional(),
  auto: z.boolean().default(false),
  lastBackup: z.string().optional(),
  lastAutoFailure: z.string().optional(),
  name: z.string().max(200).optional(),
  avatar: z.string().max(400000).optional(),
  lastVerifiedAt: z.string().optional(),
  chatKey: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  lastChatSync: z.string().optional(),
  autoChat: z.boolean().optional(),
  autoChatSeen: z.record(autoChatNameSchema, z.string().regex(/^[a-f0-9]{32}$/i)).optional(),
  syncMetaSeen: z.array(syncMetaNameSchema).max(5000).optional(),
  autoChatOrigins: z.array(z.uuid()).max(10000).optional(),
  autoChatNewest: z.record(z.uuid(), z.number().int().nonnegative()).optional(),
  autoChatLast: z.string().optional(),
  autoChatError: z.boolean().optional(),
  autoChatCounts: z
    .object({
      uploaded: z.number().int().nonnegative(),
      received: z.number().int().nonnegative(),
      conflicts: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
      scanned: z.number().int().nonnegative().default(0),
      unchanged: z.number().int().nonnegative().default(0),
      deferred: z.number().int().nonnegative().default(0),
      cloudVersions: z.number().int().nonnegative().default(0),
      remaining: z.boolean()
    })
    .optional()
})
type Session = z.infer<typeof sessionSchema>
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  scope: z.string().optional()
})
const snapshotSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/),
  name: z.string(),
  createdTime: z.string(),
  size: z.string().regex(/^\d+$/),
  md5Checksum: z.string().regex(/^[a-f0-9]{32}$/i)
})
const snapshotListSchema = z.object({ files: z.array(snapshotSchema), nextPageToken: z.string().optional() })
const DRIVE = 'https://www.googleapis.com/drive/v3'
const SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.appdata'
const PREFIX = 'denar-profile-'
const LIMIT = 10 * 1024 ** 3
let busy = false
let timer: ReturnType<typeof setInterval> | undefined
let chatTimer: ReturnType<typeof setInterval> | undefined
let autoChatRunning = false

function sessionPath() {
  // Root-level file deliberately excluded from portable backup resources.
  return application.getPath('app.userdata', 'denar-google-session.bin')
}
async function loadSession(): Promise<Session | null> {
  try {
    return sessionSchema.parse(JSON.parse(safeStorage.decryptString(await readFile(sessionPath()))))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error('Google session cannot be read on this device. Sign out and reconnect.')
  }
}
async function saveEncrypted(target: string, value: unknown) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable.')
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
    throw new Error('Secure credential storage is unavailable.')
  }
  await mkdir(path.dirname(target), { recursive: true })
  const temp = target + '.' + randomUUID()
  try {
    await writeFile(temp, safeStorage.encryptString(JSON.stringify(value)), { mode: 0o600, flag: 'wx' })
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true })
  }
}
async function saveSession(session: Session) {
  await saveEncrypted(sessionPath(), session)
}
function clientPath() {
  return application.getPath('app.userdata', 'denar-google-client.bin')
}
async function configuredClient() {
  try {
    return clientSchema.parse(JSON.parse(safeStorage.decryptString(await readFile(clientPath()))))
  } catch {
    /* no usable local config */
  }
  return bundledClient()
}
async function bundledClient() {
  try {
    if (!process.resourcesPath) return null
    const file = path.join(process.resourcesPath, 'denar-google-oauth.json')
    if ((await stat(file)).size > 64 * 1024) return null
    return clientSchema.parse(JSON.parse(await readFile(file, 'utf8')).installed)
  } catch {
    return null
  }
}
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  if (busy) throw new Error('Another Google Drive operation is in progress.')
  busy = true
  try {
    return await fn()
  } finally {
    busy = false
  }
}
async function checkedFetch(url: string, init: RequestInit = {}, timeout = 30000) {
  const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  if (!res.ok) throw new Error('Google request failed (HTTP ' + res.status + ').')
  return res
}
async function token(client: z.infer<typeof clientSchema>, fields: Record<string, string>) {
  const res = await checkedFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ ...client, ...fields })
  })
  return tokenSchema.parse(await res.json())
}
async function accessToken(session: Session) {
  try {
    return (await token(session.client, { grant_type: 'refresh_token', refresh_token: session.refresh })).access_token
  } catch (error) {
    if (error instanceof Error && error.message.includes('HTTP 400'))
      throw new Error('Google session needs reauthorization. Use Reconnect without losing sync key.')
    throw error
  }
}
async function readAccount(access: string) {
  const user = z
    .object({
      email: z.string().email(),
      email_verified: z.literal(true),
      sub: z.string().min(1).optional(),
      name: z.string().max(200).optional(),
      picture: z.string().max(2048).optional()
    })
    .parse(
      await (
        await checkedFetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: 'Bearer ' + access }
        })
      ).json()
    )
  let avatar: string | undefined
  if (user.picture) {
    try {
      const url = new URL(user.picture)
      if (
        url.protocol === 'https:' &&
        /^lh[0-9]+\.googleusercontent\.com$/.test(url.hostname) &&
        !url.username &&
        !url.password &&
        !url.port
      ) {
        const response = await checkedFetch(url.toString(), {}, 10000)
        const mime = response.headers.get('content-type')?.split(';')[0]
        if (mime && ['image/jpeg', 'image/png', 'image/webp'].includes(mime) && response.body) {
          const chunks: Buffer[] = []
          let bytes = 0
          for await (const chunk of Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)) {
            bytes += chunk.length
            if (bytes > 256 * 1024) throw new Error('Avatar too large')
            chunks.push(Buffer.from(chunk))
          }
          avatar = 'data:' + mime + ';base64,' + Buffer.concat(chunks).toString('base64')
        }
      }
    } catch {
      /* A photograph must not prevent sign-in. */
    }
  }
  return { email: user.email, subject: user.sub, name: user.name, avatar, lastVerifiedAt: new Date().toISOString() }
}
async function readClient() {
  const configured = await configuredClient()
  if (configured) return configured
  const result = await dialog.showOpenDialog({
    title: 'Choose Denar Google desktop OAuth client JSON',
    properties: ['openFile'],
    filters: [{ name: 'Google OAuth JSON', extensions: ['json'] }]
  })
  if (result.canceled || !result.filePaths[0]) throw new Error('Google sign-in cancelled.')
  if ((await stat(result.filePaths[0])).size > 64 * 1024) throw new Error('Invalid Google OAuth client file.')
  return clientSchema.parse(JSON.parse(await readFile(result.filePaths[0], 'utf8')).installed)
}

export async function googleConnect(reconnect = false) {
  return exclusive(async () => {
    const previous = await loadSession()
    if (previous && !reconnect) throw new Error('Sign out before connecting another account.')
    if (reconnect && !previous) throw new Error('Connect Google first.')
    if (
      !safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
    )
      throw new Error('Secure credential storage is unavailable.')
    const client = previous?.client ?? (await readClient())
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    let resolveCode!: (code: string) => void
    let rejectCode!: (error: Error) => void
    const code = new Promise<string>((resolve, reject) => {
      resolveCode = resolve
      rejectCode = reject
    })
    // Attach rejection handler immediately, including browser-open failure paths.
    void code.catch(() => undefined)
    const server = createServer((req, res) => {
      let url: URL
      try {
        url = new URL(req.url ?? '/', 'http://127.0.0.1')
      } catch {
        res.writeHead(400).end('Invalid callback.')
        return
      }
      if (req.method !== 'GET' || url.pathname !== '/oauth/callback' || url.searchParams.get('state') !== state) {
        res.writeHead(400).end('Invalid sign-in callback.')
        return
      }
      const received = url.searchParams.get('code')
      if (!received || url.searchParams.has('error')) {
        res.writeHead(400).end('Google sign-in canceled.')
        rejectCode(new Error('Google authorization denied.'))
        return
      }
      res
        .writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end('Denar AI: sign-in received. Return to the app.')
      resolveCode(received)
    })
    const timeout = setTimeout(() => rejectCode(new Error('Google sign-in timed out.')), 180000)
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Google callback unavailable.')
      const redirect = 'http://127.0.0.1:' + address.port + '/oauth/callback'
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      auth.search = new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPE,
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent select_account'
      }).toString()
      await shell.openExternal(auth.toString())
      const result = await token(client, {
        grant_type: 'authorization_code',
        code: await code,
        redirect_uri: redirect,
        code_verifier: verifier
      })
      if (!result.scope?.split(/\s+/).includes('https://www.googleapis.com/auth/drive.appdata')) {
        throw new Error('Google Drive permission was not granted. Sign in again and allow Denar app-data access.')
      }
      if (!result.refresh_token) throw new Error('Google did not provide an offline session. Reconnect.')
      const user = await readAccount(result.access_token)
      if (previous) {
        if (
          user.email.toLowerCase() !== previous.email.toLowerCase() ||
          (previous.subject && user.subject !== previous.subject)
        )
          throw new Error('Google account changed. Reconnect using the original account.')
        // Prove the recovered session can still authenticate the existing encrypted cloud data.
        if (previous.chatKey) {
          const key = chatKey(previous)
          verifiedTitles(key, await listChatFiles(result.access_token))
          verifiedTitles(key, await listChatFiles(result.access_token, true))
        }
      }
      await saveSession({ ...previous, auto: previous?.auto ?? false, client, refresh: result.refresh_token, ...user })
      await saveEncrypted(clientPath(), client)
      return googleStatus()
    } finally {
      clearTimeout(timeout)
      server.closeAllConnections()
      server.close()
    }
  })
}
export async function googleStatus() {
  const session = await loadSession()
  return {
    email: session?.email ?? null,
    auto: session?.auto ?? false,
    lastBackup: session?.lastBackup ?? null,
    lastAutoFailure: session?.lastAutoFailure ?? null,
    configured: !!session || !!(await configuredClient()),
    name: session?.name ?? null,
    avatar: session?.avatar ?? null,
    lastVerifiedAt: session?.lastVerifiedAt ?? null,
    chatUnlocked: !!session?.chatKey,
    lastChatSync: session?.lastChatSync ?? null,
    autoChat: !!session?.autoChat && !!session?.chatKey,
    autoChatRunning,
    autoChatLast: session?.autoChatLast ?? null,
    autoChatError: session?.autoChatError ?? false,
    autoChatCounts: session?.autoChatCounts ?? null
  }
}
export async function googleCheckFirebase(): Promise<DenarFirebaseStatus> {
  return exclusive(async () => {
    const config = await configuredFirebase()
    if (!config) return 'not_configured'
    const session = await loadSession()
    if (!session) return 'not_connected'
    const client = await bundledClient()
    if (!client || client.client_id !== session.client.client_id) return 'project_mismatch'
    let access: string
    try {
      access = await accessToken(session)
    } catch {
      return 'google_error'
    }
    return checkDenarFirebase(config, access, session.email)
  })
}
export async function googleSignOut() {
  return exclusive(async () => {
    // Preserve only the public desktop client, not account refresh tokens or sync keys.
    try {
      const session = await loadSession()
      if (session) await saveEncrypted(clientPath(), session.client)
    } catch {
      /* A corrupt session must not prevent local sign-out. */
    }
    await rm(sessionPath(), { force: true })
  })
}
export async function googleForgetClient() {
  return exclusive(async () => {
    if (await loadSession()) throw new Error('Sign out first.')
    await rm(clientPath(), { force: true })
  })
}
export async function googleRefreshConnection() {
  return exclusive(async () => {
    const session = await requireSession()
    const user = await readAccount(await accessToken(session))
    if (
      user.email.toLowerCase() !== session.email.toLowerCase() ||
      (session.subject && user.subject !== session.subject)
    )
      throw new Error('Google account changed. Sign in again.')
    await saveSession({ ...session, ...user, name: user.name ?? session.name, avatar: user.avatar ?? session.avatar })
    return googleStatus()
  })
}
async function requireSession() {
  const session = await loadSession()
  if (!session) throw new Error('Connect Google first.')
  return session
}
async function listSnapshots(access: string) {
  const url = new URL(DRIVE + '/files')
  url.search = new URLSearchParams({
    spaces: 'appDataFolder',
    q: "name contains '" + PREFIX + "' and trashed = false",
    fields: 'nextPageToken,files(id,name,createdTime,size,md5Checksum)',
    orderBy: 'createdTime desc',
    pageSize: '100'
  }).toString()
  const snapshots: z.infer<typeof snapshotSchema>[] = []
  const seen = new Set<string>()
  let pageToken: string | undefined
  for (let page = 0; page < 100; page++) {
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const data = snapshotListSchema.parse(
      await (
        await checkedFetch(url.toString(), {
          headers: { Authorization: 'Bearer ' + access }
        })
      ).json()
    )
    snapshots.push(...data.files.filter((f) => /^denar-profile-[a-zA-Z0-9-]+\.zip$/.test(f.name)))
    if (!data.nextPageToken)
      return [...new Map(snapshots.map((f) => [f.id, f])).values()].sort(
        (a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime)
      )
    if (seen.has(data.nextPageToken)) throw new Error('Google Drive returned a repeated snapshot page.')
    seen.add(data.nextPageToken)
    pageToken = data.nextPageToken
  }
  throw new Error('Too many Google Drive snapshot pages.')
}
export async function googleSnapshots() {
  return exclusive(async () => listSnapshots(await accessToken(await requireSession())))
}
async function uploadSnapshot(session: Session) {
  const access = await accessToken(session)
  const temp = await mkdtemp(path.join(tmpdir(), 'denar-drive-'))
  const hold = application.preventQuit('Denar Google Drive backup')
  try {
    const name = PREFIX + new Date().toISOString().replace(/[^0-9]/g, '') + '-' + randomUUID() + '.zip'
    const { legacyBackupManager } = await import('../LegacyBackupManager')
    const file = await legacyBackupManager.backup(null, name, temp, false)
    const size = (await stat(file)).size
    if (size <= 0 || size > LIMIT) throw new Error('Backup exceeds the supported cloud snapshot size.')
    const hash = createHash('md5')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    const md5 = hash.digest('hex')
    const initiation = await checkedFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,createdTime,size,md5Checksum',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + access,
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': 'application/zip',
          'X-Upload-Content-Length': String(size)
        },
        body: JSON.stringify({ name, parents: ['appDataFolder'], mimeType: 'application/zip' })
      }
    )
    const location = new URL(initiation.headers.get('location') ?? '')
    if (
      location.protocol !== 'https:' ||
      location.hostname !== 'www.googleapis.com' ||
      !location.pathname.startsWith('/upload/drive/v3/files')
    )
      throw new Error('Google returned an invalid upload session.')
    const input = createReadStream(file)
    try {
      const options = {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + access,
          'Content-Type': 'application/zip',
          'Content-Length': String(size)
        },
        body: Readable.toWeb(input) as unknown as BodyInit,
        duplex: 'half'
      } as RequestInit
      const uploaded = snapshotSchema.parse(await (await checkedFetch(location.toString(), options, 1800000)).json())
      if (Number(uploaded.size) !== size || uploaded.md5Checksum.toLowerCase() !== md5) {
        throw new Error('Google snapshot checksum verification failed.')
      }
      await saveSession({ ...session, lastBackup: new Date().toISOString(), lastAutoFailure: undefined })
      return uploaded
    } finally {
      input.destroy()
    }
  } finally {
    try {
      await rm(temp, { recursive: true, force: true })
    } finally {
      hold.dispose()
    }
  }
}
export async function googleBackup() {
  return exclusive(async () => {
    const session = await requireSession()
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: 'Back up Denar profile to Google Drive',
      message: 'Upload a full profile snapshot to ' + session.email + '?',
      detail:
        'The backup may contain chats, attachments, settings and API credentials. It is protected by Google account access, not end-to-end encryption. Older snapshots are kept and count against your Drive quota.',
      buttons: ['Cancel', 'Back up'],
      defaultId: 0,
      cancelId: 0
    })
    if (confirmation.response !== 1) throw new Error('Backup canceled.')
    return uploadSnapshot(session)
  })
}
export async function googleSetAuto(enabled: boolean) {
  return exclusive(async () => {
    const session = await requireSession()
    if (enabled && !session.lastBackup) throw new Error('Create a successful manual backup first.')
    await saveSession({ ...session, auto: enabled })
  })
}
export function startGoogleAutoBackup() {
  if (timer) return
  timer = setInterval(
    () => {
      if (busy) return
      void exclusive(async () => {
        const session = await loadSession()
        if (!session?.auto || !session.lastBackup || Date.now() - Date.parse(session.lastBackup) < 6 * 60 * 60 * 1000)
          return
        try {
          await uploadSnapshot(session)
        } catch {
          await saveSession({ ...session, lastAutoFailure: new Date().toISOString() })
        }
      }).catch(() => {
        /* Retry next interval; never interrupt chat or discard prior versions. */
      })
    },
    15 * 60 * 1000
  )
  timer.unref()
  chatTimer = setInterval(backgroundChatSync, 60000)
  chatTimer.unref()
  backgroundChatSync()
}
export function stopGoogleAutoBackup() {
  if (timer) clearInterval(timer)
  timer = undefined
  if (chatTimer) clearInterval(chatTimer)
  chatTimer = undefined
}
export async function googleRestore(id: string) {
  return exclusive(async () => {
    const session = await requireSession()
    const access = await accessToken(session)
    const selected = (await listSnapshots(access)).find((item) => item.id === id)
    if (!selected || Number(selected.size) <= 0 || Number(selected.size) > LIMIT)
      throw new Error('Snapshot not found or too large.')
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: 'Restore Denar profile',
      message: 'Restore this Google Drive snapshot?',
      detail:
        'Denar will save a local safety backup in your profile’s denar-recovery folder before replacing the local profile and restarting. This does not merge conversations.',
      buttons: ['Cancel', 'Restore and restart'],
      defaultId: 0,
      cancelId: 0
    })
    if (confirmation.response !== 1) return
    const temp = await mkdtemp(path.join(tmpdir(), 'denar-restore-'))
    try {
      const file = path.join(temp, 'snapshot.zip')
      const response = await checkedFetch(
        DRIVE + '/files/' + encodeURIComponent(id) + '?alt=media',
        { headers: { Authorization: 'Bearer ' + access } },
        1800000
      )
      if (!response.body) throw new Error('Google returned an empty snapshot.')
      const input = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
      const hash = createHash('md5')
      let count = 0
      input.on('data', (chunk: Buffer) => {
        count += chunk.length
        if (count > Number(selected.size)) input.destroy(new Error('Snapshot exceeds expected size.'))
        hash.update(chunk)
      })
      await pipeline(input, createWriteStream(file, { flags: 'wx', mode: 0o600 }))
      if (count !== Number(selected.size) || hash.digest('hex') !== selected.md5Checksum.toLowerCase()) {
        throw new Error('Snapshot checksum verification failed.')
      }
      const { legacyBackupManager } = await import('../LegacyBackupManager')
      const recoveryDir = application.getPath('app.userdata', 'denar-recovery')
      await mkdir(recoveryDir, { recursive: true })
      const recoveryName = 'before-google-restore-' + randomUUID() + '.zip'
      // Never replace local data unless a recoverable local snapshot has been created first.
      await legacyBackupManager.backup(null, recoveryName, recoveryDir, false)
      await legacyBackupManager.restore(null as unknown as Electron.IpcMainInvokeEvent, file)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
}

const chatFileSchema = snapshotSchema.extend({ name: chatNameSchema, description: z.string().max(4000) })
type ChatFile = z.infer<typeof chatFileSchema>
const autoChatFileSchema = snapshotSchema.extend({ name: autoChatNameSchema, description: z.string().max(4000) })
const syncMetaFileSchema = snapshotSchema.extend({ name: syncMetaNameSchema, description: z.string().max(4000) })
const vaultFileSchema = snapshotSchema.extend({ name: vaultNameSchema, description: z.literal(VAULT_DESCRIPTION) })
type ChatFileMode = boolean | 'metadata' | 'vault'
function fileSchema(mode: ChatFileMode) {
  return mode === 'vault'
    ? vaultFileSchema
    : mode === 'metadata'
      ? syncMetaFileSchema
      : mode
        ? autoChatFileSchema
        : chatFileSchema
}
async function listChatFiles(access: string, automatic: ChatFileMode = false) {
  const url = new URL(DRIVE + '/files')
  url.search = new URLSearchParams({
    spaces: 'appDataFolder',
    q:
      "name contains '" +
      (automatic === 'vault'
        ? VAULT_PREFIX
        : automatic === 'metadata'
          ? SYNC_META_PREFIX
          : automatic
            ? AUTO_CHAT_PREFIX
            : CHAT_PREFIX) +
      "' and trashed = false",
    fields: 'nextPageToken,files(id,name,createdTime,size,md5Checksum,description)',
    orderBy: 'createdTime desc',
    pageSize: '100'
  }).toString()
  const result = new Map<string, ChatFile>()
  const tokens = new Set<string>()
  for (let page = 0; page < 50; page++) {
    const data = z
      .object({ files: z.array(fileSchema(automatic)), nextPageToken: z.string().optional() })
      .parse(await (await checkedFetch(url.toString(), { headers: { Authorization: 'Bearer ' + access } })).json())
    for (const file of data.files) if (!result.has(file.name)) result.set(file.name, file)
    if (!data.nextPageToken) return [...result.values()]
    if (tokens.has(data.nextPageToken)) break
    tokens.add(data.nextPageToken)
    url.searchParams.set('pageToken', data.nextPageToken)
  }
  throw new Error('Conversation list is too large or incomplete.')
}
async function readSyncMetadata(access: string, key: Buffer) {
  return (await listChatFiles(access, 'metadata')).map((file) => {
    // The small authenticated record is also the complete file body.
    if (
      Number(file.size) !== Buffer.byteLength(file.description) ||
      createHash('md5').update(file.description).digest('hex') !== file.md5Checksum.toLowerCase()
    )
      throw new Error('Sync metadata checksum mismatch.')
    return { file, data: openSyncMeta(key, file.name, file.description) }
  })
}
function chatKey(session: Session) {
  if (!session.chatKey) throw new Error('Unlock encrypted chat sync first.')
  return Buffer.from(session.chatKey, 'hex')
}
function verifiedTitles(key: Buffer, files: ChatFile[]) {
  try {
    return files.map((file) => ({
      id: file.id,
      title: openTitle(key, file.name, file.description),
      createdTime: file.createdTime,
      size: file.size,
      version: file.name.slice(-17, -5)
    }))
  } catch {
    throw new Error('Incorrect sync passphrase or damaged cloud conversation metadata.')
  }
}
export async function googleChatUnlock(passphrase: string) {
  return exclusive(async () => {
    const session = await requireSession()
    const key = await deriveChatKey(session.email, passphrase)
    const access = await accessToken(session)
    verifiedTitles(key, await listChatFiles(access))
    verifiedTitles(key, await listChatFiles(access, true))
    await readSyncMetadata(access, key)
    await saveSession({ ...session, chatKey: key.toString('hex') })
  })
}
export async function googleChatLock() {
  return exclusive(async () => {
    const session = await requireSession()
    await saveSession({ ...session, chatKey: undefined, autoChat: false })
  })
}
export async function googleChatLocal() {
  chatKey(await requireSession())
  const { topicService } = await import('@main/data/services/TopicService')
  const { items } = topicService.listByCursor({ limit: 200, sortBy: 'lastActivityAt', sortOrder: 'desc' })
  return items
    .filter((topic) => topic.activeNodeId)
    .map((topic) => ({ id: topic.id, title: topic.name || 'Untitled chat' }))
}
export async function googleChatList() {
  return exclusive(async () => {
    const session = await requireSession()
    const access = await accessToken(session)
    return verifiedTitles(chatKey(session), [...(await listChatFiles(access, true)), ...(await listChatFiles(access))])
  })
}
export async function googleChatPush(topicId: string) {
  return exclusive(async () => {
    const session = await requireSession()
    const key = chatKey(session)
    const { topicService } = await import('@main/data/services/TopicService')
    const { messageService } = await import('@main/data/services/MessageService')
    const topic = topicService.getById(topicId)
    if (!topic.activeNodeId) throw new Error('This conversation has no messages.')
    const messages: ChatPayload['messages'] = []
    for (const message of messageService.getPathToNode(topic.activeNodeId)) {
      if (message.status === 'pending') throw new Error('Wait for the conversation to finish.')
      if (message.role !== 'user' && message.role !== 'assistant') continue
      const text = (message.data.parts ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
      if (text.trim()) messages.push({ role: message.role, text })
    }
    if (!messages.length) throw new Error('This conversation has no text to sync.')
    const sealed = sealChat(key, { origin: topicId, title: (topic.name || 'Untitled chat').slice(0, 255), messages })
    const confirmation = await dialog.showMessageBox({
      type: 'question',
      title: 'Sync Denar conversation',
      message: 'Upload an encrypted text copy to ' + session.email + '?',
      detail:
        'Only the active conversation path and visible user/assistant text are included. No attachments, tools or settings. Other versions are preserved.',
      buttons: ['Cancel', 'Upload copy'],
      defaultId: 0,
      cancelId: 0
    })
    if (confirmation.response !== 1) return 'cancelled' as const
    const access = await accessToken(session)
    const files = await listChatFiles(access)
    verifiedTitles(key, files)
    if (files.some((file) => file.name === sealed.name)) return 'existing' as const
    await uploadChat(access, sealed)
    await saveSession({ ...session, lastChatSync: new Date().toISOString() })
    return 'uploaded' as const
  })
}
export async function googleChatPull(id: string) {
  return exclusive(async () => {
    const session = await requireSession()
    const key = chatKey(session)
    const access = await accessToken(session)
    const file = [...(await listChatFiles(access)), ...(await listChatFiles(access, true))].find(
      (file) => file.id === id
    )
    if (!file) throw new Error('Conversation not found or too large.')
    const data = await downloadChat(access, key, file)
    const confirmation = await dialog.showMessageBox({
      type: 'question',
      title: 'Import Denar conversation',
      message: 'Import this encrypted text copy?',
      detail:
        'A separate conversation will be created. Existing local chats, including conflicting versions, will not be overwritten.',
      buttons: ['Cancel', 'Import copy'],
      defaultId: 0,
      cancelId: 0
    })
    if (confirmation.response !== 1) return 'cancelled' as const
    const { topicService } = await import('@main/data/services/TopicService')
    await import('@main/data/services/MessageService')
    const result = topicService.importDenarTextCopy(copyId(file.name), data.title, data.messages)
    await saveSession({ ...session, lastChatSync: new Date().toISOString() })
    return result
  })
}

async function uploadChat(access: string, sealed: ReturnType<typeof sealChat>, automatic: ChatFileMode = false) {
  const boundary = 'denar_' + randomUUID()
  const meta = JSON.stringify({
    name: sealed.name,
    description: sealed.description,
    parents: ['appDataFolder'],
    mimeType: 'application/json'
  })
  const body =
    '--' +
    boundary +
    '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    meta +
    '\r\n--' +
    boundary +
    '\r\nContent-Type: application/json\r\n\r\n' +
    sealed.body +
    '\r\n--' +
    boundary +
    '--\r\n'
  const uploaded = fileSchema(automatic).parse(
    await (
      await checkedFetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,size,md5Checksum,description',
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'multipart/related; boundary=' + boundary },
          body
        },
        120000
      )
    ).json()
  )
  if (
    uploaded.name !== sealed.name ||
    uploaded.description !== sealed.description ||
    Number(uploaded.size) !== Buffer.byteLength(sealed.body) ||
    uploaded.md5Checksum.toLowerCase() !== createHash('md5').update(sealed.body).digest('hex')
  )
    throw new Error('Cloud conversation upload verification failed.')
  return uploaded
}

async function downloadVerifiedRecord(access: string, file: ChatFile) {
  if (Number(file.size) > CHAT_LIMIT) throw new Error('Conversation not found or too large.')
  const response = await checkedFetch(
    DRIVE + '/files/' + encodeURIComponent(file.id) + '?alt=media',
    { headers: { Authorization: 'Bearer ' + access } },
    120000
  )
  if (!response.body) throw new Error('Empty cloud conversation.')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)) {
    size += chunk.length
    if (size > CHAT_LIMIT || size > Number(file.size)) throw new Error('Cloud conversation exceeds expected size.')
    chunks.push(Buffer.from(chunk))
  }
  const body = Buffer.concat(chunks)
  if (size !== Number(file.size) || createHash('md5').update(body).digest('hex') !== file.md5Checksum.toLowerCase())
    throw new Error('Cloud conversation checksum mismatch.')
  return body.toString('utf8')
}

async function downloadChat(access: string, key: Buffer, file: ChatFile) {
  const data = openChat(key, file.name, await downloadVerifiedRecord(access, file))
  if (data.title !== openTitle(key, file.name, file.description)) throw new Error('Cloud conversation title mismatch.')
  return data
}

// The credential vault is never part of automatic chat sync.
async function verifiedVaultAccount(session: Session) {
  const access = await accessToken(session)
  const current = await readAccount(access)
  if (
    current.email.toLowerCase() !== session.email.toLowerCase() ||
    (session.subject && current.subject !== session.subject)
  )
    throw new Error('Google account changed. Reconnect before transferring API keys.')
  return access
}
async function localCredentialAccess() {
  const { providerService } = await import('@main/data/services/ProviderService')
  return {
    list: () => providerService.list({}),
    getKeys: (id: string) => providerService.getApiKeys(id),
    replaceKeys: (id: string, keys: Parameters<typeof providerService.replaceApiKeys>[1]) =>
      providerService.replaceApiKeys(id, keys)
  }
}
export async function googleVaultBackup() {
  return exclusive(async () => {
    const session = await requireSession()
    const key = chatKey(session)
    try {
      const access = await verifiedVaultAccount(session)
      const local = await localCredentialAccess()
      const initial = collectCredentials(local)
      const count = initial.vault.providers.reduce((n, p) => n + p.keys.length, 0)
      if (!count) return { status: 'no_keys' as const, providers: 0, keys: 0, skipped: initial.skipped }
      const confirmation = await dialog.showMessageBox({
        type: 'warning',
        title: 'Back up API keys to Google?',
        message: 'Encrypt ' + count + ' API key(s) for ' + session.email + '?',
        detail:
          'Only enabled, compatible API keys are included, never OAuth tokens. Your existing sync passphrase protects the separate vault. Anyone with both the encrypted vault and passphrase can recover these keys and potentially spend your provider credits. Older encrypted backups remain in Drive.',
        buttons: ['Cancel', 'Back up encrypted keys'],
        defaultId: 0,
        cancelId: 0
      })
      if (confirmation.response !== 1) return { status: 'cancelled' as const, providers: 0, keys: 0, skipped: 0 }
      const files = await listChatFiles(access, 'vault')
      if (files.length) openCredentialVault(key, files[0].name, await downloadVerifiedRecord(access, files[0]))
      const { vault, skipped } = collectCredentials(local, initial.vault.createdAt)
      if (JSON.stringify(vault) !== JSON.stringify(initial.vault))
        throw new Error('API keys changed during confirmation. Try again.')
      const sealed = sealCredentialVault(key, vault)
      if (!files.some((file) => file.name === sealed.name)) await uploadChat(access, sealed, 'vault')
      return { status: 'uploaded' as const, providers: vault.providers.length, keys: count, skipped }
    } finally {
      key.fill(0)
    }
  })
}
export async function googleVaultRestore() {
  return exclusive(async () => {
    const session = await requireSession()
    const key = chatKey(session)
    try {
      const access = await verifiedVaultAccount(session)
      const files = await listChatFiles(access, 'vault')
      if (!files.length) return { status: 'empty' as const, providers: 0, keys: 0, skipped: 0 }
      const latest = files[0]
      const vault = openCredentialVault(key, latest.name, await downloadVerifiedRecord(access, latest))
      const local = await localCredentialAccess()
      const plan = credentialRestorePlan(vault, local)
      if (!plan.size) return { status: 'restored' as const, providers: 0, keys: 0, skipped: vault.providers.length }
      const confirm = await dialog.showMessageBox({
        type: 'warning',
        title: 'Restore encrypted API keys?',
        message: 'Restore keys for ' + plan.size + ' matching provider(s) from ' + session.email + '?',
        detail:
          'Only empty API-key slots with the exact same HTTPS endpoint configuration are eligible. Existing keys, even disabled ones, will not be overwritten. Missing or changed providers are skipped. Restored keys may incur provider charges when used.',
        buttons: ['Cancel', 'Restore matching keys'],
        defaultId: 0,
        cancelId: 0
      })
      if (confirm.response !== 1) return { status: 'cancelled' as const, providers: 0, keys: 0, skipped: 0 }
      const result = restoreCredentials(vault, local, new Set(plan.keys()))
      const { notifyDataApiDataChange } = await import('@data/dataApiDataChange')
      for (const id of result.restored)
        notifyDataApiDataChange([
          { endpoint: '/providers', kind: 'projection', entityIds: [id] },
          { endpoint: '/providers/:providerId', routeParams: { providerId: id } },
          { endpoint: '/providers/:providerId/api-keys', routeParams: { providerId: id } }
        ])
      return {
        status: 'restored' as const,
        providers: result.restored.length,
        keys: result.keys,
        skipped: result.skipped
      }
    } finally {
      key.fill(0)
    }
  })
}

// Automatic sync is independently opt-in. The manual copy and profile backup
// protocols remain backwards compatible; automatic versions use their own namespace.
export async function googleSetAutoChat(enabled: boolean) {
  return exclusive(async () => {
    const session = await requireSession()
    if (enabled && !session.autoChat) {
      chatKey(session)
      const confirmation = await dialog.showMessageBox({
        type: 'question',
        title: 'Enable automatic encrypted chat sync?',
        message: 'Sync visible text of all conversations with ' + session.email + '?',
        detail:
          'Denar will upload existing and future conversation text, timestamps and project names while open. Conflicting text is kept separately. Attachments, tools, settings, credentials and deletions are not synchronized. Project imports preserve existing local assignments and names. Use the same passphrase on every device.',
        buttons: ['Cancel', 'Enable sync'],
        defaultId: 0,
        cancelId: 0
      })
      if (confirmation.response !== 1) return
    }
    await saveSession({ ...session, autoChat: enabled, autoChatError: false })
  })
}

const AUTO_BATCH = 25
function backgroundChatSync() {
  if (busy) return
  void exclusive(async () => {
    const session = await loadSession()
    if (session?.autoChat && session.chatKey) await syncAutoChats(session)
  }).catch(() => {
    /* failure is recorded by syncAutoChats; retry while open */
  })
}
export async function googleAutoChatNow() {
  return exclusive(async () => {
    const session = await requireSession()
    if (!session.autoChat || !session.chatKey) return
    await syncAutoChats(session)
  })
}

async function syncAutoChats(session: Session) {
  autoChatRunning = true
  const seen = { ...session.autoChatSeen }
  const origins = new Set(session.autoChatOrigins ?? [])
  const newest = { ...session.autoChatNewest }
  const metaSeen = new Set(session.syncMetaSeen ?? [])
  const counts = {
    uploaded: 0,
    received: 0,
    conflicts: 0,
    skipped: 0,
    scanned: 0,
    unchanged: 0,
    deferred: 0,
    cloudVersions: 0,
    remaining: false
  }
  const persist = async (failed = false) =>
    saveSession({
      ...session,
      autoChatSeen: seen,
      autoChatOrigins: [...origins],
      autoChatNewest: newest,
      syncMetaSeen: [...metaSeen],
      autoChatError: failed,
      autoChatCounts: counts,
      ...(!failed ? { autoChatLast: new Date().toISOString() } : {})
    })
  try {
    const key = chatKey(session)
    const access = await accessToken(session)
    const files = await listChatFiles(access, true)
    const manual = await listChatFiles(access)
    verifiedTitles(key, files)
    verifiedTitles(key, manual)
    const { topicService } = await import('@main/data/services/TopicService')
    const { messageService } = await import('@main/data/services/MessageService')
    const metadata = await readSyncMetadata(access, key)
    const { groupService } = await import('@main/data/services/GroupService')
    const metaNames = new Set(metadata.map((entry) => entry.file.name))
    for (const name of metaSeen) if (!metaNames.has(name)) metaSeen.delete(name)
    const topicMetadata = new Map<string, { name: string; data: TopicSyncMeta }[]>()
    for (const { file, data } of metadata) {
      if (data.kind === 'project') {
        if (!metaSeen.has(file.name)) {
          groupService.importDenarProject(data.id, data.name)
          metaSeen.add(file.name)
        }
      } else {
        const matches = topicMetadata.get(data.version) ?? []
        matches.push({ name: file.name, data })
        topicMetadata.set(data.version, matches)
      }
    }
    const names = new Set(files.map((file) => file.name))
    const cloudTimes = new Map(files.map((file) => [file.name, Date.parse(file.createdTime)]))
    let metaUploaded = 0
    async function publishMetadata(record: SyncMeta) {
      const name = syncMetaIdentity(key, record)
      if (metaNames.has(name)) return
      if (metaUploaded >= AUTO_BATCH || metaNames.size >= 5000) {
        counts.remaining = true
        return
      }
      await uploadChat(access, sealSyncMeta(key, record), 'metadata')
      metaUploaded++
      metaNames.add(name)
      metaSeen.add(name)
      await persist()
    }

    counts.cloudVersions = names.size
    for (const name of Object.keys(seen)) if (!names.has(name)) delete seen[name]
    const excluded = new Set([...files, ...manual].map((file) => copyId(file.name)))
    let downloaded = 0
    // Latest first on a fresh device, then older prefixes are harmless no-ops.
    for (const file of files) {
      if (seen[file.name] === file.md5Checksum) continue
      if (downloaded >= AUTO_BATCH) {
        counts.remaining = true
        break
      }
      const data = await downloadChat(access, key, file)
      downloaded++
      const timestamp = Date.parse(file.createdTime)
      if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new Error('Invalid cloud version timestamp.')
      if (!origins.has(data.origin) && origins.size >= 10000)
        throw new Error('Encrypted sync conversation limit reached.')
      const outcome = topicService.mergeDenarSyncedText(
        data,
        copyId(file.name),
        origins.has(data.origin),
        timestamp >= (newest[data.origin] ?? 0),
        timestamp
      )
      if (outcome === 'deferred') {
        counts.remaining = true
        continue
      }
      origins.add(data.origin)
      newest[data.origin] = Math.max(newest[data.origin] ?? 0, timestamp)
      seen[file.name] = file.md5Checksum
      if (outcome === 'imported' || outcome === 'extended') counts.received++
      if (outcome === 'conflict') counts.conflicts++
    }
    // Do not publish local snapshots until incoming versions have been dealt with.
    // A currently streaming conversation defers inbound updates but must not
    // block unrelated conversations indefinitely.
    if (downloaded >= AUTO_BATCH && counts.remaining) {
      await persist()
      return
    }
    for (const group of groupService.listByEntityType('topic')) {
      if (group.name.length <= 64 && group.name.trim())
        await publishMetadata({ kind: 'project', id: group.id, name: group.name })
    }
    let cursor: string | undefined
    let scanned = 0
    do {
      const page = topicService.listByCursor({ cursor, limit: 25, sortBy: 'orderKey', sortOrder: 'asc' })
      for (const topic of page.items) {
        if (++scanned > 10000) throw new Error('Local conversation list is too large.')
        if (excluded.has(topic.id) || / \(Google copy\)| \(Sync conflict\)$/.test(topic.name)) continue
        counts.scanned++
        if (!topic.activeNodeId) {
          counts.skipped++
          continue
        }
        const messages = visibleChatText(messageService.getPathToNode(topic.activeNodeId))
        if (!messages) {
          counts.deferred++
          counts.remaining = true
          continue
        }
        if (!messages.length) {
          counts.skipped++
          continue
        }
        const data = { origin: topic.id, title: (topic.name || 'Untitled chat').slice(0, 255), messages }
        let name: string
        try {
          name = autoChatIdentity(key, data)
        } catch {
          counts.skipped++
          continue
        }
        if (names.has(name)) {
          counts.unchanged++
        } else {
          if (counts.uploaded >= AUTO_BATCH) {
            counts.remaining = true
            await persist()
            return
          }
          if (names.size >= 5000 || (!origins.has(topic.id) && origins.size >= 10000))
            throw new Error('Encrypted sync version limit reached.')
          const uploaded = await uploadChat(access, sealChat(key, data, true), true)
          names.add(name)
          counts.cloudVersions = names.size
          origins.add(topic.id)
          const timestamp = Date.parse(uploaded.createdTime)
          if (Number.isSafeInteger(timestamp) && timestamp >= 0) {
            newest[topic.id] = Math.max(newest[topic.id] ?? 0, timestamp)
            cloudTimes.set(name, timestamp)
          }
          seen[name] = uploaded.md5Checksum
          counts.uploaded++
          await persist()
        }
        // Metadata is bound to the exact text version: never move or re-date a conflicting branch.
        const cloudTime = cloudTimes.get(name)
        const created = Date.parse(topic.createdAt)
        const activity = Date.parse(topic.lastActivityAt)
        if (
          cloudTime === undefined ||
          !Number.isSafeInteger(cloudTime) ||
          !Number.isSafeInteger(created) ||
          !Number.isSafeInteger(activity)
        )
          continue
        const matching = (topicMetadata.get(name) ?? []).filter(
          (entry) => entry.data.origin === topic.id && entry.data.lastActivityAt <= cloudTime
        )
        const earliest = matching.reduce<TopicSyncMeta | undefined>(
          (best, entry) =>
            !best ||
            entry.data.lastActivityAt < best.lastActivityAt ||
            (entry.data.lastActivityAt === best.lastActivityAt && entry.data.createdAt < best.createdAt)
              ? entry.data
              : best,
          undefined
        )
        const unseen = matching.find((entry) => !metaSeen.has(entry.name))
        const dates =
          earliest ?? (created >= cloudTime ? { createdAt: cloudTime, lastActivityAt: cloudTime } : undefined)
        if (dates || unseen?.data.projectId) {
          topicService.applyDenarSyncMetadata(topic, dates, unseen?.data.projectId ?? undefined)
          const current = topicService.getById(topic.id)
          if (current.activeNodeId !== topic.activeNodeId || current.name !== topic.name) continue
          for (const entry of matching) metaSeen.add(entry.name)
          await publishMetadata({
            kind: 'topic',
            origin: topic.id,
            version: name,
            createdAt: Date.parse(current.createdAt),
            lastActivityAt: Date.parse(current.lastActivityAt),
            projectId: current.groupId ?? null
          })
        } else {
          await publishMetadata({
            kind: 'topic',
            origin: topic.id,
            version: name,
            createdAt: created,
            lastActivityAt: activity,
            projectId: topic.groupId ?? null
          })
        }
      }
      cursor = page.nextCursor ?? undefined
      // Yield between DB pages to avoid monopolizing Electron's main process.
      await new Promise<void>((resolve) => setImmediate(resolve))
    } while (cursor)
    await persist()
  } catch (error) {
    await persist(true)
    throw error
  } finally {
    autoChatRunning = false
  }
}
