import * as z from 'zod'

import { FileEntryIdSchema } from '@shared/data/types/file'

export const NATIVE_ARTIFACT_TOOL = 'create_artifact'
export const artifactFormats = ['xlsx', 'docx', 'pdf', 'pptx'] as const
export const nativeArtifactResultSchema = z.object({
  id: FileEntryIdSchema,
  name: z.string(),
  format: z.enum(artifactFormats),
  size: z.number().positive()
})

export function wantsNativeArtifact(text: string): boolean {
  return (
    !/\b(?:write|show|explain|provide|give me)\b.{0,40}\b(?:code|script|tutorial|instructions)\b/i.test(text) &&
    /\b(create|generate|make|build|prepare|write|design|export|produce|download)\b/i.test(text) &&
    /\b(xlsx|docx|pptx|pdf|excel|spreadsheet|workbook|word (?:document|report|file)|in word|powerpoint|slides|slide deck|presentation)\b/i.test(
      text
    )
  )
}

export function isStandaloneNativeArtifact(text: string): boolean {
  return (
    wantsNativeArtifact(text) &&
    !/\b(research|browse|search|online|web|website|latest|current|today|live|github|emails?|calendar|drive|attached|uploaded|existing|edit|convert|skills?|sources?|images?|photos?|charts?|diagrams?|summari[sz]e|based on|from (?:my|our|the|this|these)|use (?:my|our|the|this|these))\b/i.test(
      text
    )
  )
}
