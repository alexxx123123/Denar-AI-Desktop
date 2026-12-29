import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { denarStrings } from '@renderer/i18n/denarStrings'

import ProviderBenchmark from '../components/ProviderBenchmark'

const request = vi.hoisted(() => vi.fn())
const provider = vi.hoisted(() => ({ name: 'Modelflare' }))
const model = vi.hoisted(() => ({
  id: 'modelflare::gpt-6.2-sol',
  name: 'GPT-6.2 Sol',
  capabilities: [],
  pricing: { input: { perMillionTokens: 0.06 }, output: { perMillionTokens: 0.3 } }
}))

vi.mock('@renderer/hooks/useProvider', () => ({ useProvider: () => ({ provider }) }))
vi.mock('@renderer/hooks/useModel', () => ({ useModels: () => ({ models: [model] }) }))
vi.mock('@renderer/ipc', () => ({ ipcApi: { request } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: keyof typeof denarStrings) => denarStrings[key] ?? key })
}))

describe('API benchmark settings', () => {
  beforeEach(() => {
    localStorage.clear()
    request.mockReset()
  })
  it('requires explicit paid-run consent, sends a bounded quick run to the selected model, and persists results', async () => {
    request.mockResolvedValue({
      text: 'DENAR_OK',
      toolCalls: [],
      inputTokens: 100,
      outputTokens: 10,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      elapsedMs: 100,
      ttftMs: null,
      finishReason: 'stop'
    })
    render(<ProviderBenchmark providerId="modelflare" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open benchmark' }))
    const run = screen.getByRole('button', { name: 'Run benchmark' })
    expect(run).toBeDisabled()
    expect(request).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Test suite'), { target: { value: 'quick' } })
    fireEvent.click(screen.getByLabelText(/I authorize these paid/))
    expect(run).toBeEnabled()
    fireEvent.click(run)
    await waitFor(() => expect(request).toHaveBeenCalledTimes(5))
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem('denar.api-benchmark.history.v1')!)[0].status).toBe('completed')
    )
    expect(
      request.mock.calls.every(
        ([route, input]) =>
          route === 'ai.provider.benchmark.probe' && input.modelId === model.id && input.effort === 'medium'
      )
    ).toBe(true)
    expect(JSON.parse(localStorage.getItem('denar.api-benchmark.history.v1')!)[0].results).toHaveLength(5)
  })
  it('refuses to start if the entered budget is too small', () => {
    render(<ProviderBenchmark providerId="modelflare" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open benchmark' }))
    fireEvent.change(screen.getByLabelText('Maximum planned spend (USD)'), { target: { value: '0.00001' } })
    expect(screen.getByRole('button', { name: 'Run benchmark' })).toBeDisabled()
    expect(request).not.toHaveBeenCalled()
  })
})
