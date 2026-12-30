import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { denarStrings } from '@renderer/i18n/denarStrings'
import type { DiagnosticsReport } from '@shared/ai/denarDiagnostics'

import { DenarDiagnostics } from '../DenarDiagnostics'

const mocks = vi.hoisted(() => ({ request: vi.fn(), navigate: vi.fn() }))
vi.mock('@renderer/ipc', () => ({ ipcApi: { request: mocks.request } }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: keyof typeof denarStrings) => denarStrings[key] ?? key })
}))
const report: DiagnosticsReport = {
  version: '0.3.30',
  startedAt: '2026-12-30T00:00:00Z',
  mode: 'offline',
  elapsedMs: 20,
  checks: [
    { id: 'xlsx', status: 'pass', detail: 'verified', elapsedMs: 20 },
    { id: 'cloud', status: 'skip', detail: 'paid_benchmark', elapsedMs: 0 }
  ]
}

describe('Denar System Diagnostics settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.request.mockResolvedValue(report)
  })
  it('makes no request on mount and runs offline only after clicking', async () => {
    render(<DenarDiagnostics />)
    expect(mocks.request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Run free offline checks' }))
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith('app.denar.diagnostics.run', 'offline')
    await screen.findByText('Excel generation')
    expect(screen.getByText('Not tested')).toBeInTheDocument()
  })
  it('requires the explicit local button and keeps cloud benchmarks separate', async () => {
    render(<DenarDiagnostics />)
    fireEvent.click(screen.getByRole('button', { name: 'Open API provider benchmarks' }))
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/settings/provider' })
    expect(mocks.request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Run with local AI' }))
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith('app.denar.diagnostics.run', 'local')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run with local AI' })).toBeEnabled())
  })
})
