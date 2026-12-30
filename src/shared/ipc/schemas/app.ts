import type { ProgressInfo, UpdateInfo } from 'builder-util-runtime'
import * as z from 'zod'

import { diagnosticsModeSchema, diagnosticsReportSchema } from '../../ai/denarDiagnostics'
import {
  localOllamaSetupInputSchema,
  localEngineSchema,
  localFolderSchema,
  localStrataInspectionSchema,
  localStrataResultSchema,
  localSetupInspectionSchema,
  localSetupProgressSchema,
  localSetupResultSchema
} from '../../ai/denarLocalSetup'
import { APP_EDITIONS, type AppEdition } from '../../types/appEdition'
import {
  CACHE_CLEANUP_GROUPS,
  CACHE_CLEANUP_RESULT_STATUSES,
  CACHE_CLEANUP_SIZE_ACCURACIES,
  CACHE_CLEANUP_SIZE_COMPLETENESS
} from '../../types/cacheCleanup'
import { USER_DATA_RELOCATION_VALIDATION_REASONS } from '../../types/userDataRelocation'
import { denarFirebaseStatusSchema } from '../../utils/denarFirebase'
import { isStableReleaseVersion } from '../../utils/releaseNotes'
import { defineRoute } from '../define'

const relocationInspectionSchema = z.discriminatedUnion('valid', [
  z.object({ valid: z.literal(true), targetEmpty: z.boolean() }),
  z.object({ valid: z.literal(false), reason: z.enum(USER_DATA_RELOCATION_VALIDATION_REASONS) })
])

const cacheCleanupGroupSchema = z.enum(CACHE_CLEANUP_GROUPS)
const cacheCleanupSizeSchema = z.object({
  bytes: z.number().int().nonnegative().nullable(),
  accuracy: z.enum(CACHE_CLEANUP_SIZE_ACCURACIES),
  completeness: z.enum(CACHE_CLEANUP_SIZE_COMPLETENESS)
})
const cacheCleanupGroupsInputSchema = z
  .object({
    groups: z.array(cacheCleanupGroupSchema).min(1)
  })
  .refine(({ groups }) => new Set(groups).size === groups.length, {
    message: 'Cache cleanup groups must be unique',
    path: ['groups']
  })

const googleStatusSchema = z.object({
  email: z.string().nullable(),
  auto: z.boolean(),
  lastBackup: z.string().nullable(),
  lastAutoFailure: z.string().nullable(),
  configured: z.boolean(),
  name: z.string().nullable(),
  avatar: z.string().nullable(),
  lastVerifiedAt: z.string().nullable(),
  chatUnlocked: z.boolean(),
  lastChatSync: z.string().nullable(),
  autoChat: z.boolean(),
  autoChatRunning: z.boolean(),
  autoChatLast: z.string().nullable(),
  autoChatError: z.boolean(),
  autoChatCounts: z
    .object({
      uploaded: z.number().int().nonnegative(),
      received: z.number().int().nonnegative(),
      conflicts: z.number().int().nonnegative(),
      skipped: z.number().int().nonnegative(),
      scanned: z.number().int().nonnegative().default(0),
      unchanged: z.number().int().nonnegative().default(0),
      deferred: z.number().int().nonnegative().default(0),
      cloudVersions: z.number().int().nonnegative().default(0),
      remaining: z.boolean()
    })
    .nullable()
})
const vaultResultSchema = z.object({
  status: z.enum(['cancelled', 'uploaded', 'restored', 'empty', 'no_keys']),
  providers: z.number().int().nonnegative(),
  keys: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative()
})
const googleSnapshotSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdTime: z.string(),
  size: z.string(),
  md5Checksum: z.string()
})

export const denarUpdateProgressSchema = z.object({
  stage: z.enum([
    'idle',
    'checking',
    'waiting-build',
    'waiting-lock',
    'downloading',
    'verifying',
    'extracting',
    'staging',
    'fallback',
    'ready',
    'current',
    'restarting',
    'error'
  ]),
  active: z.boolean(),
  asset: z.enum(['manifest', 'patch', 'full']).optional(),
  downloadedBytes: z.number().int().nonnegative().optional(),
  totalBytes: z.number().int().positive().optional(),
  bytesPerSecond: z.number().int().nonnegative().optional()
})
export type DenarUpdateProgress = z.infer<typeof denarUpdateProgressSchema>

export const appRequestSchemas = {
  'app.denar.google.firebase_check': defineRoute({ input: z.void(), output: denarFirebaseStatusSchema }),
  'app.denar.google.status': defineRoute({ input: z.void(), output: googleStatusSchema }),
  'app.denar.google.connect': defineRoute({ input: z.void(), output: googleStatusSchema }),
  'app.denar.google.reconnect': defineRoute({ input: z.void(), output: googleStatusSchema }),
  'app.denar.google.refresh': defineRoute({ input: z.void(), output: googleStatusSchema }),
  'app.denar.google.forget_client': defineRoute({ input: z.void(), output: z.void() }),
  'app.denar.google.vault_backup': defineRoute({ input: z.void(), output: vaultResultSchema }),
  'app.denar.google.vault_restore': defineRoute({ input: z.void(), output: vaultResultSchema }),
  'app.denar.google.chat_unlock': defineRoute({ input: z.string().min(12).max(256), output: z.void() }),
  'app.denar.google.chat_auto': defineRoute({ input: z.boolean(), output: z.void() }),
  'app.denar.google.chat_auto_now': defineRoute({ input: z.void(), output: z.void() }),
  'app.denar.google.chat_lock': defineRoute({ input: z.void(), output: z.void() }),
  'app.denar.google.chat_local': defineRoute({
    input: z.void(),
    output: z.array(z.object({ id: z.string(), title: z.string() }))
  }),
  'app.denar.google.chat_list': defineRoute({
    input: z.void(),
    output: z.array(
      z.object({ id: z.string(), title: z.string(), createdTime: z.string(), size: z.string(), version: z.string() })
    )
  }),
  'app.denar.google.chat_push': defineRoute({ input: z.uuid(), output: z.enum(['cancelled', 'existing', 'uploaded']) }),
  'app.denar.google.chat_pull': defineRoute({
    input: z.string().regex(/^[A-Za-z0-9_-]+$/),
    output: z.enum(['cancelled', 'existing', 'imported'])
  }),
  'app.denar.google.signout': defineRoute({ input: z.void(), output: z.void() }),
  'app.denar.google.list': defineRoute({ input: z.void(), output: z.array(googleSnapshotSchema) }),
  'app.denar.google.backup': defineRoute({ input: z.void(), output: googleSnapshotSchema }),
  'app.denar.google.auto': defineRoute({ input: z.boolean(), output: z.void() }),
  'app.denar.google.restore': defineRoute({ input: z.string().regex(/^[A-Za-z0-9_-]+$/), output: z.void() }),
  'app.denar.diagnostics.run': defineRoute({ input: diagnosticsModeSchema, output: diagnosticsReportSchema }),
  'app.denar.local.inspect': defineRoute({ input: localFolderSchema.optional(), output: localSetupInspectionSchema }),
  'app.denar.local.setup': defineRoute({ input: localOllamaSetupInputSchema, output: localSetupResultSchema }),
  'app.denar.local.choose_folder': defineRoute({ input: localEngineSchema, output: z.string().nullable() }),
  'app.denar.strata.inspect': defineRoute({ input: localFolderSchema.optional(), output: localStrataInspectionSchema }),
  'app.denar.strata.setup': defineRoute({ input: localFolderSchema.optional(), output: localStrataResultSchema }),
  'app.denar.strata.cancel': defineRoute({ input: z.void(), output: z.void() }),
  'app.denar.local.progress': defineRoute({ input: z.void(), output: localSetupProgressSchema }),
  'app.denar.local.cancel': defineRoute({ input: z.void(), output: z.void() }),
  'app.denar.update': defineRoute({ input: z.void(), output: z.string() }),
  'app.denar.update_progress': defineRoute({ input: z.void(), output: denarUpdateProgressSchema }),
  'app.denar.storage': defineRoute({
    input: z.boolean(),
    output: z.object({ count: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() })
  }),

  'app.quit_confirmation.ack': defineRoute({
    input: z.object({ requestId: z.string().min(1) }),
    output: z.boolean()
  }),
  'app.quit_confirmation.respond': defineRoute({
    input: z.object({ requestId: z.string().min(1), decision: z.enum(['continue', 'quit']) }),
    output: z.void()
  }),
  'app.edition.get': defineRoute({ input: z.void(), output: z.enum(APP_EDITIONS) }),
  'app.mobile.get_android_download_url': defineRoute({ input: z.void(), output: z.url() }),
  'app.get_info': defineRoute({
    input: z.void(),
    output: z.object({
      version: z.string(),
      isPackaged: z.boolean(),
      appPath: z.string(),
      homePath: z.string(),
      notesPath: z.string(),
      configPath: z.string(),
      appDataPath: z.string(),
      resourcesPath: z.string(),
      logsPath: z.string(),
      arch: z.string(),
      isPortable: z.boolean(),
      installPath: z.string()
    })
  }),
  'app.user_data_relocation.inspect': defineRoute({
    input: z.object({ path: z.string().min(1) }),
    output: relocationInspectionSchema
  }),
  'app.user_data_relocation.request': defineRoute({
    input: z.object({
      path: z.string().min(1),
      copy: z.boolean()
    }),
    output: z.void()
  }),
  'app.cache_cleanup.inspect': defineRoute({
    input: cacheCleanupGroupsInputSchema,
    output: z.object({
      results: z.array(
        z.object({
          group: cacheCleanupGroupSchema,
          size: cacheCleanupSizeSchema
        })
      )
    })
  }),
  'app.cache_cleanup.run': defineRoute({
    input: cacheCleanupGroupsInputSchema,
    output: z.object({
      results: z.array(
        z.object({
          group: cacheCleanupGroupSchema,
          status: z.enum(CACHE_CLEANUP_RESULT_STATUSES)
        })
      )
    })
  }),
  'app.relaunch': defineRoute({ input: z.void(), output: z.void() }),
  // `resolve` expands a leading `~` to the home directory before resolving to an absolute path.
  'app.path.resolve': defineRoute({ input: z.string(), output: z.string() }),
  'app.path.is_inside': defineRoute({
    input: z.strictObject({ childPath: z.string(), parentPath: z.string() }),
    output: z.boolean()
  }),
  'app.path.has_write_permission': defineRoute({ input: z.string(), output: z.boolean() }),
  'app.adjust_zoom': defineRoute({
    input: z.object({ delta: z.number(), reset: z.boolean().optional() }),
    output: z.number()
  }),
  'app.data_reset.request': defineRoute({ input: z.void(), output: z.void() }),
  'app.updater.check_for_update': defineRoute({ input: z.void(), output: z.void() }),
  'app.updater.release_notes.get': defineRoute({
    input: z.void(),
    output: z
      .array(z.object({ releaseNotes: z.string().min(1), version: z.string().min(1) }))
      .min(1)
      .nullable()
  }),
  'app.updater.upgrade_notes.get': defineRoute({
    input: z.object({ targetVersion: z.string().refine(isStableReleaseVersion) }),
    output: z.object({
      fromVersion: z.string(),
      toVersion: z.string(),
      historyStatus: z.enum(['available', 'unavailable']),
      releases: z.array(z.object({ version: z.string(), releaseNotes: z.string() }))
    })
  }),
  'app.updater.quit_and_install': defineRoute({ input: z.void(), output: z.void() })
}

/**
 * A `not_available` result is not always "already current": electron-updater
 * reports it with the feed's target even when that target is older than the
 * install (withdrawn or stale feed) or newer but unoffered (staged rollout).
 * `isCurrent` carries the explicit comparison so the UI never presents a
 * withheld rollout as up to date. The compared versions stay in main-process logs.
 */
export type AppUpdaterNotAvailablePayload = {
  isCurrent: boolean
}

export type AppQuitConfirmationRequestPayload = {
  requestId: string
  title: string
  message: string
  detail: string
  continueLabel: string
  quitLabel: string
}

export type AppQuitConfirmationEndedPayload = { requestId: string }

export type AppEventSchemas = {
  'app.quit_confirmation.requested': AppQuitConfirmationRequestPayload
  'app.quit_confirmation.ended': AppQuitConfirmationEndedPayload
  'app.updater.error': Error
  'app.updater.available': UpdateInfo
  'app.edition_changed': AppEdition
  'app.updater.not_available': AppUpdaterNotAvailablePayload
  'app.updater.download_progress': ProgressInfo
  'app.updater.downloaded': UpdateInfo
}
