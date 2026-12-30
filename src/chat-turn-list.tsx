import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { Fragment, memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { ActivityContextMenuRequest } from './activity-run-group.js'
import type { ProviderIconMap } from './brand-icons.js'
import { buildActivityContextMenuItems, buildMessageContextMenuItems } from './chat-context-menu-builders.js'
import { type ChatHistoryNoticeEntry, ChatHistoryNoticeList } from './chat-history-error.js'
import {
  type CaptureBubbleSelectionInput,
  ChatTurnItem,
  type OpenMessageContextMenuInput,
  type TurnMessageMeta,
} from './chat-turn-item.js'
import { ContinuationEventCard } from './continuation-event-card.js'
import type { ResolvedContinuationView } from './continuation-history.js'
import {
  prepareStitchedTurnsWithMultiSelect,
  type StitchedContinuationSegment,
  syncActiveTimelineEntry,
} from './continuation-timeline.js'
import { DisplayRulesDialog } from './display-rules-dialog.js'
import type { DelegatedSessionLookup } from './delegated-session-target.js'
import type { HistoricalDraftCandidate } from './edit-as-draft.js'
import { type CapturedMessageSelection, FloatingSelectionBar } from './floating-selection-bar.js'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import {
  type McpAppModelContextUpdateRequest,
  type McpAppUiMessageRequest,
  useMcpAppTurnResolver,
} from './mcp-app-composer.js'
import { type ContextMenuAction, MessageContextMenu } from './message-context-menu.js'
import { type FullscreenMessagePayload, MessageFullscreenModal } from './message-fullscreen-modal.js'
import {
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
  resolveTimestampLocale,
} from './message-timestamp.js'
import type { ParsedSentQuote } from './quote-attachment.js'
import { key, type Ref } from './session.js'
import { type OptimisticSendActions, OptimisticSendList } from './optimistic-send-list.js'
import type { OptimisticSendEntry } from './optimistic-sends-store.js'
import { type PluginHydrationTracker, usePluginHydrationPending } from './plugin-renderer-pending.js'
import { useToolRenderersState } from './tool-presentation-ui.js'
import type { ConversationsToolRenderersService } from './tool-renderers.js'
import type { MessageMultiSelectController } from './use-message-multiselect.js'
import { resolveInterruptedTurnPresentation } from './turn-running-indicator.js'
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
  readonly optimisticSends?: readonly OptimisticSendEntry[]
  readonly optimisticSendActions?: OptimisticSendActions
  readonly onDismissError?: () => void
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly busy: boolean
  readonly hasOlderTurns?: boolean
  readonly loadingOlder?: boolean
  readonly hasNewerTurns?: boolean
  readonly loadingNewer?: boolean
  readonly loadingDelayed?: boolean
  readonly continuationView?: ResolvedContinuationView
  readonly stitchedSegments?: readonly StitchedContinuationSegment[]
  readonly providerIcons?: ProviderIconMap
  readonly highlightedEntryId?: string
  readonly highlightedStepId?: string
  readonly onLoadOlderTurns?: () => void
  readonly onLoadNewerTurns?: () => void
  readonly onClearOlderLoadFailure?: () => void
  readonly onScrollStickChange: (stickBottom: boolean) => void
  readonly onActiveEntryChange?: (entryId: string | undefined) => void
  readonly onCopyMessage: (text: string) => void
  readonly onQuoteMessage?: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
    readonly turnId?: string
    readonly messageId?: string
  }) => void
  readonly onJumpToQuote?: (quote: ParsedSentQuote, sourceTurnId?: string) => boolean | void
  readonly onCommentMessage?: (target: MessageCommentTarget) => void
  readonly onAddAnnotation?: (target: MessageCommentTarget, comment: string) => string | undefined
  readonly onEditAsDraft?: (candidate: HistoricalDraftCandidate) => void
  readonly onOpenContinuationPeer?: (peerRef: Ref) => Promise<string | undefined>
  readonly delegatedSessionLookup?: DelegatedSessionLookup
  readonly onOpenSession?: (ref: Ref) => Promise<void> | void
  readonly onInspectTurnInTrace?: (turnId: string, preferredStepId?: string) => void
  readonly onLocateStepInTrace?: (turnId: string, stepId: string) => void
  readonly onMcpAppMessage?: (
    req: McpAppUiMessageRequest,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  readonly onMcpAppModelContext?: (req: McpAppModelContextUpdateRequest) => Promise<void> | void
  readonly onContinueInterrupted?: () => void
  readonly multiSelect?: MessageMultiSelectController
  readonly orderedSelectableIds?: readonly string[]
  readonly toolRenderers?: ConversationsToolRenderersService
  readonly pluginHydrationTracker?: PluginHydrationTracker
}

export const ChatTurnList = memo(function ChatTurnList({
  t,
  platform,
  chat,
  error,
  historyNotices,
  optimisticSends = [],
  optimisticSendActions,
  onDismissError,
  logRef,
  busy,
  hasOlderTurns = false,
  loadingOlder = false,
  hasNewerTurns = false,
  loadingNewer = false,
  loadingDelayed = true,
  continuationView,
  stitchedSegments,
  providerIcons,
  highlightedEntryId,
  highlightedStepId,
  onLoadOlderTurns,
  onLoadNewerTurns,
  onClearOlderLoadFailure,
  onScrollStickChange,
  onActiveEntryChange,
  onCopyMessage,
  onQuoteMessage,
  onJumpToQuote,
  onCommentMessage,
  onAddAnnotation,
  onEditAsDraft,
  onOpenContinuationPeer,
  delegatedSessionLookup,
  onOpenSession,
  onInspectTurnInTrace,
  onLocateStepInTrace,
  onMcpAppMessage,
  onMcpAppModelContext,
  onContinueInterrupted,
  multiSelect,
  orderedSelectableIds,
  toolRenderers,
  pluginHydrationTracker,
}: Props) {
  const { registry: activeToolRenderers, revision: toolRenderersRevision } = useToolRenderersState(toolRenderers)
  const pluginHydrationPending = usePluginHydrationPending(pluginHydrationTracker)
  const sawPendingHydrationRef = useRef(false)
  if (pluginHydrationPending) sawPendingHydrationRef.current = true
  const pluginHydratedReveal = sawPendingHydrationRef.current && !pluginHydrationPending
  const [selection, setSelection] = useState<CapturedMessageSelection | undefined>(undefined)
  const [contextMenu, setContextMenu] = useState<OpenContextMenuState | undefined>(undefined)
  const [foldingRules, setFoldingRules] = useState<readonly TurnFoldingRule[]>(() => readTurnFoldingRules())
  const [foldingDialogOpen, setFoldingDialogOpen] = useState(false)
  const scrollFrameRef = useRef<number | undefined>(undefined)
  const multiSelectActive = multiSelect?.active === true
  const multiSelectRef = useRef(multiSelect)
  multiSelectRef.current = multiSelect
  const orderedSelectableIdsRef = useRef(orderedSelectableIds)
  orderedSelectableIdsRef.current = orderedSelectableIds
  const longPress = useMessageLongPress({
    enabled: multiSelect !== undefined && !multiSelectActive,
    onLongPress: itemId => {
      setSelection(undefined)
      setContextMenu(undefined)
      multiSelectRef.current?.enter(itemId)
    },
  })
  const longPressRef = useRef(longPress)
  longPressRef.current = longPress
  const { mcpApps, resolvedItems: resolvedMcpApps, resolvedItemIds: mcpAppItemIds } = useMcpAppTurnResolver(
    platform,
    chat?.turns,
  )

  useEffect(() => subscribeTurnFoldingRules(() => setFoldingRules(readTurnFoldingRules())), [])
  const selectionBarRef = useRef<HTMLDivElement>(null)
  const olderSentinelRef = useRef<HTMLDivElement>(null)
  const newerSentinelRef = useRef<HTMLDivElement>(null)
  const onLoadOlderRef = useRef(onLoadOlderTurns)
  onLoadOlderRef.current = onLoadOlderTurns
  const onLoadNewerRef = useRef(onLoadNewerTurns)
  onLoadNewerRef.current = onLoadNewerTurns
  const onActiveEntryChangeRef = useRef(onActiveEntryChange)
  onActiveEntryChangeRef.current = onActiveEntryChange
  const hasActiveIntersectionRef = useRef(false)
  const itemMetaRef = useRef(new Map<string, TurnMessageMeta>())

  // Stable refs for callbacks passed into memoized ChatTurnItem so untouched turns never re-render.
  const latestStateRef = useRef({
    t,
    chat,
    busy,
    selection,
    foldingRules,
    onCopyMessage,
    onQuoteMessage,
    onJumpToQuote,
    onCommentMessage,
    onEditAsDraft,
    onOpenSession,
    onInspectTurnInTrace,
    onLocateStepInTrace,
    onMcpAppMessage,
    onMcpAppModelContext,
    onContinueInterrupted,
  })
  latestStateRef.current = {
    t,
    chat,
    busy,
    selection,
    foldingRules,
    onCopyMessage,
    onQuoteMessage,
    onJumpToQuote,
    onCommentMessage,
    onEditAsDraft,
    onOpenSession,
    onInspectTurnInTrace,
    onLocateStepInTrace,
    onMcpAppMessage,
    onMcpAppModelContext,
    onContinueInterrupted,
  }

  useEffect(() => {
    setSelection(undefined)
    setContextMenu(undefined)
    setFullscreenMessage(undefined)
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId])

  useEffect(() => {
    if (!multiSelectActive) return
    setSelection(undefined)
    setContextMenu(undefined)
  }, [multiSelectActive])

  useEffect(() => () => {
    if (scrollFrameRef.current !== undefined) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  // Natural upward scroll pagination via top sentinel IntersectionObserver (280px prefetch margin).
  useEffect(() => {
    if (!chat || !hasOlderTurns || loadingOlder || !onLoadOlderTurns) return
    const sentinel = olderSentinelRef.current, root = logRef.current
    const Observer = sentinel?.ownerDocument.defaultView?.IntersectionObserver
    if (!sentinel || !root || !Observer) return
    const observer = new Observer(
      entries => {
        if (root.scrollHeight > root.clientHeight + 24 && entries.some(entry => entry.isIntersecting)) {
          onLoadOlderRef.current?.()
        }
      },
      { root, rootMargin: '280px 0px 0px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [
    chat?.ref.providerId,
    chat?.ref.remoteSessionId,
    chat?.turns.length,
    chat?.turns[0]?.id,
    hasOlderTurns,
    loadingOlder,
    Boolean(onLoadOlderTurns),
  ])

  // Seamless downward scroll pagination when browsing a detached historical jump window.
  useEffect(() => {
    if (!chat || !hasNewerTurns || loadingNewer || !onLoadNewerTurns) return
    const sentinel = newerSentinelRef.current, root = logRef.current
    const Observer = sentinel?.ownerDocument.defaultView?.IntersectionObserver
    if (!sentinel || !root || !Observer) return
    const observer = new Observer(
      entries => {
        if (root.scrollHeight > root.clientHeight + 24 && entries.some(entry => entry.isIntersecting)) {
          onLoadNewerRef.current?.()
        }
      },
      { root, rootMargin: '0px 0px 280px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [
    chat?.ref.providerId,
    chat?.ref.remoteSessionId,
    chat?.turns.length,
    chat?.turns.at(-1)?.id,
    hasNewerTurns,
    loadingNewer,
    Boolean(onLoadNewerTurns),
  ])

  const effectiveSegments: readonly StitchedContinuationSegment[] = useMemo(
    () =>
      stitchedSegments
        ?? (chat
          ? [{
            segmentKey: key(chat.ref),
            chat,
            isHead: true,
            leadingEvents: continuationView?.leading ?? [],
            trailingEvents: continuationView?.trailing ?? [],
          }]
          : []),
    [stitchedSegments, chat, continuationView?.leading, continuationView?.trailing],
  )

  const { preparedSegments, multiSelectJoinMap, hasAnyContent } = useMemo(
    () =>
      prepareStitchedTurnsWithMultiSelect({
        segments: effectiveSegments,
        foldingRules,
        headMcpAppItemIds: mcpAppItemIds,
        toolRenderers: activeToolRenderers,
        pluginHydrationPending,
        multiSelectActive,
        selectedIds: multiSelect?.selectedIds,
      }),
    [
      effectiveSegments,
      foldingRules,
      mcpAppItemIds,
      activeToolRenderers,
      toolRenderersRevision,
      pluginHydrationPending,
      multiSelectActive,
      multiSelect?.selectedIds,
    ],
  )

  const turnsLayoutSig = useMemo(
    () =>
      preparedSegments
        .map(s =>
          `${s.segment.segmentKey}:${s.turns.length}:${s.turns[0]?.scopedTurnId ?? ''}:${
            s.turns.at(-1)?.scopedTurnId ?? ''
          }`
        )
        .join('|'),
    [preparedSegments],
  )

  // Track active timeline entry asynchronously via IntersectionObserver (zero forced layout during scroll).
  useEffect(() => {
    const root = logRef.current
    const Observer = root?.ownerDocument.defaultView?.IntersectionObserver
    if (!root || !Observer || !onActiveEntryChangeRef.current) {
      hasActiveIntersectionRef.current = false
      return
    }
    const items = Array.from(root.querySelectorAll<HTMLElement>('[data-turn-id], [data-continuation-id]'))
    if (items.length === 0) {
      hasActiveIntersectionRef.current = false
      return
    }
    hasActiveIntersectionRef.current = true
    const visibleTopById = new Map<string, number>()
    const observer = new Observer(
      ioEntries => {
        const rootTop = ioEntries[0]?.rootBounds?.top ?? 0
        for (const entry of ioEntries) {
          const el = entry.target as HTMLElement
          const id = el.dataset.turnId ?? el.dataset.continuationId
          if (!id) continue
          if (entry.isIntersecting) {
            visibleTopById.set(id, entry.boundingClientRect.top - rootTop)
          } else {
            visibleTopById.delete(id)
          }
        }
        const cb = onActiveEntryChangeRef.current
        if (!cb) return
        if (root.scrollHeight > root.clientHeight + 8 && root.scrollHeight - root.scrollTop - root.clientHeight <= 8) {
          const last = items.at(-1)
          cb(last?.dataset.turnId ?? last?.dataset.continuationId)
          return
        }
        if (visibleTopById.size === 0) return
        let bestBelowAnchor: { readonly id: string; readonly top: number } | undefined
        let firstVisible: { readonly id: string; readonly top: number } | undefined
        for (const [id, relTop] of visibleTopById) {
          if (relTop <= 72 && (!bestBelowAnchor || relTop > bestBelowAnchor.top)) {
            bestBelowAnchor = { id, top: relTop }
          }
          if (!firstVisible || relTop < firstVisible.top) {
            firstVisible = { id, top: relTop }
          }
        }
        const winner = bestBelowAnchor ?? firstVisible
        if (winner) cb(winner.id)
      },
      { root, threshold: [0, 0.1, 0.5] },
    )
    for (const el of items) observer.observe(el)
    return () => {
      hasActiveIntersectionRef.current = false
      observer.disconnect()
    }
  }, [turnsLayoutSig, Boolean(onActiveEntryChange)])

  const captureBubbleSelection = useCallback((input: CaptureBubbleSelectionInput) => {
    if (!latestStateRef.current.chat) return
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
  }, [])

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
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId, captureBubbleSelection])

  const openMessageContextMenu = useCallback((input: OpenMessageContextMenuInput) => {
    const s = latestStateRef.current
    if (!s.chat || !input.body.trim()) return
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
    } else if (s.selection?.itemId === input.itemId && s.selection.excerpt) {
      selectedExcerpt = s.selection.excerpt
      selectedAnchor = {
        ...(s.selection.startOffset !== undefined && s.selection.endOffset !== undefined
          ? { startOffset: s.selection.startOffset, endOffset: s.selection.endOffset }
          : {}),
        ...(s.selection.occurrenceIndex !== undefined && s.selection.occurrenceCount !== undefined
          ? { occurrenceIndex: s.selection.occurrenceIndex, occurrenceCount: s.selection.occurrenceCount }
          : {}),
        ...(s.selection.occurrenceContext ? { occurrenceContext: s.selection.occurrenceContext } : {}),
      }
    }

    const items = buildMessageContextMenuItems({
      t: s.t,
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
      busy: s.busy,
      onCopy: s.onCopyMessage,
      onQuote: s.onQuoteMessage,
      onComment: s.onCommentMessage,
      onClearSelection: () => setSelection(undefined),
      onEditAsDraft: s.onEditAsDraft,
      onEnterMultiSelect: multiSelectRef.current
        ? () => {
          setSelection(undefined)
          setContextMenu(undefined)
          multiSelectRef.current?.enter(input.scopedItemId)
        }
        : undefined,
      onInspectTurnInTrace: input.isHeadSegment ? s.onInspectTurnInTrace : undefined,
      onViewFullscreen: () =>
        setFullscreenMessage({
          id: input.scopedItemId,
          role: input.role,
          displayBody: input.displayBody,
          copyBody: input.body,
          literal: input.literal,
          originSummary: input.originSummary,
          timestampMs: input.timestampMs,
          returnFocusEl: input.returnFocusEl,
        }),
    })

    const metaHeader = buildMessageContextMetaHeader({
      timestampMs: input.timestampMs,
      locale: resolveTimestampLocale(s.t),
      messageId: input.itemId,
    })

    setContextMenu({
      anchor: input.anchor,
      label: `${input.roleLabel} ${s.t('message.actions')}`,
      metaHeader,
      items,
      returnFocusEl: input.returnFocusEl,
    })
  }, [])

  const openActivityContextMenu = useCallback(
    (turnId: string, request: ActivityContextMenuRequest, isHeadSegment: boolean) => {
      const s = latestStateRef.current
      const items = buildActivityContextMenuItems({
        t: s.t,
        turnId,
        request,
        busy: s.busy,
        isToolKeptUnfolded: toolName => isExactToolKeptUnfolded(s.foldingRules, toolName),
        onToggleKeepToolUnfolded: toolName => {
          const next = toggleKeepToolUnfoldedRule(s.foldingRules, toolName)
          writeTurnFoldingRules(next.rules)
          setFoldingRules(next.rules)
        },
        onOpenFoldingRules: () => setFoldingDialogOpen(true),
        onCopy: s.onCopyMessage,
        onQuote: s.onQuoteMessage,
        onLocateStepInTrace: isHeadSegment ? s.onLocateStepInTrace : undefined,
      })
      if (items.length === 0) return
      setContextMenu({
        anchor: request.anchor,
        label: `${request.label} · ${s.t('activity.context.menu')}`,
        items,
        returnFocusEl: request.returnFocusEl,
      })
    },
    [],
  )

  const handleRegisterItemMeta = useCallback((scopedItemId: string, meta: TurnMessageMeta) => {
    itemMetaRef.current.set(scopedItemId, meta)
  }, [])
  const [fullscreenMessage, setFullscreenMessage] = useState<FullscreenMessagePayload | undefined>(undefined)
  const [expandedUserBubbleIds, setExpandedUserBubbleIds] = useState<ReadonlySet<string>>(() => new Set())
  const handleToggleUserBubbleExpanded = useCallback((scopedItemId: string, nextExpanded: boolean) => {
    setExpandedUserBubbleIds(current => {
      const has = current.has(scopedItemId)
      if (nextExpanded === has) return current
      const next = new Set(current)
      if (nextExpanded) next.add(scopedItemId)
      else next.delete(scopedItemId)
      return next
    })
  }, [])
  const handleOpenMessageFullscreen = useCallback((payload: FullscreenMessagePayload) => {
    setFullscreenMessage(payload)
  }, [])
  const handleCopyStable = useCallback((text: string) => latestStateRef.current.onCopyMessage(text), [])
  const handleQuoteStable = useCallback(
    (input: Parameters<NonNullable<Props['onQuoteMessage']>>[0]) => latestStateRef.current.onQuoteMessage?.(input),
    [],
  )
  const handleJumpToQuoteStable = useCallback(
    (quote: ParsedSentQuote, sourceTurnId?: string) => latestStateRef.current.onJumpToQuote?.(quote, sourceTurnId),
    [],
  )
  const handleCommentStable = useCallback(
    (target: MessageCommentTarget) => latestStateRef.current.onCommentMessage?.(target),
    [],
  )
  const handleEditAsDraftStable = useCallback(
    (candidate: HistoricalDraftCandidate) => latestStateRef.current.onEditAsDraft?.(candidate),
    [],
  )
  const handleOpenSessionStable = useCallback(
    (ref: Ref) => latestStateRef.current.onOpenSession?.(ref),
    [],
  )
  const handleInspectTurnInTraceStable = useCallback(
    (turnId: string, preferredStepId?: string) =>
      latestStateRef.current.onInspectTurnInTrace?.(turnId, preferredStepId),
    [],
  )
  const handleMcpAppMessageStable = useCallback(
    (req: McpAppUiMessageRequest) => latestStateRef.current.onMcpAppMessage?.(req),
    [],
  )
  const handleMcpAppModelContextStable = useCallback(
    (req: McpAppModelContextUpdateRequest) => latestStateRef.current.onMcpAppModelContext?.(req),
    [],
  )
  const handleLongPressDownStable = useCallback(
    (scopedItemId: string, event: Parameters<typeof longPress.onPointerDown>[1]) =>
      longPressRef.current.onPointerDown(scopedItemId, event),
    [],
  )
  const handleLongPressMoveStable = useCallback(
    (event: Parameters<typeof longPress.onPointerMove>[0]) => longPressRef.current.onPointerMove(event),
    [],
  )
  const handleLongPressEndStable = useCallback(
    (event: Parameters<typeof longPress.onPointerEnd>[0]) => longPressRef.current.onPointerEnd(event),
    [],
  )
  const handleConsumeSuppressedClickStable = useCallback(
    (scopedItemId: string) => longPressRef.current.consumeSuppressedClick(scopedItemId),
    [],
  )
  const handleToggleMultiSelectStable = useCallback((scopedItemId: string, shiftKey: boolean) => {
    multiSelectRef.current?.toggle(scopedItemId, shiftKey, orderedSelectableIdsRef.current)
  }, [])
  const handleEnterMultiSelectStable = useCallback((scopedItemId: string) => {
    multiSelectRef.current?.enter(scopedItemId)
  }, [])
  const handleContinueInterruptedStable = useCallback(() => {
    latestStateRef.current.onContinueInterrupted?.()
  }, [])

  const hasAnyTurns = preparedSegments.some(item => item.turns.length > 0)
  const lastPreparedSegment = preparedSegments.at(-1)
  const lastTurnInterrupted = Boolean(
    lastPreparedSegment?.segment.isHead
      && !hasNewerTurns
      && lastPreparedSegment.turns.at(-1)?.turn.state === 'interrupted',
  )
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
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
          onScrollStickChange(!hasNewerTurns && distFromBottom < 96)
          if (el.scrollTop > 260) {
            onClearOlderLoadFailure?.()
          }
          if (
            hasOlderTurns && !loadingOlder && onLoadOlderTurns && el.scrollTop <= 240
            && el.scrollHeight > el.clientHeight + 24
          ) {
            onLoadOlderTurns()
          }
          if (
            hasNewerTurns && !loadingNewer && onLoadNewerTurns && distFromBottom <= 240
            && el.scrollHeight > el.clientHeight + 24
          ) {
            onLoadNewerTurns()
          }
          if (onActiveEntryChange && !hasActiveIntersectionRef.current && scrollFrameRef.current === undefined) {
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
            ? (resolvedHistoryNotices.length === 0 && (
              <HostLoadingState
                variant='panel'
                label={t('chat.loading')}
                delayed={loadingDelayed}
                fallback={<p className='cx-log-empty'>{t('chat.loading')}</p>}
              />
            ))
            : !hasAnyContent
            ? (resolvedHistoryNotices.length === 0 && optimisticSends.length === 0
              && <p className='cx-log-empty'>{t('no.messages')}</p>)
            : (
              <>
                {continuationView?.truncated && (
                  <p className='cx-notice cx-notice-subtle' role='status'>
                    {t('continuation.history.truncated')}
                  </p>
                )}
                {preparedSegments.map(({ segment: seg, turns: segTurns }, segIdx) => (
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
                    {segTurns.map((prepared, turnIdx) => {
                      const { turn, scopedTurnId, showFooter, segments, codexUserViews } = prepared
                      const interruptedPres = resolveInterruptedTurnPresentation({
                        turn,
                        prevTurn: segTurns[turnIdx - 1]?.turn,
                        nextTurn: segTurns[turnIdx + 1]?.turn,
                        isHeadSegment: seg.isHead,
                        hasNewerTurns,
                        isLastSegment: segIdx === preparedSegments.length - 1,
                        isLastTurnInSegment: turnIdx === segTurns.length - 1,
                        optimisticSends,
                        hasContinueAction: Boolean(onContinueInterrupted),
                      })
                      return (
                        <ChatTurnItem
                          key={scopedTurnId}
                          t={t}
                          segmentChat={seg.chat}
                          isHeadSegment={seg.isHead}
                          prepared={prepared}
                          turn={turn}
                          scopedTurnId={scopedTurnId}
                          showFooter={showFooter}
                          suppressInterruptedFooter={interruptedPres.suppressInterruptedFooter}
                          canContinueInterrupted={interruptedPres.canContinueInline}
                          continuedFromInterrupted={interruptedPres.continuedFromInterrupted}
                          onContinueInterrupted={interruptedPres.canContinueInline
                            ? handleContinueInterruptedStable
                            : undefined}
                          segments={segments}
                          codexUserViews={codexUserViews}
                          highlighted={highlightedEntryId === scopedTurnId}
                          highlightedStepId={highlightedStepId && turn.items.some(i => i.id === highlightedStepId)
                            ? highlightedStepId
                            : undefined}
                          pluginHydrationPending={pluginHydrationPending}
                          pluginHydratedReveal={pluginHydratedReveal}
                          busy={busy}
                          multiSelectEnabled={multiSelect !== undefined}
                          multiSelectActive={multiSelectActive}
                          selectedIds={multiSelectActive ? multiSelect?.selectedIds : undefined}
                          multiSelectJoinMap={multiSelectActive ? multiSelectJoinMap : undefined}
                          mcpApps={mcpApps}
                          resolvedMcpApps={resolvedMcpApps}
                          onRegisterItemMeta={handleRegisterItemMeta}
                          onCaptureBubbleSelection={captureBubbleSelection}
                          onOpenMessageContextMenu={openMessageContextMenu}
                          onOpenActivityContextMenu={openActivityContextMenu}
                          onLongPressPointerDown={handleLongPressDownStable}
                          onLongPressPointerMove={handleLongPressMoveStable}
                          onLongPressPointerEnd={handleLongPressEndStable}
                          onConsumeSuppressedClick={handleConsumeSuppressedClickStable}
                          onToggleMultiSelect={handleToggleMultiSelectStable}
                          onEnterMultiSelect={handleEnterMultiSelectStable}
                          onCopyMessage={handleCopyStable}
                          onQuoteMessage={onQuoteMessage ? handleQuoteStable : undefined}
                          onJumpToQuote={onJumpToQuote ? handleJumpToQuoteStable : undefined}
                          onCommentMessage={onCommentMessage ? handleCommentStable : undefined}
                          onEditAsDraft={onEditAsDraft ? handleEditAsDraftStable : undefined}
                          delegatedSessionLookup={delegatedSessionLookup}
                          onOpenSession={onOpenSession ? handleOpenSessionStable : undefined}
                          onInspectTurnInTrace={onInspectTurnInTrace ? handleInspectTurnInTraceStable : undefined}
                          expandedUserBubbleIds={expandedUserBubbleIds}
                          onToggleUserBubbleExpanded={handleToggleUserBubbleExpanded}
                          onOpenMessageFullscreen={handleOpenMessageFullscreen}
                          onMcpAppMessage={onMcpAppMessage ? handleMcpAppMessageStable : undefined}
                          onMcpAppModelContext={onMcpAppModelContext ? handleMcpAppModelContextStable : undefined}
                        />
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
                {!hasAnyTurns && optimisticSends.length === 0 && <p className='cx-log-empty'>{t('no.messages')}</p>}
              </>
            )}
          <OptimisticSendList
            t={t}
            entries={optimisticSends}
            busy={busy}
            lastTurnInterrupted={lastTurnInterrupted}
            actions={optimisticSendActions}
            expandedUserBubbleIds={expandedUserBubbleIds}
            onToggleUserBubbleExpanded={handleToggleUserBubbleExpanded}
            onOpenMessageFullscreen={handleOpenMessageFullscreen}
          />
          <ChatHistoryNoticeList entries={resolvedHistoryNotices} />
        </div>
        {chat && hasNewerTurns && onLoadNewerTurns && (
          <div
            ref={newerSentinelRef}
            className='cx-newer-turns-sentinel'
            data-loading={loadingNewer ? 'true' : undefined}
            role={loadingNewer ? 'status' : undefined}
            aria-label={loadingNewer ? t('history.loading.newer') : undefined}
            aria-hidden={!loadingNewer || undefined}
          >
            {loadingNewer && <span className='cx-scroll-loading-bar' />}
          </div>
        )}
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
          onAddAnnotation={onAddAnnotation || onCommentMessage
            ? (target, comment) => {
              if (onAddAnnotation) return onAddAnnotation(target, comment)
              onCommentMessage?.(target)
              return undefined
            }
            : undefined}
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
      <MessageFullscreenModal
        t={t}
        message={fullscreenMessage}
        onCopy={handleCopyStable}
        onClose={() => setFullscreenMessage(undefined)}
      />
    </>
  )
})
