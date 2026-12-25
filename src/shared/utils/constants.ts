export const KB = 1024
export const MB = 1024 * KB
export const GB = 1024 * MB

export const APP_NAME = 'Denar AI'
// Keep the upstream compatibility version for backup and database checks.
export const DENAR_RELEASE = '0.1.7'

/** Rebrand app text while preserving explicit upstream references and third-party product names. */
export function denarBrandText(key: string, value: string): string {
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
  return value
    .replaceAll('Cherry Studio', APP_NAME)
    .replaceAll('Cherry Assistant', 'Denar Assistant')
    .replaceAll('Cherry Support', 'Denar Support')
    .replaceAll('Cherry Doctor', 'Denar Doctor')
}
export const LATEST_PRIVACY_POLICY_VERSION = '20261126'
