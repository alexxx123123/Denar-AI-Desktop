import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import Sidebar from '../Sidebar'

const mocks = vi.hoisted(() => ({ open: vi.fn(), setTopicDisplayMode: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@data/hooks/usePreference', () => ({ usePreference: () => ['assistant', mocks.setTopicDisplayMode] }))
vi.mock('@data/hooks/useCache', () => ({ usePersistCache: () => [170, vi.fn()] }))
vi.mock('@renderer/services/mainWindowNavigation', () => ({ openRoute: mocks.open }))
vi.mock('../sidebarShortcuts', () => ({ useSidebarNavigationSnapshot: () => ({ url: '/app/chat' }) }))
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
