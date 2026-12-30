import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { type RefObject, useCallback, useEffect } from 'cordisx/react'
import type { ProviderIconMap } from './brand-icons.js'
import type { ChatHistoryNoticeEntry } from './chat-history-error.js'
import { ChatScrollToBottomButton, useChatScrollToBottom } from './chat-scroll-to-bottom.js'
import { ChatTurnList } from './chat-turn-list.js'
import type { ResolvedContinuationView, UnifiedTimelineEntry } from './continuation-history.js'
import type { StitchedContinuationSegment } from './continuation-timeline.js'
import type { DelegatedSessionLookup } from './delegated-session-target.js'
import { useConversationsUiPreferences } from './conversations-ui-preferences.js'
import type { HistoricalDraftCandidate } from './edit-as-draft.js'
import type { Copy } from './locales.js'
import type { OptimisticSendActions } from './optimistic-send-list.js'
import type { OptimisticSendEntry } from './optimistic-sends-store.js'
import type { McpAppModelContextUpdateRequest, McpAppUiMessageRequest } from './mcp-app-composer.js'
import type { MessageCommentTarget } from './message-interactions.js'
import type { ParsedSentQuote } from './quote-attachment.js'
import type { Ref } from './session.js'
import { SessionTimeline } from './session-timeline.js'
import { useSessionTimelineNav } from './use-continuation-links.js'
import type { MessageMultiSelectController } from './use-message-multiselect.js'
import './message-history.css'
import './session-timeline.css'
import './message-interactions.css'

export type ChatStageProps = {
  readonly t: Copy
  readonly platform?: CordisXPlatform
  readonly chat?: CordisXSessionProjection
  readonly error: string
  readonly historyNotices: readonly ChatHistoryNoticeEntry[]
  readonly optimisticSends?: readonly OptimisticSendEntry[]
  readonly optimisticSendActions?: OptimisticSendActions
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly aliveRef: RefObject<boolean>
  readonly busy: boolean
  readonly narrow: boolean
  readonly scrollSyncKey: string
  readonly isScrollRestoreActive: () => boolean
  readonly timelineEntries: readonly UnifiedTimelineEntry[]
  readonly hasFullTimelineIndex: boolean
  readonly hasOlderTurns: boolean
  readonly loadingOlder: boolean
  readonly hasNewerTurns: boolean
  readonly loadingNewer: boolean
  readonly loadingDelayed?: boolean
  readonly jumpingEntryId?: string
  readonly continuationView: ResolvedContinuationView
  readonly stitchedSegments: readonly StitchedContinuationSegment[]
  readonly providerIcons?: ProviderIconMap
  readonly highlightedStepId?: string
  readonly jumpToEntryRef: { current?: (entryId: string) => void }
  readonly onLoadEntry: (entryId: string) => Promise<'scrolled' | 'loaded' | 'not-found'>
  readonly onLoadOlderTurns: () => Promise<void>
  readonly onLoadNewerTurns: () => Promise<void>
  readonly onReturnToLatest: () => void
  readonly onClearOlderLoadFailure: () => void
  readonly onScrollStickChange: (stickBottom: boolean) => void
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
  readonly onInspectTurnInTrace: (turnId: string, preferredStepId?: string) => void
  readonly onLocateStepInTrace: (turnId: string, stepId: string) => void
  readonly onMcpAppMessage?: (
    req: McpAppUiMessageRequest,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  readonly onMcpAppModelContext?: (req: McpAppModelContextUpdateRequest) => Promise<void> | void
  readonly onContinueInterrupted?: () => void
  readonly multiSelect?: MessageMultiSelectController
  readonly orderedSelectableIds?: readonly string[]
}

/**
 * Isolated chat viewport stage (timeline rail + memoized turn list + scroll-to-bottom button)
 * so scroll-driven active tick & floating button state updates never re-render ChatPane's composer.
 */
export function ChatStage(props: ChatStageProps) {
  const {
    t,
    platform,
    chat,
    error,
    historyNotices,
    optimisticSends,
    optimisticSendActions,
    logRef,
    stickBottom,
    aliveRef,
    busy,
    narrow,
    scrollSyncKey,
    isScrollRestoreActive,
    timelineEntries,
    hasFullTimelineIndex,
    hasOlderTurns,
    loadingOlder,
    hasNewerTurns,
    loadingNewer,
    loadingDelayed = true,
    jumpingEntryId,
    continuationView,
    stitchedSegments,
    providerIcons,
    highlightedStepId,
    jumpToEntryRef,
    onLoadEntry,
    onLoadOlderTurns,
    onLoadNewerTurns,
    onReturnToLatest,
    onClearOlderLoadFailure,
    onScrollStickChange,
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
  } = props

  const loadedTurnsSig = `${chat?.turns.length ?? 0}:${chat?.turns[0]?.id ?? ''}:${chat?.turns.at(-1)?.id ?? ''}`
  const isLive = useCallback(() => aliveRef.current, [aliveRef])
  const timelineNav = useSessionTimelineNav({
    entries: timelineEntries,
    loadedSignature: loadedTurnsSig,
    logRef,
    stickBottom,
    live: isLive,
    onLoadEntry,
  })
  jumpToEntryRef.current = timelineNav.jumpToEntry

  const scrollToBottom = useChatScrollToBottom({
    logRef,
    stickBottom,
    active: true,
    hasNewerTurns,
    onReturnToLatest,
    syncKey: scrollSyncKey,
    isScrollRestoreActive,
  })

  // Keep bottom-pinned logs glued to the true bottom whenever inner content height settles
  // (e.g. content-visibility: auto turns entering the viewport, images, or streaming updates).
  useEffect(() => {
    const logEl = logRef.current
    const innerEl = logEl?.querySelector<HTMLElement>('.cx-log-inner')
    if (!logEl || !innerEl || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (stickBottom.current && !hasNewerTurns && !isScrollRestoreActive()) {
        logEl.scrollTop = logEl.scrollHeight
      }
    })
    observer.observe(innerEl)
    return () => observer.disconnect()
  }, [logRef, stickBottom, hasNewerTurns, isScrollRestoreActive])

  const handleLoadOlder = useCallback(() => {
    if (isScrollRestoreActive()) return
    stickBottom.current = false
    void onLoadOlderTurns()
  }, [isScrollRestoreActive, stickBottom, onLoadOlderTurns])

  const handleLoadNewer = useCallback(() => {
    if (isScrollRestoreActive()) return
    void onLoadNewerTurns()
  }, [isScrollRestoreActive, onLoadNewerTurns])

  const uiPrefs = useConversationsUiPreferences()
  const showTimeline = uiPrefs.showSessionTimeline && timelineNav.hasTimeline

  return (
    <div
      className='cx-chat-stage'
      data-has-timeline={showTimeline ? 'true' : undefined}
      data-timeline-narrow={narrow && showTimeline ? 'true' : undefined}
    >
      {uiPrefs.showSessionTimeline && (
        <SessionTimeline
          t={t}
          entries={timelineEntries}
          activeEntryId={timelineNav.effectiveActiveEntryId}
          jumpingEntryId={jumpingEntryId}
          hasFullIndex={hasFullTimelineIndex}
          hasOlderTurns={hasOlderTurns}
          loadingOlder={loadingOlder}
          narrow={narrow}
          onSelectEntry={timelineNav.jumpToEntry}
        />
      )}
      <ChatTurnList
        t={t}
        platform={platform}
        chat={chat}
        error={error}
        historyNotices={historyNotices}
        optimisticSends={optimisticSends}
        optimisticSendActions={optimisticSendActions}
        logRef={logRef}
        busy={busy}
        hasOlderTurns={hasOlderTurns}
        loadingOlder={loadingOlder}
        hasNewerTurns={hasNewerTurns}
        loadingNewer={loadingNewer}
        loadingDelayed={loadingDelayed}
        continuationView={continuationView}
        stitchedSegments={stitchedSegments}
        providerIcons={providerIcons}
        highlightedEntryId={timelineNav.highlightedEntryId}
        highlightedStepId={highlightedStepId}
        onLoadOlderTurns={handleLoadOlder}
        onLoadNewerTurns={handleLoadNewer}
        onClearOlderLoadFailure={onClearOlderLoadFailure}
        onScrollStickChange={onScrollStickChange}
        onActiveEntryChange={timelineNav.setActiveEntryId}
        onCopyMessage={onCopyMessage}
        onQuoteMessage={onQuoteMessage}
        onJumpToQuote={onJumpToQuote}
        onCommentMessage={onCommentMessage}
        onAddAnnotation={onAddAnnotation}
        onEditAsDraft={onEditAsDraft}
        onOpenContinuationPeer={onOpenContinuationPeer}
        delegatedSessionLookup={delegatedSessionLookup}
        onOpenSession={onOpenSession}
        onInspectTurnInTrace={onInspectTurnInTrace}
        onLocateStepInTrace={onLocateStepInTrace}
        onMcpAppMessage={onMcpAppMessage}
        onMcpAppModelContext={onMcpAppModelContext}
        onContinueInterrupted={onContinueInterrupted}
        multiSelect={multiSelect}
        orderedSelectableIds={orderedSelectableIds}
      />
      <ChatScrollToBottomButton
        t={t}
        visible={scrollToBottom.visible}
        onClick={scrollToBottom.scrollToBottom}
      />
    </div>
  )
}
