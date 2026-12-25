import { describe, expect, it, vi } from 'vitest'

import { application } from '@application'

import { cherryCloudHandlers } from '../cherryCloud'

describe('Denar upstream account isolation', () => {
  it('refuses account login, subscription and catalog operations before accessing a service', async () => {
    vi.clearAllMocks()
    const ctx = { senderId: 'w1' }
    await expect(cherryCloudHandlers['cherry_cloud.login.start'](undefined, ctx)).rejects.toThrow(
      'disabled in Denar AI'
    )
    await expect(cherryCloudHandlers['cherry_cloud.subscription.start'](undefined, ctx)).rejects.toThrow(
      'disabled in Denar AI'
    )
    await expect(cherryCloudHandlers['cherry_cloud.amd_entry.open']({ modelId: 'amd/qwen' }, ctx)).rejects.toThrow(
      'disabled in Denar AI'
    )
    await expect(cherryCloudHandlers['cherry_cloud.public_plans.get'](undefined, ctx)).rejects.toThrow(
      'disabled in Denar AI'
    )
    expect(application.get).not.toHaveBeenCalled()
    await expect(cherryCloudHandlers['cherry_cloud.notifications.active.get'](undefined, ctx)).resolves.toBe(false)
  })
})
