import type { CordisXSessionProjection } from 'cordisx/contracts'
import { lazy, type RefObject, Suspense, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { HostLoadingState } from './host-loading-state.js'
import { type Copy, diagnostic } from './locales.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import type { SessionTimelineIndex } from './timeline-index.js'
import { analyzeSessionTrace } from './trace-analytics.js'
import type { TracePanelTab } from './trace-analytics-panel.js'
import type { ContextTurnFetchOutcome } from './trace-context-summary-panel.js'
import type { TraceTurnFocusRequest } from './trace-turn-focus.js'
import { useTraceScrollRestore } from './use-trace-scroll-restore.js'

const LazyTraceAnalyticsPanel = lazy(async () => ({
  default: (await import('./trace-analytics-panel.js')).TraceAnalyticsPanel,
}))

/** Manage Trace Analytics panel state, step/turn cross-highlighting, and summary/JSON export. */
export function useTracePanel(input: {
  readonly t: Copy
  readonly sessionKey: string
  readonly chat: CordisXSessionProjection | undefined
  readonly customTitle?: string
  readonly timelineIndex?: SessionTimelineIndex
  readonly hasOlderTurns?: boolean
  readonly loadingOlderTurns?: boolean
  readonly onLoadOlderTurns?: () => Promise<void> | void
  readonly onFetchContextTurn?: (turnId: string) => Promise<ContextTurnFetchOutcome>
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly jumpToTurn: (turnId: string) => void
  readonly live: () => boolean
  readonly onFeedback: (message: string) => void
  readonly onError: (message: string) => void
}) {
  const {
    t,
    sessionKey,
    chat,
    customTitle,
    timelineIndex,
    hasOlderTurns,
    loadingOlderTurns,
    onLoadOlderTurns,
    onFetchContextTurn,
    logRef,
    stickBottom,
    jumpToTurn,
    live,
    onFeedback,
    onError,
  } = input
  const [open, setOpen] = useState(false)
  const openRef = useRef(open)
  openRef.current = open
  const [activeTab, setActiveTab] = useState<TracePanelTab>('overview')
  const [selectedTurnId, setSelectedTurnId] = useState<string | undefined>(undefined)
  const [selectedStepId, setSelectedStepId] = useState<string | undefined>(undefined)
  const [turnFocusRequest, setTurnFocusRequest] = useState<TraceTurnFocusRequest | undefined>(undefined)
  const [selectedToolFilter, setSelectedToolFilter] = useState<string | undefined>(undefined)
  const [highlightedStepId, setHighlightedStepId] = useState<string | undefined>(undefined)
  const focusSeqRef = useRef(0)
  const stepHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const scrollRestore = useTraceScrollRestore({
    sessionKey,
    traceOpen: open && !!chat,
    logRef,
    stickBottom,
    live,
  })

  useEffect(() => () => {
    if (stepHighlightTimerRef.current !== undefined) clearTimeout(stepHighlightTimerRef.current)
  }, [])

  useEffect(() => {
    setSelectedTurnId(undefined)
    setSelectedStepId(undefined)
    setTurnFocusRequest(undefined)
    setSelectedToolFilter(undefined)
    setHighlightedStepId(undefined)
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId])

  const analytics = useMemo(
    () => (chat ? analyzeSessionTrace(chat, customTitle) : undefined),
    [chat, customTitle],
  )

  const openPanel = () => {
    if (!openRef.current) scrollRestore.captureBeforeOpen()
    openRef.current = true
    setOpen(true)
  }

  const closePanel = () => {
    openRef.current = false
    setOpen(false)
  }

  const toggleOpen = () => {
    if (openRef.current) closePanel()
    else openPanel()
  }

  const inspectTurnInTrace = (turnId: string, preferredStepId?: string) => {
    openPanel()
    setActiveTab('timeline')
    setSelectedTurnId(turnId)
    setSelectedStepId(undefined)
    setSelectedToolFilter(undefined)
    focusSeqRef.current += 1
    setTurnFocusRequest({
      seq: focusSeqRef.current,
      turnId,
      ...(preferredStepId ? { preferredStepId } : {}),
    })
  }

  const consumeTurnFocus = (seq: number) => {
    setTurnFocusRequest(current => (current?.seq === seq ? undefined : current))
  }

  const locateStepInTrace = (turnId: string, stepId: string) => {
    openPanel()
    setActiveTab('timeline')
    setSelectedTurnId(turnId)
    setSelectedStepId(stepId)
    setTurnFocusRequest(undefined)
    setSelectedToolFilter(undefined)
  }

  const selectTurnInChat = (turnId: string) => {
    setSelectedTurnId(turnId)
    setOpen(false)
    openRef.current = false
    scrollRestore.skipNextRestore()
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!live()) return
        jumpToTurn(turnId)
      })
    })
  }

  const locateStepInChat = (turnId: string, stepId: string) => {
    setSelectedTurnId(turnId)
    setSelectedStepId(stepId)
    setHighlightedStepId(stepId)
    setOpen(false)
    openRef.current = false
    scrollRestore.skipNextRestore()
    if (stepHighlightTimerRef.current !== undefined) clearTimeout(stepHighlightTimerRef.current)
    stepHighlightTimerRef.current = setTimeout(() => {
      stepHighlightTimerRef.current = undefined
      if (live()) setHighlightedStepId(undefined)
    }, 2400)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!live()) return
        jumpToTurn(turnId)
        requestAnimationFrame(() => {
          const container = logRef.current
          if (!container) return
          const stepEl = Array.from(container.querySelectorAll<HTMLElement>('[data-step-id]'))
            .find(el => el.dataset.stepId === stepId)
          if (!stepEl) return
          const reduceMotion = typeof window !== 'undefined'
            && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          stepEl.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' })
        })
      })
    })
  }

  const copyTraceText = (
    text: string,
    feedbackKey: 'trace.copied.summary' | 'trace.exported.json' | 'message.copied',
  ) => {
    void writeTextToClipboard(text).then(
      () => {
        if (live()) onFeedback(t(feedbackKey))
      },
      err => {
        if (live()) onError(diagnostic(err, t))
      },
    )
  }

  const exportTraceJson = (filename: string, jsonText: string) => {
    try {
      if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.style.display = 'none'
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        onFeedback(t('trace.exported.json'))
        return
      }
    } catch { /* Fall back to clipboard copy below. */ }
    copyTraceText(jsonText, 'trace.exported.json')
  }

  const renderPanel = (narrow: boolean) =>
    open && analytics
      ? (
        <Suspense
          fallback={
            <section className='cx-trace-panel cx-trace-panel-loading'>
              <HostLoadingState
                variant='panel'
                label={t('trace.loading')}
                delayed
                style={{ flex: 1 }}
                fallback={
                  <div className='cx-list-skeleton' role='status' aria-busy='true' aria-label={t('trace.loading')}>
                    <div className='cx-list-skeleton-row' />
                    <div className='cx-list-skeleton-row' />
                    <div className='cx-list-skeleton-row' />
                  </div>
                }
              />
            </section>
          }
        >
          <LazyTraceAnalyticsPanel
            t={t}
            session={chat}
            analytics={analytics}
            narrow={narrow}
            activeTab={activeTab}
            timelineIndex={timelineIndex}
            hasOlderTurns={hasOlderTurns}
            loadingOlderTurns={loadingOlderTurns}
            onLoadOlderTurns={onLoadOlderTurns}
            onFetchContextTurn={onFetchContextTurn}
            selectedTurnId={selectedTurnId}
            selectedStepId={selectedStepId}
            turnFocusRequest={turnFocusRequest}
            selectedToolFilter={selectedToolFilter}
            onConsumeTurnFocus={consumeTurnFocus}
            onTabChange={setActiveTab}
            onToolFilterChange={setSelectedToolFilter}
            onSelectTurn={selectTurnInChat}
            onInspectStepInTimeline={locateStepInTrace}
            onLocateStepInChat={locateStepInChat}
            onCopyText={copyTraceText}
            onExportJson={exportTraceJson}
          />
        </Suspense>
      )
      : null

  return {
    open,
    highlightedStepId,
    issueCount: analytics?.issueCount ?? 0,
    toggleOpen,
    close: closePanel,
    inspectTurnInTrace,
    locateStepInTrace,
    handleScrollStickChange: scrollRestore.handleScrollStickChange,
    isScrollRestoreActive: scrollRestore.isScrollRestoreActive,
    renderPanel,
  }
}
