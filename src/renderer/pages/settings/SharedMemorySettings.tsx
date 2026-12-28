import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { usePreference } from '@data/hooks/usePreference'
import { readDenarMemory } from '@shared/ai/denarMemory'

export function SharedMemorySettings() {
  const { t } = useTranslation()
  const [enabled, setEnabled] = usePreference('chat.shared_memory.enabled')
  const [autoCapture, setAutoCapture] = usePreference('chat.shared_memory.auto_capture')
  const [memory, setMemory] = usePreference('chat.shared_memory.text')
  const [itemsRaw, setItemsRaw] = usePreference('chat.shared_memory.items')
  const items = useMemo(() => readDenarMemory(itemsRaw), [itemsRaw])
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
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="font-medium text-sm">{t('denar.memory.auto_capture')}</h3>
          <p className="text-xs text-muted-foreground">{t('denar.memory.auto_capture_hint')}</p>
        </div>
        <Switch
          checked={enabled && autoCapture}
          disabled={!enabled}
          aria-label={t('denar.memory.auto_capture')}
          onCheckedChange={(value) => void setAutoCapture(value)}
        />
      </div>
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
      <div className="space-y-2 border-border border-t pt-3">
        <h3 className="font-medium text-sm">{t('denar.memory.saved_items')}</h3>
        <p className="text-xs text-muted-foreground">{t('denar.memory.capture_hint')}</p>
        {items.map((item, index) => (
          <div
            key={JSON.stringify(item)}
            className="flex items-start justify-between gap-3 rounded-md border border-border p-2">
            <div className="min-w-0">
              <p className="break-words text-sm">{item.text}</p>
              <p className="text-xs text-muted-foreground">
                {item.groupId ? t('denar.memory.project_scope') : t('denar.memory.profile_scope')}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void setItemsRaw(JSON.stringify(items.filter((_, i) => i !== index)))}>
              {t('denar.memory.forget')}
            </Button>
          </div>
        ))}
      </div>
    </section>
  )
}
