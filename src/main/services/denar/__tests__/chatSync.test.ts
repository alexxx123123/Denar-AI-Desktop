import { randomBytes } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { copyId, deriveChatKey, openChat, openTitle, sealChat } from '../chatSync'

const payload = {
  origin: '11111111-1111-4111-8111-111111111111',
  title: 'Private conversation',
  messages: [{ role: 'user' as const, text: 'Private message' }]
}
describe('Denar encrypted conversation versions', () => {
  it('round trips, hides text and title, deduplicates content and randomizes ciphertext', () => {
    const key = randomBytes(32)
    const a = sealChat(key, payload)
    const b = sealChat(key, payload)
    expect(a.name).toBe(b.name)
    expect(a.body).not.toBe(b.body)
    expect(a.body + a.description + a.name).not.toContain('Private')
    expect(openChat(key, a.name, a.body)).toEqual(payload)
    expect(openTitle(key, a.name, a.description)).toBe(payload.title)
    expect(copyId(a.name)).toBe(copyId(b.name))
  })
  it('keeps edits as different copies and rejects swapped, wrong-key, or tampered versions', () => {
    const key = randomBytes(32)
    const a = sealChat(key, payload)
    const b = sealChat(key, { ...payload, title: 'Edited' })
    expect(copyId(a.name)).not.toBe(copyId(b.name))
    expect(() => openChat(key, b.name, a.body)).toThrow()
    expect(() => openTitle(key, b.name, a.description)).toThrow()
    expect(() => openChat(randomBytes(32), a.name, a.body)).toThrow()
    const damaged = JSON.parse(a.body)
    damaged.tag = '0'.repeat(32)
    expect(() => openChat(key, a.name, JSON.stringify(damaged))).toThrow()
  })
  it('derives the same account-scoped key on different devices and rejects short passphrases', async () => {
    const a = await deriveChatKey('Test@example.com', 'a long test passphrase')
    const b = await deriveChatKey('test@example.com', 'a long test passphrase')
    expect(a).toEqual(b)
    expect(a).not.toEqual(await deriveChatKey('other@example.com', 'a long test passphrase'))
    await expect(deriveChatKey('test@example.com', 'short')).rejects.toThrow()
  })
  it('rejects non-text roles and oversized data', () => {
    const key = randomBytes(32)
    expect(() => sealChat(key, { ...payload, messages: [{ role: 'system' as 'user', text: 'secret' }] })).toThrow()
    expect(() =>
      sealChat(key, {
        ...payload,
        messages: Array.from({ length: 3 }, () => ({ role: 'user', text: 'x'.repeat(1000000) }))
      })
    ).toThrow()
  })
})
