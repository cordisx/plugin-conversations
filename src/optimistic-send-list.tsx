import { Icon } from 'cordisx/ui'
import { ChatHistoryErrorMessage, type ChatHistoryNoticeEntry, type HistoryNoticeAction } from './chat-history-error.js'
import { CollapsibleUserBubble } from './collapsible-user-bubble.js'
import type { Copy } from './locales.js'
import { MessageContent } from './message-content.js'
import { isContinueInterruptedEnvelope, isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import { MessageEnvelopeNoticeRow } from './message-envelope-ui.js'
import type { FullscreenMessagePayload } from './message-fullscreen-modal.js'
import {
  hasOptimisticSendVolatileFiles,
  type OptimisticSendEntry,
  type OptimisticSendImagePreview,
} from './optimistic-sends-store.js'
import { type UserMessageImageDescriptor, UserMessageImages } from './user-message-images.js'
import './optimistic-send.css'

export type OptimisticSendActions = {
  readonly onRetry: (entryId: string) => void
  readonly onEdit: (entryId: string) => void
  readonly onReconcile: (entryId: string) => void
  readonly onDiscard: (entryId: string) => void
}

type OptimisticEntryRecoveryState = {
  readonly volatileLost: boolean
  readonly hasResendablePayload: boolean
  readonly baseMessage: string
}

function resolveOptimisticEntryRecoveryState(
  entry: OptimisticSendEntry,
  t: Copy,
): OptimisticEntryRecoveryState {
  const volatileLost = Boolean(entry.snapshot.hadVolatileLegacyFiles && !hasOptimisticSendVolatileFiles(entry.id))
  const hasResendablePayload = Boolean(
    entry.composedText.trim()
      || entry.snapshot.stagedAttachments.length > 0
      || (entry.snapshot.fileReferencesPayload?.length ?? 0) > 0
      || !volatileLost,
  )
  const baseMessage = entry.errorMessage?.trim()
    || (entry.status === 'uncertain' ? t('optimistic.send.uncertain') : t('optimistic.send.failed'))
  return { volatileLost, hasResendablePayload, baseMessage }
}

function toImageDescriptors(previews: readonly OptimisticSendImagePreview[]): readonly UserMessageImageDescriptor[] {
  return previews.map(preview => ({
    id: preview.id,
    alt: preview.alt,
    ...(preview.directSrc ? { directSrc: preview.directSrc } : {}),
    ...(preview.stagedId ? { bridgeRequest: { stagedId: preview.stagedId } } : {}),
  }))
}

function FailedAlertIcon() {
  return (
    <svg
      className='cx-optimistic-send-side-icon'
      viewBox='0 0 16 16'
      fill='none'
      aria-hidden='true'
    >
      <circle cx='8' cy='8' r='6.25' stroke='currentColor' strokeWidth='1.5' />
      <path d='M8 4.75V8.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
      <circle cx='8' cy='11.2' r='0.9' fill='currentColor' />
    </svg>
  )
}

function UncertainAlertIcon() {
  return (
    <svg
      className='cx-optimistic-send-side-icon'
      viewBox='0 0 16 16'
      fill='none'
      aria-hidden='true'
    >
      <circle cx='8' cy='8' r='6.25' stroke='currentColor' strokeWidth='1.5' />
      <path
        d='M6.35 6.25a1.65 1.65 0 1 1 2.75 1.23c-.56.5-1.1.82-1.1 1.52v.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <circle cx='8' cy='11.35' r='0.85' fill='currentColor' />
    </svg>
  )
}

function renderSideIndicator(input: {
  readonly entry: OptimisticSendEntry
  readonly recovery: OptimisticEntryRecoveryState
  readonly t: Copy
  readonly busy: boolean
  readonly actions?: OptimisticSendActions
}) {
  const { entry, recovery, t, busy, actions } = input
  if (entry.status === 'sending' && entry.retrying === true) {
    return (
      <span className='cx-optimistic-send-side' data-status='retrying' role='status' aria-live='polite'>
        <span className='cx-optimistic-send-spinner' aria-hidden='true' />
        <span className='cx-optimistic-send-side-label'>{t('optimistic.send.retrying')}</span>
      </span>
    )
  }

  if (entry.status === 'failed') {
    const label = t('optimistic.send.action.retry')
    if (actions) {
      return (
        <button
          type='button'
          className='cx-optimistic-send-side cx-optimistic-send-side-btn'
          data-status='failed'
          aria-label={label}
          title={recovery.baseMessage}
          disabled={busy || !recovery.hasResendablePayload}
          onClick={() => actions.onRetry(entry.id)}
        >
          <FailedAlertIcon />
        </button>
      )
    }
    return (
      <span
        className='cx-optimistic-send-side'
        data-status='failed'
        role='img'
        aria-label={label}
        title={recovery.baseMessage}
      >
        <FailedAlertIcon />
      </span>
    )
  }

  if (entry.status === 'uncertain') {
    const label = t('optimistic.send.action.reconcile')
    if (actions) {
      return (
        <button
          type='button'
          className='cx-optimistic-send-side cx-optimistic-send-side-btn'
          data-status='uncertain'
          aria-label={label}
          title={recovery.baseMessage}
          disabled={busy}
          onClick={() => actions.onReconcile(entry.id)}
        >
          <UncertainAlertIcon />
        </button>
      )
    }
    return (
      <span
        className='cx-optimistic-send-side'
        data-status='uncertain'
        role='img'
        aria-label={label}
        title={recovery.baseMessage}
      >
        <UncertainAlertIcon />
      </span>
    )
  }

  return null
}

function buildRecoveryNotice(input: {
  readonly entry: OptimisticSendEntry
  readonly recovery: OptimisticEntryRecoveryState
  readonly t: Copy
  readonly busy: boolean
  readonly actions?: OptimisticSendActions
  readonly isSystemNotice?: boolean
}): ChatHistoryNoticeEntry | undefined {
  const { entry, recovery, t, busy, actions, isSystemNotice = false } = input
  if (entry.status !== 'failed' && entry.status !== 'uncertain') return undefined
  const { volatileLost, hasResendablePayload, baseMessage } = recovery
  const volatileNote = volatileLost
    ? (hasResendablePayload ? t('optimistic.send.volatile.files.lost') : t('optimistic.send.volatile.files.only.lost'))
    : ''
  const fullMessage = volatileNote ? `${baseMessage}\n${volatileNote}` : baseMessage

  const noticeActions: HistoryNoticeAction[] = []
  if (actions) {
    if (entry.status === 'uncertain') {
      noticeActions.push({
        label: t('optimistic.send.action.reconcile'),
        variant: 'primary',
        disabled: busy,
        onClick: () => actions.onReconcile(entry.id),
      })
    }
    noticeActions.push({
      label: t('optimistic.send.action.retry'),
      variant: entry.status === 'failed' ? 'primary' : 'secondary',
      disabled: busy || !hasResendablePayload,
      onClick: () => actions.onRetry(entry.id),
    })
    if (!isSystemNotice) {
      noticeActions.push({
        label: t('optimistic.send.action.edit'),
        variant: 'secondary',
        disabled: busy,
        onClick: () => actions.onEdit(entry.id),
      })
    }
    noticeActions.push({
      label: t('optimistic.send.action.discard'),
      variant: 'secondary',
      disabled: busy,
      onClick: () => actions.onDiscard(entry.id),
    })
  }

  return {
    id: `optimistic-send:${entry.id}:${entry.status}`,
    tone: entry.status === 'failed' ? 'error' : 'warning',
    message: fullMessage,
    ...(noticeActions.length > 0 ? { actions: noticeActions } : {}),
  }
}

export function OptimisticSendList({
  t,
  entries,
  busy = false,
  lastTurnInterrupted = false,
  actions,
  expandedUserBubbleIds,
  onToggleUserBubbleExpanded,
  onOpenMessageFullscreen,
}: {
  readonly t: Copy
  readonly entries: readonly OptimisticSendEntry[]
  readonly busy?: boolean
  readonly lastTurnInterrupted?: boolean
  readonly actions?: OptimisticSendActions
  readonly expandedUserBubbleIds?: ReadonlySet<string>
  readonly onToggleUserBubbleExpanded?: (scopedItemId: string, expanded: boolean) => void
  readonly onOpenMessageFullscreen?: (payload: FullscreenMessagePayload) => void
}) {
  if (entries.length === 0) return null
  return (
    <>
      {entries.map((entry, index) => {
        const imageDescriptors = toImageDescriptors(entry.imagePreviews)
        const hasText = entry.composedText.trim().length > 0
        const hasImages = imageDescriptors.length > 0
        const hasFiles = entry.fileNames.length > 0
        const isRetrying = entry.status === 'sending' && entry.retrying === true
        const imageCountLabel = hasImages
          ? (imageDescriptors.length === 1
            ? t('message.images.one')
            : `${imageDescriptors.length} ${t('message.images.many')}`)
          : undefined
        const parsedEnvelope = parseMessageEnvelope(entry.composedText)
        const noticeEnvelope = parsedEnvelope.version !== 'plain' && isSystemNoticeEnvelope(parsedEnvelope)
          ? parsedEnvelope
          : undefined
        const isSystemNotice = Boolean(noticeEnvelope)
        const recovery = resolveOptimisticEntryRecoveryState(entry, t)
        const sideIndicator = renderSideIndicator({ entry, recovery, t, busy, actions })
        const recoveryNotice = buildRecoveryNotice({ entry, recovery, t, busy, actions, isSystemNotice })

        return (
          <section
            key={entry.id}
            className='cx-turn cx-optimistic-send-turn'
            data-optimistic-send-id={entry.id}
            data-optimistic-send-status={entry.status}
            data-optimistic-send-retrying={isRetrying ? 'true' : undefined}
            data-optimistic-send-mode={entry.mode}
            data-envelope-notice={isSystemNotice ? 'true' : undefined}
          >
            <div className='cx-optimistic-send-row' data-envelope-notice={isSystemNotice ? 'true' : undefined}>
              {sideIndicator}
              {noticeEnvelope
                ? (
                  <article
                    className='cx-chat-message cx-optimistic-send-notice'
                    data-role='user-message'
                    data-envelope-notice='true'
                    data-envelope-kind={noticeEnvelope.header.kind}
                    data-optimistic-status={entry.status}
                    data-optimistic-retrying={isRetrying ? 'true' : undefined}
                  >
                    <MessageEnvelopeNoticeRow
                      parsed={noticeEnvelope}
                      t={t}
                      continuedFromInterrupted={lastTurnInterrupted && index === 0
                        && isContinueInterruptedEnvelope(noticeEnvelope)}
                    />
                  </article>
                )
                : (
                  <article
                    className='cx-chat-message cx-optimistic-send-message'
                    data-role='user-message'
                    data-optimistic-status={entry.status}
                    data-optimistic-retrying={isRetrying ? 'true' : undefined}
                    aria-label={t('user')}
                  >
                    {hasImages && (
                      <UserMessageImages
                        descriptors={imageDescriptors}
                        fallbackLabel={imageCountLabel}
                        fallbackA11y={imageCountLabel}
                        galleryLabel={imageCountLabel ?? t('message.images.one')}
                        closeLabel={t('message.images.lightbox.close')}
                        imagesOnlyBubble={!hasText && !hasFiles}
                      />
                    )}
                    {hasFiles && (
                      <div className='cx-user-attachment-summary'>
                        <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
                        <span>{entry.fileNames.join(', ')}</span>
                      </div>
                    )}
                    {hasText && (
                      <CollapsibleUserBubble
                        messageId={`optimistic:${entry.id}`}
                        expanded={expandedUserBubbleIds?.has(`optimistic:${entry.id}`) ?? false}
                        onToggleExpanded={next => onToggleUserBubbleExpanded?.(`optimistic:${entry.id}`, next)}
                        onOpenFullscreen={onOpenMessageFullscreen
                          ? returnFocusEl =>
                            onOpenMessageFullscreen({
                              id: `optimistic:${entry.id}`,
                              role: 'user-message',
                              displayBody: entry.composedText,
                              copyBody: entry.composedText,
                              literal: false,
                              returnFocusEl,
                            })
                          : undefined}
                        t={t}
                      >
                        <div className='cx-message-selectable'>
                          <MessageContent
                            text={entry.composedText}
                            literal={false}
                            preserveLineBreaks
                            parseSentQuotes
                            t={t}
                          />
                        </div>
                      </CollapsibleUserBubble>
                    )}
                  </article>
                )}
            </div>
            {recoveryNotice && (
              <div className='cx-optimistic-send-recovery'>
                <ChatHistoryErrorMessage entry={recoveryNotice} />
              </div>
            )}
          </section>
        )
      })}
    </>
  )
}
