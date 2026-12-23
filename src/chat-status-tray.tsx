import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useRef } from 'cordisx/react'
import { ChatQueueTray, createChatQueueHandlers } from './chat-queue-tray.js'
import { ContinuationBanner } from './continuation-banner.js'
import type { EditAsDraftResolutionAction, PendingEditAsDraftConflict } from './edit-as-draft.js'
import type { Copy } from './locales.js'
import { PendingTargetBar, type PendingTargetInfo } from './pending-target-bar.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Draft, Entry, Notebook } from './session.js'

export {
  isPlainAcceptedSendReceipt,
  shouldShowReceiptNotice,
  STALLED_ACCEPTED_RECEIPT_MS,
} from './chat-history-error.js'

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly book: Notebook
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly pendingTargetInfo?: PendingTargetInfo
  readonly running: boolean
  readonly canSteer?: boolean
  readonly canSubmitTurn?: boolean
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
  readonly onSteerQueued?: (entry: Entry) => void
  readonly onSendQueued?: (entry: Entry) => void
  readonly onEditQueued?: (id: string, nextText: string) => void
  readonly onRemoveQueued?: (id: string) => void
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
  canSteer = true,
  canSubmitTurn = true,
  busy,
  canRestoreStashedDraft,
  editDraftConflict,
  canUndoEditDraft = false,
  work,
  read,
  live,
  onResetPendingSelection,
  onDraftSync,
  onRestoreStashedDraft,
  onResolveEditDraftConflict,
  onUndoEditDraft,
  prepareQueuedSend,
  onSteerQueued,
  onSendQueued,
  onEditQueued,
  onRemoveQueued,
  onError,
  onContinuedSession,
}: Props) {
  const conflictFocusRef = useRef<HTMLButtonElement>(null)

  const conflictKey = editDraftConflict
    ? `${editDraftConflict.candidate.turnId}:${editDraftConflict.candidate.itemId}`
    : undefined
  useEffect(() => {
    if (!conflictKey) return
    const frame = requestAnimationFrame(() => conflictFocusRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [conflictKey])

  const receipt = book.data.receipt
  const continuation = book.data.continuation
  const fallbackQueueHandlers = createChatQueueHandlers({
    platform,
    book,
    work,
    read,
    live,
    prepareQueuedSend,
  })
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
      <ChatQueueTray
        t={t}
        queue={book.data.queue}
        running={running}
        canSteer={canSteer}
        canSubmitTurn={canSubmitTurn}
        disabled={busy || !!receipt || !!continuation}
        onSteerQueued={onSteerQueued ?? fallbackQueueHandlers.onSteerQueued}
        onSendQueued={onSendQueued ?? fallbackQueueHandlers.onSendQueued}
        onEditQueued={onEditQueued ?? fallbackQueueHandlers.onEditQueued}
        onRemoveQueued={onRemoveQueued ?? fallbackQueueHandlers.onRemoveQueued}
      />
    </>
  )
}
