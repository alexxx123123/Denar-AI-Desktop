import type { CallToolResult, Tool } from '@modelcontextprotocol/client'
import { net } from 'electron'

import { resolveGitHubHeaders } from '@main/utils/denarGitHubCredential'
import {
  DENAR_GITHUB_REPOSITORIES_TOOL,
  DENAR_PROTECTED_GITHUB_PREFIX,
  isDenarGitHubReadOnlyEndpoint
} from '@shared/ai/denarIntegrationCatalog'
import type { McpServer } from '@shared/data/types/mcpServer'

export function supportsDenarGitHubRepositories(server: McpServer): boolean {
  return (
    server.isActive &&
    server.type === 'streamableHttp' &&
    isDenarGitHubReadOnlyEndpoint(server.baseUrl) &&
    Object.entries(server.headers ?? {}).some(
      ([key, value]) => key.toLowerCase() === 'authorization' && value.startsWith(DENAR_PROTECTED_GITHUB_PREFIX)
    )
  )
}

export const denarGitHubRepositoriesTool: Tool = {
  name: DENAR_GITHUB_REPOSITORIES_TOOL,
  description:
    'List repositories owned by the authenticated GitHub account using the official read-only GitHub REST API. Optional name filter ignores spaces, hyphens and case. Use this for my repositories, not repository search. Results distinguish authenticated access from public repository metadata and identify incomplete results.',
  inputSchema: {
    type: 'object',
    properties: {
      nameFilter: {
        type: 'string',
        maxLength: 100,
        description: 'Optional repository name, e.g. project name. Omit for all owned repositories.'
      }
    },
    additionalProperties: false
  },
  _meta: { ui: { visibility: ['model'] } },
  annotations: { title: 'List my GitHub repositories', readOnlyHint: true, destructiveHint: false, openWorldHint: true }
}

class GitHubListError extends Error {}

type Repository = { name: string; full_name: string; private: boolean; html_url: string }
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const validLogin = /^[a-zA-Z0-9-]{1,100}$/
const validName = /^[a-zA-Z0-9_.-]{1,100}$/
const result = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
const failure = (message: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: message }] })

/** Fetch only fixed GitHub REST paths, never forward credentials across redirects. */
export async function listDenarGitHubRepositories(
  authorization: string,
  args: unknown,
  signal: AbortSignal,
  checkDispatch: () => void,
  fetcher: typeof fetch = net.fetch.bind(net) as typeof fetch
): Promise<CallToolResult> {
  if (!/^Bearer [^\s]+$/i.test(authorization)) return failure('GitHub authorization unavailable. Reconnect the plugin.')
  if (
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    Object.keys(args).some((key) => key !== 'nameFilter') ||
    ('nameFilter' in args && (typeof args.nameFilter !== 'string' || args.nameFilter.length > 100))
  )
    return failure('Invalid repository list arguments.')
  const filter = normalize('nameFilter' in args ? (args.nameFilter as string) : '')
  if ('nameFilter' in args && (args.nameFilter as string).trim() && !filter)
    return failure('Repository name filter does not contain valid GitHub name characters.')
  const effectiveSignal = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  const request = async (path: string): Promise<unknown> => {
    checkDispatch()
    effectiveSignal.throwIfAborted()
    const response = await fetcher('https://api.github.com' + path, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      signal: effectiveSignal,
      headers: {
        Authorization: authorization,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    })
    if (!response.ok) {
      if (response.status === 401)
        throw new GitHubListError('GitHub authentication failed (401). Reconnect or replace the token.')
      if (response.status === 403 || response.status === 429)
        throw new GitHubListError(
          'GitHub refused the repository request (403/429). Check token metadata permissions or rate limits.'
        )
      throw new GitHubListError('GitHub repository request failed (HTTP ' + response.status + ').')
    }
    return response.json()
  }
  const enumerate = async (path: string, owner?: string) => {
    const matches = new Map<string, Repository>()
    let inspected = 0
    let complete = false
    for (let page = 1; page <= 5; page++) {
      const data = await request(path + '&per_page=100&page=' + page)
      if (!Array.isArray(data)) throw new GitHubListError('GitHub returned an invalid repository list.')
      inspected += data.length
      for (const item of data) {
        const name = item?.name,
          login = item?.owner?.login
        if (
          typeof name !== 'string' ||
          !validName.test(name) ||
          typeof login !== 'string' ||
          !validLogin.test(login) ||
          typeof item.private !== 'boolean'
        )
          throw new GitHubListError('GitHub returned an invalid repository record.')
        if (owner && (login.toLowerCase() !== owner.toLowerCase() || item.private)) continue
        if (!normalize(name).includes(filter)) continue
        const full_name = login + '/' + name
        matches.set(full_name.toLowerCase(), {
          name,
          full_name,
          private: item.private,
          html_url: 'https://github.com/' + full_name
        })
      }
      if (data.length < 100) {
        complete = true
        break
      }
    }
    return { repositories: [...matches.values()].slice(0, 100), inspected, complete: complete && matches.size <= 100 }
  }
  try {
    const owned = await enumerate('/user/repos?affiliation=owner&visibility=all')
    if (owned.repositories.length || !owned.complete)
      return result({ source: 'authenticated_owned_repositories', ...owned })
    // Empty scoped results do not prove that the account owns no public repositories.
    const profile = await request('/user')
    if (
      !profile ||
      typeof profile !== 'object' ||
      !('login' in profile) ||
      typeof profile.login !== 'string' ||
      !validLogin.test(profile.login) ||
      !('public_repos' in profile) ||
      typeof profile.public_repos !== 'number'
    )
      throw new GitHubListError('GitHub returned an invalid authenticated profile.')
    if (profile.public_repos === 0)
      return result({ source: 'authenticated_owned_repositories', account: profile.login, ...owned })
    const publicRepos = await enumerate(
      '/users/' + encodeURIComponent(profile.login) + '/repos?type=owner',
      profile.login
    )
    return result({
      source: 'authenticated_public_owner_listing',
      account: profile.login,
      ...publicRepos,
      note: 'Only public repository metadata verified; the token-scoped owned list had no matching repositories. Private repository access is not verified.'
    })
  } catch (error) {
    if (signal.aborted) signal.throwIfAborted()
    // Only locally generated, bounded messages may reach the model; credentials and response bodies stay private.
    const message =
      error instanceof GitHubListError
        ? error.message
        : 'GitHub repository listing could not be completed. Check connection, approval and token permissions.'
    return failure(message)
  }
}

export async function executeDenarGitHubRepositories(
  server: McpServer,
  args: unknown,
  signal: AbortSignal,
  checkDispatch: () => void
) {
  if (!supportsDenarGitHubRepositories(server))
    return failure('Authenticated repository listing is unavailable for this connection.')
  checkDispatch()
  const auth = Object.entries(resolveGitHubHeaders(server.baseUrl, server.headers) ?? {}).find(
    ([key]) => key.toLowerCase() === 'authorization'
  )?.[1]
  if (!auth) return failure('GitHub authorization unavailable. Reconnect the plugin.')
  return listDenarGitHubRepositories(auth, args, signal, checkDispatch)
}
