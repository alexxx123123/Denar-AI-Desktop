import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { usePreference } from '@data/hooks/usePreference'
import { DoctorPopup } from '@renderer/components/doctor'
import { ModelSelector } from '@renderer/components/ModelSelector'
import { classifySmartTask } from '@shared/ai/denarSmartPolicy'
import type { UniqueModelId } from '@shared/data/types/model'
import { isNonChatModel } from '@shared/utils/model'

import { DenarDiagnostics } from './DenarDiagnostics'
import { DenarLocalSetup } from './DenarLocalSetup'
import { DenarStrataSetup } from './DenarStrataSetup'

export function SmartAutoSettings() {
  const { t } = useTranslation()
  const [routingCheck, setRoutingCheck] = useState<boolean | null>(null)
  const runRoutingCheck = () =>
    setRoutingCheck(
      [
        ['Hi!', 'greeting'],
        ['Calculate 2 + 3', 'simple'],
        ['Rewrite this professionally: Hello John', 'simple'],
        ['Build a Windows desktop app', 'complex'],
        ['Review your previous function for bugs', 'recovery'],
        ['What about the other one?', 'general']
      ].every(([text, expected]) => classifySmartTask([{ type: 'text', text }]) === expected) &&
        classifySmartTask([{ type: 'image' }]) === 'complex'
    )
  const [enabled, setEnabled] = usePreference('chat.smart_auto.enabled')
  const [localOnly, setLocalOnly] = usePreference('chat.local_only.enabled')
  const [economy, setEconomy] = usePreference('chat.smart_auto.economy_model_id')
  const [guard, setGuard] = usePreference('chat.smart_auto.enforce_daily_budget')
  const [budget] = usePreference('app.notification.daily_budget.tokens')
  const [naming, setNaming] = usePreference('topic.naming.enabled')
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-semibold">{t('denar.smart.title')}</h2>
        <Switch checked={enabled} onCheckedChange={(value) => void setEnabled(value)} />
      </div>
      <p className="text-sm text-muted-foreground">{t('denar.smart.description')}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">{t('denar.smart.local_only')}</span>
        <Switch checked={localOnly} onCheckedChange={(value) => void setLocalOnly(value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t('denar.smart.local_only_hint')}</p>
      <DenarLocalSetup />
      <DenarStrataSetup />
      <DenarDiagnostics />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">{t('denar.smart.economy')}</span>
        <ModelSelector
          multiple={false}
          selectionType="id"
          value={(economy ?? undefined) as UniqueModelId | undefined}
          noneOptionLabel={t('denar.smart.same_model')}
          onSelect={(id) => void setEconomy(id ?? null)}
          filter={(model) => !isNonChatModel(model)}
          trigger={
            <Button variant="outline" className="max-w-full truncate">
              {economy ?? t('denar.smart.same_model')}
            </Button>
          }
        />
      </div>
      <p className="text-xs text-muted-foreground">{t('denar.smart.economy_hint')}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">
          {t('denar.smart.budget')} ({budget.toLocaleString()})
        </span>
        <Switch checked={guard} onCheckedChange={(value) => void setGuard(value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t('denar.smart.budget_hint')}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">{t('denar.smart.ai_titles')}</span>
        <Switch checked={naming} onCheckedChange={(value) => void setNaming(value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t('denar.smart.ai_titles_hint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={runRoutingCheck}>
          {t('denar.smart.self_test')}
        </Button>
        <Button
          variant="outline"
          onClick={() => void DoctorPopup.show({ initialPanel: 'checks', settingsLayout: true })}>
          {t('denar.smart.doctor')}
        </Button>
      </div>
      {routingCheck !== null ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t(routingCheck ? 'denar.smart.self_test_pass' : 'denar.smart.self_test_fail')}
        </p>
      ) : null}
    </section>
  )
}
