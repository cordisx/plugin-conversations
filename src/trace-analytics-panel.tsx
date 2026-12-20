import type { CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import type { Copy } from './locales.js'
import { CopyIcon } from './message-action-icons.js'
import {
  formatTraceSummaryMarkdown,
  serializeTraceJson,
  type SessionTraceAnalytics,
  type TraceIssueEntry,
} from './trace-analytics.js'
import type { SessionTimelineIndex } from './timeline-index.js'
import { type TraceContextFocusRequest, TraceContextInspector } from './trace-context-inspector.js'
import type { ContextTurnFetchOutcome } from './trace-context-summary-panel.js'
import { TraceOverviewDashboard } from './trace-overview-dashboard.js'
import type { TraceTurnFocusRequest } from './trace-turn-focus.js'
import { buildTraceWaterfall, type TraceWaterfallData } from './trace-waterfall-model.js'
import { TraceWaterfall } from './trace-waterfall.js'
import './trace-analytics.css'

export type TracePanelTab = 'overview' | 'timeline' | 'context' | 'issues'

type Props = {
  readonly t: Copy
  readonly session?: CordisXSessionProjection
  readonly analytics: SessionTraceAnalytics
  readonly waterfall?: TraceWaterfallData
  readonly narrow: boolean
  readonly activeTab: TracePanelTab
  readonly timelineIndex?: SessionTimelineIndex
  readonly hasOlderTurns?: boolean
  readonly loadingOlderTurns?: boolean
  readonly onLoadOlderTurns?: () => Promise<void> | void
  readonly onFetchContextTurn?: (turnId: string) => Promise<ContextTurnFetchOutcome>
  readonly selectedTurnId?: string
  readonly selectedStepId?: string
  readonly turnFocusRequest?: TraceTurnFocusRequest
  readonly selectedToolFilter?: string
  readonly onConsumeTurnFocus?: (seq: number) => void
  readonly onTabChange: (tab: TracePanelTab) => void
  readonly onToolFilterChange: (toolName: string | undefined) => void
  readonly onSelectTurn: (turnId: string) => void
  readonly onInspectStepInTimeline?: (turnId: string, stepId: string) => void
  readonly onLocateStepInChat: (turnId: string, stepId: string) => void
  readonly onCopyText: (
    text: string,
    feedbackKey: 'trace.copied.summary' | 'trace.exported.json' | 'message.copied',
  ) => void
  readonly onExportJson: (filename: string, jsonText: string) => void
}

function DownloadIcon({ className }: { readonly className?: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.75V10.25M5.25 7.75L8 10.5L10.75 7.75M3 12.75H13'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function OverviewTabIcon() {
  return (
    <svg className='cx-trace-tab-icon' width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
      <rect x='9.25' y='2.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
      <rect x='2.25' y='9.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
      <rect x='9.25' y='9.25' width='4.5' height='4.5' rx='1' stroke='currentColor' strokeWidth='1.4' />
    </svg>
  )
}

function TimelineTabIcon() {
  return (
    <svg className='cx-trace-tab-icon' width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 4H7.5M5 8H11.5M8.5 12H13.5'
        stroke='currentColor'
        strokeWidth='1.55'
        strokeLinecap='round'
      />
    </svg>
  )
}

function ContextTabIcon() {
  return (
    <svg className='cx-trace-tab-icon' width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.4L13.5 5.3L8 8.2L2.5 5.3L8 2.4Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path
        d='M2.5 8.2L8 11.1L13.5 8.2'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M2.5 10.9L8 13.8L13.5 10.9'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function IssuesTabIcon() {
  return (
    <svg className='cx-trace-tab-icon' width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.4L13.6 12.6C13.85 13.05 13.52 13.6 13 13.6H3C2.48 13.6 2.15 13.05 2.4 12.6L8 2.4Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M8 6.2V9.3' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round' />
      <circle cx='8' cy='11.45' r='0.75' fill='currentColor' />
    </svg>
  )
}

function issueBadgeLabel(kind: TraceIssueEntry['kind'], t: Copy): string {
  if (kind === 'retry') return t('trace.retry.badge')
  if (kind === 'heavy-step') return t('trace.slow.badge')
  if (kind === 'turn-interrupted') return t('state.interrupted')
  return t('state.failed')
}

export function TraceAnalyticsPanel({
  t,
  session,
  analytics,
  waterfall,
  narrow,
  activeTab,
  timelineIndex,
  hasOlderTurns,
  loadingOlderTurns,
  onLoadOlderTurns,
  onFetchContextTurn,
  selectedTurnId,
  selectedStepId,
  turnFocusRequest,
  selectedToolFilter,
  onConsumeTurnFocus,
  onTabChange,
  onToolFilterChange,
  onSelectTurn,
  onInspectStepInTimeline,
  onLocateStepInChat,
  onCopyText,
  onExportJson,
}: Props) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [copiedAction, setCopiedAction] = useState<'summary' | 'json' | null>(null)
  const [contextFocusRequest, setContextFocusRequest] = useState<TraceContextFocusRequest | undefined>(undefined)
  const contextFocusSeqRef = useRef(0)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
  }, [])

  useEffect(() => {
    if (!selectedTurnId || activeTab !== 'overview' || !bodyRef.current) return
    const target = Array.from(bodyRef.current.querySelectorAll<HTMLElement>('[data-trace-turn-id]'))
      .find(el => el.dataset.traceTurnId === selectedTurnId)
    target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedTurnId, activeTab])

  const computedWaterfall = useMemo(
    () =>
      waterfall ?? (session
        ? buildTraceWaterfall(session, {
          userMessage: t('trace.waterfall.msg.user'),
          assistantMessage: t('trace.waterfall.msg.assistant'),
          reasoning: t('reasoning.event'),
          compaction: t('trace.compaction.badge'),
          error: t('activity.error.event'),
        })
        : undefined),
    [waterfall, session, t],
  )
  if (!computedWaterfall) return null

  const isPartial = analytics.totalTurnCount !== undefined && analytics.totalTurnCount > analytics.turnCount

  const triggerCopySummary = () => {
    onCopyText(formatTraceSummaryMarkdown(analytics), 'trace.copied.summary')
    setCopiedAction('summary')
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedAction(null), 1600)
  }

  const triggerExportJson = () => {
    const safeId = analytics.sessionId.replace(/[^A-Za-z0-9._-]+/gu, '-').slice(0, 48) || 'session'
    onExportJson(`trace-${safeId}.json`, serializeTraceJson(analytics))
    setCopiedAction('json')
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedAction(null), 1600)
  }

  const handleInspectStepInTimeline = (turnId: string, stepId: string) => {
    if (onInspectStepInTimeline) {
      onInspectStepInTimeline(turnId, stepId)
      return
    }
    onToolFilterChange(undefined)
    onTabChange('timeline')
  }

  const handleInspectTurnInTimeline = (turnId: string, firstStepId?: string) => {
    const stepId = firstStepId ?? computedWaterfall.entries.find(entry => entry.turnId === turnId)?.stepId
    if (stepId && onInspectStepInTimeline) {
      onInspectStepInTimeline(turnId, stepId)
      return
    }
    onToolFilterChange(undefined)
    onTabChange('timeline')
  }

  const handleInspectContextAtTurn = (turnId?: string) => {
    contextFocusSeqRef.current += 1
    setContextFocusRequest({
      seq: contextFocusSeqRef.current,
      ...(turnId ? { turnId } : {}),
    })
    onTabChange('context')
  }

  return (
    <section
      className='cx-trace-panel'
      data-narrow={narrow ? 'true' : undefined}
      aria-label={t('trace.title')}
    >
      <div className='cx-trace-toolbar'>
        <div className='cx-trace-toolbar-left'>
          <div className='cx-trace-tabs' role='tablist' aria-label={t('trace.title')}>
            <button
              type='button'
              role='tab'
              className='cx-trace-tab'
              aria-selected={activeTab === 'overview'}
              data-active={activeTab === 'overview' ? 'true' : undefined}
              onClick={() => onTabChange('overview')}
            >
              <OverviewTabIcon />
              <span>{t('trace.tab.overview')}</span>
            </button>
            <button
              type='button'
              role='tab'
              className='cx-trace-tab'
              aria-selected={activeTab === 'timeline'}
              data-active={activeTab === 'timeline' ? 'true' : undefined}
              onClick={() => onTabChange('timeline')}
            >
              <TimelineTabIcon />
              <span>{t('trace.tab.timeline')}</span>
              <span className='cx-trace-tab-count'>{computedWaterfall.entries.length}</span>
            </button>
            <button
              type='button'
              role='tab'
              className='cx-trace-tab'
              data-trace-tab='context'
              aria-selected={activeTab === 'context'}
              data-active={activeTab === 'context' ? 'true' : undefined}
              onClick={() => onTabChange('context')}
            >
              <ContextTabIcon />
              <span>{t('trace.tab.context')}</span>
            </button>
            <button
              type='button'
              role='tab'
              className='cx-trace-tab'
              aria-selected={activeTab === 'issues'}
              data-active={activeTab === 'issues' ? 'true' : undefined}
              data-has-issues={analytics.issueCount > 0 ? 'true' : undefined}
              onClick={() => onTabChange('issues')}
            >
              <IssuesTabIcon />
              <span>{t('trace.tab.issues')}</span>
              <span className='cx-trace-tab-count' data-danger={analytics.issueCount > 0 ? 'true' : undefined}>
                {analytics.issueCount}
              </span>
            </button>
          </div>
          {isPartial && (
            <span className='cx-trace-pill cx-trace-pill-subtle' title={t('trace.partial.history')}>
              {analytics.turnCount}/{analytics.totalTurnCount}
            </span>
          )}
        </div>
        <div className='cx-trace-toolbar-actions'>
          <Button
            variant='ghost'
            presentation='icon'
            className='cx-header-quick-btn cx-trace-toolbar-icon-btn'
            data-trace-action='copy-summary'
            data-copied={copiedAction === 'summary' ? 'true' : undefined}
            aria-label={t('trace.copy.summary')}
            title={t('trace.copy.summary')}
            onClick={triggerCopySummary}
          >
            {copiedAction === 'summary'
              ? <SelectedCheck />
              : <CopyIcon className='cx-btn-icon' />}
          </Button>
          <Button
            variant='ghost'
            presentation='icon'
            className='cx-header-quick-btn cx-trace-toolbar-icon-btn'
            data-trace-action='export-json'
            data-copied={copiedAction === 'json' ? 'true' : undefined}
            aria-label={t('trace.export.json')}
            title={t('trace.export.json')}
            onClick={triggerExportJson}
          >
            {copiedAction === 'json'
              ? <SelectedCheck />
              : <DownloadIcon className='cx-btn-icon' />}
          </Button>
        </div>
      </div>

      {analytics.turnCount > 0 && activeTab === 'timeline'
        ? (
          <TraceWaterfall
            t={t}
            session={session}
            waterfall={computedWaterfall}
            sessionId={analytics.sessionId}
            totalSpanMs={analytics.durationMs}
            selectedStepId={selectedStepId}
            turnFocusRequest={turnFocusRequest}
            selectedToolFilter={selectedToolFilter}
            narrow={narrow}
            onConsumeTurnFocus={onConsumeTurnFocus}
            onToolFilterChange={onToolFilterChange}
            onSelectTurn={onSelectTurn}
            onLocateStepInChat={onLocateStepInChat}
            onCopyText={text => onCopyText(text, 'message.copied')}
            onExportJson={onExportJson}
          />
        )
        : analytics.turnCount > 0 && activeTab === 'context'
        ? (
          <TraceContextInspector
            t={t}
            session={session}
            analytics={analytics}
            narrow={narrow}
            focusRequest={contextFocusRequest}
            timelineIndex={timelineIndex}
            hasOlderTurns={hasOlderTurns}
            loadingOlderTurns={loadingOlderTurns}
            onLoadOlderTurns={onLoadOlderTurns}
            onFetchContextTurn={onFetchContextTurn}
            onInspectStepInTimeline={handleInspectStepInTimeline}
            onLocateStepInChat={onLocateStepInChat}
            onCopyText={text => onCopyText(text, 'message.copied')}
          />
        )
        : (
          <div ref={bodyRef} className='cx-trace-body'>
            <div className='cx-trace-body-inner'>
              {analytics.turnCount === 0
                ? <p className='cx-trace-empty'>{t('trace.empty')}</p>
                : activeTab === 'overview'
                ? (
                  <TraceOverviewDashboard
                    t={t}
                    analytics={analytics}
                    waterfall={computedWaterfall}
                    narrow={narrow}
                    selectedTurnId={selectedTurnId}
                    selectedToolFilter={selectedToolFilter}
                    onSelectToolInTimeline={toolName => {
                      onToolFilterChange(toolName)
                      onTabChange('timeline')
                    }}
                    onClearToolFilter={() => onToolFilterChange(undefined)}
                    onInspectStepInTimeline={handleInspectStepInTimeline}
                    onInspectTurnInTimeline={handleInspectTurnInTimeline}
                    onInspectContextAtTurn={handleInspectContextAtTurn}
                  />
                )
                : (
                  <section className='cx-trace-section'>
                    <div className='cx-trace-section-head'>
                      <h4 className='cx-trace-section-title'>{t('trace.section.issues')}</h4>
                    </div>
                    {analytics.issues.length === 0
                      ? <p className='cx-trace-section-empty cx-trace-issues-clean'>{t('trace.issues.empty')}</p>
                      : (
                        <div className='cx-trace-step-list'>
                          {analytics.issues.map(issue => (
                            <button
                              key={issue.id}
                              type='button'
                              className='cx-trace-step-card'
                              data-error={issue.kind === 'tool-error' || issue.kind === 'error-item'
                                  || issue.kind === 'turn-failed'
                                ? 'true'
                                : undefined}
                              onClick={() => {
                                if (issue.stepId) onLocateStepInChat(issue.turnId, issue.stepId)
                                else onSelectTurn(issue.turnId)
                              }}
                            >
                              <div className='cx-trace-step-head'>
                                <span className='cx-trace-turn-num'>#{issue.turnNumber}</span>
                                <span className='cx-trace-step-name'>{issue.title}</span>
                                <span
                                  className={`cx-trace-pill ${
                                    issue.kind === 'retry' || issue.kind === 'turn-interrupted'
                                      ? 'cx-trace-pill-warn'
                                      : issue.kind === 'heavy-step'
                                      ? 'cx-trace-pill-subtle'
                                      : 'cx-trace-pill-danger'
                                  }`}
                                >
                                  {issueBadgeLabel(issue.kind, t)}
                                </span>
                              </div>
                              <p className='cx-trace-step-preview'>{issue.detail}</p>
                            </button>
                          ))}
                        </div>
                      )}
                  </section>
                )}
            </div>
          </div>
        )}
    </section>
  )
}
