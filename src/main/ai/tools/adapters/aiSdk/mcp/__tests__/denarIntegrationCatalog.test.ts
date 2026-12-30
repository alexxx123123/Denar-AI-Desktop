import { describe, expect, it } from 'vitest'

import {
  createDenarIntegrationDraft,
  DENAR_INTEGRATIONS,
  detectDenarReadIntegration,
  findDenarIntegrationServer
} from '@shared/ai/denarIntegrationCatalog'
import { resolveMcpSourceToolAccess } from '@shared/ai/tools/mcpSourcePolicy'
import { CreateMcpServerSchema } from '@shared/data/api/schemas/mcpServers'
import type { McpServer } from '@shared/data/types/mcpServer'

describe('Denar app directory', () => {
  it.each(['github', 'notion'])(
    'creates a disabled, untrusted config and forces every tool to request approval: %s',
    (id) => {
      const draft = createDenarIntegrationDraft(id)!
      expect(CreateMcpServerSchema.safeParse(draft).success).toBe(true)
      expect(draft.isActive).toBe(false)
      expect(draft.isTrusted).toBe(false)
      expect(draft.headers).toBeUndefined()
      expect(draft.env).toBeUndefined()
      const server = { ...draft, id: 'id', isActive: true } as McpServer
      expect(resolveMcpSourceToolAccess(server, { name: 'arbitrary_future_tool' }).approval).toBe('prompt')
    }
  )

  it('does not configure an unsupported OAuth service automatically', () => {
    expect(createDenarIntegrationDraft('gmail')).toBeUndefined()
    expect(createDenarIntegrationDraft('microsoft')).toBeUndefined()
  })

  it('matches the actual provider endpoint rather than an untrusted display name', () => {
    const integration = DENAR_INTEGRATIONS[0]
    const real = { ...createDenarIntegrationDraft('github'), id: 'real' } as McpServer
    const imposter = { ...real, id: 'imposter', baseUrl: 'https://example.com/mcp' }
    expect(findDenarIntegrationServer(integration, [imposter])).toBeUndefined()
    expect(findDenarIntegrationServer(integration, [imposter, real])).toBe(real)
  })

  it('recognizes an existing full access connection instead of adding a duplicate', () => {
    const full = {
      ...createDenarIntegrationDraft('github'),
      id: 'full',
      isActive: true,
      baseUrl: 'https://api.githubcopilot.com/mcp/x/all'
    } as McpServer
    expect(findDenarIntegrationServer(DENAR_INTEGRATIONS[0], [full])).toBe(full)
  })

  it.each(['Check GitHub workflow status', 'Find my Notion pages'])('recognizes bounded read task: %s', (text) => {
    expect(detectDenarReadIntegration(text)).toBeDefined()
  })

  it.each([
    'Find GitHub and Notion',
    'Delete my GitHub repository',
    'Search GitHub then send an email',
    'Check previous GitHub build',
    'Explain GitHub Actions',
    'Find my Gmail'
  ])('keeps mixed, unsafe and unsupported requests on normal discovery: %s', (text) => {
    expect(detectDenarReadIntegration(text)).toBeUndefined()
  })
})
