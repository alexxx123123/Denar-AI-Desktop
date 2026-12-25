/** A model name is not evidence of a reseller's price. Match the actual HTTPS host, never a display name. */
export function usesApikoEndpoint(configs: Record<string, { baseUrl?: string } | undefined> | undefined): boolean {
  return Object.values(configs ?? {}).some((config) => {
    try {
      const url = new URL(config?.baseUrl ?? '')
      return url.protocol === 'https:' && url.hostname === 'api.apiko.app'
    } catch {
      return false
    }
  })
}
