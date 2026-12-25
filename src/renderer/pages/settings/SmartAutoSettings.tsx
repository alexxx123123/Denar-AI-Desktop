import { useTranslation } from 'react-i18next'

import { Button, Switch } from '@cherrystudio/ui'
import { usePreference } from '@data/hooks/usePreference'
import { ModelSelector } from '@renderer/components/ModelSelector'
import type { UniqueModelId } from '@shared/data/types/model'
import { isNonChatModel } from '@shared/utils/model'

export function SmartAutoSettings() {
  const { t } = useTranslation()
  const [enabled, setEnabled] = usePreference('chat.smart_auto.enabled')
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
    </section>
  )
}
