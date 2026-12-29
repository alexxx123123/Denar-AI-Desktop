import { createHash } from 'node:crypto'

import { tool } from 'ai'

import { application } from '@application'
import { artifactService } from '@data/services/ArtifactService'
import { loggerService } from '@logger'
import { filesPlugin, isPluginToolEnabled } from '@main/services/plugins/builtinAgentPlugins'
import { NATIVE_ARTIFACT_TOOL, nativeArtifactResultSchema } from '@shared/ai/nativeArtifact'

import { generateNativeArtifact, nativeArtifactInput } from '../../../artifacts/nativeArtifact'
import { getToolCallContext } from '../context'
import type { ToolEntry } from '../types'
import { bindNativeArtifactChatTool } from './builtinPluginTools'

const logger = loggerService.withContext('NativeArtifactTool')

function buildArtifactTool() {
  let failures = 0
  let attempts = 0
  type Result = ReturnType<typeof nativeArtifactResultSchema.parse>
  type Failure = { error: string; retriesRemaining?: number }
  const completed = new Map<string, Result>()
  const inFlight = new Map<string, Promise<Result | Failure>>()
  return tool({
    title: 'Create downloadable document',
    description:
      'Create a real downloadable XLSX, DOCX, PDF or PPTX attachment locally. Supply structured content, not code. XLSX supports multiple sheets, styled headers, dates, filters, frozen rows, formulas and conditional formatting. Use fillFormulas with {row} to populate repeated formulas without sending hundreds of cells. DOCX/PDF use sections; PPTX uses short slide titles and bullets. Do not invent data. Return the actual filename to the user after success; no further artifact discovery is needed.',
    inputSchema: nativeArtifactInput,
    execute: async (input, options) => {
      const { request } = getToolCallContext(options)
      const topicId = request.topicId
      if (!topicId || !isPluginToolEnabled(filesPlugin, NATIVE_ARTIFACT_TOOL))
        return { error: 'Files & Documents is disabled or no chat is available.' }
      request.abortSignal?.throwIfAborted()
      const key = createHash('sha256').update(JSON.stringify(input)).digest('hex')
      const cached = completed.get(key)
      if (cached) return cached
      const pending = inFlight.get(key)
      if (pending) return pending
      if (failures >= 2 || attempts >= 6)
        return { error: 'Artifact attempt limit reached. Explain the blocker; do not retry.' }
      attempts++
      const task = (async (): Promise<Result | Failure> => {
        try {
          const { basename, bytes } = await generateNativeArtifact(input)
          request.abortSignal?.throwIfAborted()
          const entry = await application.get('FileManager').createInternalEntry({
            source: 'bytes',
            data: bytes,
            name: basename,
            ext: input.format,
            cleanupPolicy: 'manual'
          })
          const result = nativeArtifactResultSchema.parse({
            id: entry.id,
            name: basename + '.' + input.format,
            format: input.format,
            size: bytes.length
          })
          completed.set(key, result)
          try {
            artifactService.recordTopicFiles(topicId, [entry.id])
          } catch (error) {
            logger.warn('Could not index generated artifact', { error })
          }
          return result
        } catch (error) {
          request.abortSignal?.throwIfAborted()
          failures++
          // Do not expose paths, credentials, or arbitrary dependency error text.
          const detail =
            error instanceof Error &&
            /^(Provide |Worksheet |Formula |External |Workbook |Invalid spreadsheet |Choose |Artifact |PDF exceeds )/.test(
              error.message
            )
              ? error.message
              : 'Document generation failed; simplify the content or use supported characters.'
          return { error: detail, retriesRemaining: Math.max(0, 2 - failures) }
        }
      })()
      inFlight.set(key, task)
      try {
        return await task
      } finally {
        inFlight.delete(key)
      }
    }
  })
}

export function createNativeArtifactToolEntry(): ToolEntry {
  return {
    name: NATIVE_ARTIFACT_TOOL,
    namespace: 'files',
    description: 'Generate a downloadable Office or PDF file',
    defer: 'never',
    truncatable: false,
    tool: buildArtifactTool(),
    buildTool: () =>
      bindNativeArtifactChatTool(buildArtifactTool(), () => isPluginToolEnabled(filesPlugin, NATIVE_ARTIFACT_TOOL)),
    applies: (scope) => scope.artifactEnabled === true && isPluginToolEnabled(filesPlugin, NATIVE_ARTIFACT_TOOL)
  }
}
