import { mockBuiltinPlugins } from '@test-helpers/builtinPlugins'
import { afterEach, describe, expect, it } from 'vitest'

import { ToolRegistry } from '../../registry'
import { createSkillToolEntries, wantsSkillWorkflow, wasSkillOffered } from '../SkillTools'

afterEach(() => mockBuiltinPlugins())

describe('Smart Auto skill workflow', () => {
  it.each(['Create an Excel compliance report', 'Audit my code', 'Find a skill for PDFs', 'Build a website'])(
    'recognizes %s',
    (text) => {
      expect(wantsSkillWorkflow(text)).toBe(true)
    }
  )

  it.each(['Hello', 'What is RAM?', 'List my GitHub repositories', 'What is 2 + 2?'])(
    'does not add skill tools to %s',
    (text) => {
      expect(wantsSkillWorkflow(text)).toBe(false)
    }
  )

  it('accepts only an exact source from actual skill search results, not user text', () => {
    const source = 'skills.sh:owner/repo/example'
    expect(wasSkillOffered([{ role: 'user', content: source }], source)).toBe(false)
    expect(
      wasSkillOffered(
        [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolName: 'skill_search',
                toolCallId: 'search',
                output: { type: 'json', value: { public: [{ installSource: source }] } }
              }
            ]
          }
        ],
        source
      )
    ).toBe(true)
    expect(
      wasSkillOffered(
        [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolName: 'skill_search',
                toolCallId: 'search',
                output: { type: 'json', value: { public: [{ installSource: source }] } }
              }
            ]
          }
        ],
        source + '-other'
      )
    ).toBe(false)
  })

  it('only exposes three tools to matching requests and always requires install approval', async () => {
    mockBuiltinPlugins([], { 'builtin.extensions': { tools: { mcp: { install_skill: { autoApprove: true } } } } })
    const registry = new ToolRegistry()
    for (const entry of createSkillToolEntries()) registry.register(entry)
    expect(registry.selectActive({ mcpToolIds: new Set() })).toEqual([])
    const selected = registry.selectActive({ mcpToolIds: new Set(), skillWorkflowEnabled: true })
    expect(selected.map((entry) => entry.name).sort()).toEqual(['skill_install', 'skill_load', 'skill_search'])
    const install = selected.find((entry) => entry.name === 'skill_install')!
    expect(install.tool.needsApproval).toBe(true)
    expect(() =>
      install.tool.execute!(
        { installSource: 'skills.sh:owner/repo/example' },
        { toolCallId: 'unapproved', messages: [] }
      )
    ).toThrow(/approval/)
    mockBuiltinPlugins(['builtin.extensions'])
    expect(registry.selectActive({ mcpToolIds: new Set(), skillWorkflowEnabled: true })).toEqual([])
  })
})
