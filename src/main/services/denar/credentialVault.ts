import { createHash, randomUUID } from 'node:crypto'

import type { ApiKeyEntry, Provider } from '@shared/data/types/provider'

import type { CredentialVault } from './chatSync'

type CredentialProvider = Pick<
  Provider,
  'id' | 'name' | 'presetProviderId' | 'endpointConfigs' | 'defaultChatEndpoint' | 'authType' | 'settings'
>
type ProviderAccess = {
  list: () => CredentialProvider[]
  getKeys: (id: string) => ApiKeyEntry[]
  replaceKeys: (id: string, keys: ApiKeyEntry[]) => unknown
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b, 'en'))
        .map(([k, v]) => [k, canonical(v)])
    )
  return value
}

/** Never bind a restored credential to an unencrypted URL or custom auth header. */
export function credentialBinding(provider: CredentialProvider): string | null {
  if (provider.authType !== 'api-key' || Object.keys(provider.settings?.extraHeaders ?? {}).length) return null
  const configs = Object.values(provider.endpointConfigs ?? {})
  if (!configs.length || !configs.some((config) => config.baseUrl)) return null
  for (const config of configs) {
    for (const target of [config.baseUrl, ...Object.values(config.modelsApiUrls ?? {})]) {
      if (target === undefined) continue
      try {
        const url = new URL(target)
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
      } catch {
        return null
      }
    }
  }
  return createHash('sha256')
    .update(
      JSON.stringify(
        canonical({
          preset: provider.presetProviderId ?? null,
          endpoints: provider.endpointConfigs,
          defaultEndpoint: provider.defaultChatEndpoint ?? null,
          apiVersion: provider.settings?.apiVersion ?? null
        })
      )
    )
    .digest('hex')
}

export function collectCredentials(access: Pick<ProviderAccess, 'list' | 'getKeys'>, now = Date.now()) {
  const providers: CredentialVault['providers'] = []
  let skipped = 0
  for (const provider of access.list()) {
    const keys = access.getKeys(provider.id).filter((k) => k.isEnabled)
    if (!keys.length) continue
    const binding = credentialBinding(provider)
    if (
      !binding ||
      provider.id.length > 256 ||
      provider.name.length > 200 ||
      keys.length > 32 ||
      keys.some((k) => !k.key.trim() || k.key.length > 4096)
    ) {
      skipped++
      continue
    }
    providers.push({
      id: provider.id,
      name: provider.name,
      binding,
      keys: keys.map((k) => ({ key: k.key, ...(k.label ? { label: k.label.slice(0, 100) } : {}) }))
    })
  }
  return { vault: { createdAt: now, providers }, skipped }
}

/** Match the original provider or exactly one equivalent configured endpoint. */
export function credentialRestorePlan(vault: CredentialVault, access: Pick<ProviderAccess, 'list' | 'getKeys'>) {
  const local = access.list()
  const candidates = new Map<string, CredentialVault['providers'][number]>()
  const ambiguous = new Set<string>()
  for (const entry of vault.providers) {
    const original = local.find((p) => p.id === entry.id)
    const matches = original ? [original] : local.filter((p) => credentialBinding(p) === entry.binding)
    if (matches.length !== 1) continue
    const target = matches[0]
    if (credentialBinding(target) !== entry.binding || access.getKeys(target.id).length) continue
    if (candidates.has(target.id)) ambiguous.add(target.id)
    candidates.set(target.id, entry)
  }
  for (const id of ambiguous) candidates.delete(id)
  return candidates
}

export function restoreCredentials(vault: CredentialVault, access: ProviderAccess, allowedIds?: Set<string>) {
  const restored: string[] = []
  let keys = 0
  // Recompute after the confirmation dialog; no existing key (even disabled) is overwritten.
  for (const [id, entry] of credentialRestorePlan(vault, access)) {
    if (allowedIds && !allowedIds.has(id)) continue
    try {
      access.replaceKeys(
        id,
        entry.keys.map((k) => ({ ...k, id: randomUUID(), isEnabled: true }))
      )
      restored.push(id)
      keys += entry.keys.length
    } catch {
      // A stale or unavailable provider cannot prevent other compatible providers restoring.
    }
  }
  return { restored, keys, skipped: vault.providers.length - restored.length }
}
