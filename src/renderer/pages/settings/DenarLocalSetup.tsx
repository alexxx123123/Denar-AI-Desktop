import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { dataApiService } from '@data/DataApiService'
import { usePreference } from '@data/hooks/usePreference'
import { useModelMutations } from '@renderer/hooks/useModel'
import { useProviderActions, useProviders } from '@renderer/hooks/useProvider'
import { ipcApi } from '@renderer/ipc'
import {
  DENAR_LOCAL_PROVIDER_ID,
  LOCAL_MODEL_CHOICES,
  type LocalModelChoice,
  type LocalSetupInspection,
  type LocalSetupProgress
} from '@shared/ai/denarLocalSetup'
import { ENDPOINT_TYPE, createUniqueModelId } from '@shared/data/types/model'

export function DenarLocalSetup() {
  const { t } = useTranslation()
  const [inspection, setInspection] = useState<LocalSetupInspection>()
  const [folder, setFolder] = useState<string>()
  const [model, setModel] = useState<LocalModelChoice>('qwen3.5:4b')
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [activate, setActivate] = useState(true)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState<LocalSetupProgress>({ stage: 'idle', active: false })
  const [, setLocalOnly] = usePreference('chat.local_only.enabled')
  const [, setDefault] = usePreference('chat.default_model_id')
  const { createProvider } = useProviders(undefined, { enabled: false })
  const { updateProviderById } = useProviderActions()
  const { createModel, updateModel } = useModelMutations()

  useEffect(() => {
    if (!busy) return
    let mounted = true
    const refresh = async () => {
      try {
        const next = await ipcApi.request('app.denar.local.progress')
        if (mounted) setProgress(next)
      } catch {
        // The setup request reports errors.
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 500)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [busy])

  async function inspect(nextFolder = folder) {
    setChecking(true)
    setMessage('')
    try {
      const info = nextFolder
        ? await ipcApi.request('app.denar.local.inspect', nextFolder)
        : await ipcApi.request('app.denar.local.inspect', undefined)
      setInspection(info)
      setModel(info.recommended)
    } catch {
      setMessage(t('denar.local.inspect_error'))
    } finally {
      setChecking(false)
    }
  }

  async function setup() {
    setBusy(true)
    setMessage('')
    setProgress({ stage: 'checking', active: true })
    try {
      // This button is the explicit approval to download, run and test the chosen model.
      const result = await ipcApi.request('app.denar.local.setup', folder ? { model, folder } : model)
      const endpointConfigs = { [ENDPOINT_TYPE.OLLAMA_CHAT]: { baseUrl: result.origin } }
      const providers = await dataApiService.get('/providers')
      const existing = providers.find((entry) => entry.id === DENAR_LOCAL_PROVIDER_ID)
      if (existing && (existing.presetProviderId !== 'ollama' || existing.name !== 'Denar Local AI'))
        throw new Error(t('denar.local.conflict'))
      if (!existing) {
        await createProvider({
          providerId: DENAR_LOCAL_PROVIDER_ID,
          presetProviderId: 'ollama',
          name: 'Denar Local AI',
          defaultChatEndpoint: ENDPOINT_TYPE.OLLAMA_CHAT,
          endpointConfigs
        })
      }
      await updateProviderById(DENAR_LOCAL_PROVIDER_ID, { isEnabled: true, endpointConfigs })
      const models = await dataApiService.get('/models', { query: { providerId: DENAR_LOCAL_PROVIDER_ID } })
      const id = createUniqueModelId(DENAR_LOCAL_PROVIDER_ID, result.model)
      const previous = models.find((entry) => entry.id === id)
      if (!previous) {
        await createModel({
          providerId: DENAR_LOCAL_PROVIDER_ID,
          modelId: result.model,
          name: LOCAL_MODEL_CHOICES.find((entry) => entry.id === result.model)?.label ?? result.model,
          endpointTypes: [ENDPOINT_TYPE.OLLAMA_CHAT],
          capabilities: result.capabilities,
          contextWindow: result.context,
          pricing: {
            input: { perMillionTokens: 0 },
            output: { perMillionTokens: 0 },
            cacheRead: { perMillionTokens: 0 },
            cacheWrite: { perMillionTokens: 0 }
          }
        })
      }
      await updateModel(DENAR_LOCAL_PROVIDER_ID, result.model, { isEnabled: true })
      if (activate) {
        await setLocalOnly(true)
        await setDefault(id)
      }
      setMessage(t('denar.local.ready'))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('denar.local.setup_error'))
    } finally {
      setProgress({ active: false, stage: 'idle' })
      setBusy(false)
    }
  }

  const runtimeKey = `denar.local.runtime.${inspection?.availableRuntime ?? 'download'}`
  const stageKey = `denar.local.stage.${progress.stage}`

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <h3 className="font-medium">{t('denar.local.title')}</h3>
      <p className="text-xs text-muted-foreground">{t('denar.local.description')}</p>
      <Button variant="outline" disabled={checking || busy} onClick={() => void inspect()}>
        {t(checking ? 'denar.local.checking' : 'denar.local.inspect')}
      </Button>
      <Button
        variant="outline"
        disabled={checking || busy}
        onClick={async () => {
          try {
            const next = await ipcApi.request('app.denar.local.choose_folder', 'ollama')
            if (next) {
              setFolder(next)
              await inspect(next)
            }
          } catch {
            setMessage(t('denar.local.inspect_error'))
          }
        }}>
        {t('denar.local.folder')}
      </Button>
      {(folder || inspection?.root) && (
        <p className="break-all text-xs text-muted-foreground">{folder || inspection?.root}</p>
      )}
      {inspection && (
        <div className="space-y-2">
          <p className="text-sm">
            {inspection.gpu} · {inspection.ramGb} GB RAM · {inspection.freeGb} GB {t('denar.local.free')}
          </p>
          <p className="text-xs text-muted-foreground">{t(runtimeKey)}</p>
          {inspection.supported ? (
            <>
              <div className="flex flex-wrap gap-2">
                {LOCAL_MODEL_CHOICES.map((choice) => (
                  <Button
                    key={choice.id}
                    variant={model === choice.id ? 'default' : 'outline'}
                    disabled={busy}
                    onClick={() => setModel(choice.id)}>
                    {choice.label} · ~{choice.downloadGb} GB {inspection.recommended === choice.id ? '★' : ''}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t('denar.local.approval')}</p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm">{t('denar.local.activate')}</span>
                <Switch checked={activate} disabled={busy} onCheckedChange={setActivate} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => void setup()}>
                  {t('denar.local.setup')}
                </Button>
                {busy && (
                  <Button
                    variant="outline"
                    onClick={() => void ipcApi.request('app.denar.local.cancel').catch(() => undefined)}>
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
          {t(stageKey)}
          {progress.downloadedBytes !== undefined && progress.totalBytes
            ? ` · ${Math.min(100, Math.floor((progress.downloadedBytes / progress.totalBytes) * 100))}%`
            : ''}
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
