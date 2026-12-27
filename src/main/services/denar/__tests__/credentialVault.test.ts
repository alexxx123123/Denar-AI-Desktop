import { randomBytes } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { ApiKeyEntry, Provider } from '@shared/data/types/provider'

import { openCredentialVault, sealCredentialVault } from '../chatSync'
import { collectCredentials, credentialBinding, credentialRestorePlan, restoreCredentials } from '../credentialVault'

const provider = (id = 'apiko', url = 'https://api.example.com/v1') =>
  ({
    id,
    name: 'Test API',
    authType: 'api-key',
    endpointConfigs: { 'openai-responses': { baseUrl: url } },
    settings: {}
  }) as Provider
const fixture: ApiKeyEntry = { id: 'key-1', key: 'synthetic-test-key', isEnabled: true }

describe('separate encrypted API credential vault', () => {
  it('encrypts enabled keys without exposing keys or provider identity in Drive metadata', () => {
    const { vault } = collectCredentials(
      { list: () => [provider()], getKeys: () => [fixture, { ...fixture, isEnabled: false, key: 'disabled' }] },
      1000
    )
    const key = randomBytes(32)
    const sealed = sealCredentialVault(key, vault)
    expect(JSON.stringify(sealed)).not.toContain(fixture.key)
    expect(JSON.stringify(sealed)).not.toContain('apiko')
    expect(openCredentialVault(key, sealed.name, sealed.body)).toEqual(vault)
    expect(vault.providers[0].keys).toEqual([{ key: fixture.key }])
    expect(() => openCredentialVault(randomBytes(32), sealed.name, sealed.body)).toThrow('could not be verified')
    expect(() =>
      openCredentialVault(
        key,
        sealed.name,
        sealed.body.replace(/"tag":"[^"]+"/, '"tag":"00000000000000000000000000000000"')
      )
    ).toThrow()
  })
  it('rejects insecure endpoints and non-API authentication', () => {
    expect(credentialBinding(provider('p', 'http://example.com'))).toBeNull()
    expect(credentialBinding(provider('p', 'https://name:secret@example.com'))).toBeNull()
    expect(credentialBinding(provider('p', 'https://example.com?api_key=secret'))).toBeNull()
    expect(credentialBinding({ ...provider(), authType: 'oauth' })).toBeNull()
    expect(credentialBinding({ ...provider(), settings: { extraHeaders: { Authorization: 'secret' } } })).toBeNull()
  })
  it('restores only exact empty provider slots, including a unique equivalent custom provider ID', () => {
    const { vault } = collectCredentials({ list: () => [provider()], getKeys: () => [fixture] }, 1000)
    const replaceKeys = vi.fn()
    const local = { list: () => [provider('new-device')], getKeys: () => [], replaceKeys }
    expect(restoreCredentials(vault, local)).toEqual({ restored: ['new-device'], keys: 1, skipped: 0 })
    expect(replaceKeys).toHaveBeenCalledWith('new-device', [
      expect.objectContaining({ key: fixture.key, isEnabled: true })
    ])
    replaceKeys.mockClear()
    expect(restoreCredentials(vault, { ...local, getKeys: () => [{ ...fixture, isEnabled: false }] }).keys).toBe(0)
    expect(
      restoreCredentials(vault, { ...local, list: () => [provider('apiko', 'https://other.example.com/v1')] }).keys
    ).toBe(0)
    expect(credentialRestorePlan(vault, { ...local, list: () => [provider('one'), provider('two')] }).size).toBe(0)
    expect(replaceKeys).not.toHaveBeenCalled()
  })
})
