import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDenarIntegrationDraft } from '@shared/ai/denarIntegrationCatalog'
import type { McpServer } from '@shared/data/types/mcpServer'

import { DenarIntegrationDirectory } from '../DenarIntegrationDirectory'

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  open: vi.fn(),
  doc: vi.fn(),
  error: vi.fn(),
  statuses: {} as Record<string, { state: string; lastCheckedAt: number; authRequired?: boolean }>
}))

vi.mock('@renderer/hooks/useMcpRuntimeStatus', () => ({ useMcpRuntimeStatusMap: () => mocks.statuses }))
vi.mock('@renderer/hooks/useMcpServer', () => ({ useMcpServers: () => ({ addMcpServer: mocks.add }) }))
vi.mock('@renderer/services/mainWindowNavigation', () => ({ openRoute: mocks.open }))
vi.mock('@renderer/services/website', () => ({ openExternalWebsite: mocks.doc }))
vi.mock('@renderer/services/toast', () => ({ toast: { error: mocks.error } }))
vi.mock('@cherrystudio/ui', async (importOriginal) => importOriginal())
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.statuses = {}
})
afterEach(cleanup)

describe('App setup directory', () => {
  it('creates only the inactive connection, opens settings, and does not connect unsupported services', async () => {
    const user = userEvent.setup()
    mocks.add.mockResolvedValueOnce({ id: 'new' })
    render(<DenarIntegrationDirectory query="" servers={[]} />)
    const github = screen.getByRole('heading', { name: 'GitHub' }).closest('article')!
    await user.click(within(github).getByRole('button', { name: 'denar.integrations.setup' }))
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith('/app/marketplace/mcp/new'))
    expect(mocks.add).toHaveBeenCalledWith(createDenarIntegrationDraft('github'))
    const gmail = screen.getByRole('heading', { name: 'Gmail' }).closest('article')!
    expect(within(gmail).queryByRole('button', { name: 'denar.integrations.setup' })).toBeNull()
    await user.click(within(gmail).getByRole('button', { name: 'Gmail: denar.integrations.documentation' }))
    expect(mocks.doc).toHaveBeenCalledWith('https://developers.google.com/workspace/guides/configure-mcp-servers')
    expect(mocks.add).toHaveBeenCalledTimes(1)
  })

  it('opens an existing configuration rather than overwriting it', async () => {
    const existing = { ...createDenarIntegrationDraft('github'), id: 'existing', isActive: true } as McpServer
    render(<DenarIntegrationDirectory query="github" servers={[existing]} />)
    await userEvent.click(screen.getByRole('button', { name: 'denar.integrations.manage' }))
    expect(mocks.open).toHaveBeenCalledWith('/app/marketplace/mcp/existing')
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('distinguishes verified connection, authorization failure and disabled state', () => {
    const github = { ...createDenarIntegrationDraft('github'), id: 'gh', isActive: true } as McpServer
    const notion = { ...createDenarIntegrationDraft('notion'), id: 'no', isActive: true } as McpServer
    mocks.statuses = {
      gh: { state: 'connected', lastCheckedAt: 1 },
      no: { state: 'error', lastCheckedAt: 1, authRequired: true }
    }
    const { rerender } = render(<DenarIntegrationDirectory query="" servers={[github, notion]} />)
    expect(screen.getByText('denar.integrations.connected')).toBeVisible()
    expect(screen.getByText('denar.integrations.auth_required')).toBeVisible()
    rerender(<DenarIntegrationDirectory query="" servers={[{ ...github, isActive: false }, notion]} />)
    expect(screen.getByText('denar.integrations.disabled')).toBeVisible()
    expect(screen.queryByText('denar.integrations.connected')).toBeNull()
  })

  it('reports setup errors without claiming it connected', async () => {
    mocks.add.mockRejectedValueOnce(new Error('offline'))
    render(<DenarIntegrationDirectory query="notion" servers={[]} />)
    await userEvent.click(screen.getByRole('button', { name: 'denar.integrations.setup' }))
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('denar.integrations.add_error'))
    expect(mocks.open).not.toHaveBeenCalled()
  })
})
