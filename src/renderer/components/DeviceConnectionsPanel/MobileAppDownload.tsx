import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'
import { ipcApi } from '@renderer/ipc'
import { DENAR_ANDROID_BUILDS_URL } from '@shared/utils/constants'

export function MobileAppDownload() {
  const { t } = useTranslation()
  return (
    <div className="flex w-full flex-col items-center gap-4">
      <div className="aspect-square w-[min(202px,calc(100dvh-2.5rem))] max-w-full rounded-xl border border-border bg-white p-[clamp(6px,5dvh,12px)]">
        <QRCodeSVG
          value={DENAR_ANDROID_BUILDS_URL}
          size={176}
          className="size-full min-h-0 min-w-0"
          title={t('deviceConnections.download.android')}
        />
      </div>
      <Button
        variant="outline"
        className="h-auto max-w-full whitespace-normal"
        onClick={() => void ipcApi.request('system.shell.open_external_website', DENAR_ANDROID_BUILDS_URL)}>
        {t('deviceConnections.download.android')} (GitHub)
      </Button>
    </div>
  )
}
