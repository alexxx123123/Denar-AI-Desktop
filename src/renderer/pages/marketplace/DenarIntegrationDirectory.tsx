import { ExternalLink, Plug, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'
import { useMcpRuntimeStatusMap } from '@renderer/hooks/useMcpRuntimeStatus'
import { useMcpServers } from '@renderer/hooks/useMcpServer'
import { openRoute } from '@renderer/services/mainWindowNavigation'
import { toast } from '@renderer/services/toast'
import { openExternalWebsite } from '@renderer/services/website'
import {
  createDenarIntegrationDraft,
  DENAR_INTEGRATIONS,
  type DenarIntegration,
  findDenarIntegrationServer
} from '@shared/ai/denarIntegrationCatalog'
import type { McpServer } from '@shared/data/types/mcpServer'

interface Props {
  query: string
  servers: readonly McpServer[]
  unavailable?: boolean
}

export function DenarIntegrationDirectory({ query, servers, unavailable }: Props) {
  const { t } = useTranslation()
  const { addMcpServer } = useMcpServers()
  const statuses = useMcpRuntimeStatusMap(servers)
  const pending = useRef(false)
  const [busy, setBusy] = useState<string>()
  const items = DENAR_INTEGRATIONS.filter((item) =>
    [item.name, t(item.descriptionKey)].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )
  if (items.length === 0) return null

  const configure = async (item: DenarIntegration) => {
    if (pending.current || unavailable) return
    const existing = findDenarIntegrationServer(item, servers)
    if (existing) {
      openRoute('/app/marketplace/mcp/' + encodeURIComponent(existing.id))
      return
    }
    const draft = createDenarIntegrationDraft(item.id)
    if (!draft) return
    pending.current = true
    setBusy(item.id)
    try {
      const server = await addMcpServer(draft)
      openRoute('/app/marketplace/mcp/' + encodeURIComponent(server.id))
    } catch {
      toast.error(t('denar.integrations.add_error'))
    } finally {
      pending.current = false
      setBusy(undefined)
    }
  }

  return (
    <section className="mb-6 space-y-3" aria-label={t('denar.integrations.title')}>
      <div>
        <h2 className="text-base font-medium">{t('denar.integrations.title')}</h2>
        <p className="mt-1 flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0" />
          {t('denar.integrations.security')}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
        {items.map((item) => {
          const existing = findDenarIntegrationServer(item, servers)
          const status = existing && statuses[existing.id]
          const statusLabel = !existing
            ? item.endpoint
              ? 'available'
              : 'guide_only'
            : !existing.isActive
              ? 'disabled'
              : !status?.lastCheckedAt
                ? 'enabled'
                : status.state === 'connected'
                  ? 'connected'
                  : status.state === 'connecting'
                    ? status.authorizing
                      ? 'authorizing'
                      : 'connecting'
                    : status.state === 'error'
                      ? status.authRequired
                        ? 'auth_required'
                        : 'connection_error'
                      : 'enabled'
          return (
            <article key={item.id} className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-3">
              <Plug className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-medium">{item.name}</h3>
                <p className="text-xs text-muted-foreground">{t(item.descriptionKey)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('denar.integrations.' + statusLabel)}</p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                {item.endpoint && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={unavailable || busy !== undefined}
                    loading={busy === item.id}
                    onClick={() => void configure(item)}>
                    {t(existing ? 'denar.integrations.manage' : 'denar.integrations.setup')}
                  </Button>
                )}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title={t('denar.integrations.documentation')}
                  aria-label={item.name + ': ' + t('denar.integrations.documentation')}
                  onClick={() => openExternalWebsite(item.documentation)}>
                  <ExternalLink className="size-4" />
                </Button>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
