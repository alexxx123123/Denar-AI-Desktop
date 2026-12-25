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

const clientSchema = z.object({
  client_id: z.string().regex(/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/),
  client_secret: z.string().min(1).max(512)
})
const sessionSchema = z.object({
  client: clientSchema,
  refresh: z.string().min(1),
  email: z.string().email(),
  auto: z.boolean().default(false),
  lastBackup: z.string().optional(),
  lastAutoFailure: z.string().optional()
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
const SCOPE = 'openid email https://www.googleapis.com/auth/drive.appdata'
const PREFIX = 'denar-profile-'
const LIMIT = 10 * 1024 ** 3
let busy = false
let timer: ReturnType<typeof setInterval> | undefined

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
async function saveSession(session: Session) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure credential storage is unavailable.')
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
    throw new Error('Secure credential storage is unavailable.')
  }
  const target = sessionPath()
  await mkdir(path.dirname(target), { recursive: true })
  const temp = target + '.' + randomUUID()
  try {
    await writeFile(temp, safeStorage.encryptString(JSON.stringify(session)), { mode: 0o600, flag: 'wx' })
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true })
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
  return (await token(session.client, { grant_type: 'refresh_token', refresh_token: session.refresh })).access_token
}
async function readClient() {
  // A registered Denar desktop OAuth configuration can later be shipped as a public client resource.
  const bundled = path.join(process.resourcesPath, 'denar-google-oauth.json')
  try {
    return clientSchema.parse(JSON.parse(await readFile(bundled, 'utf8')).installed)
  } catch {
    /* Personal build: user imports their Google Cloud desktop OAuth JSON. */
  }
  const result = await dialog.showOpenDialog({
    title: 'Choose Denar Google desktop OAuth client JSON',
    properties: ['openFile'],
    filters: [{ name: 'Google OAuth JSON', extensions: ['json'] }]
  })
  if (result.canceled || !result.filePaths[0]) throw new Error('Google sign-in cancelled.')
  if ((await stat(result.filePaths[0])).size > 64 * 1024) throw new Error('Invalid Google OAuth client file.')
  return clientSchema.parse(JSON.parse(await readFile(result.filePaths[0], 'utf8')).installed)
}

export async function googleConnect() {
  return exclusive(async () => {
    if (await loadSession()) throw new Error('Sign out before connecting another account.')
    if (
      !safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
    )
      throw new Error('Secure credential storage is unavailable.')
    const client = await readClient()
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
      const user = z.object({ email: z.string().email(), email_verified: z.literal(true) }).parse(
        await (
          await checkedFetch('https://openidconnect.googleapis.com/v1/userinfo', {
            headers: { Authorization: 'Bearer ' + result.access_token }
          })
        ).json()
      )
      await saveSession({ client, refresh: result.refresh_token, email: user.email, auto: false })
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
    lastAutoFailure: session?.lastAutoFailure ?? null
  }
}
export async function googleSignOut() {
  return exclusive(async () => {
    // Local sign-out must not revoke the shared Google project's grant on other devices.
    await rm(sessionPath(), { force: true })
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
}
export function stopGoogleAutoBackup() {
  if (timer) clearInterval(timer)
  timer = undefined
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
