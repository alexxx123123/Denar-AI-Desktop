import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { usePreference } from '@data/hooks/usePreference'

export function SharedMemorySettings() {
  const { t } = useTranslation()
  const [enabled, setEnabled] = usePreference('chat.shared_memory.enabled')
  const [memory, setMemory] = usePreference('chat.shared_memory.text')
  const [draft, setDraft] = useState(memory)
  const [saving, setSaving] = useState(false)
  useEffect(() => setDraft(memory), [memory])
  async function save() {
    setSaving(true)
    try {
      await setMemory(draft.trim())
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-semibold">{t('denar.memory.title')}</h2>
        <Switch checked={enabled} onCheckedChange={(value) => void setEnabled(value)} />
      </div>
      <p className="text-sm text-muted-foreground">{t('denar.memory.description')}</p>
      <textarea
        aria-label={t('denar.memory.title')}
        className="min-h-32 w-full rounded-md border border-border bg-background p-3 text-sm"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        maxLength={8000}
        placeholder={t('denar.memory.placeholder')}
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{draft.length}/8000</span>
        <Button disabled={saving || draft.trim() === memory} onClick={() => void save()}>
          {t('denar.memory.save')}
        </Button>
      </div>
    </section>
  )
}
