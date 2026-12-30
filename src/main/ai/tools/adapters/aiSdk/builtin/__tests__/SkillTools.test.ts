import { mockBuiltinPlugins } from '@test-helpers/builtinPlugins'
import { MockApplicationUtils } from '@test-mocks/main/application'
import { MockMainPreferenceServiceUtils } from '@test-mocks/main/PreferenceService'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { skillService } from '@main/ai/skills/SkillService'
import { selectReviewedSkill } from '@shared/utils/denarReviewedSkills'

import { ToolRegistry } from '../../registry'
import { createSkillToolEntries, wantsSkillWorkflow, wasSkillOffered } from '../SkillTools'

afterEach(() => {
  vi.restoreAllMocks()
  MockApplicationUtils.resetServices()
  MockMainPreferenceServiceUtils.resetMocks()
})

describe('Smart Auto skill workflow', () => {
  it.each(['Create an Excel compliance report', 'Audit my code', 'Find a skill for PDFs', 'Build a website'])(
    'recognizes %s',
    (text) => {
      expect(wantsSkillWorkflow(text)).toBe(true)
    }
  )

  it.each([
    'Hello',
    'What is RAM?',
    'List my GitHub repositories',
    'What is 2 + 2?',
    'Rewrite my email',
    'What is a skill?',
    'Create an Excel report without skills'
  ])('does not add skill tools to %s', (text) => {
    expect(wantsSkillWorkflow(text)).toBe(false)
  })

  it.each([
    ['Review my PostgreSQL code', 'postgresql-code-review'],
    ['Optimize my SQL queries', 'sql-optimization'],
    ['Write Jest tests for the module', 'javascript-typescript-jest'],
    ['Create a technical documentation guide', 'documentation-writer'],
    ['Plan a multi-file refactor', 'refactor-plan']
  ])('routes %s locally', (query, expected) => {
    expect(selectReviewedSkill(query)?.id).toBe(expected)
    expect(wantsSkillWorkflow(query)).toBe(true)
  })

  it('offers a request-scoped reviewed match and acquires it only under configured approval', async () => {
    MockMainPreferenceServiceUtils.setPreferenceValue('chat.smart_auto.enabled', true)
    const list = vi.spyOn(skillService, 'list').mockResolvedValue([])
    const acquire = vi.fn().mockResolvedValue({ id: 'installed', name: 'refactor-plan', isGlobalEnabled: true })
    MockApplicationUtils.setService('PluginManagerService', { installReviewedSkill: acquire })
    const registry = new ToolRegistry()
    for (const entry of createSkillToolEntries()) registry.register(entry)
    mockBuiltinPlugins()
    const scope = { mcpToolIds: new Set<string>(), skillWorkflowEnabled: true, reviewedSkillId: 'refactor-plan' }
    const options = { toolCallId: 'search', messages: [] }
    const getSearch = () => registry.selectActive(scope).find((entry) => entry.name === 'skill_search')!.tool
    expect(getSearch().description).toContain('refactor-plan')
    expect(await getSearch().execute!({ query: 'refactor planning', public: false }, options)).toMatchObject({
      reviewed: { name: 'refactor-plan', status: 'approval-required' }
    })
    expect(acquire).not.toHaveBeenCalled()
    mockBuiltinPlugins([], { 'builtin.extensions': { tools: { mcp: { install_skill: { autoApprove: true } } } } })
    expect(await getSearch().execute!({ query: 'refactor planning', public: false }, options)).toMatchObject({
      reviewed: { status: 'installed' },
      installed: [{ id: 'installed' }]
    })
    expect(acquire).toHaveBeenCalledOnce()
    expect(list).toHaveBeenCalled()
  })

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
