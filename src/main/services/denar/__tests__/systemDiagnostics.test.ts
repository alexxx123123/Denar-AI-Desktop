import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { diagnosticsReportSchema } from '@shared/ai/denarDiagnostics'
import { DENAR_LOCAL_PROVIDER_ID } from '@shared/ai/denarLocalSetup'
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@shared/data/types/model'

const mocks = vi.hoisted(() => ({
  providers: vi.fn(),
  models: vi.fn(),
  skills: vi.fn(),
  mcp: vi.fn(),
  google: vi.fn(),
  executable: vi.fn(),
  start: vi.fn(),
  validate: vi.fn()
}))
vi.mock('../localGpuPressure', () => ({ windowsGpuBusy: async () => false }))

vi.mock('@main/data/services/ProviderService', () => ({ providerService: { list: mocks.providers } }))
vi.mock('@main/data/services/ModelService', () => ({ modelService: { list: mocks.models } }))
vi.mock('@main/data/services/AgentGlobalSkillService', () => ({ agentGlobalSkillService: { list: mocks.skills } }))
vi.mock('@main/data/services/McpServerService', () => ({ mcpServerService: { list: mocks.mcp } }))
vi.mock('../googleDrive', () => ({ googleStatus: mocks.google }))
vi.mock('../localOllamaRuntime', () => ({
  existingOllamaExecutable: mocks.executable,
  ensureOllamaRunning: mocks.start,
  validateDenarLocalModel: mocks.validate
}))

import { runDenarDiagnostics } from '../systemDiagnostics'

const model = {
  id: 'denar-local-ollama::qwen3.5:9b',
  providerId: DENAR_LOCAL_PROVIDER_ID,
  apiModelId: 'qwen3.5:9b',
  capabilities: [MODEL_CAPABILITY.FUNCTION_CALL]
}

function configure(origin = 'http://127.0.0.1:11435') {
  mocks.providers.mockReturnValue([
    {
      id: DENAR_LOCAL_PROVIDER_ID,
      presetProviderId: 'ollama',
      endpointConfigs: { [ENDPOINT_TYPE.OLLAMA_CHAT]: { baseUrl: origin } }
    }
  ])
  mocks.models.mockReturnValue([model])
}

describe('Denar System Diagnostics', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    configure()
    mocks.skills.mockReturnValue([{ name: 'Private skill name' }])
    mocks.mcp.mockReturnValue({
      items: [{ baseUrl: 'https://api.githubcopilot.com/mcp/x/all', headers: { Authorization: 'secret-fixture' } }]
    })
    mocks.google.mockResolvedValue({ email: 'private@example.com' })
    mocks.executable.mockResolvedValue('C:/Private/Ollama/ollama.exe')
    mocks.start.mockResolvedValue(undefined)
    mocks.validate.mockResolvedValue(undefined)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('runs actual synthetic document, memory, skill routing and encryption checks without any inference or network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const report = diagnosticsReportSchema.parse(await runDenarDiagnostics('offline'))
    expect(report.checks).toHaveLength(18)
    expect(report.checks.filter((item) => item.status === 'fail')).toEqual([])
    expect(report.checks.filter((item) => item.status === 'pass')).toHaveLength(14)
    expect(report.checks.filter((item) => item.status === 'skip').map((item) => item.id)).toEqual([
      'local_text',
      'local_tools',
      'cloud',
      'ci'
    ])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.validate).not.toHaveBeenCalled()
    expect(JSON.stringify(report)).not.toMatch(/private@example|Private skill|secret-fixture|C:\/Private/)
  })

  it('warns about missing configuration without trying to install, authenticate or generate cloud requests', async () => {
    mocks.providers.mockReturnValue([])
    mocks.models.mockReturnValue([])
    mocks.mcp.mockReturnValue({ items: [] })
    mocks.google.mockResolvedValue({ email: null })
    mocks.executable.mockResolvedValue(undefined)
    const report = await runDenarDiagnostics('local')
    expect(report.checks.find((item) => item.id === 'providers')?.detail).toBe('no_models')
    expect(report.checks.find((item) => item.id === 'local_text')?.detail).toBe('no_local_model')
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('runs local text and simulated tool probes only on the approved loopback provider', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: 'DENAR_OK' } })))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: {
              tool_calls: [{ function: { name: 'denar_diagnostic_echo', arguments: { value: 'denar-test' } } }]
            }
          })
        )
      )
    vi.stubGlobal('fetch', fetchMock)
    const report = await runDenarDiagnostics('local')
    expect(report.checks.find((item) => item.id === 'local_text')?.status).toBe('pass')
    expect(report.checks.find((item) => item.id === 'local_tools')?.status).toBe('pass')
    expect(mocks.start).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:11435')
    expect(mocks.validate).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [url, options] of fetchMock.mock.calls) {
      expect(url).toBe('http://127.0.0.1:11435/api/chat')
      expect(options.redirect).toBe('error')
      expect(options.body).not.toContain('private@example.com')
    }
  })

  it('blocks a changed remote endpoint and never falls back to a cloud model', async () => {
    configure('https://example.com')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const report = await runDenarDiagnostics('local')
    expect(report.checks.find((item) => item.id === 'local_text')?.status).toBe('skip')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('stops before inference if model metadata or approval fails', async () => {
    mocks.validate.mockRejectedValue(new Error('sensitive-secret'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const report = await runDenarDiagnostics('local')
    expect(report.checks.find((item) => item.id === 'local_text')?.status).toBe('fail')
    expect(report.checks.find((item) => item.id === 'local_tools')?.status).toBe('skip')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(JSON.stringify(report)).not.toContain('sensitive-secret')
  })

  it('isolates probe failures, preserves the remaining checks, and releases the run lock', async () => {
    mocks.google.mockRejectedValueOnce(new Error('private-token'))
    const report = await runDenarDiagnostics('offline')
    expect(report.checks.find((item) => item.id === 'google')?.status).toBe('fail')
    expect(report.checks.find((item) => item.id === 'xlsx')?.status).toBe('pass')
    expect(JSON.stringify(report)).not.toContain('private-token')
    expect(await runDenarDiagnostics('offline')).toHaveProperty('checks')
  })
})
