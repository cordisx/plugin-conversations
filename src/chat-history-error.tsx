import type { CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { type Notebook, observe, type Receipt, releaseReviewedReceipt } from './session.js'
import './chat-history-error.css'

export const STALLED_ACCEPTED_RECEIPT_MS = 8_000

export type HistoryNoticeTone = 'error' | 'warning' | 'info'

export type HistoryNoticeAction = {
  readonly label: string
  readonly onClick: () => void
  readonly disabled?: boolean
  readonly variant?: 'primary' | 'secondary'
}

export type ChatHistoryNoticeEntry = {
  readonly id: string
  readonly tone: HistoryNoticeTone
  readonly message: string
  readonly actions?: readonly HistoryNoticeAction[]
  readonly onDismiss?: () => void
  readonly dismissLabel?: string
}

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

export function resolveReceiptNoticeContent(input: {
  readonly t: Copy
  readonly receipt: Receipt
  readonly hasMemoryFiles: boolean
  readonly receiptTurnState?: CordisXSessionProjection['turns'][number]['state']
}): { readonly tone: HistoryNoticeTone; readonly message: string } {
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

export function buildChatHistoryNotices(input: {
  readonly t: Copy
  readonly error: string
  readonly receipt?: Receipt | null
  readonly stalledPlainReceiptId?: string
  readonly hasMemoryFiles?: boolean
  readonly receiptTurnState?: CordisXSessionProjection['turns'][number]['state']
  readonly creationUnverified?: boolean
  readonly unsupportedQuestion?: boolean
  readonly meshPeerOffline?: boolean
  readonly meshPeerName?: string
  readonly omittedImageCount?: number
  readonly busy?: boolean
  readonly onRefresh?: () => void
  readonly onReleaseReceipt?: (receiptId: string, isFileReceipt: boolean) => void
  readonly onDismissError?: () => void
  readonly onDismissOmittedImageNotice?: () => void
}): readonly ChatHistoryNoticeEntry[] {
  const {
    t,
    error,
    receipt,
    stalledPlainReceiptId,
    hasMemoryFiles = false,
    receiptTurnState,
    creationUnverified = false,
    unsupportedQuestion = false,
    meshPeerOffline = false,
    meshPeerName,
    omittedImageCount = 0,
    busy = false,
    onRefresh,
    onReleaseReceipt,
    onDismissError,
    onDismissOmittedImageNotice,
  } = input
  const entries: ChatHistoryNoticeEntry[] = []
  const dismissLabel = t('history.error.dismiss')

  if (receipt && shouldShowReceiptNotice(receipt, stalledPlainReceiptId)) {
    const content = resolveReceiptNoticeContent({
      t,
      receipt,
      hasMemoryFiles,
      receiptTurnState,
    })
    const isFileReceipt = receipt.withFiles === true
    const actions: HistoryNoticeAction[] = []
    if (onRefresh) {
      actions.push({
        label: t('history.error.refresh'),
        disabled: busy,
        variant: 'secondary',
        onClick: onRefresh,
      })
    }
    if (onReleaseReceipt) {
      actions.push({
        label: t('ack.input'),
        disabled: busy,
        variant: 'primary',
        onClick: () => onReleaseReceipt(receipt.id, isFileReceipt),
      })
    }
    entries.push({
      id: `receipt:${receipt.id}`,
      tone: content.tone,
      message: content.message,
      ...(actions.length > 0 ? { actions } : {}),
    })
  }

  if (creationUnverified) {
    entries.push({
      id: 'creation-unverified',
      tone: 'warning',
      message: t('unverified.session'),
      ...(onRefresh
        ? {
          actions: [
            {
              label: t('history.error.refresh'),
              disabled: busy,
              variant: 'secondary',
              onClick: onRefresh,
            },
          ],
        }
        : {}),
    })
  }

  if (meshPeerOffline) {
    entries.push({
      id: 'mesh-peer-offline',
      tone: 'warning',
      message: meshPeerName
        ? t('mesh.peer.offline.notice.named', { name: meshPeerName })
        : t('mesh.peer.offline.notice'),
    })
  }

  if (unsupportedQuestion) {
    entries.push({
      id: 'unsupported-question',
      tone: 'warning',
      message: t('question.native'),
    })
  }

  if (omittedImageCount > 0) {
    const suffix = omittedImageCount === 1
      ? t('message.images.one')
      : `${omittedImageCount} ${t('message.images.many')}`
    entries.push({
      id: `omitted-images:${omittedImageCount}`,
      tone: 'info',
      message: `${t('message.edit.draft.images.omitted')} (${suffix})`,
      ...(onDismissOmittedImageNotice ? { onDismiss: onDismissOmittedImageNotice, dismissLabel } : {}),
    })
  }

  const trimmedError = error.trim()
  if (trimmedError) {
    entries.push({
      id: `session-error:${trimmedError}`,
      tone: 'error',
      message: trimmedError,
      ...(onRefresh
        ? {
          actions: [
            {
              label: t('history.error.refresh'),
              disabled: busy,
              variant: 'secondary',
              onClick: onRefresh,
            },
          ],
        }
        : {}),
      ...(onDismissError ? { onDismiss: onDismissError, dismissLabel } : {}),
    })
  }

  return entries
}

export function useChatHistoryNotices(input: {
  readonly t: Copy
  readonly book?: Notebook
  readonly chat?: CordisXSessionProjection
  readonly displayedChat?: CordisXSessionProjection
  readonly streamActive?: boolean
  readonly error: string
  readonly unsupportedQuestion: boolean
  readonly meshPeerOffline?: boolean
  readonly meshPeerName?: string
  readonly omittedImageCount?: number
  readonly hasMemoryFiles: boolean
  readonly suppressDispatchingReceiptNotice?: boolean
  readonly busy: boolean
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
  readonly onDismissError: () => void
  readonly onDismissOmittedImageNotice?: () => void
  readonly onReleasedFileReceipt?: () => void
}): readonly ChatHistoryNoticeEntry[] {
  const receipt = input.book?.data.receipt
  const receiptTurnState = receipt?.turn
    ? input.chat?.turns.find(item => item.id === receipt.turn)?.state
    : undefined
  const plainSendAccepted = isPlainAcceptedSendReceipt(receipt)
  const receiptObservedInStream = Boolean(
    plainSendAccepted
      && receipt?.turn
      && input.displayedChat?.turns.some(item => item.id === receipt.turn),
  )
  const streamShowingNewTurn = Boolean(
    plainSendAccepted
      && input.streamActive
      && input.displayedChat
      && (() => {
        const prevIds = receipt?.previousTurns ? new Set(receipt.previousTurns) : undefined
        return input.displayedChat.turns.some(
          item => item.state === 'in-progress' && (!prevIds || !prevIds.has(item.id)),
        )
      })(),
  )
  const suppressStalledPlainNotice = Boolean(
    input.streamActive && (receiptObservedInStream || streamShowingNewTurn),
  )
  const [stalledPlainReceiptId, setStalledPlainReceiptId] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (!plainSendAccepted || !receipt?.id || suppressStalledPlainNotice) {
      setStalledPlainReceiptId(undefined)
      return
    }
    setStalledPlainReceiptId(undefined)
    const receiptId = receipt.id
    const timer = setTimeout(() => setStalledPlainReceiptId(receiptId), STALLED_ACCEPTED_RECEIPT_MS)
    return () => clearTimeout(timer)
  }, [plainSendAccepted, receipt?.id, suppressStalledPlainNotice])

  const handleRefresh = () => {
    void input.work(async () => {
      const projection = await input.read()
      if (input.live() && input.book) {
        await observe(input.book, projection)
      }
    })
  }

  const handleReleaseReceipt = (receiptId: string, isFileReceipt: boolean) => {
    if (!input.book) return
    const activeBook = input.book
    void input.work(async () => {
      await input.read()
      if (input.live()) {
        await releaseReviewedReceipt(activeBook, receiptId)
        if (isFileReceipt) input.onReleasedFileReceipt?.()
      }
    })
  }

  const isActiveDispatching = receipt?.state === 'dispatching' && input.busy === true
  const dispatchingTurnAlreadyVisible = Boolean(
    receipt?.state === 'dispatching'
      && input.displayedChat
      && (() => {
        const prevIds = receipt.previousTurns ? new Set(receipt.previousTurns) : undefined
        if (!prevIds) return false
        return input.displayedChat.turns.some(item => !prevIds.has(item.id))
      })(),
  )
  const effectiveReceipt = isActiveDispatching
      || dispatchingTurnAlreadyVisible
      || (receipt?.state === 'dispatching' && input.suppressDispatchingReceiptNotice === true)
    ? undefined
    : receipt

  return buildChatHistoryNotices({
    t: input.t,
    error: input.error,
    receipt: effectiveReceipt,
    stalledPlainReceiptId,
    hasMemoryFiles: input.hasMemoryFiles,
    receiptTurnState,
    creationUnverified: !!input.book?.data.creationUnverified,
    unsupportedQuestion: input.unsupportedQuestion,
    meshPeerOffline: input.meshPeerOffline,
    meshPeerName: input.meshPeerName,
    omittedImageCount: input.omittedImageCount,
    busy: input.busy,
    onRefresh: handleRefresh,
    onReleaseReceipt: input.book ? handleReleaseReceipt : undefined,
    onDismissError: input.onDismissError,
    onDismissOmittedImageNotice: input.onDismissOmittedImageNotice,
  })
}

export function historyNoticesSignature(entries: readonly ChatHistoryNoticeEntry[]): string {
  return entries.map(item => `${item.id}:${item.tone}:${item.message}`).join('|')
}

function HistoryNoticeIcon({ tone }: { readonly tone: HistoryNoticeTone }) {
  if (tone === 'error') {
    return (
      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='8' r='6.25' stroke='currentColor' strokeWidth='1.45' />
        <path d='M8 4.75V8.5' stroke='currentColor' strokeWidth='1.55' strokeLinecap='round' />
        <circle cx='8' cy='11.2' r='0.9' fill='currentColor' />
      </svg>
    )
  }
  if (tone === 'warning') {
    return (
      <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M7.14 2.72a1 1 0 0 1 1.72 0l5.2 8.95A1 1 0 0 1 13.2 13.2H2.8a1 1 0 0 1-.86-1.53l5.2-8.95Z'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinejoin='round'
        />
        <path d='M8 6.1V9.1' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
        <circle cx='8' cy='11.15' r='0.82' fill='currentColor' />
      </svg>
    )
  }
  return (
    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='6.25' stroke='currentColor' strokeWidth='1.45' />
      <path d='M8 7.3V11.1' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
      <circle cx='8' cy='5.1' r='0.85' fill='currentColor' />
    </svg>
  )
}

function HistoryDismissIcon() {
  return (
    <svg width='12' height='12' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 3L9 9M9 3L3 9'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function ChatHistoryErrorMessage({ entry }: { readonly entry: ChatHistoryNoticeEntry }) {
  const isError = entry.tone === 'error'
  return (
    <article
      className='cx-history-error'
      data-history-error-id={entry.id}
      data-tone={entry.tone}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
    >
      <span className='cx-history-error-icon' aria-hidden='true'>
        <HistoryNoticeIcon tone={entry.tone} />
      </span>
      <div className='cx-history-error-body'>
        <p className='cx-history-error-message'>{entry.message}</p>
        {entry.actions && entry.actions.length > 0 && (
          <div className='cx-history-error-actions'>
            {entry.actions.map((action, index) => (
              <button
                key={`${action.label}-${index}`}
                type='button'
                className='cx-history-error-btn'
                data-variant={action.variant ?? 'secondary'}
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {entry.onDismiss && (
        <button
          type='button'
          className='cx-history-error-dismiss'
          aria-label={entry.dismissLabel ?? 'Dismiss'}
          title={entry.dismissLabel ?? 'Dismiss'}
          onClick={entry.onDismiss}
        >
          <HistoryDismissIcon />
        </button>
      )}
    </article>
  )
}

export function ChatHistoryNoticeList({ entries }: { readonly entries: readonly ChatHistoryNoticeEntry[] }) {
  if (entries.length === 0) return null
  return (
    <div className='cx-history-error-list'>
      {entries.map(entry => <ChatHistoryErrorMessage key={entry.id} entry={entry} />)}
    </div>
  )
}
