import type {
  ComposerStatusBarItemProps,
  ComposerStatusBarItemRegistration,
  ComposerStatusBarLocale,
} from './composer-status-bar.js'
import {
  formatDurationCompact,
  formatLastUpdatedTime,
  formatTokenCountCompact,
  formatTokenRate,
  formatTokenUsageCompact,
} from './composer-status-metrics.js'
import {
  StatusDetailCard,
  StatusDetailProgressBar,
  StatusDetailRow,
  StatusDetailSparkline,
} from './composer-status-popover.js'
import { composerStatusStrings } from './locales-composer-status.js'

type ComposerStatusStringKey = keyof typeof composerStatusStrings

function labelFor(key: ComposerStatusStringKey, locale: ComposerStatusBarLocale): string {
  const pair = composerStatusStrings[key]
  return locale === 'zh-CN' ? pair[0] : pair[1]
}

function BoltIcon() {
  return (
    <svg className='cx-top-status-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8.85 1.75L3.4 9.1H7.7L7.15 14.25L12.6 6.9H8.3L8.85 1.75Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function ClockIcon() {
  return (
    <svg className='cx-top-status-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M8 4.75V8.25L10.45 9.7'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function TokenLayersIcon() {
  return (
    <svg className='cx-top-status-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.25L13.5 5.25L8 8.25L2.5 5.25L8 2.25Z'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M2.5 8.15L8 11.15L13.5 8.15'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M2.5 11.05L8 14.05L13.5 11.05'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function ActivityPulseIcon() {
  return (
    <svg className='cx-top-status-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M1.75 8.25H4.4L6.15 3.75L9.15 12.25L11.1 7.25L12.1 8.25H14.25'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function hasTokenRate(metrics: ComposerStatusBarItemProps['metrics']): boolean {
  return (
    metrics.outputTokensPerSec !== undefined
    && Number.isFinite(metrics.outputTokensPerSec)
    && metrics.outputTokensPerSec > 0
  )
}

function hasTurnDuration(metrics: ComposerStatusBarItemProps['metrics']): boolean {
  return (
    metrics.turnDurationMs !== undefined
    && Number.isFinite(metrics.turnDurationMs)
    && metrics.turnDurationMs >= 0
  )
}

function hasTokenUsage(metrics: ComposerStatusBarItemProps['metrics']): boolean {
  return metrics.totalTokens !== undefined || metrics.inputTokens !== undefined
}

function hasTurnActivity(metrics: ComposerStatusBarItemProps['metrics']): boolean {
  return metrics.turnCount > 0 || metrics.isStreaming
}

function TokenRateWidget({ metrics }: ComposerStatusBarItemProps) {
  if (!hasTokenRate(metrics)) return null
  const value = formatTokenRate(metrics.outputTokensPerSec, metrics.outputRateSource)
  const isLive = metrics.isStreaming
  return (
    <span
      className='cx-top-status-metric'
      data-live={isLive ? 'true' : undefined}
      data-historical={!isLive ? 'true' : undefined}
    >
      <BoltIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function renderTokenRateDetail({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTokenRate(metrics)) return null
  const isLive = metrics.isStreaming
  const primaryLabel = labelFor(isLive ? 'composer.status.rate.live' : 'composer.status.rate.last', locale)
  const primaryValue = formatTokenRate(metrics.outputTokensPerSec, metrics.outputRateSource)
  const sourceBadge = metrics.outputRateSource === 'estimated'
    ? labelFor('composer.status.source.estimated', locale)
    : labelFor('composer.status.source.measured', locale)

  return (
    <StatusDetailCard
      title={labelFor('composer.status.item.token.rate', locale)}
      badge={sourceBadge}
      badgeTone={isLive ? 'live' : undefined}
    >
      <dl className='cx-status-detail-rows'>
        <StatusDetailRow label={primaryLabel} value={primaryValue} emphasis />
        {metrics.rolling60sTokensPerSec !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.rate.rolling60s', locale)}
            value={formatTokenRate(metrics.rolling60sTokensPerSec, metrics.outputRateSource)}
          />
        )}
        {metrics.sessionAvgTokensPerSec !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.rate.session.avg', locale)}
            value={formatTokenRate(metrics.sessionAvgTokensPerSec, metrics.outputRateSource)}
          />
        )}
      </dl>
      {metrics.rateSampleHistory && metrics.rateSampleHistory.length >= 3 && (
        <StatusDetailSparkline
          values={metrics.rateSampleHistory}
          ariaLabel={labelFor('composer.status.item.token.rate', locale)}
        />
      )}
      {metrics.latestTurnOutputTokens !== undefined && metrics.latestTurnDurationMs !== undefined && (
        <div className='cx-status-detail-footnote'>
          {`${formatTokenCountCompact(metrics.latestTurnOutputTokens)} tok / ${
            formatDurationCompact(metrics.latestTurnDurationMs)
          }`}
        </div>
      )}
    </StatusDetailCard>
  )
}

function TurnDurationWidget({ metrics }: ComposerStatusBarItemProps) {
  if (!hasTurnDuration(metrics)) return null
  const value = formatDurationCompact(metrics.turnDurationMs)
  const isLive = metrics.turnDurationSource === 'live'
  return (
    <span
      className='cx-top-status-metric'
      data-live={isLive ? 'true' : undefined}
      data-historical={!isLive ? 'true' : undefined}
    >
      <ClockIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function renderTurnDurationDetail({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTurnDuration(metrics)) return null
  const isLive = metrics.turnDurationSource === 'live'
  const primaryLabel = labelFor(isLive ? 'composer.status.duration.live' : 'composer.status.duration.last', locale)
  const hasStepSplit = metrics.turnDurationReasoningMs !== undefined || metrics.turnDurationToolMs !== undefined
  const hasSessionStats = metrics.sessionTotalDurationMs !== undefined || metrics.sessionAvgDurationMs !== undefined

  return (
    <StatusDetailCard
      title={labelFor('composer.status.item.turn.duration', locale)}
      badge={isLive ? labelFor('composer.status.activity.streaming', locale) : undefined}
      badgeTone={isLive ? 'live' : undefined}
    >
      <dl className='cx-status-detail-rows'>
        <StatusDetailRow
          label={primaryLabel}
          value={formatDurationCompact(metrics.turnDurationMs)}
          emphasis
        />
        {metrics.turnDurationReasoningMs !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.duration.reasoning', locale)}
            value={formatDurationCompact(metrics.turnDurationReasoningMs)}
          />
        )}
        {metrics.turnDurationToolMs !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.duration.tools', locale)}
            value={formatDurationCompact(metrics.turnDurationToolMs)}
          />
        )}
      </dl>
      {hasSessionStats && (
        <>
          {(hasStepSplit || metrics.sessionTotalDurationMs !== undefined) && (
            <div className='cx-status-detail-divider' />
          )}
          <dl className='cx-status-detail-rows'>
            {metrics.sessionTotalDurationMs !== undefined && (
              <StatusDetailRow
                label={labelFor('composer.status.duration.session.total', locale)}
                value={formatDurationCompact(metrics.sessionTotalDurationMs)}
              />
            )}
            {metrics.sessionAvgDurationMs !== undefined && (
              <StatusDetailRow
                label={labelFor('composer.status.duration.session.avg', locale)}
                value={formatDurationCompact(metrics.sessionAvgDurationMs)}
              />
            )}
          </dl>
        </>
      )}
    </StatusDetailCard>
  )
}

function TokenUsageWidget({ metrics }: ComposerStatusBarItemProps) {
  if (!hasTokenUsage(metrics)) return null
  const value = formatTokenUsageCompact(metrics)
  return (
    <span className='cx-top-status-metric'>
      <TokenLayersIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function renderTokenUsageDetail({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTokenUsage(metrics)) return null
  const sourceBadge = metrics.tokenSource === 'estimated'
    ? labelFor('composer.status.source.estimated', locale)
    : labelFor('composer.status.source.measured', locale)
  const hasContextBar = metrics.contextWindow !== undefined && metrics.contextUsageRatio !== undefined
  const contextPct = hasContextBar ? Math.max(1, Math.round(metrics.contextUsageRatio! * 100)) : undefined
  const usedForContext = metrics.contextUsedTokens ?? metrics.inputTokens ?? metrics.totalTokens

  return (
    <StatusDetailCard
      title={labelFor('composer.status.item.token.usage', locale)}
      badge={sourceBadge}
    >
      {hasContextBar && contextPct !== undefined && (
        <StatusDetailProgressBar
          label={labelFor('composer.status.usage.context', locale)}
          valueText={`${formatTokenCountCompact(usedForContext)} / ${
            formatTokenCountCompact(metrics.contextWindow)
          } · ${contextPct}%`}
          ratio={metrics.contextUsageRatio!}
        />
      )}
      <dl className='cx-status-detail-rows'>
        {metrics.inputTokens !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.usage.input', locale)}
            value={formatTokenCountCompact(metrics.inputTokens)}
          />
        )}
        {metrics.outputTokens !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.usage.output', locale)}
            value={formatTokenCountCompact(metrics.outputTokens)}
          />
        )}
        {metrics.cachedInputTokens !== undefined && metrics.cachedInputTokens > 0 && (
          <StatusDetailRow
            label={labelFor('composer.status.usage.cached', locale)}
            value={formatTokenCountCompact(metrics.cachedInputTokens)}
          />
        )}
        {metrics.totalTokens !== undefined && (
          <StatusDetailRow
            label={labelFor('composer.status.usage.total', locale)}
            value={formatTokenCountCompact(metrics.totalTokens)}
            emphasis={!hasContextBar}
          />
        )}
      </dl>
    </StatusDetailCard>
  )
}

function TurnActivityWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTurnActivity(metrics)) return null
  const turnUnit = metrics.turnCount === 1
    ? labelFor('composer.status.activity.turn.one', locale)
    : labelFor('composer.status.activity.turns', locale)
  const toolUnit = metrics.toolCallCount === 1
    ? labelFor('composer.status.activity.tool.one', locale)
    : labelFor('composer.status.activity.tools', locale)
  const turnText = `${metrics.turnCount} ${turnUnit}`
  const toolText = `${metrics.toolCallCount} ${toolUnit}`
  const summary = metrics.isStreaming
    ? `${labelFor('composer.status.activity.streaming', locale)} · ${turnText}`
    : metrics.toolCallCount > 0
    ? `${turnText} · ${toolText}`
    : turnText
  return (
    <span
      className='cx-top-status-metric'
      data-live={metrics.isStreaming ? 'true' : undefined}
    >
      <ActivityPulseIcon />
      <span className='cx-top-status-value'>{summary}</span>
    </span>
  )
}

function renderTurnActivityDetail({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTurnActivity(metrics)) return null
  const updatedText = formatLastUpdatedTime(metrics.lastUpdatedAtMs, locale)
  return (
    <StatusDetailCard
      title={labelFor('composer.status.item.turn.activity', locale)}
      badge={metrics.isStreaming ? labelFor('composer.status.activity.streaming', locale) : undefined}
      badgeTone={metrics.isStreaming ? 'live' : undefined}
    >
      <dl className='cx-status-detail-rows'>
        <StatusDetailRow
          label={labelFor('composer.status.activity.turn.count', locale)}
          value={`${metrics.turnCount}`}
          emphasis
        />
        <StatusDetailRow
          label={labelFor('composer.status.activity.tool.count', locale)}
          value={`${metrics.toolCallCount}`}
        />
        {metrics.reasoningStepCount > 0 && (
          <StatusDetailRow
            label={labelFor('composer.status.activity.reasoning.count', locale)}
            value={`${metrics.reasoningStepCount}`}
          />
        )}
        {updatedText && (
          <StatusDetailRow
            label={labelFor('composer.status.activity.updated', locale)}
            value={updatedText}
          />
        )}
      </dl>
    </StatusDetailCard>
  )
}

export const BUILTIN_COMPOSER_STATUS_ITEMS: readonly ComposerStatusBarItemRegistration[] = [
  {
    id: 'token-rate',
    label: locale => labelFor('composer.status.item.token.rate', locale),
    defaultZone: 'top-left',
    defaultOrder: 10,
    isAvailable: hasTokenRate,
    render: TokenRateWidget,
    renderDetail: renderTokenRateDetail,
  },
  {
    id: 'turn-duration',
    label: locale => labelFor('composer.status.item.turn.duration', locale),
    defaultZone: 'top-left',
    defaultOrder: 20,
    isAvailable: hasTurnDuration,
    render: TurnDurationWidget,
    renderDetail: renderTurnDurationDetail,
  },
  {
    id: 'token-usage',
    label: locale => labelFor('composer.status.item.token.usage', locale),
    defaultZone: 'top-right',
    defaultOrder: 10,
    isAvailable: hasTokenUsage,
    render: TokenUsageWidget,
    renderDetail: renderTokenUsageDetail,
  },
  {
    id: 'turn-activity',
    label: locale => labelFor('composer.status.item.turn.activity', locale),
    defaultZone: 'top-right',
    defaultOrder: 20,
    isAvailable: hasTurnActivity,
    render: TurnActivityWidget,
    renderDetail: renderTurnActivityDetail,
  },
]
