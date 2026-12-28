import { FolderOpen, MessageCircle, Plug } from 'lucide-react'
import type { Ref } from 'react'
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePersistCache } from '@data/hooks/useCache'
import { usePreference } from '@data/hooks/usePreference'
import { openRoute } from '@renderer/services/mainWindowNavigation'

import { AppUpdateButton } from '../layout/ShellTabBarActions'
import { useAccountTrigger, UserAccountMenu } from '../layout/UserAccountMenu'
import {
  getSidebarDisplayWidthCss,
  getSidebarLayout,
  normalizeSidebarWidth,
  type SidebarIconPresentation,
  Sidebar as UISidebar
} from '../Sidebar'
import { useSidebarNavigationSnapshot } from './sidebarShortcuts'

export default function Sidebar({
  ref,
  isFullscreen = false
}: {
  ref?: Ref<HTMLDivElement | null>
  isFullscreen?: boolean
}) {
  const { t } = useTranslation()
  const { user, renderUserTrigger } = useAccountTrigger('sidebar')
  const navigation = useSidebarNavigationSnapshot()
  const [, setTopicDisplayMode] = usePreference('topic.tab.display_mode')
  const [projectsActive, setProjectsActive] = useState(() => sessionStorage.getItem('denar.projects') === '1')
  useEffect(() => {
    const update = () => setProjectsActive(sessionStorage.getItem('denar.projects') === '1')
    window.addEventListener('denar-projects-changed', update)
    return () => window.removeEventListener('denar-projects-changed', update)
  }, [])
  const [sidebarWidth, setSidebarWidth] = usePersistCache('ui.sidebar.width')
  const [, setLastVisibleWidth] = usePersistCache('ui.sidebar.last_visible_width')
  const [previewSidebarWidth, setPreviewSidebarWidth] = useState<number | null>(null)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [hoverVisible, setHoverVisible] = useState(false)
  const normalizedSidebarWidth = normalizeSidebarWidth(sidebarWidth)
  const activeSidebarWidth = previewSidebarWidth ?? normalizedSidebarWidth
  const layout = getSidebarLayout(activeSidebarWidth)

  useLayoutEffect(() => {
    const displayWidth = getSidebarDisplayWidthCss(activeSidebarWidth)
    document.documentElement.style.setProperty('--sidebar-width', displayWidth)
    document.documentElement.style.setProperty('--notification-left', layout === 'hidden' ? '0px' : displayWidth)
  }, [activeSidebarWidth, layout])

  useEffect(() => {
    if (previewSidebarWidth !== null) return
    if (normalizedSidebarWidth !== sidebarWidth) setSidebarWidth(normalizedSidebarWidth)
  }, [normalizedSidebarWidth, previewSidebarWidth, setSidebarWidth, sidebarWidth])

  useEffect(() => {
    if (layout === 'hidden') {
      setUserMenuOpen(false)
      setHoverVisible(false)
    }
  }, [layout])

  const handleUserMenuOpenChange = useCallback(
    (open: boolean) => {
      setUserMenuOpen(open)
      if (!open && layout === 'hidden') setHoverVisible(false)
    },
    [layout]
  )

  const sidebarProps = {
    isFullscreen,
    entries: [
      {
        key: 'denar-chats',
        label: t('denar.chats'),
        renderIcon: ({ glyphSize }: SidebarIconPresentation) => <MessageCircle size={glyphSize} />,
        isActive: navigation.url?.includes('/app/chat') === true && !projectsActive,
        onOpen: () => {
          void setTopicDisplayMode('time')
          sessionStorage.removeItem('denar.projects')
          openRoute('/app/chat')
          window.dispatchEvent(new Event('denar-projects-changed'))
        }
      },
      {
        key: 'denar-projects',
        label: t('denar.project.title'),
        renderIcon: ({ glyphSize }: SidebarIconPresentation) => <FolderOpen size={glyphSize} />,
        isActive: navigation.url?.includes('/app/chat') === true && projectsActive,
        onOpen: () => {
          void setTopicDisplayMode('time')
          sessionStorage.setItem('denar.projects', '1')
          openRoute('/app/chat')
          window.dispatchEvent(new Event('denar-projects-changed'))
        }
      },
      {
        key: 'denar-integrations',
        label: t('denar.integrations.nav'),
        renderIcon: ({ glyphSize }: SidebarIconPresentation) => <Plug size={glyphSize} />,
        isActive: navigation.url?.includes('/app/marketplace') === true,
        onOpen: () => openRoute('/app/marketplace', { mcpView: 'curated' })
      }
    ],
    emptyHint: t('sidebar.empty_hint', { launchpad: t('title.launchpad') }),
    user,
    userAction: layout === 'full' ? <AppUpdateButton placement="top" /> : undefined,
    renderUserTrigger,
    // Saved shortcuts remain available in Launchpad rather than being deleted.
    onEntriesReorder: undefined
  }

  return (
    <div ref={ref} id="app-sidebar" data-ui="app.sidebar" className="relative h-full [-webkit-app-region:no-drag]">
      <UserAccountMenu
        open={userMenuOpen && (layout !== 'hidden' || hoverVisible)}
        onOpenChange={handleUserMenuOpenChange}
        side="top">
        <UISidebar
          width={activeSidebarWidth}
          setWidth={setSidebarWidth}
          onHoverChange={setHoverVisible}
          onResizePreview={setPreviewSidebarWidth}
          onResizeCollapse={setLastVisibleWidth}
          {...sidebarProps}
        />
        {layout === 'hidden' && (
          <UISidebar
            width={activeSidebarWidth}
            setWidth={setSidebarWidth}
            isFloating
            floatingOpen={hoverVisible}
            onDismiss={() => {
              if (!userMenuOpen) setHoverVisible(false)
            }}
            {...sidebarProps}
          />
        )}
      </UserAccountMenu>
    </div>
  )
}
