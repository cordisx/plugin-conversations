import type { Context } from '@deepseek-ai/cordis'
import { Button } from 'cordisx/ui'
import type { Copy } from './locales.js'
import { type Draft, Notebook, type Ref } from './session.js'

type Props = {
  readonly t: Copy
  readonly error: string
  readonly pending: boolean
  readonly busy: boolean
  readonly documents: Context['documents']
  readonly getJournal: () => Notebook | undefined
  readonly refresh: () => Promise<unknown>
  readonly work: (run: () => Promise<unknown>) => Promise<void>
  readonly live: () => boolean
  readonly onRecoveredSession: (destination: Ref) => void
  readonly onRecoveredDraft: (draft: Draft) => void
  readonly onClearedPending: () => void
}

export function CreationNotices({
  t,
  error,
  pending,
  busy,
  documents,
  getJournal,
  refresh,
  work,
  live,
  onRecoveredSession,
  onRecoveredDraft,
  onClearedPending,
}: Props) {
  if (!error && !pending) return null
  return (
    <div className='cx-global-notices'>
      {error && <p className='cx-notice cx-notice-danger' role='alert'>{error}</p>}
      {pending && (
        <div className='cx-notice cx-notice-warn' role='status'>
          <span className='cx-notice-text'>{t('check.creation')}</span>
          <Button
            variant='secondary'
            disabled={busy}
            onClick={() =>
              void work(async () => {
                await refresh()
                const journalBook = getJournal()
                const receipt = journalBook?.data.receipt
                if (!journalBook || !receipt) return
                const destination = receipt.createdSession
                const confirmed = receipt.creationStatus === 'confirmed'
                if (destination) {
                  const dest = await Notebook.open(documents, destination)
                  await dest.change(d => {
                    if (!confirmed) d.creationUnverified = true
                    if (!confirmed) return
                    if (
                      (d.draft.text || d.draft.note)
                      && (d.draft.text !== receipt.draft.text || d.draft.note !== receipt.draft.note)
                    ) {
                      throw Error('existing.draft')
                    }
                    d.draft = receipt.draft
                  })
                }
                await journalBook.change(d => {
                  if (d.receipt?.id !== receipt.id) throw Error('receipt.conflict')
                  d.receipt = null
                  d.draft = destination && confirmed ? { text: '', note: '' } : receipt.draft
                })
                if (!live()) return
                if (destination && confirmed) {
                  onRecoveredSession(destination)
                } else if (receipt.draft.text || receipt.draft.note) {
                  onRecoveredDraft(receipt.draft)
                }
                onClearedPending()
              })}
          >
            {t('ack.creation')}
          </Button>
        </div>
      )}
    </div>
  )
}
