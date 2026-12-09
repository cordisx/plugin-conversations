import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform } from 'cordisx/contracts'
import { Button } from 'cordisx/ui'
import { reconcilePendingCreateFileMigration, resolveDraftFilesService } from './draft-files-client.js'
import type { Copy } from './locales.js'
import {
  type Draft,
  key,
  Notebook,
  type PendingCreateFileMigrationRecord,
  readPendingCreateFileMigrations,
  type Ref,
} from './session.js'

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly error: string
  readonly pending: boolean
  readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
  readonly busy: boolean
  readonly documents: Context['documents']
  readonly getJournal: () => Notebook | undefined
  readonly refresh: () => Promise<unknown>
  readonly work: (run: () => Promise<unknown>) => Promise<void>
  readonly live: () => boolean
  readonly onRecoveredSession: (destination: Ref) => void
  readonly onRecoveredDraft: (draft: Draft) => void
  readonly onClearedPending: () => void
  readonly onDetachMovedCreateFiles: (ids: readonly string[]) => void
  readonly onUpdatePendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
}

export function CreationNotices({
  t,
  platform,
  error,
  pending,
  pendingCreateMigrations,
  busy,
  documents,
  getJournal,
  refresh,
  work,
  live,
  onRecoveredSession,
  onRecoveredDraft,
  onClearedPending,
  onDetachMovedCreateFiles,
  onUpdatePendingCreateMigrations,
}: Props) {
  if (!error && !pending && pendingCreateMigrations.length === 0) return null
  const draftFilesSvc = resolveDraftFilesService(platform)
  return (
    <>
      {(error || pending) && (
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
      )}
      {pendingCreateMigrations.map((migration, idx) => (
        <div
          key={migration.operationId ?? `${key(migration.destination)}:${idx}`}
          className='cx-notice cx-notice-warn'
          role='status'
        >
          <span className='cx-notice-text'>{t('attach.accepted.reconcile')}</span>
          <button type='button' disabled={busy} onClick={() => onRecoveredSession(migration.destination)}>
            {t('continuation.open-destination')}
          </button>
          {draftFilesSvc && (
            <button
              type='button'
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  const book = getJournal()
                  if (!book) return
                  const res = await reconcilePendingCreateFileMigration({
                    draftFiles: draftFilesSvc,
                    journal: book,
                    migration,
                  })
                  if (!live()) return
                  if (res.movedIds.length > 0) onDetachMovedCreateFiles(res.movedIds)
                  onUpdatePendingCreateMigrations(readPendingCreateFileMigrations(book.data))
                })}
            >
              {t('refresh')}
            </button>
          )}
        </div>
      ))}
    </>
  )
}
