import type { cherryinRequestSchemas } from '@shared/ipc/schemas/cherryin'
import type { IpcHandlersFor } from '@shared/ipc/types'

async function disabled(): Promise<never> {
  throw new Error('Upstream account services are disabled in Denar AI')
}

export const cherryinHandlers: IpcHandlersFor<typeof cherryinRequestSchemas> = {
  'cherryin.sign_in': disabled,
  'cherryin.get_balance': disabled,
  'cherryin.logout': disabled
}
