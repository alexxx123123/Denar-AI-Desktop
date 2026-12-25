import { eq, isNull, notInArray, and } from 'drizzle-orm'

import { agentTable } from '@data/db/schemas/agent'
import { agentAvatarFileRefTable } from '@data/db/schemas/fileRelations'
import { CHERRY_SUPPORT_AGENT_ID } from '@shared/ai/builtinAgent'

import type { DbType, ISeeder } from '../../types'

const stock = {
  assistant: {
    oldNames: ['Cherry Assistant', 'Cherry 小助手'],
    newName: 'Denar Assistant',
    oldAvatars: ['🍒', 'cherry-ip:sprout'],
    avatar: '🤖'
  },
  support: {
    oldNames: ['Cherry Support', '产品反馈'],
    newName: 'Denar Support',
    oldAvatars: ['🧰', 'cherry-ip:visor:cobalt'],
    avatar: '🛠️'
  },
  doctor: {
    oldNames: ['Cherry Doctor', '系统诊断助手'],
    newName: 'Denar Doctor',
    oldAvatars: ['cherry-ip:visor:cobalt'],
    avatar: '🩺'
  }
} as const

/** No IDs, chat histories, models, permissions, custom names, persona files or custom avatars are changed. */
export class DenarBuiltinBrandingSeeder implements ISeeder {
  readonly name = 'denarBuiltinBranding'
  readonly description = 'Rename stock built-in agents to Denar AI'
  readonly version = '1'
  readonly executionPolicy = 'run-on-change' as const

  run(db: DbType): void {
    db.transaction(
      (tx) => {
        for (const row of tx.select().from(agentTable).where(isNull(agentTable.deletedAt)).all()) {
          const role = row.configuration.builtin_role
          if (role !== 'assistant' && role !== 'support' && role !== 'doctor') continue
          if (role === 'support' && row.id !== CHERRY_SUPPORT_AGENT_ID) continue
          const branding = stock[role]
          if ((branding.oldNames as readonly string[]).includes(row.name)) {
            tx.update(agentTable).set({ name: branding.newName }).where(eq(agentTable.id, row.id)).run()
          }
          if (
            typeof row.configuration.avatar === 'string' &&
            (branding.oldAvatars as readonly string[]).includes(row.configuration.avatar)
          ) {
            tx.update(agentTable)
              .set({ configuration: { ...row.configuration, avatar: branding.avatar } })
              .where(
                and(
                  eq(agentTable.id, row.id),
                  notInArray(
                    agentTable.id,
                    tx.select({ id: agentAvatarFileRefTable.sourceId }).from(agentAvatarFileRefTable)
                  )
                )
              )
              .run()
          }
        }
      },
      { behavior: 'immediate' }
    )
  }
}
