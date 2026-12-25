import { deriveThinkingOptions } from '@shared/ai/reasoning'
import type { Model } from '@shared/data/types/model'
import type { ReasoningEffortOption } from '@shared/types/aiSdk'

export type SmartTask = 'greeting' | 'simple' | 'complex' | 'recovery' | 'general'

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
