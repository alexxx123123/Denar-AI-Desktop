import { safeStorage } from 'electron'

import {
  DENAR_PROTECTED_GITHUB_PREFIX as PREFIX,
  isDenarGitHubReadOnlyEndpoint
} from '@shared/ai/denarIntegrationCatalog'

import { McpConfigurationError } from './mcpConfigurationError'

export interface GitHubCredentialCipher {
  available(): boolean
  encrypt(value: string): string
  decrypt(value: string): string
}

const osCipher: GitHubCredentialCipher = {
  available: () =>
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'),
  encrypt: (value) => safeStorage.encryptString(value).toString('base64'),
  decrypt: (value) => safeStorage.decryptString(Buffer.from(value, 'base64'))
}

export function hasProtectedGitHubHeader(headers?: Record<string, string>): boolean {
  return Object.values(headers ?? {}).some((value) => value.startsWith(PREFIX))
}

function validateBinding(url: string | undefined, key: string): void {
  if (!isDenarGitHubReadOnlyEndpoint(url) || key.toLowerCase() !== 'authorization') {
    throw new McpConfigurationError(
      'Protected GitHub credentials can only be used with the official read-only endpoint.'
    )
  }
}

function readProtected(value: string, cipher: GitHubCredentialCipher): string {
  if (!cipher.available()) throw new McpConfigurationError('Secure credential storage is unavailable on this device.')
  try {
    const decoded = JSON.parse(cipher.decrypt(value.slice(PREFIX.length))) as { kind?: string; authorization?: string }
    if (
      decoded.kind !== PREFIX ||
      typeof decoded.authorization !== 'string' ||
      !/^Bearer [^\s]+$/i.test(decoded.authorization)
    ) {
      throw new Error('Invalid credential')
    }
    return decoded.authorization
  } catch {
    throw new McpConfigurationError(
      'The protected GitHub credential cannot be unlocked on this device. Replace it in Headers.'
    )
  }
}

/** Only the official Denar GitHub preset is affected. Existing generic MCP configs are unchanged. */
export function protectGitHubHeaders(
  url: string | undefined,
  headers: Record<string, string> | undefined,
  cipher: GitHubCredentialCipher = osCipher
): Record<string, string> | undefined {
  if (!headers) return headers
  const result = { ...headers }
  const authKeys = Object.keys(headers).filter((key) => key.toLowerCase() === 'authorization')
  if (isDenarGitHubReadOnlyEndpoint(url) && authKeys.length > 1) {
    throw new McpConfigurationError('Use only one GitHub Authorization header.')
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value.startsWith(PREFIX)) {
      validateBinding(url, key)
      readProtected(value, cipher)
    } else if (isDenarGitHubReadOnlyEndpoint(url) && key.toLowerCase() === 'authorization') {
      if (!/^Bearer [^\s]+$/i.test(value))
        throw new McpConfigurationError('Use Authorization=Bearer followed by your GitHub token.')
      if (!cipher.available())
        throw new McpConfigurationError('Secure credential storage is unavailable. The GitHub token was not saved.')
      result[key] = PREFIX + cipher.encrypt(JSON.stringify({ kind: PREFIX, authorization: value }))
    }
  }
  return result
}

/** Decrypt only in the main process immediately before the connection. */
export function resolveGitHubHeaders(
  url: string | undefined,
  headers: Record<string, string> | undefined,
  cipher: GitHubCredentialCipher = osCipher
): Record<string, string> | undefined {
  if (!headers) return headers
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => {
      if (!value.startsWith(PREFIX)) return [key, value]
      validateBinding(url, key)
      return [key, readProtected(value, cipher)]
    })
  )
}
