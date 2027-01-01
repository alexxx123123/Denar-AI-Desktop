import { FolderOpen, MessageCircle, Plug } from 'lucide-react'
import type { Ref } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePersistCache } from '@data/hooks/useCache'
import { useSidebarShortcuts } from '@renderer/hooks/useSidebarShortcuts'
import { openRoute } from '@renderer/services/mainWindowNavigation'
import { toast } from '@renderer/services/toast'

import { AppUpdateButton } from '../layout/ShellTabBarActions'
import { useAccountTrigger, UserAccountMenu } from '../layout/UserAccountMenu'
import {
  getSidebarDisplayWidthCss,
  getSidebarLayout,
  normalizeSidebarWidth,
  type SidebarIconPresentation,
  Sidebar as UISidebar
} from '../Sidebar'
import {
  useResolvedSidebarShortcuts,
  useSidebarNavigationSnapshot,
  useSidebarShortcutActivation,
  useSidebarShortcutRegistry
} from './sidebarShortcuts'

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
  const registry = useSidebarShortcutRegistry()
  const activate = useSidebarShortcutActivation()
  const { shortcuts, remove } = useSidebarShortcuts()
  // Chats and Integrations are Denar's fixed equivalents of these app shortcuts.
  // Preserve all other saved pins, including mini-apps, agents and user resources.
  const extraShortcuts = useMemo(
    () =>
      shortcuts.filter(
        ({ target }) =>
          target.locator.providerId !== 'core.app' || !['assistants', 'marketplace'].includes(target.locator.resourceId)
      ),
    [shortcuts]
  )
  const resolvedShortcuts = useResolvedSidebarShortcuts(extraShortcuts, registry)
  const pinnedEntries = resolvedShortcuts.flatMap((resolution) => {
    if (resolution.status !== 'resolved') return []
    const { shortcut, resource } = resolution
    const provider = registry.get(shortcut.target.locator.providerId)
    if (!provider) return []
    const open = (mode: 'current' | 'new-tab' | 'new-window') => {
      void activate(provider, shortcut.target, resource, mode).catch(() => toast.error(t('common.error')))
    }
    return [
      {
        key: shortcut.id,
        label: resource.label,
        renderIcon: resource.renderIcon,
        isActive: provider.isActive?.(shortcut.target, navigation) ?? false,
        onOpen: () => open('current'),
        onOpenNewTab: () => open('new-tab'),
        contextMenuItems: [
          {
            type: 'command' as const,
            id: 'sidebar.open-new-tab',
            label: t('common.open_in_new_tab'),
            run: () => open('new-tab')
          },
          {
            type: 'command' as const,
            id: 'sidebar.open-new-window',
            label: t('tab.open_in_new_window'),
            run: () => open('new-window')
          },
          {
            type: 'command' as const,
            id: 'sidebar.unpin',
            label: t('launchpad.unpin_from_sidebar'),
            run: () => remove(shortcut.target)
          }
        ]
      }
    ]
  })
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
      },
      ...pinnedEntries
    ],
    emptyHint: t('sidebar.empty_hint', { launchpad: t('title.launchpad') }),
    user,
    userAction: layout === 'full' ? <AppUpdateButton placement="top" /> : undefined,
    renderUserTrigger,
    // Fixed Denar navigation stays first; saved pin order is retained.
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
