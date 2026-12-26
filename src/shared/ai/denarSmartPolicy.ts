import { deriveThinkingOptions } from '@shared/ai/reasoning'
import type { Model } from '@shared/data/types/model'
import type { ReasoningEffortOption } from '@shared/types/aiSdk'

import { isStandaloneMemoryCommand } from './denarMemory'

export type SmartTask = 'greeting' | 'simple' | 'complex' | 'recovery' | 'general'

/** Only explicit, bounded arithmetic expressions; no evaluation or API calls. */
export function isStandaloneArithmetic(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  const text = (parts[0].text ?? '').trim()
  return (
    text.length <= 100 &&
    /^(?:(?:what is|calculate|compute)\s+)?[0-9]+(?:\.[0-9]+)?(?:\s*[+−×÷*/-]\s*[0-9]+(?:\.[0-9]+)?){1,8}[?.!]?$/i.test(
      text
    )
  )
}

/** Local-only classification. Unknown, mixed, or non-text requests never take a cheap shortcut. */
export function classifySmartTask(parts: readonly { type: string; text?: string }[]): SmartTask {
  if (parts.length !== 1 || parts[0].type !== 'text') return 'complex'
  const text = (parts[0].text ?? '').trim()
  if (
    /^(?:hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you)(?:[!, .]+(?:how are you(?: today)?))?[!.?\s]*$/i.test(
      text
    )
  )
    return 'greeting'
  if (isProfileMemoryQuestion(text) || isStandaloneMemoryCommand(text)) return 'simple'
  if (isStandaloneArithmetic(parts)) return 'simple'
  if (/\b(?:previous|again|still broken|regression|debug|fix (?:it|the error)|review.*(?:bug|function))\b/i.test(text))
    return 'recovery'
  if (
    text.length > 600 ||
    /\b(?:build|implement|audit|diagnose|refactor|write.*(?:code|function)|compare|research|search|check online|file|website|spreadsheet|agent|security|test|calculate)\b/i.test(
      text
    )
  )
    return 'complex'
  if (/^(?:explain|define|rewrite|rephrase|translate|summari[sz]e)\b/i.test(text) && text.length < 240) return 'simple'
  return 'general'
}

export function selectSmartEffort(
  model: Model,
  task: SmartTask,
  selected: ReasoningEffortOption | undefined
): ReasoningEffortOption | undefined {
  if (selected !== undefined && selected !== 'default') return selected
  if (!model.capabilities) return selected
  const options = deriveThinkingOptions(model) ?? []
  const preferred: ReasoningEffortOption[] =
    task === 'greeting'
      ? ['none', 'minimal', 'low']
      : task === 'simple'
        ? ['low', 'minimal']
        : task === 'complex'
          ? ['medium']
          : task === 'recovery'
            ? ['high', 'medium']
            : []
  return preferred.find((effort) => options.includes(effort)) ?? selected
}

/** Explicit personal-memory questions are text-only, but must retain profile context. */
export function isProfileMemoryQuestion(text: string): boolean {
  return /^(?:what do you (?:know|remember) about me|what is my (?:name|favou?rite [a-z -]{1,40}|preferred [a-z -]{1,40})|what are my preferences)[?.!\s]*$/i.test(
    text.trim()
  )
}

/** Only omit the optional interactive presentation tool for predictable text requests.
 * Unknown, explicitly visual, attached, and tool-dependent requests keep the normal tool set.
 */
export function shouldOmitInlineUi(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  const text = (parts[0].text ?? '').trim()
  if (!text || text.length > 600) return false
  if (
    /\b(?:chart|graph|diagram|visual|visuali[sz]e|interactive|dashboard|infographic|image|picture|plot|draw|render|map|form|button|website|online|browse|search|attached|attachment|file|spreadsheet|tool|skill|screenshot)\b/i.test(
      text
    )
  )
    return false
  return (
    classifySmartTask(parts) === 'greeting' ||
    isStandaloneArithmetic(parts) ||
    isProfileMemoryQuestion(text) ||
    isStandaloneMemoryCommand(text) ||
    useDraftPresentation(parts) ||
    /^(?:explain|define|rewrite|rephrase|translate|compare|write (?:a |an )?(?:python|javascript|typescript) function|review your previous (?:python |javascript |typescript )?function)\b/i.test(
      text
    )
  )
}

/** Rich display only: advanced interactive controls and unknown requests keep the complete catalog. */
export function useCompactInlineUi(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  const text = (parts[0].text ?? '').trim()
  if (!text || text.length > 600) return false
  if (
    /\b(?:interactive|form|button|input|slider|select|checkbox|image|picture|photo|map|tabs|calculator|upload|attachment|file|link|previous|again)\b/i.test(
      text
    )
  )
    return false
  return /\b(?:chart|graph|plot|visuali[sz]e|visual summary|progress bar|metrics dashboard|statistics card)\b/i.test(
    text
  )
}

/** The prompt opts into a local text editor only for clearly requested standalone writing. */
export function useDraftPresentation(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  return /^(?:rewrite professionally|rephrase professionally|(?:write|draft|compose) (?:a |an |the )?(?:professional )?(?:email|letter|message|memo|announcement))\b/i.test(
    (parts[0].text ?? '').trim()
  )
}

/** Opt-in terminal visuals: never suppress a requested explanation, tool action or interactive form. */
export function isExplicitVisualOnly(parts: readonly { type: string; text?: string }[]): boolean {
  if (!useCompactInlineUi(parts)) return false
  const text = parts[0].text ?? ''
  return (
    /\b(?:chart only|graph only|visual only|no (?:extra )?(?:text|explanation))\b/i.test(text) &&
    !/\b(?:then|explain|analyse|analyze|research|search|compare|calculate|and tell|why|how)\b/i.test(text)
  )
}
