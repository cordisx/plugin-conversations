import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { type Copy, diagnostic } from './locales.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import { analyzeSessionTrace } from './trace-analytics.js'
import { TraceAnalyticsPanel, type TracePanelTab } from './trace-analytics-panel.js'

/** Manage Trace Analytics panel state, step/turn cross-highlighting, and summary/JSON export. */
export function useTracePanel(input: {
  readonly t: Copy
  readonly chat: CordisXSessionProjection | undefined
  readonly customTitle?: string
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly jumpToTurn: (turnId: string) => void
  readonly live: () => boolean
  readonly onFeedback: (message: string) => void
  readonly onError: (message: string) => void
}) {
  const { t, chat, customTitle, logRef, jumpToTurn, live, onFeedback, onError } = input
  const [open, setOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<TracePanelTab>('overview')
  const [selectedTurnId, setSelectedTurnId] = useState<string | undefined>(undefined)
  const [selectedStepId, setSelectedStepId] = useState<string | undefined>(undefined)
  const [selectedToolFilter, setSelectedToolFilter] = useState<string | undefined>(undefined)
  const [highlightedStepId, setHighlightedStepId] = useState<string | undefined>(undefined)
  const stepHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (stepHighlightTimerRef.current !== undefined) clearTimeout(stepHighlightTimerRef.current)
  }, [])

  useEffect(() => {
    setSelectedTurnId(undefined)
    setSelectedStepId(undefined)
    setSelectedToolFilter(undefined)
    setHighlightedStepId(undefined)
  }, [chat?.ref.providerId, chat?.ref.remoteSessionId])

  const analytics = useMemo(
    () => (chat ? analyzeSessionTrace(chat, customTitle) : undefined),
    [chat, customTitle],
  )

  const inspectTurnInTrace = (turnId: string) => {
    setOpen(true)
    setActiveTab('overview')
    setSelectedTurnId(turnId)
    setSelectedStepId(undefined)
  }

  const locateStepInTrace = (turnId: string, stepId: string) => {
    setOpen(true)
    setActiveTab('timeline')
    setSelectedTurnId(turnId)
    setSelectedStepId(stepId)
    setSelectedToolFilter(undefined)
  }

  const locateStepInChat = (turnId: string, stepId: string) => {
    setSelectedTurnId(turnId)
    setSelectedStepId(stepId)
    setHighlightedStepId(stepId)
    jumpToTurn(turnId)
    if (stepHighlightTimerRef.current !== undefined) clearTimeout(stepHighlightTimerRef.current)
    stepHighlightTimerRef.current = setTimeout(() => {
      stepHighlightTimerRef.current = undefined
      if (live()) setHighlightedStepId(undefined)
    }, 2400)
    requestAnimationFrame(() => {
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
  }

  const copyTraceText = (text: string, feedbackKey: 'trace.copied.summary' | 'trace.exported.json') => {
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
        <TraceAnalyticsPanel
          t={t}
          analytics={analytics}
          narrow={narrow}
          activeTab={activeTab}
          selectedTurnId={selectedTurnId}
          selectedStepId={selectedStepId}
          selectedToolFilter={selectedToolFilter}
          onTabChange={setActiveTab}
          onToolFilterChange={setSelectedToolFilter}
          onSelectTurn={turnId => {
            setSelectedTurnId(turnId)
            jumpToTurn(turnId)
          }}
          onLocateStepInChat={locateStepInChat}
          onCopyText={copyTraceText}
          onExportJson={exportTraceJson}
          onClose={() => setOpen(false)}
        />
      )
      : null

  return {
    open,
    highlightedStepId,
    issueCount: analytics?.issueCount ?? 0,
    toggleOpen: () => setOpen(current => !current),
    inspectTurnInTrace,
    locateStepInTrace,
    renderPanel,
  }
}
