import { arch } from 'node:os'
import path from 'node:path'

import { app, BrowserWindow } from 'electron'

import { application } from '@application'
import { loggerService } from '@logger'
import { isWin } from '@main/core/platform'
import { cacheCleanupService } from '@main/services/cacheCleanup'
import { requestDataReset } from '@main/services/dataReset'
import { desktopRegionService } from '@main/services/DesktopRegionService'
import { regionService } from '@main/services/RegionService'
import { inspectUserDataRelocationTarget, requestUserDataRelocation } from '@main/services/userDataRelocation'
import { isSameOrInside } from '@main/utils/file'
import { hasWritePermission, untildify } from '@main/utils/legacyFile'
import { getAndroidDownloadUrl } from '@main/utils/mobileAppDownload'
import { handleZoomFactor } from '@main/utils/zoom'
import { IpcError } from '@shared/ipc/errors/IpcError'
import type { appRequestSchemas } from '@shared/ipc/schemas/app'
import type { IpcHandlersFor } from '@shared/ipc/types'

export const appHandlers: IpcHandlersFor<typeof appRequestSchemas> = {
  'app.denar.google.firebase_check': async () =>
    (await import('@main/services/denar/googleDrive')).googleCheckFirebase(),
  'app.denar.google.status': async () => (await import('@main/services/denar/googleDrive')).googleStatus(),
  'app.denar.google.connect': async () => (await import('@main/services/denar/googleDrive')).googleConnect(),
  'app.denar.google.reconnect': async () => (await import('@main/services/denar/googleDrive')).googleConnect(true),
  'app.denar.google.refresh': async () => (await import('@main/services/denar/googleDrive')).googleRefreshConnection(),
  'app.denar.google.forget_client': async () => (await import('@main/services/denar/googleDrive')).googleForgetClient(),
  'app.denar.google.vault_backup': async () => (await import('@main/services/denar/googleDrive')).googleVaultBackup(),
  'app.denar.google.vault_restore': async () => (await import('@main/services/denar/googleDrive')).googleVaultRestore(),
  'app.denar.google.chat_unlock': async (value) =>
    (await import('@main/services/denar/googleDrive')).googleChatUnlock(value),
  'app.denar.google.chat_auto': async (value) =>
    (await import('@main/services/denar/googleDrive')).googleSetAutoChat(value),
  'app.denar.google.chat_auto_now': async () => (await import('@main/services/denar/googleDrive')).googleAutoChatNow(),
  'app.denar.google.chat_lock': async () => (await import('@main/services/denar/googleDrive')).googleChatLock(),
  'app.denar.google.chat_local': async () => (await import('@main/services/denar/googleDrive')).googleChatLocal(),
  'app.denar.google.chat_list': async () => (await import('@main/services/denar/googleDrive')).googleChatList(),
  'app.denar.google.chat_push': async (value) =>
    (await import('@main/services/denar/googleDrive')).googleChatPush(value),
  'app.denar.google.chat_pull': async (value) =>
    (await import('@main/services/denar/googleDrive')).googleChatPull(value),
  'app.denar.google.signout': async () => (await import('@main/services/denar/googleDrive')).googleSignOut(),
  'app.denar.google.list': async () => (await import('@main/services/denar/googleDrive')).googleSnapshots(),
  'app.denar.google.backup': async () => (await import('@main/services/denar/googleDrive')).googleBackup(),
  'app.denar.google.auto': async (enabled) => (await import('@main/services/denar/googleDrive')).googleSetAuto(enabled),
  'app.denar.google.restore': async (id) => (await import('@main/services/denar/googleDrive')).googleRestore(id),
  'app.denar.diagnostics.run': async (mode) =>
    (await import('@main/services/denar/systemDiagnostics')).runDenarDiagnostics(mode),
  'app.denar.local.inspect': async (folder) =>
    (await import('@main/services/denar/localOllamaSetup')).inspectLocalSetup(folder),
  'app.denar.local.choose_folder': async (engine) =>
    (await import('@main/services/denar/localEngineStorage')).chooseEngineFolder(engine),
  'app.denar.strata.inspect': async (folder) =>
    (await import('@main/services/denar/localStrataRuntime')).inspectStrata(folder),
  'app.denar.strata.setup': async (folder) =>
    (await import('@main/services/denar/localStrataRuntime')).setupStrata(folder),
  'app.denar.strata.cancel': async () => (await import('@main/services/denar/localStrataRuntime')).cancelStrataSetup(),
  'app.denar.local.setup': async (model) =>
    (await import('@main/services/denar/localOllamaSetup')).setupLocalOllama(model),
  'app.denar.local.progress': async () =>
    (await import('@main/services/denar/localOllamaSetup')).getLocalSetupProgress(),
  'app.denar.local.cancel': async () => (await import('@main/services/denar/localOllamaSetup')).cancelLocalSetup(),
  'app.denar.update': async () => (await import('@main/services/denar/prebuiltUpdate')).checkDenarUpdate(),
  'app.denar.update_progress': async () =>
    (await import('@main/services/denar/prebuiltUpdate')).getDenarUpdateProgress(),
  'app.denar.storage': async (clean) =>
    (await import('@main/services/denar/prebuiltUpdate')).denarReleaseStorage(clean),

  'app.quit_confirmation.ack': async ({ requestId }, { senderId }) =>
    application.get('RuntimeQuitConfirmationService').acknowledgePrompt(requestId, senderId),
  'app.quit_confirmation.respond': async ({ requestId, decision }, { senderId }) =>
    application.get('RuntimeQuitConfirmationService').respondPrompt(requestId, decision, senderId),
  'app.edition.get': async () => desktopRegionService.getEdition(),
  'app.mobile.get_android_download_url': async () => getAndroidDownloadUrl(await regionService.getCountry()),
  'app.get_info': async () => ({
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    appPath: application.getPath('app.root'),
    homePath: application.getPath('sys.home'),
    notesPath: application.getPath('feature.notes.data'),
    configPath: application.getPath('cherry.config'),
    appDataPath: application.getPath('app.userdata'),
    resourcesPath: application.getPath('app.root.resources'),
    logsPath: loggerService.getLogsDir(),
    arch: arch(),
    isPortable: isWin && 'PORTABLE_EXECUTABLE_DIR' in process.env,
    installPath: application.getPath('app.install')
  }),
  // The request face of userData relocation IPC: the running app validates a
  // target and persists the request here. The execution face (a relocation-only
  // launch) never starts IpcApiService — its progress window talks over bare
  // UserDataRelocationIpcChannels instead (services/userDataRelocation/window.ts).
  'app.user_data_relocation.inspect': async ({ path }) => inspectUserDataRelocationTarget(path),
  'app.user_data_relocation.request': async ({ path, copy }) => {
    if (!app.isPackaged) {
      throw new IpcError('USER_DATA_RELOCATION_UNAVAILABLE', 'userData relocation is available only in packaged builds')
    }
    requestUserDataRelocation(path, copy)
  },
  'app.cache_cleanup.inspect': async ({ groups }) => cacheCleanupService.inspect(groups),
  'app.cache_cleanup.run': async ({ groups }) => cacheCleanupService.run(groups),
  'app.relaunch': async () => application.relaunch(),
  'app.path.resolve': async (filePath) => path.resolve(untildify(filePath)),
  'app.path.is_inside': async ({ childPath, parentPath }) => isSameOrInside(childPath, parentPath),
  'app.path.has_write_permission': async (filePath) => hasWritePermission(filePath),
  'app.adjust_zoom': async ({ delta, reset = false }) => {
    handleZoomFactor(BrowserWindow.getAllWindows(), delta, reset)
    return application.get('PreferenceService').get('app.zoom_factor')
  },
  'app.data_reset.request': async () => requestDataReset(),
  'app.updater.check_for_update': async () => {
    await application.get('AppUpdaterService').checkForUpdates()
  },
  'app.updater.release_notes.get': async () => application.get('AppUpdaterService').getReleaseHistory(),
  'app.updater.upgrade_notes.get': async ({ targetVersion }) =>
    application.get('AppUpdaterService').getUpgradeReleaseNotes(targetVersion),
  'app.updater.quit_and_install': async () => {
    application.get('AppUpdaterService').quitAndInstall()
  }
}
