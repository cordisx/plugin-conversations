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

function TokenRateWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  const value = formatTokenRate(metrics.outputTokensPerSec, metrics.outputRateSource)
  const tooltipKey: ComposerStatusStringKey = metrics.outputTokensPerSec === undefined
    ? 'composer.status.rate.empty'
    : metrics.outputRateSource === 'live'
    ? 'composer.status.rate.live'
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
      data-live={metrics.isStreaming && metrics.outputTokensPerSec !== undefined ? 'true' : undefined}
      title={detailParts.join(' · ')}
    >
      {metrics.isStreaming ? <span className='cx-top-status-live-dot' aria-hidden='true' /> : <BoltIcon />}
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function TurnDurationWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  const value = formatDurationCompact(metrics.turnDurationMs)
  const tooltipKey: ComposerStatusStringKey = metrics.turnDurationMs === undefined
    ? 'composer.status.duration.empty'
    : metrics.turnDurationSource === 'live'
    ? 'composer.status.duration.live'
    : 'composer.status.duration.last'
  return (
    <span
      className='cx-top-status-metric'
      data-live={metrics.turnDurationSource === 'live' ? 'true' : undefined}
      title={`${labelFor(tooltipKey, locale)}${metrics.turnDurationMs !== undefined ? ` · ${value}` : ''}`}
    >
      <ClockIcon />
      <span className='cx-top-status-value'>{value}</span>
    </span>
  )
}

function TokenUsageWidget({ metrics, locale }: ComposerStatusBarItemProps) {
  const value = formatTokenUsageCompact(metrics)
  const tooltipParts: string[] = []
  if (metrics.totalTokens === undefined && metrics.inputTokens === undefined) {
    tooltipParts.push(labelFor('composer.status.usage.empty', locale))
  } else if (metrics.contextUsageRatio !== undefined) {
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
  const turnUnit = metrics.turnCount === 1
    ? labelFor('composer.status.activity.turn.one', locale)
    : labelFor('composer.status.activity.turns', locale)
  const toolUnit = metrics.toolCallCount === 1
    ? labelFor('composer.status.activity.tool.one', locale)
    : labelFor('composer.status.activity.tools', locale)
  const turnText = locale === 'zh-CN' ? `${metrics.turnCount} ${turnUnit}` : `${metrics.turnCount} ${turnUnit}`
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
    render: TokenRateWidget,
  },
  {
    id: 'turn-duration',
    label: locale => labelFor('composer.status.item.turn.duration', locale),
    defaultZone: 'left',
    defaultOrder: 20,
    render: TurnDurationWidget,
  },
  {
    id: 'token-usage',
    label: locale => labelFor('composer.status.item.token.usage', locale),
    defaultZone: 'right',
    defaultOrder: 10,
    render: TokenUsageWidget,
  },
  {
    id: 'turn-activity',
    label: locale => labelFor('composer.status.item.turn.activity', locale),
    defaultZone: 'right',
    defaultOrder: 20,
    render: TurnActivityWidget,
  },
]
