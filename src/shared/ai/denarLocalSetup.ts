import * as z from 'zod'

import { MODEL_CAPABILITY } from '../data/types/model'

export const DENAR_LOCAL_PROVIDER_ID = 'denar-local-ollama'
export const DENAR_LOCAL_MANAGED_ORIGIN = 'http://127.0.0.1:11435'
export const DENAR_LOCAL_EXTERNAL_ORIGIN = 'http://127.0.0.1:11434'

export const LOCAL_MODEL_CHOICES = [
  { id: 'qwen3.5:4b', label: 'Qwen3.5 4B', downloadGb: 4, minimumFreeGb: 14, context: 8192 },
  { id: 'qwen3.5:9b', label: 'Qwen3.5 9B', downloadGb: 7.6, minimumFreeGb: 19, context: 16384 }
] as const
export const localModelChoiceSchema = z.enum(['qwen3.5:4b', 'qwen3.5:9b'])
export type LocalModelChoice = z.infer<typeof localModelChoiceSchema>

export const localSetupInspectionSchema = z.object({
  supported: z.boolean(),
  gpu: z.string(),
  amd: z.boolean(),
  ramGb: z.number().nonnegative(),
  freeGb: z.number().nonnegative(),
  availableRuntime: z.enum(['external', 'installed', 'download']),
  recommended: localModelChoiceSchema
})
export const localSetupProgressSchema = z.object({
  active: z.boolean(),
  stage: z.enum(['idle', 'checking', 'download', 'extract', 'start', 'model', 'verify', 'ready', 'cancelled', 'error']),
  downloadedBytes: z.number().nonnegative().optional(),
  totalBytes: z.number().positive().optional()
})
export const localSetupResultSchema = z.object({
  origin: z.enum([DENAR_LOCAL_MANAGED_ORIGIN, DENAR_LOCAL_EXTERNAL_ORIGIN]),
  model: localModelChoiceSchema,
  context: z.number().int().positive(),
  capabilities: z.array(z.enum(Object.values(MODEL_CAPABILITY))),
  smokeTest: z.boolean()
})
export type LocalSetupInspection = z.infer<typeof localSetupInspectionSchema>
export type LocalSetupProgress = z.infer<typeof localSetupProgressSchema>
export type LocalSetupResult = z.infer<typeof localSetupResultSchema>

export function localSetupRecommendation(gpu: string): LocalModelChoice {
  // Conservative heuristic, not a VRAM measurement.
  return /(?:RX\s*90[789]0|RX\s*79[05]0|RTX\s*(?:3090|4080|4090|5080|5090))/i.test(gpu) ? 'qwen3.5:9b' : 'qwen3.5:4b'
}

export function isDenarLocalOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      !url.username &&
      !url.password &&
      (url.origin === DENAR_LOCAL_MANAGED_ORIGIN || url.origin === DENAR_LOCAL_EXTERNAL_ORIGIN)
    )
  } catch {
    return false
  }
}
