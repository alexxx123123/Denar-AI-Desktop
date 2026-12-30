import { mockBuiltinPlugins } from '@test-helpers/builtinPlugins'
import { MockMainCacheServiceUtils } from '@test-mocks/main/CacheService'
import { MockMainPreferenceServiceUtils } from '@test-mocks/main/PreferenceService'
import { describe, expect, it, vi } from 'vitest'

import { application } from '@application'
import type { MarketplaceSkillDetail } from '@shared/types/skillMarketplace'

import { readSkillSubscription } from '../skillSubscriptionCatalog'
import { SkillSubscriptionService } from '../SkillSubscriptionService'

vi.mock('../skillSubscriptionCatalog', () => ({ readSkillSubscription: vi.fn() }))

describe('automatic public skill catalogs', () => {
  it('refreshes publishers once, tolerates failures, caches metadata and respects Smart Auto off', async () => {
    mockBuiltinPlugins()
    MockMainCacheServiceUtils.resetMocks()
    MockMainPreferenceServiceUtils.setPreferenceValue('chat.smart_auto.enabled', true)
    const service = new SkillSubscriptionService()
    const item: MarketplaceSkillDetail = {
      id: 'one',
      name: { en: 'Excel', zh: null },
      description: { en: 'Generate spreadsheets', zh: null },
      longDescription: { en: 'Full instructions must not be sent as catalog metadata', zh: null },
      author: 'Anthropic',
      domain: 'Office',
      version: '',
      tags: [],
      githubRepoUrl: null,
      sourceUrl: null,
      icon: null,
      packageName: null,
      packageSize: null,
      hasPackage: true,
      downloadUrl: null,
      downloads: null,
      releaseDate: '',
      members: [],
      membersKnown: true,
      isCollection: false,
      subscription: {
        sourceId: 'denar-public-anthropic',
        kind: 'github',
        url: 'https://github.com/anthropics/skills/blob/main/skills/xlsx/SKILL.md'
      }
    }
    vi.mocked(readSkillSubscription).mockImplementation(async (source) => {
      if (source.id !== 'denar-public-anthropic') throw new Error('unavailable')
      return { source, items: [item], fetchedAt: Date.now(), skipped: 0 }
    })
    try {
      await service._doInit()
      expect(service.searchPublicCatalogs('Excel')).toEqual({ results: [], refreshing: true })
      service.searchPublicCatalogs('spreadsheet')
      await vi.waitFor(() => expect(service.searchPublicCatalogs('Excel').results).toHaveLength(1))
      expect(readSkillSubscription).toHaveBeenCalledTimes(4)
      expect(service.searchPublicCatalogs('unrelated').results).toEqual([])
      expect(service.searchPublicCatalogs('Excel').results[0].installSource).toContain('anthropics/skills')
      expect(
        application.get('CacheService').getPersist('skill.subscription.catalogs')['denar-public-anthropic'].items[0]
          .longDescription.en
      ).toBe('')
      service.searchPublicCatalogs('security audit')
      service.searchPublicCatalogs('security audit')
      expect(readSkillSubscription).toHaveBeenCalledTimes(5)
      expect(vi.mocked(readSkillSubscription).mock.calls.at(-1)?.[0].url).toBe('https://github.com/trailofbits/skills')
      MockMainPreferenceServiceUtils.setPreferenceValue('chat.smart_auto.enabled', false)
      service.searchPublicCatalogs('Google Firebase')
      expect(readSkillSubscription).toHaveBeenCalledTimes(5)
    } finally {
      await service._doStop()
      MockMainPreferenceServiceUtils.resetMocks()
      MockMainCacheServiceUtils.resetMocks()
    }
  })
})
