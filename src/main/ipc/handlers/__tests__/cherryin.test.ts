import { describe, expect, it, vi } from 'vitest'

import { application } from '@application'

import { cherryinHandlers } from '../cherryin'

describe('Denar CherryIN account isolation', () => {
  it('does not initiate upstream OAuth or access account balance or logout', async () => {
    vi.clearAllMocks()
    const ctx = { senderId: 'w1' }
    const apiHost = 'https://open.cherryin.ai'
    await expect(
      cherryinHandlers['cherryin.sign_in']({ requestId: 'test', oauthServer: apiHost, apiHost }, ctx)
    ).rejects.toThrow('disabled in Denar AI')
    await expect(cherryinHandlers['cherryin.get_balance']({ apiHost }, ctx)).rejects.toThrow('disabled in Denar AI')
    await expect(cherryinHandlers['cherryin.logout']({ apiHost }, ctx)).rejects.toThrow('disabled in Denar AI')
    expect(application.get).not.toHaveBeenCalled()
  })
})
