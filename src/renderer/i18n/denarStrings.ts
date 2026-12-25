// Denar-specific UI additions use English fallback independently of upstream locale catalogs.
export const denarStrings = {
  'denar.project.new': 'New Project',
  'denar.smart.title': 'Smart Chat',
  'denar.smart.description':
    'One normal chat can use existing enabled tools for harder tasks. Local routing adjusts supported reasoning only when Default is selected; manual selections win. No AI request is made just to classify a prompt. Work remains available for dedicated agent sessions.',
  'denar.smart.economy': 'Optional greeting model',
  'denar.smart.same_model': 'Keep selected model',
  'denar.smart.economy_hint':
    'Only new simple greetings on the same provider can switch. Existing history, attachments and custom assistants stay with their selected model.',
  'denar.smart.budget': 'Stop new chats at daily token budget',
  'denar.smart.budget_hint':
    'Uses the token limit in notification settings and recorded usage. Not a hard provider spending cap; ongoing, agent and external calls are not blocked.',
  'denar.smart.ai_titles': 'AI-generated chat titles (extra API call)',
  'denar.smart.ai_titles_hint':
    'Turn off to keep local first-message titles without paying for a separate naming request.',
  'denar.billing.provider_reported': 'Provider reported',
  'denar.billing.rate_hint':
    'Estimated costs use these model rates, not your provider invoice. Enter the rates from your actual API provider and check its dashboard. Old records retain the original rate snapshot.',
  'denar.billing.apiko_hint':
    'APIKO: inherited model catalog rates are not used. Enter your APIKO input, output and cache rates below to enable local estimates. Check the provider’s current pricing and context tiers first.',
  'denar.mode.label': 'Conversation mode',
  'denar.mode.chat': 'Chat',
  'denar.mode.work': 'Work',
  'denar.mode.chat_hint': 'Normal chat — lower context overhead. Opens your chat history separately.',
  'denar.mode.work_hint': 'Agent work — tools and multi-step tasks. Opens your agent history separately.',
  'denar.context.explanation':
    'Context size includes instructions, tools, skills and conversation history. It is not your billed total. Open a reply’s token details for actual provider-reported input, cached and output tokens.',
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
  'denar.google.configured': 'Sign in with your Google account. Denar already has a desktop OAuth configuration.',
  'denar.google.forget': 'Forget imported OAuth configuration',
  'denar.google.refresh': 'Verify connection',
  'denar.google.verified': 'Google connection verified.',
  'denar.google.chat_title': 'Encrypted conversation sync',
  'denar.google.chat_description':
    'Send a selected active chat as an encrypted text copy. On another device, use the same Google account, OAuth client and sync passphrase. Imports are separate conversations; attachments, tools and settings are not included. This is manual versioned sync, not live merging.',
  'denar.google.chat_passphrase':
    'Your sync passphrase (at least 12 characters). Keep it safe; Denar cannot recover it.',
  'denar.google.chat_unlock': 'Unlock chat sync',
  'denar.google.chat_lock': 'Lock chat sync',
  'denar.google.chat_reload': 'Refresh conversations',
  'denar.google.chat_choose': 'Choose a recent local conversation',
  'denar.google.chat_push': 'Upload encrypted copy',
  'denar.google.chat_pull': 'Import copy',
  'denar.google.chat_last': 'Last successful chat sync:',
  'denar.google.chat_cloud': 'Cloud conversation versions',
  'denar.google.chat_empty': 'No encrypted copies found.',
  'denar.google.chat_uploaded': 'Encrypted copy verified and uploaded.',
  'denar.google.chat_imported': 'Conversation imported as a separate Google copy.',
  'denar.google.chat_existing': 'This version already exists. No duplicate or overwrite.',
  'denar.google.chat_cancelled': 'Operation cancelled.',
  'denar.google.full_backup': 'Full profile recovery',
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
