import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, ScrollArea, Switch } from '@cherrystudio/ui'
import { ipcApi } from '@renderer/ipc'
import { openExternalWebsite } from '@renderer/services/website'
import type { DenarFirebaseStatus } from '@shared/utils/denarFirebase'

type Status = {
  email: string | null
  auto: boolean
  lastBackup: string | null
  lastAutoFailure: string | null
  configured: boolean
  name: string | null
  avatar: string | null
  lastVerifiedAt: string | null
  chatUnlocked: boolean
  lastChatSync: string | null
  autoChat: boolean
  autoChatRunning: boolean
  autoChatLast: string | null
  autoChatError: boolean
  autoChatCounts: {
    uploaded: number
    received: number
    conflicts: number
    skipped: number
    scanned: number
    unchanged: number
    deferred: number
    cloudVersions: number
    remaining: boolean
  } | null
}
type LocalChat = { id: string; title: string }
type CloudChat = LocalChat & { createdTime: string; size: string; version: string }
type Snapshot = { id: string; name: string; createdTime: string; size: string }
export function GoogleSyncSettings() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<Status>({
    email: null,
    auto: false,
    lastBackup: null,
    lastAutoFailure: null,
    configured: false,
    name: null,
    avatar: null,
    lastVerifiedAt: null,
    chatUnlocked: false,
    lastChatSync: null,
    autoChat: false,
    autoChatRunning: false,
    autoChatLast: null,
    autoChatError: false,
    autoChatCounts: null
  })
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [firebaseResult, setFirebaseResult] = useState<{ email: string; result: DenarFirebaseStatus }>()
  const [passphrase, setPassphrase] = useState('')
  const [localChats, setLocalChats] = useState<LocalChat[]>([])
  const [cloudChats, setCloudChats] = useState<CloudChat[]>([])
  const [selectedChat, setSelectedChat] = useState('')
  const loadChats = async () => {
    setLocalChats(await ipcApi.request('app.denar.google.chat_local'))
    setCloudChats(await ipcApi.request('app.denar.google.chat_list'))
  }
  const clearChats = () => {
    setFirebaseResult(undefined)
    setPassphrase('')
    setLocalChats([])
    setCloudChats([])
    setSelectedChat('')
  }

  const [loaded, setLoaded] = useState(false)
  const refresh = async () => {
    const next = await ipcApi.request('app.denar.google.status')
    setStatus(next)
    setLoaded(true)
    window.dispatchEvent(new Event('denar-google-account-changed'))
  }
  useEffect(() => {
    void (async () => {
      const next = await ipcApi.request('app.denar.google.status')
      setStatus(next)
      setLoaded(true)
      if (next.email && !next.autoChatRunning) setSnapshots(await ipcApi.request('app.denar.google.list'))
      if (next.chatUnlocked && !next.autoChatRunning) await loadChats()
    })().catch(() => {
      setError(t('denar.google.error'))
      setLoaded(true)
    })
  }, [t])
  useEffect(() => {
    if (!status.email) return
    const timer = window.setInterval(() => {
      void ipcApi
        .request('app.denar.google.status')
        .then(setStatus)
        .catch(() => undefined)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [status.email])
  const blocked = busy || status.autoChatRunning
  async function run(operation: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await operation()
      await refresh()
    } catch (error) {
      setError(
        t('denar.google.error') +
          (error instanceof Error &&
          /^(Google request failed \(HTTP \d+\)|Google Drive permission was not granted|Google sign-in timed out|Google authorization denied|Secure credential storage is unavailable|Google session needs reauthorization|Google account changed|Incorrect sync passphrase|Use a sync passphrase|Unlock encrypted chat sync|Wait for the conversation|Conversation is too large|This conversation has no|Cloud conversation|Conversation not found|Encrypted conversation|API key backup|API keys changed)/.test(
            error.message
          )
            ? ' ' + error.message
            : '')
      )
    } finally {
      setBusy(false)
    }
  }
  const checkFirebase = () =>
    run(async () => {
      if (!status.email) return
      setFirebaseResult(undefined)
      const result = await ipcApi.request('app.denar.google.firebase_check')
      setFirebaseResult({ email: status.email, result })
    })
  const list = async () => setSnapshots(await ipcApi.request('app.denar.google.list'))
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h2 className="font-semibold">{t('denar.google.title')}</h2>
      <p className="text-sm text-muted-foreground">{t('denar.google.description')}</p>
      {!status.email ? (
        <>
          <p className="text-sm text-muted-foreground">
            {status.configured ? t('denar.google.configured') : t('denar.google.setup')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={blocked || !loaded}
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
            {status.configured && (
              <Button
                variant="ghost"
                disabled={blocked}
                onClick={() => void run(() => ipcApi.request('app.denar.google.forget_client'))}>
                {t('denar.google.forget')}
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={blocked}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.signout')
                  setSnapshots([])
                  clearChats()
                })
              }>
              {t('denar.google.reset')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {status.avatar && <img src={status.avatar} alt="" className="size-9 rounded-full" />}
              <div className="text-sm">
                {status.name && <div className="font-medium">{status.name}</div>}
                <div>{status.email}</div>
              </div>
            </div>
            <Button
              variant="ghost"
              disabled={blocked}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.refresh')
                  setNotice(t('denar.google.verified'))
                })
              }>
              {t('denar.google.refresh')}
            </Button>
            <Button
              variant="ghost"
              disabled={blocked}
              onClick={() =>
                void run(async () => {
                  const account = await ipcApi.request('app.denar.google.reconnect')
                  setStatus(account)
                  if (account.autoChat) await ipcApi.request('app.denar.google.chat_auto_now')
                  if (account.chatUnlocked) await loadChats()
                })
              }>
              {t('denar.google.reconnect')}
            </Button>
            <Button
              variant="outline"
              disabled={blocked}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.signout')
                  setSnapshots([])
                  clearChats()
                })
              }>
              {t('denar.google.signout')}
            </Button>
          </div>
          <div className="space-y-2 rounded-lg border border-border p-3">
            <h3 className="font-medium">{t('denar.google.firebase.title')}</h3>
            <p className="text-sm text-muted-foreground">{t('denar.google.firebase.description')}</p>
            <Button variant="outline" disabled={blocked} onClick={() => void checkFirebase()}>
              {t('denar.google.firebase.check')}
            </Button>
            {firebaseResult && firebaseResult.email === status.email && (
              <p role="status" className="text-sm text-muted-foreground">
                {t('denar.google.firebase.' + firebaseResult.result)}
              </p>
            )}
          </div>
          <div className="space-y-3 rounded-lg border border-border p-3">
            <h3 className="font-medium">{t('denar.google.chat_title')}</h3>
            <p className="text-sm text-muted-foreground">{t('denar.google.chat_description')}</p>
            {!status.chatUnlocked ? (
              <div className="space-y-2">
                <label className="block text-sm" htmlFor="denar-chat-passphrase">
                  {t('denar.google.chat_passphrase')}
                </label>
                <input
                  id="denar-chat-passphrase"
                  className="w-full rounded-md border border-border bg-background p-2 text-sm"
                  type="password"
                  autoComplete="new-password"
                  maxLength={256}
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                />
                <Button
                  disabled={blocked || passphrase.length < 12}
                  onClick={() =>
                    void run(async () => {
                      try {
                        await ipcApi.request('app.denar.google.chat_unlock', passphrase)
                        await refresh()
                        await ipcApi.request('app.denar.google.chat_auto', true)
                        if ((await ipcApi.request('app.denar.google.status')).autoChat)
                          await ipcApi.request('app.denar.google.chat_auto_now')
                        await loadChats()
                      } finally {
                        setPassphrase('')
                      }
                    })
                  }>
                  {t('denar.google.chat_unlock')}
                </Button>
              </div>
            ) : (
              <>
                <div className="space-y-2 rounded-md border border-border p-3">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="denar-chat-auto" className="text-sm font-medium">
                      {t('denar.google.chat_auto')}
                    </label>
                    <Switch
                      id="denar-chat-auto"
                      checked={status.autoChat}
                      disabled={blocked}
                      onCheckedChange={(enabled) =>
                        void run(async () => {
                          await ipcApi.request('app.denar.google.chat_auto', enabled)
                          if ((await ipcApi.request('app.denar.google.status')).autoChat) {
                            await ipcApi.request('app.denar.google.chat_auto_now')
                            await loadChats()
                          }
                        })
                      }
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">{t('denar.google.chat_auto_description')}</p>
                  {status.autoChat && (
                    <>
                      <Button
                        variant="outline"
                        disabled={blocked}
                        onClick={() =>
                          void run(async () => {
                            await ipcApi.request('app.denar.google.chat_auto_now')
                            await loadChats()
                          })
                        }>
                        {t('denar.google.chat_auto_now')}
                      </Button>
                      <p className="text-xs text-muted-foreground" role="status">
                        {status.autoChatRunning
                          ? t('denar.google.chat_auto_running')
                          : status.autoChatError
                            ? t('denar.google.chat_auto_error')
                            : status.autoChatLast
                              ? t('denar.google.chat_last') + ' ' + new Date(status.autoChatLast).toLocaleString()
                              : t('denar.google.chat_auto_waiting')}
                      </p>
                      {status.autoChatCounts && (
                        <p className="text-xs text-muted-foreground">
                          {t('denar.google.chat_auto_counts', status.autoChatCounts)}
                          {' · '}
                          {t('denar.google.chat_auto_inventory', status.autoChatCounts)}
                          {status.autoChatCounts.remaining ? ' · ' + t('denar.google.chat_auto_remaining') : ''}
                        </p>
                      )}
                    </>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={blocked} onClick={() => void run(loadChats)}>
                    {t('denar.google.chat_reload')}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={blocked}
                    onClick={() =>
                      void run(async () => {
                        await ipcApi.request('app.denar.google.chat_lock')
                        clearChats()
                      })
                    }>
                    {t('denar.google.chat_lock')}
                  </Button>
                </div>
                <div className="space-y-2 rounded-md border border-border p-3">
                  <h4 className="text-sm font-medium">{t('denar.google.vault_title')}</h4>
                  <p className="text-xs text-muted-foreground">{t('denar.google.vault_description')}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={blocked}
                      onClick={() =>
                        void run(async () => {
                          const result = await ipcApi.request('app.denar.google.vault_backup')
                          setNotice(t('denar.google.vault_' + result.status, result))
                        })
                      }>
                      {t('denar.google.vault_backup')}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={blocked}
                      onClick={() =>
                        void run(async () => {
                          const result = await ipcApi.request('app.denar.google.vault_restore')
                          setNotice(t('denar.google.vault_' + result.status, result))
                        })
                      }>
                      {t('denar.google.vault_restore')}
                    </Button>
                  </div>
                </div>
                <details>
                  <summary className="cursor-pointer text-sm">{t('denar.google.chat_manual')}</summary>
                  <label className="block text-sm" htmlFor="denar-local-chat">
                    {t('denar.google.chat_choose')}
                  </label>
                  <select
                    id="denar-local-chat"
                    className="w-full rounded-md border border-border bg-background p-2 text-sm"
                    disabled={blocked}
                    value={selectedChat}
                    onChange={(e) => setSelectedChat(e.target.value)}>
                    <option value="">{t('denar.google.chat_choose')}</option>
                    {localChats.map((chat) => (
                      <option key={chat.id} value={chat.id}>
                        {chat.title}
                      </option>
                    ))}
                  </select>
                  <Button
                    disabled={blocked || !selectedChat}
                    onClick={() =>
                      void run(async () => {
                        const result = await ipcApi.request('app.denar.google.chat_push', selectedChat)
                        setNotice(t('denar.google.chat_' + result))
                        await loadChats()
                      })
                    }>
                    {t('denar.google.chat_push')}
                  </Button>
                  {status.lastChatSync && (
                    <p className="text-xs text-muted-foreground">
                      {t('denar.google.chat_last')} {new Date(status.lastChatSync).toLocaleString()}
                    </p>
                  )}
                  <h4 className="text-sm font-medium">{t('denar.google.chat_cloud')}</h4>
                  {!cloudChats.length && (
                    <p className="text-sm text-muted-foreground">{t('denar.google.chat_empty')}</p>
                  )}
                  <ScrollArea className="max-h-40">
                    <div className="space-y-2">
                      {cloudChats.map((chat) => (
                        <div
                          key={chat.id}
                          className="flex items-center justify-between gap-2 border-t border-border pt-2">
                          <div className="min-w-0">
                            <div className="break-words text-sm">{chat.title}</div>
                            <div className="text-xs text-muted-foreground">
                              {new Date(chat.createdTime).toLocaleString()} · {chat.version}
                            </div>
                          </div>
                          <Button
                            variant="outline"
                            disabled={blocked}
                            onClick={() =>
                              void run(async () => {
                                const result = await ipcApi.request('app.denar.google.chat_pull', chat.id)
                                setNotice(t('denar.google.chat_' + result))
                                await loadChats()
                              })
                            }>
                            {t('denar.google.chat_pull')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </details>
              </>
            )}
          </div>
          <h3 className="font-medium">{t('denar.google.full_backup')}</h3>
          <p className="text-sm text-muted-foreground">{t('denar.google.warning')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={blocked}
              onClick={() =>
                void run(async () => {
                  await ipcApi.request('app.denar.google.backup')
                  await list()
                })
              }>
              {t('denar.google.backup')}
            </Button>
            <Button variant="outline" disabled={blocked} onClick={() => void run(list)}>
              {t('denar.google.list')}
            </Button>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">{t('denar.google.auto')}</span>
            <Switch
              aria-label={t('denar.google.auto')}
              checked={status.auto}
              disabled={blocked || !status.lastBackup}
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
                disabled={blocked}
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
      {notice && (
        <p role="status" className="text-sm">
          {notice}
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
