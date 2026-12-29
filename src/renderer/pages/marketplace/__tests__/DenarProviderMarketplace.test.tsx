import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { denarStrings } from '@renderer/i18n/denarStrings'
import { emptyMarketSnapshot } from '@shared/ai/denarProviderMarketplace'

import DenarProviderMarketplace from '../DenarProviderMarketplace'

const mock = vi.hoisted(() => ({ request: vi.fn(), navigate: vi.fn(), create: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mock.navigate }))
vi.mock('@renderer/hooks/useProvider', () => ({
  useProviders: () => ({ providers: [], hasLoaded: true, createProvider: mock.create })
}))
vi.mock('@renderer/ipc', () => ({ ipcApi: { request: mock.request } }))
vi.mock('@renderer/services/website', () => ({ openExternalWebsite: vi.fn() }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: keyof typeof denarStrings) => denarStrings[key] ?? key })
}))

describe('API marketplace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mock.request.mockResolvedValue({ ...emptyMarketSnapshot(), auto: false })
  })
  it('honors the auto refresh preference and requires confirmation to create a keyless draft', async () => {
    render(<DenarProviderMarketplace query="Modelflare" />)
    await waitFor(() => expect(screen.getByLabelText('Refresh automatically every day')).not.toBeChecked())
    expect(mock.request).toHaveBeenCalledTimes(1)
    expect(mock.request).toHaveBeenCalledWith('ai.provider.marketplace.get')
    fireEvent.click(screen.getByRole('button', { name: 'Configure' }))
    expect(screen.getByText('https://modelflare.dev/v1')).toBeInTheDocument()
    expect(mock.create).not.toHaveBeenCalled()
    mock.create.mockResolvedValue({ id: 'draft' })
    fireEvent.click(screen.getByRole('button', { name: 'Create disabled provider' }))
    await waitFor(() =>
      expect(mock.navigate).toHaveBeenCalledWith({ to: '/settings/provider', search: { id: 'draft' } })
    )
    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Modelflare',
        endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://modelflare.dev/v1' } }
      })
    )
    expect(mock.create.mock.calls[0][0]).not.toHaveProperty('apiKeys')
    expect(mock.request.mock.calls.every(([route]) => route === 'ai.provider.marketplace.get')).toBe(true)
  })
  it('allows an explicit free refresh', async () => {
    render(<DenarProviderMarketplace query="" />)
    await waitFor(() => expect(screen.getByLabelText('Refresh automatically every day')).not.toBeChecked())
    fireEvent.click(screen.getByRole('button', { name: 'Refresh public sources' }))
    await waitFor(() => expect(mock.request).toHaveBeenCalledWith('ai.provider.marketplace.refresh', { force: true }))
  })
})
