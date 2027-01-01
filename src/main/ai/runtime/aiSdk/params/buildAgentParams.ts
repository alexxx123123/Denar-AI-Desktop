import { createHash } from 'node:crypto'

import type { ProviderOptions } from '@ai-sdk/provider-utils'
import { stepCountIs, type StopCondition, type ToolSet, type UIMessage } from 'ai'
import { isPlainObject, omit } from 'es-toolkit'

import { application } from '@application'
import { type AiPlugin, definePlugin } from '@cherrystudio/ai-core'
import { assistantDataService } from '@data/services/AssistantService'
import { projectRuntimeReasoning, providerRegistryService } from '@data/services/ProviderRegistryService'
import { topicService } from '@data/services/TopicService'
import { loggerService } from '@logger'
import { resolveRequestedMaxOutputTokens } from '@main/ai/contextBuild/resolveOutputReservation'
import { buildMcpInstructionsContext } from '@main/ai/mcp/serverInstructions'
import { getSharedProfileMemory } from '@main/ai/memory/sharedProfileMemory'
import { collectMcpToolResources } from '@main/ai/messages/mcpToolResources'
import { bindChatApprovals } from '@main/ai/toolApproval/chatGate'
import { resolveKnowledgeBaseScope } from '@main/ai/utils/knowledgeScope'
import { mcpServerService } from '@main/data/services/McpServerService'
import type { AutomationRun } from '@main/services/automation'
import { knowledgeMcp } from '@main/services/plugins/builtin/knowledge/plugin'
import {
  filesPlugin,
  browserPlugin,
  isAutomationSurfaceEnabled,
  isPluginToolEnabled,
  citableToolNames,
  computerUsePlugin,
  genUiPlugin,
  isBuiltinEnabled,
  imagePlugin,
  webPlugin,
  knowledgePlugin
} from '@main/services/plugins/builtinAgentPlugins'
import { getProviderById, getProviderForCapability, isPermanentWebSearchConfigError } from '@main/services/webSearch'
import { mergeHeaders } from '@main/utils/http'
import { buildMcpToolWireId } from '@main/utils/mcpToolId'
import { FS_READ_TOOL_NAME, MCP_RESOURCE_READ_TOOL_NAME } from '@shared/ai/builtinTools'
import type { CompactionSink } from '@shared/ai/compaction'
import {
  DENAR_GITHUB_REPOSITORIES_TOOL,
  detectDenarReadIntegration,
  isDenarGitHubEndpoint
} from '@shared/ai/denarIntegrationCatalog'
import type { DenarMemoryMatchReason } from '@shared/ai/denarMemory'
import {
  isStandaloneArithmetic,
  isExplicitVisualOnly,
  isStandaloneRepositoryListing,
  isStandaloneWeather
} from '@shared/ai/denarSmartPolicy'
import { NATIVE_ARTIFACT_TOOL, wantsNativeArtifact, isStandaloneNativeArtifact } from '@shared/ai/nativeArtifact'
import type { WebSearchCapability } from '@shared/data/preference/preferenceTypes'
import { isCodexProviderId } from '@shared/data/presets/codex'
import {
  type Assistant,
  DEFAULT_ASSISTANT_SETTINGS,
  MAX_TOOL_CALLS,
  MIN_TOOL_CALLS
} from '@shared/data/types/assistant'
import { createUniqueModelId, ENDPOINT_TYPE, type EndpointType, type Model } from '@shared/data/types/model'
import type { Provider } from '@shared/data/types/provider'
import { selectReviewedSkill } from '@shared/utils/denarReviewedSkills'
import { getBaseModelName, getRawModelId, isFunctionCallingModel } from '@shared/utils/model'
import {
  finalizeWebToolRoutes,
  isSupportFastMode,
  matchesPreset,
  resolveEndpointDialect,
  resolveWebToolRoutes,
  type WebToolRoutes
} from '@shared/utils/provider'
import { getWebSearchFallbackProviderIds, resolveReadyWebSearchProvider } from '@shared/utils/webSearch'

import { resolveRequestContextSettings } from '../../../contextBuild/resolveRequestContextSettings'
import type { FileAttachmentRef } from '../../../messages/attachmentTypes'
import { collectRetainedContext, type RetainedContext } from '../../../messages/retainedContext'
import {
  applyHttpTrace,
  type AgentRuntimeTraceContext,
  type ProviderExchangeAttempt,
  resolveHttpTraceAttempt
} from '../../../observability'
import { CODEX_SKIP_WEBSOCKET } from '../../../provider/codex'
import { buildConversationHeaders } from '../../../provider/conversationHeader'
import type { ServingCredentialReceipt } from '../../../provider/credential'
import { resolveAiSdkProviderId, resolveEffectiveEndpoint } from '../../../provider/endpoint'
import { resolveSdkConfig } from '../../../provider/sdkConfig'
import { getReplayRouteId } from '../../../replay/routePolicy'
import { createGenUiToolEntry } from '../../../tools/adapters/aiSdk/builtin/GenUiTool'
import { skillWorkflowAvailable, wantsSkillWorkflow } from '../../../tools/adapters/aiSdk/builtin/SkillTools'
import type { RequestContext } from '../../../tools/adapters/aiSdk/context'
import { applyDeferExposition } from '../../../tools/adapters/aiSdk/exposition/applyDeferExposition'
import { syncMcpToolsToRegistry } from '../../../tools/adapters/aiSdk/mcp/mcpTools'
import {
  resolveAssistantMcpToolIds,
  resolveMcpResourceServers
} from '../../../tools/adapters/aiSdk/mcp/resolveAssistantMcpTools'
import { registry, ToolRegistry } from '../../../tools/adapters/aiSdk/registry'
import { createAiRepair } from '../../../tools/adapters/aiSdk/repair'
import type { ToolEntry } from '../../../tools/adapters/aiSdk/types'
import { GEN_UI_TOOL_NAME } from '../../../tools/genUi'
import { resolveConfiguredPaintingModel } from '../../../tools/painting'
import type { AiChatRequest, CallOverrides } from '../../../types'
import {
  adjustMaxOutputTokensForReasoning,
  filterStandardParams,
  getTemperature,
  getTopP,
  stripUnsupportedModelParams
} from '../../../utils/modelParameters'
import {
  applyServiceTierToProviderOptions,
  buildCapabilityProviderOptions,
  extractAiSdkStandardParams,
  mergeCustomProviderParameters,
  resolveServiceTierWireValue
} from '../../../utils/options'
import { getCustomParameters } from '../../../utils/reasoning'
import { normalizeRequestedSelection, resolveReasoningInvocation } from '../../../utils/reasoningSerializers'
import { createToolCallLimitStopCondition, stopOnCompletedVisualOnly } from '../loop/toolLoopTermination'
import type { AgentLoopHooks, AgentOptions } from '../loop/types'
import { observeChatBodyPlugin } from '../retry/chatBodyRetry'
import { withoutChatStreamUsage } from '../retry/chatStreamOptionsRetry'
import { assembleSystemPrompt } from './assembleSystemPrompt'
import { buildTelemetry } from './buildTelemetry'
import { resolveCapabilities } from './capabilities'
import { collectFromFeatures, type FeatureContributions } from './collectFromFeatures'
import { createCustomParamsFetch, selectCustomBodyParameters } from './customParamsFetch'
import type { RequestFeature } from './feature'
import { hasAnchorRow } from './features/contextBuild'
import { INTERNAL_FEATURES } from './features/internalFeatures'
import { providerErrorBoundaryPlugin } from './features/providerErrorBoundary'
import { type NativeFileSupport, resolveNativeFileSupport } from './nativeFileSupport'
import type { RequestScope, SdkConfig } from './scope'

const logger = loggerService.withContext('buildAgentParams')
const NO_WEB_TOOL_ROUTES: WebToolRoutes = { webSearch: 'none', webFetch: 'none' }

export interface BuildAgentParamsInput {
  traceContext?: AgentRuntimeTraceContext
  providerExchangeAttempt?: ProviderExchangeAttempt
  request: AiChatRequest & {
    system?: string
    messageId?: string
    messages?: UIMessage[]
    /** Raw-path surviving context from the chat provider (see AiStreamRequest.retainedContext). */
    retainedContext?: RetainedContext
  }
  signal: AbortSignal | undefined
  provider: Provider
  model: Model
  assistant?: Assistant
  /** Caller-supplied features merged after `INTERNAL_FEATURES`. */
  extraFeatures?: readonly RequestFeature[]
  /** Late-bound request usage middleware for nested tool-repair calls. */
  getRepairUsagePlugins?: () => AiPlugin[]
  /** Reports compaction progress to the UI; absent when there is no live stream. */
  compactionSink?: CompactionSink
}

export interface BuiltAgentParams {
  sdkConfig: SdkConfig
  replayRouteId: string
  endpointType: EndpointType | undefined
  /** Non-secret receipt for the credential path selected for this request. */
  credentialReceipt: ServingCredentialReceipt
  tools: ToolSet | undefined
  plugins: AiPlugin<any, any>[]
  system: string | undefined
  denarMemoryText?: string
  denarMemoryMatches?: DenarMemoryMatchReason[]
  options: AgentOptions
  /** Hook contributions from features — caller composes with its own internal hooks. */
  hookParts: ReadonlyArray<Partial<AgentLoopHooks>>
  /** Attachment routing inputs for `prepareChatMessages` (chat path). */
  nativeFileSupport: NativeFileSupport
  fileAttachments: FileAttachmentRef[]
}

export async function buildAgentParams(input: BuildAgentParamsInput): Promise<BuiltAgentParams> {
  const { request, signal, provider, model, assistant, extraFeatures, compactionSink } = input

  const resolvedEndpoint = resolveEffectiveEndpoint(provider, model)
  const { sdkConfig, credentialReceipt } = await resolveSdkConfig(
    provider,
    model,
    resolvedEndpoint,
    request.apiKeyOverride,
    request.utilityTask
  )
  const replayRouteId = getReplayRouteId(provider.id, resolvedEndpoint.endpointType, sdkConfig)
  applyHttpTrace(sdkConfig.providerSettings, {
    attempt: request.utilityTask
      ? undefined
      : resolveHttpTraceAttempt(
          input.providerExchangeAttempt?.topicId ?? request.conversation.topicId,
          input.providerExchangeAttempt?.messageId ?? request.messageId,
          input.providerExchangeAttempt
        ),
    topicId: input.traceContext?.topicId ?? request.conversation.topicId,
    modelName: model.name ?? model.id
  })
  // Prefer the request-carried retained context: the persistent chat provider
  // computes it from the RAW message path, so attachments and persisted tool
  // outputs folded away by durable compaction stay readable via read_file /
  // fs_read. Scanning `messages` only sees the served (post-fold) view — the
  // fallback is for providers that never fold (temporary chat, agent).
  const retained = request.retainedContext ?? collectRetainedContext(request.messages ?? [])
  const fileAttachments = retained.fileAttachments
  const hasFileAttachments = fileAttachments.length > 0
  // Resolved before tool selection (fs_read's applies gate) and the tool
  // context (fs_read's per-call cap follows the effective persist threshold).
  const { contextSettings, compressionModel } = await resolveRequestContextSettings(
    model,
    request.conversation,
    request.contextOwner === 'caller' ? { enabled: false } : assistant?.settings.contextSettings
  )
  const hasPersistedOutputs = retained.persistedOutputPaths.size > 0
  // A marker minted on the last permitted tool step can never be read back —
  // the producing tool consumes that step and the loop ends.
  const hasReadBackStep = resolveToolCallLimit(assistant) > 1
  // Every condition a <persisted-output> marker needs to appear this request;
  // `resolveTruncateStorage` reuses the result rather than re-querying the row.
  const canOffloadToolOutputs =
    contextSettings.enabled && request.contextOwner !== 'caller' && hasAnchorRow(request.messageId) && hasReadBackStep
  const knowledgeBaseIds = resolveKnowledgeBaseScope(assistant?.knowledgeBaseIds, request.knowledgeBaseIds)
  const toolSignals =
    request.contextOwner !== 'caller' && !request.disableTools && canModelConsumeTools(model)
      ? await resolveRequestToolSignals(request, assistant)
      : undefined
  const webToolRoutes =
    request.contextOwner === 'caller' || request.disableTools
      ? NO_WEB_TOOL_ROUTES
      : await resolveRequestWebToolRoutes(model, provider, assistant, {
          endpointType: resolvedEndpoint.endpointType,
          smartPublicLookup: request.smartPublicLookup === true && toolSignals?.browserEnabled === true,
          hasFunctionToolSignals: toolSignals
            ? toolSignals.browserEnabled === true ||
              toolSignals.computerUseEnabled === true ||
              toolSignals.genUiEnabled ||
              toolSignals.artifactEnabled ||
              toolSignals.skillWorkflowEnabled ||
              toolSignals.mcpToolIds.size > 0 ||
              // Same `applies` gate the mcp_resource_* tools use, so a resource-only assistant is not
              // mistaken for a request that loads no function tool.
              toolSignals.mcpResourceServerIds.size > 0 ||
              // Mirrors the KB tools' own `applies`: owning a base is not enough, this request must also
              // scope one. ORing the two made every user with any KB look like a function-tool conflict,
              // which withheld the server web-search route on Gemini 2.5 for requests that load no tool.
              (toolSignals.hasAnyKnowledgeBase && knowledgeBaseIds.length > 0) ||
              hasFileAttachments ||
              Object.keys(request.callOverrides?.tools ?? {}).length > 0 ||
              (assistant?.settings.enableGenerateImage === true && isPluginToolEnabled(imagePlugin, 'generate_image'))
            : false,
          reasoningEffort: request.reasoningEffort ?? assistant?.settings.reasoning_effort
        })
  const { tools, deferredEntries, citableTools, mcpToolIds, mcpResourceServerIds, mcpServerIds } = toolSignals
    ? await resolveTools(
        request,
        assistant,
        model,
        hasFileAttachments,
        knowledgeBaseIds,
        webToolRoutes,
        toolSignals,
        hasPersistedOutputs,
        canOffloadToolOutputs
      )
    : {
        tools: request.contextOwner === 'caller' && !request.disableTools ? request.callOverrides?.tools : undefined,
        deferredEntries: [] as ToolEntry[],
        citableTools: [],
        mcpToolIds: new Set<string>(),
        mcpResourceServerIds: new Set<string>(),
        mcpServerIds: new Set<string>()
      }
  const hasFunctionTools = tools !== undefined && Object.keys(tools).length > 0
  const finalWebToolRoutes = finalizeWebToolRoutes(webToolRoutes, model, provider, hasFunctionTools)
  const capabilities = assistant
    ? resolveCapabilities(model, provider, assistant, {
        webToolRoutes: finalWebToolRoutes,
        runtimeProviderId: sdkConfig.providerId,
        serving: sdkConfig.providerSettings
      })
    : undefined

  const { endpointType } = resolvedEndpoint
  const aiSdkProviderId = resolveAiSdkProviderId(provider, endpointType)
  const runtimeProviderId = sdkConfig.providerId
  const reasoningEndpointType =
    runtimeProviderId === 'google-vertex-maas' ? ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS : endpointType
  const reasoningProfile = providerRegistryService.resolveReasoningProfile(provider, model, reasoningEndpointType)
  const serviceTierControl = providerRegistryService.resolveServiceTierControl(provider, model, endpointType)
  const invocationModel = reasoningProfile.support
    ? { ...model, reasoning: projectRuntimeReasoning(reasoningProfile.support, reasoningProfile.wire) }
    : model
  const customParameters = extractAiSdkStandardParams(getCustomParameters(model))
  const isDeepSeek = runtimeProviderId === 'deepseek' || matchesPreset(provider, 'deepseek')
  if (isDeepSeek) {
    // Raw body passthrough and Responses effort forwarding would otherwise ship blank or whitespace-padded values.
    const { providerParams } = customParameters
    const { reasoning_effort: effort, thinking } = providerParams
    if (typeof effort === 'string') {
      const trimmed = effort.trim()
      if (!trimmed) delete providerParams.reasoning_effort
      else providerParams.reasoning_effort = trimmed
    }
    if (runtimeProviderId === 'deepseek' && isPlainObject(thinking) && thinking.type === undefined) {
      delete providerParams.thinking
    }
    // @ai-sdk/deepseek rejects blank namespace values that would override the base effort.
    if (runtimeProviderId === 'deepseek') {
      for (const namespaceKey of new Set([sdkConfig.providerOptionsKey, provider.id])) {
        if (!Object.hasOwn(providerParams, namespaceKey)) continue
        const namespace = providerParams[namespaceKey]
        if (
          isPlainObject(namespace) &&
          typeof namespace.reasoningEffort === 'string' &&
          !namespace.reasoningEffort.trim()
        ) {
          providerParams[namespaceKey] = omit(namespace, ['reasoningEffort'])
        }
      }
    }
  }
  customParameters.standardParams = filterStandardParams(customParameters.standardParams, model)
  const requestedMaxOutputTokens = resolveRequestedMaxOutputTokens(
    request.callOverrides?.maxOutputTokens,
    customParameters.standardParams.maxOutputTokens,
    assistant,
    model,
    endpointType
  )
  const requestedReasoningSelection = request.reasoningEffort ?? assistant?.settings.reasoning_effort ?? 'default'
  const reasoningSelection = normalizeRequestedSelection(requestedReasoningSelection, invocationModel)
  const reasoning = resolveReasoningInvocation({
    selection: reasoningSelection,
    model: invocationModel,
    profile: reasoningProfile.wire,
    maxTokens: requestedMaxOutputTokens ?? model.maxOutputTokens,
    assistantSummary: assistant?.settings.reasoning_summary
  })
  const nativeFileSupport = resolveNativeFileSupport(provider, model, {
    endpointType,
    aiSdkProviderId,
    runtimeProviderId
  })

  let automationRun: Promise<AutomationRun> | undefined
  const automationAbort = new AbortController()
  let automationFinished = false
  const getAutomationRun =
    assistant && request.conversation.topicId && (toolSignals?.browserEnabled || toolSignals?.computerUseEnabled)
      ? () => {
          if (automationFinished) throw new Error('Automation request has finished')
          const topicId = request.conversation.topicId!
          automationRun ??= application.get('AutomationReplService').acquireRun(
            {
              kind: 'topic',
              sessionId: topicId,
              ownerId: assistant.id,
              label: `${assistant.name} · ${topicId.slice(0, 8)}`
            },
            request.messageId ?? crypto.randomUUID(),
            () => {
              if (topicService.getById(topicId).assistantId !== assistant.id)
                throw new Error('Conversation owner changed')
              const settings = assistantDataService.getById(assistant.id).settings
              return {
                traceOperation: (runId, attributes) =>
                  application.get('AiStreamManager').recordComputerOperation(topicId, runId, attributes),
                computerApproval: { bypass: false, windowId: request.interactionWindowId },
                browser:
                  toolSignals?.browserEnabled === true &&
                  settings.enableBrowser !== false &&
                  isPluginToolEnabled(browserPlugin, 'js'),
                computer: toolSignals?.computerUseEnabled === true && isPluginToolEnabled(computerUsePlugin, 'js')
              }
            },
            signal ? AbortSignal.any([signal, automationAbort.signal]) : automationAbort.signal
          )
          return automationRun
        }
      : undefined
  const requestContext: RequestContext = {
    requestId: request.messageId ?? crypto.randomUUID(),
    topicId: request.conversation.topicId,
    windowId: request.interactionWindowId,
    model: request.uniqueModelId ?? createUniqueModelId(provider.id, model.id),
    assistant,
    abortSignal: signal,
    automationRun: getAutomationRun,
    browserLookupFallback: Boolean(
      getAutomationRun &&
      toolSignals?.browserEnabled &&
      isPluginToolEnabled(browserPlugin, 'js') &&
      (tools?.automation_repl || deferredEntries.some((entry) => entry.name === 'automation_repl'))
    ),
    fileAttachments,
    knowledgeBaseIds,
    // fs_read's exact allow-list: blobs referenced by the conversation, plus
    // whatever the in-flight offload adapter appends mid-turn. Cloned so those
    // per-turn appends never contaminate the RetainedContext shared across the
    // models of a multi-model send.
    persistedOutputPaths: new Set(retained.persistedOutputPaths),
    // Frozen with the tool set: `mcp_resource_*` may only ever narrow this at execution time.
    mcpResourceServerIds,
    mcpToolResources: collectMcpToolResources(request.messages ?? []),
    toolOutputCharCap: contextSettings.truncateThreshold
  }

  bindChatApprovals(requestContext, request.messages ?? [])
  const scope: RequestScope = {
    request,
    signal,
    registry,
    assistant,
    model,
    provider,
    capabilities,
    sdkConfig,
    replayRouteId,
    endpointType,
    aiSdkProviderId,
    reasoningProfile,
    reasoning,
    serviceTierControl,
    requestContext,
    traceContext: input.traceContext,
    mcpToolIds,
    mcpResourceServerIds,
    contextSettings,
    compressionModel,
    compactionSink,
    webToolRoutes: finalWebToolRoutes,
    hasFileAttachments,
    hasPersistedOutputs,
    canOffloadToolOutputs,
    knowledgeBaseIds
  }

  const features = extraFeatures?.length ? [...INTERNAL_FEATURES, ...extraFeatures] : INTERNAL_FEATURES
  const contributions = collectFromFeatures(scope, features)

  const lastUserText = request.messages
    ?.findLast((message) => message.role === 'user')
    ?.parts.flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join(' ')
  const directRepoToolOffered =
    toolSignals?.directRepoLookup === true && [...mcpToolIds].some((id) => tools && id in tools)
  const connectorGuidance = directRepoToolOffered
    ? 'For this connected GitHub read, call the offered repository-listing tool with the requested name filter. Return the verified repositories and links; distinguish incomplete, public-only, or permission-limited results. Never claim access or success without evidence; no local Git or public web lookup.'
    : mcpToolIds.size || mcpResourceServerIds.size
      ? [
          'Use the appropriate connected MCP tools for requested account data, not local Git or a public web lookup. Report only verified results and explain actual permission or tool errors.',
          isRepositoryLookup(mcpRoutingQuery(request.messages))
            ? 'For GitHub repository discovery, prefer the direct list-my-repositories tool when offered, passing only the requested name filter. A successful result needs no profile or search call. If no direct listing tool is offered, use the signed-in account identity to run repository search with user:<login> and the requested name. If that yields no matches, try the owner-only search and filter returned repository names. A profile or repository count alone does not verify a list. Distinguish no matching accessible repositories from missing private-repository permissions or a failed search.'
            : undefined
        ]
          .filter(Boolean)
          .join(' ')
      : lastUserText && /\b(?:connected|connect)\b.*\b(?:plugin|connector|mcp)\b/i.test(lastUserText)
        ? 'No connected MCP tools are exposed on this turn. Do not infer that an account is disconnected; explain that the needed tool was not available to this request.'
        : undefined
  const mcpInstructions =
    request.contextOwner === 'caller'
      ? ''
      : [buildMcpInstructionsContext(mcpServerIds), connectorGuidance].filter(Boolean).join('\n\n') || undefined
  const system =
    request.contextOwner === 'caller'
      ? request.system
      : request.system !== undefined
        ? [request.system, mcpInstructions].filter(Boolean).join('\n\n')
        : await assembleSystemPrompt({
            assistant,
            model,
            tools,
            deferredEntries,
            citableTools,
            webSearchEnabled: finalWebToolRoutes.webSearch !== 'none',
            mcpInstructions,
            reportTaskOutcome: Boolean(
              !directRepoToolOffered &&
              request.conversation.topicId &&
              !request.utilityTask &&
              !request.oneShot &&
              (finalWebToolRoutes.webSearch !== 'none' ||
                Object.keys(tools ?? {}).some((name) => name !== GEN_UI_TOOL_NAME) ||
                detectDenarReadIntegration(
                  request.messages
                    ?.findLast((message) => message.role === 'user')
                    ?.parts.find((part) => part.type === 'text')?.text ?? ''
                ))
            ),
            showWorkProgress: application.get('PreferenceService').get('chat.message.keep_intermediate_text') === true,
            draftPresentation: request.draftPresentation,
            compactInlineUi: request.compactInlineUi,
            smartPublicLookup: request.smartPublicLookup,
            standaloneWeather:
              request.smartPublicLookup === true &&
              request.omitInlineUi === true &&
              isStandaloneWeather(request.messages?.findLast((message) => message.role === 'user')?.parts ?? [])
          })
  // Only the application's own persistent chat receives profile memory; never probes or API callers.
  let sharedMemory = ''
  const denarMemoryMatches: DenarMemoryMatchReason[] = []
  if (
    request.contextOwner !== 'caller' &&
    !request.utilityTask &&
    !request.oneShot &&
    !request.conversation.singleShot &&
    request.conversation.topicId &&
    assistant
  ) {
    try {
      const topic = topicService.getById(request.conversation.topicId)
      if (topic.assistantId === assistant.id) {
        // Only known standalone arithmetic skips unrelated profile facts. Unknown prose,
        // numeric instructions, agent memory and ordinary chats retain the saved context.
        const lastUser = request.messages?.findLast((message) => message.role === 'user')
        sharedMemory = getSharedProfileMemory(
          request.omitInlineUi === true && lastUser !== undefined && isStandaloneArithmetic(lastUser.parts),
          lastUser?.parts.length === 1 && lastUser.parts[0].type === 'text' ? lastUser.parts[0].text : '',
          topic.groupId,
          (reason) => denarMemoryMatches.push(reason)
        )
      }
    } catch {
      /* Non-topic and temporary streams never receive shared memory. */
    }
  }
  if (request.omitInlineUi) {
    logger.info('Denar selective tool assembly', {
      toolCount: Object.keys(tools ?? {}).length,
      inlineUiOffered: Boolean(tools && GEN_UI_TOOL_NAME in tools),
      systemCharacters: system?.length ?? 0,
      memoryCharacters: sharedMemory.length,
      historyMessages: request.messages?.length ?? 0,
      historyTextCharacters:
        request.messages?.reduce(
          (sum, message) =>
            sum + message.parts.reduce((count, part) => count + (part.type === 'text' ? part.text.length : 0), 0),
          0
        ) ?? 0
    })
  }
  const options = buildAgentOptions(
    scope,
    contributions,
    customParameters,
    requestedMaxOutputTokens,
    input.getRepairUsagePlugins
  )
  // Use the same assembled system text on every Responses dialect. Legacy
  // adapters remove the system input after copying instructions; copying only
  // the base prompt would otherwise silently omit profile memory.
  const completeSystem = sharedMemory ? [system, sharedMemory].filter(Boolean).join('\n\n') : system
  if (request.contextOwner !== 'caller') {
    applyResponsesInstructions(options, completeSystem, endpointType, sdkConfig.providerOptionsKey, {
      providerId: sdkConfig.providerId,
      actualProviderId: provider.id,
      modelId: sdkConfig.modelId,
      utilityTask: request.utilityTask
    })
  }

  if (toolSignals?.standaloneArtifact && tools?.create_artifact) {
    const existing = options.stopWhen
    options.stopWhen = [
      ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
      createToolCallLimitStopCondition(6)
    ]
  }
  const lastUser = request.messages?.findLast((message) => message.role === 'user')
  if (
    request.compactInlineUi &&
    request.contextOwner !== 'caller' &&
    !request.utilityTask &&
    tools &&
    Object.keys(tools).length === 1 &&
    GEN_UI_TOOL_NAME in tools &&
    lastUser &&
    isExplicitVisualOnly(lastUser.parts)
  ) {
    const existing = options.stopWhen
    options.stopWhen = [
      ...(Array.isArray(existing) ? existing : existing ? [existing] : [stepCountIs(SDK_DEFAULT_STEP_COUNT)]),
      stopOnCompletedVisualOnly
    ]
  }

  const hookParts = [...contributions.hookParts]
  if (getAutomationRun) {
    const finish = async () => {
      automationFinished = true
      automationAbort.abort(new Error('Automation request has finished'))
      const run = await automationRun?.catch(() => undefined)
      await run?.finish()
    }
    hookParts.push({
      onFinish: finish,
      onAbort: finish,
      onError: async () => {
        await finish()
        return 'abort' as const
      }
    })
  }

  return {
    sdkConfig,
    replayRouteId,
    endpointType,
    credentialReceipt,
    tools,
    // The innermost adapter classifies failures before recovery or retry can observe them.
    plugins: [
      ...contributions.modelAdapters,
      ...(endpointType === ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS ? [observeChatBodyPlugin] : []),
      providerErrorBoundaryPlugin
    ],
    system: completeSystem,
    denarMemoryText: sharedMemory,
    denarMemoryMatches,
    options,
    hookParts,
    nativeFileSupport,
    fileAttachments
  }
}

export interface ResponsesInstructionsTarget {
  providerId?: string
  actualProviderId?: string
  modelId?: string
  utilityTask?: boolean
}

const OPENAI_RESPONSES_ADAPTER_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'openai',
  'azure-responses',
  'cherryin',
  'newapi',
  'aihubmix'
])

const GPT_VERSION_PATTERN = /^gpt-(\d+)(?:\.(\d+)(?=[.-]|$)|-(\d{1,2})(?=[.-]|$)|(?=-|$))/i

function isGpt62OrLaterModel(modelId: string): boolean {
  const match = GPT_VERSION_PATTERN.exec(getBaseModelName(modelId))
  if (!match) return false
  const major = Number(match[1])
  const minor = Number(match[2] ?? match[3] ?? 0)
  return major > 6 || (major === 6 && minor >= 2)
}

function usesDeveloperMessageForResponsesInstructions(target: ResponsesInstructionsTarget | undefined): boolean {
  if (!target || target.utilityTask) return false
  if (target.actualProviderId && isCodexProviderId(target.actualProviderId)) return false
  if (!target.providerId || !OPENAI_RESPONSES_ADAPTER_PROVIDER_IDS.has(target.providerId)) return false
  return Boolean(target.modelId && isGpt62OrLaterModel(target.modelId))
}

/** Keeps GPT-6.2+ chat prompts inside the cacheable prefix and preserves relay instructions for legacy routes (#16008). */
export function applyResponsesInstructions(
  options: AgentOptions,
  system: string | undefined,
  endpointType: EndpointType | undefined,
  providerOptionsKey: string,
  target?: ResponsesInstructionsTarget
): void {
  if (!system || endpointType !== ENDPOINT_TYPE.OPENAI_RESPONSES) return
  const providerOptions = (options.providerOptions ??= {})
  const namespace = (providerOptions[providerOptionsKey] ??= {})
  if (namespace.instructions != null) return
  if (usesDeveloperMessageForResponsesInstructions(target)) {
    delete namespace.instructions
    namespace.systemMessageMode = 'developer'
    return
  }
  namespace.instructions = system
  // `instructions` does not displace the system input message; without this the
  // whole prompt ships twice.
  namespace.systemMessageMode = 'remove'
}

/**
 * Skip the entire tool-resolution path (registry sync, defer exposition,
 * meta-tool injection) when the model can't consume tools at all. Without
 * this gate, a non-function-calling model gets the meta-tools + system-
 * prompt section pushed at it for nothing — pure token waste with no way
 * for the model to act on it.
 *
 * "Can consume" means the model supports native function calling (the
 * provider's tool API).
 */
function canModelConsumeTools(model: Model): boolean {
  return isFunctionCallingModel(model)
}

function isRepositoryLookup(text?: string): boolean {
  const query = text?.replace(/\b(?:do not|don't|never)\s+[^.!?]*/gi, '') ?? ''
  return (
    /\b(?:github|my|our)\b/i.test(query) &&
    /\b(?:repo|repos|repositories|repository)\b/i.test(query) &&
    /\b(?:list|find|show|search)\b/i.test(query) &&
    !/\b(?:local|on disk|and then|create|update|delete|merge|modify|write|edit|publish|deploy|chart|image|visual|diagram|table)\b/i.test(
      query
    )
  )
}

function mcpRoutingQuery(messages: BuildAgentParamsInput['request']['messages']): string | undefined {
  const users = messages?.filter((message) => message.role === 'user') ?? []
  const text = (message: (typeof users)[number] | undefined) =>
    message?.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(' ')
  const latest = text(users.at(-1))
  const previous = text(users.at(-2))
  // A short verification follow-up may reuse a read lookup, never a previous write request.
  if (
    latest &&
    /^(?:are you (?:sure|usre|suer)|really|double[- ]check|check again|verify (?:that|it|again)|try again)[?! .]*$/i.test(
      latest.trim()
    ) &&
    isRepositoryLookup(previous)
  )
    return previous
  return latest
}

/**
 * Pre-tool-resolution signals — feed the web-tool routing and are reused by `resolveTools`.
 *
 * `mcpResourceServerIds` is resolved (and frozen) here rather than inside `resolveTools` because web
 * routing runs first and has to know that this request will carry function tools: a resource-only
 * assistant that reported "no function tools" would be routed to a provider's server web route, and
 * `finalizeWebToolRoutes` can only withdraw that route afterwards, not fall back to the client one.
 */
async function resolveRequestToolSignals(
  request: BuildAgentParamsInput['request'],
  assistant: Assistant | undefined
): Promise<{
  mcpToolIds: ReadonlySet<string>
  mcpResourceServerIds: ReadonlySet<string>
  hasAnyKnowledgeBase: boolean
  browserEnabled?: boolean
  computerUseEnabled?: boolean
  genUiEnabled: boolean
  directRepoLookup?: boolean
  standaloneArtifact?: boolean
  artifactEnabled?: boolean
  skillWorkflowEnabled?: boolean
  reviewedSkillId?: string
}> {
  let mcpIdList = request.mcpToolIds
  if (!mcpIdList) {
    const smartQuery =
      !request.oneShot &&
      !request.utilityTask &&
      request.conversation.topicId &&
      !request.callOverrides?.tools &&
      application.get('PreferenceService').get('chat.smart_auto.enabled') === true
        ? mcpRoutingQuery(request.messages)
        : undefined
    mcpIdList = smartQuery
      ? await resolveAssistantMcpToolIds(request.assistantId, undefined, smartQuery)
      : request.assistantId
        ? await resolveAssistantMcpToolIds(request.assistantId)
        : undefined
  }
  const directRepoLookup =
    !request.mcpToolIds &&
    !request.oneShot &&
    !request.utilityTask &&
    !request.callOverrides?.tools &&
    request.contextOwner !== 'caller' &&
    application.get('PreferenceService').get('chat.smart_auto.enabled') === true &&
    mcpIdList?.length === 1 &&
    mcpServerService.list({ isActive: true }).items.some(
      (server) =>
        server.isActive &&
        isDenarGitHubEndpoint(server.baseUrl) &&
        buildMcpToolWireId({
          serverId: server.id,
          serverName: server.name,
          toolName: DENAR_GITHUB_REPOSITORIES_TOOL
        }) === mcpIdList[0]
    ) &&
    isStandaloneRepositoryListing([{ type: 'text', text: mcpRoutingQuery(request.messages) }]) &&
    request.messages?.findLast((message) => message.role === 'user')?.parts.every((part) => part.type === 'text')
  const artifactQuery = mcpRoutingQuery(request.messages) ?? ''
  const artifactEnabled = Boolean(
    assistant &&
    request.conversation.topicId &&
    !request.oneShot &&
    !request.utilityTask &&
    request.contextOwner !== 'caller' &&
    !request.callOverrides?.tools &&
    wantsNativeArtifact(artifactQuery) &&
    isPluginToolEnabled(filesPlugin, NATIVE_ARTIFACT_TOOL)
  )
  const standaloneArtifact =
    artifactEnabled &&
    application.get('PreferenceService').get('chat.smart_auto.enabled') === true &&
    !mcpIdList?.length &&
    request.messages?.findLast((message) => message.role === 'user')?.parts.every((part) => part.type === 'text') &&
    isStandaloneNativeArtifact(artifactQuery)
  const skillWorkflowEnabled = Boolean(
    !standaloneArtifact &&
    !directRepoLookup &&
    assistant &&
    request.conversation.topicId &&
    !request.oneShot &&
    !request.utilityTask &&
    request.contextOwner !== 'caller' &&
    !request.callOverrides?.tools &&
    application.get('PreferenceService').get('chat.smart_auto.enabled') === true &&
    wantsSkillWorkflow(mcpRoutingQuery(request.messages)) &&
    skillWorkflowAvailable()
  )
  return {
    artifactEnabled,
    standaloneArtifact: Boolean(standaloneArtifact),
    directRepoLookup: Boolean(directRepoLookup),
    skillWorkflowEnabled,
    reviewedSkillId: skillWorkflowEnabled ? selectReviewedSkill(artifactQuery)?.id : undefined,
    mcpToolIds: new Set(mcpIdList ?? []),
    mcpResourceServerIds: new Set(
      directRepoLookup ? [] : resolveMcpResourceServers(assistant).map((server) => server.id)
    ),
    browserEnabled: Boolean(
      !standaloneArtifact &&
      !directRepoLookup &&
      request.conversation.topicId &&
      assistant &&
      assistant.settings.enableBrowser !== false &&
      isAutomationSurfaceEnabled(browserPlugin)
    ),
    computerUseEnabled: Boolean(
      !standaloneArtifact &&
      !directRepoLookup &&
      request.conversation.topicId &&
      assistant &&
      request.contextOwner !== 'caller' &&
      !request.smartPublicLookup &&
      isAutomationSurfaceEnabled(computerUsePlugin)
    ),
    // Conversations only: a caller without a topic has no message list to draw the UI in, and a
    // one-shot window cannot send the message a Button fills in.
    genUiEnabled: Boolean(
      !standaloneArtifact &&
      !request.omitInlineUi &&
      !(
        application.get('PreferenceService').get('chat.smart_auto.enabled') === true &&
        mcpIdList?.length &&
        isRepositoryLookup(mcpRoutingQuery(request.messages))
      ) &&
      request.conversation.topicId &&
      !request.oneShot &&
      assistant &&
      isPluginToolEnabled(genUiPlugin, 'render_ui')
    ),
    hasAnyKnowledgeBase:
      !directRepoLookup &&
      knowledgeMcp.tools.some((name) => isPluginToolEnabled(knowledgePlugin, name)) &&
      resolveHasAnyKnowledgeBase()
  }
}

/**
 * Tool selection: pick MCP ids (caller wins, else derived from assistant),
 * sync the MCP entries into the registry, then materialise the active
 * `ToolSet` via `applies` predicates and defer exposition.
 */
export async function resolveTools(
  request: BuildAgentParamsInput['request'],
  assistant: Assistant | undefined,
  model: Model,
  hasFileAttachments: boolean,
  knowledgeBaseIds: readonly string[],
  webToolRoutes: WebToolRoutes = NO_WEB_TOOL_ROUTES,
  signals?: Awaited<ReturnType<typeof resolveRequestToolSignals>>,
  hasPersistedOutputs: boolean = false,
  canOffloadToolOutputs: boolean = false
): Promise<{
  tools: ToolSet | undefined
  deferredEntries: ToolEntry[]
  citableTools: string[]
  mcpToolIds: ReadonlySet<string>
  mcpResourceServerIds: ReadonlySet<string>
  mcpServerIds: ReadonlySet<string>
}> {
  const {
    mcpToolIds,
    mcpResourceServerIds,
    hasAnyKnowledgeBase,
    browserEnabled,
    computerUseEnabled,
    genUiEnabled,
    skillWorkflowEnabled,
    reviewedSkillId,
    artifactEnabled,
    directRepoLookup
  } = signals ?? (await resolveRequestToolSignals(request, assistant))
  if (mcpToolIds.size) {
    // Reconcile selected tool ids against every active server's cache-only catalog,
    // resolving ownership by exact id without MCP network round trips.
    await syncMcpToolsToRegistry(undefined, { selectedToolIds: mcpToolIds })
  }

  const paintingModel = isPluginToolEnabled(imagePlugin, 'generate_image')
    ? resolveConfiguredPaintingModel()
    : undefined
  const selected = registry
    .selectActive({
      assistant,
      paintingModel: paintingModel ?? undefined,
      browserEnabled,
      computerUseEnabled,
      genUiEnabled,
      skillWorkflowEnabled,
      reviewedSkillId,
      artifactEnabled,
      mcpToolIds,
      mcpResourceServerIds,
      hasFileAttachments,
      hasPersistedOutputs,
      canOffloadToolOutputs,
      hasAnyKnowledgeBase,
      knowledgeBaseIds,
      webToolRoutes
    })
    .filter((entry) => !directRepoLookup || entry.name !== MCP_RESOURCE_READ_TOOL_NAME)
    .map((entry) =>
      request.compactInlineUi && entry.name === GEN_UI_TOOL_NAME ? createGenUiToolEntry('compact') : entry
    )
  // Client tools (no `execute`) from assistant-less callers; merged below so
  // they share the registry/defer-exposition path.
  const clientTools = request.callOverrides?.tools
  const clientToolNames = new Set(Object.keys(clientTools ?? {}))
  // A lone fs_read has nothing to read back: no other tool can produce an
  // offloadable output mid-loop (#18084). render_ui returns only a short note.
  const producers = selected.filter((entry) => entry.name !== GEN_UI_TOOL_NAME)
  const activeEntries =
    !hasPersistedOutputs &&
    clientToolNames.size === 0 &&
    producers.length === 1 &&
    producers[0].name === FS_READ_TOOL_NAME
      ? selected.filter((entry) => entry.name !== FS_READ_TOOL_NAME)
      : selected.filter((entry) => !clientToolNames.has(entry.name))
  let tools: ToolSet | undefined
  if (activeEntries.length > 0) {
    tools = {}
    for (const entry of activeEntries) tools[entry.name] = entry.tool
  }
  if (clientTools && Object.keys(clientTools).length > 0) {
    tools = {
      ...tools,
      ...clientTools
    }
  }
  // Meta-tools must see request-materialized entries rather than the process-wide static entries.
  const requestRegistry = new ToolRegistry()
  for (const entry of activeEntries) requestRegistry.register(entry)
  const exposed = await applyDeferExposition(tools, requestRegistry, model.contextWindow)
  const citableTools = activeEntries.map((entry) => entry.name).filter((name) => citableToolNames.has(name))
  return {
    tools: exposed.tools,
    deferredEntries: exposed.deferredEntries,
    citableTools,
    mcpToolIds,
    mcpResourceServerIds,
    mcpServerIds: new Set([
      ...mcpResourceServerIds,
      ...activeEntries.flatMap((entry) =>
        entry.namespace.startsWith('mcp:') && !(directRepoLookup && mcpToolIds.has(entry.name))
          ? [entry.namespace.slice(4)]
          : []
      )
    ])
  }
}

async function resolveRequestWebToolRoutes(
  model: Model,
  provider: Provider,
  assistant: Assistant | undefined,
  requestContext: {
    endpointType: EndpointType | undefined
    hasFunctionToolSignals: boolean
    reasoningEffort: string | undefined
    smartPublicLookup?: boolean
  }
): Promise<WebToolRoutes> {
  if (!assistant) return NO_WEB_TOOL_ROUTES

  const preferenceService = application.get('PreferenceService')
  const explicitWeb = assistant.settings.enableWebSearch === true
  const configuredSearch = preferenceService.get('chat.web_search.default_search_keywords_provider')
  const automaticPublicSearch =
    requestContext.smartPublicLookup === true &&
    (configuredSearch === 'exa-mcp' || configuredSearch === 'duckduckgo') &&
    isBuiltinEnabled(webPlugin.id)
  const [clientSearchAvailable, clientFetchAvailable] =
    (explicitWeb || automaticPublicSearch) && isBuiltinEnabled(webPlugin.id)
      ? await Promise.all([
          isPluginToolEnabled(webPlugin, 'web_search') && resolveClientWebCapabilityAvailability('searchKeywords'),
          (explicitWeb || automaticPublicSearch) &&
            isPluginToolEnabled(webPlugin, 'web_fetch') &&
            resolveClientWebCapabilityAvailability('fetchUrls')
        ])
      : [false, false]
  const modelToolsPreferred = !automaticPublicSearch && preferenceService.get('chat.web_search.model_tools_preferred')

  return resolveWebToolRoutes(model, provider, {
    webSearchEnabled: explicitWeb || (automaticPublicSearch && clientSearchAvailable),
    clientSearchAvailable,
    clientFetchAvailable,
    modelToolsPreferred,
    endpointType: requestContext.endpointType,
    hasFunctionToolSignals: requestContext.hasFunctionToolSignals,
    reasoningEffort: requestContext.reasoningEffort
  })

  async function resolveClientWebCapabilityAvailability(capability: WebSearchCapability): Promise<boolean> {
    try {
      const clientProvider = await getProviderForCapability(undefined, capability, preferenceService)
      const fallbackProviders = await Promise.all(
        getWebSearchFallbackProviderIds(clientProvider.id, capability).map((providerId) =>
          getProviderById(providerId, preferenceService)
        )
      )

      return Boolean(resolveReadyWebSearchProvider([clientProvider, ...fallbackProviders], clientProvider, capability))
    } catch (error) {
      if (!isPermanentWebSearchConfigError(error)) {
        logger.warn(`Failed to resolve the client ${capability} provider; falling back to the server tool`, { error })
      }
      return false
    }
  }
}

/**
 * Whether the user has any knowledge base, used to gate the `kb_*` tools in `selectActive`. Fail-open:
 * a transient count error must not suppress the KB tools for users who do have bases (the tools
 * themselves steer gracefully when a lookup fails), so an error is treated as "present".
 */
function resolveHasAnyKnowledgeBase(): boolean {
  try {
    return application.get('KnowledgeService').hasAnyBase()
  } catch (error) {
    logger.warn('Failed to check for knowledge bases during tool resolution; treating as present', { error })
    return true
  }
}

/**
 * Assemble `AgentOptions`: capability-driven providerOptions overlaid with
 * the user's customParameters (split into AI-SDK standard params vs
 * provider-scoped params), per-call headers/maxRetries, stop-after-N-tools,
 * and the tool-call repair function.
 */
function buildAgentOptions(
  scope: RequestScope,
  contributions: FeatureContributions,
  customParameters: ReturnType<typeof extractAiSdkStandardParams>,
  requestedMaxOutputTokens: number | undefined,
  getRepairUsagePlugins?: () => AiPlugin[]
): AgentOptions {
  const {
    assistant,
    capabilities,
    model,
    provider,
    sdkConfig,
    requestContext,
    request,
    aiSdkProviderId,
    endpointType,
    reasoning,
    serviceTierControl
  } = scope

  // One path for both callers, so protocol/model defaults (store, safetySettings, num_ctx…)
  // can't diverge. Assistant-less callers (translate, prompt streams) carry no capabilities;
  // they opt into reasoning by setting `request.reasoningEffort` explicitly.
  let providerOptions = buildCapabilityProviderOptions(
    model,
    provider,
    {
      enableReasoning: capabilities ? capabilities.enableReasoning : request.reasoningEffort !== undefined,
      enableGenerateImage: capabilities?.enableGenerateImage ?? false,
      enableWebSearch: capabilities ? scope.webToolRoutes?.webSearch === 'server' : false
    },
    {
      aiSdkProviderId,
      runtimeProviderId: sdkConfig.providerId,
      providerOptionsKey: sdkConfig.providerOptionsKey,
      endpointType,
      reasoning
    }
  )
  const {
    temperature = assistant && getTemperature(assistant.settings, model, reasoning),
    topP = assistant && getTopP(assistant.settings, model, reasoning),
    ...customRest
  } = customParameters.standardParams
  let standardParams: Partial<Record<string, unknown>> = {
    ...customRest,
    ...(temperature !== undefined && { temperature }),
    ...(topP !== undefined && { topP })
  }
  let bodyParams: Record<string, unknown> = {}
  let { providerParams } = customParameters
  if (Object.keys(providerParams).length > 0) {
    bodyParams = selectCustomBodyParameters(providerParams, providerOptions, provider.id)
    if (endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT) {
      delete bodyParams.store
    }
    const customChoice = bodyParams.tool_choice
    if (
      endpointType === ENDPOINT_TYPE.ANTHROPIC_MESSAGES &&
      (customChoice === 'auto' || customChoice === 'none' || customChoice === 'any' || customChoice === 'required')
    ) {
      delete bodyParams.tool_choice
      providerParams = { ...providerParams }
      delete providerParams.tool_choice
      const type = customChoice === 'any' ? 'required' : customChoice
      contributions.modelAdapters.push(
        definePlugin({
          name: 'anthropic-custom-tool-choice',
          enforce: 'post',
          configureContext: (context) => {
            context.middlewares ??= []
            context.middlewares.push({
              specificationVersion: 'v3',
              transformParams: async ({ params }) =>
                params.tools?.length && params.toolChoice === undefined ? { ...params, toolChoice: { type } } : params
            })
          }
        })
      )
    }
    providerOptions = mergeCustomProviderParameters(
      providerOptions,
      providerParams,
      provider.id,
      sdkConfig.providerId === 'google-vertex-maas' ? 'openai-compatible' : aiSdkProviderId
    )
    if (endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES && typeof bodyParams.reasoning_effort === 'string') {
      const { reasoning_effort, ...remainingBodyParams } = bodyParams
      bodyParams = remainingBodyParams
      const key = sdkConfig.providerOptionsKey
      providerOptions[key] = { ...providerOptions[key], reasoningEffort: reasoning_effort }
    }
  }

  if (serviceTierControl) {
    providerOptions = applyServiceTierToProviderOptions(
      providerOptions,
      sdkConfig.providerOptionsKey,
      serviceTierControl,
      request.serviceTier ?? assistant?.settings.service_tier
    )
    if (serviceTierControl.wire.delivery.type === 'request-body') {
      bodyParams = {
        ...bodyParams,
        [serviceTierControl.wire.delivery.key]: resolveServiceTierWireValue(
          serviceTierControl,
          request.serviceTier ?? assistant?.settings.service_tier
        )
      }
    }
  }

  // Highest-precedence per-request overrides (assistant-less callers, e.g. the API gateway).
  const callOverrides = request.callOverrides
  const overridden = applyCallOverrides({ standardParams, providerOptions }, callOverrides, model)
  standardParams = overridden.standardParams
  let effectiveProviderOptions = overridden.providerOptions
  if (
    request.fastMode === true &&
    isSupportFastMode(provider, model) &&
    provider.fastMode.transport === 'openai-priority'
  ) {
    const namespace = sdkConfig.providerOptionsKey
    const options = { ...effectiveProviderOptions[namespace] }
    delete options.serviceTier
    delete options.service_tier
    effectiveProviderOptions = { ...effectiveProviderOptions, [namespace]: options }
    // Compatible adapters use different namespaces; Responses can drop tiers for non-OpenAI model IDs.
    bodyParams = { ...bodyParams, service_tier: provider.fastMode.serviceTier ?? 'priority' }
  }
  // Modelflare's documented cache guarantee requires a stable prompt_cache_key on eligible GPT requests.
  const settings = sdkConfig.providerSettings
  const url = 'baseURL' in settings ? settings.baseURL : 'url' in settings ? settings.url : undefined
  const origin = typeof url === 'string' ? URL.parse(url)?.origin : undefined
  const existingCacheKey = (params: Record<string, unknown>) =>
    Object.hasOwn(params, 'prompt_cache_key') || Object.hasOwn(params, 'promptCacheKey')
  if (
    origin === 'https://modelflare.dev' &&
    (endpointType === ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS || endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES) &&
    /(?:^|\/)gpt-/i.test(getRawModelId(model)) &&
    request.contextOwner !== 'caller' &&
    !request.conversation.singleShot &&
    request.conversation.topicId &&
    !existingCacheKey(bodyParams) &&
    !Object.values(effectiveProviderOptions).some((params) => params && existingCacheKey(params))
  ) {
    const identity = JSON.stringify([
      provider.id,
      model.id,
      request.conversation.id,
      request.conversation.clearContextMarkerId
    ])
    bodyParams = {
      ...bodyParams,
      prompt_cache_key: `denar-${createHash('sha256').update(identity).digest('hex').slice(0, 48)}`
    }
  }
  const effectiveBudgetTokens = resolveEffectiveThinkingBudget(
    effectiveProviderOptions,
    sdkConfig.providerOptionsKey,
    reasoning.budgetTokens
  )
  const maxOutputTokens = adjustMaxOutputTokensForReasoning(requestedMaxOutputTokens, endpointType, {
    budgetTokens: effectiveBudgetTokens
  })
  if (maxOutputTokens !== undefined) {
    standardParams = { ...standardParams, maxOutputTokens }
  } else if ('maxOutputTokens' in standardParams) {
    standardParams = { ...standardParams }
    delete standardParams.maxOutputTokens
  }

  const sanitized = stripUnsupportedModelParams(
    { standardParams, providerOptions: effectiveProviderOptions, bodyParams },
    model,
    provider
  )
  const chatCompletions = endpointType === ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS
  // The SDK adapter owns stream_options so raw parameters cannot restore it after repair.
  const customBodyParams = chatCompletions ? omit(sanitized.bodyParams, ['stream_options']) : sanitized.bodyParams
  // Capture only filtered body parameters; a fetch closure cannot be sanitized later.
  if (chatCompletions || Object.keys(customBodyParams).length > 0) {
    sdkConfig.providerSettings.fetch = createCustomParamsFetch(
      sdkConfig.providerSettings.fetch ?? globalThis.fetch,
      customBodyParams,
      chatCompletions,
      endpointType
    )
  }
  if (request.conversation.singleShot && isCodexProviderId(provider.id) && sdkConfig.providerSettings.fetch) {
    const fetch = sdkConfig.providerSettings.fetch
    sdkConfig.providerSettings.fetch = (input, init) => {
      const probeInit = { ...init, [CODEX_SKIP_WEBSOCKET]: true }
      return fetch(input, probeInit)
    }
  }
  const finalProviderOptions =
    chatCompletions && !resolveEndpointDialect(provider, endpointType).streamOptions
      ? withoutChatStreamUsage(sanitized.providerOptions)
      : sanitized.providerOptions
  const hasProviderOptions = Object.values(finalProviderOptions).some((ns) => Object.keys(ns ?? {}).length > 0)

  const { headers: callerHeaders, maxRetries } = request.requestOptions ?? {}
  const { id, clearContextMarkerId } = request.conversation
  const conversationId = clearContextMarkerId && isCodexProviderId(provider.id) ? `${id}:${clearContextMarkerId}` : id
  // A provider that keys on the conversation declared the header; the caller's own headers win.
  const headers = sdkConfig.conversationHeader
    ? mergeHeaders(buildConversationHeaders(sdkConfig.conversationHeader, conversationId), callerHeaders)
    : callerHeaders
  const toolCallLimit = resolveToolCallLimit(assistant)
  const baseStopWhen = createToolCallLimitStopCondition(toolCallLimit)
  const stopWhen =
    request.contextOwner === 'caller' ? undefined : composeStopWhen(baseStopWhen, contributions.stopConditions)
  const telemetry = buildTelemetry(scope)

  return {
    maxRetries: maxRetries ?? 0,
    ...(stopWhen && { stopWhen }),
    ...(headers && { headers }),
    ...(callOverrides?.toolChoice && { toolChoice: callOverrides.toolChoice }),
    ...(callOverrides?.activeTools && { activeTools: callOverrides.activeTools }),
    ...(callOverrides?.output && { output: callOverrides.output }),
    ...(hasProviderOptions && { providerOptions: finalProviderOptions }),
    ...(telemetry && { telemetry }),
    ...sanitized.standardParams,
    context: requestContext,
    repairToolCall:
      request.contextOwner === 'caller'
        ? undefined
        : createAiRepair({
            providerId: sdkConfig.providerId,
            providerSettings: sdkConfig.providerSettings,
            modelId: sdkConfig.modelId,
            headers,
            signal: scope.signal,
            retryInvalidOutput: maxRetries !== 0,
            getUsagePlugins: getRepairUsagePlugins
          })
  }
}

function resolveEffectiveThinkingBudget(
  providerOptions: ProviderOptions,
  providerOptionsKey: string,
  fallbackBudgetTokens: number | undefined
): number | undefined {
  const thinking = providerOptions[providerOptionsKey]?.thinking
  if (thinking === undefined) return fallbackBudgetTokens
  if (thinking === null || typeof thinking !== 'object' || Array.isArray(thinking)) return undefined

  const thinkingOptions = thinking as Record<string, unknown>
  return thinkingOptions.type === 'enabled' && typeof thinkingOptions.budgetTokens === 'number'
    ? thinkingOptions.budgetTokens
    : undefined
}

/**
 * Merge per-request `callOverrides` (highest precedence) onto base sampling params +
 * providerOptions. Sampling passes through `filterStandardParams` for model-capability
 * gating (e.g. topK dropped for Gemini 3.x / Claude 4.7); providerOptions merge
 * per-provider so other providers' keys aren't clobbered. Exported for unit testing.
 */
export function applyCallOverrides(
  base: { standardParams: Partial<Record<string, unknown>>; providerOptions: ProviderOptions },
  callOverrides: CallOverrides | undefined,
  model: Model
): { standardParams: Partial<Record<string, unknown>>; providerOptions: ProviderOptions } {
  if (!callOverrides) return base

  const sampling: Partial<Record<string, unknown>> = {}
  if (callOverrides.temperature !== undefined) sampling.temperature = callOverrides.temperature
  if (callOverrides.maxOutputTokens !== undefined) sampling.maxOutputTokens = callOverrides.maxOutputTokens
  if (callOverrides.topP !== undefined) sampling.topP = callOverrides.topP
  if (callOverrides.topK !== undefined) sampling.topK = callOverrides.topK
  if (callOverrides.stopSequences !== undefined) sampling.stopSequences = callOverrides.stopSequences
  if (callOverrides.presencePenalty !== undefined) sampling.presencePenalty = callOverrides.presencePenalty
  if (callOverrides.frequencyPenalty !== undefined) sampling.frequencyPenalty = callOverrides.frequencyPenalty
  if (callOverrides.seed !== undefined) sampling.seed = callOverrides.seed
  const standardParams = { ...base.standardParams, ...filterStandardParams(sampling, model) }

  let providerOptions = base.providerOptions
  if (callOverrides.providerOptions) {
    const merged: ProviderOptions = { ...providerOptions }
    for (const [pid, opts] of Object.entries(callOverrides.providerOptions)) {
      merged[pid] = { ...merged[pid], ...opts }
    }
    providerOptions = merged
  }
  return { standardParams, providerOptions }
}

/** Mirrors the AI SDK / `ToolLoopAgent` default step cap (`stepCountIs(20)`). Used as the fallback
 *  bound when a feature contributes a `stopWhen` but no assistant base supplies one — passing any
 *  explicit `stopWhen` otherwise suppresses the SDK default and leaves the tool loop uncapped. */
const SDK_DEFAULT_STEP_COUNT = 20

/**
 * OR the assistant's step cap with feature-contributed stop conditions. An explicit `stopWhen`
 * suppresses the loop's default `stepCountIs(20)`, so when a feature contributes a condition but no
 * assistant base supplies a cap, fall back to that default — otherwise an assistant-less tool loop
 * (e.g. a `chatId`-only steer-yield request) would run unbounded.
 */
export function composeStopWhen(
  baseStopWhen: StopCondition<ToolSet> | undefined,
  featureStopConditions: StopCondition<ToolSet>[]
): StopCondition<ToolSet> | StopCondition<ToolSet>[] | undefined {
  if (featureStopConditions.length === 0) return baseStopWhen
  const base = baseStopWhen ?? stepCountIs(SDK_DEFAULT_STEP_COUNT)
  return [base, ...featureStopConditions]
}

export function resolveToolCallLimit(assistant: Assistant | undefined): number {
  if (!assistant) return SDK_DEFAULT_STEP_COUNT

  const enableMaxToolCalls = assistant.settings?.enableMaxToolCalls ?? DEFAULT_ASSISTANT_SETTINGS.enableMaxToolCalls
  if (!enableMaxToolCalls) {
    return DEFAULT_ASSISTANT_SETTINGS.maxToolCalls
  }
  const raw = assistant.settings?.maxToolCalls
  const valid = raw !== undefined && raw >= MIN_TOOL_CALLS && raw <= MAX_TOOL_CALLS
  return valid ? raw : DEFAULT_ASSISTANT_SETTINGS.maxToolCalls
}
