export const KB = 1024
export const MB = 1024 * KB
export const GB = 1024 * MB

export const APP_NAME = 'Denar AI'
// Keep the upstream compatibility version for backup and database checks.
export const DENAR_RELEASE = '0.3.10'

/** Rebrand app text while preserving explicit upstream references and third-party product names. */
export function denarBrandText(key: string, value: string): string {
  if (key === 'chat.message.token_details.model_throughput' && value === 'Model generation TPS')
    return 'Observed delivery TPS (estimate)'
  if (key === 'title.chat' && value === 'Chat') return 'Chats'
  if (key === 'title.work' && value === 'Work') return 'Agents'
  if (key === 'onboarding.welcome.other_provider' && value === 'Set up another provider')
    return 'Set up an API provider'
  if (
    /import|migration|legacy|upgrade|mobile|deviceConnections|privacy|licen[cs]e|copyright|source|marketplace|extension|subscription|cherry_cloud|cherryin/i.test(
      key
    )
  )
    return value
  if (key === 'agent.right_pane.info.context_usage' && value === 'Context usage')
    return 'Context usage (not billed tokens)'
  if (key.startsWith('chat.list.custom_groups.')) {
    if (value === 'Custom Groups') return 'Projects'
    if (value === 'Move to Group') return 'Move to Project'
    if (value === 'Remove from Group') return 'Remove from Project'
    if (value === 'Rename Group') return 'Rename Project'
    if (value === 'Delete Group') return 'Delete Project'
  }
  return value
    .replaceAll('Cherry Studio', APP_NAME)
    .replaceAll('Cherry Assistant', 'Denar Assistant')
    .replaceAll('Cherry Support', 'Denar Support')
    .replaceAll('Cherry Doctor', 'Denar Doctor')
}
export const LATEST_PRIVACY_POLICY_VERSION = '20261126'
