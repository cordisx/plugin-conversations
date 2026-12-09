import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { ActivityRunGroup, groupTurnItems } from './activity-run-group.js'
import { ContinuationEventCard } from './continuation-event-card.js'
import type { ResolvedContinuationView } from './continuation-history.js'
import { extractHistoricalDraftCandidate, type HistoricalDraftCandidate } from './edit-as-draft.js'
import { type CapturedMessageSelection, FloatingSelectionBar, type SelectionRect } from './floating-selection-bar.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import { MessageActionBar } from './message-action-bar.js'
import { buildWholeMessageAnnotationTarget } from './message-annotations.js'
import { CodeIcon, CommentIcon, CopyIcon, EditDraftIcon, QuoteIcon } from './message-action-icons.js'
import { type ContextMenuAction, MessageContextMenu } from './message-context-menu.js'
import { MessageContent, ProjectedActivity } from './message-content.js'
import {
  extractFencedCodeBlocks,
  extractMessageCopyBody,
  type MessageCommentTarget,
  type ResolvedSelectionAnchor,
  resolveSelectionAnchor,
  type SelectionRangeContext,
} from './message-interactions.js'
import { caption, type Field, parseMessage } from './prefix.js'
import type { Draft, Ref } from './session.js'

const originFields: Field[] = ['source', 'sender', 'chat']

type OpenContextMenuState = {
  readonly anchor: { readonly x: number; readonly y: number }
  readonly label: string
  readonly items: readonly ContextMenuAction[]
  readonly returnFocusEl: HTMLElement | null
}

function measureSelectionRange(sel: Selection): SelectionRect | undefined {
  if (sel.rangeCount === 0) return undefined
  const range = sel.getRangeAt(0)
  const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0)
  if (rects.length > 0) {
    let top = rects[0]!.top
    let bottom = rects[0]!.bottom
    let left = rects[0]!.left
    let right = rects[0]!.right
    for (const r of rects) {
      if (r.top < top) top = r.top
      if (r.bottom > bottom) bottom = r.bottom
      if (r.left < left) left = r.left
      if (r.right > right) right = r.right
    }
    return { top, bottom, left, right }
  }
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return undefined
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

function extractSelectionRangeContext(sel: Selection, container: HTMLElement): SelectionRangeContext | undefined {
  if (sel.rangeCount === 0) return undefined
  try {
    const range = sel.getRangeAt(0)
    const raw = sel.toString().replace(/\r\n/gu, '\n')
    const leadWsLen = raw.length - raw.trimStart().length
    const trailWsLen = raw.length - raw.trimEnd().length
    const doc = container.ownerDocument
    const beforeRange = doc.createRange()
    beforeRange.selectNodeContents(container)
    beforeRange.setEnd(range.startContainer, range.startOffset)
    const afterRange = doc.createRange()
    afterRange.selectNodeContents(container)
    afterRange.setStart(range.endContainer, range.endOffset)
    return {
      beforeText: beforeRange.toString().replace(/\r\n/gu, '\n') + raw.slice(0, leadWsLen),
      afterText: (trailWsLen > 0 ? raw.slice(raw.length - trailWsLen) : '')
        + afterRange.toString().replace(/\r\n/gu, '\n'),
    }
  } catch {
    return undefined
  }
}

type Props = {
  readonly t: Copy
  readonly chat?: CordisXSessionProjection
  readonly error: string
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly retryDisabled: boolean
  readonly busy: boolean
  readonly hasOlderTurns?: boolean
  readonly loadingOlder?: boolean
  readonly continuationView?: ResolvedContinuationView
  readonly highlightedEntryId?: string
  readonly onLoadOlderTurns?: () => void
  readonly onClearOlderLoadFailure?: () => void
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
  readonly onAddAnnotation?: (target: MessageCommentTarget, comment: string) => string | undefined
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
  hasOlderTurns = false,
  loadingOlder = false,
  continuationView,
  highlightedEntryId,
  onLoadOlderTurns,
  onClearOlderLoadFailure,
  onScrollStickChange,
  onActiveEntryChange,
  onRetryDraft,
  onCopyMessage,
  onQuoteMessage,
  onCommentMessage,
  onAddAnnotation,
  onEditAsDraft,
  onOpenContinuationPeer,
}: Props) {
  const [selection, setSelection] = useState<CapturedMessageSelection | undefined>(undefined)
  const [contextMenu, setContextMenu] = useState<OpenContextMenuState | undefined>(undefined)
  const scrollFrameRef = useRef<number | undefined>(undefined)
  const selectionBarRef = useRef<HTMLDivElement>(null)
  const olderSentinelRef = useRef<HTMLDivElement>(null)
  const onLoadOlderRef = useRef(onLoadOlderTurns)
  onLoadOlderRef.current = onLoadOlderTurns
  const itemMetaRef = useRef(
    new Map<
      string,
      {
        readonly turnId: string
        readonly role: 'user-message' | 'assistant-message'
        readonly body: string
        readonly originSummary?: string
      }
    >(),
  )

  useEffect(() => {
    setSelection(undefined)
    setContextMenu(undefined)
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId])

  useEffect(() => () => {
    if (scrollFrameRef.current !== undefined) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  // Natural upward scroll pagination via top sentinel IntersectionObserver.
  useEffect(() => {
    if (!chat || !hasOlderTurns || loadingOlder || !onLoadOlderTurns) return
    const sentinel = olderSentinelRef.current
    const root = logRef.current
    const Observer = sentinel?.ownerDocument.defaultView?.IntersectionObserver
    if (!sentinel || !root || !Observer) return
    const observer = new Observer(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          onLoadOlderRef.current?.()
        }
      },
      { root, rootMargin: '120px 0px 0px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [
    chat?.ref.providerId,
    chat?.ref.remoteSessionId,
    chat?.turns.length,
    hasOlderTurns,
    loadingOlder,
    Boolean(onLoadOlderTurns),
  ])

  const syncActiveEntry = (container: HTMLDivElement) => {
    if (!onActiveEntryChange) return
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-turn-id], [data-continuation-id]'))
    if (items.length === 0) {
      onActiveEntryChange(undefined)
      return
    }
    const atBottom = container.scrollHeight > container.clientHeight + 8
      && container.scrollHeight - container.scrollTop - container.clientHeight <= 8
    if (atBottom) {
      const last = items.at(-1)
      onActiveEntryChange(last?.dataset.turnId ?? last?.dataset.continuationId)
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

  const captureBubbleSelection = (input: {
    readonly turnId: string
    readonly itemId: string
    readonly role: 'user-message' | 'assistant-message'
    readonly body: string
    readonly originSummary?: string
    readonly container: HTMLElement
  }) => {
    if (!chat) return
    if (selectionBarRef.current?.contains(document.activeElement)) return
    const winSel = typeof window !== 'undefined' ? window.getSelection() : null
    if (!winSel || winSel.isCollapsed || winSel.rangeCount === 0) {
      setSelection(current => (current?.itemId === input.itemId ? undefined : current))
      return
    }
    const anchor = winSel.anchorNode
    const focus = winSel.focusNode
    if (!anchor || !focus || !input.container.contains(anchor) || !input.container.contains(focus)) {
      return
    }
    const excerpt = winSel.toString().replace(/\r\n/gu, '\n').trim()
    if (!excerpt) {
      setSelection(current => (current?.itemId === input.itemId ? undefined : current))
      return
    }
    const anchorRect = measureSelectionRange(winSel) ?? (() => {
      const box = input.container.getBoundingClientRect()
      return { top: box.top, bottom: box.top + 24, left: box.left, right: box.right }
    })()
    const rangeContext = extractSelectionRangeContext(winSel, input.container)
    const resolvedAnchor = resolveSelectionAnchor(input.body, excerpt, rangeContext)
    setSelection({
      sessionRef: chat.ref,
      turnId: input.turnId,
      itemId: input.itemId,
      role: input.role,
      excerpt,
      anchorRect,
      ...(input.originSummary ? { originSummary: input.originSummary } : {}),
      ...(resolvedAnchor?.startOffset !== undefined && resolvedAnchor.endOffset !== undefined
        ? { startOffset: resolvedAnchor.startOffset, endOffset: resolvedAnchor.endOffset }
        : {}),
      ...(resolvedAnchor?.occurrenceIndex !== undefined && resolvedAnchor.occurrenceCount !== undefined
        ? { occurrenceIndex: resolvedAnchor.occurrenceIndex, occurrenceCount: resolvedAnchor.occurrenceCount }
        : {}),
      ...(resolvedAnchor?.occurrenceContext ? { occurrenceContext: resolvedAnchor.occurrenceContext } : {}),
    })
  }

  // Keep touch-handle and keyboard selection in sync without dropping selection when focus enters the floating bar.
  useEffect(() => {
    if (!chat) return
    const onSelectionChange = () => {
      if (selectionBarRef.current?.contains(document.activeElement)) return
      const winSel = window.getSelection()
      if (!winSel || winSel.isCollapsed || winSel.rangeCount === 0) {
        setSelection(undefined)
        return
      }
      const anchor = winSel.anchorNode
      const focus = winSel.focusNode
      if (!anchor || !focus) return
      const anchorEl = anchor instanceof Element ? anchor : anchor.parentElement
      const selectable = anchorEl?.closest<HTMLElement>('.cx-message-selectable')
      const article = selectable?.closest<HTMLElement>('article.cx-chat-message[data-item-id]')
      if (!selectable || !article || !logRef.current?.contains(article)) return
      if (!selectable.contains(focus)) return
      const itemId = article.dataset.itemId
      if (!itemId) return
      const meta = itemMetaRef.current.get(itemId)
      if (!meta) return
      captureBubbleSelection({
        turnId: meta.turnId,
        itemId,
        role: meta.role,
        body: meta.body,
        originSummary: meta.originSummary,
        container: selectable,
      })
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId])

  const openMessageContextMenu = (input: {
    readonly anchor: { readonly x: number; readonly y: number }
    readonly turnId: string
    readonly itemId: string
    readonly role: 'user-message' | 'assistant-message'
    readonly roleLabel: string
    readonly body: string
    readonly originSummary?: string
    readonly draftCandidate?: HistoricalDraftCandidate
    readonly articleEl: HTMLElement
    readonly returnFocusEl: HTMLElement | null
  }) => {
    if (!chat || !input.body.trim()) return
    // Preserve live selection inside this article if present (never clearing native selection).
    let selectedExcerpt: string | undefined
    let selectedAnchor: ResolvedSelectionAnchor | undefined
    const winSel = typeof window !== 'undefined' ? window.getSelection() : null
    const selectable = input.articleEl.querySelector<HTMLElement>('.cx-message-selectable')
    if (
      winSel && !winSel.isCollapsed && winSel.anchorNode && winSel.focusNode
      && input.articleEl.contains(winSel.anchorNode) && input.articleEl.contains(winSel.focusNode)
    ) {
      const liveText = winSel.toString().replace(/\r\n/gu, '\n').trim()
      if (liveText) {
        selectedExcerpt = liveText
        const rangeContext = selectable && selectable.contains(winSel.anchorNode)
            && selectable.contains(winSel.focusNode)
          ? extractSelectionRangeContext(winSel, selectable)
          : undefined
        selectedAnchor = resolveSelectionAnchor(input.body, liveText, rangeContext)
      }
    } else if (selection?.itemId === input.itemId && selection.excerpt) {
      selectedExcerpt = selection.excerpt
      selectedAnchor = {
        ...(selection.startOffset !== undefined && selection.endOffset !== undefined
          ? { startOffset: selection.startOffset, endOffset: selection.endOffset }
          : {}),
        ...(selection.occurrenceIndex !== undefined && selection.occurrenceCount !== undefined
          ? { occurrenceIndex: selection.occurrenceIndex, occurrenceCount: selection.occurrenceCount }
          : {}),
        ...(selection.occurrenceContext ? { occurrenceContext: selection.occurrenceContext } : {}),
      }
    }

    const codeBlocks = extractFencedCodeBlocks(input.body)
    const items: ContextMenuAction[] = []
    if (selectedExcerpt) {
      const excerpt = selectedExcerpt
      const anchor = selectedAnchor
      items.push(
        {
          id: 'copy-selection',
          label: t('message.copy.selection'),
          icon: <CopyIcon />,
          onSelect: () => onCopyMessage(excerpt),
        },
        {
          id: 'quote-selection',
          label: t('message.quote.selection'),
          icon: <QuoteIcon />,
          disabled: busy,
          onSelect: () => {
            onQuoteMessage({ excerpt, role: input.role, originSummary: input.originSummary })
            setSelection(undefined)
          },
        },
        {
          id: 'comment-selection',
          label: t('message.comment.selection'),
          icon: <CommentIcon />,
          disabled: busy,
          onSelect: () => {
            onCommentMessage({
              sessionRef: chat.ref,
              turnId: input.turnId,
              itemId: input.itemId,
              role: input.role,
              excerpt,
              ...(input.originSummary ? { originSummary: input.originSummary } : {}),
              ...(anchor?.startOffset !== undefined && anchor.endOffset !== undefined
                ? { startOffset: anchor.startOffset, endOffset: anchor.endOffset }
                : {}),
              ...(anchor?.occurrenceIndex !== undefined && anchor.occurrenceCount !== undefined
                ? { occurrenceIndex: anchor.occurrenceIndex, occurrenceCount: anchor.occurrenceCount }
                : {}),
              ...(anchor?.occurrenceContext ? { occurrenceContext: anchor.occurrenceContext } : {}),
            })
            setSelection(undefined)
          },
        },
      )
    }

    items.push(
      {
        id: 'copy',
        label: t('message.copy'),
        icon: <CopyIcon />,
        dividerBefore: selectedExcerpt !== undefined,
        onSelect: () => onCopyMessage(input.body),
      },
      ...(codeBlocks.length > 0
        ? [{
          id: 'copy-code',
          label: t('message.copy.code'),
          icon: <CodeIcon />,
          onSelect: () => onCopyMessage(codeBlocks.join('\n\n')),
        }]
        : []),
      {
        id: 'quote',
        label: t('message.quote'),
        icon: <QuoteIcon />,
        disabled: busy,
        onSelect: () => onQuoteMessage({ excerpt: input.body, role: input.role, originSummary: input.originSummary }),
      },
      {
        id: 'comment',
        label: t('message.comment'),
        icon: <CommentIcon />,
        disabled: busy,
        onSelect: () =>
          onCommentMessage(
            buildWholeMessageAnnotationTarget({
              sessionRef: chat.ref,
              turnId: input.turnId,
              itemId: input.itemId,
              role: input.role,
              body: input.body,
              ...(input.originSummary ? { originSummary: input.originSummary } : {}),
            }),
          ),
      },
      ...(input.draftCandidate && onEditAsDraft
        ? [{
          id: 'edit-draft',
          label: t('message.edit.draft'),
          icon: <EditDraftIcon />,
          disabled: busy,
          onSelect: () => onEditAsDraft(input.draftCandidate!),
        }]
        : []),
    )

    setContextMenu({
      anchor: input.anchor,
      label: `${input.roleLabel} ${t('message.actions')}`,
      items,
      returnFocusEl: input.returnFocusEl,
    })
  }

  itemMetaRef.current.clear()

  return (
    <>
      <div
        ref={logRef}
        className='cx-chat-log'
        aria-label={t('history')}
        onScroll={e => {
          const el = e.currentTarget
          onScrollStickChange(el.scrollHeight - el.scrollTop - el.clientHeight < 96)
          if (el.scrollTop > 180) {
            onClearOlderLoadFailure?.()
          }
          if (
            hasOlderTurns && !loadingOlder && onLoadOlderTurns && el.scrollTop <= 120
            && el.scrollHeight > el.clientHeight + 24
          ) {
            onLoadOlderTurns()
          }
          if (onActiveEntryChange && scrollFrameRef.current === undefined) {
            scrollFrameRef.current = requestAnimationFrame(() => {
              scrollFrameRef.current = undefined
              if (logRef.current) syncActiveEntry(logRef.current)
            })
          }
        }}
      >
        {chat && hasOlderTurns && onLoadOlderTurns && (
          <div
            ref={olderSentinelRef}
            className='cx-older-turns-sentinel'
            data-loading={loadingOlder ? 'true' : undefined}
            role={loadingOlder ? 'status' : undefined}
            aria-label={loadingOlder ? t('history.loading.older') : undefined}
            aria-hidden={!loadingOlder || undefined}
          >
            {loadingOlder && <span className='cx-scroll-loading-bar' />}
          </div>
        )}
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
                  const segments = groupTurnItems(turn.items, turn.state)
                  const lastRunIndex = segments.findLastIndex(segment => segment.kind === 'activity-run')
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
                        {segments.map((segment, segmentIndex) => {
                          if (segment.kind === 'activity-run') {
                            const isLiveActiveRun = turn.state === 'in-progress'
                              && segmentIndex === lastRunIndex
                              && segment.entries.some(entry => entry.projection.state === 'in-progress')
                            return (
                              <ActivityRunGroup
                                key={segment.id}
                                entries={segment.entries}
                                turnState={turn.state}
                                isLiveActiveRun={isLiveActiveRun}
                                t={t}
                              />
                            )
                          }
                          if (segment.kind === 'standalone') {
                            return (
                              <ProjectedActivity
                                key={segment.item.id}
                                item={segment.item}
                                turnState={turn.state}
                                isLatestInActiveTurn={false}
                                t={t}
                              />
                            )
                          }
                          const item = segment.item
                          const p = parseMessage(item.text ?? '')
                          const metadata = p.metadata
                          const shown = metadata ? originFields.filter(f => metadata[f]) : []
                          const { body, literal, originSummary } = extractMessageCopyBody(item.text)
                          const hasTextBody = body.trim().length > 0
                          const attachmentSummary = parseUserAttachmentSummary(item)
                          const imageCount = attachmentSummary?.images
                          const imageCountLabel = imageCount !== undefined
                            ? (imageCount === 1
                              ? t('message.images.one')
                              : `${imageCount} ${t('message.images.many')}`)
                            : undefined
                          const imageSummaryA11y = imageCountLabel
                            ? `${imageCountLabel} · ${
                              hasTextBody ? t('message.images.with.text.a11y') : t('message.images.only.a11y')
                            }`
                            : undefined
                          const roleLabel = item.kind === 'user-message' ? t('user') : t('assistant')
                          const articleLabel = imageCountLabel ? `${roleLabel} · ${imageCountLabel}` : roleLabel
                          const draftCandidate = extractHistoricalDraftCandidate({ chat, turn, item })
                          const isStreaming = turn.state === 'in-progress' && item.kind === 'assistant-message'
                          const messageRole = item.kind as 'user-message' | 'assistant-message'
                          if (hasTextBody) {
                            itemMetaRef.current.set(item.id, {
                              turnId: turn.id,
                              role: messageRole,
                              body,
                              originSummary,
                            })
                          }

                          const handleArticleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
                            if (!hasTextBody) return
                            if (!((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) return
                            if (
                              event.target instanceof Element
                              && event.target.closest('input, textarea, [contenteditable="true"]')
                            ) {
                              return
                            }
                            event.preventDefault()
                            event.stopPropagation()
                            const box = event.currentTarget.getBoundingClientRect()
                            const liveSel = typeof window !== 'undefined' ? window.getSelection() : null
                            const selRect = liveSel && !liveSel.isCollapsed
                                && liveSel.anchorNode && event.currentTarget.contains(liveSel.anchorNode)
                              ? measureSelectionRange(liveSel)
                              : undefined
                            openMessageContextMenu({
                              anchor: selRect
                                ? { x: selRect.left, y: selRect.bottom + 4 }
                                : { x: box.left + 20, y: box.top + 24 },
                              turnId: turn.id,
                              itemId: item.id,
                              role: messageRole,
                              roleLabel,
                              body,
                              originSummary,
                              draftCandidate,
                              articleEl: event.currentTarget,
                              returnFocusEl: document.activeElement instanceof HTMLElement
                                ? document.activeElement
                                : event.currentTarget,
                            })
                          }

                          return (
                            <article
                              className='cx-chat-message'
                              key={item.id}
                              data-role={item.kind}
                              data-item-id={item.id}
                              aria-label={articleLabel}
                              onKeyDown={handleArticleKeyDown}
                              onContextMenu={event => {
                                if (!hasTextBody || event.shiftKey) return
                                if (
                                  event.target instanceof Element
                                  && event.target.closest('input, textarea, [contenteditable="true"]')
                                ) {
                                  return
                                }
                                event.preventDefault()
                                openMessageContextMenu({
                                  anchor: { x: event.clientX, y: event.clientY },
                                  turnId: turn.id,
                                  itemId: item.id,
                                  role: messageRole,
                                  roleLabel,
                                  body,
                                  originSummary,
                                  draftCandidate,
                                  articleEl: event.currentTarget,
                                  returnFocusEl: document.activeElement instanceof HTMLElement
                                    ? document.activeElement
                                    : null,
                                })
                              }}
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
                                      onMouseUp={e =>
                                        captureBubbleSelection({
                                          turnId: turn.id,
                                          itemId: item.id,
                                          role: messageRole,
                                          body,
                                          originSummary,
                                          container: e.currentTarget,
                                        })}
                                      onKeyUp={e =>
                                        captureBubbleSelection({
                                          turnId: turn.id,
                                          itemId: item.id,
                                          role: messageRole,
                                          body,
                                          originSummary,
                                          container: e.currentTarget,
                                        })}
                                      onTouchEnd={e =>
                                        captureBubbleSelection({
                                          turnId: turn.id,
                                          itemId: item.id,
                                          role: messageRole,
                                          body,
                                          originSummary,
                                          container: e.currentTarget,
                                        })}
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
                                role={messageRole}
                                originSummary={originSummary}
                                disabled={busy}
                                onCopy={onCopyMessage}
                                onQuote={excerpt =>
                                  onQuoteMessage({
                                    excerpt,
                                    role: messageRole,
                                    originSummary,
                                  })}
                                onComment={excerpt =>
                                  onCommentMessage(
                                    buildWholeMessageAnnotationTarget({
                                      sessionRef: chat.ref,
                                      turnId: turn.id,
                                      itemId: item.id,
                                      role: messageRole,
                                      body: excerpt,
                                      ...(originSummary ? { originSummary } : {}),
                                    }),
                                  )}
                                onEditAsDraft={draftCandidate && onEditAsDraft
                                  ? () => onEditAsDraft(draftCandidate)
                                  : undefined}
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
                              onClick={() =>
                                onRetryDraft({ text: extractMessageCopyBody(retryableText).body, note: '' })}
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
      <FloatingSelectionBar
        t={t}
        selection={selection}
        disabled={busy}
        containerRef={logRef}
        barRef={selectionBarRef}
        onCopy={onCopyMessage}
        onQuote={onQuoteMessage}
        onAddAnnotation={(target, comment) => {
          if (onAddAnnotation) return onAddAnnotation(target, comment)
          onCommentMessage(target)
          return undefined
        }}
        onDismiss={() => setSelection(undefined)}
      />
      <MessageContextMenu
        open={contextMenu !== undefined}
        anchor={contextMenu?.anchor}
        label={contextMenu?.label ?? t('message.actions')}
        items={contextMenu?.items ?? []}
        returnFocusEl={contextMenu?.returnFocusEl}
        onClose={() => setContextMenu(undefined)}
      />
    </>
  )
}
