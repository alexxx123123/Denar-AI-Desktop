import { CircleQuestionMark, FileArchive, Stethoscope } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@cherrystudio/ui'
import { DoctorPopup } from '@renderer/components/doctor'

export function HelpMenu({
  runAfterClose
}: {
  onFeedbackClick: () => void
  /** Runs the action once the whole account menu has closed and focus has settled. */
  runAfterClose: (action: () => void | Promise<void>, options?: { restoreFocus?: boolean }) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLDivElement>(null)
  return (
    <DropdownMenuSub open={open} onOpenChange={setOpen}>
      <DropdownMenuSubTrigger ref={triggerRef} aria-label={t('help.title')} className="h-8 min-h-8 gap-2 py-0">
        <CircleQuestionMark className="size-4 !text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">{t('help.title')}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        sideOffset={8}
        className="w-52"
        onEscapeKeyDown={(event) => {
          if (!open) return
          event.preventDefault()
          setOpen(false)
          triggerRef.current?.focus()
        }}>
        <DropdownMenuItem
          onSelect={() =>
            runAfterClose(async () => {
              await DoctorPopup.show({ initialPanel: 'report' })
            })
          }>
          <FileArchive aria-hidden />
          {t('settings.about.feedback.diagnostics.title')}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            runAfterClose(async () => {
              await DoctorPopup.show({ initialPanel: 'checks' })
            })
          }>
          <Stethoscope aria-hidden />
          {t('settings.doctor.entry.title')}
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
