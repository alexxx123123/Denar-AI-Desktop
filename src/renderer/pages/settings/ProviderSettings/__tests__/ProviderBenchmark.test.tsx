import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { denarStrings } from '@renderer/i18n/denarStrings'

import ProviderBenchmark from '../components/ProviderBenchmark'

const request = vi.hoisted(() => vi.fn())
const provider = vi.hoisted(() => ({ name: 'Modelflare' }))
const model = vi.hoisted(() => ({
  id: 'modelflare::gpt-6.2-sol',
  providerId: 'modelflare',
  name: 'GPT-6.2 Sol',
  capabilities: [],
  pricing: { input: { perMillionTokens: 0.06 }, output: { perMillionTokens: 0.3 } }
}))

const second = { ...model, id: 'xcli::gpt-6.2-sol', providerId: 'xcli' }
vi.mock('@renderer/hooks/useProvider', () => ({
  useProvider: () => ({ provider }),
  useProviders: () => ({
    providers: [{ id: 'xcli', name: 'Xcli STABLE', isEnabled: true, apiKeys: [{ isEnabled: true }] }]
  })
}))
vi.mock('@renderer/hooks/useModel', () => ({
  useModels: (query?: { providerId: string }) => ({ models: query ? [model] : [model, second] })
}))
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
  it('requires renewed consent after selecting another provider and runs the explicit batch only', async () => {
    const observation = {
      text: 'DENAR_OK',
      toolCalls: [],
      inputTokens: 100,
      outputTokens: 10,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      elapsedMs: 10,
      ttftMs: null,
      finishReason: 'stop'
    }
    request.mockResolvedValue(observation)
    render(<ProviderBenchmark providerId="modelflare" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open benchmark' }))
    fireEvent.change(screen.getByLabelText('Test suite'), { target: { value: 'quick' } })
    const run = screen.getByRole('button', { name: 'Run benchmark' })
    fireEvent.click(screen.getByLabelText(/I authorize these paid/))
    expect(run).toBeEnabled()
    fireEvent.click(screen.getByText('Compare configured providers'))
    fireEvent.click(screen.getByLabelText(/Xcli STABLE/))
    expect(run).toBeDisabled()
    fireEvent.click(screen.getByLabelText(/I authorize these paid/))
    fireEvent.click(run)
    await waitFor(() => expect(request).toHaveBeenCalledTimes(10))
    expect(request.mock.calls.slice(0, 5).every(([, input]) => input.modelId === model.id)).toBe(true)
    expect(request.mock.calls.slice(5).every(([, input]) => input.modelId === second.id)).toBe(true)
  })
  it('stops all remaining paid probes when usage is unknown', async () => {
    request.mockResolvedValue({
      text: 'DENAR_OK',
      toolCalls: [],
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      elapsedMs: 10,
      ttftMs: null,
      finishReason: 'stop'
    })
    render(<ProviderBenchmark providerId="modelflare" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open benchmark' }))
    fireEvent.change(screen.getByLabelText('Test suite'), { target: { value: 'quick' } })
    fireEvent.click(screen.getByLabelText(/I authorize these paid/))
    fireEvent.click(screen.getByRole('button', { name: 'Run benchmark' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Stopped the remaining paid tests'))
    expect(request).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem('denar.api-benchmark.history.v1')!)[0].status).toBe('usage_unknown')
  })
  it('refuses to start if the entered budget is too small', () => {
    render(<ProviderBenchmark providerId="modelflare" />)
    fireEvent.click(screen.getByRole('button', { name: 'Open benchmark' }))
    fireEvent.change(screen.getByLabelText('Maximum planned spend (USD)'), { target: { value: '0.00001' } })
    expect(screen.getByRole('button', { name: 'Run benchmark' })).toBeDisabled()
    expect(request).not.toHaveBeenCalled()
  })
})
