import { deriveThinkingOptions } from '@shared/ai/reasoning'
import type { Model } from '@shared/data/types/model'
import type { ReasoningEffortOption } from '@shared/types/aiSdk'

import { isStandaloneMemoryCommand } from './denarMemory'

export type SmartTask = 'greeting' | 'simple' | 'complex' | 'recovery' | 'general'

/** Parse only fully specified, bounded arithmetic. No evaluation, context inference or API calls. */
export function parseStandaloneArithmetic(parts: readonly { type: string; text?: string }[]):
  | {
      expression: string
      currency?: string
    }
  | undefined {
  if (parts.length !== 1 || parts[0].type !== 'text') return
  const raw = (parts[0].text ?? '').trim()
  if (raw.length > 180 || /[\r\n]/.test(raw)) return
  const text = raw.replace(/[?.!]$/, '')
  // Fully specified metered cost, optionally with a fixed fee. Require the same unit and currency.
  const bill =
    /^(?:calculate|compute) the (?:monthly |total )?cost of using (\d+(?:\.\d+)?) (kwh|m³|gb|kg|units)(?: of electricity)? at ([€$£])(\d+(?:\.\d+)?) per \2(?:,? plus a fixed \3(\d+(?:\.\d+)?) fee)?$/i.exec(
      text
    )
  if (bill) return { expression: bill[1] + '*' + bill[4] + (bill[5] ? '+' + bill[5] : ''), currency: bill[3] }
  if (raw.length > 100) return
  const expression = text
    .replace(/^(?:what is|what's|calculate|compute)\s+/i, '')
    .replace(/\b(?:multiplied by|times)\b/gi, '*')
    .replace(/\bdivided by\b/gi, '/')
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
  const percent = /^(\d+(?:\.\d+)?)\s*%\s+of\s+(\d+(?:\.\d+)?)$/i.exec(expression)
  if (percent) return { expression: percent[1] + '/100*' + percent[2] }
  if (/^[0-9]+(?:\.[0-9]+)?(?:\s*[+−×÷*/-]\s*[0-9]+(?:\.[0-9]+)?){1,8}$/.test(expression)) return { expression }
  return undefined
}

export function isStandaloneArithmetic(parts: readonly { type: string; text?: string }[]): boolean {
  return parseStandaloneArithmetic(parts) !== undefined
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

// Deliberately exclude requests for external facts, execution, fresh evidence,
// attachments or visuals. The selected text-only route must not remove a needed capability.
const externalOrArtifact =
  /\b(?:online|browse|search|look up|website|url|latest|current|verify online|check online|run (?:the |this |these )?(?:code|tests?|script|command)|execute|deploy|install|download|upload|attach(?:ed|ment)?|file|spreadsheet|repository|repo|tool|skill|image|picture|chart|graph|diagram|screenshot|visuali[sz]e)\b/i

function boundedText(parts: readonly { type: string; text?: string }[]): string | undefined {
  if (parts.length !== 1 || parts[0].type !== 'text') return undefined
  const text = (parts[0].text ?? '').trim()
  return text && text.length <= 1600 ? text : undefined
}

/** Retrospective factual questions, including questions with a second explicitly retrospective clause. */
export function isConversationRecall(parts: readonly { type: string; text?: string }[]): boolean {
  const text = boundedText(parts)
  if (!text || text.length > 450 || externalOrArtifact.test(text)) return false
  const question = text.replace(
    /^(?:going back to|back to|returning to|thinking back to|earlier in) (?:the (?:beginning|start|earlier part) of )?(?:our |this |the )?(?:conversation|chat|discussion)[,.:]?\s*/i,
    ''
  )
  return (
    /^(?:what|which|who|when|where|how (?:many|much|long))\b/i.test(question) &&
    /\b(?:did (?:we|you|i) (?:compare|discuss|mention|review|choose|talk about|say|tell|recommend|decide|agree|suggest|select|describe|explain|give|report|predict|forecast|estimate)|(?:we|you|i) (?:previously|earlier) (?:discussed|mentioned|compared|said|recommended|decided|chose))\b/i.test(
      text
    ) &&
    !/\b(?:and (?:then |also )?(?:check|find|research|calculate|work out|compare|update|review|write|make|build|recommend)|should (?:i|we)|right now|today's price)\b/i.test(
      text
    )
  )
}

/** Self-contained prose or code generation: the task contains its own subject,
 * and does not request execution. Ambiguous references retain ordinary history. */
export function isIndependentTextTask(parts: readonly { type: string; text?: string }[]): boolean {
  const text = boundedText(parts)
  if (
    !text ||
    externalOrArtifact.test(text) ||
    /\b(?:previous|earlier|above|below|following|attached|as discussed|same as|based on|this (?:code|function|implementation|answer|message|document|project)|that (?:code|function|implementation|answer|message|document|project)|our (?:code|project|conversation)|the other|the (?:data|document|report|attachment|previous result)|again|continue|update it|fix it|my|our|your)\b/i.test(
      text
    )
  )
    return false
  return (
    /^(?:write|create|implement|design|give me|generate|provide) (?:a |an |the )?(?:(?:[\w+#.-]+ )?)(?:function|class|algorithm|regular expression|code example)\b.{12,}/is.test(
      text
    ) ||
    (/^(?:explain|define|describe) (?:the )?[\p{L}\d][\p{L}\d /+.#'-]{2,100}(?:[,.?!]|$)/iu.test(text) &&
      !/\b(?:it|them|this|that|these|those|my|our|your)\b/i.test(text))
  )
}

/** Explicit transformation/review of a prior answer. High reasoning is compatible with this bounded context. */
export function isPreviousTextTask(parts: readonly { type: string; text?: string }[]): boolean {
  const text = boundedText(parts)
  if (!text || externalOrArtifact.test(text)) return false
  return (
    /^(?:(?:critically|carefully|thoroughly|please)\s+)*(?:review|critique|improve|refactor|explain|summari[sz]e|shorten|rewrite|rephrase|simplify)\b/i.test(
      text
    ) &&
    /\b(?:your|the|my) (?:previous|prior|last) (?:[\w+#.-]+ )?(?:function|implementation|code|solution|answer|response|explanation|draft|message)\b/i.test(
      text
    ) &&
    !/\b(?:entire|all|every) (?:chat|conversation|history|messages|responses)\b/i.test(text)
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

// Narrow only clearly self-contained, named-subject research. Never infer a
// subject from pronouns, private accounts, files or the previous conversation.
export function isIndependentPublicResearch(parts: readonly { type: string; text?: string }[]): boolean {
  const text = boundedText(parts)
  if (
    !text ||
    text.length > 800 ||
    /^(?:compare|research|find information about) (?:it|them|this|that|these|those|the (?:two|three|four|options|items|phones|models|products|ones|same|above))(?:\s|[,.?!]|$)/i.test(
      text
    ) ||
    /\b(?:my|our|your|previous|earlier|above|attached|same as|that one|these|those|again|account|login|private|file|repository|install|download|send|buy)\b/i.test(
      text
    )
  )
    return false
  return (
    /^(?:compare|research|find information about) [\p{L}\d][^?!;]{10,}/iu.test(text) &&
    /\b(?:specifications?|specs?|pictures?|photos?|images?|reviews?|sources?|citations?|prices?|current|latest|online|web)\b/i.test(
      text
    )
  )
}

export type SmartContextMode =
  | 'standalone'
  | 'text-followup'
  | 'recall'
  | 'temporal-followup'
  | 'independent-text'
  | 'previous-text'
  | 'public-research'

/** A pure-text route is independent of the model's chosen reasoning effort.
 * The caller must confirm the history projection before disabling tools. */
export function isTextOnlyContextMode(
  mode: SmartContextMode | undefined,
  parts: readonly { type: string; text?: string }[]
): boolean {
  return (
    mode === 'independent-text' ||
    mode === 'previous-text' ||
    mode === 'recall' ||
    (mode === 'standalone' && (isStandaloneArithmetic(parts) || isStandaloneDraft(parts)))
  )
}

export function selectSmartContextMode(
  parts: readonly { type: string; text?: string }[]
): SmartContextMode | undefined {
  if (isStandaloneArithmetic(parts) || isStandaloneDraft(parts) || isStandaloneWeather(parts)) return 'standalone'
  if (isTextComparisonFollowup(parts)) return 'text-followup'
  if (isConversationRecall(parts)) return 'recall'
  if (isIndependentPublicResearch(parts)) return 'public-research'
  if (isPreviousTextTask(parts)) return 'previous-text'
  if (isIndependentTextTask(parts)) return 'independent-text'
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
    isPreviousTextTask(parts) ||
    isIndependentTextTask(parts) ||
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
  if (!text || text.length > 800) return false
  if (isIndependentPublicResearch(parts))
    return /\b(?:pictures?|photos?|images?|table|comparison|compare)\b/i.test(text)
  if (
    /\b(?:form|button|input|slider|select|checkbox|image|picture|photo|map|calculator|upload|attachment|file|link|previous|again)\b/i.test(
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
  if (!useCompactInlineUi(parts) || /\b(?:interactive|tabs|images?|pictures?)\b/i.test(parts[0]?.text ?? ''))
    return false
  const text = parts[0].text ?? ''
  return (
    /\b(?:chart only|graph only|visual only|no (?:extra )?(?:text|explanation))\b/i.test(text) &&
    !/\b(?:then|explain|analyse|analyze|research|search|compare|calculate|and tell|why|how)\b/i.test(text)
  )
}
