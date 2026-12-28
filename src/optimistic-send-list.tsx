import { Icon } from 'cordisx/ui'
import { ChatHistoryErrorMessage, type ChatHistoryNoticeEntry, type HistoryNoticeAction } from './chat-history-error.js'
import type { Copy } from './locales.js'
import { MessageContent } from './message-content.js'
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

function toImageDescriptors(previews: readonly OptimisticSendImagePreview[]): readonly UserMessageImageDescriptor[] {
  return previews.map(preview => ({
    id: preview.id,
    alt: preview.alt,
    ...(preview.directSrc ? { directSrc: preview.directSrc } : {}),
    ...(preview.stagedId ? { bridgeRequest: { stagedId: preview.stagedId } } : {}),
  }))
}

function buildRecoveryNotice(input: {
  readonly entry: OptimisticSendEntry
  readonly t: Copy
  readonly busy: boolean
  readonly actions?: OptimisticSendActions
}): ChatHistoryNoticeEntry | undefined {
  const { entry, t, busy, actions } = input
  if (entry.status !== 'failed' && entry.status !== 'uncertain') return undefined
  const volatileLost = Boolean(entry.snapshot.hadVolatileLegacyFiles && !hasOptimisticSendVolatileFiles(entry.id))
  const hasResendablePayload = Boolean(
    entry.composedText.trim()
      || entry.snapshot.stagedAttachments.length > 0
      || (entry.snapshot.fileReferencesPayload?.length ?? 0) > 0
      || !volatileLost,
  )
  const baseMessage = entry.errorMessage?.trim()
    || (entry.status === 'uncertain' ? t('optimistic.send.uncertain') : t('optimistic.send.failed'))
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
    noticeActions.push({
      label: t('optimistic.send.action.edit'),
      variant: 'secondary',
      disabled: busy,
      onClick: () => actions.onEdit(entry.id),
    })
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
  actions,
}: {
  readonly t: Copy
  readonly entries: readonly OptimisticSendEntry[]
  readonly busy?: boolean
  readonly actions?: OptimisticSendActions
}) {
  if (entries.length === 0) return null
  return (
    <>
      {entries.map(entry => {
        const imageDescriptors = toImageDescriptors(entry.imagePreviews)
        const hasText = entry.composedText.trim().length > 0
        const hasImages = imageDescriptors.length > 0
        const hasFiles = entry.fileNames.length > 0
        const imageCountLabel = hasImages
          ? (imageDescriptors.length === 1
            ? t('message.images.one')
            : `${imageDescriptors.length} ${t('message.images.many')}`)
          : undefined
        const recoveryNotice = buildRecoveryNotice({ entry, t, busy, actions })

        return (
          <section
            key={entry.id}
            className='cx-turn cx-optimistic-send-turn'
            data-optimistic-send-id={entry.id}
            data-optimistic-send-status={entry.status}
            data-optimistic-send-mode={entry.mode}
          >
            <article
              className='cx-chat-message cx-optimistic-send-message'
              data-role='user-message'
              data-optimistic-status={entry.status}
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
                <div className='cx-message-selectable'>
                  <MessageContent
                    text={entry.composedText}
                    literal={false}
                    parseSentQuotes
                    t={t}
                  />
                </div>
              )}
              {entry.status === 'sending' && (
                <div className='cx-optimistic-send-status' data-status='sending' role='status' aria-live='polite'>
                  <span className='cx-optimistic-send-dots' aria-hidden='true'>
                    <span className='cx-optimistic-send-dot' />
                    <span className='cx-optimistic-send-dot' />
                    <span className='cx-optimistic-send-dot' />
                  </span>
                  <span className='cx-optimistic-send-status-label'>{t('optimistic.send.sending')}</span>
                </div>
              )}
            </article>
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
