// Denar-specific UI additions use English fallback independently of upstream locale catalogs.
export const denarStrings = {
  'denar.diagnostics.local': 'Saved on your device. Review the file before sharing it with anyone.',
  'denar.memory.title': 'Shared memory',
  'denar.memory.description':
    'Optional profile-wide memory for chats and agents. Saved locally and included in profile backups. Enabled memory is sent to the selected model, including agent tasks. Do not put passwords, API keys, or sensitive data here.',
  'denar.memory.placeholder': 'Add durable preferences, facts and instructions you want Denar to remember.',
  'denar.memory.save': 'Save memory',
  'denar.google.title': 'Google account & Drive recovery',
  'denar.google.description':
    'Sign in with Google to keep versioned Denar profile snapshots in your Google Drive. Recover on another device by signing into the same account with the same Denar OAuth client. This is backup and restore, not live chat merging.',
  'denar.google.setup':
    'On personal builds, download the Desktop app OAuth client JSON from your Google Cloud project with Drive API enabled, and select it during sign-in.',
  'denar.google.signin': 'Sign in with Google',
  'denar.google.credentials': 'Google Cloud credentials',
  'denar.google.signout': 'Sign out on this device',
  'denar.google.reset': 'Reset local sign-in',
  'denar.google.warning':
    'Snapshots include full local profile data and may contain API credentials, attachments and conversations. Google Drive account access protects this backup; it is not separately end-to-end encrypted. Keep your account secure. Each backup consumes Drive space.',
  'denar.google.backup': 'Back up now',
  'denar.google.list': 'Find snapshots',
  'denar.google.auto': 'Automatic backup every 6 hours (after first manual backup)',
  'denar.google.last': 'Last successful backup:',
  'denar.google.auto_failed': 'Automatic backup failed; Denar will retry. Last failure:',
  'denar.google.latest': 'Latest',
  'denar.google.recovery_hint':
    'Available snapshots from all devices using this Google account and Denar OAuth client. Restore replaces the local profile after creating a local safety backup; it does not merge chats.',
  'denar.google.restore': 'Restore',
  'denar.google.busy': 'Working… keep Denar open until it finishes.',
  'denar.google.error':
    'Google Drive operation failed. Check your OAuth configuration, account, connection, storage and whether Denar has active tasks. Existing data is preserved.',
  'denar.update.check': 'Check for updates',
  'denar.update.checking': 'Checking, waiting for GitHub and downloading…',
  'denar.update.current': 'You already have the newest verified build.',
  'denar.update.ready':
    'Update downloaded. Restart was postponed to protect ongoing work. Check for updates again when ready.',
  'denar.update.restarting': 'Verified update ready. Restarting Denar…',
  'denar.update.error':
    'The update could not be completed. Your current build is unchanged. If GitHub is still building, try again later.'
} as const
