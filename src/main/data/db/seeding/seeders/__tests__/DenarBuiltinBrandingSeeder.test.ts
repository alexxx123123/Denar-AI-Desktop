import { setupTestDatabase } from '@test-helpers/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { agentTable, type InsertAgentRow } from '@data/db/schemas/agent'
import { assistantTable } from '@data/db/schemas/assistant'
import { CHERRY_SUPPORT_AGENT_ID } from '@shared/ai/builtinAgent'
import { DEFAULT_ASSISTANT_SETTINGS } from '@shared/data/types/assistant'

import { DenarBuiltinBrandingSeeder } from '../DenarBuiltinBrandingSeeder'

describe('Denar built-in agent branding', () => {
  const dbh = setupTestDatabase()
  it('migrates stock default chat branding without replacing custom assistants', () => {
    const insert = (orderKey: string, prompt: string) =>
      dbh.db
        .insert(assistantTable)
        .values({
          name: 'Cherie',
          emoji: 'cherry-ip:sprout',
          prompt,
          orderKey,
          settings: DEFAULT_ASSISTANT_SETTINGS
        })
        .returning()
        .get()
    const stock = insert('a0', '')
    const custom = insert('a1', 'My instructions')
    new DenarBuiltinBrandingSeeder().run(dbh.db)
    const get = (id: string) => dbh.db.select().from(assistantTable).where(eq(assistantTable.id, id)).get()
    expect(get(stock.id)).toMatchObject({ id: stock.id, name: 'Denar', emoji: '🤖', settings: stock.settings })
    expect(get(custom.id)).toEqual(custom)
  })
  it('renames only stock fields, preserves customized agents and does not revive deleted records', () => {
    let order = 0
    function insert(data: Partial<InsertAgentRow>) {
      return dbh.db
        .insert(agentTable)
        .values({
          name: 'Cherry Assistant',
          type: 'pi-durable',
          instructions: 'My own prompt',
          configuration: {},
          orderKey: 'a' + order++,
          ...data
        })
        .returning()
        .get()
    }
    const assistant = insert({
      configuration: { builtin_role: 'assistant', avatar: 'cherry-ip:sprout', permission_mode: 'default' }
    })
    const support = insert({
      id: CHERRY_SUPPORT_AGENT_ID,
      name: 'Cherry Support',
      configuration: { builtin_role: 'support', avatar: '⭐' }
    })
    const named = insert({ name: 'My custom agent', configuration: { builtin_role: 'assistant', avatar: '⭐' } })
    const ordinary = insert({ configuration: { avatar: '🍒' } })
    const deleted = insert({ deletedAt: 1, configuration: { builtin_role: 'assistant' } })
    const seeder = new DenarBuiltinBrandingSeeder()
    seeder.run(dbh.db)
    const get = (id: string) => dbh.db.select().from(agentTable).where(eq(agentTable.id, id)).get()
    expect(get(assistant.id)).toEqual({
      ...assistant,
      name: 'Denar Assistant',
      updatedAt: expect.any(Number),
      configuration: { ...assistant.configuration, avatar: '🤖' }
    })
    expect(get(support.id)).toEqual({ ...support, name: 'Denar Support', updatedAt: expect.any(Number) })
    expect(get(named.id)).toEqual(named)
    expect(get(ordinary.id)).toEqual(ordinary)
    expect(get(deleted.id)).toEqual(deleted)
    const snapshot = dbh.db.select().from(agentTable).all()
    seeder.run(dbh.db)
    expect(dbh.db.select().from(agentTable).all()).toEqual(snapshot)
  })
})
