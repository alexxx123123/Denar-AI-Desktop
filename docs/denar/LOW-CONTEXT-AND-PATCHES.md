# Denar AI V0.1.7: usage and patch-first builds

## Chat versus Work

Choose Chat for ordinary messages and Work for agent tools, files, scheduled tasks and multi-step jobs. The mode switch opens the corresponding existing conversation surface; it does not transfer or overwrite chats, change permissions, or automatically escalate to an agent. The independent conversation models remain intact. Both can use the selected API provider; normal chat has a smaller baseline context.

The Work context gauge is not a bill. It can include instructions, built-in tools, skill catalog entries, memory, workspace instructions, and conversation history. View the reply's token details for provider-reported usage; Pi Durable now retains the uncached input, cache-read input, cache-write input, output and reasoning breakdown across provider requests in that turn. These counts are not a price guarantee; provider pricing and cache behavior differ.

For stock Denar Assistant in an ordinary interactive system workspace (no custom prompt, MCP, knowledge scope, linked channel or headless/scheduled task), the first standalone greeting can omit tool schemas in OpenAI-compatible Chat Completions and Responses requests. All model/system instructions and message content are retained. Nontrivial requests, user attachments, tool history, forced tools, custom agents, other APIs, and continuation IDs use the unchanged full agent path. The next request gets the normal tool set. No new API classifier calls. The test compares identical synthetic request payloads with and without tool schemas; this is a byte-size proxy, not a measured billing reduction for the user's live API.

Stock built-in agent names and default avatars change without changing agent IDs, sessions, permissions, custom prompts or custom file avatars. Canonical capability roles and plugin identifiers and licence/attribution notices stay unchanged.

## Verified Windows updates

The portable launcher already reuses every unchanged file matching the new build's SHA-256 manifest. Windows packaging still produces a complete verified archive for new devices, invalid/missing prior versions and rollback. A changed app.asar and executable-integrity metadata cannot safely be replaced with unverified loose source code. Users do not install dependencies or compile anything.

CI now caches the compiled agent-runtime packages by exact tracked package/build-script tree and dependency/toolchain inputs. A miss or incomplete cache rebuilds those packages. Application and utility bundles are rebuilt with the latest source, full type checking and smoke tests remain, and the verified full ZIP and incremental patch are published. Native and Electron download caches are preserved. The first run primes the new cache; later eligible runs should skip runtime-package compilation. Actual timing and patch size are reported in the GitHub Actions run; savings cannot be confirmed until a subsequent cache hit and successful release.
