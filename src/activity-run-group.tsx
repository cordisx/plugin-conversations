import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useRef, useState } from 'cordisx/react'
import { formatActivityRunDuration, resolveActivityRunDurationMs } from './activity-run-duration.js'
import {
  resolveActivityProjection,
  type ResolvedActivityDisplayState,
  type ResolvedActivityProjection,
} from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import { ToolActivityBody } from './tool-activity-body.js'
import { parseToolActivityDisplay } from './tool-activity-format.js'
import type { ResolvedToolRendererMatch, ToolRenderContext } from './tool-renderers.js'
import './activity-run.css'

export type ActivityRunStepSummary = {
  readonly renderContext: ToolRenderContext
  readonly resolved: ResolvedToolRendererMatch
}

export type ActivityRunEntry = {
  readonly item: CordisXTaskContentItem
  readonly itemIndex: number
  readonly projection: ResolvedActivityProjection
  readonly commentary?: boolean
  readonly stepSummary?: ActivityRunStepSummary
}

export type ActivityRunStepSummaryRenderer = {
  readonly resolveLabel: (entry: ActivityRunEntry) => { readonly title: string; readonly preview?: string } | undefined
  readonly renderIcon: (entry: ActivityRunEntry) => ReactNode
  readonly renderBody: (entry: ActivityRunEntry, fallback: ReactNode) => ReactNode
}

export type ActivityContextMenuRequest = {
  readonly targetKind: 'run' | 'step'
  readonly anchor: { readonly x: number; readonly y: number }
  readonly label: string
  readonly summaryLabel: string
  readonly expanded: boolean
  readonly entries: readonly ActivityRunEntry[]
  readonly entry?: ActivityRunEntry
  readonly returnFocusEl: HTMLElement | null
  readonly onToggleExpand?: () => void
}

export type TurnItemSegment =
  | { readonly kind: 'message'; readonly item: CordisXTaskContentItem; readonly itemIndex: number }
  | { readonly kind: 'standalone'; readonly item: CordisXTaskContentItem; readonly itemIndex: number }
  | { readonly kind: 'activity-run'; readonly id: string; readonly entries: readonly ActivityRunEntry[] }

/** Strip leading/trailing markdown emphasis markers so collapsed single-line previews stay clean. */
export function stripMarkdownPreview(text: string | undefined, max = 72): string | undefined {
  if (!text) return undefined
  const raw = text.split(/\r?\n/u).find(line => line.trim().length > 0)?.trim()
  if (!raw) return undefined
  const cleaned = raw
    .replace(/^#{1,6}\s+/u, '')
    .replace(/\*\*(.+?)\*\*/gu, '$1')
    .replace(/__(.+?)__/gu, '$1')
    .replace(/`([^`]+)`/gu, '$1')
    .replace(/^\*+|\*+$/gu, '')
    .trim()
  if (!cleaned) return undefined
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned
}

/**
 * Partition turn items into user/assistant messages, collapsible consecutive activity runs
 * (`tool`, `reasoning`, `compaction`), and standalone hard `error` / `unknown` items.
 */
export function groupTurnItems(
  items: readonly CordisXTaskContentItem[],
  turnState: CordisXTurnProjection['state'],
): readonly TurnItemSegment[] {
  const lastActivityIndex = items.findLastIndex(
    i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
  )
  const segments: TurnItemSegment[] = []
  let runBuffer: ActivityRunEntry[] = []

  const flushRun = () => {
    if (runBuffer.length === 0) return
    segments.push({
      kind: 'activity-run',
      id: `run:${runBuffer[0]!.item.id}`,
      entries: runBuffer,
    })
    runBuffer = []
  }

  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    const item = items[itemIndex]!
    if (item.kind === 'user-message' || item.kind === 'assistant-message') {
      flushRun()
      segments.push({ kind: 'message', item, itemIndex })
      continue
    }
    const projection = resolveActivityProjection(
      item,
      turnState,
      turnState === 'in-progress' && itemIndex === lastActivityIndex,
    )
    if (projection.kind === 'error' || projection.kind === 'unknown') {
      flushRun()
      segments.push({ kind: 'standalone', item, itemIndex })
      continue
    }
    runBuffer.push({ item, itemIndex, projection })
  }
  flushRun()
  return segments
}

function formatActivityStatus(status: ResolvedActivityDisplayState, t: Copy): string {
  if (status === 'declined') return t('activity.status.declined')
  return stateLabel(status, t)
}

function isZhCopy(t: Copy): boolean {
  return t('activity.run.completed') === '已完成'
}

/** Produce a compact Codex-style single-line summary for a collapsed activity run. */
export function summarizeActivityRun(
  entries: readonly ActivityRunEntry[],
  turnState: CordisXTurnProjection['state'],
  isLiveActiveRun: boolean,
  t: Copy,
  durationMs?: number,
): {
  readonly label: string
  readonly live: boolean
  readonly hasIssue: boolean
  readonly durationMs?: number
  readonly durationText?: string
} {
  const zh = isZhCopy(t)
  const latest = entries.at(-1)
  const failedCount = entries.filter(
    e => e.projection.state === 'failed' || e.projection.state === 'declined',
  ).length
  const hasIssue = failedCount > 0
  const effectiveDurationMs = !isLiveActiveRun ? (durationMs ?? resolveActivityRunDurationMs(entries)) : undefined
  const durationText = formatActivityRunDuration(effectiveDurationMs)
  const durationSuffix = durationText
    ? (zh ? ` · ${t('activity.run.elapsed')} ${durationText}` : ` · ${durationText}`)
    : ''
  const withTiming = (label: string, live: boolean) => ({
    label: live ? label : `${label}${durationSuffix}`,
    live,
    hasIssue,
    ...(!live && effectiveDurationMs !== undefined ? { durationMs: effectiveDurationMs } : {}),
    ...(!live && durationText ? { durationText } : {}),
  })
  const finishSummary = (label: string) => {
    if (!isLiveActiveRun) return withTiming(label, false)
    const continuing = t('turn.running.continuing')
    return withTiming(label ? `${label} · ${continuing}` : continuing, true)
  }

  if (isLiveActiveRun) {
    const activeEntry = [...entries].reverse().find(e => e.projection.state === 'in-progress')
    if (activeEntry) {
      const activePreview = stripMarkdownPreview(activeEntry.item.text, 56)
      const activeBase = activeEntry.projection.kind === 'reasoning'
        ? (activePreview ? `${t('activity.run.thinking')} · ${activePreview}` : `${t('activity.run.thinking')}…`)
        : activeEntry.projection.kind === 'tool'
        ? (activeEntry.projection.name
          ? `${t('activity.run.running')} ${activeEntry.projection.name}`
          : `${t('activity.run.running')}…`)
        : t('activity.compaction')
      const suffix = entries.length > 1
        ? (zh ? ` · ${entries.length} 步` : ` · ${entries.length} steps`)
        : ''
      return withTiming(`${activeBase}${suffix}`, true)
    }
  }

  if (entries.length === 1 && latest) {
    const preview = stripMarkdownPreview(latest.item.text, 64)
    if (latest.commentary) {
      const unit = zh ? t('activity.run.commentary.unit') : t('activity.run.commentary.one')
      return finishSummary(preview ? `1 ${unit} · ${preview}` : `1 ${unit}`)
    }
    if (latest.projection.kind === 'reasoning') {
      const prefix = turnState === 'completed' ? t('activity.run.thought') : t('reasoning.event')
      return finishSummary(preview ? `${prefix} · ${preview}` : prefix)
    }
    if (latest.projection.kind === 'compaction') {
      return finishSummary(t('activity.compaction'))
    }
    if (latest.stepSummary) {
      const customTitle = latest.stepSummary.resolved.match.title
      const customSummary = latest.stepSummary.resolved.match.summary
      const toolName = customTitle ?? latest.projection.name
      const isCompleted = latest.projection.state === 'completed' || turnState === 'completed'
      const base = customTitle
        ? customTitle
        : toolName
        ? (isCompleted ? `${t('activity.run.ran')} ${toolName}` : `${t('tool.event')} · ${toolName}`)
        : t('tool.event')
      const argSuffix = customSummary && customSummary !== base ? ` · ${customSummary}` : ''
      const issueSuffix = latest.projection.state === 'failed' || latest.projection.state === 'declined'
        ? ` · ${formatActivityStatus(latest.projection.state, t)}`
        : ''
      return finishSummary(`${base}${argSuffix}${issueSuffix}`)
    }
    const toolName = latest.projection.name
    const isCompleted = latest.projection.state === 'completed' || turnState === 'completed'
    const toolDisplay = parseToolActivityDisplay(latest.item, latest.projection, 56)
    const argPreview = toolDisplay.summaryPreview
    const base = toolName
      ? (isCompleted ? `${t('activity.run.ran')} ${toolName}` : `${t('tool.event')} · ${toolName}`)
      : (argPreview ? `${t('tool.event')} · ${argPreview}` : t('tool.event'))
    const argSuffix = toolName && argPreview && argPreview !== toolName ? ` · ${argPreview}` : ''
    const issueSuffix = latest.projection.state === 'failed' || latest.projection.state === 'declined'
      ? ` · ${formatActivityStatus(latest.projection.state, t)}`
      : ''
    return finishSummary(`${base}${argSuffix}${issueSuffix}`)
  }

  let toolCount = 0
  let reasoningCount = 0
  let commentaryCount = 0
  let compactionCount = 0
  for (const entry of entries) {
    if (entry.commentary) commentaryCount += 1
    else if (entry.projection.kind === 'tool') toolCount += 1
    else if (entry.projection.kind === 'reasoning') reasoningCount += 1
    else if (entry.projection.kind === 'compaction') compactionCount += 1
  }

  const parts: string[] = []
  if (toolCount > 0) {
    parts.push(
      zh
        ? `${toolCount} ${t('activity.run.tool.unit')}`
        : `${toolCount} ${toolCount === 1 ? t('activity.run.tool.one') : t('activity.run.tool.unit')}`,
    )
  }
  if (reasoningCount > 0) {
    parts.push(
      zh
        ? `${reasoningCount} ${t('activity.run.reasoning.unit')}`
        : `${reasoningCount} ${
          reasoningCount === 1 ? t('activity.run.reasoning.one') : t('activity.run.reasoning.unit')
        }`,
    )
  }
  if (commentaryCount > 0) {
    parts.push(
      zh
        ? `${commentaryCount} ${t('activity.run.commentary.unit')}`
        : `${commentaryCount} ${
          commentaryCount === 1 ? t('activity.run.commentary.one') : t('activity.run.commentary.unit')
        }`,
    )
  }
  if (compactionCount > 0) {
    parts.push(t('activity.compaction'))
  }
  if (failedCount > 0) {
    parts.push(
      zh ? `${failedCount} ${t('activity.run.failed.unit')}` : `${failedCount} ${t('activity.run.failed.unit')}`,
    )
  }

  const allExplicitlyCompleted = entries.every(e => e.projection.state === 'completed')
  const showCompletedPrefix = !isLiveActiveRun && (turnState === 'completed' || allExplicitlyCompleted) && !hasIssue
  const joined = parts.join(' · ')
  const label = showCompletedPrefix ? `${t('activity.run.completed')} ${joined}` : joined
  return finishSummary(label)
}

function RunChevron({ expanded }: { readonly expanded: boolean }) {
  return (
    <svg
      className='cx-activity-run-chevron'
      data-expanded={expanded ? 'true' : undefined}
      viewBox='0 0 12 12'
      fill='none'
      aria-hidden='true'
    >
      <path
        d='M4.25 2.75L7.5 6L4.25 9.25'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function StepIcon({ kind }: { readonly kind: ResolvedActivityProjection['kind'] }) {
  if (kind === 'tool') {
    return (
      <svg className='cx-activity-step-glyph' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
        <path
          d='M2.5 4.25L5.25 7L2.5 9.75M6.75 9.75H11.5'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  return (
    <svg className='cx-activity-step-glyph' viewBox='0 0 14 14' fill='none' aria-hidden='true'>
      <circle cx='7' cy='7' r='2.5' stroke='currentColor' strokeWidth='1.4' />
    </svg>
  )
}

function ActivityStepRow({
  entry,
  highlighted,
  t,
  stepSummaryRenderer,
  onContextMenuRequest,
}: {
  readonly entry: ActivityRunEntry
  readonly highlighted: boolean
  readonly t: Copy
  readonly stepSummaryRenderer?: ActivityRunStepSummaryRenderer
  readonly onContextMenuRequest?: (request: ActivityContextMenuRequest) => void
}) {
  const { item, projection } = entry
  const { kind, state: displayStatus, name, exitCode } = projection
  const isTool = !entry.commentary && kind === 'tool'
  const toolDisplay = isTool ? parseToolActivityDisplay(item, projection, 88) : undefined
  const customStepMeta = entry.stepSummary ? stepSummaryRenderer?.resolveLabel(entry) : undefined
  const preview = customStepMeta?.preview
    ?? (isTool ? toolDisplay?.summaryPreview : stripMarkdownPreview(item.text, 80))
  const title = customStepMeta?.title
    ?? (entry.commentary
      ? t('assistant')
      : kind === 'tool'
      ? (name ?? t('tool.event'))
      : kind === 'reasoning'
      ? t('reasoning.event')
      : t('activity.compaction'))
  const showPreview = Boolean(preview && preview !== title && preview !== name)
  const hasExpandableBody = Boolean(entry.stepSummary)
    || (isTool ? Boolean(toolDisplay?.hasDetails) : Boolean(item.text))
  const customStepIcon = entry.stepSummary ? stepSummaryRenderer?.renderIcon(entry) : undefined
  const exitText = exitCode !== undefined ? `${t('activity.exit.code')} ${exitCode}` : undefined
  const showStatusBadge = displayStatus === 'failed' || displayStatus === 'declined' || displayStatus === 'in-progress'
  const statusText = displayStatus ? formatActivityStatus(displayStatus, t) : undefined
  const accessibleName = [title, exitText, statusText].filter(Boolean).join(' · ')
  const defaultOpen = displayStatus === 'failed' || displayStatus === 'declined'
  const [stepOpen, setStepOpen] = useState(defaultOpen)

  useEffect(() => {
    if (highlighted) setStepOpen(true)
  }, [highlighted])

  const openStepMenu = (event: ReactMouseEvent<HTMLElement>, canToggle: boolean) => {
    if (!onContextMenuRequest || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    onContextMenuRequest({
      targetKind: 'step',
      anchor: { x: event.clientX, y: event.clientY },
      label: accessibleName,
      summaryLabel: accessibleName,
      expanded: stepOpen,
      entries: [entry],
      entry,
      returnFocusEl: event.currentTarget,
      ...(canToggle ? { onToggleExpand: () => setStepOpen(current => !current) } : {}),
    })
  }

  if (!hasExpandableBody) {
    return (
      <div
        className='cx-activity-step-static'
        data-step-id={item.id}
        data-kind={kind}
        data-status={displayStatus}
        data-highlighted={highlighted ? 'true' : undefined}
        aria-label={accessibleName}
        onContextMenu={event => openStepMenu(event, false)}
      >
        {customStepIcon ?? <StepIcon kind={kind} />}
        <span className='cx-activity-step-title'>{title}</span>
        {exitText && <span className='cx-activity-exit'>{exitText}</span>}
        {showStatusBadge && statusText && (
          <span className='cx-activity-state' data-status={displayStatus}>{statusText}</span>
        )}
      </div>
    )
  }

  return (
    <details
      className='cx-activity-step'
      data-step-id={item.id}
      data-kind={kind}
      data-status={displayStatus}
      data-highlighted={highlighted ? 'true' : undefined}
      open={stepOpen}
      onToggle={event => {
        setStepOpen(event.currentTarget.open)
      }}
    >
      <summary
        className='cx-activity-step-summary'
        aria-label={accessibleName}
        onContextMenu={event => openStepMenu(event, true)}
      >
        {customStepIcon ?? <StepIcon kind={kind} />}
        <span className='cx-activity-step-title'>{title}</span>
        {showPreview && (
          <span
            className={isTool && !entry.stepSummary
              ? 'cx-activity-step-preview cx-activity-step-preview-code'
              : 'cx-activity-step-preview'}
          >
            {preview}
          </span>
        )}
        {(exitText || (showStatusBadge && statusText)) && (
          <span className='cx-activity-step-badges'>
            {exitText && <span className='cx-activity-exit'>{exitText}</span>}
            {showStatusBadge && statusText && (
              <span className='cx-activity-state' data-status={displayStatus}>{statusText}</span>
            )}
          </span>
        )}
      </summary>
      {(() => {
        const defaultBody = isTool && toolDisplay
          ? <ToolActivityBody display={toolDisplay} t={t} variant='step' />
          : (
            <pre className='cx-chat-original cx-activity-step-body' data-kind={kind}>
              {item.text}
            </pre>
          )
        if (entry.stepSummary && stepSummaryRenderer) {
          return stepSummaryRenderer.renderBody(entry, defaultBody)
        }
        return defaultBody
      })()}
    </details>
  )
}

export function ActivityRunGroup({
  entries,
  turnState,
  isLiveActiveRun,
  durationMs,
  highlightedStepId,
  t,
  stepSummaryRenderer,
  onContextMenuRequest,
}: {
  readonly entries: readonly ActivityRunEntry[]
  readonly turnState: CordisXTurnProjection['state']
  readonly isLiveActiveRun: boolean
  readonly durationMs?: number
  readonly highlightedStepId?: string
  readonly t: Copy
  readonly stepSummaryRenderer?: ActivityRunStepSummaryRenderer
  readonly onContextMenuRequest?: (request: ActivityContextMenuRequest) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const userToggledRef = useRef(false)
  const wasLiveRef = useRef(isLiveActiveRun)

  useEffect(() => {
    if (wasLiveRef.current && !isLiveActiveRun && !userToggledRef.current) {
      setExpanded(false)
    }
    wasLiveRef.current = isLiveActiveRun
  }, [isLiveActiveRun])

  const containsHighlightedStep = Boolean(
    highlightedStepId && entries.some(entry => entry.item.id === highlightedStepId),
  )

  useEffect(() => {
    if (containsHighlightedStep) {
      userToggledRef.current = true
      setExpanded(true)
    }
  }, [containsHighlightedStep, highlightedStepId])

  const summary = summarizeActivityRun(entries, turnState, isLiveActiveRun, t, durationMs)
  const singleEntry = entries.length === 1 ? entries[0] : undefined
  const singleIsTool = Boolean(singleEntry && !singleEntry.commentary && singleEntry.projection.kind === 'tool')
  const singleToolDisplay = singleIsTool && singleEntry
    ? parseToolActivityDisplay(singleEntry.item, singleEntry.projection)
    : undefined
  const singleHasBody = Boolean(singleEntry?.stepSummary)
    || (singleIsTool ? Boolean(singleToolDisplay?.hasDetails) : Boolean(singleEntry?.item.text))
  const isExpandable = entries.length > 1 || singleHasBody

  const toggle = () => {
    if (!isExpandable) return
    userToggledRef.current = true
    setExpanded(current => !current)
  }

  const openRunMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (!onContextMenuRequest || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    onContextMenuRequest({
      targetKind: singleEntry ? 'step' : 'run',
      anchor: { x: event.clientX, y: event.clientY },
      label: summary.label,
      summaryLabel: summary.label,
      expanded,
      entries,
      ...(singleEntry ? { entry: singleEntry } : {}),
      returnFocusEl: event.currentTarget,
      ...(isExpandable ? { onToggleExpand: toggle } : {}),
    })
  }

  return (
    <div
      className='cx-activity-run'
      data-step-id={singleEntry?.item.id}
      data-expanded={expanded ? 'true' : 'false'}
      data-live={summary.live ? 'true' : undefined}
      data-has-issue={summary.hasIssue ? 'true' : undefined}
      data-highlighted={singleEntry && highlightedStepId === singleEntry.item.id ? 'true' : undefined}
      data-step-count={entries.length}
      data-duration-ms={summary.durationMs}
    >
      {isExpandable
        ? (
          <button
            type='button'
            className='cx-activity-run-toggle'
            aria-expanded={expanded}
            aria-label={summary.label}
            onClick={toggle}
            onContextMenu={openRunMenu}
          >
            {summary.live && <span className='cx-activity-live-dot' aria-hidden='true' />}
            <span className='cx-activity-run-label'>{summary.label}</span>
            <RunChevron expanded={expanded} />
          </button>
        )
        : (
          <div
            className='cx-activity-run-static'
            role='status'
            aria-label={summary.label}
            onContextMenu={openRunMenu}
          >
            {summary.live && <span className='cx-activity-live-dot' aria-hidden='true' />}
            <span className='cx-activity-run-label'>{summary.label}</span>
          </div>
        )}

      {expanded && singleEntry && singleHasBody && (
        <div
          className='cx-activity-run-body'
          role='region'
          aria-label={t('activity.run.steps.label')}
          onContextMenu={openRunMenu}
        >
          {(() => {
            const defaultBody = singleIsTool && singleToolDisplay
              ? <ToolActivityBody display={singleToolDisplay} t={t} variant='standalone' />
              : (
                <pre className='cx-chat-original cx-activity-step-body' data-kind={singleEntry.projection.kind}>
                  {singleEntry.item.text}
                </pre>
              )
            if (singleEntry.stepSummary && stepSummaryRenderer) {
              return stepSummaryRenderer.renderBody(singleEntry, defaultBody)
            }
            return defaultBody
          })()}
        </div>
      )}

      {expanded && entries.length > 1 && (
        <div className='cx-activity-run-list' role='region' aria-label={t('activity.run.steps.label')}>
          {entries.map(entry => (
            <ActivityStepRow
              key={entry.item.id}
              entry={entry}
              highlighted={highlightedStepId === entry.item.id}
              t={t}
              stepSummaryRenderer={stepSummaryRenderer}
              onContextMenuRequest={onContextMenuRequest}
            />
          ))}
        </div>
      )}
    </div>
  )
}
