import { net } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { DENAR_ANDROID_BUILDS_URL } from '@shared/utils/constants'

import { getAndroidDownloadUrl } from '../mobileAppDownload'

describe('Denar Android preview download', () => {
  it('returns the Denar build list without fetching another app or detecting region', async () => {
    vi.mocked(net.fetch).mockClear()
    await expect(getAndroidDownloadUrl()).resolves.toBe(DENAR_ANDROID_BUILDS_URL)
    expect(DENAR_ANDROID_BUILDS_URL).toBe(
      'https://github.com/alexxx123123/Denar-AI-Mobile/actions/workflows/denar-android-preview.yml'
    )
    expect(net.fetch).not.toHaveBeenCalled()
  })
})
