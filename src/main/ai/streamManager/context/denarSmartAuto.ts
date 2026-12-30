import { application } from '@application'
import { aiUsageRecordService } from '@data/services/AiUsageRecordService'
import { loggerService } from '@logger'
import { localOnlyEnabled } from '@main/ai/provider/denarLocalPolicy'
import { modelService } from '@main/data/services/ModelService'
import { providerService } from '@main/data/services/ProviderService'
import { DENAR_LOCAL_PROVIDER_ID, DENAR_STRATA_PROVIDER_ID } from '@shared/ai/denarLocalSetup'
import { type Model, parseUniqueModelId, type UniqueModelId } from '@shared/data/types/model'
import type { ReasoningEffortOption } from '@shared/types/aiSdk'
import { isNonChatModel } from '@shared/utils/model'

import {
  classifySmartTask,
  isStandaloneArithmetic,
  selectSmartEffort,
  shouldOmitInlineUi,
  shouldUseCompactInlineUi,
  shouldUseDraftPresentation
} from './denarSmartPolicy'

const logger = loggerService.withContext('DenarSmartAuto')

export function smartAutoEnabled(): boolean {
  return application.get('PreferenceService').get('chat.smart_auto.enabled') === true
}

export class SmartBudgetReachedError extends Error {}

/** Recorded usage threshold, not a hard limit on in-flight or external API spending. */
export function checkSmartBudget(): void {
  const prefs = application.get('PreferenceService')
  if (localOnlyEnabled() || !prefs.get('chat.smart_auto.enforce_daily_budget')) return
  const budget = prefs.get('app.notification.daily_budget.tokens')
  if (!Number.isSafeInteger(budget) || budget <= 0) return
  const now = new Date()
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1
  if (aiUsageRecordService.totalTokens({ from, to }) >= budget) {
    throw new SmartBudgetReachedError(
      'Denar daily recorded token budget reached. Change the limit in Settings or disable the Smart budget guard.'
    )
  }
}

export function routeSmartTurn(input: {
  model: Model
  parts: readonly { type: string; text?: string }[]
  selection?: ReasoningEffortOption
  allowEconomy: boolean
  allowFullLean?: boolean
  allowLean: boolean
  contextualSimple?: boolean
}) {
  const task = input.contextualSimple ? 'simple' : classifySmartTask(input.parts)
  let model = input.model
  const automatic = input.selection === undefined || input.selection === 'default'
  // Same-provider only; never send a conversation to another provider or invalidate its cache.
  if (automatic && input.allowEconomy && task === 'greeting') {
    const id = application.get('PreferenceService').get('chat.smart_auto.economy_model_id')
    if (id) {
      try {
        const key = parseUniqueModelId(id as UniqueModelId)
        if (key.providerId === model.providerId) {
          const candidate = modelService.getByKey(key.providerId, key.modelId)
          if (
            candidate.isEnabled &&
            providerService.getByProviderId(key.providerId).isEnabled &&
            !isNonChatModel(candidate)
          ) {
            model = candidate
          }
        }
      } catch {
        // Deleted or unavailable model: retain the selected model.
      }
    }
  }
  if (automatic && input.allowEconomy && task === 'greeting' && model.providerId === DENAR_STRATA_PROVIDER_ID) {
    try {
      if (providerService.getByProviderId(DENAR_LOCAL_PROVIDER_ID).isEnabled) {
        const candidates = modelService.list({ providerId: DENAR_LOCAL_PROVIDER_ID, enabled: true })
        const candidate =
          candidates.find((item) => item.apiModelId === 'qwen3.5:4b') ??
          candidates.find((item) => item.apiModelId === 'qwen3.5:9b')
        if (candidate && !isNonChatModel(candidate)) model = candidate
      }
    } catch {
      /* No configured local economy model: keep Strata. */
    }
  }
  const effort = selectSmartEffort(model, task, input.selection)
  const lean = automatic && input.allowLean && (input.contextualSimple || shouldOmitInlineUi(input.parts))
  const fullLean =
    lean && (input.allowFullLean ?? input.allowEconomy) && (task === 'greeting' || isStandaloneArithmetic(input.parts))
  const compactUi = automatic && input.allowLean && !lean && shouldUseCompactInlineUi(input.parts)
  const draftPresentation = automatic && input.allowLean && shouldUseDraftPresentation(input.parts)
  logger.info('Local routing decision', {
    task,
    changedModel: model.id !== input.model.id,
    reasoningEffort: effort,
    lean,
    routingApiTokens: 0
  })
  return {
    model,
    effort,
    lean,
    fullLean,
    compactUi,
    draftPresentation,
    receipt: { task, automatic, changedModel: model.id !== input.model.id, lean }
  }
}
