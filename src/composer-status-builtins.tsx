import type {
  ComposerStatusBarItemProps,
  ComposerStatusBarItemRegistration,
  ComposerStatusBarLocale,
} from './composer-status-bar.js'
import {
  formatDurationCompact,
  formatTokenCountCompact,
  formatTokenRate,
  formatTokenUsageCompact,
} from './composer-status-metrics.js'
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

function TokenRateWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTokenRate(metrics)) return null
  const value = formatTokenRate(metrics.outputTokensPerSec, metrics.outputRateSource)
  const isLive = metrics.isStreaming
  const tooltipKey: ComposerStatusStringKey = isLive
    ? (metrics.outputRateSource === 'estimated' ? 'composer.status.rate.live.estimated' : 'composer.status.rate.live')
    : metrics.outputRateSource === 'estimated'
    ? 'composer.status.rate.estimated'
    : 'composer.status.rate.last'
  const detailParts = [labelFor(tooltipKey, locale)]
  if (metrics.latestTurnOutputTokens !== undefined && metrics.latestTurnDurationMs !== undefined) {
    detailParts.push(
      `${formatTokenCountCompact(metrics.latestTurnOutputTokens)} tok / ${
        formatDurationCompact(metrics.latestTurnDurationMs)
      }`,
    )
  }
  return (
    <span
      className='cx-top-status-metric'
      data-live={isLive ? 'true' : undefined}
      data-historical={!isLive ? 'true' : undefined}
      title={detailParts.join(' · ')}
    >
      <BoltIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function TurnDurationWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTurnDuration(metrics)) return null
  const value = formatDurationCompact(metrics.turnDurationMs)
  const isLive = metrics.turnDurationSource === 'live'
  const tooltipKey: ComposerStatusStringKey = isLive ? 'composer.status.duration.live' : 'composer.status.duration.last'
  return (
    <span
      className='cx-top-status-metric'
      data-live={isLive ? 'true' : undefined}
      data-historical={!isLive ? 'true' : undefined}
      title={`${labelFor(tooltipKey, locale)} · ${value}`}
    >
      <ClockIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function TokenUsageWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  if (!hasTokenUsage(metrics)) return null
  const value = formatTokenUsageCompact(metrics)
  const tooltipParts: string[] = []
  if (metrics.contextUsageRatio !== undefined) {
    tooltipParts.push(labelFor('composer.status.usage.context', locale))
  } else if (metrics.tokenSource === 'estimated') {
    tooltipParts.push(labelFor('composer.status.usage.estimated', locale))
  } else {
    tooltipParts.push(labelFor('composer.status.usage.total', locale))
  }
  if (metrics.inputTokens !== undefined || metrics.outputTokens !== undefined) {
    const inText = metrics.inputTokens !== undefined ? formatTokenCountCompact(metrics.inputTokens) : '—'
    const outText = metrics.outputTokens !== undefined ? formatTokenCountCompact(metrics.outputTokens) : '—'
    tooltipParts.push(locale === 'zh-CN' ? `输入 ${inText} / 输出 ${outText}` : `In ${inText} / Out ${outText}`)
  }
  if (metrics.contextWindow !== undefined && metrics.contextUsageRatio !== undefined) {
    const pct = Math.max(1, Math.round(metrics.contextUsageRatio * 100))
    tooltipParts.push(`${pct}% / ${formatTokenCountCompact(metrics.contextWindow)}`)
  }
  return (
    <span className='cx-top-status-metric' title={tooltipParts.join(' · ')}>
      <TokenLayersIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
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
      title={`${labelFor('composer.status.activity.tooltip', locale)} · ${turnText} · ${toolText}`}
    >
      <ActivityPulseIcon />
      <span className='cx-top-status-value'>{summary}</span>
    </span>
  )
}

export const BUILTIN_COMPOSER_STATUS_ITEMS: readonly ComposerStatusBarItemRegistration[] = [
  {
    id: 'token-rate',
    label: locale => labelFor('composer.status.item.token.rate', locale),
    defaultZone: 'left',
    defaultOrder: 10,
    isAvailable: hasTokenRate,
    render: TokenRateWidget,
  },
  {
    id: 'turn-duration',
    label: locale => labelFor('composer.status.item.turn.duration', locale),
    defaultZone: 'left',
    defaultOrder: 20,
    isAvailable: hasTurnDuration,
    render: TurnDurationWidget,
  },
  {
    id: 'token-usage',
    label: locale => labelFor('composer.status.item.token.usage', locale),
    defaultZone: 'right',
    defaultOrder: 10,
    isAvailable: hasTokenUsage,
    render: TokenUsageWidget,
  },
  {
    id: 'turn-activity',
    label: locale => labelFor('composer.status.item.turn.activity', locale),
    defaultZone: 'right',
    defaultOrder: 20,
    isAvailable: hasTurnActivity,
    render: TurnActivityWidget,
  },
]
