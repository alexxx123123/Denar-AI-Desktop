import { useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import { Github, RefreshCw, Scale, Stethoscope } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge, Button } from '@cherrystudio/ui'
import AppLogo from '@renderer/assets/images/logo.png'
import { DoctorPopup } from '@renderer/components/doctor'
import LogoAvatar from '@renderer/components/icons/LogoAvatar'
import {
  SettingGroup,
  SettingRow,
  SettingsContentColumn,
  SettingsPageHeader
} from '@renderer/components/SettingsPrimitives'
import { useTheme } from '@renderer/hooks/useTheme'
import { ipcApi } from '@renderer/ipc'
import { openExternalWebsite } from '@renderer/services/website'
import type { DenarUpdateProgress } from '@shared/ipc/schemas/app'
import { DENAR_RELEASE } from '@shared/utils/constants'
import { DOCTOR_OPEN_QUERY_PARAM, type DoctorPanel } from '@shared/utils/doctor'

export default function AboutSettings() {
  const { t } = useTranslation()
  const [updating, setUpdating] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')
  const [progress, setProgress] = useState<DenarUpdateProgress>({ stage: 'idle', active: false })
  useEffect(() => {
    let mounted = true
    const refresh = async () => {
      try {
        const next = await ipcApi.request('app.denar.update_progress')
        if (mounted) setProgress(next)
      } catch {
        // The update request itself reports failures.
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 500)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [])
  const download =
    progress.stage === 'downloading' && progress.totalBytes !== undefined && progress.downloadedBytes !== undefined
  const percent = download ? Math.floor((100 * progress.downloadedBytes!) / progress.totalBytes!) : undefined
  const mb = (n: number) => (n / 1048576).toFixed(1)
  const busy = updating || progress.active
  async function checkUpdate() {
    setUpdating(true)
    setUpdateMessage('')
    try {
      const result = await ipcApi.request('app.denar.update')
      setUpdateMessage(
        t(
          result === 'current'
            ? 'denar.update.current'
            : result === 'restarting'
              ? 'denar.update.restarting'
              : 'denar.update.ready'
        )
      )
    } catch (error) {
      setUpdateMessage(t('denar.update.error') + (error instanceof Error ? ' ' + error.message : ''))
    } finally {
      setUpdating(false)
    }
  }
  const [releaseStorage, setReleaseStorage] = useState<{ count: number; bytes: number }>()
  const [storageBusy, setStorageBusy] = useState(false)
  const [storageError, setStorageError] = useState('')
  const refreshStorage = async (clean: boolean) => {
    setStorageBusy(true)
    setStorageError('')
    try {
      setReleaseStorage(await ipcApi.request('app.denar.storage', clean))
    } catch {
      setStorageError(t('denar.storage.error'))
    } finally {
      setStorageBusy(false)
    }
  }
  const { theme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const search: Partial<Record<typeof DOCTOR_OPEN_QUERY_PARAM, DoctorPanel>> = useSearch({ strict: false })
  const consumedDoctorPanelRef = useRef<DoctorPanel | undefined>(undefined)
  useEffect(() => {
    const initialPanel = search[DOCTOR_OPEN_QUERY_PARAM]
    if (!initialPanel) {
      consumedDoctorPanelRef.current = undefined
      return
    }
    if (consumedDoctorPanelRef.current === initialPanel) return
    consumedDoctorPanelRef.current = initialPanel

    void navigate({
      to: location.pathname,
      search: (previous: Record<string, unknown>) => {
        const remaining = { ...previous }
        delete remaining[DOCTOR_OPEN_QUERY_PARAM]
        return remaining
      },
      replace: true
    })
    void DoctorPopup.show({ initialPanel, settingsLayout: true })
  }, [location.pathname, navigate, search])

  return (
    <SettingsContentColumn theme={theme}>
      <SettingsPageHeader title={t('settings.about.label')} className="sr-only" />
      <SettingGroup theme={theme} variant="plain">
        <SettingRow className="gap-3">
          <LogoAvatar logo={AppLogo} size={64} shape="circle" alt="" />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold">Denar AI</span>
              <Badge variant="secondary">v{DENAR_RELEASE}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{t('settings.about.description')}</p>
          </div>
        </SettingRow>
        <SettingRow className="flex-wrap gap-3">
          <Button disabled={busy} onClick={() => void checkUpdate()}>
            <RefreshCw size={16} />
            {t(busy ? 'denar.update.checking' : 'denar.update.check')}
          </Button>
          {busy && (
            <div
              role="status"
              aria-live="polite"
              className="min-w-0 basis-full space-y-1 text-sm text-muted-foreground">
              <div>
                {t('denar.update.stage.' + (progress.active ? progress.stage : 'checking'))}
                {download && ' · ' + t('denar.update.asset.' + progress.asset)}
              </div>
              <progress
                aria-label={t('denar.update.progress')}
                className="h-2 w-full accent-primary"
                max={100}
                value={percent}
              />
              {download && (
                <div>
                  {percent}% · {mb(progress.downloadedBytes!)} / {mb(progress.totalBytes!)} MiB
                  {progress.bytesPerSecond
                    ? ' · ' +
                      mb(progress.bytesPerSecond) +
                      ' MiB/s · ~' +
                      Math.ceil((progress.totalBytes! - progress.downloadedBytes!) / progress.bytesPerSecond) +
                      ' s'
                    : ''}
                </div>
              )}
            </div>
          )}
          {updateMessage && (
            <span role="status" className="text-sm text-muted-foreground">
              {updateMessage}
            </span>
          )}
        </SettingRow>
        <SettingRow className="flex-wrap gap-2">
          <div className="flex-1">
            <div className="font-medium">{t('denar.storage.title')}</div>
            <div className="text-sm text-muted-foreground">
              {releaseStorage
                ? t('denar.storage.amount', {
                    count: releaseStorage.count,
                    size: (releaseStorage.bytes / 1073741824).toFixed(2)
                  })
                : t('denar.storage.note')}
            </div>
          </div>
          <Button variant="outline" disabled={storageBusy} onClick={() => void refreshStorage(false)}>
            {t('denar.storage.measure')}
          </Button>
          <Button variant="outline" disabled={storageBusy} onClick={() => void refreshStorage(true)}>
            {t('denar.storage.clean')}
          </Button>
          {storageError && (
            <p role="alert" className="text-sm text-destructive">
              {storageError}
            </p>
          )}
        </SettingRow>
        <SettingRow>
          <Button
            variant="ghost"
            onClick={() => void openExternalWebsite('https://github.com/alexxx123123/Denar-AI-Desktop/tree/denar-dev')}>
            <Github size={16} />
            {t('settings.about.repository.title')}
          </Button>
        </SettingRow>
        <SettingRow>
          <Button
            variant="ghost"
            onClick={() =>
              void openExternalWebsite('https://github.com/alexxx123123/Denar-AI-Desktop/blob/denar-dev/LICENSE')
            }>
            <Scale size={16} /> AGPL-3.0 · Cherry Studio
          </Button>
        </SettingRow>
        <SettingRow>
          <Button
            variant="ghost"
            onClick={() => void DoctorPopup.show({ initialPanel: 'checks', settingsLayout: true })}>
            <Stethoscope size={16} />
            {t('settings.doctor.entry.title')}
          </Button>
        </SettingRow>
      </SettingGroup>
    </SettingsContentColumn>
  )
}
