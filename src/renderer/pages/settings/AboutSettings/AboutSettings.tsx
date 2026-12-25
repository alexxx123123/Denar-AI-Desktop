import { useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import { Github, Scale, Stethoscope } from 'lucide-react'
import { useEffect, useRef } from 'react'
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
import { openExternalWebsite } from '@renderer/services/website'
import { DENAR_RELEASE } from '@shared/utils/constants'
import { DOCTOR_OPEN_QUERY_PARAM, type DoctorPanel } from '@shared/utils/doctor'

export default function AboutSettings() {
  const { t } = useTranslation()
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
