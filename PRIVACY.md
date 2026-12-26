# Denar AI — privacy and data handling

Denar is an independent desktop AI client. This document describes the current preview's data pathways; it is not a guarantee about third-party services.

- Conversations, preferences and local memory are stored in the local profile by default. Keep the device and its backups protected.
- When using an external API model, Denar sends the information required for the request to the configured provider. Provider terms, retention, pricing, model behaviour and caching are separate from Denar.
- Web search, browser tools, MCP servers, plugins and agent tools may communicate with the services you configure. Review permissions and avoid granting tools access to sensitive data unnecessarily.
- Optional Google sign-in uses the system browser and Google OAuth. Drive app-data scope is used for recovery. Full profile snapshots are not independently end-to-end encrypted and may include sensitive profile data. Optional passphrase-encrypted conversation copies are separate and exclude attachments and certain other state. See [Google recovery details](docs/denar/GOOGLE-RECOVERY.md).
- The Windows updater connects to GitHub to check and retrieve Denar builds, verifies update files and keeps profile data separate from the application release.
- Diagnostic exports can include request, model or conversation details. Review them before sharing. Never share API keys, OAuth refresh credentials or private user information publicly.

For questions about the application, contact the repository owner. For third-party processing, consult the applicable provider's privacy information. For upstream historical policy, see the original project's repository, not as a statement of Denar's current practices.
