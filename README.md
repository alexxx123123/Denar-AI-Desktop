<div align="center">
  <img src=".github/images/denar/mascot.webp" alt="Denar AI lynx mascot holding a teal mug" width="270" />
  <h1>Denar AI</h1>
  <p><strong>Intelligence without unnecessary costs.</strong></p>
  <p>Your AI. Your models. Your control.</p>
  <a href="https://github.com/alexxx123123/Denar-AI-Desktop/releases"><img alt="Download Windows preview" src="https://img.shields.io/badge/Download-Windows%20x64-00a8e8?style=for-the-badge&logo=windows&logoColor=white" /></a>
  <a href="LICENSE"><img alt="AGPL-3.0 licence" src="https://img.shields.io/badge/License-AGPL--3.0-f59e0b?style=for-the-badge" /></a>
  <a href="https://github.com/alexxx123123/Denar-AI-Desktop/actions/workflows/denar-windows-baseline.yml"><img alt="Windows build status" src="https://github.com/alexxx123123/Denar-AI-Desktop/actions/workflows/denar-windows-baseline.yml/badge.svg?branch=denar-dev" /></a>
</div>

Denar AI is an independent, open-source AI desktop workspace. Bring your own API key, choose your models and organise your conversations, projects and agents in one application. Denar focuses on reducing avoidable API usage while keeping you in control of your data and model choices.

## Get started

1. Open the [Windows releases](https://github.com/alexxx123123/Denar-AI-Desktop/releases) and choose the newest successful Denar preview.
2. Download **Denar-AI-Windows-x64.zip**, extract the entire archive into a folder and open `Denar AI.exe` (the executable in the extracted folder).
3. Add your API provider, API key and model in Settings. API usage is billed by your provider; the application itself does not include a paid model subscription.
4. Use **Settings → About → Check for updates** for subsequent versions. The portable updater verifies files, prefers incremental downloads where beneficial and falls back to a complete verified archive.

No installer, Git, Node.js or local dependency compilation is required. Windows x64 is the current tested distribution; other platforms are not promised by this preview.

## What Denar offers

| Capability | What it does |
| --- | --- |
| Chats & projects | Organise conversations and switch models within the workspace. |
| Smart Auto | Classifies supported requests locally, selects compatible reasoning and can avoid unnecessary tools or context. |
| Usage diagnostics | Shows recorded input, output, cache usage and estimated or provider-reported costs when available. |
| Agents & tools | Supports multi-step work, files, web research, knowledge bases and configured MCP servers. |
| Shared memory | Optional local profile memory; relevant context is used when configured. |
| Google Drive recovery | Optional profile snapshots and passphrase-encrypted conversation copies; not automatic full bidirectional sync. |
| Verified updates | An incremental-first portable Windows update pipeline, with full-build fallback. |
| Doctor & exports | Diagnostic tools and response-level usage exports to help investigate issues. |

Capabilities depend on the selected provider, model, host and permissions. A local routing decision can use zero API tokens; that does **not** make subsequent model inference free. Actual charges, cache behaviour and reasoning support vary by provider.

## Under development

- Automatic zero-inference handling of suitable deterministic tasks.
- On-demand local AI: loading and releasing models only when useful, with battery and gaming protection.
- Smarter local/cloud routing and hardware-aware acceleration.
- Android companion and improved cross-device continuity.
- Continued accuracy, token-efficiency, reliability and usability testing.

These are roadmap goals, not claims that every feature is already implemented.

## Documentation

- [Smart Chat and usage](docs/denar/SMART-OPTIMIZATION.md)
- [Context, token accounting and patch-first builds](docs/denar/LOW-CONTEXT-AND-PATCHES.md)
- [Verified incremental updates](docs/denar/INCREMENTAL-UPDATES.md)
- [Google sign-in, backup and conversation recovery](docs/denar/GOOGLE-RECOVERY.md)
- [Privacy and data handling](PRIVACY.md)
- [Contributing](CONTRIBUTING.md)

## Support Denar

If you find Denar useful, a GitHub star helps others discover the project. Contributions, reproducible bug reports and feedback are welcome. Please never include API keys, account tokens or private conversations in public reports.

## Licence & acknowledgements

Denar AI is a modified independent project based on [Cherry Studio](https://github.com/CherryHQ/cherry-studio), distributed under the [GNU Affero General Public License v3.0](LICENSE). The original contributors retain their copyright and attribution; third-party components retain their applicable licences. Denar is not affiliated with or endorsed by the upstream project. The corresponding source code and modifications are available in this repository.
