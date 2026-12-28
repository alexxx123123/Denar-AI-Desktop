import type { McpServer, McpToolSettings } from '../../data/types/mcpServer'
import { buildFunctionCallToolName, toCamelCase } from './mcpToolName'

export type McpPolicyTool = {
  id?: string
  name: string
}

export type McpSourceToolAccess = {
  enabled: boolean
  approval: 'auto' | 'prompt'
}

export const remoteSkillTools = {
  list: 'list_mcp_skills',
  load: 'load_mcp_skill',
  read: 'read_mcp_skill_file'
} as const

export function resolveMcpSourceSkillAccess(server: McpServer, skillUri: string): McpSourceToolAccess {
  const permission = server.skillPermissions?.[skillUri] ?? 'prompt'
  return { enabled: permission !== 'disabled', approval: permission === 'auto' ? 'auto' : 'prompt' }
}

export function buildMcpWireWildcard(serverName: string): string {
  return `mcp__${toCamelCase(serverName)}__*`
}

// Reserved policy key, distinct from valid MCP tool names. Exact choices override this default.
export const MCP_BULK_DEFAULT = '@denar/bulk-default'

export function applyMcpBulkToolSettings(
  server: McpServer,
  field: 'enabled' | 'autoApprove',
  value: boolean,
  exceptions: readonly McpPolicyTool[] = []
): McpToolSettings {
  const settings: McpToolSettings = Object.create(null)
  const wildcard = buildMcpWireWildcard(server.name)
  for (const [key, entry] of Object.entries(server.toolSettings ?? {})) {
    settings[key] = { ...entry }
    // Explicit bulk action clears the old hard restriction, but only for the selected field.
    if (entry[field] !== undefined) settings[key][field] = value
  }
  // Keep the old wildcard conservative for older clients that do not understand the new default.
  settings[wildcard] = { ...settings[wildcard], [field]: value }
  settings[MCP_BULK_DEFAULT] = { ...settings[MCP_BULK_DEFAULT], [field]: value }
  for (const tool of exceptions) {
    if (tool.name === MCP_BULK_DEFAULT || tool.name === wildcard) continue
    settings[tool.name] = { ...settings[tool.name], [field]: true }
    if (tool.id) settings[tool.id] = { ...settings[tool.id], [field]: true }
  }
  return settings
}

function hasRestriction(server: McpServer, tool: McpPolicyTool, field: 'enabled' | 'autoApprove') {
  const settings = server.toolSettings
  if (!settings) return false
  if (settings[buildMcpWireWildcard(server.name)]?.[field] === false && settings[MCP_BULK_DEFAULT]?.[field] !== false)
    return true
  const legacy = buildFunctionCallToolName(server.name, tool.name)
  if (tool.id && tool.id !== legacy && settings[tool.id]?.[field] === false) return true
  // Several raw names can share the same legacy spelling. An exact choice only overrides that fallback.
  return (settings[tool.name]?.[field] ?? settings[legacy]?.[field] ?? settings[MCP_BULK_DEFAULT]?.[field]) === false
}

export function isMcpToolDisabledBySource(server: McpServer, tool: McpPolicyTool): boolean {
  return hasRestriction(server, tool, 'enabled')
}

export function isMcpToolForcePromptBySource(server: McpServer, tool: McpPolicyTool): boolean {
  return hasRestriction(server, tool, 'autoApprove')
}

export function resolveMcpSourceToolSettings(server: McpServer, tool: McpPolicyTool) {
  return {
    enabled: !isMcpToolDisabledBySource(server, tool),
    autoApprove: !isMcpToolForcePromptBySource(server, tool)
  }
}

export function toMcpToolAccess({
  enabled,
  autoApprove
}: {
  enabled: boolean
  autoApprove: boolean
}): McpSourceToolAccess {
  return { enabled, approval: enabled && autoApprove ? 'auto' : 'prompt' }
}

export function resolveMcpSourceToolAccess(server: McpServer, tool: McpPolicyTool): McpSourceToolAccess {
  return toMcpToolAccess(resolveMcpSourceToolSettings(server, tool))
}
