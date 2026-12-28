import { describe, expect, it } from 'vitest'

import type { McpServer } from '../../../data/types/mcpServer'
import {
  applyMcpBulkToolSettings,
  resolveMcpSourceToolSettings,
  isMcpToolDisabledBySource,
  isMcpToolForcePromptBySource,
  resolveMcpSourceSkillAccess,
  resolveMcpSourceToolAccess
} from '../mcpSourcePolicy'

const server = {
  id: 'docs-id',
  name: 'docs',
  isActive: true,
  toolSettings: {}
} as McpServer

const tool = {
  id: 'mcp__docs__searchDocs_0123456789abcdefabcd',
  name: 'search_docs'
}

describe('mcpSourcePolicy', () => {
  it('defaults Skill reads to prompting and keeps each exact URI independent', () => {
    const uri = 'skill://reports/SKILL.md'
    const configured = {
      ...server,
      skillPermissions: { [uri]: 'auto' as const, 'skill://other/SKILL.md': 'disabled' as const }
    }
    expect(resolveMcpSourceSkillAccess(server, uri)).toEqual({ enabled: true, approval: 'prompt' })
    expect(resolveMcpSourceSkillAccess(configured, uri)).toEqual({ enabled: true, approval: 'auto' })
    expect(resolveMcpSourceSkillAccess(configured, 'skill://other/SKILL.md')).toEqual({
      enabled: false,
      approval: 'prompt'
    })
    expect(resolveMcpSourceSkillAccess(configured, 'skill://new/SKILL.md')).toEqual({
      enabled: true,
      approval: 'prompt'
    })
  })

  it('matches raw name, current id, legacy id, and server wildcard', () => {
    expect(isMcpToolDisabledBySource({ ...server, toolSettings: { search_docs: { enabled: false } } }, tool)).toBe(true)
    expect(isMcpToolDisabledBySource({ ...server, toolSettings: { [tool.id]: { enabled: false } } }, tool)).toBe(true)
    expect(
      isMcpToolDisabledBySource({ ...server, toolSettings: { mcp__docs__searchDocs: { enabled: false } } }, tool)
    ).toBe(true)
    expect(isMcpToolDisabledBySource({ ...server, toolSettings: { 'mcp__docs__*': { enabled: false } } }, tool)).toBe(
      true
    )
    expect(
      isMcpToolDisabledBySource({ ...server, toolSettings: { mcp__other__searchDocs: { enabled: false } } }, tool)
    ).toBe(false)
  })

  it('resolves disabled before force prompt', () => {
    const configured = {
      ...server,
      toolSettings: { search_docs: { enabled: false }, mcp__docs__searchDocs: { autoApprove: false } }
    } as McpServer

    expect(isMcpToolDisabledBySource(configured, tool)).toBe(true)
    expect(isMcpToolForcePromptBySource(configured, tool)).toBe(true)
    expect(resolveMcpSourceToolAccess(configured, tool)).toEqual({ enabled: false, approval: 'prompt' })
  })

  it('resolves source force-prompt for auto-approval opt-out', () => {
    expect(
      resolveMcpSourceToolAccess({ ...server, toolSettings: { search_docs: { autoApprove: false } } }, tool)
    ).toEqual({
      enabled: true,
      approval: 'prompt'
    })
  })
})

describe('bulk permissions', () => {
  const initial = {
    ...server,
    toolSettings: {
      'mcp__docs__*': { autoApprove: false },
      [tool.id]: { autoApprove: false },
      search_docs: { enabled: false }
    }
  }
  const future = { name: 'new_tool' }
  it('clears wildcard and hashed restrictions only for the requested field', () => {
    const updated = { ...initial, toolSettings: applyMcpBulkToolSettings(initial, 'autoApprove', true) }
    expect(resolveMcpSourceToolSettings(updated, tool)).toEqual({ enabled: false, autoApprove: true })
    expect(resolveMcpSourceToolSettings(updated, future)).toEqual({ enabled: true, autoApprove: true })
    expect(initial.toolSettings['mcp__docs__*'].autoApprove).toBe(false)
  })
  it('keeps unknown and later tools manual, but allows exact approvals and resets', () => {
    const updated = { ...initial, toolSettings: applyMcpBulkToolSettings(initial, 'autoApprove', false, [tool]) }
    expect(resolveMcpSourceToolSettings(updated, tool).autoApprove).toBe(true)
    expect(resolveMcpSourceToolSettings(updated, future).autoApprove).toBe(false)
    updated.toolSettings[future.name] = { autoApprove: true }
    expect(resolveMcpSourceToolSettings(updated, future).autoApprove).toBe(true)
    delete updated.toolSettings[future.name]
    expect(resolveMcpSourceToolSettings(updated, future).autoApprove).toBe(false)
    const manual = { ...updated, toolSettings: applyMcpBulkToolSettings(updated, 'autoApprove', false) }
    expect(resolveMcpSourceToolSettings(manual, tool).autoApprove).toBe(false)
  })
  it('bulk disabling and enabling preserves approvals and supports subsequent overrides', () => {
    const disabled = { ...initial, toolSettings: applyMcpBulkToolSettings(initial, 'enabled', false) }
    expect(resolveMcpSourceToolSettings(disabled, future)).toEqual({ enabled: false, autoApprove: false })
    disabled.toolSettings[future.name] = { enabled: true }
    expect(resolveMcpSourceToolSettings(disabled, future)).toEqual({ enabled: true, autoApprove: false })
    const enabled = { ...disabled, toolSettings: applyMcpBulkToolSettings(disabled, 'enabled', true) }
    expect(resolveMcpSourceToolSettings(enabled, tool)).toEqual({ enabled: true, autoApprove: false })
  })
})
