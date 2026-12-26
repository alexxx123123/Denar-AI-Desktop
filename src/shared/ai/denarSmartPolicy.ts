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

/** A bounded, independently answerable named-place current-weather question. No location guessing. */
export function isStandaloneWeather(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  const text = (parts[0].text ?? '')
    .trim()
    .replace(/\b(?:weahter|waether|wether|heawhthe|hea whthe)\b/gi, 'weather')
    .replace(/\bwhat shte\b/gi, 'whats the')
    .replace(/\bweather rlike\b/gi, 'weather like')
  return (
    text.length <= 140 &&
    /^(?:(?:what(?:'s| is|s)?|how(?:'s| is|s)?) (?:the )?(?:current )?)?(?:weather|temperature)(?: (?:like|right now|today|now))? (?:in|for|at) [\p{L}][\p{L} .,'-]{1,64}(?: today| now| right now)?[?.!]?$/iu.test(
      text
    ) &&
    !/\b(?:here|there|near me|my|our|and|also|then|versus|previous|again|forecast|tomorrow|next|yesterday)\b/i.test(
      text
    )
  )
}

/** Only complete, narrowly specified drafts whose content does not rely on earlier chat. */
export function isStandaloneDraft(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  const text = (parts[0].text ?? '').trim()
  // A literal inline draft is self-contained; references to outside content are not.
  const inline = /^(?:rewrite|rephrase)(?: professionally| politely)?\s*:\s*(.+)$/is.exec(text)?.[1]
  if (
    inline &&
    inline.length <= 1600 &&
    /[\p{L}]/u.test(inline) &&
    !/\b(?:previous|earlier|above|below|attached|as discussed|same as|based on|the following document)\b/i.test(inline)
  )
    return true
  return (
    text.length <= 240 &&
    /^(?:write|draft|compose) (?:a |an )?(?:professional |polite )?(?:email|message|letter) (?:asking|to) [\p{L}][\p{L} .'-]{0,50} to (?:send|provide|confirm|share|submit|finish|review) (?:me )?(?:the |a |my )?(?:report|document|update|feedback|information)(?: (?:by )?(?:today|tomorrow|this week|next week|as soon as possible))?[.!?]?$/iu.test(
      text
    ) &&
    !/\b(?:previous|again|same|earlier|above|attached|following|that|this report|discussed|mentioned|and|then|based on)\b/i.test(
      text
    )
  )
}

/** Explicit topic recall: use previous final answers, not bulky old research traces, when safe. */
export function isTextComparisonFollowup(parts: readonly { type: string; text?: string }[]): boolean {
  if (parts.length !== 1 || parts[0].type !== 'text') return false
  const text = (parts[0].text ?? '').trim()
  return (
    text.length <= 200 &&
    /^(?:going back to|back to|returning to) (?:the )?[\p{L}\d][\p{L}\d .'-]{2,64},? (?:which|what) (?:one |model |phone |option )?(?:has|is|offers) (?:the )?best [\p{L} -]{2,45}(?: and why)?[?.!]?$/iu.test(
      text
    ) &&
    !/\b(?:current|latest|today|price|source|citation|search|online|file|attachment|screenshot|chart|image|link|update)\b/i.test(
      text
    )
  )
}

/** Locally recognized retrospective questions; no external fact retrieval is required. */
export function isConversationRecall(parts: readonly { type: string; text?: string }[]): boolean {
  return (
    parts.length === 1 &&
    parts[0].type === 'text' &&
    /^what [\p{L}\d -]{2,56} did we (?:compare|discuss|mention|review|choose|talk about) (?:earlier|before|previously|in this chat)[?.!]?$/iu.test(
      (parts[0].text ?? '').trim()
    )
  )
}

// A short date continuation is only classified as simple when its antecedent is identified.
export function isTemporalFollowup(parts: readonly { type: string; text?: string }[]): boolean {
  return (
    parts.length === 1 &&
    parts[0].type === 'text' &&
    /^(?:what about|and|how about) (?:today|tomorrow|tonight|this (?:morning|afternoon|evening|weekend)|next week|(?:mon|tues|wednes|thurs|fri|satur|sun)day)[?.!]?$/i.test(
      (parts[0].text ?? '').trim()
    )
  )
}

export type SmartContextMode = 'standalone' | 'text-followup' | 'recall' | 'temporal-followup'

export function selectSmartContextMode(
  parts: readonly { type: string; text?: string }[]
): SmartContextMode | undefined {
  if (isStandaloneArithmetic(parts) || isStandaloneDraft(parts) || isStandaloneWeather(parts)) return 'standalone'
  if (isTextComparisonFollowup(parts)) return 'text-followup'
  if (isConversationRecall(parts)) return 'recall'
  return undefined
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
  if (isStandaloneArithmetic(parts) || isStandaloneWeather(parts) || isStandaloneDraft(parts)) return 'simple'
  if (isConversationRecall(parts)) return 'simple'
  if (isTextComparisonFollowup(parts)) return 'complex'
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
    isStandaloneWeather(parts) ||
    isTextComparisonFollowup(parts) ||
    isConversationRecall(parts) ||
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
