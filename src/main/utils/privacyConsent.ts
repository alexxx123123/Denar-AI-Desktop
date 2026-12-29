/**
 * Whether the user consented to data collection **under the current policy**.
 * Every uploader (analytics, crash reporting) must gate on this one predicate so
 * a policy bump revokes them all together.
 */
export function isDataCollectionConsented(_enabled: boolean, _policyVersion: string): boolean {
  void _enabled
  void _policyVersion
  return false // Denar never shares diagnostics with upstream.
}
