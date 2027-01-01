import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import type { SidebarShortcutItem } from '@shared/data/preference/preferenceTypes'

import Sidebar from '../Sidebar'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  setTopicDisplayMode: vi.fn(),
  pins: [] as SidebarShortcutItem[],
  activate: vi.fn(),
  remove: vi.fn()
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@data/hooks/usePreference', () => ({ usePreference: () => ['assistant', mocks.setTopicDisplayMode] }))
vi.mock('@data/hooks/useCache', () => ({ usePersistCache: () => [170, vi.fn()] }))
vi.mock('@renderer/services/mainWindowNavigation', () => ({ openRoute: mocks.open }))
vi.mock('@renderer/hooks/useSidebarShortcuts', () => ({
  useSidebarShortcuts: () => ({ shortcuts: mocks.pins, remove: mocks.remove })
}))
vi.mock('../sidebarShortcuts', () => ({
  useSidebarNavigationSnapshot: () => ({ url: '/app/chat' }),
  useSidebarShortcutRegistry: () => ({ get: () => ({ isActive: () => false }) }),
  useSidebarShortcutActivation: () => mocks.activate,
  useResolvedSidebarShortcuts: (pins: typeof mocks.pins) =>
    pins.map((shortcut) => ({
      status: 'resolved',
      shortcut,
      resource: { label: shortcut.target.locator.resourceId, renderIcon: () => null }
    }))
}))
vi.mock('../../layout/ShellTabBarActions', () => ({ AppUpdateButton: () => null }))
vi.mock('../../layout/UserAccountMenu', () => ({
  useAccountTrigger: () => ({ user: {}, renderUserTrigger: () => null }),
  UserAccountMenu: ({ children }: { children: ReactNode }) => children
}))
vi.mock('../../Sidebar', () => ({
  getSidebarDisplayWidthCss: () => '170px',
  getSidebarLayout: () => 'full',
  normalizeSidebarWidth: (width: number) => width,
  Sidebar: ({
    entries,
    fixedEntry
  }: {
    entries: { key: string; label: string; onOpen(): void }[]
    fixedEntry?: unknown
  }) => (
    <nav data-fixed={String(Boolean(fixedEntry))}>
      {entries.map((entry) => (
        <button type="button" key={entry.key} onClick={entry.onOpen}>
          {entry.label}
        </button>
      ))}
    </nav>
  )
}))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.pins = []
  sessionStorage.clear()
})
it('keeps Chats, Projects, Plugins in order with no separate fixed chat entry', async () => {
  render(<Sidebar />)
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
    'denar.chats',
    'denar.project.title',
    'denar.integrations.nav'
  ])
  expect(screen.getByRole('navigation')).toHaveAttribute('data-fixed', 'false')
  await userEvent.click(screen.getByRole('button', { name: 'denar.project.title' }))
  expect(sessionStorage.getItem('denar.projects')).toBe('1')
  await userEvent.click(screen.getByRole('button', { name: 'denar.chats' }))
  expect(sessionStorage.getItem('denar.projects')).toBeNull()
  expect(mocks.setTopicDisplayMode).not.toHaveBeenCalled()
  expect(mocks.open).toHaveBeenLastCalledWith('/app/chat')
  await userEvent.click(screen.getByRole('button', { name: 'denar.integrations.nav' }))
  expect(mocks.open).toHaveBeenLastCalledWith('/app/marketplace', { mcpView: 'curated' })
})

it('shows saved shortcuts after Denar navigation, avoids duplicates and activates through the registry', async () => {
  const pin = (providerId: string, resourceId: string): SidebarShortcutItem => ({
    id: providerId + ':' + resourceId,
    type: 'shortcut',
    target: { kind: 'resource', locator: { providerId, resourceId } }
  })
  mocks.pins = [
    pin('core.app', 'assistants'),
    pin('core.app', 'marketplace'),
    pin('core.app', 'archive'),
    pin('core.mini-app', 'calculator')
  ]
  render(<Sidebar />)
  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
    'denar.chats',
    'denar.project.title',
    'denar.integrations.nav',
    'archive',
    'calculator'
  ])
  mocks.activate.mockResolvedValue(undefined)
  await userEvent.click(screen.getByRole('button', { name: 'archive' }))
  expect(mocks.activate).toHaveBeenCalledWith(
    expect.any(Object),
    mocks.pins[2].target,
    expect.objectContaining({ label: 'archive' }),
    'current'
  )
})
