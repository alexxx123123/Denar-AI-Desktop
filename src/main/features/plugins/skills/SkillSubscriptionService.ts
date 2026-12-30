import { randomUUID } from 'node:crypto'

import { Mutex } from 'async-mutex'

import { application } from '@application'
import { loggerService } from '@logger'
import { BaseService, Injectable, Phase, ServicePhase } from '@main/core/lifecycle'
import { extensionsPlugin, isPluginToolEnabled } from '@main/services/plugins/builtinAgentPlugins'
import { IpcError } from '@shared/ipc/errors/IpcError'
import { skillErrorCodes } from '@shared/ipc/errors/skill'
import type { SkillSearchResult } from '@shared/types/skill'
import type {
  MarketplaceInstallResult,
  MarketplaceSkillMember,
  SkillSubscriptionSnapshot
} from '@shared/types/skillMarketplace'
import { buildGithubSkillResult } from '@shared/utils/skillMarketplace'
import { normalizeSubscriptionUrl, skillInstallIdentity } from '@shared/utils/skillSubscription'

import { downloadSkillPackage } from './cherrySkillMarketplace'
import { safeRemoveDirectory } from './skillInstallArchive'
import { readSkillSubscription } from './skillSubscriptionCatalog'

const SOURCES_KEY = 'ui.marketplace.skill_sources'
const CACHE_KEY = 'skill.subscription.catalogs'
const REFRESH_MS = 24 * 60 * 60 * 1000
const OFFICIAL_SOURCES = [
  { id: 'denar-public-openai', url: 'https://github.com/openai/skills' },
  { id: 'denar-public-openai-plugins', url: 'https://github.com/openai/plugins' },
  { id: 'denar-public-anthropic', url: 'https://github.com/anthropics/skills' },
  { id: 'denar-public-vercel', url: 'https://github.com/vercel-labs/agent-skills' }
] as const
const SPECIALIZED_SOURCES = [
  {
    id: 'denar-public-copilot',
    url: 'https://github.com/github/awesome-copilot',
    matches: /\b(?:code|coding|github|test|debug|sql|refactor|repository|typescript|javascript)\b/i
  },
  {
    id: 'denar-public-google',
    url: 'https://github.com/google/skills',
    matches: /\b(?:google|gcp|firebase|gemini|bigquery)\b/i
  },
  {
    id: 'denar-public-huggingface',
    url: 'https://github.com/huggingface/skills',
    matches: /\b(?:huggingface|hugging face|machine learning|dataset|model training)\b/i
  },
  {
    id: 'denar-public-trailofbits',
    url: 'https://github.com/trailofbits/skills',
    matches: /\b(?:security|vulnerability|audit|cryptography)\b/i
  },
  {
    id: 'denar-public-superpowers',
    url: 'https://github.com/obra/superpowers',
    matches: /\b(?:debug|refactor|development|test|planning)\b/i
  },
  {
    id: 'denar-public-stitch',
    url: 'https://github.com/google-labs-code/stitch-skills',
    matches: /\b(?:stitch|frontend|ui design|web design)\b/i
  }
] as const
const logger = loggerService.withContext('SkillSubscriptionService')

@Injectable('SkillSubscriptionService')
@ServicePhase(Phase.WhenReady)
export class SkillSubscriptionService extends BaseService {
  private readonly mutations = new Mutex()
  private readonly refreshes = new Map<string, Promise<SkillSubscriptionSnapshot>>()
  // PluginManagerService owns in-flight installs; preserve deduplication across subscription service restarts.
  private readonly installs = new Map<string, Promise<MarketplaceInstallResult>>()
  private controller = new AbortController()
  private officialRefresh?: Promise<void>
  private officialLastAttempt = 0
  private readonly specializedAttempts = new Map<string, number>()
  private readonly specializedRefreshing = new Set<string>()

  protected onInit() {
    this.controller = new AbortController()
  }

  protected onStop() {
    this.controller.abort()
    this.refreshes.clear()
    this.officialRefresh = undefined
    this.officialLastAttempt = 0
    this.specializedAttempts.clear()
    this.specializedRefreshing.clear()
  }

  /** Refresh known publisher catalogs without installing anything, only after skills are requested. */
  private refreshOfficialCatalogs() {
    if (this.controller.signal.aborted || this.officialRefresh || Date.now() - this.officialLastAttempt < REFRESH_MS)
      return
    if (
      application.get('PreferenceService').get('chat.smart_auto.enabled') !== true ||
      !isPluginToolEnabled(extensionsPlugin, 'search_skills')
    )
      return
    const { signal } = this.controller
    this.officialLastAttempt = Date.now()
    const task = Promise.allSettled(
      OFFICIAL_SOURCES.map(async ({ id, url }) => {
        const existing = this.catalogs()[id]
        if (existing && Date.now() - existing.fetchedAt < REFRESH_MS) return
        const snapshot = await readSkillSubscription(
          { id, url, name: '', kind: 'github', createdAt: Date.now() },
          signal
        )
        await this.mutations.runExclusive(() => {
          signal.throwIfAborted()
          application.get('CacheService').setPersist(CACHE_KEY, {
            ...this.catalogs(),
            [id]: {
              ...snapshot,
              items: snapshot.items.map((item) => ({ ...item, longDescription: { en: '', zh: null } }))
            }
          })
        })
      })
    )
      .then((results) => {
        if (signal.aborted) return
        for (const [index, result] of results.entries()) {
          if (result.status === 'rejected')
            logger.warn('Public skill catalog refresh failed', { source: OFFICIAL_SOURCES[index].url })
        }
      })
      .finally(() => {
        if (this.officialRefresh === task) this.officialRefresh = undefined
      })
    this.officialRefresh = task
  }

  private refreshSpecializedCatalogs(query: string) {
    if (
      this.controller.signal.aborted ||
      application.get('PreferenceService').get('chat.smart_auto.enabled') !== true ||
      !isPluginToolEnabled(extensionsPlugin, 'search_skills')
    )
      return
    const { signal } = this.controller
    for (const source of SPECIALIZED_SOURCES.filter((source) => source.matches.test(query)).slice(0, 2)) {
      if (
        Date.now() - (this.specializedAttempts.get(source.id) ?? 0) < REFRESH_MS ||
        Date.now() - (this.catalogs()[source.id]?.fetchedAt ?? 0) < REFRESH_MS
      )
        continue
      if (this.specializedRefreshing.size >= 2) break
      this.specializedAttempts.set(source.id, Date.now())
      this.specializedRefreshing.add(source.id)
      void readSkillSubscription(
        { id: source.id, url: source.url, name: '', kind: 'github', createdAt: Date.now() },
        signal
      )
        .then((snapshot) =>
          this.mutations.runExclusive(() => {
            signal.throwIfAborted()
            application.get('CacheService').setPersist(CACHE_KEY, {
              ...this.catalogs(),
              [source.id]: {
                ...snapshot,
                items: snapshot.items.map((item) => ({ ...item, longDescription: { en: '', zh: null } }))
              }
            })
          })
        )
        .catch(() => {
          if (!signal.aborted) logger.warn('Public skill catalog refresh failed', { source: source.url })
        })
        .finally(() => {
          if (!signal.aborted) this.specializedRefreshing.delete(source.id)
        })
    }
  }

  searchPublicCatalogs(query: string): { results: SkillSearchResult[]; refreshing: boolean } {
    this.refreshOfficialCatalogs()
    this.refreshSpecializedCatalogs(query)
    const terms = query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
    const catalogs = this.catalogs()
    const ids = [
      ...OFFICIAL_SOURCES.map((source) => source.id),
      ...SPECIALIZED_SOURCES.map((source) => source.id),
      ...this.sources().map((source) => source.id)
    ]
    const ranked = ids
      .flatMap((id) =>
        (catalogs[id]?.items ?? []).flatMap((item) => {
          const exact = item.subscription?.kind === 'github' ? buildGithubSkillResult(item.subscription.url) : null
          if (!exact) return []
          const haystack = (item.name.en + ' ' + item.description.en).toLowerCase()
          const score = terms.filter((term) => haystack.includes(term)).length
          return score
            ? [
                {
                  score,
                  result: { ...exact, name: item.name.en, description: item.description.en, author: item.author }
                }
              ]
            : []
        })
      )
      .sort((a, b) => b.score - a.score)
    const seen = new Set<string>()
    const results = ranked
      .flatMap(({ result }) => {
        if (seen.has(result.installSource)) return []
        seen.add(result.installSource)
        return [result]
      })
      .slice(0, 8)
    return { results, refreshing: Boolean(this.officialRefresh) || this.specializedRefreshing.size > 0 }
  }

  private sources() {
    return application.get('PreferenceService').get(SOURCES_KEY)
  }
  private catalogs() {
    return application.get('CacheService').getPersist(CACHE_KEY)
  }

  list(sourceId: string): SkillSubscriptionSnapshot | null {
    this.requireSource(sourceId)
    return this.catalogs()[sourceId] ?? null
  }

  private requireSource(sourceId: string) {
    const source = this.sources().find((item) => item.id === sourceId)
    if (!source) throw new IpcError(skillErrorCodes.SUBSCRIPTION_REMOVED)
    return source
  }

  add(rawUrl: string) {
    const { signal } = this.controller
    return this.mutations.runExclusive(async () => {
      signal.throwIfAborted()
      const url = normalizeSubscriptionUrl(rawUrl)
      if (!url) throw new IpcError(skillErrorCodes.SUBSCRIPTION_INVALID)
      const existing = this.sources().find((source) => source.url === url)
      if (existing) return existing
      const snapshot = await readSkillSubscription(
        {
          id: randomUUID(),
          url,
          name: '',
          kind: 'json',
          createdAt: Date.now()
        },
        signal
      )
      if (!snapshot.items.length) throw new IpcError(skillErrorCodes.SUBSCRIPTION_EMPTY)
      signal.throwIfAborted()
      application.get('CacheService').setPersist(CACHE_KEY, { ...this.catalogs(), [snapshot.source.id]: snapshot })
      await application.get('PreferenceService').set(SOURCES_KEY, [...this.sources(), snapshot.source])
      return snapshot.source
    })
  }

  refresh(sourceId: string) {
    const { signal } = this.controller
    signal.throwIfAborted()
    const pending = this.refreshes.get(sourceId)
    if (pending) return pending
    const source = this.requireSource(sourceId)
    const task = readSkillSubscription(source, signal)
      .then((snapshot) =>
        this.mutations.runExclusive(async () => {
          signal.throwIfAborted()
          this.requireSource(sourceId)
          application.get('CacheService').setPersist(CACHE_KEY, { ...this.catalogs(), [sourceId]: snapshot })
          await application.get('PreferenceService').set(
            SOURCES_KEY,
            this.sources().map((item) => (item.id === sourceId ? snapshot.source : item))
          )
          return snapshot
        })
      )
      .finally(() => {
        if (this.refreshes.get(sourceId) === task) this.refreshes.delete(sourceId)
      })
    this.refreshes.set(sourceId, task)
    return task
  }

  remove(sourceId: string) {
    const { signal } = this.controller
    return this.mutations.runExclusive(async () => {
      signal.throwIfAborted()
      await application.get('PreferenceService').set(
        SOURCES_KEY,
        this.sources().filter((source) => source.id !== sourceId)
      )
      const cache = { ...this.catalogs() }
      delete cache[sourceId]
      application.get('CacheService').setPersist(CACHE_KEY, cache)
    })
  }

  private item(sourceId: string, itemId: string) {
    const item = this.list(sourceId)?.items.find((entry) => entry.id === itemId)
    if (!item) throw new IpcError(skillErrorCodes.SUBSCRIPTION_REMOVED)
    return item
  }

  private async rememberMembers(
    sourceId: string,
    itemId: string,
    members: MarketplaceSkillMember[],
    signal: AbortSignal
  ) {
    await this.mutations.runExclusive(() => {
      if (signal.aborted || !this.sources().some((source) => source.id === sourceId)) return
      const snapshot = this.catalogs()[sourceId]
      if (!snapshot) return
      application.get('CacheService').setPersist(CACHE_KEY, {
        ...this.catalogs(),
        [sourceId]: {
          ...snapshot,
          items: snapshot.items.map((item) =>
            item.id === itemId
              ? { ...item, members, membersKnown: true, isCollection: members.some((member) => member.path !== '') }
              : item
          )
        }
      })
    })
  }

  async detail(sourceId: string, itemId: string) {
    const { signal } = this.controller
    const item = this.item(sourceId, itemId)
    if (!item.membersKnown && item.subscription?.kind === 'zip') {
      const downloaded = await downloadSkillPackage(item.subscription.url)
      try {
        await this.rememberMembers(
          sourceId,
          itemId,
          downloaded.directories.map(({ path, name }) => ({ path, name })),
          signal
        )
      } finally {
        await safeRemoveDirectory(downloaded.tempDir)
      }
    }
    return this.item(sourceId, itemId)
  }

  install(sourceId: string, itemId: string) {
    const { signal } = this.controller
    signal.throwIfAborted()
    const item = this.item(sourceId, itemId)
    const key = skillInstallIdentity(item.subscription!.url)
    let task = this.installs.get(key)
    if (!task) {
      task = application
        .get('PluginManagerService')
        .installSubscriptionSkill(item)
        .finally(() => this.installs.delete(key))
      this.installs.set(key, task)
    }
    return task.then(async (result) => {
      await this.rememberMembers(sourceId, itemId, result.members, signal)
      return result
    })
  }
}
