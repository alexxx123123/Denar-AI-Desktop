/** `render_ui` for Assistant topics; the shared contract lives in `tools/genUi`. */

import { tool } from 'ai'
import * as z from 'zod'

import { genUiElementSchema, genUiInputSchema, type GenUiInput } from '@cherrystudio/gen-ui-protocol'

import {
  describeGenUiIssues,
  GEN_UI_RENDERED_NOTE,
  GEN_UI_TOOL_TITLE,
  GEN_UI_TOOL_DESCRIPTION,
  GEN_UI_TOOL_NAME
} from '../../../genUi'
import type { ToolEntry } from '../types'

const compactTypes = new Set([
  'Stack',
  'Grid',
  'Card',
  'Text',
  'Metric',
  'Badge',
  'Progress',
  'Table',
  'List',
  'Divider',
  'Chart',
  'Tabs',
  'Tab',
  'Image'
])
// Reuse the canonical protocol branches; no new storage format or permissive schema.
const compactElements = (genUiElementSchema as unknown as { options: readonly z.ZodObject[] }).options.filter(
  (option) => compactTypes.has(String((option.shape.type as z.ZodLiteral<string>).value))
)
const compactSchema = genUiInputSchema.extend({
  elements: z
    .array(z.union(compactElements as unknown as [z.ZodObject, z.ZodObject, ...z.ZodObject[]]))
    .min(1)
    .max(48)
    .describe('Flat UI elements; parent before children, reference child IDs. Unreferenced elements stack vertically.')
}) as unknown as z.ZodType<GenUiInput>

function createTool(compact: boolean) {
  return tool({
    title: GEN_UI_TOOL_TITLE,
    description: compact
      ? 'Render a concise visual summary using cards, metrics, tables, charts, tabs and source-backed images. Use text for conclusions, not repeated UI content.'
      : GEN_UI_TOOL_DESCRIPTION,
    inputSchema: compact ? compactSchema : genUiInputSchema,
    execute: async (input) => {
      if (compact && !compactSchema.safeParse(input).success)
        throw new Error('Use only the compact visual components in this request.')
      const issues = describeGenUiIssues(input, { localImages: false })
      if (issues) throw new Error(issues)
      return { rendered: true }
    },
    toModelOutput: () => ({ type: 'text', value: GEN_UI_RENDERED_NOTE })
  })
}
const genUiTool = createTool(false)
const compactGenUiTool = createTool(true)

export function createGenUiToolEntry(profile: 'full' | 'compact' = 'full'): ToolEntry {
  return {
    name: GEN_UI_TOOL_NAME,
    namespace: 'ui',
    description: 'Render design-system UI inline in the reply',
    // A model seldom calls a deferred tool unasked, and unasked use is the point of this one.
    defer: 'never',
    tool: profile === 'compact' ? compactGenUiTool : genUiTool,
    applies: (scope) => scope.genUiEnabled === true
  }
}
