import { useMemo } from 'cordisx/react'
import { MarkdownViewer } from 'cordisx/ui'
import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import {
  resolveActivityProjection,
  type ResolvedActivityDisplayKind,
  type ResolvedActivityDisplayState,
} from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import { prepareSafeMessageMarkdown } from './message-markdown.js'

function activityStatusLabel(status: ResolvedActivityDisplayState, t: Copy): string {
  if (status === 'declined') return t('activity.status.declined')
  return stateLabel(status, t)
}

function activityKindLabel(kind: ResolvedActivityDisplayKind, name: string | undefined, t: Copy): string {
  const base = kind === 'tool'
    ? t('tool.event')
    : kind === 'reasoning'
    ? t('reasoning.event')
    : kind === 'compaction'
    ? t('activity.compaction')
    : kind === 'error'
    ? t('activity.error.event')
    : t('activity.unknown.event')
  return name ? `${base} · ${name}` : base
}

function firstLinePreview(text: string | undefined, max = 72): string | undefined {
  if (!text) return undefined
  const first = text.split(/\r?\n/u).find(line => line.trim().length > 0)?.trim()
  if (!first) return undefined
  return first.length > max ? `${first.slice(0, max - 1)}…` : first
}

export function MessageContent({
  text,
  literal,
  streaming = false,
  t,
}: {
  readonly text: string
  readonly literal: boolean
  readonly streaming?: boolean
  readonly t: Copy
}) {
  const prepared = useMemo(
    () => (literal ? { renderAsMarkdown: false, source: text } : prepareSafeMessageMarkdown(text, { streaming })),
    [text, literal, streaming],
  )
  return (
    <div className='cx-chat-bubble' data-streaming={streaming ? 'true' : undefined}>
      {prepared.renderAsMarkdown
        ? <MarkdownViewer source={prepared.source} />
        : <span className='cx-chat-original'>{text || t('nontext.item')}</span>}
    </div>
  )
}

export function ProjectedActivity({
  item,
  turnState,
  isLatestInActiveTurn = false,
  t,
}: {
  readonly item: CordisXTaskContentItem
  readonly turnState: CordisXTurnProjection['state']
  readonly isLatestInActiveTurn?: boolean
  readonly t: Copy
}) {
  const projection = resolveActivityProjection(item, turnState, isLatestInActiveTurn)
  const { kind, state: displayStatus, name, exitCode } = projection
  const preview = firstLinePreview(item.text)
  const kindLabel = activityKindLabel(kind, name, t)
  const exitText = exitCode !== undefined ? `${t('activity.exit.code')} ${exitCode}` : undefined
  const statusText = displayStatus ? activityStatusLabel(displayStatus, t) : undefined
  const accessibleName = [kindLabel, exitText, statusText].filter(Boolean).join(' · ')

  if (kind === 'unknown') {
    const unknownState = displayStatus ?? 'unknown'
    return (
      <div
        className='cx-chat-activity cx-activity-unknown'
        role='region'
        aria-label={accessibleName}
        data-kind='unknown'
        data-status={unknownState}
      >
        <div className='cx-activity-head'>
          <span className='cx-activity-title'>{kindLabel}</span>
          <span className='cx-activity-badges'>
            {exitText && <span className='cx-activity-exit'>{exitText}</span>}
            <span className='cx-activity-state' data-status={unknownState}>
              {activityStatusLabel(unknownState, t)}
            </span>
          </span>
        </div>
        <p className='cx-activity-note'>{item.text || t('activity.unknown.note')}</p>
      </div>
    )
  }

  if (item.text) {
    const defaultOpen = kind === 'error'
      || displayStatus === 'failed'
      || displayStatus === 'declined'
      || (kind === 'tool' && displayStatus === 'in-progress')
    return (
      <details
        className='cx-chat-activity'
        data-kind={kind}
        data-status={displayStatus}
        open={defaultOpen || undefined}
      >
        <summary className='cx-activity-summary' aria-label={accessibleName}>
          <span className='cx-activity-summary-main'>
            <span className='cx-activity-title'>{kindLabel}</span>
            {preview && <span className='cx-activity-preview'>{preview}</span>}
          </span>
          {(exitText || statusText) && (
            <span className='cx-activity-badges'>
              {exitText && <span className='cx-activity-exit'>{exitText}</span>}
              {statusText && (
                <span className='cx-activity-state' data-status={displayStatus}>
                  {statusText}
                </span>
              )}
            </span>
          )}
        </summary>
        <pre
          className={kind === 'error'
            ? 'cx-chat-original cx-activity-log cx-activity-error-log'
            : 'cx-chat-original cx-activity-log'}
        >
          {item.text}
        </pre>
      </details>
    )
  }

  return (
    <div
      className='cx-activity-pill'
      role='region'
      aria-label={accessibleName}
      data-kind={kind}
      data-status={displayStatus}
    >
      <span className='cx-activity-title'>{kindLabel}</span>
      {exitText && <span className='cx-activity-exit'>{exitText}</span>}
      {statusText && (
        <span className='cx-activity-state' data-status={displayStatus}>
          {statusText}
        </span>
      )}
    </div>
  )
}
