// Encrypted, immutable text-only conversation copies. No credentials or attachments.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt } from 'node:crypto'

import * as z from 'zod'

export const CHAT_PREFIX = 'denar-chat-v1-'
export const AUTO_CHAT_PREFIX = 'denar-autochat-v2-'
export const autoChatNameSchema = z.string().regex(/^denar-autochat-v2-[a-f0-9]{64}-[a-f0-9]{64}\.json$/)
const anyChatNameSchema = z.union([
  autoChatNameSchema,
  z.string().regex(/^denar-chat-v1-[a-f0-9]{64}-[a-f0-9]{64}\.json$/)
])
export const CHAT_LIMIT = 3 * 1024 * 1024
export const chatNameSchema = z.string().regex(/^denar-chat-v1-[a-f0-9]{64}-[a-f0-9]{64}\.json$/)
const payloadSchema = z.strictObject({
  origin: z.string().uuid(),
  title: z.string().min(1).max(255),
  messages: z
    .array(z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().min(1).max(1000000) }))
    .min(1)
    .max(5000)
})
export type ChatPayload = z.infer<typeof payloadSchema>
const envelopeSchema = z.strictObject({
  nonce: z.string().regex(/^[a-f0-9]{24}$/),
  tag: z.string().regex(/^[a-f0-9]{32}$/),
  ciphertext: z.string().regex(/^[A-Za-z0-9+/=]+$/)
})
export async function deriveChatKey(email: string, passphrase: string): Promise<Buffer> {
  if (passphrase.length < 12 || passphrase.length > 256) throw new Error('Use a sync passphrase of 12–256 characters.')
  const salt = createHash('sha256')
    .update('denar-chat-sync-v1:' + email.toLowerCase())
    .digest()
  return new Promise((resolve, reject) =>
    scrypt(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  )
}
function digest(key: Buffer, domain: string, data: string) {
  return createHmac('sha256', key)
    .update(domain + '\0' + data)
    .digest('hex')
}
function seal(key: Buffer, aad: string, text: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(aad))
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return JSON.stringify({
    nonce: nonce.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    ciphertext: ciphertext.toString('base64')
  })
}
function open(key: Buffer, aad: string, sealed: string) {
  if (Buffer.byteLength(sealed) > CHAT_LIMIT) throw new Error('Encrypted conversation is too large.')
  const e = envelopeSchema.parse(JSON.parse(sealed))
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(e.nonce, 'hex'))
  cipher.setAAD(Buffer.from(aad))
  cipher.setAuthTag(Buffer.from(e.tag, 'hex'))
  return Buffer.concat([cipher.update(Buffer.from(e.ciphertext, 'base64')), cipher.final()]).toString('utf8')
}
function identity(key: Buffer, data: ChatPayload, prefix = CHAT_PREFIX) {
  return prefix + digest(key, 'origin', data.origin) + '-' + digest(key, 'version', JSON.stringify(data)) + '.json'
}
export function autoChatIdentity(key: Buffer, input: ChatPayload) {
  const data = payloadSchema.parse(input)
  if (Buffer.byteLength(JSON.stringify(data)) > 2 * 1024 * 1024)
    throw new Error('Conversation is too large for text sync.')
  return identity(key, data, AUTO_CHAT_PREFIX)
}
export function sealChat(key: Buffer, input: ChatPayload, automatic = false) {
  const data = payloadSchema.parse(input)
  const name = identity(key, data, automatic ? AUTO_CHAT_PREFIX : CHAT_PREFIX)
  if (Buffer.byteLength(JSON.stringify(data)) > 2 * 1024 * 1024)
    throw new Error('Conversation is too large for text sync.')
  const body = seal(key, name, JSON.stringify(data))
  if (Buffer.byteLength(body) > CHAT_LIMIT) throw new Error('Conversation is too large for text sync.')
  return { name, body, description: seal(key, name + ':title', data.title) }
}
export function openTitle(key: Buffer, name: string, description: string) {
  anyChatNameSchema.parse(name)
  return z
    .string()
    .min(1)
    .max(255)
    .parse(open(key, name + ':title', description))
}
export function openChat(key: Buffer, name: string, body: string): ChatPayload {
  anyChatNameSchema.parse(name)
  const data = payloadSchema.parse(JSON.parse(open(key, name, body)))
  if (identity(key, data, name.startsWith(AUTO_CHAT_PREFIX) ? AUTO_CHAT_PREFIX : CHAT_PREFIX) !== name)
    throw new Error('Conversation identity mismatch.')
  return data
}
export function copyId(name: string) {
  anyChatNameSchema.parse(name)
  const bytes = createHash('sha256')
    .update('denar-chat-copy:' + name)
    .digest()
    .subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const h = bytes.toString('hex')
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)
}

// Only visible conversation text is transferred. Pending generation is deferred.
export function visibleChatText(
  rows: readonly { role: string; status: string; data: { parts?: readonly { type: string; text?: string }[] } }[]
): ChatPayload['messages'] | null {
  const result: ChatPayload['messages'] = []
  for (const row of rows) {
    if (row.role !== 'user' && row.role !== 'assistant') continue
    if (row.status === 'pending') return null
    const text = (row.data.parts ?? [])
      .flatMap((part) => (part.type === 'text' && typeof part.text === 'string' ? [part.text] : []))
      .join('\n')
    if (text.trim()) result.push({ role: row.role, text })
  }
  return result
}
export function isChatPrefix(prefix: ChatPayload['messages'], full: ChatPayload['messages']) {
  return (
    prefix.length <= full.length &&
    prefix.every((message, i) => message.role === full[i].role && message.text === full[i].text)
  )
}

// Independently versioned encrypted metadata; existing v2 clients still read text.
export const SYNC_META_PREFIX = 'denar-sync-meta-v1-'
export const syncMetaNameSchema = z.string().regex(/^denar-sync-meta-v1-[a-f0-9]{64}\.json$/)
const projectSchema = z.strictObject({ kind: z.literal('project'), id: z.uuidv4(), name: z.string().min(1).max(64) })
const timeSchema = z.number().int().nonnegative().max(8640000000000000)
const topicMetaSchema = z
  .strictObject({
    kind: z.literal('topic'),
    origin: z.uuid(),
    version: autoChatNameSchema,
    createdAt: timeSchema,
    lastActivityAt: timeSchema,
    projectId: z.uuidv4().nullable()
  })
  .refine((r) => r.createdAt <= r.lastActivityAt)
const syncMetaSchema = z.union([projectSchema, topicMetaSchema])
export type SyncMeta = z.infer<typeof syncMetaSchema>
export type TopicSyncMeta = Extract<SyncMeta, { kind: 'topic' }>

export function syncMetaIdentity(key: Buffer, input: SyncMeta) {
  const data = syncMetaSchema.parse(input)
  return SYNC_META_PREFIX + digest(key, 'sync-meta-v1', JSON.stringify(data)) + '.json'
}

export function sealSyncMeta(key: Buffer, input: SyncMeta) {
  const data = syncMetaSchema.parse(input)
  const name = syncMetaIdentity(key, data)
  const body = seal(key, name, JSON.stringify(data))
  if (Buffer.byteLength(body) > 4000) throw new Error('Sync metadata is too large.')
  return { name, body, description: body }
}

export function openSyncMeta(key: Buffer, name: string, body: string): SyncMeta {
  syncMetaNameSchema.parse(name)
  if (Buffer.byteLength(body) > 4000) throw new Error('Sync metadata is too large.')
  const data = syncMetaSchema.parse(JSON.parse(open(key, name, body)))
  if (syncMetaIdentity(key, data) !== name) throw new Error('Sync metadata identity mismatch.')
  return data
}

// Credentials use an independent derived encryption key and an isolated file namespace.
export const VAULT_PREFIX = 'denar-api-vault-v1-'
export const vaultNameSchema = z.string().regex(/^denar-api-vault-v1-[a-f0-9]{64}\.json$/)
export const VAULT_DESCRIPTION = 'Denar encrypted API key backup'
const vaultSchema = z
  .strictObject({
    createdAt: z.number().int().nonnegative(),
    providers: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(256),
          name: z.string().min(1).max(200),
          binding: z.string().regex(/^[a-f0-9]{64}$/),
          keys: z
            .array(
              z.strictObject({
                key: z.string().trim().min(1).max(4096),
                label: z.string().max(100).optional()
              })
            )
            .min(1)
            .max(32)
        })
      )
      .max(64)
  })
  .refine((scope) => new Set(scope.providers.map((p) => p.id)).size === scope.providers.length)
export type CredentialVault = z.infer<typeof vaultSchema>

function withVaultKey<T>(key: Buffer, operation: (vaultKey: Buffer) => T): T {
  const subkey = createHmac('sha256', key).update('denar-api-vault-1-key').digest()
  try {
    return operation(subkey)
  } finally {
    subkey.fill(0)
  }
}

export function sealCredentialVault(key: Buffer, input: CredentialVault) {
  return withVaultKey(key, (subkey) => {
    try {
      const data = JSON.stringify(vaultSchema.parse(input))
      if (Buffer.byteLength(data) > 512 * 1024) throw new Error()
      const name = VAULT_PREFIX + digest(subkey, 'vault-version', data) + '.json'
      return { name, body: seal(subkey, name, data), description: VAULT_DESCRIPTION }
    } catch {
      throw new Error('API key backup is invalid or too large.')
    }
  })
}
export function openCredentialVault(key: Buffer, name: string, body: string): CredentialVault {
  return withVaultKey(key, (subkey) => {
    try {
      vaultNameSchema.parse(name)
      if (Buffer.byteLength(body) > 1024 * 1024) throw new Error()
      const text = open(subkey, name, body)
      const data = vaultSchema.parse(JSON.parse(text))
      if (VAULT_PREFIX + digest(subkey, 'vault-version', text) + '.json' !== name) throw new Error()
      return data
    } catch {
      throw new Error('API key backup could not be verified. Check your sync passphrase.')
    }
  })
}
