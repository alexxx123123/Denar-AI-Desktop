import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { dataApiService } from '@data/DataApiService'
import { usePreference } from '@data/hooks/usePreference'
import { useModelMutations } from '@renderer/hooks/useModel'
import { useProviderActions, useProviders } from '@renderer/hooks/useProvider'
import { ipcApi } from '@renderer/ipc'
import {
  DENAR_STRATA_BASE_URL,
  DENAR_STRATA_PROVIDER_ID,
  type LocalStrataInspection,
  type LocalStrataResult
} from '@shared/ai/denarLocalSetup'
import { createUniqueModelId, ENDPOINT_TYPE } from '@shared/data/types/model'

export function DenarStrataSetup() {
  const { t } = useTranslation()
  const [folder, setFolder] = useState<string>()
  const [inspection, setInspection] = useState<LocalStrataInspection>()
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [activate, setActivate] = useState(true)
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<LocalStrataResult>()
  const report = result ?? inspection?.report
  const [, setLocalOnly] = usePreference('chat.local_only.enabled')
  const [, setDefault] = usePreference('chat.default_model_id')
  const { createProvider } = useProviders(undefined, { enabled: false })
  const { updateProviderById } = useProviderActions()
  const { createModel, updateModel } = useModelMutations()

  async function inspect(nextFolder = folder) {
    setChecking(true)
    setMessage('')
    try {
      setInspection(await ipcApi.request('app.denar.strata.inspect', nextFolder))
    } catch {
      setMessage(t('denar.local.inspect_error'))
    } finally {
      setChecking(false)
    }
  }

  async function setup() {
    setBusy(true)
    setMessage('')
    setResult(undefined)
    try {
      const providers = await dataApiService.get('/providers')
      const existing = providers.find((entry) => entry.id === DENAR_STRATA_PROVIDER_ID)
      if (existing && (existing.presetProviderId || existing.name !== 'Denar Strata'))
        throw new Error(t('denar.local.conflict'))
      const verified = await ipcApi.request('app.denar.strata.setup', folder)
      const endpointConfigs = { [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]: { baseUrl: DENAR_STRATA_BASE_URL } }
      if (!existing)
        await createProvider({
          providerId: DENAR_STRATA_PROVIDER_ID,
          name: 'Denar Strata',
          defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
          endpointConfigs
        })
      await updateProviderById(DENAR_STRATA_PROVIDER_ID, { isEnabled: true, endpointConfigs })
      const id = createUniqueModelId(DENAR_STRATA_PROVIDER_ID, verified.model)
      const models = await dataApiService.get('/models', { query: { providerId: DENAR_STRATA_PROVIDER_ID } })
      if (!models.some((entry) => entry.id === id))
        await createModel({
          providerId: DENAR_STRATA_PROVIDER_ID,
          modelId: verified.model,
          name: 'Qwen4 35B Compact (Strata)',
          endpointTypes: [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
          capabilities: verified.capabilities,
          contextWindow: verified.context,
          pricing: {
            input: { perMillionTokens: 0 },
            output: { perMillionTokens: 0 },
            cacheRead: { perMillionTokens: 0 },
            cacheWrite: { perMillionTokens: 0 }
          }
        })
      await updateModel(DENAR_STRATA_PROVIDER_ID, verified.model, {
        isEnabled: true,
        capabilities: verified.capabilities
      })
      if (activate) {
        await setLocalOnly(true)
        await setDefault(id)
      }
      setResult(verified)
      setMessage(t('denar.strata.ready'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('denar.local.setup_error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <h3 className="font-medium">{t('denar.strata.title')}</h3>
      <p className="text-xs text-muted-foreground">{t('denar.strata.description')}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || checking} onClick={() => void inspect()}>
          {t('denar.local.inspect')}
        </Button>
        <Button
          variant="outline"
          disabled={busy || checking}
          onClick={async () => {
            try {
              const next = await ipcApi.request('app.denar.local.choose_folder', 'strata')
              if (next) {
                setFolder(next)
                setResult(undefined)
                await inspect(next)
              }
            } catch {
              setMessage(t('denar.local.inspect_error'))
            }
          }}>
          {t('denar.local.folder')}
        </Button>
      </div>
      {(folder || inspection?.root) && (
        <p className="break-all text-xs text-muted-foreground">{folder || inspection?.root}</p>
      )}
      {inspection && (
        <div className="space-y-2">
          <p className="text-sm">
            {inspection.gpu} · {inspection.ramGb} GB RAM · {inspection.freeRamGb} GB available · {inspection.freeGb} GB{' '}
            {t('denar.local.free')}
          </p>
          {inspection.supported ? (
            <>
              <p className="text-xs text-muted-foreground">{t('denar.strata.approval')}</p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm">{t('denar.local.activate')}</span>
                <Switch checked={activate} disabled={busy} onCheckedChange={setActivate} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || (!inspection.ready && inspection.freeGb < 70)} onClick={() => void setup()}>
                  {t('denar.strata.setup')}
                </Button>
                {busy && (
                  <Button variant="outline" onClick={() => void ipcApi.request('app.denar.strata.cancel')}>
                    {t('denar.local.cancel')}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm">{t('denar.local.unsupported')}</p>
          )}
        </div>
      )}
      {busy && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('denar.strata.working')}
        </p>
      )}
      {report && (
        <p className="text-sm">
          {t('denar.strata.probes', {
            ms: report.textMs,
            tools: report.toolsPassed,
            vision: report.visionPassed ? '✓' : '—'
          })}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </div>
  )
}
