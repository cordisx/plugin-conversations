import { useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { Copy } from './locales.js'
import { CloseSmallIcon, CopyIcon, TraceAnalyticsIcon } from './message-action-icons.js'
import {
  formatCompactNumber,
  formatDurationMs,
  formatTraceSummaryMarkdown,
  serializeTraceJson,
  type SessionTraceAnalytics,
  type TraceIssueEntry,
  type TraceStepEntry,
} from './trace-analytics.js'
import './trace-analytics.css'

export type TracePanelTab = 'overview' | 'timeline' | 'issues'

type Props = {
  readonly t: Copy
  readonly analytics: SessionTraceAnalytics
  readonly narrow: boolean
  readonly activeTab: TracePanelTab
  readonly selectedTurnId?: string
  readonly selectedStepId?: string
  readonly selectedToolFilter?: string
  readonly onTabChange: (tab: TracePanelTab) => void
  readonly onToolFilterChange: (toolName: string | undefined) => void
  readonly onSelectTurn: (turnId: string) => void
  readonly onLocateStepInChat: (turnId: string, stepId: string) => void
  readonly onCopyText: (text: string, feedbackKey: 'trace.copied.summary' | 'trace.exported.json') => void
  readonly onExportJson: (filename: string, jsonText: string) => void
  readonly onClose: () => void
}

function DownloadIcon() {
  return (
    <svg className='cx-trace-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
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

function issueBadgeLabel(kind: TraceIssueEntry['kind'], t: Copy): string {
  if (kind === 'retry') return t('trace.retry.badge')
  if (kind === 'heavy-step') return t('trace.slow.badge')
  if (kind === 'turn-interrupted') return t('state.interrupted')
  return t('state.failed')
}

function stepKindTag(step: TraceStepEntry, t: Copy): string {
  if (step.kind === 'tool') return step.name
  if (step.kind === 'reasoning') return t('reasoning.event')
  if (step.kind === 'compaction') return t('trace.compaction.badge')
  if (step.kind === 'error') return t('activity.error.event')
  return t('activity.unknown.short')
}

export function TraceAnalyticsPanel({
  t,
  analytics,
  narrow,
  activeTab,
  selectedTurnId,
  selectedStepId,
  selectedToolFilter,
  onTabChange,
  onToolFilterChange,
  onSelectTurn,
  onLocateStepInChat,
  onCopyText,
  onExportJson,
  onClose,
}: Props) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [copiedAction, setCopiedAction] = useState<'summary' | 'json' | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
  }, [])

  useEffect(() => {
    if (!selectedStepId || activeTab !== 'timeline' || !bodyRef.current) return
    const target = Array.from(bodyRef.current.querySelectorAll<HTMLElement>('[data-trace-step-id]'))
      .find(el => el.dataset.traceStepId === selectedStepId)
    target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedStepId, activeTab])

  useEffect(() => {
    if (!selectedTurnId || activeTab !== 'overview' || !bodyRef.current) return
    const target = Array.from(bodyRef.current.querySelectorAll<HTMLElement>('[data-trace-turn-id]'))
      .find(el => el.dataset.traceTurnId === selectedTurnId)
    target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [selectedTurnId, activeTab])

  const filteredSteps = useMemo(() => {
    if (!selectedToolFilter) return analytics.steps
    return analytics.steps.filter(step => step.kind === 'tool' && step.name === selectedToolFilter)
  }, [analytics.steps, selectedToolFilter])

  const tokenSum = Math.max(
    1,
    analytics.tokens.user + analytics.tokens.assistant + analytics.tokens.tool + analytics.tokens.reasoning,
  )
  const userPct = Math.round((analytics.tokens.user / tokenSum) * 100)
  const assistantPct = Math.round((analytics.tokens.assistant / tokenSum) * 100)
  const toolPct = Math.round((analytics.tokens.tool / tokenSum) * 100)
  const reasoningPct = Math.max(0, 100 - userPct - assistantPct - toolPct)

  const durationText = formatDurationMs(analytics.durationMs)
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

  const turnLabel = (num: number) =>
    t('trace.turn.suffix')
      ? `${t('trace.turn.prefix')} ${num} ${t('trace.turn.suffix')}`
      : `${t('trace.turn.prefix')} #${num}`

  return (
    <aside
      className='cx-trace-panel'
      data-narrow={narrow ? 'true' : undefined}
      aria-label={t('trace.title')}
    >
      <div className='cx-trace-header'>
        <div className='cx-trace-header-title'>
          <TraceAnalyticsIcon className='cx-trace-title-icon' />
          <h3 className='cx-trace-heading'>{t('trace.title')}</h3>
          {isPartial && (
            <span className='cx-trace-pill cx-trace-pill-subtle' title={t('trace.partial.history')}>
              {analytics.turnCount}/{analytics.totalTurnCount}
            </span>
          )}
        </div>
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-trace-close-btn'
          aria-label={t('trace.close')}
          title={t('trace.close')}
          onClick={onClose}
        >
          <CloseSmallIcon className='cx-trace-action-icon' />
        </Button>
      </div>

      <div className='cx-trace-tabs' role='tablist' aria-label={t('trace.title')}>
        <button
          type='button'
          role='tab'
          className='cx-trace-tab'
          aria-selected={activeTab === 'overview'}
          data-active={activeTab === 'overview' ? 'true' : undefined}
          onClick={() => onTabChange('overview')}
        >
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
          <span>{t('trace.tab.timeline')}</span>
          <span className='cx-trace-tab-count'>{analytics.steps.length}</span>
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
          <span>{t('trace.tab.issues')}</span>
          <span className='cx-trace-tab-count' data-danger={analytics.issueCount > 0 ? 'true' : undefined}>
            {analytics.issueCount}
          </span>
        </button>
      </div>

      <div ref={bodyRef} className='cx-trace-body'>
        {analytics.turnCount === 0
          ? <p className='cx-trace-empty'>{t('trace.empty')}</p>
          : activeTab === 'overview'
          ? (
            <>
              <section className='cx-trace-kpi-grid' aria-label={t('trace.tab.overview')}>
                <div className='cx-trace-kpi-card'>
                  <span className='cx-trace-kpi-label'>{t('trace.kpi.turns')}</span>
                  <strong className='cx-trace-kpi-value'>{analytics.turnCount}</strong>
                  <span className='cx-trace-kpi-sub'>
                    {t('trace.kpi.user')} {analytics.userMessageCount} · {t('trace.kpi.assistant')}{' '}
                    {analytics.assistantMessageCount}
                  </span>
                </div>

                <div className='cx-trace-kpi-card'>
                  <span className='cx-trace-kpi-label'>{t('trace.kpi.tools')}</span>
                  <div className='cx-trace-kpi-value-row'>
                    <strong className='cx-trace-kpi-value'>{analytics.toolCallCount}</strong>
                    {analytics.toolErrorCount > 0 && (
                      <span className='cx-trace-pill cx-trace-pill-danger'>
                        {analytics.toolErrorCount} {t('trace.kpi.errors')}
                      </span>
                    )}
                  </div>
                  <span className='cx-trace-kpi-sub'>
                    {analytics.toolSuccessRate !== undefined
                      ? `${t('trace.kpi.success.rate')} ${analytics.toolSuccessRate}%`
                      : t('trace.tools.empty')}
                  </span>
                </div>

                <div className='cx-trace-kpi-card'>
                  <span className='cx-trace-kpi-label'>{t('trace.kpi.reasoning')}</span>
                  <strong className='cx-trace-kpi-value'>{analytics.reasoningCount}</strong>
                  <span className='cx-trace-kpi-sub'>
                    {durationText
                      ? `${durationText}${
                        analytics.compactionCount > 0
                          ? ` · ${analytics.compactionCount} ${t('trace.compaction.badge')}`
                          : ''
                      }`
                      : analytics.compactionCount > 0
                      ? `${analytics.compactionCount} ${t('trace.compaction.badge')}`
                      : `${analytics.reasoningCount} ${t('trace.kpi.steps')}`}
                  </span>
                </div>

                <div className='cx-trace-kpi-card'>
                  <div className='cx-trace-kpi-head'>
                    <span className='cx-trace-kpi-label'>{t('trace.kpi.context')}</span>
                    <span className='cx-trace-pill cx-trace-pill-subtle'>
                      {analytics.tokens.source === 'measured' ? t('trace.kpi.exact') : t('trace.kpi.estimated')}
                    </span>
                  </div>
                  <strong className='cx-trace-kpi-value'>{formatCompactNumber(analytics.tokens.total)}</strong>
                  <div className='cx-trace-token-bar' aria-hidden='true'>
                    {userPct > 0 && <span className='cx-trace-seg-user' style={{ width: `${userPct}%` }} />}
                    {assistantPct > 0 && (
                      <span className='cx-trace-seg-assistant' style={{ width: `${assistantPct}%` }} />
                    )}
                    {toolPct > 0 && <span className='cx-trace-seg-tool' style={{ width: `${toolPct}%` }} />}
                    {reasoningPct > 0 && (
                      <span className='cx-trace-seg-reasoning' style={{ width: `${reasoningPct}%` }} />
                    )}
                  </div>
                  <span className='cx-trace-kpi-sub'>
                    {analytics.tokens.source === 'measured' && analytics.tokens.cache
                      ? `${t('trace.kpi.cache')} ${formatCompactNumber(analytics.tokens.cache)}`
                      : `${t('trace.kpi.user')} ${formatCompactNumber(analytics.tokens.user)} · ${
                        t('trace.kpi.assistant')
                      } ${formatCompactNumber(analytics.tokens.assistant)} · ${t('trace.kpi.tool.output')} ${
                        formatCompactNumber(analytics.tokens.tool)
                      }`}
                  </span>
                </div>
              </section>

              <section className='cx-trace-section'>
                <div className='cx-trace-section-head'>
                  <h4 className='cx-trace-section-title'>{t('trace.section.tools')}</h4>
                  {selectedToolFilter && (
                    <button
                      type='button'
                      className='cx-trace-link-btn'
                      onClick={() => onToolFilterChange(undefined)}
                    >
                      {t('trace.filter.clear')}
                    </button>
                  )}
                </div>
                {analytics.tools.length === 0
                  ? <p className='cx-trace-section-empty'>{t('trace.tools.empty')}</p>
                  : (
                    <div className='cx-trace-tool-bars'>
                      {analytics.tools.map(tool => {
                        const isFiltered = selectedToolFilter === tool.name
                        return (
                          <button
                            key={tool.name}
                            type='button'
                            className='cx-trace-tool-bar-row'
                            data-selected={isFiltered ? 'true' : undefined}
                            onClick={() => {
                              if (isFiltered) {
                                onToolFilterChange(undefined)
                              } else {
                                onToolFilterChange(tool.name)
                                onTabChange('timeline')
                              }
                            }}
                          >
                            <div className='cx-trace-tool-bar-meta'>
                              <span className='cx-trace-tool-name'>{tool.name}</span>
                              <span className='cx-trace-tool-stats'>
                                {tool.errorCount > 0 && (
                                  <span className='cx-trace-pill cx-trace-pill-danger'>
                                    {tool.errorCount} {t('trace.kpi.errors')}
                                  </span>
                                )}
                                <span className='cx-trace-tool-count'>
                                  {tool.count} ({tool.sharePct}%)
                                </span>
                              </span>
                            </div>
                            <div className='cx-trace-bar-track'>
                              <span
                                className='cx-trace-bar-fill'
                                data-has-error={tool.errorCount > 0 ? 'true' : undefined}
                                style={{ width: `${Math.max(4, tool.sharePct)}%` }}
                              />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
              </section>

              <section className='cx-trace-section'>
                <div className='cx-trace-section-head'>
                  <h4 className='cx-trace-section-title'>{t('trace.section.trajectory')}</h4>
                </div>
                <div className='cx-trace-turn-list'>
                  {analytics.turns.map(turn => {
                    const isFocused = selectedTurnId === turn.turnId
                    const tSum = Math.max(1, turn.turnTokens)
                    const uW = Math.round((turn.userTokens / tSum) * 100)
                    const aW = Math.round((turn.assistantTokens / tSum) * 100)
                    const toolW = Math.round((turn.toolTokens / tSum) * 100)
                    const rW = Math.max(0, 100 - uW - aW - toolW)
                    return (
                      <button
                        key={turn.turnId}
                        type='button'
                        className='cx-trace-turn-row'
                        data-trace-turn-id={turn.turnId}
                        data-focused={isFocused ? 'true' : undefined}
                        data-has-issue={turn.hasIssue ? 'true' : undefined}
                        title={t('trace.jump.turn')}
                        onClick={() => onSelectTurn(turn.turnId)}
                      >
                        <div className='cx-trace-turn-head'>
                          <span className='cx-trace-turn-num'>#{turn.turnNumber}</span>
                          <span className='cx-trace-turn-prompt'>
                            {turn.promptPreview || turnLabel(turn.turnNumber)}
                          </span>
                          <span className='cx-trace-turn-tokens'>~{formatCompactNumber(turn.turnTokens)}</span>
                        </div>
                        <div className='cx-trace-turn-bars'>
                          <div className='cx-trace-turn-weight-track'>
                            <div
                              className='cx-trace-turn-weight-bar'
                              style={{ width: `${Math.max(8, turn.weightPct)}%` }}
                            >
                              {uW > 0 && <span className='cx-trace-seg-user' style={{ width: `${uW}%` }} />}
                              {aW > 0 && <span className='cx-trace-seg-assistant' style={{ width: `${aW}%` }} />}
                              {toolW > 0 && <span className='cx-trace-seg-tool' style={{ width: `${toolW}%` }} />}
                              {rW > 0 && <span className='cx-trace-seg-reasoning' style={{ width: `${rW}%` }} />}
                            </div>
                          </div>
                        </div>
                        <div className='cx-trace-turn-meta'>
                          <span>
                            {t('trace.kpi.tools')} {turn.toolCount} · {t('reasoning.event')} {turn.reasoningCount}
                          </span>
                          <span className='cx-trace-turn-badges'>
                            {turn.retryCount > 0 && (
                              <span className='cx-trace-pill cx-trace-pill-warn'>
                                {t('trace.retry.badge')} ×{turn.retryCount}
                              </span>
                            )}
                            {turn.hasIssue && (
                              <span className='cx-trace-pill cx-trace-pill-danger'>
                                {turn.state === 'interrupted' ? t('state.interrupted') : t('trace.kpi.errors')}
                              </span>
                            )}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </section>
            </>
          )
          : activeTab === 'timeline'
          ? (
            <section className='cx-trace-section'>
              <div className='cx-trace-section-head'>
                <h4 className='cx-trace-section-title'>{t('trace.section.steps')}</h4>
                {selectedToolFilter && (
                  <button
                    type='button'
                    className='cx-trace-filter-chip'
                    onClick={() => onToolFilterChange(undefined)}
                  >
                    <span>
                      {t('trace.filter.tool')}: {selectedToolFilter}
                    </span>
                    <span aria-hidden='true'>×</span>
                  </button>
                )}
              </div>
              {filteredSteps.length === 0
                ? <p className='cx-trace-section-empty'>{t('trace.tools.empty')}</p>
                : (
                  <div className='cx-trace-step-list'>
                    {filteredSteps.map(step => (
                      <button
                        key={`${step.turnId}:${step.stepId}`}
                        type='button'
                        className='cx-trace-step-card'
                        data-trace-step-id={step.stepId}
                        data-kind={step.kind}
                        data-focused={selectedStepId === step.stepId ? 'true' : undefined}
                        data-error={step.isError ? 'true' : undefined}
                        title={t('trace.jump.step')}
                        onClick={() => onLocateStepInChat(step.turnId, step.stepId)}
                      >
                        <div className='cx-trace-step-head'>
                          <span className='cx-trace-turn-num'>#{step.turnNumber}</span>
                          <span className='cx-trace-step-name'>{stepKindTag(step, t)}</span>
                          <span className='cx-trace-step-badges'>
                            {step.isRetry && (
                              <span className='cx-trace-pill cx-trace-pill-warn'>{t('trace.retry.badge')}</span>
                            )}
                            {step.isHeavy && (
                              <span className='cx-trace-pill cx-trace-pill-subtle'>{t('trace.slow.badge')}</span>
                            )}
                            {step.exitCode !== undefined && step.exitCode !== 0 && (
                              <span className='cx-trace-pill cx-trace-pill-danger'>exit {step.exitCode}</span>
                            )}
                            {step.isError && (step.exitCode === undefined || step.exitCode === 0) && (
                              <span className='cx-trace-pill cx-trace-pill-danger'>{t('state.failed')}</span>
                            )}
                          </span>
                        </div>
                        {step.preview && <p className='cx-trace-step-preview'>{step.preview}</p>}
                        <div className='cx-trace-step-foot'>
                          <span>~{formatCompactNumber(step.estTokens)} tok</span>
                          {step.durationMs !== undefined && <span>{formatDurationMs(step.durationMs)}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
            </section>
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

      <footer className='cx-trace-footer'>
        <button
          type='button'
          className='cx-trace-footer-btn'
          data-copied={copiedAction === 'summary' ? 'true' : undefined}
          onClick={triggerCopySummary}
        >
          <CopyIcon className='cx-trace-action-icon' />
          <span>{t('trace.copy.summary')}</span>
        </button>
        <button
          type='button'
          className='cx-trace-footer-btn'
          data-copied={copiedAction === 'json' ? 'true' : undefined}
          onClick={triggerExportJson}
        >
          <DownloadIcon />
          <span>{t('trace.export.json')}</span>
        </button>
      </footer>
    </aside>
  )
}
