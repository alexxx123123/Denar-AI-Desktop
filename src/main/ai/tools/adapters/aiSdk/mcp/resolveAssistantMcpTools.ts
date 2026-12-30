/**
 * Resolve MCP tool IDs an assistant can use. Called when a request
 * doesn't carry explicit `mcpToolIds`.
 */

import { application } from '@application'
import { assistantDataService } from '@data/services/AssistantService'
import { loggerService } from '@logger'
import { chatResource, chatTool } from '@main/ai/toolApproval/chatGate'
import { mcpServerService } from '@main/data/services/McpServerService'
import {
  DENAR_INTEGRATIONS,
  DENAR_GITHUB_REPOSITORIES_TOOL,
  isDenarGitHubEndpoint,
  isDenarGitHubReadOnlyEndpoint,
  type DenarIntegration,
  findDenarIntegrationServer
} from '@shared/ai/denarIntegrationCatalog'
import type { Assistant, McpMode } from '@shared/data/types/assistant'
import type { McpServer } from '@shared/data/types/mcpServer'
import { getEffectiveMcpMode, isBrowserMcpServer } from '@shared/utils/mcp'

const logger = loggerService.withContext('resolveAssistantMcpTools')

/**
 * Upper bound on how long a chat request waits for `warmToolsCache` on a cold
 * cache. Trade-off: long enough for a healthy server's cold-start refresh
 * (connect + listTools) to land, short enough that an unreachable server —
 * whose connect timeout floor is 3 minutes (`MCP_CONNECT_TIMEOUT_FLOOR_MS`) —
 * cannot stall the first chat message after startup.
 */
const WARM_TOOLS_TIMEOUT_MS = 10_000

/**
 * Race the warm against `WARM_TOOLS_TIMEOUT_MS`; returns `false` on timeout.
 * The underlying refresh is deliberately NOT aborted — it stays single-flighted
 * inside `McpCatalogService` and finishes in the background, so the next
 * request reads a populated cache; this request degrades to whatever the
 * cache-only `listTools` currently holds.
 */
async function warmToolsCacheWithTimeout(serverId: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      application
        .get('McpCatalogService')
        .warmToolsCache(serverId)
        .then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), WARM_TOOLS_TIMEOUT_MS)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function resolveServersForAssistant(assistant: Assistant, mode: McpMode): McpServer[] {
  const linkedIds = mode === 'auto' ? null : new Set(assistant.mcpServerIds)
  // Manual mode with nothing linked can only resolve to an empty set — skip the query. Every chat
  // request reaches here (the resource-tool gate), and 'manual' is the default mode.
  if (linkedIds?.size === 0) return []
  const { items: activeServers } = mcpServerService.list({ isActive: true })
  return activeServers.filter((server) => !isBrowserMcpServer(server) && (!linkedIds || linkedIds.has(server.id)))
}

/**
 * Resources have no per-item entry in a server's `toolSettings` (those
 * hold tool names), so a resource inherits the server-wide rule — the `mcp__{server}__*` wildcard
 * that already governs every tool on that server. A server whose tools are all disabled must not
 * become readable through the back door of its resources.
 */
export function isMcpResourceAccessDisabled(server: McpServer): boolean {
  return !chatResource(server).enabled
}

/**
 * The assistant's in-scope servers that declared the `resources` capability — the gate and the
 * reachable set for the `mcp_resource_*` tools.
 *
 * Reads capabilities off already-connected clients only: this runs on the chat hot path (and again
 * inside every tool call), so it must never open a connection. A server that has not connected yet
 * simply doesn't expose its resources this turn; the tools appear once it has.
 *
 * `frozenServerIds` is the set resolved when the request was built. Passing it makes execution
 * narrowing-only: a server that disconnects mid-turn drops out, but one that connects (or gets
 * linked) after the request started cannot join the readable set.
 */
export function resolveMcpResourceServers(
  assistant: Assistant | undefined,
  frozenServerIds?: ReadonlySet<string>
): McpServer[] {
  if (!assistant) return []
  const mode = getEffectiveMcpMode(assistant)
  if (mode === 'disabled') return []
  return resolveServersForAssistant(assistant, mode).filter(
    (server) =>
      (!frozenServerIds || frozenServerIds.has(server.id)) &&
      !isMcpResourceAccessDisabled(server) &&
      !!application.get('McpRuntimeService').getConnectedServerCapabilities(server.id)?.resources
  )
}

/** A turn-local choice only: selecting a server never changes its access or approval settings. */
function smartServerMatches(query: string, servers: McpServer[]): McpServer[] {
  const words = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  const positive = query.replace(/\b(?:do not|don't|never)\s+[^.!?]*/gi, '')
  const text = ' ' + words(positive) + ' '
  if (
    !/\b(?:use|list|find|search|show|read|check|fetch|get|look up|send|create|update|edit|delete|open|book|schedule|push|commit|merge|review|close|reopen|rename|trigger|rerun|publish|upload|dispatch|fix)\b/i.test(
      positive
    )
  )
    return []
  const named = servers.filter((server) => {
    const name = words(server.name)
      .replace(/\b(?:mcp|server|connector|plugin)\b/g, '')
      .trim()
    return name.length >= 3 && text.includes(' ' + name + ' ')
  })
  const known = DENAR_INTEGRATIONS.flatMap((integration) => {
    const explicit = text.includes(' ' + words(integration.name) + ' ')
    const repositories =
      integration.id === 'github' &&
      /\b(?:my|our)\b/i.test(positive) &&
      /\b(?:repo|repos|repository|repositories)\b/i.test(positive) &&
      !/\b(?:local|on disk|on my (?:computer|pc|machine)|working tree)\b/i.test(positive)
    const remoteWork =
      integration.id === 'github' &&
      /\b(?:create|open|merge|review|close|reopen|check|list)\b/i.test(positive) &&
      /\b(?:pull requests?|prs?)\b/i.test(positive) &&
      !/\b(?:how (?:do|can|to)|explain|what is|gitlab|bitbucket|local|on disk)\b/i.test(positive)
    const server = explicit || repositories || remoteWork ? findDenarIntegrationServer(integration, servers) : undefined
    return server ? [server] : []
  })
  return [...new Map([...named, ...known].map((server) => [server.id, server])).values()]
}

// Use provider tool names, not model-generated schemas. Unrecognized multi-step tasks keep discovery.
function selectGitHubTools<
  T extends { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }
>(query: string, positive: string, tools: T[], server: McpServer): T[] | undefined {
  const readOnlyRequest =
    /\bread[- ]only\b/i.test(query) ||
    /\b(?:do not|don't|never)\s+(?:modify|change|write|edit|make changes)\b/i.test(query)
  const writable =
    /\b(?:create|update|edit|delete|write|modify|push|commit|merge|close|reopen|rename|trigger|rerun|publish|upload|dispatch|fix)\b/i.test(
      positive
    )
  const readable = /\b(?:list|show|find|search|read|check|fetch|get|look up|inspect)\b/i.test(positive)
  const nameOf = (tool: T) => tool.name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
  const onlyReads = readOnlyRequest || (readable && !writable)
  const pool =
    onlyReads && !isDenarGitHubReadOnlyEndpoint(server.baseUrl)
      ? tools.filter(
          (tool) =>
            tool.annotations?.destructiveHint !== true &&
            (tool.annotations?.readOnlyHint === true ||
              (tool.annotations?.readOnlyHint === undefined &&
                /^(?:get|list|search|read|check)_|_read$/.test(nameOf(tool))))
        )
      : tools
  const direct = pool.filter((tool) => tool.name === DENAR_GITHUB_REPOSITORIES_TOOL)
  if (
    !writable &&
    !/\b(?:and|then|also|compare)\b/i.test(positive) &&
    /\b(?:list|show|find|search)\b/i.test(positive) &&
    /\b(?:my|our)\b/i.test(positive) &&
    /\b(?:repos?|repositor(?:y|ies))\b/i.test(positive) &&
    !/\b(?:local|on disk|on my (?:computer|pc|machine)|working tree)\b/i.test(positive) &&
    direct.length
  )
    return direct

  if (!writable && !readOnlyRequest && !readable) return undefined
  const families: RegExp[] = []
  const repoQuery = /\b(?:repository|repositories|repos?)\b/i.test(positive)
  if (
    /\b(?:files?|code|commits?|push|patch|branches?|branch|source|contents?)\b/i.test(positive) ||
    (repoQuery && /\b(?:fix|write|modify|edit|update|patch)\b/i.test(positive))
  )
    families.push(/(?:^|_)(?:file|files|commit|commits|branch|branches|code)(?:_|$)/)
  if (repoQuery) families.push(/(?:^|_)(?:repository|repositories|repo)(?:_|$)/)
  if (/\b(?:pull requests?|prs?|merge|review)\b/i.test(positive)) families.push(/pull_request|(?:^|_)review(?:_|$)/)
  if (/\b(?:issues?|tickets?|labels?)\b/i.test(positive)) families.push(/(?:^|_)(?:issue|issues|label|labels)(?:_|$)/)
  if (/\b(?:actions?|workflows?|builds?|ci|runs?|jobs?)\b/i.test(positive))
    families.push(/(?:^|_)(?:actions?|workflow|workflows|job|jobs|run|runs)(?:_|$)/)
  if (/\b(?:releases?|tags?)\b/i.test(positive)) families.push(/(?:^|_)(?:release|releases|tag|tags)(?:_|$)/)
  if (onlyReads && !families.length && /\b(?:my account|my profile|signed.in|who am i)\b/i.test(positive)) {
    const identities = pool.filter((tool) => /^(?:get_me|get_profile|get_user_login)$/.test(nameOf(tool)))
    if (identities.length) return identities
  }
  if (families.length && (writable || onlyReads)) {
    // Write tasks may need file/branch reads before making safe changes. Never invent an unavailable tool.
    const selected = pool.filter((tool) => {
      const name = nameOf(tool)
      if (/^(?:delete|remove)_/.test(name) && !/\b(?:delete|remove)\b/i.test(positive)) return false
      if (name.startsWith('merge_') && !/\bmerge\b/i.test(positive)) return false
      return families.some((family) => family.test(name))
    })
    if (selected.length) {
      const identities = repoQuery
        ? pool.filter((tool) => /^(?:get_me|get_profile|get_user_login)$/.test(nameOf(tool)))
        : []
      return [...new Set([...identities, ...selected])]
    }
  }
  return onlyReads ? pool : undefined
}

/** For simple discovery requests, prefer matching read tools; ambiguous requests keep the server catalog. */
function selectSmartTools<
  T extends { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }
>(query: string, tools: T[], server: McpServer): T[] {
  const positive = query.replace(/\b(?:do not|don't|never)\s+[^.!?]*/gi, '')
  if (isDenarGitHubEndpoint(server.baseUrl)) {
    const selection = selectGitHubTools(query, positive, tools, server)
    if (selection !== undefined) return selection
  }
  if (
    !/\b(?:list|show|find|search)\b/i.test(positive) ||
    /\b(?:and|then|also|compare|create|update|delete|merge|write|modify|edit)\b/i.test(positive)
  )
    return tools
  if (
    isDenarGitHubEndpoint(server.baseUrl) &&
    /\b(?:my|our)\b/i.test(positive) &&
    /\b(?:repo|repos|repository|repositories)\b/i.test(positive) &&
    !/\b(?:local|on disk|on my (?:computer|pc|machine)|working tree)\b/i.test(positive)
  ) {
    const direct = tools.filter(({ name }) => name === DENAR_GITHUB_REPOSITORIES_TOOL)
    if (direct.length) return direct
  }
  const subjects = positive.toLowerCase().match(/\b[a-z]{3,}\b/g) ?? []
  const normalize = (word: string) => word.replace(/^(?:repositories|repository|repos|repo)$/, 'repo').replace(/s$/, '')
  const generic = new Set([
    'use',
    'list',
    'show',
    'find',
    'search',
    'connected',
    'plugin',
    'connector',
    'server',
    'the',
    'please',
    'anything',
    'all',
    'with',
    'for',
    'from'
  ])
  const terms = new Set(subjects.filter((word) => !generic.has(word)).map(normalize))
  const matching = tools.filter(({ name }) => {
    if (!/^(?:list|search|find)[_-]/i.test(name)) return false
    const nouns = name.toLowerCase().split(/[_-]/).slice(1).map(normalize)
    return nouns.some((noun) => terms.has(noun))
  })
  if (!matching.length) return tools
  const identity = tools.filter(({ name }) => /^(?:get_me|get_profile|get_user_login)$/i.test(name))
  return [...identity, ...matching]
}

/** Returns `[]` when the assistant is missing, MCP disabled, or no servers linked. */
export async function resolveAssistantMcpToolIds(
  assistantId: string | undefined,
  preferredIntegration?: DenarIntegration,
  smartQuery?: string
): Promise<string[]> {
  let assistant: Assistant | undefined
  if (assistantId) {
    try {
      assistant = assistantDataService.getById(assistantId)
    } catch {
      logger.debug('Assistant not found, skipping MCP resolution', { assistantId })
      return []
    }
  }
  if (!assistant && !smartQuery) {
    logger.debug('Assistant not found, skipping MCP resolution', { assistantId })
    return []
  }

  const mode = assistant ? getEffectiveMcpMode(assistant) : 'manual'
  if (mode === 'disabled') return []

  // Smart Auto may discover relevant active MCP tools in the default empty Manual mode.
  // An explicit manual selection is an override, and Disabled remains absolute.
  const smartDiscovery = Boolean(smartQuery) && (mode === 'auto' || !assistant?.mcpServerIds?.length)
  const eligible = assistant
    ? resolveServersForAssistant(assistant, smartDiscovery ? 'auto' : mode)
    : mcpServerService.list({ isActive: true }).items.filter((server) => !isBrowserMcpServer(server))
  // Manual selection remains the authorization scope; a matching request may still narrow its tools.
  const matched = smartQuery ? smartServerMatches(smartQuery, eligible) : []
  const servers = smartDiscovery && matched.length ? matched : mode === 'manual' && smartDiscovery ? [] : eligible
  if (servers.length === 0) return []

  const listServer = async (server: McpServer) => {
    const catalog = application.get('McpCatalogService')
    // Warm before listing: `listTools` is cache-only, so a cold cache used to
    // resolve to a silent empty tool set (the request then ran without the
    // assistant's MCP tools — same assistant, different turns, different
    // tools). `warmToolsCache` awaits a live refresh when cold, resolves
    // immediately when populated, and respects the dead-server backoff —
    // but the wait is capped so this chat hot path can never hang on a
    // slow connect (see `WARM_TOOLS_TIMEOUT_MS`).
    const warmed = await warmToolsCacheWithTimeout(server.id)
    if (!warmed) {
      logger.warn('Timed out warming MCP tools cache; falling back to the current (possibly empty) cache', {
        serverId: server.id,
        timeoutMs: WARM_TOOLS_TIMEOUT_MS
      })
    }
    const tools = catalog.listTools(server.id, { audience: 'model' })
    const authorized = tools.filter((tool) => chatTool(server, tool))
    const selected =
      smartQuery && matched.some((item) => item.id === server.id)
        ? selectSmartTools(smartQuery, authorized, server)
        : authorized
    return selected.map((tool) => tool.id)
  }

  // Auto mode alone permits narrowing, not extending the user's authorized server set.
  const preferred =
    mode === 'auto' && !smartQuery && preferredIntegration
      ? findDenarIntegrationServer(preferredIntegration, servers)
      : undefined
  if (preferred) {
    try {
      const ids = await listServer(preferred)
      if (ids.length) return ids
    } catch (error) {
      logger.warn('Preferred integration unavailable; keeping normal tool discovery', { error })
    }
  }
  const perServerResults = await Promise.allSettled(
    servers.filter((server) => server.id !== preferred?.id).map(listServer)
  )

  return perServerResults.flatMap((result) => {
    if (result.status === 'fulfilled') return result.value
    logger.warn('Failed to list tools for an MCP server', { err: result.reason })
    return []
  })
}
