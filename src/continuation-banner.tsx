import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { Button } from 'cordisx/ui'
import { reconcileConversationContinuation, releaseContinuationRecord } from './continuation.js'
import type { Copy } from './locales.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type ContinuationRecord, type Draft, type Notebook, outgoing, same } from './session.js'

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly book: Notebook
  readonly continuation: ContinuationRecord
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly busy: boolean
  readonly work: (fn: () => Promise<void>) => Promise<void>
  readonly live: () => boolean
  readonly onDraftSync: (draft: Draft) => void
  readonly onError: (message: string) => void
  readonly onContinuedSession?: (destination: CordisXSessionProjection, notice?: string) => void
}

export function formatContinuationDraftPreview(draft: Draft): string {
  if (draft.text.trim()) {
    try {
      return outgoing(draft)
    } catch {
      return draft.text
    }
  }
  return draft.note.trim()
}

export function resolveContinuationBannerNotice(continuation: ContinuationRecord, t: Copy): string {
  if (continuation.phase === 'send-failed') return t('continuation.send-failed')
  if (continuation.phase === 'destination-ready') {
    return t(
      continuation.errorCode === 'existing.draft'
        ? 'continuation.destination-draft-conflict'
        : continuation.errorCode === 'settings.unconfirmed'
        ? 'continuation.settings-unconfirmed'
        : 'continuation.ready',
    )
  }
  if (continuation.errorCode === 'permission-denied') return t('continuation.unknown.denied')
  return t('continuation.unknown')
}

export async function clearContinuationRecoveryLock(input: {
  readonly book: Notebook
  readonly operationId: string
  readonly onError: (message: string) => void
  readonly live: () => boolean
}): Promise<void> {
  await releaseContinuationRecord(input.book, input.operationId)
  if (input.live()) input.onError('')
}

export function ContinuationBanner({
  t,
  platform,
  documents,
  book,
  continuation,
  runtimeTargets,
  busy,
  work,
  live,
  onDraftSync,
  onError,
  onContinuedSession,
}: Props) {
  const isUnresolved = continuation.phase === 'starting'
    || continuation.phase === 'unknown'
    || continuation.phase === 'transferring'
  const draftPreview = formatContinuationDraftPreview(continuation.draft)
  const releaseLock = () =>
    void work(() =>
      clearContinuationRecoveryLock({
        book,
        operationId: continuation.operationId,
        onError,
        live,
      })
    )

  return (
    <div className='cx-notice cx-notice-warn cx-receipt-box' role='status'>
      <span className='cx-notice-text'>{resolveContinuationBannerNotice(continuation, t)}</span>
      <div className='cx-queued-actions'>
        {isUnresolved && (
          <>
            <Button
              variant='secondary'
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  const outcome = await reconcileConversationContinuation({
                    platform,
                    documents,
                    sourceBook: book,
                    runtimeTargets,
                    live,
                  })
                  if (!live()) return
                  onDraftSync(book.data.draft)
                  if (outcome?.status === 'rejected') {
                    onError(`${t('continuation.rejected')} (${outcome.code})`)
                  } else if (outcome?.status === 'destination-draft-conflict') {
                    onError(t('continuation.destination-draft-conflict'))
                  } else if (outcome?.status === 'settings-unconfirmed') {
                    onError(t('continuation.settings-unconfirmed'))
                  } else if (outcome?.status === 'unknown') {
                    onError(t('continuation.reconcile.unknown'))
                  }
                })}
            >
              {t('continuation.reconcile')}
            </Button>
            <Button variant='ghost' disabled={busy} onClick={releaseLock}>
              {t('continuation.clear-and-continue')}
            </Button>
          </>
        )}
        {continuation.destination
          && (continuation.phase === 'destination-ready' || continuation.phase === 'send-failed')
          && onContinuedSession && (
          <Button
            variant='secondary'
            disabled={busy}
            onClick={() =>
              void work(async () => {
                const destRef = continuation.destination!
                const res = await platform.tasks.read({ session: destRef })
                if (!res.ok) throw Error(res.error.code)
                if (!same(res.value.ref, destRef)) throw Error('wrong.ref')
                const notice = continuation.phase === 'send-failed'
                  ? t('continuation.send-failed')
                  : continuation.errorCode === 'existing.draft'
                  ? t('continuation.destination-draft-conflict')
                  : continuation.errorCode === 'settings.unconfirmed'
                  ? t('continuation.settings-unconfirmed')
                  : undefined
                await releaseContinuationRecord(book, continuation.operationId)
                if (live()) onContinuedSession(res.value, notice)
              })}
          >
            {t('continuation.open-destination')}
          </Button>
        )}
        {(continuation.phase === 'destination-ready' || continuation.phase === 'send-failed') && (
          <Button variant='ghost' disabled={busy} onClick={releaseLock}>
            {t('continuation.dismiss')}
          </Button>
        )}
      </div>
      {isUnresolved && draftPreview && (
        <details className='cx-inline-disclosure'>
          <summary className='cx-inline-summary'>{t('review.input')}</summary>
          <div className='cx-receipt-review'>
            <pre className='cx-chat-original cx-original-box'>{draftPreview}</pre>
            <Button variant='secondary' disabled={busy} onClick={releaseLock}>
              {t('ack.input')}
            </Button>
          </div>
        </details>
      )}
    </div>
  )
}
