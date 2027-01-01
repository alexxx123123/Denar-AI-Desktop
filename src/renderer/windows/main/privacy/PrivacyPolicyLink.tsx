import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'
import { toast } from '@renderer/services/toast'
import { openExternalWebsite } from '@renderer/services/website'
import { DENAR_PRIVACY_URL } from '@shared/utils/constants'

export function PrivacyPolicyLink({ children, className }: { children: string; className: string }) {
  const { t } = useTranslation()

  const openPolicy = async () => {
    try {
      await openExternalWebsite(DENAR_PRIVACY_URL)
    } catch {
      toast.error(t('privacy_policy.load_failed'))
    }
  }

  return (
    <Button type="button" variant="link" className={className} onClick={openPolicy}>
      {children}
    </Button>
  )
}
