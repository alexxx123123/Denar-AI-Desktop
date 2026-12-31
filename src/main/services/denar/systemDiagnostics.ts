import { randomBytes } from 'node:crypto'

import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'

import { application } from '@application'
import { isLoopbackModelUrl } from '@main/ai/provider/denarLocalPolicy'
import { generateNativeArtifact } from '@main/ai/tools/artifacts/nativeArtifact'
import { localAiShutdownSignal } from '@main/core/application/ownedLocalAiShutdown'
import { agentGlobalSkillService } from '@main/data/services/AgentGlobalSkillService'
import { mcpServerService } from '@main/data/services/McpServerService'
import { modelService } from '@main/data/services/ModelService'
import { providerService } from '@main/data/services/ProviderService'
import type { DiagnosticsCheck, DiagnosticsMode, DiagnosticsReport } from '@shared/ai/denarDiagnostics'
import { isDenarGitHubEndpoint } from '@shared/ai/denarIntegrationCatalog'
import {
  DENAR_LOCAL_PROVIDER_ID,
  DENAR_LOCAL_EXTERNAL_ORIGIN,
  DENAR_LOCAL_MANAGED_ORIGIN,
  localModelChoiceSchema
} from '@shared/ai/denarLocalSetup'
import { exactMemoryRecall, readDenarMemory, updateAutomaticDenarMemory } from '@shared/ai/denarMemory'
import {
  classifySmartTask,
  isStandaloneArithmetic,
  isStandaloneRepositoryListing,
  shouldOmitInlineUi
} from '@shared/ai/denarSmartPolicy'
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@shared/data/types/model'
import { DENAR_RELEASE } from '@shared/utils/constants'
import { selectReviewedSkill } from '@shared/utils/denarReviewedSkills'
import { getRawModelId } from '@shared/utils/model'

import { openChat, sealChat } from './chatSync'
import { acquireLocalEngine, acquireManagedLocalEngine } from './localEngineActivity'
import { ensureOllamaRunning, existingOllamaExecutable, validateDenarLocalModel } from './localOllamaRuntime'

type Outcome = Omit<DiagnosticsCheck, 'id' | 'elapsedMs'>
const passed = (): Outcome => ({ status: 'pass', detail: 'verified' })
const skipped = (detail: Outcome['detail']): Outcome => ({ status: 'skip', detail })
const check = (condition: unknown): Outcome => (condition ? passed() : { status: 'fail', detail: 'failed' })
const text = (value: string) => [{ type: 'text', text: value }]
const elapsed = (start: number) => Math.max(0, Math.round(performance.now() - start))
let active = false

/** Select only the dedicated, approved on-demand provider, never a cloud fallback. */
function localTarget() {
  const provider = providerService.list({ enabled: true }).find((entry) => entry.id === DENAR_LOCAL_PROVIDER_ID)
  if (!provider || provider.presetProviderId !== 'ollama') return undefined
  const origin = provider.endpointConfigs?.[ENDPOINT_TYPE.OLLAMA_CHAT]?.baseUrl
  if (origin !== DENAR_LOCAL_EXTERNAL_ORIGIN && origin !== DENAR_LOCAL_MANAGED_ORIGIN) return undefined
  const models = modelService
    .list({ providerId: provider.id, enabled: true })
    .filter((entry) => localModelChoiceSchema.safeParse(getRawModelId(entry)).success)
  const defaultId = application.get('PreferenceService').get('chat.default_model_id')
  const model = models.find((entry) => entry.id === defaultId) ?? models[0]
  if (!model) return undefined
  return {
    origin,
    model: localModelChoiceSchema.parse(getRawModelId(model)),
    tools: model.capabilities?.includes(MODEL_CAPABILITY.FUNCTION_CALL)
  }
}

async function localChat(target: NonNullable<ReturnType<typeof localTarget>>, tools = false) {
  const response = await fetch(target.origin + '/api/chat', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.any([localAiShutdownSignal, AbortSignal.timeout(120_000)]),
    body: JSON.stringify({
      model: target.model,
      messages: [
        {
          role: 'user',
          content: tools
            ? 'Call denar_diagnostic_echo with value denar-test. Do not answer in text.'
            : 'Reply with exactly DENAR_OK and nothing else.'
        }
      ],
      stream: false,
      think: false,
      options: { num_ctx: 4096, num_predict: 100, temperature: 0 },
      ...(tools
        ? {
            tools: [
              {
                type: 'function',
                function: {
                  name: 'denar_diagnostic_echo',
                  description: 'Synthetic diagnostic only; does not execute any action.',
                  parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] }
                }
              }
            ]
          }
        : {})
    })
  })
  if (!response.ok) throw new Error('Local inference failed')
  return (await response.json()) as {
    message?: { content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: { value?: string } } }> }
  }
}

/** Reports contain only fixed codes, timings, and counts; no account names, paths, keys, or chat content. */
export async function runDenarDiagnostics(mode: DiagnosticsMode): Promise<DiagnosticsReport> {
  if (active) throw new Error('Denar diagnostics are already running.')
  active = true
  const startedAt = new Date().toISOString()
  const started = performance.now()
  const checks: DiagnosticsCheck[] = []
  let releaseLocal: (() => void) | undefined
  async function run(id: DiagnosticsCheck['id'], probe: () => Outcome | Promise<Outcome>) {
    const start = performance.now()
    let result: Outcome
    try {
      result = await probe()
    } catch {
      result = { status: 'fail', detail: 'failed' }
    }
    checks.push({ id, ...result, elapsedMs: elapsed(start) })
    return result.status === 'pass'
  }
  try {
    await run('providers', () => {
      const providers = providerService.list({ enabled: true })
      const models = modelService.list({ enabled: true })
      return {
        status: providers.length && models.length ? 'pass' : 'warn',
        detail: models.length ? 'catalog' : 'no_models',
        count: providers.length,
        secondaryCount: models.length
      }
    })
    await run('local_setup', async () => {
      // No socket requests, hardware inspection or process startup in an offline sweep.
      const target = localTarget()
      const installed = await existingOllamaExecutable()
      return target
        ? { status: 'pass', detail: 'local_configured' }
        : { status: 'warn', detail: installed ? 'local_invalid' : 'local_missing' }
    })
    await run('routing', () =>
      check(
        classifySmartTask(text('Hi!')) === 'greeting' &&
          classifySmartTask(text('Create an Excel compliance workbook')) === 'complex' &&
          classifySmartTask([{ type: 'image' }]) === 'complex' &&
          isStandaloneRepositoryListing(
            text('Use my connected GitHub plugin to list my Denar AI repositories. Do not modify anything.')
          ) &&
          !isStandaloneRepositoryListing(text('List my local git repositories'))
      )
    )
    await run('memory', () => {
      const items = updateAutomaticDenarMemory([], text('My favorite color is teal'))
      const restored = readDenarMemory(JSON.stringify(items))
      return check(
        exactMemoryRecall(restored, 'What is my favourite colour?') === 'My favorite color is teal' &&
          readDenarMemory(JSON.stringify([{ text: 'My api key is fake', groupId: null }])).length === 0
      )
    })
    await run('skills', () => {
      const selected = selectReviewedSkill('Review this PostgreSQL query')
      if (!selected || selected.id !== 'postgresql-code-review' || selectReviewedSkill('Hello')) return check(false)
      return { status: 'pass', detail: 'installed_skills', count: agentGlobalSkillService.list().length }
    })
    await run('mcp', () => {
      const { items } = mcpServerService.list({ isActive: true })
      return {
        status: items.length ? 'pass' : 'warn',
        detail: items.length ? 'mcp_configured' : 'none_configured',
        count: items.length
      }
    })
    await run('github', () => {
      const enabled = mcpServerService
        .list({ isActive: true })
        .items.some((server) => isDenarGitHubEndpoint(server.baseUrl))
      return { status: enabled ? 'pass' : 'warn', detail: enabled ? 'github_configured' : 'none_configured' }
    })
    await run('sync_crypto', () => {
      const key = randomBytes(32)
      const fixture = {
        origin: '11111111-1111-4111-8111-111111111111',
        title: 'Denar diagnostic fixture',
        messages: [{ role: 'user' as const, text: 'Synthetic diagnostic message' }]
      }
      const sealed = sealChat(key, fixture)
      const decoded = openChat(key, sealed.name, sealed.body)
      let wrongKeyRejected = false
      try {
        openChat(randomBytes(32), sealed.name, sealed.body)
      } catch {
        wrongKeyRejected = true
      }
      return check(
        JSON.stringify(decoded) === JSON.stringify(fixture) &&
          !sealed.body.includes(fixture.messages[0].text) &&
          wrongKeyRejected
      )
    })
    await run('google', async () => {
      // googleStatus reads the local encrypted session; it does not refresh or contact Google.
      const session = await (await import('./googleDrive')).googleStatus()
      return { status: session.email ? 'pass' : 'warn', detail: session.email ? 'session_saved' : 'not_connected' }
    })

    const common = { filename: 'Denar_Diagnostics', title: 'Denar diagnostic fixture' }
    const sections = [{ heading: 'Synthetic diagnostic', paragraphs: ['Denar diagnostic fixture'] }]
    await run('xlsx', async () => {
      const { bytes } = await generateNativeArtifact({
        ...common,
        format: 'xlsx',
        sheets: [
          {
            name: 'Diagnostic',
            rows: [
              ['Example', 2],
              ['Total', { formula: 'SUM(B1:B1)' }]
            ]
          }
        ]
      })
      const zip = await JSZip.loadAsync(bytes)
      const xml = await zip.file('xl/worksheets/sheet1.xml')?.async('string')
      return check(xml?.includes('<f>SUM(B1:B1)</f>') && zip.file('xl/workbook.xml'))
    })
    await run('docx', async () => {
      const { bytes } = await generateNativeArtifact({ ...common, format: 'docx', sections })
      const zip = await JSZip.loadAsync(bytes)
      return check((await zip.file('word/document.xml')?.async('string'))?.includes('Denar diagnostic fixture'))
    })
    await run('pdf', async () => {
      const { bytes } = await generateNativeArtifact({ ...common, format: 'pdf', sections })
      return check((await PDFDocument.load(bytes)).getPageCount() === 1)
    })
    await run('pptx', async () => {
      const { bytes } = await generateNativeArtifact({
        ...common,
        format: 'pptx',
        slides: [{ title: 'Denar diagnostic fixture', bullets: ['Synthetic check'] }]
      })
      const zip = await JSZip.loadAsync(bytes)
      return check((await zip.file('ppt/slides/slide1.xml')?.async('string'))?.includes('Denar diagnostic fixture'))
    })
    await run('cost_guard', () =>
      check(
        isStandaloneArithmetic(text('Calculate 2 + 3')) &&
          !isStandaloneArithmetic(text('Calculate 2 + 3 and check my email')) &&
          shouldOmitInlineUi(text('Hi!')) &&
          !isLoopbackModelUrl('https://api.example.com') &&
          !isLoopbackModelUrl('http://127.0.0.1.example.com') &&
          isLoopbackModelUrl('http://127.0.0.1:11435') &&
          !localModelChoiceSchema.safeParse('qwen3.5:cloud').success
      )
    )
    let target: ReturnType<typeof localTarget>
    const textPassed = await run('local_text', async () => {
      if (mode !== 'local') return skipped('not_requested')
      target = localTarget()
      if (!target) return skipped('no_local_model')
      // Existing approval marker is required by the runtime; no setup/download route is used.
      releaseLocal =
        target.origin === DENAR_LOCAL_MANAGED_ORIGIN
          ? await acquireManagedLocalEngine('ollama')
          : acquireLocalEngine('ollama')
      const { stopIdleStrata } = await import('./localStrataRuntime')
      await stopIdleStrata()
      await ensureOllamaRunning(target.origin)
      await validateDenarLocalModel(target.origin, target.model)
      const result = await localChat(target)
      return result.message?.content?.trim() === 'DENAR_OK' ? { status: 'pass', detail: 'local_text_ok' } : check(false)
    })
    await run('local_tools', async () => {
      if (mode !== 'local') return skipped('not_requested')
      if (!target || !textPassed) return skipped('no_local_model')
      if (!target.tools) return skipped('local_tools_unsupported')
      await validateDenarLocalModel(target.origin, target.model)
      const result = await localChat(target, true)
      const calls = result.message?.tool_calls
      return calls?.length === 1 &&
        calls[0].function?.name === 'denar_diagnostic_echo' &&
        calls[0].function.arguments?.value === 'denar-test'
        ? { status: 'pass', detail: 'local_tools_ok' }
        : { status: 'fail', detail: 'local_tools_failed' }
    })
    await run('cloud', () => skipped('paid_benchmark'))
    await run('ci', () => skipped('ci_separate'))
    return {
      version: DENAR_RELEASE,
      startedAt,
      mode,
      elapsedMs: elapsed(started),
      checks,
      ...(target ? { localModel: target.model } : {})
    }
  } finally {
    releaseLocal?.()
    active = false
  }
}
