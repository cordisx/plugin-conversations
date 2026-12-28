import type { CordisXPlatform } from 'cordisx/contracts'
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'cordisx/react'
import { MarkdownViewer } from 'cordisx/ui'
import type { ModelProvidersFacade, ProviderIconMap } from './brand-icons.js'
import { copyChatMessageText, useTransientFeedback } from './chat-composer-controls.js'
import { ChatHeader } from './chat-header.js'
import { ChatStage } from './chat-stage.js'
import type { ResolvedContinuationView } from './continuation-history.js'
import { scopedSegmentTurnKey, type StitchedContinuationSegment } from './continuation-timeline.js'
import type { ConversationRoute } from './conversation-route.js'
import { streamScrollSignature, useLiveSessionStream } from './live-session-stream.js'
import { type Copy, diagnostic } from './locales.js'
import type { PaginatedSessionProjection } from './native-session-metadata.js'
import { useProviderIcons } from './overview-header-bridge.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { createQuoteJumpHandlers } from './quote-jump-target.js'
import { SessionActions } from './session-actions.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import { buildGuestContinueToChatUrl, type readSessionPrincipal, resolveGuestScopeRef } from './session-principal.js'
import { active, key, type Ref } from './session.js'
import { buildIndexedSessionTimeline } from './timeline-index.js'
import { pushToast } from './toast-notifications.js'
import { useChatHistory } from './use-chat-history.js'
import { useTracePanel } from './use-trace-panel.js'
import './conversation.css'

const EMPTY_CONTINUATION_VIEW: ResolvedContinuationView = {
  sourceKind: 'none',
  truncated: false,
  leading: [],
  trailing: [],
  all: [],
}

const NOOP = () => {}

export type GuestChatPaneProps = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly allowLiveStream: boolean
  readonly providerIcons?: ProviderIconMap
  readonly narrow?: boolean
  readonly onNavigate?: (url: string) => void
}

/**
 * Isolated read-only conversation viewer for anonymous guest share links.
 * Makes zero catalog, model, workspace/skills, documents, or write RPC calls.
 */
export function GuestChatPane({
  t,
  platform,
  target,
  allowLiveStream,
  providerIcons,
  narrow = false,
  onNavigate,
}: GuestChatPaneProps) {
  const [error, showError] = useState('')
  const [, render] = useState(0)
  const actions = useRef(new SessionActions())
  const alive = useRef(false)
  const logRef = useRef<HTMLDivElement>(null)
  const stickBottom = useRef(true)
  const jumpToEntryRef = useRef<((entryId: string) => void) | undefined>(undefined)
  const [feedback, setTransientFeedback] = useTransientFeedback(() => alive.current)

  const status = platform.status()
  const history = useChatHistory({
    t,
    platform,
    hostId: status.hostId,
    target,
    logRef,
    stickBottomRef: stickBottom,
    aliveRef: alive,
    onObserveAccepted: NOOP,
    updateSummary: NOOP,
    showError,
  })
  const { chat, read } = history

  const sync = () => {
    if (alive.current) render(n => n + 1)
  }

  useEffect(() => {
    alive.current = true
    showError('')
    void read().catch(err => {
      if (alive.current) showError(diagnostic(err, t))
    })
    return () => {
      alive.current = false
    }
  }, [target.providerId, target.remoteSessionId])

  const liveStream = useLiveSessionStream<PaginatedSessionProjection>({
    enabled: allowLiveStream,
    platform,
    target,
    chat,
    actionsRef: actions,
    aliveRef: alive,
    beginReadTicket: history.beginReadTicket,
    acceptRead: history.acceptRead,
    sync,
  })
  const displayedChat = liveStream.liveChat
  const run = displayedChat && active(displayedChat)
  const targetSessionKey = key(target)
  const resolvedTitle = displayedChat ? resolveSessionDisplayTitle(displayedChat).trim() : ''
  const initialDocumentTitleRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (typeof document === 'undefined') return
    if (initialDocumentTitleRef.current === undefined) {
      initialDocumentTitleRef.current = document.title
    }
    return () => {
      if (initialDocumentTitleRef.current !== undefined) {
        document.title = initialDocumentTitleRef.current
      }
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined' || !resolvedTitle) return
    document.title = `${resolvedTitle} · CordisX`
  }, [resolvedTitle])

  const pushUtilityError = (message: string) => void pushToast({ tone: 'error', message })

  const tracePanel = useTracePanel({
    t,
    sessionKey: targetSessionKey,
    chat: displayedChat,
    timelineIndex: history.timelineIndex,
    hasOlderTurns: history.hasOlderTurns,
    loadingOlderTurns: history.loadingOlder,
    onLoadOlderTurns: history.loadOlderTurns,
    onFetchContextTurn: history.fetchContextTurn,
    logRef,
    stickBottom,
    jumpToTurn: entryId => jumpToEntryRef.current?.(entryId),
    live: () => alive.current,
    onFeedback: setTransientFeedback,
    onError: pushUtilityError,
  })

  const stitchedSegments: readonly StitchedContinuationSegment[] = useMemo(
    () =>
      displayedChat
        ? [{
          segmentKey: key(displayedChat.ref),
          chat: displayedChat,
          isHead: true,
          leadingEvents: [],
          trailingEvents: [],
        }]
        : [],
    [displayedChat],
  )

  const timelineEntries = useMemo(
    () =>
      buildIndexedSessionTimeline({
        segments: stitchedSegments,
        headTimelineIndex: history.timelineIndex,
        scopedTurnKey: scopedSegmentTurnKey,
      }),
    [stitchedSegments, history.timelineIndex],
  )
  const quoteJump = createQuoteJumpHandlers({
    turns: displayedChat?.turns,
    stitchedSegments,
    timelineEntries,
    logRef,
    jumpToEntryRef,
  })

  const handleCopyMessage = (text: string) =>
    copyChatMessageText({
      text,
      t,
      live: () => alive.current,
      writeClipboard: writeTextToClipboard,
      onCopied: setTransientFeedback,
      onError: pushUtilityError,
      formatError: diagnostic,
    })

  const scrollSig = streamScrollSignature(displayedChat)
  useLayoutEffect(() => {
    if (stickBottom.current && !history.hasNewerTurns && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [scrollSig, history.hasNewerTurns])

  const handleOpenInteractiveChat = () => {
    const url = buildGuestContinueToChatUrl(target)
    if (onNavigate) {
      onNavigate(url)
    } else if (typeof window !== 'undefined') {
      window.location.assign(url)
    }
  }

  const showTraceStage = tracePanel.open && !!displayedChat

  return (
    <section className='cx-chat-pane' data-guest-readonly='true'>
      <ChatHeader
        t={t}
        platform={platform}
        target={target}
        chat={displayedChat}
        run={run}
        supportedCapabilities={[]}
        creationUnverified={false}
        hasOutstanding={false}
        busy={false}
        feedback={feedback}
        work={async () => {}}
        read={read}
        live={() => alive.current}
        onFeedback={setTransientFeedback}
        onError={pushUtilityError}
        traceOpen={showTraceStage}
        traceIssueCount={tracePanel.issueCount}
        onToggleTrace={tracePanel.toggleOpen}
        onCloseTrace={tracePanel.close}
        onOpenInteractiveChat={handleOpenInteractiveChat}
        readOnly
      />
      {showTraceStage
        ? (
          <div className='cx-trace-stage' data-trace-open='true'>
            {tracePanel.renderPanel(narrow)}
          </div>
        )
        : (
          <ChatStage
            t={t}
            chat={displayedChat}
            error={error}
            historyNotices={[]}
            logRef={logRef}
            stickBottom={stickBottom}
            aliveRef={alive}
            busy={false}
            narrow={narrow}
            scrollSyncKey={scrollSig}
            isScrollRestoreActive={tracePanel.isScrollRestoreActive}
            timelineEntries={timelineEntries}
            hasFullTimelineIndex={history.hasFullTimelineIndex}
            hasOlderTurns={history.hasOlderTurns}
            loadingOlder={history.loadingOlder}
            hasNewerTurns={history.hasNewerTurns}
            loadingNewer={history.loadingNewer}
            loadingDelayed={false}
            jumpingEntryId={history.jumpingEntryId}
            continuationView={EMPTY_CONTINUATION_VIEW}
            stitchedSegments={stitchedSegments}
            providerIcons={providerIcons}
            highlightedStepId={tracePanel.highlightedStepId}
            jumpToEntryRef={jumpToEntryRef}
            onLoadEntry={history.jumpToTimelineEntry}
            onLoadOlderTurns={history.loadOlderTurns}
            onLoadNewerTurns={history.loadNewerTurns}
            onReturnToLatest={history.returnToLatestWindow}
            onClearOlderLoadFailure={history.clearFailedOlderCursor}
            onScrollStickChange={tracePanel.handleScrollStickChange}
            onCopyMessage={handleCopyMessage}
            onJumpToQuote={quoteJump.jumpToSentQuote}
            onInspectTurnInTrace={tracePanel.inspectTurnInTrace}
            onLocateStepInTrace={tracePanel.locateStepInTrace}
          />
        )}
      {!displayedChat && (
        <div className='cx-guest-markdown-preloader' hidden aria-hidden='true'>
          <Suspense fallback={null}>
            <MarkdownViewer source='' />
          </Suspense>
        </div>
      )}
    </section>
  )
}

export type GuestReadOnlyPageProps = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly embedded?: boolean
  readonly modelProviders?: ModelProvidersFacade
  readonly route?: ConversationRoute
  readonly principal: ReturnType<typeof readSessionPrincipal>
}

/**
 * Direct guest read-only route entry that completely bypasses OverviewPage
 * and all owner sidebar, composer, catalog, and model chunks.
 */
export function GuestReadOnlyPage({
  t,
  platform,
  embedded = false,
  modelProviders,
  route,
  principal,
}: GuestReadOnlyPageProps) {
  const providerIcons = useProviderIcons(modelProviders)
  const target = resolveGuestScopeRef(principal) ?? (route?.view.kind === 'session' ? route.view.ref : undefined)
  const allowLiveStream = principal?.scope?.allowLiveStream === true
  return (
    <div
      className='cx-conversations'
      data-embedded={embedded ? 'true' : undefined}
      data-guest-readonly='true'
    >
      <main className='cx-chat-main'>
        {target
          ? (
            <GuestChatPane
              t={t}
              key={key(target)}
              platform={platform}
              target={target}
              allowLiveStream={allowLiveStream}
              providerIcons={providerIcons}
            />
          )
          : (
            <section className='cx-empty-pane' data-guest-readonly='true'>
              <p className='cx-log-empty'>{t('guest.scope.missing')}</p>
            </section>
          )}
      </main>
    </div>
  )
}
