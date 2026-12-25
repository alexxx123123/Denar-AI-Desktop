import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { ipcApi } from '@renderer/ipc'
import { openExternalWebsite } from '@renderer/services/website'

type Status = { email: string | null; auto: boolean; lastBackup: string | null; lastAutoFailure: string | null }
type Snapshot = { id: string; name: string; createdTime: string; size: string }
export function GoogleSyncSettings() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<Status>({ email: null, auto: false, lastBackup: null, lastAutoFailure: null })
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const refresh = async () => {
    const next = await ipcApi.request('app.denar.google.status')
    setStatus(next)
    setLoaded(true)
  }
  useEffect(() => {
    void (async () => {
      const next = await ipcApi.request('app.denar.google.status')
      setStatus(next)
      setLoaded(true)
      if (next.email) setSnapshots(await ipcApi.request('app.denar.google.list'))
    })().catch(() => {
      setError(t('denar.google.error'))
      setLoaded(true)
    })
  }, [t])
  async function run(operation: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await operation()
      await refresh()
    } catch (error) {
      setError(
        t('denar.google.error') +
          (error instanceof Error &&
          /^(Google request failed \(HTTP \d+\)|Google Drive permission was not granted|Google sign-in timed out|Google authorization denied|Secure credential storage is unavailable)/.test(
            error.message
          )
            ? ' ' + error.message
            : '')
      )
    } finally {
      setBusy(false)
    }
  }
  const list = async () => setSnapshots(await ipcApi.request('app.denar.google.list'))
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h2 className="font-semibold">{t('denar.google.title')}</h2>
      <p className="text-sm text-muted-foreground">{t('denar.google.description')}</p>
      {!status.email ? (
        <>
          <p className="text-sm text-muted-foreground">{t('denar.google.setup')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || !loaded}
              onClick={() =>
                void run(async () => {
                  const connected = await ipcApi.request('app.denar.google.connect')
                  setStatus(connected)
                  await list()
                })
              }>
              {t('denar.google.signin')}
            </Button>
            <Button
              variant="outline"
              onClick={() => void openExternalWebsite('https://console.cloud.google.com/apis/credentials')}>
              {t('denar.google.credentials')}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.signout')
                  setSnapshots([])
                })
              }>
              {t('denar.google.reset')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{status.email}</span>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.signout')
                  setSnapshots([])
                })
              }>
              {t('denar.google.signout')}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">{t('denar.google.warning')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.backup')
                  await list()
                })
              }>
              {t('denar.google.backup')}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void run(list)}>
              {t('denar.google.list')}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">{t('denar.google.auto')}</span>
            <Switch
              aria-label={t('denar.google.auto')}
              checked={status.auto}
              disabled={busy || !status.lastBackup}
              onCheckedChange={(value) => void run(() => ipcApi.request('app.denar.google.auto', value))}
            />
          </div>
          {status.lastBackup && (
            <p className="text-sm text-muted-foreground">
              {t('denar.google.last')} {new Date(status.lastBackup).toLocaleString()}
            </p>
          )}
          {status.lastAutoFailure && (
            <p role="status" className="text-sm text-destructive">
              {t('denar.google.auto_failed')} {new Date(status.lastAutoFailure).toLocaleString()}
            </p>
          )}
          {snapshots.length > 0 && <p className="text-sm text-muted-foreground">{t('denar.google.recovery_hint')}</p>}
          {snapshots.map((snapshot, index) => (
            <div key={snapshot.id} className="flex items-center justify-between gap-2 border-t border-border pt-2">
              <span className="text-sm">
                {index === 0 && <strong>{t('denar.google.latest')} · </strong>}
                {new Date(snapshot.createdTime).toLocaleString()} · {(Number(snapshot.size) / 1024 ** 2).toFixed(1)} MB
              </span>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void run(() => ipcApi.request('app.denar.google.restore', snapshot.id))}>
                {t('denar.google.restore')}
              </Button>
            </div>
          ))}
        </>
      )}
      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('denar.google.busy')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
