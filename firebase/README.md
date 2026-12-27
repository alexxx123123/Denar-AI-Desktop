# Denar cloud setup — phase 1 (connection only)

This release does not change the Drive sync/backup format or upload chats, settings,
files, API keys, or memory to Firestore. It verifies the Google/Firebase account
identity and creates, at most once, a private schema marker containing only `schema: 1`.
The existing Google Drive login and manual OAuth import remain available.

## One-time developer setup

1. In Firebase Console, add Firebase to the **existing Denar Google Cloud project**
   that owns the desktop OAuth client and current Drive appDataFolder. Do not create
   a replacement project or switch an existing user's client just to enable Firebase.
   Use Spark, no billing account, and no Cloud Functions or Cloud Storage.
2. Enable Google in Authentication > Sign-in method. Configure the support email,
   and ensure `localhost` is an authorized domain if the OAuth credential exchange
   requires it. Keep the existing Drive API enabled and check its OAuth consent
   screen publishing status. For production distribution, complete any applicable
   Google consent/verification requirements.
3. Create the default Firestore database in a region appropriate for your users.
   Choose production/locked mode. Review `firestore.rules`. It intentionally permits
   only an authenticated Google account's own connection marker, without updates,
   deletes, or collection listing. Deploy those rules only to the dedicated Denar
   database; if the project already has rules/data, review and integrate them
   without overwriting unrelated rules. Never use test-mode open rules.
4. Create a Firebase web app in that project and obtain its public client
   configuration. In the personal Desktop GitHub repository's Settings >
   Secrets and variables > Actions > Variables, add two **repository variables**:
   - `DENAR_FIREBASE_CONFIG_JSON`: JSON object with just `projectId` and `apiKey`.
   - `DENAR_GOOGLE_DESKTOP_OAUTH_JSON`: JSON object with just
     `installed: { client_id, client_secret, project_id }` from the Denar
     **Desktop app / installed application** OAuth client, not a web or service-account
     credential. The installed client identifier and its non-confidential client secret
     will be visible in distributed application files. Do not use a confidential
     client, AI provider key, OAuth session token, private key, or service-account file.
5. Trigger the Denar Windows workflow. The packaging script validates the public
   config allowlist and same project ID, and leaves both files empty when no variables
   are supplied. The release does not embed Actions secrets.
6. On a device using the same existing Google desktop client, open Settings >
   Profile > Google Drive sync > Firebase connection > Check Firebase connection.
   Confirm that the same Firebase UID is mapped to the verified Google subject and
   that the own marker is accessible. Test another account's marker is denied,
   and unauthenticated reads/writes and all payload writes are rejected using
   Firestore Rules Playground or the emulator before enabling application data sync.

## Release gates for subsequent sync

- Test native Android Google OAuth separately (registered application identity,
  signing certificate, Google account selection, Drive permission). Use the same
  Google Cloud/Firebase project; never ship a desktop client as an Android identity.
- Use explicit enrollment and a local backup before migrating unlocked old chats.
  Existing encrypted Drive backups must remain available. No silent replacement,
  credential export, or migration on first startup.
- Define a portable record schema (stable IDs, revisions, branches and tombstones)
  with local outbox, bounded batches, idempotency, and explicit conflicts. Test
  offline restart and interleaved writes. Don't mirror physical SQLite databases.
- Only introduce additional Firestore paths and rules after data/identity tests pass.
  Use a random per-account encrypted vault recovery design with separate key
  material in Drive, an immutable canonical pointer, explicit account-recovery
  consent, and a stronger independent passphrase/device-approval option.
- Verify provider endpoints before importing any credentials. Never overwrite
  working local provider state without preview, consent and rollback; never log keys.
- Keep both clients on their local databases and preserve the existing updater.
  No local native builds for Windows users and no paid Google services by default.

Official references: https://firebase.google.com/docs/reference/rest/auth/ and
https://firebase.google.com/docs/firestore/use-rest-api and
https://developers.google.com/identity/protocols/oauth2/native-app.
