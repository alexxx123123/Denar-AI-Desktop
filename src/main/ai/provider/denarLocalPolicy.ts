import { application } from '@application'
import { DENAR_STRATA_PROVIDER_ID, isStrataBaseUrl, isStrataModel } from '@shared/ai/denarLocalSetup'
import { LOCAL_EMBEDDING_PROVIDER_ID } from '@shared/data/presets/localEmbedding'
import type { Model } from '@shared/data/types/model'
import type { Provider } from '@shared/data/types/provider'
import { getRawModelId } from '@shared/utils/model'
import { matchesPreset } from '@shared/utils/provider'
import { SystemProviderIds } from '@shared/utils/systemProviderId'

export function localOnlyEnabled(): boolean {
  return application.get('PreferenceService').get('chat.local_only.enabled') === true
}

export function isLoopbackModelUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    )
  } catch {
    return false
  }
}

/** Safe import default, not a claim about available VRAM. Users can edit the model context. */
export function defaultLocalContextWindow(baseUrl: string, trainedContext?: number): number | undefined {
  if (!isLoopbackModelUrl(baseUrl) || trainedContext === undefined) return trainedContext
  return Math.min(trainedContext, 16384)
}

export function assertLocalInferenceAllowed(provider: Provider, model: Model, baseUrl: string): void {
  if (provider.id === LOCAL_EMBEDDING_PROVIDER_ID) return
  if (provider.id === DENAR_STRATA_PROVIDER_ID) {
    if (isStrataBaseUrl(baseUrl) && isStrataModel(getRawModelId(model))) return
    throw new Error('Denar Strata requires its approved Qwen4 loopback endpoint.')
  }
  const localPreset =
    matchesPreset(provider, SystemProviderIds.ollama) || matchesPreset(provider, SystemProviderIds.lmstudio)
  // Ollama may serve cloud models through localhost, so reject known cloud tags too.
  const cloudTag = /(?:^|[/:._-])cloud(?:$|[/:._-])/i.test(getRawModelId(model))
  if (!localPreset || !isLoopbackModelUrl(baseUrl) || cloudTag) {
    throw new Error(
      'Local-only inference is enabled. Select a downloaded Ollama or LM Studio model on this PC, or explicitly disable Local-only AI inference in Smart Intelligence settings.'
    )
  }
}
