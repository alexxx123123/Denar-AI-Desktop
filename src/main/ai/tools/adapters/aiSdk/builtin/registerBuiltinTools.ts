import { registry, type ToolRegistry } from '../registry'
import { createBuiltinPluginTools } from './builtinPluginTools'
import { createFsReadToolEntry } from './FsReadTool'
import { createMcpResourceListToolEntry } from './McpResourceListTool'
import { createMcpResourceReadToolEntry } from './McpResourceReadTool'
import { createNativeArtifactToolEntry } from './NativeArtifactTool'
import { createReadFileToolEntry } from './ReadFileTool'
import { createSkillToolEntries } from './SkillTools'

export function registerBuiltinTools(reg: ToolRegistry = registry): void {
  for (const entry of createBuiltinPluginTools()) reg.register(entry)

  // Request-scoped paging, attachment reads and MCP resource access remain host capabilities.
  for (const entry of createSkillToolEntries()) reg.register(entry)
  reg.register(createNativeArtifactToolEntry())
  reg.register(createFsReadToolEntry())
  reg.register(createMcpResourceListToolEntry())
  reg.register(createMcpResourceReadToolEntry())
  reg.register(createReadFileToolEntry())
}
