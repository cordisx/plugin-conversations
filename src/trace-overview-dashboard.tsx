import { useMemo, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatCompactNumber, formatDurationMs, type SessionTraceAnalytics } from './trace-analytics.js'
import {
  type DashboardCallRankRow,
  type DashboardToolRankRow,
  type DashboardTurnRankRow,
  type DashboardTurnTrendPoint,
  formatBytesShort,
  formatOneDecimal,
  formatPercentRatio,
  resolveTraceOverviewDashboardModel,
  sortToolRankRows,
  type ToolSortKey,
  type TopCallsTabKey,
  type TopTurnsTabKey,
  type TrendMetricKey,
} from './trace-overview-dashboard-data.js'
import {
  TabAlertIcon,
  TabAvgTimerIcon,
  TabBytesIcon,
  TabClockIcon,
  TabHashIcon,
  TabLayersIcon,
  TabTokensIcon,
  TabWrenchIcon,
} from './trace-tab-icons.js'
import type { TraceWaterfallData } from './trace-waterfall-model.js'
import './trace-overview-dashboard.css'

export type TraceOverviewDashboardProps = {
  readonly t: Copy
  readonly analytics: SessionTraceAnalytics
  readonly waterfall?: TraceWaterfallData
  readonly narrow: boolean
  readonly selectedTurnId?: string
  readonly selectedToolFilter?: string
  readonly onSelectToolInTimeline: (toolName: string) => void
  readonly onClearToolFilter: () => void
  readonly onInspectStepInTimeline: (turnId: string, stepId: string) => void
  readonly onInspectTurnInTimeline: (turnId: string, firstStepId?: string) => void
  readonly onInspectContextAtTurn?: (turnId?: string) => void
}

const TOOL_SORT_OPTIONS: readonly { readonly id: ToolSortKey; readonly labelKey: Parameters<Copy>[0] }[] = [
  { id: 'count', labelKey: 'trace.dash.rank.sort.count' },
  { id: 'total-ms', labelKey: 'trace.dash.rank.sort.total-ms' },
  { id: 'avg-ms', labelKey: 'trace.dash.rank.sort.avg-ms' },
  { id: 'bytes', labelKey: 'trace.dash.rank.sort.bytes' },
]

const TREND_METRIC_OPTIONS: readonly { readonly id: TrendMetricKey; readonly labelKey: Parameters<Copy>[0] }[] = [
  { id: 'tokens', labelKey: 'trace.dash.trend.metric.tokens' },
  { id: 'duration', labelKey: 'trace.dash.trend.metric.duration' },
  { id: 'tools', labelKey: 'trace.dash.trend.metric.tools' },
]

const TOP_TURNS_TABS: readonly { readonly id: TopTurnsTabKey; readonly labelKey: Parameters<Copy>[0] }[] = [
  { id: 'tuples', labelKey: 'trace.dash.rank.turns.tuples' },
  { id: 'tokens', labelKey: 'trace.dash.rank.turns.tokens' },
  { id: 'duration', labelKey: 'trace.dash.rank.turns.duration' },
]

function TrendMetricIcon({ metric }: { readonly metric: TrendMetricKey }) {
  if (metric === 'duration') return <TabClockIcon size={12} />
  if (metric === 'tools') return <TabWrenchIcon size={12} />
  return <TabTokensIcon size={12} />
}

function ToolSortIcon({ sortKey }: { readonly sortKey: ToolSortKey }) {
  if (sortKey === 'total-ms') return <TabClockIcon size={12} />
  if (sortKey === 'avg-ms') return <TabAvgTimerIcon size={12} />
  if (sortKey === 'bytes') return <TabBytesIcon size={12} />
  return <TabHashIcon size={12} />
}

function TopTurnsIcon({ tabId }: { readonly tabId: TopTurnsTabKey }) {
  if (tabId === 'duration') return <TabClockIcon size={12} />
  if (tabId === 'tokens') return <TabTokensIcon size={12} />
  return <TabLayersIcon size={12} />
}

function toolMetricValue(row: DashboardToolRankRow, sortBy: ToolSortKey): number {
  if (sortBy === 'total-ms') return row.totalDurationMs ?? 0
  if (sortBy === 'avg-ms') return row.avgDurationMs ?? 0
  if (sortBy === 'bytes') return row.totalBytes
  return row.count
}

function trendPointValue(point: DashboardTurnTrendPoint, metric: TrendMetricKey): number {
  if (metric === 'duration') return point.durationMs ?? 0
  if (metric === 'tools') return point.toolCount
  return point.tokens
}

function formatTrendValue(value: number, metric: TrendMetricKey, estimated: boolean): string {
  if (metric === 'duration') return formatDurationMs(value) ?? '0ms'
  if (metric === 'tools') return String(value)
  return `${estimated ? '~' : ''}${formatCompactNumber(value)}`
}

function contextTone(ratio: number | undefined): 'ok' | 'warn' | 'danger' {
  if (ratio === undefined) return 'ok'
  if (ratio >= 0.85) return 'danger'
  if (ratio >= 0.65) return 'warn'
  return 'ok'
}

function successTone(rate: number | undefined): 'ok' | 'warn' | 'danger' {
  if (rate === undefined) return 'ok'
  if (rate < 70) return 'danger'
  if (rate < 90) return 'warn'
  return 'ok'
}

export function TraceOverviewDashboard({
  t,
  analytics,
  waterfall,
  narrow,
  selectedTurnId,
  selectedToolFilter,
  onSelectToolInTimeline,
  onClearToolFilter,
  onInspectStepInTimeline,
  onInspectTurnInTimeline,
  onInspectContextAtTurn,
}: TraceOverviewDashboardProps) {
  const model = useMemo(
    () => resolveTraceOverviewDashboardModel(analytics, waterfall),
    [analytics, waterfall],
  )

  const [trendMetric, setTrendMetric] = useState<TrendMetricKey>('tokens')
  const [hoveredTurnIndex, setHoveredTurnIndex] = useState<number | null>(null)
  const [toolSort, setToolSort] = useState<ToolSortKey>('count')
  const [callsTab, setCallsTab] = useState<TopCallsTabKey>(() =>
    model.slowestToolCalls.length > 0 ? 'slowest' : 'heaviest'
  )
  const [turnsTab, setTurnsTab] = useState<TopTurnsTabKey>('tuples')

  const sortedTools = useMemo(
    () => sortToolRankRows(model.toolRows, toolSort).slice(0, 12),
    [model.toolRows, toolSort],
  )
  const maxToolMetric = useMemo(
    () => Math.max(1, ...sortedTools.map(r => toolMetricValue(r, toolSort))),
    [sortedTools, toolSort],
  )

  const effectiveCallsTab: TopCallsTabKey = callsTab === 'errors' && model.errorHotspots.length === 0
    ? (model.slowestToolCalls.length > 0 ? 'slowest' : 'heaviest')
    : callsTab

  const hasTrendDurations = useMemo(
    () => model.turnTrend.some(p => p.durationMs !== undefined && p.durationMs > 0),
    [model.turnTrend],
  )
  const maxTrendValue = useMemo(
    () => Math.max(1, ...model.turnTrend.map(p => trendPointValue(p, trendMetric))),
    [model.turnTrend, trendMetric],
  )

  const hoveredPoint = hoveredTurnIndex !== null ? model.turnTrend[hoveredTurnIndex] : undefined

  const { tokens, latency } = model
  const tokenBadgeKey: Parameters<Copy>[0] = tokens.source === 'measured'
    ? 'trace.dash.kpi.tokens.measured'
    : tokens.source === 'mixed'
    ? 'trace.dash.kpi.tokens.mixed'
    : 'trace.dash.kpi.tokens.estimated'

  // Token bar segments: measured I/O/Cache split when available, otherwise category split
  const hasMeasuredSplit = tokens.input !== undefined && tokens.output !== undefined
    && (tokens.input + tokens.output) > 0
  let segA = 0
  let segB = 0
  let segC = 0
  let segD = 0
  if (hasMeasuredSplit) {
    const cached = Math.min(tokens.input!, tokens.cachedInput ?? 0)
    const freshIn = Math.max(0, tokens.input! - cached)
    const out = tokens.output!
    const sum = Math.max(1, cached + freshIn + out)
    segA = Math.round((cached / sum) * 100)
    segB = Math.round((freshIn / sum) * 100)
    segC = Math.max(0, 100 - segA - segB)
  } else {
    const sum = Math.max(1, tokens.user + tokens.assistant + tokens.tool + tokens.reasoning)
    segA = Math.round((tokens.user / sum) * 100)
    segB = Math.round((tokens.assistant / sum) * 100)
    segC = Math.round((tokens.tool / sum) * 100)
    segD = Math.max(0, 100 - segA - segB - segC)
  }

  const activeDurationText = formatDurationMs(latency.totalActiveDurationMs ?? latency.wallSpanMs)
  const p50TurnText = formatDurationMs(latency.p50TurnDurationMs)
  const p95TurnText = formatDurationMs(latency.p95TurnDurationMs)
  const avgToolText = formatDurationMs(latency.avgToolDurationMs)
  const p95ToolText = formatDurationMs(latency.p95ToolDurationMs)
  const toolShareText = formatPercentRatio(latency.toolDurationShare)
  const cacheHitText = formatPercentRatio(tokens.cacheHitRate)
  const contextUtilText = formatPercentRatio(tokens.contextWindowRatio)
  const peakDisplayTokens = tokens.peakContextTokens ?? tokens.peakTurnTokens
  const peakContextTurnNumber = tokens.peakContextTurnNumber > 0
    ? tokens.peakContextTurnNumber
    : tokens.peakTurnNumber
  const peakTurnTrend = model.turnTrend.find(p => p.turnNumber === peakContextTurnNumber)
  const showCumulativePeakNote = tokens.peakTurnTokens > peakDisplayTokens
  const isPeakContextEstimated = tokens.source === 'estimated' || tokens.peakContextSource === 'estimated'

  const activeCallRows: readonly DashboardCallRankRow[] = effectiveCallsTab === 'slowest'
    ? model.slowestToolCalls.slice(0, 10)
    : model.heaviestToolCalls.slice(0, 10)
  const maxCallMetric = useMemo(() => {
    if (effectiveCallsTab === 'slowest') {
      return Math.max(1, ...activeCallRows.map(c => c.durationMs ?? 0))
    }
    return Math.max(1, ...activeCallRows.map(c => c.totalBytes))
  }, [activeCallRows, effectiveCallsTab])

  const activeTurnRows: readonly DashboardTurnRankRow[] = turnsTab === 'tuples'
    ? model.longestTupleTurns.slice(0, 10)
    : turnsTab === 'tokens'
    ? model.topTurnsByTokens.slice(0, 10)
    : model.topTurnsByDuration.slice(0, 10)
  const maxTurnRankMetric = useMemo(() => {
    if (turnsTab === 'tuples') {
      return Math.max(1, ...activeTurnRows.map(r => Math.max(r.maxConsecutiveTools, r.toolCount, r.stepCount)))
    }
    if (turnsTab === 'duration') {
      return Math.max(1, ...activeTurnRows.map(r => r.durationMs ?? 0))
    }
    return Math.max(1, ...activeTurnRows.map(r => r.tokens))
  }, [activeTurnRows, turnsTab])

  return (
    <div className='cx-tod-root' data-narrow={narrow ? 'true' : undefined} data-tod-dashboard='true'>
      {/* 1. Expanded 6-Card KPI Grid */}
      <section className='cx-tod-kpi-grid' aria-label={t('trace.tab.overview')}>
        {/* Card 1: Token Consumption */}
        <article className='cx-tod-kpi-card' data-kpi='tokens'>
          <div className='cx-tod-kpi-head'>
            <span className='cx-tod-kpi-label'>{t('trace.dash.kpi.tokens')}</span>
            <span
              className='cx-tod-badge'
              data-tone={tokens.source === 'measured' ? 'ok' : tokens.source === 'mixed' ? 'warn' : 'subtle'}
            >
              {t(tokenBadgeKey)}
            </span>
          </div>
          <div className='cx-tod-kpi-value-row'>
            <strong className='cx-tod-kpi-value'>
              {tokens.source === 'estimated' ? '~' : ''}
              {formatCompactNumber(tokens.total)}
            </strong>
            {cacheHitText && (
              <span className='cx-tod-badge' data-tone='ok'>
                {t('trace.dash.kpi.cache.hit')} {cacheHitText}
              </span>
            )}
          </div>
          <div className='cx-tod-mini-bar' aria-hidden='true'>
            {hasMeasuredSplit
              ? (
                <>
                  {segA > 0 && <span className='cx-tod-seg-cache' style={{ width: `${segA}%` }} />}
                  {segB > 0 && <span className='cx-tod-seg-input' style={{ width: `${segB}%` }} />}
                  {segC > 0 && <span className='cx-tod-seg-output' style={{ width: `${segC}%` }} />}
                </>
              )
              : (
                <>
                  {segA > 0 && <span className='cx-tod-seg-input' style={{ width: `${segA}%` }} />}
                  {segB > 0 && <span className='cx-tod-seg-cache' style={{ width: `${segB}%` }} />}
                  {segC > 0 && <span className='cx-tod-seg-output' style={{ width: `${segC}%` }} />}
                  {segD > 0 && <span className='cx-tod-seg-reasoning' style={{ width: `${segD}%` }} />}
                </>
              )}
          </div>
          <span className='cx-tod-kpi-sub'>
            {hasMeasuredSplit
              ? `${t('trace.dash.kpi.input')} ${formatCompactNumber(tokens.input!)} · ${t('trace.dash.kpi.output')} ${
                formatCompactNumber(tokens.output!)
              } · ${t('trace.dash.kpi.avg.turn')} ${formatCompactNumber(tokens.avgPerTurn)}`
              : `${t('trace.kpi.user')} ${formatCompactNumber(tokens.user)} · ${t('trace.kpi.tool.output')} ${
                formatCompactNumber(tokens.tool)
              } · ${t('trace.dash.kpi.avg.turn')} ${formatCompactNumber(tokens.avgPerTurn)}`}
          </span>
        </article>

        {/* Card 2: Latency Overview */}
        <article className='cx-tod-kpi-card' data-kpi='latency'>
          <div className='cx-tod-kpi-head'>
            <span className='cx-tod-kpi-label'>{t('trace.dash.kpi.latency')}</span>
            {toolShareText && (
              <span className='cx-tod-badge' data-tone='accent'>
                {t('trace.dash.kpi.tool.share')} {toolShareText}
              </span>
            )}
          </div>
          <div className='cx-tod-kpi-value-row'>
            <strong className='cx-tod-kpi-value'>{activeDurationText ?? '—'}</strong>
            {latency.avgTurnDurationMs !== undefined && (
              <span className='cx-tod-kpi-unit'>
                {t('trace.dash.kpi.avg.turn')} {formatDurationMs(latency.avgTurnDurationMs)}
              </span>
            )}
          </div>
          {latency.toolDurationShare !== undefined && (
            <div className='cx-tod-mini-bar' aria-hidden='true'>
              <span
                className='cx-tod-seg-output'
                style={{ width: `${Math.max(4, Math.round(latency.toolDurationShare * 100))}%` }}
              />
            </div>
          )}
          <span className='cx-tod-kpi-sub'>
            {p50TurnText && p95TurnText
              ? `P50 ${p50TurnText} · P95 ${p95TurnText}`
              : latency.maxTurnDurationMs !== undefined
              ? `Max ${formatDurationMs(latency.maxTurnDurationMs)}`
              : t('trace.dash.kpi.latency.none')}
          </span>
        </article>

        {/* Card 3: Tool Calls */}
        <article className='cx-tod-kpi-card' data-kpi='tools'>
          <div className='cx-tod-kpi-head'>
            <span className='cx-tod-kpi-label'>{t('trace.kpi.tools')}</span>
            {analytics.toolSuccessRate !== undefined && (
              <span className='cx-tod-badge' data-tone={successTone(analytics.toolSuccessRate)}>
                {t('trace.kpi.success.rate')} {analytics.toolSuccessRate}%
              </span>
            )}
          </div>
          <div className='cx-tod-kpi-value-row'>
            <strong className='cx-tod-kpi-value'>{analytics.toolCallCount}</strong>
            <span className='cx-tod-kpi-unit'>
              {model.uniqueToolCount} {t('trace.dash.kpi.tools.unique')}
            </span>
            {analytics.toolErrorCount > 0 && (
              <span className='cx-tod-badge' data-tone='danger'>
                {analytics.toolErrorCount} {t('trace.kpi.errors')}
              </span>
            )}
          </div>
          <span className='cx-tod-kpi-sub'>
            {avgToolText
              ? `${t('trace.dash.kpi.tools.avg')} ${avgToolText}${p95ToolText ? ` · P95 ${p95ToolText}` : ''}`
              : analytics.toolCallCount > 0
              ? `${analytics.toolSuccessCount}/${analytics.toolCallCount} OK`
              : t('trace.tools.empty')}
          </span>
        </article>

        {/* Card 4: Turns & Long Chains (Tuples) */}
        <article className='cx-tod-kpi-card' data-kpi='tuples'>
          <div className='cx-tod-kpi-head'>
            <span className='cx-tod-kpi-label'>{t('trace.dash.kpi.tuples')}</span>
            <span className='cx-tod-badge' data-tone='subtle'>
              {formatOneDecimal(model.avgToolsPerTurn)} {t('trace.dash.kpi.tools.per.turn')}
            </span>
          </div>
          <div className='cx-tod-kpi-value-row'>
            <strong className='cx-tod-kpi-value'>{analytics.turnCount}</strong>
            <span className='cx-tod-kpi-unit'>
              {t('trace.kpi.user')} {analytics.userMessageCount} / {t('trace.kpi.assistant')}{' '}
              {analytics.assistantMessageCount}
            </span>
          </div>
          <span className='cx-tod-kpi-sub'>
            {model.longestTuple
              ? `${
                t('trace.dash.kpi.longest.chain')
              } #${model.longestTuple.turnNumber} · ${model.longestTuple.stepCount} ${
                t('trace.overview.steps.unit')
              } / ${model.longestTuple.toolCount} ${t('trace.overview.tools.unit')}`
              : `${analytics.steps.length} ${t('trace.overview.steps.unit')}`}
          </span>
        </article>

        {/* Card 5: Reasoning Analysis */}
        <article className='cx-tod-kpi-card' data-kpi='reasoning'>
          <div className='cx-tod-kpi-head'>
            <span className='cx-tod-kpi-label'>{t('trace.dash.kpi.reasoning')}</span>
            {model.reasoningSharePct !== undefined && (
              <span className='cx-tod-badge' data-tone='reasoning'>
                {t('trace.dash.kpi.reasoning.share')} {model.reasoningSharePct}%
              </span>
            )}
          </div>
          <div className='cx-tod-kpi-value-row'>
            <strong className='cx-tod-kpi-value'>{analytics.reasoningCount}</strong>
            <span className='cx-tod-kpi-unit'>
              {formatOneDecimal(model.avgReasoningPerTurn)} {t('trace.dash.kpi.steps.per.turn')}
            </span>
          </div>
          <span className='cx-tod-kpi-sub'>
            {tokens.reasoning > 0
              ? `${tokens.reasoningSource === 'measured' ? '' : '~'}${formatCompactNumber(tokens.reasoning)} tok${
                analytics.compactionCount > 0
                  ? ` · ${analytics.compactionCount} ${t('trace.compaction.badge')}`
                  : ''
              }`
              : analytics.compactionCount > 0
              ? `${analytics.compactionCount} ${t('trace.compaction.badge')}`
              : `${analytics.reasoningCount} ${t('trace.kpi.steps')}`}
          </span>
        </article>

        {/* Card 6: Peak Context & Payload Volume */}
        <article
          className={`cx-tod-kpi-card${onInspectContextAtTurn ? ' cx-tod-kpi-card-interactive' : ''}`}
          data-kpi='context'
          role={onInspectContextAtTurn ? 'button' : undefined}
          tabIndex={onInspectContextAtTurn ? 0 : undefined}
          title={onInspectContextAtTurn ? t('trace.dash.kpi.context.inspect') : undefined}
          onClick={onInspectContextAtTurn ? () => onInspectContextAtTurn(peakTurnTrend?.turnId) : undefined}
          onKeyDown={onInspectContextAtTurn
            ? event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onInspectContextAtTurn(peakTurnTrend?.turnId)
              }
            }
            : undefined}
        >
          <div className='cx-tod-kpi-head'>
            <span className='cx-tod-kpi-label'>{t('trace.dash.kpi.context.peak')}</span>
            {peakContextTurnNumber > 0 && (
              <button
                type='button'
                className='cx-tod-badge-btn'
                onClick={event => {
                  event.stopPropagation()
                  if (onInspectContextAtTurn) {
                    onInspectContextAtTurn(peakTurnTrend?.turnId)
                  } else if (peakTurnTrend) {
                    onInspectTurnInTimeline(peakTurnTrend.turnId, peakTurnTrend.firstStepId)
                  }
                }}
                title={onInspectContextAtTurn
                  ? t('trace.dash.kpi.context.inspect')
                  : t('trace.dash.rank.turns.inspect.hint')}
              >
                #{peakContextTurnNumber}
              </button>
            )}
          </div>
          <div className='cx-tod-kpi-value-row'>
            <strong className='cx-tod-kpi-value'>
              {isPeakContextEstimated ? '~' : ''}
              {formatCompactNumber(peakDisplayTokens)}
            </strong>
            {tokens.contextWindow && (
              <span className='cx-tod-kpi-unit'>/ {formatCompactNumber(tokens.contextWindow)}</span>
            )}
          </div>
          {tokens.contextWindowRatio !== undefined && (
            <div className='cx-tod-mini-bar' aria-hidden='true'>
              <span
                className='cx-tod-seg-util'
                data-tone={contextTone(tokens.contextWindowRatio)}
                style={{ width: `${Math.max(4, Math.round(tokens.contextWindowRatio * 100))}%` }}
              />
            </div>
          )}
          <span className='cx-tod-kpi-sub'>
            {[
              contextUtilText ? `${t('trace.dash.kpi.window.util')} ${contextUtilText}` : undefined,
              showCumulativePeakNote
                ? `${t('trace.dash.kpi.turn.cumulative')} ${formatCompactNumber(tokens.peakTurnTokens)}`
                : undefined,
              `${t('trace.dash.kpi.payload.vol')} ${formatBytesShort(tokens.totalPayloadBytes)}`,
            ].filter(Boolean).join(' · ')}
          </span>
        </article>
      </section>

      {/* 2. Per-Turn Token / Latency / Tools Trend Strip */}
      <section className='cx-tod-card cx-tod-trend-card' data-tod-trend='true'>
        <div className='cx-tod-card-head'>
          <div className='cx-tod-card-title-group'>
            <h4 className='cx-tod-card-title'>{t('trace.dash.trend.title')}</h4>
            <span className='cx-tod-card-hint'>{t('trace.dash.trend.hint')}</span>
          </div>
          <div className='cx-tod-pills' role='tablist' aria-label={t('trace.dash.trend.title')}>
            {TREND_METRIC_OPTIONS.map(opt => {
              const active = trendMetric === opt.id
              return (
                <button
                  key={opt.id}
                  type='button'
                  role='tab'
                  className='cx-tod-pill'
                  aria-selected={active}
                  data-active={active ? 'true' : undefined}
                  data-tod-trend-metric={opt.id}
                  onClick={() => setTrendMetric(opt.id)}
                >
                  <TrendMetricIcon metric={opt.id} />
                  <span>{t(opt.labelKey)}</span>
                </button>
              )
            })}
          </div>
        </div>

        {trendMetric === 'duration' && !hasTrendDurations
          ? <p className='cx-tod-empty'>{t('trace.dash.trend.no.duration')}</p>
          : (
            <div className='cx-tod-trend-wrap' onMouseLeave={() => setHoveredTurnIndex(null)}>
              <div className='cx-tod-trend-bars' role='list'>
                <span className='cx-tod-trend-gridline' style={{ bottom: '50%' }} aria-hidden='true' />
                {model.turnTrend.map((point, idx) => {
                  const val = trendPointValue(point, trendMetric)
                  const heightPct = val > 0 ? Math.max(8, Math.round((val / maxTrendValue) * 100)) : 4
                  const isSelected = selectedTurnId === point.turnId
                  const isHovered = hoveredTurnIndex === idx
                  return (
                    <button
                      key={point.turnId}
                      type='button'
                      role='listitem'
                      className='cx-tod-trend-bar-btn'
                      data-trace-turn-id={point.turnId}
                      data-focused={isSelected ? 'true' : undefined}
                      data-hovered={isHovered ? 'true' : undefined}
                      data-has-error={point.errorCount > 0 ? 'true' : undefined}
                      data-longest={point.isLongestTuple ? 'true' : undefined}
                      aria-label={`#${point.turnNumber} ${point.promptPreview || ''}`.trim()}
                      onMouseEnter={() => setHoveredTurnIndex(idx)}
                      onFocus={() => setHoveredTurnIndex(idx)}
                      onBlur={() => setHoveredTurnIndex(curr => (curr === idx ? null : curr))}
                      onClick={() => onInspectTurnInTimeline(point.turnId, point.firstStepId)}
                    >
                      <span
                        className='cx-tod-trend-bar-fill'
                        data-metric={trendMetric}
                        data-has-error={point.errorCount > 0 ? 'true' : undefined}
                        data-longest={point.isLongestTuple ? 'true' : undefined}
                        style={{ height: `${heightPct}%` }}
                      />
                    </button>
                  )
                })}
              </div>

              <div className='cx-tod-trend-foot'>
                {hoveredPoint
                  ? (
                    <div className='cx-tod-trend-readout' data-tod-trend-tooltip='true'>
                      <span className='cx-tod-turn-chip'>#{hoveredPoint.turnNumber}</span>
                      <span className='cx-tod-trend-readout-metrics'>
                        {hoveredPoint.tokenSource === 'estimated' ? '~' : ''}
                        {formatCompactNumber(hoveredPoint.tokens)} tok
                        {hoveredPoint.durationMs !== undefined ? ` · ${formatDurationMs(hoveredPoint.durationMs)}` : ''}
                        {' · '}
                        {hoveredPoint.toolCount} {t('trace.overview.tools.unit')}
                        {hoveredPoint.errorCount > 0
                          ? ` · ${hoveredPoint.errorCount} ${t('trace.overview.errors.unit')}`
                          : ''}
                      </span>
                      {hoveredPoint.isLongestTuple && (
                        <span className='cx-tod-badge' data-tone='accent'>{t('trace.dash.trend.longest')}</span>
                      )}
                      {hoveredPoint.promptPreview && (
                        <span className='cx-tod-trend-readout-preview'>{hoveredPoint.promptPreview}</span>
                      )}
                    </div>
                  )
                  : (
                    <div className='cx-tod-trend-axis'>
                      <span>#1</span>
                      {model.turnTrend.length > 4 && <span>#{Math.ceil(model.turnTrend.length / 2)}</span>}
                      <span>
                        #{model.turnTrend.length} · max{' '}
                        {formatTrendValue(maxTrendValue, trendMetric, tokens.source === 'estimated')}
                      </span>
                    </div>
                  )}
              </div>
            </div>
          )}
      </section>

      {/* 3. Interactive Ranked Leaderboards */}
      <div className='cx-tod-leaderboards'>
        {/* Card 1: Tool Usage Leaderboard */}
        <section className='cx-tod-card' data-tod-card='tool-leaderboard'>
          <div className='cx-tod-card-head'>
            <div className='cx-tod-card-title-group'>
              <h4 className='cx-tod-card-title'>{t('trace.dash.rank.tools.title')}</h4>
              {selectedToolFilter && (
                <button type='button' className='cx-tod-clear-btn' onClick={onClearToolFilter}>
                  {t('trace.filter.clear')}
                </button>
              )}
            </div>
            <div className='cx-tod-pills' role='tablist' aria-label={t('trace.dash.rank.tools.title')}>
              {TOOL_SORT_OPTIONS.map(opt => {
                const active = toolSort === opt.id
                return (
                  <button
                    key={opt.id}
                    type='button'
                    role='tab'
                    className='cx-tod-pill'
                    aria-selected={active}
                    data-active={active ? 'true' : undefined}
                    data-tod-tool-sort={opt.id}
                    onClick={() => setToolSort(opt.id)}
                  >
                    <ToolSortIcon sortKey={opt.id} />
                    <span>{t(opt.labelKey)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {sortedTools.length === 0
            ? <p className='cx-tod-empty'>{t('trace.tools.empty')}</p>
            : (
              <div className='cx-tod-rank-list'>
                {sortedTools.map((tool, index) => {
                  const val = toolMetricValue(tool, toolSort)
                  const barPct = Math.max(4, Math.round((val / maxToolMetric) * 100))
                  const isFiltered = selectedToolFilter === tool.name
                  const totalDurStr = formatDurationMs(tool.totalDurationMs)
                  const avgDurStr = formatDurationMs(tool.avgDurationMs)
                  const p95DurStr = formatDurationMs(tool.p95DurationMs)
                  const detailParts: string[] = []
                  if (totalDurStr) detailParts.push(`${t('trace.dash.rank.sort.total-ms')} ${totalDurStr}`)
                  if (avgDurStr) detailParts.push(`${t('trace.dash.rank.sort.avg-ms')} ${avgDurStr}`)
                  if (p95DurStr) detailParts.push(`P95 ${p95DurStr}`)
                  if (tool.totalBytes > 0) detailParts.push(formatBytesShort(tool.totalBytes))
                  if (tool.successRate !== undefined) {
                    detailParts.push(`${t('trace.kpi.success.rate')} ${tool.successRate}%`)
                  }
                  const primaryMetric = toolSort === 'total-ms'
                    ? (totalDurStr ?? `${tool.count}×`)
                    : toolSort === 'avg-ms'
                    ? (avgDurStr ?? `${tool.count}×`)
                    : toolSort === 'bytes'
                    ? formatBytesShort(tool.totalBytes)
                    : `${tool.count}× (${tool.sharePct}%)`
                  return (
                    <button
                      key={tool.name}
                      type='button'
                      className='cx-tod-rank-row'
                      data-selected={isFiltered ? 'true' : undefined}
                      data-has-error={tool.errorCount > 0 ? 'true' : undefined}
                      title={t('trace.dash.rank.tools.filter.hint')}
                      onClick={() => {
                        if (isFiltered) onClearToolFilter()
                        else onSelectToolInTimeline(tool.name)
                      }}
                    >
                      <div className='cx-tod-rank-top'>
                        <span className='cx-tod-rank-num' data-top={index < 3 ? 'true' : undefined}>#{index + 1}</span>
                        <span className='cx-tod-mono-name'>{tool.name}</span>
                        <span className='cx-tod-rank-metrics'>
                          {tool.errorCount > 0 && (
                            <span className='cx-tod-badge' data-tone='danger'>
                              {tool.errorCount} {t('trace.kpi.errors')}
                            </span>
                          )}
                          <span className='cx-tod-metric-strong'>{primaryMetric}</span>
                        </span>
                      </div>
                      {detailParts.length > 0 && <span className='cx-tod-row-preview'>{detailParts.join(' · ')}</span>}
                      <div className='cx-tod-rank-bar-track' aria-hidden='true'>
                        <span
                          className='cx-tod-rank-bar-fill'
                          data-tone={tool.errorCount > 0 ? 'warn' : 'primary'}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
        </section>

        {/* Card 2: Top Calls (Slowest | Heaviest | Error Hotspots) */}
        <section className='cx-tod-card' data-tod-card='top-calls'>
          <div className='cx-tod-card-head'>
            <h4 className='cx-tod-card-title'>{t('trace.dash.rank.calls.title')}</h4>
            <div className='cx-tod-pills' role='tablist' aria-label={t('trace.dash.rank.calls.title')}>
              <button
                type='button'
                role='tab'
                className='cx-tod-pill'
                aria-selected={effectiveCallsTab === 'slowest'}
                data-active={effectiveCallsTab === 'slowest' ? 'true' : undefined}
                data-tod-calls-tab='slowest'
                onClick={() => setCallsTab('slowest')}
              >
                <TabClockIcon size={12} />
                <span>{t('trace.dash.rank.calls.slowest')}</span>
              </button>
              <button
                type='button'
                role='tab'
                className='cx-tod-pill'
                aria-selected={effectiveCallsTab === 'heaviest'}
                data-active={effectiveCallsTab === 'heaviest' ? 'true' : undefined}
                data-tod-calls-tab='heaviest'
                onClick={() => setCallsTab('heaviest')}
              >
                <TabBytesIcon size={12} />
                <span>{t('trace.dash.rank.calls.heaviest')}</span>
              </button>
              {model.errorHotspots.length > 0 && (
                <button
                  type='button'
                  role='tab'
                  className='cx-tod-pill'
                  aria-selected={effectiveCallsTab === 'errors'}
                  data-active={effectiveCallsTab === 'errors' ? 'true' : undefined}
                  data-tone='danger'
                  data-tod-calls-tab='errors'
                  onClick={() => setCallsTab('errors')}
                >
                  <TabAlertIcon size={12} />
                  <span>{t('trace.dash.rank.calls.errors')}</span>
                  <span className='cx-tod-pill-count'>{model.errorHotspots.length}</span>
                </button>
              )}
            </div>
          </div>

          {effectiveCallsTab === 'errors'
            ? (
              model.errorHotspots.length === 0
                ? <p className='cx-tod-empty'>{t('trace.dash.rank.calls.empty.errors')}</p>
                : (
                  <div className='cx-tod-rank-list'>
                    {model.errorHotspots.slice(0, 10).map((hotspot, index) => (
                      <button
                        key={hotspot.name}
                        type='button'
                        className='cx-tod-rank-row'
                        data-has-error='true'
                        title={t('trace.dash.rank.calls.inspect.hint')}
                        onClick={() => {
                          if (hotspot.sampleTurnId && hotspot.sampleStepId) {
                            onInspectStepInTimeline(hotspot.sampleTurnId, hotspot.sampleStepId)
                          } else {
                            onSelectToolInTimeline(hotspot.name)
                          }
                        }}
                      >
                        <div className='cx-tod-rank-top'>
                          <span className='cx-tod-rank-num' data-top={index < 3 ? 'true' : undefined}>
                            #{index + 1}
                          </span>
                          <span className='cx-tod-mono-name'>{hotspot.name}</span>
                          {hotspot.sampleTurnNumber && (
                            <span className='cx-tod-turn-chip'>#{hotspot.sampleTurnNumber}</span>
                          )}
                          <span className='cx-tod-rank-metrics'>
                            <span className='cx-tod-badge' data-tone='danger'>
                              {hotspot.errorCount}/{hotspot.totalCount} ({Math.round(hotspot.failureRate * 100)}%{' '}
                              {t('trace.dash.rank.calls.fail.rate')})
                            </span>
                          </span>
                        </div>
                        {hotspot.detail && <span className='cx-tod-row-preview'>{hotspot.detail}</span>}
                      </button>
                    ))}
                  </div>
                )
            )
            : activeCallRows.length === 0
            ? (
              <p className='cx-tod-empty'>
                {effectiveCallsTab === 'slowest'
                  ? t('trace.dash.rank.calls.empty.slowest')
                  : t('trace.dash.rank.calls.empty.heaviest')}
              </p>
            )
            : (
              <div className='cx-tod-rank-list'>
                {activeCallRows.map((call, index) => {
                  const rawMetric = effectiveCallsTab === 'slowest' ? (call.durationMs ?? 0) : call.totalBytes
                  const barPct = Math.max(4, Math.round((rawMetric / maxCallMetric) * 100))
                  return (
                    <button
                      key={`${effectiveCallsTab}:${call.stepId}`}
                      type='button'
                      className='cx-tod-rank-row'
                      data-has-error={call.isError ? 'true' : undefined}
                      title={t('trace.dash.rank.calls.inspect.hint')}
                      onClick={() => onInspectStepInTimeline(call.turnId, call.stepId)}
                    >
                      <div className='cx-tod-rank-top'>
                        <span className='cx-tod-rank-num' data-top={index < 3 ? 'true' : undefined}>#{index + 1}</span>
                        <span className='cx-tod-mono-name'>{call.toolName}</span>
                        <span className='cx-tod-turn-chip'>#{call.turnNumber}</span>
                        <span className='cx-tod-rank-metrics'>
                          {call.isError && (
                            <span className='cx-tod-badge' data-tone='danger'>
                              {call.exitCode !== undefined && call.exitCode !== 0
                                ? `exit ${call.exitCode}`
                                : t('trace.kpi.errors')}
                            </span>
                          )}
                          {effectiveCallsTab === 'slowest'
                            ? (
                              <>
                                <span className='cx-tod-metric-muted'>{formatBytesShort(call.totalBytes)}</span>
                                <span className='cx-tod-metric-strong'>
                                  {formatDurationMs(call.durationMs) ?? '—'}
                                </span>
                              </>
                            )
                            : (
                              <>
                                {call.durationMs !== undefined && (
                                  <span className='cx-tod-metric-muted'>{formatDurationMs(call.durationMs)}</span>
                                )}
                                <span className='cx-tod-metric-strong'>{formatBytesShort(call.totalBytes)}</span>
                              </>
                            )}
                        </span>
                      </div>
                      {call.commandPreview && <span className='cx-tod-row-preview'>{call.commandPreview}</span>}
                      <div className='cx-tod-rank-bar-track' aria-hidden='true'>
                        <span
                          className='cx-tod-rank-bar-fill'
                          data-tone={call.isError
                            ? 'danger'
                            : effectiveCallsTab === 'slowest'
                            ? 'warn'
                            : 'accent'}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
        </section>

        {/* Card 3: Long Tuples & Heavy Turns (Full-width bottom row for roomy previews & tuple metrics) */}
        <section className='cx-tod-card cx-tod-card-wide' data-tod-card='turn-leaderboard'>
          <div className='cx-tod-card-head'>
            <h4 className='cx-tod-card-title'>{t('trace.dash.rank.turns.title')}</h4>
            <div className='cx-tod-pills' role='tablist' aria-label={t('trace.dash.rank.turns.title')}>
              {TOP_TURNS_TABS.map(tab => {
                const active = turnsTab === tab.id
                return (
                  <button
                    key={tab.id}
                    type='button'
                    role='tab'
                    className='cx-tod-pill'
                    aria-selected={active}
                    data-active={active ? 'true' : undefined}
                    data-tod-turns-tab={tab.id}
                    onClick={() => setTurnsTab(tab.id)}
                  >
                    <TopTurnsIcon tabId={tab.id} />
                    <span>{t(tab.labelKey)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {activeTurnRows.length === 0
            ? <p className='cx-tod-empty'>{t('trace.dash.rank.turns.empty')}</p>
            : (
              <div className='cx-tod-rank-list'>
                {activeTurnRows.map((turn, index) => {
                  const metric = turnsTab === 'tuples'
                    ? Math.max(turn.maxConsecutiveTools, turn.toolCount, turn.stepCount)
                    : turnsTab === 'duration'
                    ? (turn.durationMs ?? 0)
                    : turn.tokens
                  const barPct = Math.max(5, Math.round((metric / maxTurnRankMetric) * 100))
                  const isFocused = selectedTurnId === turn.turnId
                  return (
                    <button
                      key={`${turnsTab}:${turn.turnId}`}
                      type='button'
                      className='cx-tod-rank-row'
                      data-trace-turn-id={turn.turnId}
                      data-focused={isFocused ? 'true' : undefined}
                      data-has-error={turn.hasIssue ? 'true' : undefined}
                      title={t('trace.dash.rank.turns.inspect.hint')}
                      onClick={() => onInspectTurnInTimeline(turn.turnId, turn.firstStepId)}
                    >
                      <div className='cx-tod-rank-top'>
                        <span className='cx-tod-rank-num' data-top={index < 3 ? 'true' : undefined}>#{index + 1}</span>
                        <span className='cx-tod-turn-chip'>#{turn.turnNumber}</span>
                        <span className='cx-tod-turn-preview'>
                          {turn.preview || `${t('trace.turn.prefix')} #${turn.turnNumber}`}
                        </span>
                        <span className='cx-tod-rank-metrics'>
                          {turn.maxConsecutiveTools > 1 && (
                            <span className='cx-tod-badge' data-tone='accent'>
                              {t('trace.dash.rank.turns.streak')} ×{turn.maxConsecutiveTools}
                            </span>
                          )}
                          <span className='cx-tod-metric-muted'>
                            {turn.stepCount} {t('trace.overview.steps.unit')} · {turn.toolCount}{' '}
                            {t('trace.overview.tools.unit')}
                          </span>
                          {turn.durationMs !== undefined && (
                            <span className={turnsTab === 'duration' ? 'cx-tod-metric-strong' : 'cx-tod-metric-muted'}>
                              {formatDurationMs(turn.durationMs)}
                            </span>
                          )}
                          <span className={turnsTab === 'tokens' ? 'cx-tod-metric-strong' : 'cx-tod-metric-muted'}>
                            {turn.tokenSource === 'estimated' ? '~' : ''}
                            {formatCompactNumber(turn.tokens)} tok
                          </span>
                        </span>
                      </div>
                      <div className='cx-tod-rank-bar-track' aria-hidden='true'>
                        <span
                          className='cx-tod-rank-bar-fill'
                          data-tone={turn.hasIssue
                            ? 'danger'
                            : turnsTab === 'tuples'
                            ? 'accent'
                            : turnsTab === 'duration'
                            ? 'warn'
                            : 'primary'}
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
        </section>
      </div>
    </div>
  )
}
