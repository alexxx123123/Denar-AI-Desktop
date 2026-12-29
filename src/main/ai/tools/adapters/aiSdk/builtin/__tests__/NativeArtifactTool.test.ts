import type { ToolExecutionOptions } from '@ai-sdk/provider-utils'
import { mockBuiltinPlugins } from '@test-helpers/builtinPlugins'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as ApplicationModule from '@application'

import { ToolRegistry } from '../../registry'
import { createNativeArtifactToolEntry } from '../NativeArtifactTool'

const { createEntry, recordFiles } = vi.hoisted(() => ({
  createEntry: vi.fn(),
  recordFiles: vi.fn()
}))
vi.mock('@application', async (importOriginal) => {
  const original = await importOriginal<typeof ApplicationModule>()
  return {
    ...original,
    application: {
      ...original.application,
      get: (name: Parameters<typeof original.application.get>[0]) =>
        name === 'FileManager' ? { createInternalEntry: createEntry } : original.application.get(name)
    }
  }
})
vi.mock('@data/services/ArtifactService', () => ({ artifactService: { recordTopicFiles: recordFiles } }))

const id = '019606a0-0000-7000-8000-0000000000ff'
const input = { format: 'pdf', filename: 'report', title: 'Report', sections: [{ paragraphs: ['Training report'] }] }
const options: ToolExecutionOptions = {
  toolCallId: 'artifact',
  messages: [],
  experimental_context: { requestId: 'req', topicId: 'topic' }
}
function registry() {
  const reg = new ToolRegistry()
  reg.register(createNativeArtifactToolEntry())
  return reg
}
const scope = { mcpToolIds: new Set<string>(), artifactEnabled: true }

describe('native artifact host tool', () => {
  beforeEach(() => {
    createEntry.mockReset().mockResolvedValue({ id })
    recordFiles.mockReset()
  })
  it('enforces scope, disabled plugin and configured approval', () => {
    mockBuiltinPlugins([], { 'builtin.files': { tools: { mcp: { create_artifact: { autoApprove: false } } } } })
    const reg = registry()
    expect(reg.selectActive({ mcpToolIds: new Set() })).toEqual([])
    expect(reg.selectActive(scope)[0]?.tool.needsApproval).toBe(true)
    expect(() => reg.selectActive(scope)[0].tool.execute!(input, options)).toThrow(/approval/)
    expect(createEntry).not.toHaveBeenCalled()
    mockBuiltinPlugins(['builtin.files'])
    expect(reg.selectActive(scope)).toEqual([])
  })
  it('creates a managed file and deduplicates concurrent and repeated requests', async () => {
    mockBuiltinPlugins()
    const selected = registry().selectActive(scope)[0].tool
    const [first, second] = await Promise.all([selected.execute!(input, options), selected.execute!(input, options)])
    expect(first).toEqual(second)
    expect(first).toMatchObject({ id, name: 'report.pdf', format: 'pdf' })
    expect(await selected.execute!(input, options)).toEqual(first)
    expect(createEntry).toHaveBeenCalledTimes(1)
    expect(createEntry).toHaveBeenCalledWith(expect.objectContaining({ name: 'report', ext: 'pdf', source: 'bytes' }))
    expect(recordFiles).toHaveBeenCalledWith('topic', [id])
  })
  it('limits unsuccessful generation to two attempts per materialized tool', async () => {
    mockBuiltinPlugins()
    const selected = registry().selectActive(scope)[0].tool
    const invalid = { ...input, sections: undefined }
    expect(await selected.execute!(invalid, options)).toMatchObject({ retriesRemaining: 1 })
    expect(await selected.execute!(invalid, options)).toMatchObject({ retriesRemaining: 0 })
    expect(await selected.execute!(input, options)).toMatchObject({ error: expect.stringContaining('limit reached') })
    expect(createEntry).not.toHaveBeenCalled()
  })
})
