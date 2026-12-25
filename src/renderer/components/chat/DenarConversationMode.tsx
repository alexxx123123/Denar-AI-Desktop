import { MessageCircle, WandSparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { usePersistCache } from '@data/hooks/useCache'
import { usePreference } from '@data/hooks/usePreference'
import { getSidebarLayout } from '@renderer/components/Sidebar'
import { openRoute } from '@renderer/services/mainWindowNavigation'

/** Both conversation experiences remain separate and retain their own history and draft. */
export function DenarConversationMode({ mode }: { mode: 'chat' | 'work' }) {
  const { t } = useTranslation()
  return (
    <div
      role="group"
      aria-label={t('denar.mode.label')}
      className="ml-1 flex shrink-0 items-center rounded-md border border-border p-0.5 text-xs">
      <button
        type="button"
        aria-pressed={mode === 'chat'}
        title={t('denar.mode.chat_hint')}
        onClick={() => mode !== 'chat' && openRoute('/app/chat')}
        className={`flex items-center gap-1 rounded px-2 py-1 ${mode === 'chat' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
        <MessageCircle className="size-3.5" /> <span>{t('denar.mode.chat')}</span>
      </button>
      <button
        type="button"
        aria-pressed={mode === 'work'}
        title={t('denar.mode.work_hint')}
        onClick={() => mode !== 'work' && openRoute('/app/agents')}
        className={`flex items-center gap-1 rounded px-2 py-1 ${mode === 'work' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
        <WandSparkles className="size-3.5" /> <span>{t('denar.mode.work')}</span>
      </button>
    </div>
  )
}

/** Keep a fallback switch when the sidebar is hidden or either shortcut is unpinned. */
export function DenarConversationNavigation({ mode }: { mode: 'chat' | 'work' }) {
  const [width] = usePersistCache('ui.sidebar.width')
  const [shortcuts] = usePreference('ui.sidebar_shortcut')
  const pinned = (resourceId: string) =>
    shortcuts?.some(
      ({ target }) => target.locator.providerId === 'core.app' && target.locator.resourceId === resourceId
    )
  if (getSidebarLayout(width) !== 'hidden' && pinned('assistants') && pinned('agents')) return null
  return <DenarConversationMode mode={mode} />
}
