import { describe, expect, it, vi } from 'vitest'

import { DENAR_GITHUB_READONLY_ENDPOINT as endpoint } from '@shared/ai/denarIntegrationCatalog'

import { hasProtectedGitHubHeader, protectGitHubHeaders, resolveGitHubHeaders } from '../denarGitHubCredential'

const secret = 'Bearer fixture-secret'
function makeCipher() {
  const vault = new Map<string, string>()
  return {
    available: vi.fn(() => true),
    encrypt: vi.fn((value: string) => {
      const handle = 'ciphertext-' + vault.size
      vault.set(handle, value)
      return handle
    }),
    decrypt: vi.fn((handle: string) => {
      if (!vault.has(handle)) throw new Error('invalid ciphertext')
      return vault.get(handle)!
    })
  }
}

describe('Denar GitHub protected headers', () => {
  it('keeps plaintext out of persisted config and recovers only in main', () => {
    const cipher = makeCipher()
    const protectedHeaders = protectGitHubHeaders(
      endpoint,
      { Authorization: secret, Accept: 'application/json' },
      cipher
    )!
    expect(JSON.stringify(protectedHeaders)).not.toContain(secret)
    expect(hasProtectedGitHubHeader(protectedHeaders)).toBe(true)
    expect(resolveGitHubHeaders(endpoint, protectedHeaders, cipher)).toEqual({
      Authorization: secret,
      Accept: 'application/json'
    })
    expect(protectGitHubHeaders(endpoint, protectedHeaders, cipher)).toEqual(protectedHeaders)
    expect(cipher.encrypt).toHaveBeenCalledTimes(1)
  })

  it('reuses the encrypted authorization only on the two official GitHub modes', () => {
    const cipher = makeCipher()
    const saved = protectGitHubHeaders(endpoint, { Authorization: secret }, cipher)!
    const full = 'https://api.githubcopilot.com/mcp/x/all'
    expect(protectGitHubHeaders(full, saved, cipher)).toEqual(saved)
    expect(resolveGitHubHeaders(full, saved, cipher)).toEqual({ Authorization: secret })
    expect(JSON.stringify(protectGitHubHeaders(full, { Authorization: secret }, cipher))).not.toContain(secret)
  })

  it('fails closed without secure storage and on another device', () => {
    const cipher = makeCipher()
    const protectedHeaders = protectGitHubHeaders(endpoint, { Authorization: secret }, cipher)!
    expect(() => resolveGitHubHeaders(endpoint, protectedHeaders, makeCipher())).toThrow('cannot be unlocked')
    cipher.available.mockReturnValue(false)
    expect(() => protectGitHubHeaders(endpoint, { Authorization: secret }, cipher)).toThrow('not saved')
    expect(() => resolveGitHubHeaders(endpoint, protectedHeaders, cipher)).toThrow('unavailable')
  })

  it.each(['https://example.com/mcp', endpoint + '?redirect=1', undefined])(
    'rejects reuse of a protected credential on %s',
    (url) => {
      const cipher = makeCipher()
      const protectedHeaders = protectGitHubHeaders(endpoint, { Authorization: secret }, cipher)!
      expect(() => resolveGitHubHeaders(url, protectedHeaders, cipher)).toThrow('official GitHub endpoint')
      expect(() => protectGitHubHeaders(url, protectedHeaders, cipher)).toThrow('official GitHub endpoint')
    }
  )

  it('supports replacement and removal without affecting other plugins', () => {
    const cipher = makeCipher()
    expect(protectGitHubHeaders('https://example.org', { Authorization: secret }, cipher)).toEqual({
      Authorization: secret
    })
    expect(protectGitHubHeaders(endpoint, {}, cipher)).toEqual({})
    const replaced = protectGitHubHeaders(endpoint, { authorization: 'Bearer replacement' }, cipher)
    expect(resolveGitHubHeaders(endpoint, replaced, cipher)).toEqual({ authorization: 'Bearer replacement' })
    expect(() => protectGitHubHeaders(endpoint, { Authorization: secret, authorization: secret }, cipher)).toThrow(
      'only one'
    )
    expect(() => protectGitHubHeaders(endpoint, { Authorization: 'no bearer' }, cipher)).toThrow('Authorization=Bearer')
  })
})
