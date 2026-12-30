import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { denarStrings } from '@renderer/i18n/denarStrings'

import { DenarLocalSetup } from '../DenarLocalSetup'

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  get: vi.fn(async () => []),
  createProvider: vi.fn(async () => undefined),
  updateProvider: vi.fn(async () => undefined),
  createModel: vi.fn(async () => undefined),
  updateModel: vi.fn(async () => undefined),
  setPreference: vi.fn<(key: string, value: unknown) => Promise<void>>().mockResolvedValue(undefined)
}))
vi.mock('@renderer/ipc', () => ({ ipcApi: { request: mocks.request } }))
vi.mock('@data/DataApiService', () => ({ dataApiService: { get: mocks.get } }))
vi.mock('@renderer/hooks/useProvider', () => ({
  useProviders: () => ({ createProvider: mocks.createProvider }),
  useProviderActions: () => ({ updateProviderById: mocks.updateProvider })
}))
vi.mock('@renderer/hooks/useModel', () => ({
  useModelMutations: () => ({ createModel: mocks.createModel, updateModel: mocks.updateModel })
}))
vi.mock('@data/hooks/usePreference', () => ({
  usePreference: (key: string) => [undefined, (value: unknown) => mocks.setPreference(key, value)]
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: keyof typeof denarStrings) => denarStrings[key] ?? key })
}))

describe('On-demand Local AI settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.request.mockImplementation(async (route: string) => {
      if (route === 'app.denar.local.inspect')
        return {
          supported: true,
          gpu: 'AMD Radeon RX 9070 XT',
          amd: true,
          ramGb: 16,
          freeGb: 100,
          availableRuntime: 'download',
          recommended: 'qwen3.5:9b'
        }
      if (route === 'app.denar.local.setup')
        return {
          origin: 'http://127.0.0.1:11435',
          model: 'qwen3.5:9b',
          context: 16384,
          capabilities: [],
          smokeTest: true
        }
      return { active: true, stage: 'checking' }
    })
  })

  it('does not inspect, download or run anything simply by opening settings', () => {
    render(<DenarLocalSetup />)
    expect(mocks.request).not.toHaveBeenCalled()
    expect(screen.queryByText('Approve and set up')).not.toBeInTheDocument()
  })

  it('requires approval after hardware inspection before registering a free model', async () => {
    render(<DenarLocalSetup />)
    fireEvent.click(screen.getByRole('button', { name: 'Check this PC' }))
    const approved = await screen.findByRole('button', { name: 'Approve and set up' })
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith('app.denar.local.inspect')
    expect(mocks.createProvider).not.toHaveBeenCalled()
    fireEvent.click(approved)
    await waitFor(() => expect(mocks.createModel).toHaveBeenCalledOnce())
    expect(mocks.request).toHaveBeenCalledWith('app.denar.local.setup', 'qwen3.5:9b')
    expect(mocks.createProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'denar-local-ollama',
        presetProviderId: 'ollama'
      })
    )
    expect(mocks.createModel).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: 'qwen3.5:9b',
        contextWindow: 16384,
        pricing: expect.objectContaining({ input: { perMillionTokens: 0 }, output: { perMillionTokens: 0 } })
      })
    )
    await waitFor(() => expect(mocks.setPreference).toHaveBeenCalledWith('chat.local_only.enabled', true))
    expect(mocks.setPreference).toHaveBeenCalledWith('chat.default_model_id', 'denar-local-ollama::qwen3.5:9b')
  })
})
