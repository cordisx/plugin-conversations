import type { CordisXTurnProjection } from 'cordisx/contracts'
import type { MouseEvent as ReactMouseEvent } from 'cordisx/react'
import {
  type ActivityContextMenuRequest,
  type ActivityRunEntry,
  ActivityRunGroup,
  type ActivityRunStepSummaryRenderer,
} from './activity-run-group.js'
import type { Copy } from './locales.js'
import { McpAppCard } from './mcp-app-card.js'
import type { McpAppModelContextUpdateRequest, McpAppUiMessageRequest, ResolvedMcpAppItem } from './mcp-app-composer.js'
import type { CordisXPlatformMcpApps } from './mcp-app-types.js'
import { ProjectedActivity } from './message-content.js'
import { PluginHydratedReveal, PluginToolRendererSkeleton } from './plugin-renderer-skeleton.js'
import { parseToolActivityDisplay } from './tool-activity-format.js'
import { ToolActivityBody } from './tool-activity-body.js'
import { resolveStepSummaryMeta, ToolPresentationIcon, ToolPresentationSurface } from './tool-presentation-ui.js'
import type { FoldedTurnSegment } from './turn-process-folding.js'

type NonMessageSegment = Exclude<FoldedTurnSegment, { readonly kind: 'message' }>

type Props = {
  readonly t: Copy
  readonly segment: NonMessageSegment
  readonly segmentIndex: number
  readonly lastRunIndex: number
  readonly isTrailingSegment?: boolean
  readonly turn: CordisXTurnProjection
  readonly isHeadSegment: boolean
  readonly highlightedStepId?: string
  readonly pluginHydratedReveal?: boolean
  readonly mcpApps?: CordisXPlatformMcpApps
  readonly resolvedMcpApps: ReadonlyMap<string, ResolvedMcpAppItem>
  readonly onCopyMessage?: (text: string) => void
  readonly onOpenActivityContextMenu: (turnId: string, request: ActivityContextMenuRequest, isHead: boolean) => void
  readonly onMcpAppMessage?: (
    req: McpAppUiMessageRequest,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  readonly onMcpAppModelContext?: (req: McpAppModelContextUpdateRequest) => Promise<void> | void
}

export function TurnActivitySegment({
  t,
  segment,
  segmentIndex,
  lastRunIndex,
  isTrailingSegment = false,
  turn,
  isHeadSegment,
  highlightedStepId,
  pluginHydratedReveal = false,
  mcpApps,
  resolvedMcpApps,
  onCopyMessage,
  onOpenActivityContextMenu,
  onMcpAppMessage,
  onMcpAppModelContext,
}: Props) {
  if (segment.kind === 'activity-run') {
    const isLiveActiveRun = turn.state === 'in-progress'
      && segmentIndex === lastRunIndex
      && (isTrailingSegment || segment.entries.some(entry => entry.projection.state === 'in-progress'))
    const stepSummaryRenderer: ActivityRunStepSummaryRenderer = {
      resolveLabel(entry: ActivityRunEntry) {
        if (!entry.stepSummary) return undefined
        const meta = resolveStepSummaryMeta(entry.stepSummary.resolved, entry.stepSummary.renderContext, t)
        return { title: meta.title, ...(meta.preview ? { preview: meta.preview } : {}) }
      },
      renderIcon(entry: ActivityRunEntry) {
        if (!entry.stepSummary) return null
        const meta = resolveStepSummaryMeta(entry.stepSummary.resolved, entry.stepSummary.renderContext, t)
        if (!meta.icon && !meta.adapterId) return null
        return (
          <span className='cx-tool-icon-slot'>
            <ToolPresentationIcon icon={meta.icon} adapterId={meta.adapterId} />
          </span>
        )
      },
      renderBody(entry: ActivityRunEntry, fallback) {
        if (!entry.stepSummary) return fallback
        return (
          <ToolPresentationSurface
            resolved={entry.stepSummary.resolved}
            context={entry.stepSummary.renderContext}
            placement='step-summary'
            t={t}
            highlighted={isHeadSegment && highlightedStepId === entry.item.id}
            fallback={fallback}
            renderRawToolCall={() => (
              <ToolActivityBody display={entry.stepSummary!.renderContext.display} t={t} variant='step' />
            )}
            onCopy={onCopyMessage}
          />
        )
      },
    }
    return (
      <ActivityRunGroup
        entries={segment.entries}
        turnState={turn.state}
        isLiveActiveRun={isLiveActiveRun}
        durationMs={segment.durationMs}
        highlightedStepId={isHeadSegment ? highlightedStepId : undefined}
        t={t}
        stepSummaryRenderer={stepSummaryRenderer}
        onContextMenuRequest={request => onOpenActivityContextMenu(turn.id, request, isHeadSegment)}
      />
    )
  }

  if (segment.kind === 'plugin-pending') {
    const highlighted = isHeadSegment
      && (highlightedStepId === segment.item.id
        || Boolean(segment.absorbedContinuations?.some(cont => cont.item.id === highlightedStepId)))
    return (
      <PluginToolRendererSkeleton
        signature={segment.signature}
        highlighted={highlighted}
        t={t}
      />
    )
  }

  if (segment.kind === 'promoted-message' || segment.kind === 'inline-card') {
    const highlighted = isHeadSegment
      && (highlightedStepId === segment.item.id
        || Boolean(segment.absorbedContinuations?.some(cont => cont.item.id === highlightedStepId)))
    const fallbackNode = (
      <ProjectedActivity
        item={segment.item}
        itemIndex={segment.itemIndex}
        turnState={turn.state}
        isLatestInActiveTurn={false}
        highlighted={highlighted}
        t={t}
        onContextMenuRequest={request => onOpenActivityContextMenu(turn.id, request, isHeadSegment)}
      />
    )
    const entry: ActivityRunEntry = {
      item: segment.item,
      itemIndex: segment.itemIndex,
      projection: segment.projection,
    }
    const label = segment.resolved.match.title ?? segment.projection.name ?? t('tool.event')
    const handleContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
      if (event.shiftKey) return
      event.preventDefault()
      event.stopPropagation()
      onOpenActivityContextMenu(
        turn.id,
        {
          targetKind: 'step',
          anchor: { x: event.clientX, y: event.clientY },
          label,
          summaryLabel: label,
          expanded: true,
          entries: [entry],
          entry,
          returnFocusEl: event.currentTarget,
        },
        isHeadSegment,
      )
    }
    return (
      <PluginHydratedReveal animate={pluginHydratedReveal}>
        <ToolPresentationSurface
          resolved={segment.resolved}
          context={segment.renderContext}
          placement={segment.kind}
          t={t}
          highlighted={highlighted}
          fallback={fallbackNode}
          renderRawToolCall={() => {
            const continuations = segment.absorbedContinuations
            if (!continuations || continuations.length === 0) {
              return <ToolActivityBody display={segment.renderContext.display} t={t} variant='standalone' />
            }
            const primaryDisplay = parseToolActivityDisplay(segment.item, segment.projection)
            return (
              <div className='cx-tool-raw-stack'>
                <ToolActivityBody display={primaryDisplay} t={t} variant='standalone' />
                {continuations.map(cont => (
                  <div key={cont.item.id} className='cx-tool-raw-continuation' data-pty-continuation-id={cont.item.id}>
                    <div className='cx-tool-raw-continuation-label'>
                      {t('tool.presentation.pty.continuation')}
                    </div>
                    <ToolActivityBody display={cont.display} t={t} variant='standalone' />
                  </div>
                ))}
              </div>
            )
          }}
          onCopy={onCopyMessage}
          onOpenContextMenu={handleContextMenu}
        />
      </PluginHydratedReveal>
    )
  }

  if (segment.kind === 'mcp-app') {
    const resolvedEntry = isHeadSegment ? resolvedMcpApps.get(segment.item.id) : undefined
    const fallbackNode = (
      <ProjectedActivity
        item={segment.item}
        itemIndex={segment.itemIndex}
        turnState={turn.state}
        isLatestInActiveTurn={false}
        highlighted={isHeadSegment && highlightedStepId === segment.item.id}
        t={t}
        onContextMenuRequest={request => onOpenActivityContextMenu(turn.id, request, isHeadSegment)}
      />
    )
    if (!resolvedEntry) return <div>{fallbackNode}</div>
    return (
      <McpAppCard
        t={t}
        item={segment.item}
        detected={resolvedEntry.detected}
        resolved={resolvedEntry.resolved}
        mcpApps={mcpApps}
        turnId={turn.id}
        highlighted={highlightedStepId === segment.item.id}
        fallback={fallbackNode}
        onSendMessage={onMcpAppMessage}
        onUpdateModelContext={onMcpAppModelContext}
      />
    )
  }

  if (segment.kind === 'notable-tool') {
    return (
      <div className='cx-notable-tool-wrap' data-notable-tool='true'>
        <ProjectedActivity
          item={segment.item}
          itemIndex={segment.itemIndex}
          turnState={turn.state}
          isLatestInActiveTurn={false}
          highlighted={isHeadSegment && highlightedStepId === segment.item.id}
          t={t}
          onContextMenuRequest={request => onOpenActivityContextMenu(turn.id, request, isHeadSegment)}
        />
      </div>
    )
  }

  return (
    <ProjectedActivity
      item={segment.item}
      itemIndex={segment.itemIndex}
      turnState={turn.state}
      isLatestInActiveTurn={false}
      highlighted={isHeadSegment && highlightedStepId === segment.item.id}
      t={t}
      onContextMenuRequest={request => onOpenActivityContextMenu(turn.id, request, isHeadSegment)}
    />
  )
}
