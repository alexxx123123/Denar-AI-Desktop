# Denar AI 0.1.9 — Smart Chat, Projects and usage accuracy

- Default reasoning is classified locally (zero API requests); explicit effort, fast mode, premium service tiers and multi-model sends retain their settings.
- An optional same-provider greeting model is used only on new default-model, plain greetings without a custom assistant context or shared memory. Ongoing history stays with the selected model; no cross-provider disclosure or speculative retry is introduced.
- Standalone greetings can omit unnecessary tools and AI naming. Normal chat retains its existing tool capabilities. Dedicated Work/agent sessions remain separate; automatic agent launch or permission changes are intentionally not implemented.
- The optional recorded daily budget guard stops additional normal chat submits after the configured token threshold. It is not a hard dollar cap and does not stop in-flight, agent, or external work. Set in Profile → Smart Chat; change threshold in Notifications.
- Projects are the existing conversation groups, with renamed chat labels. No migrations, destructive changes, or hidden project-level context. Existing group operations and data remain intact.
- The APIKO endpoint must use manually entered pricing rather than model-name-derived catalog pricing. A provider-reported charge takes precedence over an estimate. Historical snapshots remain unchanged. Enter current context tier and cache pricing in provider/model settings and compare the invoice; a missing rate is not a zero charge.
- No paid live API test is run by CI. Windows packaging and incremental updater use the existing validated pipeline; no local toolchain is required on user devices.

## Denar AI 0.3.16 — Connected tool routing

- With Smart Auto enabled, assistant-less chats and assistants in Manual mode with no linked MCP servers can discover relevant enabled servers by name (or supported integration intent). Explicit manual bindings take precedence; Disabled always excludes MCP tools.
- Simple list/search requests select matching discovery tools plus identity helpers when available. Ambiguous requests on a matched server keep its catalog. This is local routing, with no extra model request. Unrecognized requests in unbound chats leave MCP tools unloaded.
- Existing server and per-tool permissions are unchanged. Automatic discovery does not imply automatic approval. The official GitHub preset remains read-only and uses its existing protected-token authentication.
- Saved protected GitHub header values are masked in the settings editor and configuration preview. Replace the masked line to change the credential; editing other headers preserves it.
