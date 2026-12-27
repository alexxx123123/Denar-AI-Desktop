// The same user-scoped Firebase REST protocol can be used by Electron and React Native.
import * as z from 'zod'

export const denarFirebaseConfigSchema = z.strictObject({
  projectId: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  apiKey: z.string().regex(/^AIza[A-Za-z0-9_-]{35}$/)
})
export type DenarFirebaseConfig = z.infer<typeof denarFirebaseConfigSchema>
export const denarFirebaseStatusSchema = z.enum([
  'not_configured',
  'not_connected',
  'google_error',
  'account_mismatch',
  'project_mismatch',
  'auth_error',
  'firestore_error',
  'ready'
])
export type DenarFirebaseStatus = z.infer<typeof denarFirebaseStatusSchema>

const identitySchema = z.object({
  sub: z.string().regex(/^\d{1,64}$/),
  email: z.email(),
  email_verified: z.literal(true)
})
const sessionSchema = z.object({
  localId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  idToken: z.string().min(1).max(16384)
})
const lookupSchema = z.object({
  users: z
    .array(
      z.object({
        localId: sessionSchema.shape.localId,
        email: z.email(),
        emailVerified: z.literal(true),
        providerUserInfo: z.array(z.object({ providerId: z.string(), federatedId: z.string() }))
      })
    )
    .length(1)
})
const markerSchema = z.object({ fields: z.strictObject({ schema: z.object({ integerValue: z.literal('1') }) }) })

async function request(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(url, { ...init, redirect: 'error', signal: controller.signal })
    const data: unknown = response.ok ? await response.json() : null
    return { ok: response.ok, status: response.status, data }
  } finally {
    clearTimeout(timer)
  }
}
function json(response: Awaited<ReturnType<typeof request>>) {
  if (!response.ok) throw new Error('Cloud request failed.')
  return response.data
}
function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

/** Explicit connection check, not a sync or credential transfer. No tokens are returned to the UI. */
export async function checkDenarFirebase(
  config: DenarFirebaseConfig,
  googleAccessToken: string,
  expectedEmail: string
): Promise<DenarFirebaseStatus> {
  const checked = denarFirebaseConfigSchema.safeParse(config)
  if (!checked.success) return 'not_configured'
  let identity: z.infer<typeof identitySchema>
  try {
    identity = identitySchema.parse(
      json(
        await request('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: 'Bearer ' + googleAccessToken }
        })
      )
    )
  } catch {
    return 'google_error'
  }
  if (identity.email.toLowerCase() !== expectedEmail.toLowerCase()) return 'account_mismatch'

  const auth = 'https://identitytoolkit.googleapis.com/v1/accounts:'
  const key = '?key=' + encodeURIComponent(checked.data.apiKey)
  let session: z.infer<typeof sessionSchema>
  try {
    session = sessionSchema.parse(
      json(
        await request(
          auth + 'signInWithIdp' + key,
          post({
            requestUri: 'http://localhost',
            postBody: new URLSearchParams({ access_token: googleAccessToken, providerId: 'google.com' }).toString(),
            returnSecureToken: true,
            returnIdpCredential: false
          })
        )
      )
    )
    const {
      users: [user]
    } = lookupSchema.parse(json(await request(auth + 'lookup' + key, post({ idToken: session.idToken }))))
    if (
      user.localId !== session.localId ||
      user.email.toLowerCase() !== identity.email.toLowerCase() ||
      !user.providerUserInfo.some(
        (provider) => provider.providerId === 'google.com' && provider.federatedId === identity.sub
      )
    ) {
      return 'account_mismatch'
    }
  } catch {
    return 'auth_error'
  }

  const url =
    'https://firestore.googleapis.com/v1/projects/' +
    checked.data.projectId +
    '/databases/(default)/documents/denarUsers/' +
    session.localId +
    '/syncControl/v1'
  const headers = { Authorization: 'Bearer ' + session.idToken }
  try {
    let response = await request(url, { headers })
    if (response.status === 404) {
      // Create-only, contains no identity, chat, provider or device data. Never overwrite.
      const created = await request(url + '?currentDocument.exists=false', {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { schema: { integerValue: '1' } } })
      })
      if (!created.ok && ![409, 412].includes(created.status)) return 'firestore_error'
      response = await request(url, { headers })
    }
    return markerSchema.safeParse(json(response)).success ? 'ready' : 'firestore_error'
  } catch {
    return 'firestore_error'
  }
}
