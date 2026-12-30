import type { CreateMcpServerDto } from '@shared/data/api/schemas/mcpServers'
import type { McpServer } from '@shared/data/types/mcpServer'

import { buildMcpWireWildcard } from './tools/mcpSourcePolicy'

export interface DenarIntegration {
  id: string
  name: string
  descriptionKey: string
  documentation: string
  endpoint?: string
}

export const DENAR_PROTECTED_GITHUB_PREFIX = 'denar-protected-github:v1:'

export const DENAR_GITHUB_REPOSITORIES_TOOL = 'denar_list_my_repositories'

export const DENAR_GITHUB_FULL_ENDPOINT = 'https://api.githubcopilot.com/mcp/x/all'
export const DENAR_GITHUB_READONLY_ENDPOINT = DENAR_GITHUB_FULL_ENDPOINT + '/readonly'

export function isDenarGitHubReadOnlyEndpoint(url?: string): boolean {
  return url === DENAR_GITHUB_READONLY_ENDPOINT || url === DENAR_GITHUB_READONLY_ENDPOINT + '/'
}

export function isDenarGitHubFullEndpoint(url?: string): boolean {
  return url === DENAR_GITHUB_FULL_ENDPOINT || url === DENAR_GITHUB_FULL_ENDPOINT + '/'
}

export function isDenarGitHubEndpoint(url?: string): boolean {
  return isDenarGitHubReadOnlyEndpoint(url) || isDenarGitHubFullEndpoint(url)
}

/** Only provider-published endpoints. Google/Microsoft require separate OAuth client setup. */
export const DENAR_INTEGRATIONS: readonly DenarIntegration[] = [
  {
    id: 'github',
    name: 'GitHub',
    descriptionKey: 'denar.integrations.github',
    documentation: 'https://github.com/github/github-mcp-server/blob/main/docs/server-configuration.md',
    endpoint: DENAR_GITHUB_READONLY_ENDPOINT
  },
  {
    id: 'notion',
    name: 'Notion',
    descriptionKey: 'denar.integrations.notion',
    documentation: 'https://developers.notion.com/guides/mcp/get-started-with-mcp',
    endpoint: 'https://mcp.notion.com/mcp'
  },
  ...['Gmail', 'Google Drive', 'Google Calendar', 'Google Docs', 'Google Sheets', 'Google Slides', 'Google Tasks'].map(
    (name) => ({
      id: name.toLowerCase().replaceAll(' ', '-'),
      name,
      descriptionKey: 'denar.integrations.google',
      documentation: 'https://developers.google.com/workspace/guides/configure-mcp-servers'
    })
  ),
  {
    id: 'microsoft',
    name: 'Microsoft 365',
    descriptionKey: 'denar.integrations.microsoft',
    documentation: 'https://learn.microsoft.com/graph/auth-v2-user'
  }
]

export function findDenarIntegrationServer(integration: DenarIntegration, servers: readonly McpServer[]) {
  if (!integration.endpoint) return undefined
  const normalize = (url: string) => url.replace(/\/+$/, '')
  const matches = servers.filter(
    (server) =>
      server.type === 'streamableHttp' &&
      server.baseUrl !== undefined &&
      (integration.id === 'github'
        ? isDenarGitHubEndpoint(server.baseUrl)
        : normalize(server.baseUrl) === normalize(integration.endpoint!))
  )
  // Prefer an enabled config, but never overwrite or create a duplicate.
  return matches.find((server) => server.isActive) ?? matches[0]
}

/** Creating a draft does not grant trust, perform network I/O or enable any tool. */
export function createDenarIntegrationDraft(id: string): CreateMcpServerDto | undefined {
  const item = DENAR_INTEGRATIONS.find((integration) => integration.id === id)
  if (!item?.endpoint) return undefined
  return {
    name: item.name,
    type: 'streamableHttp',
    baseUrl: item.endpoint,
    reference: item.documentation,
    isActive: false,
    installSource: 'manual',
    isTrusted: false,
    toolSettings: { [buildMcpWireWildcard(item.name)]: { autoApprove: false } }
  }
}

/** Narrow only explicit, single-service, read-only requests; all uncertain requests keep normal discovery. */
export function detectDenarReadIntegration(text: string): DenarIntegration | undefined {
  const query = text.trim()
  if (
    query.length > 300 ||
    !/^(?:please )?(?:find|search|list|show|read|check|look up)\b/i.test(query) ||
    /\b(?:and|then|also|or|compare|send|write|edit|update|create|delete|merge|publish|deploy|install|using|from the web|website|browse|previous|above|attached)\b/i.test(
      query
    )
  )
    return undefined
  const matches = DENAR_INTEGRATIONS.filter((integration) =>
    new RegExp('\\b' + integration.name.replaceAll(' ', '\\s+') + '\\b', 'i').test(query)
  )
  return matches.length === 1 && matches[0].endpoint ? matches[0] : undefined
}
