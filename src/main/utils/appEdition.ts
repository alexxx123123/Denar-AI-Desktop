import type { AppEdition } from '@shared/types/appEdition'

export function getPackageEdition(): AppEdition {
  return 'global'
}

export function getApplicationId(): string {
  return 'com.denarai.desktop'
}

// The fork must never install an upstream Cherry Studio release.
export function allowsUpstreamDistribution(): boolean {
  return false
}
