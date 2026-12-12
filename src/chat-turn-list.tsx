import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import type { ActivityContextMenuRequest } from './activity-run-group.js'
import type { ProviderIconMap } from './brand-icons.js'
import { buildActivityContextMenuItems, buildMessageContextMenuItems } from './chat-context-menu-builders.js'
import { type ChatHistoryNoticeEntry, ChatHistoryNoticeList } from './chat-history-error.js'
import { CodexStructuredCommentBadges } from './codex-structured-comments-ui.js'
import { ContinuationEventCard } from './continuation-event-card.js'
import type { ResolvedContinuationView } from './continuation-history.js'
import {
  prepareStitchedTurnsWithMultiSelect,
  scopedSegmentItemKey,
  type StitchedContinuationSegment,
  syncActiveTimelineEntry,
} from './continuation-timeline.js'
import { DisplayRulesDialog } from './display-rules-dialog.js'
import { extractHistoricalDraftCandidate, type HistoricalDraftCandidate } from './edit-as-draft.js'
import { type CapturedMessageSelection, FloatingSelectionBar } from './floating-selection-bar.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import {
  type McpAppModelContextUpdateRequest,
  type McpAppUiMessageRequest,
  useMcpAppTurnResolver,
} from './mcp-app-composer.js'
import { MessageActionBar } from './message-action-bar.js'
import { CheckGlyphIcon } from './message-action-icons.js'
import { buildWholeMessageAnnotationTarget } from './message-annotations.js'
import { type ContextMenuAction, MessageContextMenu } from './message-context-menu.js'
import { MessageContent } from './message-content.js'
import { TurnActivitySegment } from './turn-activity-segment.js'
import {
  extractMessageCopyBody,
  type MessageCommentTarget,
  type ResolvedSelectionAnchor,
  resolveSelectionAnchor,
} from './message-interactions.js'
import {
  extractSelectionRangeContext,
  measureSelectionRange,
  useMessageLongPress,
} from './message-selection-helpers.js'
import {
  buildMessageContextMetaHeader,
  type MessageContextMetaHeader,
  resolveMessageTimestamp,
  resolveTimestampLocale,
} from './message-timestamp.js'
import { isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import { MessageEnvelopeHeader, MessageEnvelopeNoticeRow } from './message-envelope-ui.js'
import { key, type Ref } from './session.js'
import { useToolRenderersRegistry } from './tool-presentation-ui.js'
import type { ConversationsToolRenderersService } from './tool-renderers.js'
import { resolveLastTurnMessageItemId } from './trace-analytics.js'
import {
  hasFollowingTurnActivity,
  type MessageMultiSelectController,
  shouldShowInlineMessageActionBar,
} from './use-message-multiselect.js'
import {
  isExactToolKeptUnfolded,
  readTurnFoldingRules,
  subscribeTurnFoldingRules,
  toggleKeepToolUnfoldedRule,
  type TurnFoldingRule,
  writeTurnFoldingRules,
} from './turn-folding-rules.js'

type OpenContextMenuState = {
  readonly anchor: { readonly x: number; readonly y: number }
  readonly label: string
  readonly metaHeader?: MessageContextMetaHeader
  readonly items: readonly ContextMenuAction[]
  readonly returnFocusEl: HTMLElement | null
}

type Props = {
  readonly t: Copy
  readonly platform?: CordisXPlatform
  readonly chat?: CordisXSessionProjection
  readonly error: string
  readonly historyNotices?: readonly ChatHistoryNoticeEntry[]
  readonly onDismissError?: () => void
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly busy: boolean
  readonly hasOlderTurns?: boolean
  readonly loadingOlder?: boolean
  readonly backfilling?: boolean
  readonly continuationView?: ResolvedContinuationView
  readonly stitchedSegments?: readonly StitchedContinuationSegment[]
  readonly providerIcons?: ProviderIconMap
  readonly highlightedEntryId?: string
  readonly highlightedStepId?: string
  readonly onLoadOlderTurns?: () => void
  readonly onClearOlderLoadFailure?: () => void
  readonly onScrollStickChange: (stickBottom: boolean) => void
  readonly onActiveEntryChange?: (entryId: string | undefined) => void
  readonly onCopyMessage: (text: string) => void
  readonly onQuoteMessage: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
    readonly turnId?: string
    readonly messageId?: string
  }) => void
  readonly onCommentMessage: (target: MessageCommentTarget) => void
  readonly onAddAnnotation?: (target: MessageCommentTarget, comment: string) => string | undefined
  readonly onEditAsDraft?: (candidate: HistoricalDraftCandidate) => void
  readonly onOpenContinuationPeer?: (peerRef: Ref) => Promise<string | undefined>
  readonly onInspectTurnInTrace?: (turnId: string) => void
  readonly onLocateStepInTrace?: (turnId: string, stepId: string) => void
  readonly onMcpAppMessage?: (
    req: McpAppUiMessageRequest,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  readonly onMcpAppModelContext?: (req: McpAppModelContextUpdateRequest) => Promise<void> | void
  readonly multiSelect?: MessageMultiSelectController
  readonly orderedSelectableIds?: readonly string[]
  readonly toolRenderers?: ConversationsToolRenderersService
}

export function ChatTurnList({
  t,
  platform,
  chat,
  error,
  historyNotices,
  onDismissError,
  logRef,
  busy,
  hasOlderTurns = false,
  loadingOlder = false,
  backfilling = false,
  continuationView,
  stitchedSegments,
  providerIcons,
  highlightedEntryId,
  highlightedStepId,
  onLoadOlderTurns,
  onClearOlderLoadFailure,
  onScrollStickChange,
  onActiveEntryChange,
  onCopyMessage,
  onQuoteMessage,
  onCommentMessage,
  onAddAnnotation,
  onEditAsDraft,
  onOpenContinuationPeer,
  onInspectTurnInTrace,
  onLocateStepInTrace,
  onMcpAppMessage,
  onMcpAppModelContext,
  multiSelect,
  orderedSelectableIds,
  toolRenderers,
}: Props) {
  const activeToolRenderers = useToolRenderersRegistry(toolRenderers)
  const [selection, setSelection] = useState<CapturedMessageSelection | undefined>(undefined)
  const [contextMenu, setContextMenu] = useState<OpenContextMenuState | undefined>(undefined)
  const [foldingRules, setFoldingRules] = useState<readonly TurnFoldingRule[]>(() => readTurnFoldingRules())
  const [foldingDialogOpen, setFoldingDialogOpen] = useState(false)
  const scrollFrameRef = useRef<number | undefined>(undefined)
  const multiSelectActive = multiSelect?.active === true
  const longPress = useMessageLongPress({
    enabled: multiSelect !== undefined && !multiSelectActive,
    onLongPress: itemId => {
      setSelection(undefined)
      setContextMenu(undefined)
      multiSelect?.enter(itemId)
    },
  })
  const { mcpApps, resolvedItems: resolvedMcpApps, resolvedItemIds: mcpAppItemIds } = useMcpAppTurnResolver(
    platform,
    chat?.turns,
  )

  useEffect(() => subscribeTurnFoldingRules(() => setFoldingRules(readTurnFoldingRules())), [])
  const selectionBarRef = useRef<HTMLDivElement>(null)
  const olderSentinelRef = useRef<HTMLDivElement>(null)
  const onLoadOlderRef = useRef(onLoadOlderTurns)
  onLoadOlderRef.current = onLoadOlderTurns
  const itemMetaRef = useRef(
    new Map<
      string,
      {
        readonly sessionRef: Ref
        readonly turnId: string
        readonly itemId: string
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

  useEffect(() => {
    if (!multiSelectActive) return
    setSelection(undefined)
    setContextMenu(undefined)
  }, [multiSelectActive])

  useEffect(() => () => {
    if (scrollFrameRef.current !== undefined) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  // Natural upward scroll pagination via top sentinel IntersectionObserver.
  useEffect(() => {
    if (!chat || !hasOlderTurns || loadingOlder || backfilling || !onLoadOlderTurns) return
    const sentinel = olderSentinelRef.current, root = logRef.current
    const Observer = sentinel?.ownerDocument.defaultView?.IntersectionObserver
    if (!sentinel || !root || !Observer) return
    const observer = new Observer(
      entries => {
        if (root.scrollHeight > root.clientHeight + 24 && entries.some(entry => entry.isIntersecting)) {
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
    backfilling,
    Boolean(onLoadOlderTurns),
  ])

  const captureBubbleSelection = (input: {
    readonly sessionRef: Ref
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
      sessionRef: input.sessionRef,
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
        sessionRef: meta.sessionRef,
        turnId: meta.turnId,
        itemId: meta.itemId,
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
    readonly sessionRef: Ref
    readonly turnId: string
    readonly itemId: string
    readonly scopedItemId: string
    readonly isHeadSegment: boolean
    readonly role: 'user-message' | 'assistant-message'
    readonly roleLabel: string
    readonly body: string
    readonly markdownBody: string
    readonly originSummary?: string
    readonly timestampMs?: number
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

    const items = buildMessageContextMenuItems({
      t,
      sessionRef: input.sessionRef,
      turnId: input.turnId,
      itemId: input.itemId,
      role: input.role,
      body: input.body,
      markdownBody: input.markdownBody,
      originSummary: input.originSummary,
      draftCandidate: input.draftCandidate,
      selectedExcerpt,
      selectedAnchor,
      busy,
      onCopy: onCopyMessage,
      onQuote: onQuoteMessage,
      onComment: onCommentMessage,
      onClearSelection: () => setSelection(undefined),
      onEditAsDraft,
      onEnterMultiSelect: multiSelect
        ? () => {
          setSelection(undefined)
          setContextMenu(undefined)
          multiSelect.enter(input.scopedItemId)
        }
        : undefined,
      onInspectTurnInTrace: input.isHeadSegment ? onInspectTurnInTrace : undefined,
    })

    const metaHeader = buildMessageContextMetaHeader({
      timestampMs: input.timestampMs,
      locale: resolveTimestampLocale(t),
      messageId: input.itemId,
    })

    setContextMenu({
      anchor: input.anchor,
      label: `${input.roleLabel} ${t('message.actions')}`,
      metaHeader,
      items,
      returnFocusEl: input.returnFocusEl,
    })
  }

  const openActivityContextMenu = (turnId: string, request: ActivityContextMenuRequest, isHeadSegment: boolean) => {
    const items = buildActivityContextMenuItems({
      t,
      turnId,
      request,
      busy,
      isToolKeptUnfolded: toolName => isExactToolKeptUnfolded(foldingRules, toolName),
      onToggleKeepToolUnfolded: toolName => {
        const next = toggleKeepToolUnfoldedRule(foldingRules, toolName)
        writeTurnFoldingRules(next.rules)
        setFoldingRules(next.rules)
      },
      onOpenFoldingRules: () => setFoldingDialogOpen(true),
      onCopy: onCopyMessage,
      onQuote: onQuoteMessage,
      onLocateStepInTrace: isHeadSegment ? onLocateStepInTrace : undefined,
    })
    if (items.length === 0) return
    setContextMenu({
      anchor: request.anchor,
      label: `${request.label} · ${t('activity.context.menu')}`,
      items,
      returnFocusEl: request.returnFocusEl,
    })
  }

  itemMetaRef.current.clear()

  const effectiveSegments: readonly StitchedContinuationSegment[] = stitchedSegments
    ?? (chat
      ? [{
        segmentKey: key(chat.ref),
        chat,
        isHead: true,
        leadingEvents: continuationView?.leading ?? [],
        trailingEvents: continuationView?.trailing ?? [],
      }]
      : [])
  const { preparedSegments, multiSelectJoinMap, hasAnyContent } = prepareStitchedTurnsWithMultiSelect({
    segments: effectiveSegments,
    foldingRules,
    headMcpAppItemIds: mcpAppItemIds,
    toolRenderers: activeToolRenderers,
    multiSelectActive,
    selectedIds: multiSelect?.selectedIds,
  })
  const hasAnyTurns = preparedSegments.some(item => item.turns.length > 0)
  const resolvedHistoryNotices: readonly ChatHistoryNoticeEntry[] = historyNotices
    ?? (error.trim()
      ? [{
        id: `session-error:${error.trim()}`,
        tone: 'error',
        message: error.trim(),
        ...(onDismissError ? { onDismiss: onDismissError, dismissLabel: t('history.error.dismiss') } : {}),
      }]
      : [])

  return (
    <>
      <div
        ref={logRef}
        className='cx-chat-log'
        data-multiselect-active={multiSelectActive ? 'true' : undefined}
        aria-label={t('history')}
        onScroll={e => {
          longPress.cancel()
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
              if (logRef.current) syncActiveTimelineEntry(logRef.current, onActiveEntryChange)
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
            ? (resolvedHistoryNotices.length === 0 && <p className='cx-log-empty'>{t('chat.loading')}</p>)
            : !hasAnyContent
            ? (resolvedHistoryNotices.length === 0 && <p className='cx-log-empty'>{t('no.messages')}</p>)
            : (
              <>
                {continuationView?.truncated && (
                  <p className='cx-notice cx-notice-subtle' role='status'>
                    {t('continuation.history.truncated')}
                  </p>
                )}
                {preparedSegments.map(({ segment: seg, turns: segTurns }) => (
                  <Fragment key={seg.segmentKey}>
                    {seg.leadingEvents.map(event => (
                      <ContinuationEventCard
                        key={event.eventId}
                        t={t}
                        event={event}
                        providerIcons={providerIcons}
                        highlighted={highlightedEntryId === event.eventId}
                        busy={busy}
                        onOpenPeer={onOpenContinuationPeer}
                      />
                    ))}
                    {segTurns.map(({ turn, scopedTurnId, showFooter, segments, codexUserViews }) => {
                      const lastRunIndex = segments.findLastIndex(segment => segment.kind === 'activity-run')
                      const lastTurnMessageId = resolveLastTurnMessageItemId(turn.items)
                      return (
                        <section
                          className='cx-turn'
                          key={scopedTurnId}
                          data-turn-id={scopedTurnId}
                          data-state={turn.state}
                          data-highlighted={highlightedEntryId === scopedTurnId ? 'true' : undefined}
                          tabIndex={-1}
                        >
                          <div className='cx-turn-items'>
                            {segments.map((segment, segmentIndex) => {
                              if (segment.kind !== 'message') {
                                const segKey = segment.kind === 'activity-run' ? segment.id : segment.item.id
                                return (
                                  <TurnActivitySegment
                                    key={segKey}
                                    t={t}
                                    segment={segment}
                                    segmentIndex={segmentIndex}
                                    lastRunIndex={lastRunIndex}
                                    turn={turn}
                                    isHeadSegment={seg.isHead}
                                    highlightedStepId={highlightedStepId}
                                    mcpApps={mcpApps}
                                    resolvedMcpApps={resolvedMcpApps}
                                    onCopyMessage={onCopyMessage}
                                    onOpenActivityContextMenu={openActivityContextMenu}
                                    onMcpAppMessage={onMcpAppMessage}
                                    onMcpAppModelContext={onMcpAppModelContext}
                                  />
                                )
                              }
                              const item = segment.item
                              const scopedItemId = scopedSegmentItemKey(seg.chat.ref, item.id, seg.isHead)
                              const codexUserView = item.kind === 'user-message'
                                ? codexUserViews.get(item.id)
                                : undefined
                              if (codexUserView?.suppressed) return null
                              const isLastTurnMessage = item.id === lastTurnMessageId
                              const envelope = parseMessageEnvelope(item.text ?? '')
                              if (isSystemNoticeEnvelope(envelope) && envelope.version !== 'plain') {
                                return (
                                  <article
                                    className='cx-chat-message'
                                    key={scopedItemId}
                                    data-role={item.kind}
                                    data-item-id={scopedItemId}
                                    data-envelope-notice='true'
                                    data-envelope-kind={envelope.header.kind}
                                  >
                                    <MessageEnvelopeNoticeRow
                                      parsed={envelope}
                                      t={t}
                                      onCopyRedacted={onCopyMessage}
                                    />
                                  </article>
                                )
                              }
                              const { body, literal, originSummary } = extractMessageCopyBody(item.text)
                              const codexStructured = codexUserView?.parsed
                              const codexImagePreviews = codexUserView?.imagePreviews ?? []
                              const envelopeBody = envelope.version === 'plain' ? envelope.raw : envelope.body
                              const displayBody = codexStructured ? codexStructured.requestText : envelopeBody
                              const markdownBody = literal ? envelope.raw : (envelopeBody || body)
                              const hasTextBody = body.trim().length > 0
                              const hasDisplayBody = displayBody.trim().length > 0
                              const attachmentSummary = parseUserAttachmentSummary(item)
                              const imageCount = codexUserView?.imageCount ?? attachmentSummary?.images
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
                              const draftCandidate = extractHistoricalDraftCandidate({ chat: seg.chat, turn, item })
                              const messageTimestampMs = resolveMessageTimestamp(item, turn)
                              const itemRec = item as unknown as Record<string, unknown>
                              const isItemInProgress = itemRec.streaming === true || itemRec.status === 'in-progress'
                              const isStreaming = (turn.state === 'in-progress' || isItemInProgress)
                                && item.kind === 'assistant-message'
                              const messageRole = item.kind as 'user-message' | 'assistant-message'
                              if (hasTextBody) {
                                itemMetaRef.current.set(scopedItemId, {
                                  sessionRef: seg.chat.ref,
                                  turnId: turn.id,
                                  itemId: item.id,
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
                                  sessionRef: seg.chat.ref,
                                  turnId: turn.id,
                                  itemId: item.id,
                                  scopedItemId,
                                  isHeadSegment: seg.isHead,
                                  role: messageRole,
                                  roleLabel,
                                  body,
                                  markdownBody,
                                  originSummary,
                                  timestampMs: messageTimestampMs,
                                  draftCandidate,
                                  articleEl: event.currentTarget,
                                  returnFocusEl: document.activeElement instanceof HTMLElement
                                    ? document.activeElement
                                    : event.currentTarget,
                                })
                              }

                              const isSelected = multiSelect?.selectedIds.has(scopedItemId) ?? false
                              const canMultiSelectItem = multiSelectActive && hasTextBody
                              const joinState = canMultiSelectItem && isSelected
                                ? multiSelectJoinMap?.get(scopedItemId)
                                : undefined
                              const hasFollowingActivity = messageRole === 'assistant-message'
                                && hasFollowingTurnActivity(segments, segmentIndex)
                              const showInlineBar = shouldShowInlineMessageActionBar({
                                role: messageRole,
                                isLastTurnMessage,
                                multiSelectActive,
                                turnState: turn.state,
                                hasFollowingActivity,
                                isStreaming,
                              })

                              const messageInnerNodes = (
                                <>
                                  {envelope.version !== 'plain' && (
                                    <MessageEnvelopeHeader
                                      parsed={envelope}
                                      t={t}
                                      onCopyRedacted={onCopyMessage}
                                    />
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
                                        {imageCountLabel && imageSummaryA11y && codexStructured
                                          && codexImagePreviews.length === 0 && (
                                          <div
                                            className='cx-user-attachment-summary'
                                            role='note'
                                            tabIndex={0}
                                            aria-label={imageSummaryA11y}
                                            title={imageSummaryA11y}
                                          >
                                            <Icon
                                              name='file'
                                              className='cx-attachment-summary-icon'
                                              aria-hidden='true'
                                            />
                                            <span>{imageCountLabel}</span>
                                          </div>
                                        )}
                                        {codexStructured && (
                                          <CodexStructuredCommentBadges
                                            parsed={codexStructured}
                                            imagePreviews={codexImagePreviews}
                                            t={t}
                                          />
                                        )}
                                        {(!codexStructured || hasDisplayBody) && (() => {
                                          const onCapture = (container: HTMLElement) => {
                                            if (!multiSelectActive) {
                                              captureBubbleSelection({
                                                sessionRef: seg.chat.ref,
                                                turnId: turn.id,
                                                itemId: item.id,
                                                role: messageRole,
                                                body,
                                                originSummary,
                                                container,
                                              })
                                            }
                                          }
                                          return (
                                            <div
                                              className='cx-message-selectable'
                                              onMouseUp={e => onCapture(e.currentTarget)}
                                              onKeyUp={e => onCapture(e.currentTarget)}
                                              onTouchEnd={e => onCapture(e.currentTarget)}
                                            >
                                              <MessageContent
                                                text={displayBody}
                                                literal={literal}
                                                streaming={isStreaming}
                                                t={t}
                                              />
                                            </div>
                                          )
                                        })()}
                                        {imageCountLabel && imageSummaryA11y && !codexStructured && (
                                          <div
                                            className='cx-user-attachment-summary'
                                            role='note'
                                            tabIndex={0}
                                            aria-label={imageSummaryA11y}
                                            title={imageSummaryA11y}
                                          >
                                            <Icon
                                              name='file'
                                              className='cx-attachment-summary-icon'
                                              aria-hidden='true'
                                            />
                                            <span>{imageCountLabel}</span>
                                          </div>
                                        )}
                                      </>
                                    )}
                                  {showInlineBar && (
                                    <MessageActionBar
                                      t={t}
                                      body={body}
                                      role={messageRole}
                                      originSummary={originSummary}
                                      messageId={item.id}
                                      timestampMs={messageTimestampMs}
                                      disabled={busy}
                                      onCopy={onCopyMessage}
                                      onQuote={excerpt =>
                                        onQuoteMessage({
                                          excerpt,
                                          role: messageRole,
                                          originSummary,
                                          turnId: turn.id,
                                          messageId: item.id,
                                        })}
                                      onComment={excerpt =>
                                        onCommentMessage(
                                          buildWholeMessageAnnotationTarget({
                                            sessionRef: seg.chat.ref,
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
                                      onEnterMultiSelect={multiSelect
                                        ? () => multiSelect.enter(scopedItemId)
                                        : undefined}
                                    />
                                  )}
                                </>
                              )

                              return (
                                <article
                                  className='cx-chat-message'
                                  key={scopedItemId}
                                  data-role={item.kind}
                                  data-item-id={scopedItemId}
                                  data-turn-last-message={isLastTurnMessage ? 'true' : undefined}
                                  data-multiselect={canMultiSelectItem ? 'true' : undefined}
                                  data-selected={canMultiSelectItem && isSelected ? 'true' : undefined}
                                  data-multiselect-selected={canMultiSelectItem && isSelected ? 'true' : undefined}
                                  data-select-join-top={joinState?.top ? 'true' : undefined}
                                  data-select-join-bottom={joinState?.bottom ? 'true' : undefined}
                                  aria-label={articleLabel}
                                  aria-selected={canMultiSelectItem ? isSelected : undefined}
                                  onPointerDown={event => {
                                    if (hasTextBody && !multiSelectActive) longPress.onPointerDown(scopedItemId, event)
                                  }}
                                  onPointerMove={longPress.onPointerMove}
                                  onPointerUp={longPress.onPointerEnd}
                                  onPointerCancel={longPress.onPointerEnd}
                                  onClick={event => {
                                    if (!canMultiSelectItem || !multiSelect) return
                                    if (longPress.consumeSuppressedClick(scopedItemId)) {
                                      event.preventDefault()
                                      event.stopPropagation()
                                      return
                                    }
                                    event.preventDefault()
                                    multiSelect.toggle(scopedItemId, event.shiftKey, orderedSelectableIds)
                                  }}
                                  onKeyDown={handleArticleKeyDown}
                                  onContextMenu={event => {
                                    if (multiSelectActive || !hasTextBody || event.shiftKey) return
                                    if (
                                      event.target instanceof Element
                                      && event.target.closest('input, textarea, [contenteditable="true"]')
                                    ) {
                                      return
                                    }
                                    event.preventDefault()
                                    openMessageContextMenu({
                                      anchor: { x: event.clientX, y: event.clientY },
                                      sessionRef: seg.chat.ref,
                                      turnId: turn.id,
                                      itemId: item.id,
                                      scopedItemId,
                                      isHeadSegment: seg.isHead,
                                      role: messageRole,
                                      roleLabel,
                                      body,
                                      markdownBody,
                                      originSummary,
                                      timestampMs: messageTimestampMs,
                                      draftCandidate,
                                      articleEl: event.currentTarget,
                                      returnFocusEl: document.activeElement instanceof HTMLElement
                                        ? document.activeElement
                                        : null,
                                    })
                                  }}
                                >
                                  {canMultiSelectItem
                                    ? (
                                      <>
                                        <button
                                          type='button'
                                          role='checkbox'
                                          className='cx-msg-select-check'
                                          aria-checked={isSelected}
                                          aria-label={isSelected
                                            ? t('multiselect.checkbox.unselect')
                                            : t('multiselect.checkbox.select')}
                                          onClick={event => {
                                            event.stopPropagation()
                                            multiSelect?.toggle(scopedItemId, event.shiftKey, orderedSelectableIds)
                                          }}
                                        >
                                          <CheckGlyphIcon />
                                        </button>
                                        <div className='cx-msg-select-content' data-role={item.kind}>
                                          {messageInnerNodes}
                                        </div>
                                      </>
                                    )
                                    : messageInnerNodes}
                                </article>
                              )
                            })}
                          </div>
                          {showFooter && (
                            <div className='cx-turn-footer'>
                              <span className='cx-turn-state' data-state={turn.state}>{stateLabel(turn.state, t)}</span>
                            </div>
                          )}
                        </section>
                      )
                    })}
                    {seg.transitionToNext && (
                      <ContinuationEventCard
                        key={seg.transitionToNext.eventId}
                        t={t}
                        event={seg.transitionToNext}
                        providerIcons={providerIcons}
                        highlighted={highlightedEntryId === seg.transitionToNext.eventId}
                        busy={busy}
                        onOpenPeer={onOpenContinuationPeer}
                      />
                    )}
                    {seg.trailingEvents.map(event => (
                      <ContinuationEventCard
                        key={event.eventId}
                        t={t}
                        event={event}
                        providerIcons={providerIcons}
                        highlighted={highlightedEntryId === event.eventId}
                        busy={busy}
                        onOpenPeer={onOpenContinuationPeer}
                      />
                    ))}
                  </Fragment>
                ))}
                {!hasAnyTurns && <p className='cx-log-empty'>{t('no.messages')}</p>}
              </>
            )}
          <ChatHistoryNoticeList entries={resolvedHistoryNotices} />
        </div>
      </div>
      {!multiSelectActive && (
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
      )}
      <MessageContextMenu
        open={contextMenu !== undefined}
        anchor={contextMenu?.anchor}
        label={contextMenu?.label ?? t('message.actions')}
        metaHeader={contextMenu?.metaHeader}
        items={contextMenu?.items ?? []}
        returnFocusEl={contextMenu?.returnFocusEl}
        onClose={() => setContextMenu(undefined)}
      />
      <DisplayRulesDialog
        t={t}
        open={foldingDialogOpen}
        initialTab='folding'
        onClose={() => setFoldingDialogOpen(false)}
      />
    </>
  )
}
