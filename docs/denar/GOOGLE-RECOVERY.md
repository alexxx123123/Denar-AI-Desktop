# Denar AI V0.1.5 — Google sign-in and recovery (preview)
 
Native Google OAuth uses the system browser, a loopback callback on 127.0.0.1, a random state and PKCE. OAuth refresh credentials are stored using Electron safeStorage in a per-profile root file outside the backup resources. The app requests email and the Drive app-data scope, not broad access to Drive. It does not need a Denar server.

## One-time Google Cloud registration

1. Create a Google Cloud project named Denar AI and enable Google Drive API.
2. Configure Google Auth Platform branding, audience and the requested email and Drive app-data scopes. In testing, add the Google account as a test user; testing OAuth refresh tokens may expire after seven days. Configure production publishing as appropriate for your personal app.
3. Create a Desktop app OAuth client and download its JSON. Use the **same client** on every device. Never use a web OAuth client, and never share your Google password or your access/refresh tokens.
4. In Denar, open Settings > Profile > Google account & Drive recovery > Sign in with Google and choose the downloaded desktop OAuth JSON, then approve the permission in the browser.
5. To avoid importing JSON on each new device, the repository owner can add an Actions secret named DENAR_GOOGLE_DESKTOP_OAUTH_JSON containing the desktop client configuration JSON. Re-run the Windows workflow. The CI packages only the desktop OAuth client identifier and desktop client shared secret, which is a public-client configuration and is inspectable in the public archive. Do not use confidential server credentials. No personal login tokens should ever be stored in GitHub.

## Backup and recovery

Use Back up now with a conscious review of the data warning. The existing consistent backup engine creates a full versioned profile ZIP. Google Drive verifies the uploaded size and MD5; restoring verifies the downloaded size and checksum before using the existing journaled restore engine. Restore requires explicit confirmation because it replaces the current profile. V0.1.5 writes a full local safety backup to the profile denar-recovery directory before staging a verified restore; a failed safety backup prevents restoration. Snapshots remain separate and are never merged or silently removed.

Automatic backup makes a new snapshot every six hours after a successful manual backup, while Denar is open; it is opt-in. Active tasks can prevent snapshots, in which case the next interval retries. Old snapshots consume Drive storage. Disable auto backup if storage is constrained. OAuth credentials are not cloud-synced. API providers and machine-specific credentials may require reauthorization.

Google Drive protects access, but the full backup is not separately end-to-end encrypted. Backups can contain chats, attachments, preferences, API credentials and other local data. Use only a Google account you control and do not enable this for restricted work data without authorization.

This is snapshot recovery, not real-time bidirectional synchronization or Android support. Signing into Google does not automatically overwrite existing local data. Snapshots are discovered when the Google settings page opens (all result pages, newest first), and the latest is labelled. Select the desired snapshot and confirm restoration. Signing out removes only local credentials so it does not revoke other devices; revoke access in Google Account settings if desired. No live SQLite file is ever shared between devices.

## Updating

Settings > About > Check for updates fetches a successful Windows x64 portable build from Denar's own GitHub workflow/public release, verifies SHA-256 and size, and extracts it into a separate cached directory. The updater prefers verified incremental patches, falls back to full ZIPs and restarts gracefully. The current executable and data are not overwritten. V0.1.5 recognises the running build commit and records in-app launcher and restart diagnostics.

## V0.1.6 encrypted conversation copies

The desktop OAuth configuration is remembered using OS-protected local storage. Sign-out removes the login and conversation key but retains that client configuration so the next login need not select JSON again. A fresh device needs the bundled client or the original JSON; use the same OAuth client across devices. Verify connection can refresh the account name/photo when the provider grants the profile scope (older sessions may need reconnecting).

For manual chat sync, choose a strong, unique passphrase (at least 12 characters) and enter it on each device. Denar derives a key with scrypt and stores the derived key locally under OS protection until locked or signed out. Google Drive app-data holds authenticated AES-256-GCM encrypted text and titles, with keyed opaque version names. Do not lose the passphrase: it cannot be reset for existing copies. If two devices simultaneously initialize different passphrases, or metadata is damaged, sync stops rather than silently overwriting. Keep one consistent passphrase. The list displays up to 200 recent local chats and up to 5,000 cloud records; sync stops if the cloud listing is incomplete.

Upload copies the selected active conversation path, visible user/assistant text only. Attachments, alternate branches, reasoning/tool parts, model configuration, memory and settings are excluded. Re-uploading unchanged content avoids duplicate versions; edits produce separate immutable versions. Import creates a separate conversation, with repeated imports idempotent even if the prior copy is in trash. No automatic merge, deletion, background chat upload or overwriting occurs. Full profile snapshot backups remain separate and are **not** end-to-end encrypted. They still require explicit approval and can include sensitive profile data.
