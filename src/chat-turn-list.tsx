import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { ContinuationEventCard } from './continuation-event-card.js'
import type { ResolvedContinuationView } from './continuation-history.js'
import { extractHistoricalDraftCandidate, type HistoricalDraftCandidate } from './edit-as-draft.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import { MessageActionBar } from './message-action-bar.js'
import { MessageContent, ProjectedActivity } from './message-content.js'
import { extractMessageCopyBody, locateSelectionOffsets, type MessageCommentTarget } from './message-interactions.js'
import { caption, type Field, parseMessage } from './prefix.js'
import type { Draft, Ref } from './session.js'

const originFields: Field[] = ['source', 'sender', 'chat']

type CapturedSelection = {
  readonly itemId: string
  readonly excerpt: string
  readonly startOffset?: number
  readonly endOffset?: number
}

type Props = {
  readonly t: Copy
  readonly chat?: CordisXSessionProjection
  readonly error: string
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly retryDisabled: boolean
  readonly busy: boolean
  readonly continuationView?: ResolvedContinuationView
  readonly highlightedEntryId?: string
  readonly onScrollStickChange: (stickBottom: boolean) => void
  readonly onActiveEntryChange?: (entryId: string | undefined) => void
  readonly onRetryDraft: (draft: Draft) => void
  readonly onCopyMessage: (text: string) => void
  readonly onQuoteMessage: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
  }) => void
  readonly onCommentMessage: (target: MessageCommentTarget) => void
  readonly onEditAsDraft?: (candidate: HistoricalDraftCandidate) => void
  readonly onOpenContinuationPeer?: (peerRef: Ref) => Promise<string | undefined>
}

export function ChatTurnList({
  t,
  chat,
  error,
  logRef,
  retryDisabled,
  busy,
  continuationView,
  highlightedEntryId,
  onScrollStickChange,
  onActiveEntryChange,
  onRetryDraft,
  onCopyMessage,
  onQuoteMessage,
  onCommentMessage,
  onEditAsDraft,
  onOpenContinuationPeer,
}: Props) {
  const [selection, setSelection] = useState<CapturedSelection | undefined>(undefined)
  const scrollFrameRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    setSelection(undefined)
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId])

  useEffect(() => () => {
    if (scrollFrameRef.current !== undefined) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  const syncActiveEntry = (container: HTMLDivElement) => {
    if (!onActiveEntryChange) return
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-turn-id], [data-continuation-id]'))
    if (items.length === 0) {
      onActiveEntryChange(undefined)
      return
    }
    const containerTop = container.getBoundingClientRect().top
    let bestId = items[0]?.dataset.turnId ?? items[0]?.dataset.continuationId
    for (const el of items) {
      const top = el.getBoundingClientRect().top - containerTop
      if (top <= 72) bestId = el.dataset.turnId ?? el.dataset.continuationId
      else break
    }
    onActiveEntryChange(bestId)
  }

  const captureBubbleSelection = (itemId: string, body: string, container: HTMLElement) => {
    const winSel = typeof window !== 'undefined' ? window.getSelection() : null
    if (!winSel || winSel.isCollapsed || winSel.rangeCount === 0) {
      setSelection(current => (current?.itemId === itemId ? undefined : current))
      return
    }
    const anchor = winSel.anchorNode
    const focus = winSel.focusNode
    if (!anchor || !focus || !container.contains(anchor) || !container.contains(focus)) {
      return
    }
    const excerpt = winSel.toString().replace(/\r\n/gu, '\n').trim()
    if (!excerpt) {
      setSelection(current => (current?.itemId === itemId ? undefined : current))
      return
    }
    const offsets = locateSelectionOffsets(body, excerpt)
    setSelection({
      itemId,
      excerpt,
      ...(offsets ? { startOffset: offsets.startOffset, endOffset: offsets.endOffset } : {}),
    })
  }

  return (
    <div
      ref={logRef}
      className='cx-chat-log'
      aria-label={t('history')}
      onScroll={e => {
        const el = e.currentTarget
        onScrollStickChange(el.scrollHeight - el.scrollTop - el.clientHeight < 96)
        if (onActiveEntryChange && scrollFrameRef.current === undefined) {
          scrollFrameRef.current = requestAnimationFrame(() => {
            scrollFrameRef.current = undefined
            if (logRef.current) syncActiveEntry(logRef.current)
          })
        }
      }}
    >
      <div className='cx-log-inner'>
        {!chat
          ? (!error && <p className='cx-log-empty'>{t('chat.loading')}</p>)
          : chat.turns.length === 0 && (!continuationView || continuationView.all.length === 0)
          ? <p className='cx-log-empty'>{t('no.messages')}</p>
          : (
            <>
              {continuationView?.truncated && (
                <p className='cx-notice cx-notice-subtle' role='status'>
                  {t('continuation.history.truncated')}
                </p>
              )}
              {continuationView?.leading.map(event => (
                <ContinuationEventCard
                  key={event.eventId}
                  t={t}
                  event={event}
                  highlighted={highlightedEntryId === event.eventId}
                  busy={busy}
                  onOpenPeer={onOpenContinuationPeer}
                />
              ))}
              {chat.turns.length === 0 && <p className='cx-log-empty'>{t('no.messages')}</p>}
              {chat.turns.map(turn => {
                const retryableText = (turn.state === 'failed' || turn.state === 'interrupted')
                  ? turn.items.findLast(i => i.kind === 'user-message' && Boolean(i.text?.trim()))?.text
                  : undefined
                const showFooter = turn.state !== 'completed' || !!retryableText
                const lastActivityIndex = turn.items.findLastIndex(
                  i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
                )
                return (
                  <section
                    className='cx-turn'
                    key={turn.id}
                    data-turn-id={turn.id}
                    data-state={turn.state}
                    data-highlighted={highlightedEntryId === turn.id ? 'true' : undefined}
                    tabIndex={-1}
                  >
                    <div className='cx-turn-items'>
                      {turn.items.map((item, itemIndex) => {
                        if (item.kind !== 'user-message' && item.kind !== 'assistant-message') {
                          return (
                            <ProjectedActivity
                              key={item.id}
                              item={item}
                              turnState={turn.state}
                              isLatestInActiveTurn={turn.state === 'in-progress' && itemIndex === lastActivityIndex}
                              t={t}
                            />
                          )
                        }
                        const p = parseMessage(item.text ?? '')
                        const metadata = p.metadata
                        const shown = metadata ? originFields.filter(f => metadata[f]) : []
                        const { body, literal, originSummary } = extractMessageCopyBody(item.text)
                        const hasTextBody = body.trim().length > 0
                        const attachmentSummary = parseUserAttachmentSummary(item)
                        const imageCount = attachmentSummary?.images
                        const imageCountLabel = imageCount !== undefined
                          ? (imageCount === 1 ? t('message.images.one') : `${imageCount} ${t('message.images.many')}`)
                          : undefined
                        const imageSummaryA11y = imageCountLabel
                          ? `${imageCountLabel} · ${
                            hasTextBody ? t('message.images.with.text.a11y') : t('message.images.only.a11y')
                          }`
                          : undefined
                        const roleLabel = item.kind === 'user-message' ? t('user') : t('assistant')
                        const articleLabel = imageCountLabel ? `${roleLabel} · ${imageCountLabel}` : roleLabel
                        const activeSelection = selection?.itemId === item.id ? selection : undefined
                        const draftCandidate = extractHistoricalDraftCandidate({ chat, turn, item })
                        const isStreaming = turn.state === 'in-progress' && item.kind === 'assistant-message'
                        return (
                          <article
                            className='cx-chat-message'
                            key={item.id}
                            data-role={item.kind}
                            data-item-id={item.id}
                            aria-label={articleLabel}
                          >
                            {metadata && shown.length > 0 && (
                              <div className='cx-message-meta'>
                                <div className='cx-chat-source' title={t('message.origin.provenance.only')}>
                                  {shown.map(f => (
                                    <span key={f} className='cx-origin-field'>
                                      <span className='cx-origin-key'>
                                        {t(
                                          f === 'source'
                                            ? 'origin.source'
                                            : f === 'sender'
                                            ? 'origin.sender'
                                            : 'origin.chat',
                                        )}
                                      </span>{' '}
                                      <bdi className='cx-origin-val'>{caption(metadata, [f])}</bdi>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                            {!hasTextBody && imageCountLabel && imageSummaryA11y
                              ? (
                                <div className='cx-chat-bubble cx-chat-bubble-images-only'>
                                  <div
                                    className='cx-user-attachment-summary'
                                    role='note'
                                    tabIndex={0}
                                    aria-label={imageSummaryA11y}
                                    title={imageSummaryA11y}
                                  >
                                    <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
                                    <span>{imageCountLabel}</span>
                                  </div>
                                </div>
                              )
                              : (
                                <>
                                  <div
                                    className='cx-message-selectable'
                                    onMouseUp={e => captureBubbleSelection(item.id, body, e.currentTarget)}
                                    onKeyUp={e => captureBubbleSelection(item.id, body, e.currentTarget)}
                                    onTouchEnd={e => captureBubbleSelection(item.id, body, e.currentTarget)}
                                  >
                                    <MessageContent
                                      text={p.body}
                                      literal={literal}
                                      streaming={isStreaming}
                                      t={t}
                                    />
                                  </div>
                                  {imageCountLabel && imageSummaryA11y && (
                                    <div
                                      className='cx-user-attachment-summary'
                                      role='note'
                                      tabIndex={0}
                                      aria-label={imageSummaryA11y}
                                      title={imageSummaryA11y}
                                    >
                                      <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
                                      <span>{imageCountLabel}</span>
                                    </div>
                                  )}
                                </>
                              )}
                            <MessageActionBar
                              t={t}
                              body={body}
                              role={item.kind}
                              originSummary={originSummary}
                              selection={activeSelection}
                              disabled={busy}
                              onCopy={onCopyMessage}
                              onQuote={excerpt =>
                                onQuoteMessage({
                                  excerpt,
                                  role: item.kind as 'user-message' | 'assistant-message',
                                  originSummary,
                                })}
                              onComment={(excerpt, offsets) =>
                                onCommentMessage({
                                  sessionRef: chat.ref,
                                  turnId: turn.id,
                                  itemId: item.id,
                                  role: item.kind as 'user-message' | 'assistant-message',
                                  excerpt,
                                  ...(originSummary ? { originSummary } : {}),
                                  ...(offsets?.startOffset !== undefined ? { startOffset: offsets.startOffset } : {}),
                                  ...(offsets?.endOffset !== undefined ? { endOffset: offsets.endOffset } : {}),
                                })}
                              onEditAsDraft={draftCandidate && onEditAsDraft
                                ? () => onEditAsDraft(draftCandidate)
                                : undefined}
                              onClearSelection={() => setSelection(undefined)}
                            />
                            {p.metadata && (
                              <details className='cx-inline-disclosure'>
                                <summary className='cx-inline-summary'>{t('original')}</summary>
                                <pre className='cx-chat-original cx-original-box'>{p.raw}</pre>
                              </details>
                            )}
                          </article>
                        )
                      })}
                    </div>
                    {showFooter && (
                      <div className='cx-turn-footer'>
                        <span className='cx-turn-state' data-state={turn.state}>{stateLabel(turn.state, t)}</span>
                        {turn.state === 'in-progress' && (
                          <span className='cx-chat-caption'>{t('native.approvals')}</span>
                        )}
                        {retryableText && (
                          <Button
                            variant='secondary'
                            disabled={retryDisabled}
                            onClick={() => onRetryDraft({ text: extractMessageCopyBody(retryableText).body, note: '' })}
                          >
                            {t('retry.draft')}
                          </Button>
                        )}
                      </div>
                    )}
                  </section>
                )
              })}
              {continuationView?.trailing.map(event => (
                <ContinuationEventCard
                  key={event.eventId}
                  t={t}
                  event={event}
                  highlighted={highlightedEntryId === event.eventId}
                  busy={busy}
                  onOpenPeer={onOpenContinuationPeer}
                />
              ))}
            </>
          )}
      </div>
    </div>
  )
}
