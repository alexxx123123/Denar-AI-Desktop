import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkDenarFirebase } from '@shared/utils/denarFirebase'

const config = { projectId: 'denar-test', apiKey: 'AIza' + 'A'.repeat(35) }
const userInfo = { sub: '1234', email: 'person@example.com', email_verified: true }
const auth = { localId: 'uid-1', idToken: 'firebase-id-token' }
const lookup = {
  users: [
    {
      localId: 'uid-1',
      email: 'person@example.com',
      emailVerified: true,
      providerUserInfo: [{ providerId: 'google.com', federatedId: '1234' }]
    }
  ]
}
const marker = { fields: { schema: { integerValue: '1' } } }
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
function mock(...responses: Response[]) {
  const fetch = vi.fn()
  for (const result of responses) fetch.mockResolvedValueOnce(result)
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => vi.unstubAllGlobals())

describe('Denar Firebase connection', () => {
  it('uses the Google account and then only the Firebase ID token for private database access', async () => {
    const fetch = mock(response(userInfo), response(auth), response(lookup), response(marker))
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('ready')
    const [url, init] = fetch.mock.calls[3]
    expect(url).toBe(
      'https://firestore.googleapis.com/v1/projects/denar-test/databases/(default)/documents/denarUsers/uid-1/syncControl/v1'
    )
    expect(init.headers.Authorization).toBe('Bearer firebase-id-token')
    expect(init.method).toBeUndefined()
    expect(fetch.mock.calls[1][1].body).toContain('access_token=google-access')
    expect(fetch).toHaveBeenCalledTimes(4)
  })
  it('creates the private marker once, without uploading any profile information', async () => {
    const fetch = mock(
      response(userInfo),
      response(auth),
      response(lookup),
      response({}, 404),
      response(marker),
      response(marker)
    )
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('ready')
    const [url, init] = fetch.mock.calls[4]
    expect(url).toMatch(/\?currentDocument.exists=false$/)
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual(marker)
    expect(fetch).toHaveBeenCalledTimes(6)
  })
  it('handles concurrent marker creation without overwriting', async () => {
    const fetch = mock(
      response(userInfo),
      response(auth),
      response(lookup),
      response({}, 404),
      response({}, 409),
      response(marker)
    )
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('ready')
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'PATCH')).toHaveLength(1)
  })
  it('rejects Google account mismatch before authenticating Firebase', async () => {
    const fetch = mock(response(userInfo))
    expect(await checkDenarFirebase(config, 'google-access', 'different@example.com')).toBe('account_mismatch')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('rejects Google subject mismatch even if verified emails match', async () => {
    const different = {
      users: [{ ...lookup.users[0], providerUserInfo: [{ providerId: 'google.com', federatedId: '7777' }] }]
    }
    const fetch = mock(response(userInfo), response(auth), response(different))
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('account_mismatch')
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it('does not mistake denied or missing Firestore for successful access', async () => {
    const fetch = mock(response(userInfo), response(auth), response(lookup), response({}, 404), response({}, 403))
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('firestore_error')
    expect(fetch).toHaveBeenCalledTimes(5)
  })
  it('fails closed with no configuration or unverified account', async () => {
    const fetch = mock(response({ ...userInfo, email_verified: false }))
    expect(await checkDenarFirebase({ ...config, apiKey: '' }, 'google-access', userInfo.email)).toBe('not_configured')
    expect(fetch).not.toHaveBeenCalled()
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('google_error')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('does not send a Google token to Firestore if Firebase authentication fails', async () => {
    const fetch = mock(response(userInfo), response({}, 400))
    expect(await checkDenarFirebase(config, 'google-access', userInfo.email)).toBe('auth_error')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
