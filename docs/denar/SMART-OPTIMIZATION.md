# Denar AI 0.1.9 — Smart Chat, Projects and usage accuracy

- Default reasoning is classified locally (zero API requests); explicit effort, fast mode, premium service tiers and multi-model sends retain their settings.
- An optional same-provider greeting model is used only on new default-model, plain greetings without a custom assistant context or shared memory. Ongoing history stays with the selected model; no cross-provider disclosure or speculative retry is introduced.
- Standalone greetings can omit unnecessary tools and AI naming. Normal chat retains its existing tool capabilities. Dedicated Work/agent sessions remain separate; automatic agent launch or permission changes are intentionally not implemented.
- The optional recorded daily budget guard stops additional normal chat submits after the configured token threshold. It is not a hard dollar cap and does not stop in-flight, agent, or external work. Set in Profile → Smart Chat; change threshold in Notifications.
- Projects are the existing conversation groups, with renamed chat labels. No migrations, destructive changes, or hidden project-level context. Existing group operations and data remain intact.
- The APIKO endpoint must use manually entered pricing rather than model-name-derived catalog pricing. A provider-reported charge takes precedence over an estimate. Historical snapshots remain unchanged. Enter current context tier and cache pricing in provider/model settings and compare the invoice; a missing rate is not a zero charge.
- No paid live API test is run by CI. Windows packaging and incremental updater use the existing validated pipeline; no local toolchain is required on user devices.
