import { DENAR_ANDROID_BUILDS_URL } from '@shared/utils/constants'

// Preview builds are CI artifacts, not a published store APK. Never query upstream releases.
export async function getAndroidDownloadUrl(): Promise<string> {
  return DENAR_ANDROID_BUILDS_URL
}
