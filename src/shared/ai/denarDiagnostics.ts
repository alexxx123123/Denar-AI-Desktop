import * as z from 'zod'

import { localModelChoiceSchema } from './denarLocalSetup'

export const diagnosticsModeSchema = z.enum(['offline', 'local'])
export const diagnosticsCheckIds = [
  'providers',
  'local_setup',
  'routing',
  'memory',
  'skills',
  'mcp',
  'github',
  'sync_crypto',
  'google',
  'xlsx',
  'docx',
  'pdf',
  'pptx',
  'cost_guard',
  'local_text',
  'local_tools',
  'cloud',
  'ci'
] as const
export const diagnosticsDetails = [
  'verified',
  'failed',
  'catalog',
  'no_models',
  'local_configured',
  'local_missing',
  'local_invalid',
  'installed_skills',
  'mcp_configured',
  'none_configured',
  'github_configured',
  'session_saved',
  'not_connected',
  'not_requested',
  'no_local_model',
  'local_text_ok',
  'local_tools_ok',
  'local_tools_unsupported',
  'local_tools_failed',
  'paid_benchmark',
  'ci_separate'
] as const

export const diagnosticsReportSchema = z.object({
  version: z.string(),
  startedAt: z.string(),
  mode: diagnosticsModeSchema,
  localModel: localModelChoiceSchema.optional(),
  elapsedMs: z.number().int().nonnegative(),
  checks: z.array(
    z.object({
      id: z.enum(diagnosticsCheckIds),
      status: z.enum(['pass', 'warn', 'fail', 'skip']),
      detail: z.enum(diagnosticsDetails),
      elapsedMs: z.number().int().nonnegative(),
      count: z.number().int().nonnegative().optional(),
      secondaryCount: z.number().int().nonnegative().optional()
    })
  )
})
export type DiagnosticsMode = z.infer<typeof diagnosticsModeSchema>
export type DiagnosticsReport = z.infer<typeof diagnosticsReportSchema>
export type DiagnosticsCheck = DiagnosticsReport['checks'][number]
