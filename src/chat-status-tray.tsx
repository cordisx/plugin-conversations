import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import { ContinuationBanner } from './continuation-banner.js'
import type { EditAsDraftResolutionAction, PendingEditAsDraftConflict } from './edit-as-draft.js'
import type { Copy } from './locales.js'
import { PendingTargetBar, type PendingTargetInfo } from './pending-target-bar.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { dispatch, type Draft, type Notebook, type Receipt, releaseReviewedReceipt, removeQueued } from './session.js'
import { dismissToast, getToastsSnapshot, pushToast, type ToastTone } from './toast-notifications.js'

export const STALLED_ACCEPTED_RECEIPT_MS = 8_000
const RECEIPT_TOAST_DURATION_MS = 8_000

export function isPlainAcceptedSendReceipt(receipt: Receipt | null | undefined): receipt is Receipt {
  return !!(receipt && receipt.state === 'accepted' && receipt.action === 'send' && !receipt.withFiles)
}

export function shouldShowReceiptNotice(
  receipt: Receipt | null | undefined,
  stalledPlainReceiptId: string | undefined,
): boolean {
  if (!receipt) return false
  if (receipt.state === 'dispatching' || receipt.withFiles === true) return true
  if (receipt.action === 'steer' && receipt.state === 'accepted') return true
  return isPlainAcceptedSendReceipt(receipt) && stalledPlainReceiptId === receipt.id
}

function resolveReceiptToastContent(input: {
  readonly t: Copy
  readonly receipt: Receipt
  readonly hasMemoryFiles: boolean
  readonly receiptTurnState?: CordisXSessionProjection['turns'][number]['state']
}): { readonly tone: ToastTone; readonly message: string } {
  const { t, receipt, hasMemoryFiles, receiptTurnState } = input
  const uncertain = receipt.state === 'dispatching'
  const isFileReceipt = receipt.withFiles === true
  const steerPending = receipt.action === 'steer' && receipt.state === 'accepted'
  const isFailed = isFileReceipt && (receipt.turnOutcome === 'failed' || receiptTurnState === 'failed')

  const message = isFileReceipt
    ? (uncertain
      ? (hasMemoryFiles ? t('attach.uncertain') : t('attach.uncertain.reloaded'))
      : steerPending
      ? (receipt.turnOutcome === 'completed'
        ? t('attach.completed.reloaded')
        : receiptTurnState === 'failed'
        ? (hasMemoryFiles ? t('attach.turn.failed') : t('attach.turn.failed.reloaded'))
        : receipt.matchingInputSeen && receiptTurnState === 'in-progress'
        ? t('attach.steer.observed.running')
        : (hasMemoryFiles ? t('attach.steer.pending') : t('attach.steer.pending.reloaded')))
      : receipt.turnOutcome === 'failed'
      ? (hasMemoryFiles ? t('attach.turn.failed') : t('attach.turn.failed.reloaded'))
      : receipt.turnOutcome === 'completed'
      ? t('attach.completed.reloaded')
      : t('attach.accepted.pending'))
    : uncertain
    ? t('uncertain')
    : steerPending
    ? (receipt.matchingInputSeen ? t('matching.steer') : t('accepted.steer'))
    : t('accepted')

  return {
    tone: isFailed ? 'error' : 'warning',
    message,
  }
}

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly book: Notebook
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly pendingTargetInfo?: PendingTargetInfo
  readonly running: boolean
  readonly busy: boolean
  readonly canRestoreStashedDraft: boolean
  readonly editDraftConflict?: PendingEditAsDraftConflict
  readonly canUndoEditDraft?: boolean
  readonly omittedImageCount?: number
  readonly hasMemoryFiles?: boolean
  readonly receiptTurnState?: CordisXSessionProjection['turns'][number]['state']
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
  readonly onResetPendingSelection: () => void
  readonly onDraftSync: (draft: Draft) => void
  readonly onRestoreStashedDraft: () => void
  readonly onResolveEditDraftConflict?: (action: EditAsDraftResolutionAction) => void
  readonly onUndoEditDraft?: () => void
  readonly onDismissOmittedImageNotice?: () => void
  readonly onReleasedFileReceipt?: () => void
  readonly prepareQueuedSend?: (
    chat: CordisXSessionProjection,
    draft: Draft,
  ) => Promise<CordisXSessionProjection>
  readonly onError: (message: string) => void
  readonly onContinuedSession?: (destination: CordisXSessionProjection, notice?: string) => void
}

export function ChatStatusTray({
  t,
  platform,
  documents,
  book,
  runtimeTargets,
  pendingTargetInfo,
  running,
  busy,
  canRestoreStashedDraft,
  editDraftConflict,
  canUndoEditDraft = false,
  omittedImageCount,
  hasMemoryFiles = false,
  receiptTurnState,
  work,
  read,
  live,
  onResetPendingSelection,
  onDraftSync,
  onRestoreStashedDraft,
  onResolveEditDraftConflict,
  onUndoEditDraft,
  onDismissOmittedImageNotice,
  onReleasedFileReceipt,
  prepareQueuedSend,
  onError,
  onContinuedSession,
}: Props) {
  const conflictFocusRef = useRef<HTMLButtonElement>(null)
  const receiptToastIdRef = useRef<string | undefined>(undefined)
  const lastReceiptToastKeyRef = useRef<string>('')
  const omittedToastIdRef = useRef<string | undefined>(undefined)
  const lastOmittedCountRef = useRef<number>(0)

  const callbacksRef = useRef({
    work,
    read,
    live,
    book,
    onReleasedFileReceipt,
    onDismissOmittedImageNotice,
  })
  callbacksRef.current = {
    work,
    read,
    live,
    book,
    onReleasedFileReceipt,
    onDismissOmittedImageNotice,
  }

  const conflictKey = editDraftConflict
    ? `${editDraftConflict.candidate.turnId}:${editDraftConflict.candidate.itemId}`
    : undefined
  useEffect(() => {
    if (!conflictKey) return
    const frame = requestAnimationFrame(() => conflictFocusRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [conflictKey])

  const receipt = book.data.receipt
  const isFileReceipt = receipt?.withFiles === true
  const plainSendAccepted = isPlainAcceptedSendReceipt(receipt)
  const [stalledPlainReceiptId, setStalledPlainReceiptId] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (!plainSendAccepted || !receipt?.id) {
      setStalledPlainReceiptId(undefined)
      return
    }
    setStalledPlainReceiptId(undefined)
    const receiptId = receipt.id
    const timer = setTimeout(() => setStalledPlainReceiptId(receiptId), STALLED_ACCEPTED_RECEIPT_MS)
    return () => clearTimeout(timer)
  }, [plainSendAccepted, receipt?.id])
  const showReceiptNotice = shouldShowReceiptNotice(receipt, stalledPlainReceiptId)
  const receiptContent = showReceiptNotice && receipt
    ? resolveReceiptToastContent({ t, receipt, hasMemoryFiles, receiptTurnState })
    : undefined
  const receiptToastKey = showReceiptNotice && receipt && receiptContent
    ? `${receipt.id}:${receiptContent.tone}:${receiptContent.message}`
    : ''

  useEffect(() => {
    if (!showReceiptNotice || !receipt || !receiptContent) {
      if (receiptToastIdRef.current) {
        dismissToast(receiptToastIdRef.current)
        receiptToastIdRef.current = undefined
      }
      lastReceiptToastKeyRef.current = ''
      return
    }
    const stillVisible = receiptToastIdRef.current
      ? getToastsSnapshot().some(item => item.id === receiptToastIdRef.current)
      : false
    if (lastReceiptToastKeyRef.current === receiptToastKey && !stillVisible) return
    lastReceiptToastKeyRef.current = receiptToastKey
    const activeReceiptId = receipt.id
    const activeIsFile = isFileReceipt
    receiptToastIdRef.current = pushToast({
      tone: receiptContent.tone,
      message: receiptContent.message,
      dedupeKey: `chat-status:receipt:${activeReceiptId}`,
      durationMs: RECEIPT_TOAST_DURATION_MS,
      action: {
        label: t('ack.input'),
        disabled: busy,
        onClick: () => {
          const cb = callbacksRef.current
          void cb.work(async () => {
            await cb.read()
            if (cb.live()) {
              await releaseReviewedReceipt(cb.book, activeReceiptId)
              if (activeIsFile) cb.onReleasedFileReceipt?.()
            }
          })
        },
      },
    })
  }, [showReceiptNotice, receipt?.id, receiptToastKey, isFileReceipt, busy, t])

  useEffect(() => {
    const count = omittedImageCount ?? 0
    if (count <= 0) {
      if (omittedToastIdRef.current) {
        dismissToast(omittedToastIdRef.current)
        omittedToastIdRef.current = undefined
      }
      lastOmittedCountRef.current = 0
      return
    }
    if (lastOmittedCountRef.current === count) return
    if (omittedToastIdRef.current) dismissToast(omittedToastIdRef.current)
    lastOmittedCountRef.current = count
    const suffix = count === 1 ? t('message.images.one') : `${count} ${t('message.images.many')}`
    omittedToastIdRef.current = pushToast({
      tone: 'info',
      message: `${t('message.edit.draft.images.omitted')} (${suffix})`,
      dedupeKey: `chat-status:omitted-images:${count}`,
      onDismiss: () => callbacksRef.current.onDismissOmittedImageNotice?.(),
    })
  }, [omittedImageCount, t])

  useEffect(() => () => {
    if (receiptToastIdRef.current) dismissToast(receiptToastIdRef.current)
    if (omittedToastIdRef.current) dismissToast(omittedToastIdRef.current)
  }, [])

  const continuation = book.data.continuation
  const showStatusStack = !!(
    continuation
    || pendingTargetInfo
    || editDraftConflict
    || canRestoreStashedDraft
    || canUndoEditDraft
  )
  const conflictPreview = editDraftConflict
    ? (editDraftConflict.candidate.text.replace(/\s+/gu, ' ').trim().slice(0, 88)
      + (editDraftConflict.candidate.text.replace(/\s+/gu, ' ').trim().length > 88 ? '…' : ''))
    : undefined

  return (
    <>
      {showStatusStack && (
        <div className='cx-status-stack'>
          {pendingTargetInfo && !continuation && (
            <PendingTargetBar
              t={t}
              info={pendingTargetInfo}
              busy={busy}
              onReset={onResetPendingSelection}
            />
          )}
          {continuation && (
            <ContinuationBanner
              t={t}
              platform={platform}
              documents={documents}
              book={book}
              continuation={continuation}
              runtimeTargets={runtimeTargets}
              busy={busy}
              work={work}
              live={live}
              onDraftSync={onDraftSync}
              onError={onError}
              onContinuedSession={onContinuedSession}
            />
          )}
          {editDraftConflict && onResolveEditDraftConflict && (
            <div
              className='cx-draft-conflict'
              role='region'
              aria-label={t('message.edit.draft.conflict.label')}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  onResolveEditDraftConflict('cancel')
                }
              }}
            >
              <p className='cx-draft-conflict-text'>
                {editDraftConflict.stagedFileCount > 0
                  ? t('message.edit.draft.conflict.files')
                  : t('message.edit.draft.conflict.draft')}
              </p>
              {conflictPreview && <p className='cx-draft-conflict-preview'>“{conflictPreview}”</p>}
              <div className='cx-draft-conflict-actions'>
                <button
                  ref={conflictFocusRef}
                  type='button'
                  className='cx-msg-action-btn cx-msg-action-accent'
                  disabled={busy}
                  onClick={() => onResolveEditDraftConflict('append')}
                >
                  {editDraftConflict.stagedFileCount > 0
                    ? t('message.edit.draft.append.keep.files')
                    : t('message.edit.draft.append')}
                </button>
                {editDraftConflict.stagedFileCount > 0
                  ? (
                    <button
                      type='button'
                      className='cx-msg-action-btn'
                      disabled={busy}
                      onClick={() => onResolveEditDraftConflict('clear-files-and-load')}
                    >
                      {t('message.edit.draft.clear.files')}
                    </button>
                  )
                  : (
                    <button
                      type='button'
                      className='cx-msg-action-btn'
                      disabled={busy}
                      onClick={() => onResolveEditDraftConflict('replace-text')}
                    >
                      {t('message.edit.draft.replace')}
                    </button>
                  )}
                <button
                  type='button'
                  className='cx-msg-action-btn'
                  disabled={busy}
                  onClick={() => onResolveEditDraftConflict('cancel')}
                >
                  {t('cancel')}
                </button>
              </div>
            </div>
          )}
          {(canRestoreStashedDraft || canUndoEditDraft) && (
            <div className='cx-status-row'>
              {canUndoEditDraft && onUndoEditDraft && (
                <button
                  type='button'
                  className='cx-msg-action-btn'
                  disabled={busy}
                  onClick={onUndoEditDraft}
                >
                  {t('message.edit.draft.undo')}
                </button>
              )}
              {canRestoreStashedDraft && (
                <button
                  type='button'
                  className='cx-msg-action-btn'
                  disabled={busy}
                  onClick={onRestoreStashedDraft}
                >
                  {t('composer.recall.restore')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {book.data.queue.length > 0 && (
        <div className='cx-queue-tray'>
          <div className='cx-queue-header'>
            <span className='cx-sub-heading'>{t('queue.heading')}</span>
            <span className='cx-badge'>{book.data.queue.length}</span>
          </div>
          <div className='cx-queue-list'>
            {book.data.queue.map(q => (
              <div className='cx-chat-queued' key={q.id}>
                <div className='cx-queued-body'>
                  <span className='cx-queued-tag'>
                    {q.paused ? t('queue.paused') : t('queued')}
                  </span>
                  <span className='cx-queued-text'>{q.draft.text.slice(0, 80)}</span>
                </div>
                <div className='cx-queued-actions'>
                  {!running && book.data.queue[0]?.id === q.id && (
                    <Button
                      variant='secondary'
                      disabled={busy || !!receipt || !!continuation}
                      onClick={() =>
                        void work(async () => {
                          const c = await read()
                          if (live()) {
                            const prepared = prepareQueuedSend ? await prepareQueuedSend(c, q.draft) : c
                            if (live()) await dispatch(platform, book, prepared, q.draft, 'send', q, live)
                          }
                        })}
                    >
                      {t('send.first')}
                    </Button>
                  )}
                  <Button
                    variant='ghost'
                    disabled={busy || !!receipt || !!continuation}
                    onClick={() => void work(() => removeQueued(book, q.id))}
                  >
                    {t('remove')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
