import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getByIdMock, listServersMock, warmMock, listToolsMock, warnMock } = vi.hoisted(() => ({
  getByIdMock: vi.fn(),
  listServersMock: vi.fn(),
  warmMock: vi.fn(),
  listToolsMock: vi.fn(),
  warnMock: vi.fn()
}))

vi.mock('@logger', () => ({
  loggerService: { withContext: () => ({ debug: vi.fn(), warn: warnMock, info: vi.fn(), error: vi.fn() }) }
}))
vi.mock('@data/services/AssistantService', () => ({ assistantDataService: { getById: getByIdMock } }))
vi.mock('@main/data/services/McpServerService', () => ({ mcpServerService: { list: listServersMock } }))
vi.mock('@application', () => ({
  application: { get: () => ({ warmToolsCache: warmMock, listTools: listToolsMock }) }
}))

import { DENAR_INTEGRATIONS } from '@shared/ai/denarIntegrationCatalog'

import { resolveAssistantMcpToolIds } from '../resolveAssistantMcpTools'

const SERVER = { id: 'srv-1', name: '@cherry/filesystem', isActive: true }
const TOOLS = [
  { id: 'mcp__fs__read', name: 'read' },
  { id: 'mcp__fs__ls', name: 'ls' }
]

function assistant(overrides: Record<string, unknown> = {}) {
  return { id: 'a1', mcpServerIds: ['srv-1'], settings: {}, ...overrides }
}

beforeEach(() => {
  vi.clearAllMocks()
  listServersMock.mockReturnValue({ items: [SERVER] })
  warmMock.mockResolvedValue(undefined)
  listToolsMock.mockReturnValue(TOOLS)
})

describe('resolveAssistantMcpToolIds', () => {
  it('warms the cache before listing so a cold catalog cannot yield a silent empty set', async () => {
    getByIdMock.mockReturnValue(assistant())
    // Cold until warmed — the pre-fix behavior returned [] here.
    listToolsMock.mockReturnValue([])
    warmMock.mockImplementation(async () => {
      listToolsMock.mockReturnValue(TOOLS)
    })

    const ids = await resolveAssistantMcpToolIds('a1')

    expect(warmMock).toHaveBeenCalledWith('srv-1')
    expect(warmMock.mock.invocationCallOrder[0]).toBeLessThan(listToolsMock.mock.invocationCallOrder.at(-1)!)
    expect(ids).toEqual(['mcp__fs__read', 'mcp__fs__ls'])
  })

  it('caps the warm wait: a hung warm does not block, degrades to the current cache, and warns', async () => {
    vi.useFakeTimers()
    try {
      getByIdMock.mockReturnValue(assistant())
      // Dead server: warm hangs on the connect (3-minute floor) and never settles.
      warmMock.mockReturnValue(new Promise<void>(() => {}))
      listToolsMock.mockReturnValue([])

      const resultPromise = resolveAssistantMcpToolIds('a1')
      await vi.advanceTimersByTimeAsync(10_000)

      expect(await resultPromise).toEqual([])
      expect(listToolsMock).toHaveBeenCalledWith('srv-1', { audience: 'model' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not warn when the warm resolves within the cap', async () => {
    getByIdMock.mockReturnValue(assistant())

    expect(await resolveAssistantMcpToolIds('a1')).toEqual(['mcp__fs__read', 'mcp__fs__ls'])
  })

  it('explicit disabled resolves nothing without touching the catalog', async () => {
    getByIdMock.mockReturnValue(assistant({ settings: { mcpMode: 'disabled' } }))
    expect(await resolveAssistantMcpToolIds('a1')).toEqual([])
    expect(warmMock).not.toHaveBeenCalled()
  })

  it('prioritizes an enabled endpoint only in auto mode and falls back if no authorized tools are returned', async () => {
    const preferred = DENAR_INTEGRATIONS[0]
    const github = { id: 'github', name: 'GitHub', isActive: true, type: 'streamableHttp', baseUrl: preferred.endpoint }
    listServersMock.mockReturnValue({ items: [SERVER, github] })
    getByIdMock.mockReturnValue(assistant({ settings: { mcpMode: 'auto' } }))
    listToolsMock.mockImplementation((id) => (id === 'github' ? [{ id: 'github_read', name: 'read' }] : TOOLS))
    expect(await resolveAssistantMcpToolIds('a1', preferred)).toEqual(['github_read'])
    expect(warmMock).not.toHaveBeenCalledWith(SERVER.id)
    listToolsMock.mockImplementation((id) => (id === 'github' ? [] : TOOLS))
    expect(await resolveAssistantMcpToolIds('a1', preferred)).toEqual(['mcp__fs__read', 'mcp__fs__ls'])
    getByIdMock.mockReturnValue(assistant())
    warmMock.mockClear()
    expect(await resolveAssistantMcpToolIds('a1', preferred)).toEqual(['mcp__fs__read', 'mcp__fs__ls'])
    expect(warmMock).not.toHaveBeenCalledWith('github')
  })

  it('prefers only the direct authenticated repository listing, preserving disabled tool choices', async () => {
    const github = {
      id: 'github',
      name: 'GitHub',
      isActive: true,
      type: 'streamableHttp',
      baseUrl: DENAR_INTEGRATIONS[0].endpoint
    }
    listServersMock.mockReturnValue({ items: [github] })
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: ['github'] }))
    listToolsMock.mockReturnValue([
      { id: 'direct', name: 'denar_list_my_repositories' },
      { id: 'profile', name: 'get_me' },
      { id: 'search', name: 'search_repositories' }
    ])
    const query = 'Use my connected GitHub plugin to list my Denar AI repositories. Do not modify anything.'
    expect(await resolveAssistantMcpToolIds('a1', undefined, query)).toEqual(['direct'])
    listServersMock.mockReturnValue({
      items: [{ ...github, toolSettings: { denar_list_my_repositories: { enabled: false } } }]
    })
    expect(await resolveAssistantMcpToolIds('a1', undefined, query)).toEqual(['profile', 'search'])
  })

  it('automatically exposes only repository discovery tools for the reported prompt with no manual link', async () => {
    const github = {
      id: 'github',
      name: 'GitHub',
      isActive: true,
      type: 'streamableHttp',
      baseUrl: DENAR_INTEGRATIONS[0].endpoint
    }
    listServersMock.mockReturnValue({ items: [SERVER, github] })
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: [], settings: { mcpMode: 'manual' } }))
    listToolsMock.mockImplementation((id) =>
      id === 'github'
        ? [
            { id: 'profile', name: 'get_me' },
            { id: 'repos', name: 'search_repositories' },
            ...Array.from({ length: 87 }, (_, n) => ({ id: 'other-' + n, name: 'unrelated_' + n }))
          ]
        : TOOLS
    )
    const query = 'Use my connected GitHub plugin to list my Denar AI repositories. Do not modify anything.'
    expect(await resolveAssistantMcpToolIds('a1', undefined, query)).toEqual(['profile', 'repos'])
    expect(await resolveAssistantMcpToolIds(undefined, undefined, query)).toEqual(['profile', 'repos'])
    expect(warmMock).not.toHaveBeenCalledWith(SERVER.id)
    expect(await resolveAssistantMcpToolIds('a1')).toEqual([])
    expect(await resolveAssistantMcpToolIds(undefined, undefined, 'List my local repositories on disk')).toEqual([])
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: ['github'], settings: { mcpMode: 'manual' } }))
    expect(await resolveAssistantMcpToolIds('a1', undefined, query)).toEqual(['profile', 'repos'])
  })

  it('automatically selects relevant full-access GitHub write tools and excludes writes for read-only requests', async () => {
    const github = {
      id: 'github',
      name: 'GitHub',
      isActive: true,
      type: 'streamableHttp',
      baseUrl: 'https://api.githubcopilot.com/mcp/x/all'
    }
    listServersMock.mockReturnValue({ items: [SERVER, github] })
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: [] }))
    listToolsMock.mockReturnValue([
      { id: 'direct', name: 'denar_list_my_repositories', annotations: { readOnlyHint: true } },
      { id: 'file', name: 'get_file_contents', annotations: { readOnlyHint: true } },
      { id: 'branch', name: 'create_branch' },
      { id: 'push', name: 'push_files' },
      { id: 'pr', name: 'create_pull_request' },
      { id: 'delete', name: 'delete_file' },
      { id: 'issue', name: 'issue_write' },
      { id: 'actions', name: 'actions_run_trigger' }
    ])
    expect(
      await resolveAssistantMcpToolIds('a1', undefined, 'Push changes to GitHub, create a branch and pull request')
    ).toEqual(expect.arrayContaining(['file', 'branch', 'push', 'pr']))
    expect(
      await resolveAssistantMcpToolIds('a1', undefined, 'Push changes to GitHub, create a branch and pull request')
    ).not.toContain('issue')
    expect(
      await resolveAssistantMcpToolIds('a1', undefined, 'Use GitHub to list my repositories. Do not modify anything.')
    ).toEqual(['direct'])
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Read GitHub files. Do not modify anything.')).toEqual([
      'file'
    ])
    const fixing = await resolveAssistantMcpToolIds('a1', undefined, 'Fix bugs in my GitHub repository')
    expect(fixing).toEqual(expect.arrayContaining(['file', 'branch', 'push']))
    expect(fixing).not.toContain('issue')
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Create a pull request')).toEqual(['pr'])
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'How do I create a pull request?')).toEqual([])
    expect(warmMock).not.toHaveBeenCalledWith(SERVER.id)
  })

  it('discovers other connected MCP servers by name but keeps unrelated turns, manual overrides and disabled mode scoped', async () => {
    const custom = { id: 'custom', name: 'Calendar MCP', isActive: true }
    listServersMock.mockReturnValue({ items: [SERVER, custom] })
    listToolsMock.mockImplementation((id) => (id === 'custom' ? [{ id: 'events', name: 'list_events' }] : TOOLS))
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: [] }))
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Show my Calendar events')).toEqual(['events'])
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Hello')).toEqual([])
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Do not use Calendar.')).toEqual([])
    getByIdMock.mockReturnValue(assistant())
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Show my Calendar events')).toEqual(TOOLS.map((t) => t.id))
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: [], settings: { mcpMode: 'disabled' } }))
    expect(await resolveAssistantMcpToolIds('a1', undefined, 'Show my Calendar events')).toEqual([])
  })

  it('explicit auto resolves all active servers', async () => {
    getByIdMock.mockReturnValue(assistant({ mcpServerIds: [], settings: { mcpMode: 'auto' } }))
    expect(await resolveAssistantMcpToolIds('a1')).toEqual(['mcp__fs__read', 'mcp__fs__ls'])
  })
})
