import { Cloud, Grid2X2, RefreshCw, Settings } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Avatar, AvatarImage, ColFlex, DropdownMenuItem, DropdownMenuSeparator, EmojiAvatar } from '@cherrystudio/ui'
import { usePreference } from '@data/hooks/usePreference'
import { CommandShortcut } from '@renderer/components/command'
import useAvatar from '@renderer/hooks/useAvatar'
import { useDenarGoogleAccount } from '@renderer/hooks/useDenarGoogleAccount'
import { ipcApi } from '@renderer/ipc'
import { openRoute, openSettingsTab } from '@renderer/services/mainWindowNavigation'
import { toast } from '@renderer/services/toast'
import { isEmoji } from '@renderer/utils/naming'

import { AppearanceMenu } from './layout/AppearanceMenu'
import { NotificationCenterButton } from './NotificationCenter'

let checkingUpdate = false
async function checkUpdateFromMenu(t: (key: string) => string) {
  if (checkingUpdate) return
  checkingUpdate = true
  openSettingsTab('/settings/about')
  toast.info(t('denar.update.checking'))
  try {
    const result = await ipcApi.request('app.denar.update')
    toast.success(
      t(
        result === 'current'
          ? 'denar.update.current'
          : result === 'restarting'
            ? 'denar.update.restarting'
            : 'denar.update.ready'
      )
    )
  } catch (error) {
    toast.error(t('denar.update.error') + ' ' + (error instanceof Error ? error.message : ''))
  } finally {
    checkingUpdate = false
  }
}

export function UserAccountPanel({
  onRequestClose,
  onNotificationsOpen,
  children
}: {
  onRequestClose?: () => void
  onNotificationsOpen?: () => void
  children?: ReactNode
}) {
  const [userName] = usePreference('app.user.name')
  const { t } = useTranslation()
  const localAvatar = useAvatar()
  const google = useDenarGoogleAccount()
  const avatar = google?.avatar || localAvatar
  const handleOpenAccountDetails = () => {
    onRequestClose?.()
    openSettingsTab('/settings/profile')
  }

  const handleOpenSettings = () => {
    onRequestClose?.()
    openSettingsTab()
  }

  const accountDisplayName = google?.name || userName || google?.email || t('settings.profile.title')

  return (
    <>
      <DropdownMenuItem
        aria-label={t('settings.general.user_name.label')}
        className="h-auto min-h-9 items-center gap-2 px-2 py-1"
        onSelect={handleOpenAccountDetails}>
        <span className="flex w-4 shrink-0 items-center justify-center">
          {isEmoji(avatar) ? (
            <EmojiAvatar size={20} fontSize={12} className="shrink-0">
              {avatar}
            </EmojiAvatar>
          ) : (
            <Avatar className="size-5 shrink-0 rounded-full">
              <AvatarImage src={avatar} className="object-cover" />
            </Avatar>
          )}
        </span>
        <ColFlex className="min-w-0 flex-1 gap-0">
          <span className="truncate font-medium text-[13px] text-foreground leading-[18px]">{accountDisplayName}</span>
          {google?.email && <span className="truncate text-[11px] text-muted-foreground">{google.email}</span>}
        </ColFlex>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem className="h-8 gap-2" onSelect={handleOpenAccountDetails}>
        <Cloud className="size-4 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{t('denar.google.menu')}</span>
        <span
          className="text-xs text-muted-foreground"
          title={google?.lastChatSync ? new Date(google.lastChatSync).toLocaleString() : undefined}>
          {t(
            !google?.email
              ? 'denar.google.disconnected_short'
              : google.lastAutoFailure
                ? 'denar.google.attention_short'
                : google.lastChatSync
                  ? 'denar.google.synced_short'
                  : 'denar.google.connected_short'
          )}
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        className="h-8 gap-2"
        onSelect={() => {
          onRequestClose?.()
          void checkUpdateFromMenu(t)
        }}>
        <RefreshCw className="size-4 text-muted-foreground" />
        {t('denar.update.check')}
      </DropdownMenuItem>
      <DropdownMenuItem
        className="h-8 gap-2"
        onSelect={() => {
          onRequestClose?.()
          openRoute('/app/launchpad')
        }}>
        <Grid2X2 className="size-4 text-muted-foreground" />
        {t('denar.tools.all')}
      </DropdownMenuItem>
      <NotificationCenterButton
        onRequestClose={() => {
          onNotificationsOpen?.()
          onRequestClose?.()
        }}
      />
      <AppearanceMenu onRequestClose={onRequestClose} />
      {children}
      <DropdownMenuSeparator />
      <DropdownMenuItem className="h-8 min-h-8 gap-2 py-0" onSelect={handleOpenSettings}>
        <Settings className="!text-muted-foreground size-4" aria-hidden />
        <span className="min-w-0 flex-1 text-left">{t('common.settings')}</span>
        <CommandShortcut
          command="app.settings.open"
          className="ml-auto h-auto min-w-0 rounded-none bg-transparent p-0 text-[13px] shadow-none"
        />
      </DropdownMenuItem>
    </>
  )
}
