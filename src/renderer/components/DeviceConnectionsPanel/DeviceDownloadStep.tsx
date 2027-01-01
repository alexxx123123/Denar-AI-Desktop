import { ArrowRight, Check, Copy } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'
import { ipcApi } from '@renderer/ipc'
import { toast } from '@renderer/services/toast'
import { cn } from '@renderer/utils/style'
import { DENAR_ANDROID_BUILDS_URL } from '@shared/utils/constants'

interface DeviceDownloadStepProps {
  onContinue: () => void
}

export function DeviceDownloadStep({ onContinue }: DeviceDownloadStepProps) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    },
    []
  )

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(DENAR_ANDROID_BUILDS_URL)
      setCopied(true)
      toast.success(t('deviceConnections.download.linkCopied'))
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(t('common.copy_failed'))
    }
  }

  return (
    <div className="min-w-0 px-4">
      <div className="flex flex-col gap-6 @md:flex-row @md:items-start @md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <h2 className="m-0 max-w-full wrap-break-word text-[28px] leading-[1.25] font-bold tracking-tight text-foreground">
            {t('deviceConnections.download.heading')}
          </h2>
          <p className="mt-3 w-full max-w-[304px] wrap-break-word text-[13.5px] leading-[1.65] text-muted-foreground">
            {t('deviceConnections.download.onboardingDescription')}
          </p>
          <div className="mt-5 flex max-w-full flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-auto max-w-full shrink py-1.5 text-center whitespace-normal"
              onClick={() => void ipcApi.request('system.shell.open_external_website', DENAR_ANDROID_BUILDS_URL)}>
              {t('deviceConnections.download.android')} (GitHub)
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="lg"
              onClick={() => void handleCopyLink()}
              className={cn(
                'h-auto max-w-full shrink py-1.5 text-start whitespace-normal gap-1.5 px-2 font-normal text-muted-foreground hover:bg-transparent hover:text-foreground',
                copied && 'text-foreground'
              )}>
              {copied ? (
                <Check className="size-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="size-4" />
              )}
              <span className="min-w-0 wrap-break-word">{t('deviceConnections.download.copyLink')}</span>
            </Button>
          </div>
        </div>
        <div className="flex max-w-full shrink-0 justify-center bg-[#efefef] dark:bg-muted aspect-square w-[min(200px,calc(100cqh-8px))] rounded-[clamp(10px,10cqh,20px)] p-[clamp(6px,7cqh,14px)]">
          <div className="flex flex-col items-center justify-center bg-white text-center size-full rounded-[clamp(7px,6.5cqh,13px)] p-[clamp(5px,5cqh,10px)]">
            <QRCodeSVG
              value={DENAR_ANDROID_BUILDS_URL}
              size={152}
              className="size-full min-h-0 min-w-0"
              title={t('deviceConnections.download.android')}
            />
          </div>
        </div>
      </div>
      <div className="mt-9 flex min-w-0 justify-end-safe">
        <Button
          type="button"
          size="lg"
          className="h-auto max-w-full shrink py-1.5 text-center whitespace-normal"
          onClick={onContinue}>
          <span className="min-w-0 wrap-break-word">{t('deviceConnections.guide.continue')}</span>
          <ArrowRight className="size-4 shrink-0 rtl:rotate-180" />
        </Button>
      </div>
    </div>
  )
}
