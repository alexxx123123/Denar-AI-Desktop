import { application } from '@application'
import type { cherryCloudRequestSchemas } from '@shared/ipc/schemas/cherryCloud'
import type { IpcHandlersFor } from '@shared/ipc/types'

async function disabled(): Promise<never> {
  throw new Error('Upstream account services are disabled in Denar AI')
}

export const cherryCloudHandlers: IpcHandlersFor<typeof cherryCloudRequestSchemas> = {
  'cherry_cloud.status.get': async () => application.get('CherryCloudService').getStatus(),
  'cherry_cloud.account_origin.get': async () => application.get('CherryCloudService').getAccountOrigin(),
  'cherry_cloud.login.start': disabled,
  'cherry_cloud.subscription.start': disabled,
  'cherry_cloud.amd_entry.open': disabled,
  'cherry_cloud.login.cancel': disabled,
  'cherry_cloud.session.revoke': disabled,
  'cherry_cloud.models.sync': disabled,
  'cherry_cloud.account.get': async () => {
    const service = application.get('CherryCloudService')
    await service.getStatus()
    return service.getAccountReceipt()
  },
  'cherry_cloud.account.refresh': disabled,
  'cherry_cloud.account_portal.open': disabled,
  'cherry_cloud.public_plans.get': disabled,
  'cherry_cloud.amd_status.get': disabled,
  'cherry_cloud.default_model.adopt': disabled,
  'cherry_cloud.notifications.active.get': async () => false
}
