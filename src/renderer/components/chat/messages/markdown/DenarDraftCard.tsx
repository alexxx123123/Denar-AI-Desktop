import { Copy, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@cherrystudio/ui'

/** A local plain-text editor. Model-produced text is never executed or sent automatically. */
export function DenarDraftCard({ source }: { source: string }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(source)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draft)
      setCopyState('copied')
    } catch {
      setCopyState('error')
    }
  }
  return (
    <section className="my-3 overflow-hidden rounded-xl border border-border bg-card" data-testid="denar-draft-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <span className="text-sm font-semibold">{t('denar.draft.title')}</span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={source === draft}
            onClick={() => {
              setDraft(source)
              setCopyState('idle')
            }}>
            <RotateCcw className="size-3.5" />
            {t('denar.draft.reset')}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void copyDraft()}>
            <Copy className="size-3.5" />
            {t('denar.draft.copy')}
          </Button>
        </div>
      </div>
      <textarea
        aria-label={t('denar.draft.title')}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setCopyState('idle')
        }}
        rows={Math.min(18, Math.max(5, source.split('\n').length + 2))}
        className="block w-full resize-y bg-transparent px-4 py-3 text-sm leading-relaxed outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      />
      <div className="border-t border-border px-4 py-2 text-xs text-muted-foreground" role="status">
        {t(
          copyState === 'copied'
            ? 'denar.draft.copied'
            : copyState === 'error'
              ? 'denar.draft.copy_error'
              : 'denar.draft.local'
        )}
      </div>
    </section>
  )
}
