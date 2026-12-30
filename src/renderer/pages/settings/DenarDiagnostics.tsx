import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'
import { ipcApi } from '@renderer/ipc'
import type { DiagnosticsMode, DiagnosticsReport } from '@shared/ai/denarDiagnostics'

const colors = {
  pass: 'text-green-600 dark:text-green-400',
  warn: 'text-amber-600 dark:text-amber-400',
  fail: 'text-red-600 dark:text-red-400',
  skip: 'text-muted-foreground'
}

export function DenarDiagnostics() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [report, setReport] = useState<DiagnosticsReport>()
  const [busy, setBusy] = useState<DiagnosticsMode>()
  const [notice, setNotice] = useState('')
  const run = async (mode: DiagnosticsMode) => {
    setBusy(mode)
    setReport(undefined)
    setNotice('')
    try {
      setReport(await ipcApi.request('app.denar.diagnostics.run', mode))
    } catch {
      setNotice(t('denar.health.run_error'))
    } finally {
      setBusy(undefined)
    }
  }
  const summary =
    report &&
    ['pass', 'warn', 'fail', 'skip']
      .map((status) => {
        const key = 'denar.health.status.' + status
        return report.checks.filter((item) => item.status === status).length + ' ' + t(key)
      })
      .join(' · ')

  return (
    <section className="space-y-3 rounded-md border border-border p-3">
      <h3 className="font-medium">{t('denar.health.title')}</h3>
      <p className="text-xs text-muted-foreground">{t('denar.health.description')}</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!!busy} onClick={() => void run('offline')}>
          {t('denar.health.offline')}
        </Button>
        <Button variant="outline" disabled={!!busy} onClick={() => void run('local')}>
          {t('denar.health.local')}
        </Button>
        <Button variant="outline" disabled={!!busy} onClick={() => void navigate({ to: '/settings/provider' })}>
          {t('denar.health.cloud')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('denar.health.local_hint')}</p>
      {busy && (
        <p role="status" className="text-sm">
          {t(busy === 'local' ? 'denar.health.running_local' : 'denar.health.running')}
        </p>
      )}
      {report && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm font-medium">
              {summary} · {(report.elapsedMs / 1000).toFixed(1)}s · v{report.version}
            </p>
            <Button
              variant="outline"
              onClick={() =>
                void navigator.clipboard.writeText(JSON.stringify(report, null, 2)).then(
                  () => setNotice(t('denar.health.copied')),
                  () => setNotice(t('denar.health.copy_error'))
                )
              }>
              {t('denar.health.copy')}
            </Button>
          </div>
          {report.localModel && (
            <p className="text-xs text-muted-foreground">
              {t('denar.health.local_model')}: {report.localModel}
            </p>
          )}
          <div className="divide-y divide-border rounded-md border border-border px-3">
            {report.checks.map((item) => {
              const titleKey = 'denar.health.check.' + item.id
              const detailKey = 'denar.health.detail.' + item.detail
              const statusKey = 'denar.health.status.' + item.status
              return (
                <div key={item.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-medium">{t(titleKey)}</div>
                    <div className="text-xs text-muted-foreground">
                      {t(detailKey, { count: item.count, secondaryCount: item.secondaryCount })}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={'text-xs font-medium ' + colors[item.status]}>{t(statusKey)}</div>
                    <div className="text-xs text-muted-foreground">{item.elapsedMs} ms</div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
    </section>
  )
}
