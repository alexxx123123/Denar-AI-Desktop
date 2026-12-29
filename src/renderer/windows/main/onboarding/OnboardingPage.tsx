import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { ArrowLeft, Check, KeyRound, Languages, LogIn } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Button,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip
} from '@cherrystudio/ui'
import { dataApiService } from '@data/DataApiService'
import { useMultiplePreferences, usePreference } from '@data/hooks/usePreference'
import AppLogo from '@renderer/assets/images/logo.png'
import { WindowControls } from '@renderer/components/WindowControls'
import { useDefaultModel, useModels } from '@renderer/hooks/useModel'
import { useProviders } from '@renderer/hooks/useProvider'
import { appLanguageOptions, isAppLanguage } from '@renderer/i18n/languages'
import i18n from '@renderer/i18n/resolver'
import { ipcApi } from '@renderer/ipc'
import ModelSettings from '@renderer/pages/settings/ModelSettings/ModelSettings'
import { ProviderSettingsPage } from '@renderer/pages/settings/ProviderSettings'
import { toast } from '@renderer/services/toast'
import { isWin } from '@renderer/utils/platform'
import { isProtectedBuiltinAgentRole } from '@shared/ai/builtinAgent'
import type { OnboardingProviderSetupStatus } from '@shared/data/preference/preferenceTypes'
import { CHERRYAI_DEFAULT_UNIQUE_MODEL_ID, isManagedCherryProviderId } from '@shared/data/presets/cherryai'
import type { Model, UniqueModelId } from '@shared/data/types/model'
import { LATEST_PRIVACY_POLICY_VERSION } from '@shared/utils/constants'
import { defaultLanguage } from '@shared/utils/languages'
import { isNonChatModel } from '@shared/utils/model'

type OnboardingStep = 'welcome' | 'google' | 'provider' | 'select-model'
type GoogleAccount = { email: string | null; chatUnlocked: boolean; autoChat: boolean }
type GoogleSnapshot = { id: string; createdTime: string; size: string }
type OnboardingCompletionStatus = Exclude<OnboardingProviderSetupStatus, 'pending'>
type PrivacyChoiceAction = () => void | Promise<void>
interface OnboardingPageProps {
  enableCherryAccountLogin?: boolean
}

const PESSIMISTIC_PREFERENCE_OPTIONS = { optimistic: false } as const
const isOnboardingModel = (model: Model) => !isManagedCherryProviderId(model.providerId) && !isNonChatModel(model)
const ONBOARDING_PREFERENCE_KEYS = {
  providerSetupStatus: 'app.onboarding.provider_setup.status',
  dataCollectionEnabled: 'app.privacy.data_collection.enabled',
  policyVersion: 'app.privacy.policy_version'
} as const

function OnboardingProviderSettings() {
  const router = useMemo(() => {
    const routeTree = createRootRoute({ component: () => <ProviderSettingsPage /> })
    const history = createMemoryHistory({ initialEntries: ['/'] })
    return createRouter({ routeTree, history })
  }, [])

  return <RouterProvider router={router} />
}

export default function OnboardingPage(_props: OnboardingPageProps = {}) {
  void _props // Legacy upstream account-login option is disabled in Denar.
  const { t } = useTranslation()
  const [language, setLanguage] = usePreference('app.language')
  const [, updateOnboardingPreferences] = useMultiplePreferences(
    ONBOARDING_PREFERENCE_KEYS,
    PESSIMISTIC_PREFERENCE_OPTIONS
  )
  const { providers: enabledProviders, isLoading: isProvidersLoading } = useProviders({ enabled: true })
  const { models: enabledModels, isLoading: isModelsLoading } = useModels({ enabled: true })
  const { defaultModel, quickModel, translateModel } = useDefaultModel()
  const [step, setStep] = useState<OnboardingStep>('welcome')
  const [isCompleting, setIsCompleting] = useState(false)
  const [isUpdatingPrivacy, setIsUpdatingPrivacy] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [googleError, setGoogleError] = useState('')
  const [googleAccount, setGoogleAccount] = useState<GoogleAccount>()
  const [passphrase, setPassphrase] = useState('')
  const [snapshots, setSnapshots] = useState<GoogleSnapshot[]>()

  const eligibleProviderIds = new Set(
    enabledProviders.filter((provider) => !isManagedCherryProviderId(provider.id)).map((provider) => provider.id)
  )
  const canCompleteModelSetup = [defaultModel, quickModel, translateModel].every(
    (model) => model && eligibleProviderIds.has(model.providerId) && isOnboardingModel(model)
  )
  const hasEligibleProvider = eligibleProviderIds.size > 0
  const hasEligibleModel = enabledModels.some(
    (model) => eligibleProviderIds.has(model.providerId) && isOnboardingModel(model)
  )
  const isProviderSetupLoading = isProvidersLoading || isModelsLoading
  const canContinueProviderSetup = !isProviderSetupLoading && hasEligibleProvider && hasEligibleModel
  const providerSetupHint = !isProviderSetupLoading
    ? !hasEligibleProvider
      ? t('onboarding.provider_setup.missing_provider')
      : !hasEligibleModel
        ? t('onboarding.provider_setup.missing_model')
        : null
    : null
  const resolvedLanguage = i18n.resolvedLanguage ?? i18n.language
  const displayLanguage = isAppLanguage(language)
    ? language
    : isAppLanguage(resolvedLanguage)
      ? resolvedLanguage
      : defaultLanguage
  const displayLanguageLabel = appLanguageOptions.find((option) => option.value === displayLanguage)?.label

  const updateSeededAgentModels = useCallback(async (modelId: UniqueModelId) => {
    const limit = 500
    let page = 1
    let total = 0

    do {
      const response = await dataApiService.get('/agents', { query: { limit, page } })
      const officialAgents = response.items.filter(
        (agent) =>
          isProtectedBuiltinAgentRole(agent.configuration?.builtin_role) &&
          (agent.model === null || agent.model === CHERRYAI_DEFAULT_UNIQUE_MODEL_ID)
      )
      await Promise.all(
        officialAgents.map((agent) => dataApiService.patch(`/agents/${agent.id}`, { body: { model: modelId } }))
      )
      total = response.total
      page += 1
    } while ((page - 1) * limit < total)
  }, [])

  const updateSeededResourceModels = useCallback(
    async (model: Model) => {
      const assistantUpdate = dataApiService
        .get('/assistants', { query: { limit: 2 } })
        .then(async ({ items, total }) => {
          const assistant = total === 1 ? items[0] : undefined
          if (assistant?.modelId === CHERRYAI_DEFAULT_UNIQUE_MODEL_ID) {
            await dataApiService.patch(`/assistants/${assistant.id}`, { body: { modelId: model.id } })
          }
        })

      await Promise.all([assistantUpdate, updateSeededAgentModels(model.id)])
    },
    [updateSeededAgentModels]
  )

  const handleLanguageChange = (value: string) => {
    if (!isAppLanguage(value)) return

    void i18n.changeLanguage(value)
    void setLanguage(value)
  }

  const persistPrivacyChoice = useCallback(async (): Promise<boolean> => {
    setIsUpdatingPrivacy(true)
    try {
      await updateOnboardingPreferences({ dataCollectionEnabled: false, policyVersion: LATEST_PRIVACY_POLICY_VERSION })
      return true
    } catch {
      toast.error(t('onboarding.privacy.update_failed'))
      return false
    } finally {
      setIsUpdatingPrivacy(false)
    }
  }, [t, updateOnboardingPreferences])

  const complete = useCallback(
    async (status: OnboardingCompletionStatus) => {
      setIsCompleting(true)
      try {
        if (!(await persistPrivacyChoice())) {
          return
        }
        if (status === 'completed' && defaultModel) {
          await updateSeededResourceModels(defaultModel)
        }
        await updateOnboardingPreferences({ providerSetupStatus: status })
      } catch {
        toast.error(t('onboarding.toast.complete_failed'))
      } finally {
        setIsCompleting(false)
      }
    },
    [defaultModel, persistPrivacyChoice, t, updateOnboardingPreferences, updateSeededResourceModels]
  )

  const runAfterPrivacyChoice = useCallback(
    async (action: PrivacyChoiceAction) => {
      if (await persistPrivacyChoice()) {
        await action()
      }
    },
    [persistPrivacyChoice]
  )

  const runGoogle = async (action: () => Promise<void>) => {
    setGoogleBusy(true)
    setGoogleError('')
    try {
      await action()
    } catch {
      setGoogleError(t('denar.google.onboarding_error'))
    } finally {
      setGoogleBusy(false)
    }
  }
  const startGoogle = () =>
    runGoogle(async () => {
      if (!(await persistPrivacyChoice())) return
      const current = await ipcApi.request('app.denar.google.status')
      const account = current.email ? current : await ipcApi.request('app.denar.google.connect')
      if (!account.email) throw new Error('Google account not connected')
      setGoogleAccount(account)
      setSnapshots(undefined)
      window.dispatchEvent(new Event('denar-google-account-changed'))
      setStep('google')
    })

  const unlockAndSync = () =>
    runGoogle(async () => {
      try {
        if (!googleAccount?.chatUnlocked) await ipcApi.request('app.denar.google.chat_unlock', passphrase)
      } finally {
        setPassphrase('')
      }
      await ipcApi.request('app.denar.google.chat_auto', true)
      const account = await ipcApi.request('app.denar.google.status')
      setGoogleAccount(account)
      if (!account.autoChat) return
      await ipcApi.request('app.denar.google.chat_auto_now')
      window.dispatchEvent(new Event('denar-google-account-changed'))
      await complete('skipped')
    })

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-sidebar text-foreground">
      <div
        className="drag flex h-[var(--app-top-chrome-height)] shrink-0 items-stretch justify-end"
        style={isWin ? { minHeight: 'env(titlebar-area-height, 0px)' } : undefined}>
        <div className="nodrag mr-2 flex items-center gap-1">
          <div data-onboarding-language-select="" className="nodrag">
            <Select value={displayLanguage} onValueChange={handleLanguageChange}>
              <SelectTrigger
                aria-label={t('common.language')}
                variant="ghost"
                size="sm"
                className="nodrag h-7 w-auto gap-1.5 border-0 px-2 text-xs text-muted-foreground shadow-none hover:bg-accent/50 hover:text-foreground focus-visible:bg-accent/50 focus-visible:text-foreground aria-expanded:border-transparent aria-expanded:ring-0 [&_svg]:size-3.5 [&_svg]:opacity-60">
                <Languages className="size-3.5" />
                <SelectValue>{displayLanguageLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                {appLanguageOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <span aria-hidden="true">{option.flag}</span>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="nodrag text-muted-foreground hover:text-foreground"
            onClick={() => void complete('skipped')}
            disabled={isCompleting || isUpdatingPrivacy || googleBusy}>
            {t('onboarding.skip')}
          </Button>
        </div>
        <WindowControls />
      </div>

      <div className="flex min-h-0 flex-1 px-2 pb-2">
        <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] border-[0.5px] border-border bg-background">
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {step === 'welcome' && (
              <div className="flex h-full w-full items-center justify-center px-6 pb-20">
                <div className="flex w-full max-w-[420px] flex-col items-center">
                  <img src={AppLogo} alt="Denar AI" className="size-16 rounded-xl" />
                  <div className="mt-5 flex flex-col gap-2 text-center">
                    <h1 className="m-0 text-2xl font-semibold text-foreground">{t('onboarding.welcome.title')}</h1>
                    <p className="m-0 text-sm text-muted-foreground">{t('denar.google.onboarding_subtitle')}</p>
                  </div>
                  <div className="mt-8 flex w-full flex-col gap-3">
                    <Button
                      type="button"
                      size="lg"
                      className="h-11 w-full rounded-xl"
                      loading={googleBusy}
                      disabled={isUpdatingPrivacy || googleBusy}
                      onClick={() => void startGoogle()}>
                      <LogIn size={16} />
                      {t('denar.google.signin')}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      className="h-11 w-full rounded-xl"
                      disabled={isUpdatingPrivacy || googleBusy}
                      onClick={() => void runAfterPrivacyChoice(() => setStep('provider'))}>
                      <KeyRound size={16} />
                      {t('onboarding.welcome.other_provider')}
                    </Button>
                  </div>
                  {googleError && (
                    <p role="alert" className="mt-3 text-center text-sm text-destructive">
                      {googleError}
                    </p>
                  )}
                  {googleBusy && (
                    <p role="status" className="mt-3 text-center text-sm text-muted-foreground">
                      {t('denar.google.onboarding_signing_in')}
                    </p>
                  )}
                  <p className="mt-4 mb-0 text-center text-xs text-muted-foreground">
                    {t('onboarding.welcome.setup_hint')}
                  </p>
                </div>
              </div>
            )}

            {step === 'google' && googleAccount?.email && (
              <div className="flex h-full min-h-0 w-full flex-col">
                <ScrollArea contentProps={{ className: 'flex justify-center px-6 py-8' }} className="min-h-0 flex-1">
                  <div className="my-auto w-full max-w-[460px] space-y-5">
                    <div className="space-y-2 text-center">
                      <Check className="mx-auto size-8 text-foreground" aria-hidden="true" />
                      <h1 className="text-2xl font-semibold">{t('denar.google.onboarding_connected')}</h1>
                      <p className="break-all text-sm text-muted-foreground">{googleAccount.email}</p>
                    </div>
                    <section className="space-y-3 rounded-xl border border-border p-4">
                      <h2 className="font-semibold">{t('denar.google.chat_title')}</h2>
                      <p className="text-sm text-muted-foreground">{t('denar.google.chat_description')}</p>
                      {!googleAccount.chatUnlocked && (
                        <>
                          <label htmlFor="onboarding-sync-passphrase" className="block text-xs text-muted-foreground">
                            {t('denar.google.chat_passphrase')}
                          </label>
                          <input
                            id="onboarding-sync-passphrase"
                            type="password"
                            autoComplete="off"
                            maxLength={256}
                            disabled={googleBusy}
                            className="w-full rounded-md border border-border bg-background p-2 text-sm"
                            value={passphrase}
                            onChange={(event) => setPassphrase(event.target.value)}
                          />
                        </>
                      )}
                      <Button
                        className="w-full"
                        disabled={googleBusy || isCompleting || (!googleAccount.chatUnlocked && passphrase.length < 12)}
                        onClick={() => void unlockAndSync()}>
                        {t('denar.google.onboarding_sync')}
                      </Button>
                    </section>
                    <section className="space-y-3 rounded-xl border border-border p-4">
                      <h2 className="font-semibold">{t('denar.google.full_backup')}</h2>
                      <p className="text-sm text-muted-foreground">{t('denar.google.recovery_hint')}</p>
                      <Button
                        variant="outline"
                        className="w-full"
                        disabled={googleBusy || isCompleting}
                        onClick={() =>
                          void runGoogle(async () => setSnapshots(await ipcApi.request('app.denar.google.list')))
                        }>
                        {t('denar.google.list')}
                      </Button>
                      {snapshots?.length === 0 && (
                        <p className="text-sm text-muted-foreground">{t('denar.google.onboarding_no_backups')}</p>
                      )}
                      {snapshots?.map((snapshot, index) => (
                        <div
                          key={snapshot.id}
                          className="flex items-center justify-between gap-2 border-t border-border pt-2">
                          <span className="text-sm">
                            {index === 0 && t('denar.google.latest') + ' · '}
                            {new Date(snapshot.createdTime).toLocaleString()} ·{' '}
                            {(Number(snapshot.size) / 1024 ** 2).toFixed(1)} MB
                          </span>
                          <Button
                            variant="outline"
                            disabled={googleBusy || isCompleting}
                            onClick={() =>
                              void runGoogle(async () => {
                                await ipcApi.request('app.denar.google.restore', snapshot.id)
                              })
                            }>
                            {t('denar.google.restore')}
                          </Button>
                        </div>
                      ))}
                    </section>
                    {googleError && (
                      <p role="alert" className="text-sm text-destructive">
                        {googleError}
                      </p>
                    )}
                    {googleBusy && (
                      <p role="status" className="text-sm text-muted-foreground">
                        {t('denar.google.busy')}
                      </p>
                    )}
                    <Button
                      variant="outline"
                      className="w-full"
                      disabled={googleBusy || isCompleting}
                      onClick={() => void complete('skipped')}>
                      {t('denar.google.onboarding_continue')}
                    </Button>
                    <p className="text-center text-xs text-muted-foreground">
                      {t('denar.google.onboarding_provider_hint')}
                    </p>
                  </div>
                </ScrollArea>
              </div>
            )}

            {step === 'provider' && (
              <div className="flex h-full min-h-0 w-full flex-col">
                <OnboardingHeader
                  title={t('onboarding.provider_setup.title')}
                  onBack={() => setStep('welcome')}
                  padded
                />
                <div className="min-h-0 flex-1 border-y border-border">
                  <OnboardingProviderSettings />
                </div>
                <div className="flex shrink-0 justify-end gap-2 px-5 py-3">
                  <Button type="button" variant="outline" onClick={() => setStep('welcome')}>
                    {t('common.back')}
                  </Button>
                  <Tooltip
                    content={providerSetupHint}
                    placement="top"
                    classNames={{
                      content:
                        'dark:bg-neutral-100 dark:text-neutral-900 dark:[&_svg]:fill-neutral-100! dark:[&_svg]:stroke-neutral-100!'
                    }}>
                    <Button
                      type="button"
                      aria-disabled={!canContinueProviderSetup}
                      className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                      onClick={() => canContinueProviderSetup && setStep('select-model')}>
                      {t('onboarding.provider_setup.next')}
                    </Button>
                  </Tooltip>
                </div>
              </div>
            )}

            {step === 'select-model' && (
              <div className="flex h-full min-h-0 w-full flex-col">
                <OnboardingHeader
                  title={t('onboarding.select_model.title')}
                  onBack={() => setStep('provider')}
                  padded
                />
                <ScrollArea
                  contentProps={{ className: 'flex justify-center px-6 py-8' }}
                  className="min-h-0 flex-1 border-t border-border">
                  <div className="my-auto w-full max-w-[440px]">
                    <div className="w-full">
                      <ModelSettings
                        autoFillEmptyModels
                        onDefaultModelSelected={updateSeededResourceModels}
                        showSettingsButton={false}
                        showDescription={false}
                        showDividers={false}
                        showPaintingModel={false}
                        modelFilter={isOnboardingModel}
                        compact
                        className="mt-4 min-h-0 w-full flex-none overflow-visible"
                      />
                      <div className="mt-5 flex flex-col items-center gap-3">
                        <Button
                          type="button"
                          size="lg"
                          className="w-full"
                          loading={isCompleting}
                          disabled={!canCompleteModelSetup || isUpdatingPrivacy}
                          onClick={() => void complete('completed')}>
                          <Check size={16} />
                          {t('onboarding.select_model.start')}
                        </Button>
                        <p className="m-0 text-center text-xs text-muted-foreground">
                          {t('onboarding.select_model.change_later')}
                        </p>
                      </div>
                    </div>
                  </div>
                </ScrollArea>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

interface OnboardingHeaderProps {
  title: string
  onBack: () => void
  padded?: boolean
}

function OnboardingHeader({ title, onBack, padded = false }: OnboardingHeaderProps) {
  return (
    <div className={padded ? 'flex shrink-0 items-center gap-3 px-5 py-4' : 'flex shrink-0 items-center gap-3 py-4'}>
      <Button type="button" variant="outline" size="icon-sm" className="shrink-0" onClick={onBack} aria-label={title}>
        <ArrowLeft size={15} />
      </Button>
      <div className="flex min-w-0 flex-1 items-center">
        <h2 className="m-0 truncate text-base font-semibold text-foreground">{title}</h2>
      </div>
    </div>
  )
}
