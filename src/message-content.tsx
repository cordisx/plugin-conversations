import { type MouseEvent as ReactMouseEvent, useEffect, useMemo, useState } from 'cordisx/react'
import { MarkdownViewer } from 'cordisx/ui'
import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import type { ActivityContextMenuRequest } from './activity-run-group.js'
import {
  resolveActivityProjection,
  type ResolvedActivityDisplayKind,
  type ResolvedActivityDisplayState,
} from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import { prepareSafeMessageMarkdown } from './message-markdown.js'
import { ToolActivityBody } from './tool-activity-body.js'
import { parseToolActivityDisplay } from './tool-activity-format.js'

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
  itemIndex = 0,
  turnState,
  isLatestInActiveTurn = false,
  highlighted = false,
  t,
  onContextMenuRequest,
}: {
  readonly item: CordisXTaskContentItem
  readonly itemIndex?: number
  readonly turnState: CordisXTurnProjection['state']
  readonly isLatestInActiveTurn?: boolean
  readonly highlighted?: boolean
  readonly t: Copy
  readonly onContextMenuRequest?: (request: ActivityContextMenuRequest) => void
}) {
  const projection = resolveActivityProjection(item, turnState, isLatestInActiveTurn)
  const { kind, state: displayStatus, name, exitCode } = projection
  const isTool = kind === 'tool'
  const toolDisplay = isTool ? parseToolActivityDisplay(item, projection, 80) : undefined
  const preview = isTool ? toolDisplay?.summaryPreview : firstLinePreview(item.text)
  const hasDetails = isTool ? Boolean(toolDisplay?.hasDetails) : Boolean(item.text)
  const kindLabel = activityKindLabel(kind, name, t)
  const exitText = exitCode !== undefined ? `${t('activity.exit.code')} ${exitCode}` : undefined
  const statusText = displayStatus ? activityStatusLabel(displayStatus, t) : undefined
  const accessibleName = [kindLabel, exitText, statusText].filter(Boolean).join(' · ')
  const defaultOpen = kind === 'error'
    || displayStatus === 'failed'
    || displayStatus === 'declined'
    || (kind === 'tool' && displayStatus === 'in-progress')
  const [open, setOpen] = useState(defaultOpen)

  useEffect(() => {
    if (highlighted) setOpen(true)
  }, [highlighted])

  const entry = { item, itemIndex, projection }
  const openMenu = (event: ReactMouseEvent<HTMLElement>, canToggle: boolean) => {
    if (!onContextMenuRequest || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    onContextMenuRequest({
      targetKind: 'step',
      anchor: { x: event.clientX, y: event.clientY },
      label: accessibleName,
      summaryLabel: accessibleName,
      expanded: open,
      entries: [entry],
      entry,
      returnFocusEl: event.currentTarget,
      ...(canToggle ? { onToggleExpand: () => setOpen(current => !current) } : {}),
    })
  }

  if (kind === 'unknown') {
    const unknownState = displayStatus ?? 'unknown'
    return (
      <div
        className='cx-chat-activity cx-activity-unknown'
        role='region'
        aria-label={accessibleName}
        data-step-id={item.id}
        data-kind='unknown'
        data-status={unknownState}
        data-highlighted={highlighted ? 'true' : undefined}
        onContextMenu={event => openMenu(event, false)}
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

  if (hasDetails) {
    return (
      <details
        className='cx-chat-activity'
        data-step-id={item.id}
        data-kind={kind}
        data-status={displayStatus}
        data-highlighted={highlighted ? 'true' : undefined}
        open={open}
        onToggle={event => setOpen(event.currentTarget.open)}
      >
        <summary
          className='cx-activity-summary'
          aria-label={accessibleName}
          onContextMenu={event => openMenu(event, true)}
        >
          <span className='cx-activity-summary-main'>
            <span className='cx-activity-title'>{kindLabel}</span>
            {preview && preview !== name && (
              <span className={isTool ? 'cx-activity-preview cx-activity-preview-code' : 'cx-activity-preview'}>
                {preview}
              </span>
            )}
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
        {isTool && toolDisplay
          ? <ToolActivityBody display={toolDisplay} t={t} variant='standalone' />
          : (
            <pre
              className={kind === 'error'
                ? 'cx-chat-original cx-activity-log cx-activity-error-log'
                : 'cx-chat-original cx-activity-log'}
            >
              {item.text}
            </pre>
          )}
      </details>
    )
  }

  return (
    <div
      className='cx-activity-pill'
      role='region'
      aria-label={accessibleName}
      data-step-id={item.id}
      data-kind={kind}
      data-status={displayStatus}
      data-highlighted={highlighted ? 'true' : undefined}
      onContextMenu={event => openMenu(event, false)}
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
