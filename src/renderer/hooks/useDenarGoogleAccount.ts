import { useEffect, useState } from 'react'

import { ipcApi } from '@renderer/ipc'

const readStatus = () => ipcApi.request('app.denar.google.status')
type Account = Awaited<ReturnType<typeof readStatus>>

// Share in-flight and completed profile reads across the sidebar and account menu.
// Only reuse identity fields for the same currently signed-in email.
const profiles = new Map<string, Promise<Account>>()
async function loadGoogleAccount(): Promise<Account> {
  const account = await readStatus()
  if (!account?.email) {
    profiles.clear()
    return account
  }
  if (account.name && account.avatar) return account
  let profile = profiles.get(account.email)
  if (!profile) {
    profile = ipcApi.request('app.denar.google.refresh').catch(() => account)
    profiles.set(account.email, profile)
  }
  const refreshed = await profile
  if (refreshed?.email !== account.email) return account
  return { ...account, name: refreshed.name || account.name, avatar: refreshed.avatar || account.avatar }
}

export function useDenarGoogleAccount() {
  const [account, setAccount] = useState<Account>()
  useEffect(() => {
    let active = true
    let generation = 0
    const refresh = () => {
      const sequence = ++generation
      void Promise.resolve()
        .then(loadGoogleAccount)
        .then((value) => {
          if (active && sequence === generation) setAccount(value)
        })
        .catch(() => undefined)
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('denar-google-account-changed', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
      window.removeEventListener('denar-google-account-changed', refresh)
    }
  }, [])
  return account
}
