// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useDenarGoogleAccount } from '../useDenarGoogleAccount'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@renderer/ipc', () => ({ ipcApi: { request } }))

describe('Denar Google account', () => {
  beforeEach(() => {
    request.mockReset()
  })

  it('retrieves a missing photo once and shares the refreshed identity', async () => {
    const basic = { email: 'profile@example.test', name: null, avatar: null }
    const full = { ...basic, name: 'Denar tester', avatar: 'data:image/png;base64,cG5n' }
    request.mockImplementation(async (route: string) => (route.endsWith('.refresh') ? full : basic))
    const first = renderHook(useDenarGoogleAccount)
    const second = renderHook(useDenarGoogleAccount)
    await waitFor(() => expect(first.result.current).toEqual(full))
    await waitFor(() => expect(second.result.current).toEqual(full))
    expect(request.mock.calls.filter(([route]) => route.endsWith('.refresh'))).toHaveLength(1)
  })

  it('uses the cached identity and clears it after sign-out without another refresh', async () => {
    const full = { email: 'cached@example.test', name: 'Cached', avatar: 'data:image/png;base64,cG5n' }
    request.mockResolvedValue(full)
    const { result } = renderHook(useDenarGoogleAccount)
    await waitFor(() => expect(result.current).toEqual(full))
    request.mockResolvedValue({ email: null, name: null, avatar: null })
    act(() => {
      window.dispatchEvent(new Event('denar-google-account-changed'))
    })
    await waitFor(() => expect(result.current?.email).toBeNull())
    expect(request.mock.calls.every(([route]) => route.endsWith('.status'))).toBe(true)
  })
})
