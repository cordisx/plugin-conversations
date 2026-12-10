import type { CordisXTurnProjection } from 'cordisx/contracts'
import { type ActivityContextMenuRequest, ActivityRunGroup } from './activity-run-group.js'
import type { Copy } from './locales.js'
import { McpAppCard } from './mcp-app-card.js'
import type { McpAppModelContextUpdateRequest, McpAppUiMessageRequest, ResolvedMcpAppItem } from './mcp-app-composer.js'
import type { CordisXPlatformMcpApps } from './mcp-app-types.js'
import { ProjectedActivity } from './message-content.js'
import type { FoldedTurnSegment } from './turn-process-folding.js'

type NonMessageSegment = Exclude<FoldedTurnSegment, { readonly kind: 'message' }>

type Props = {
  readonly t: Copy
  readonly segment: NonMessageSegment
  readonly segmentIndex: number
  readonly lastRunIndex: number
  readonly turn: CordisXTurnProjection
  readonly isHeadSegment: boolean
  readonly highlightedStepId?: string
  readonly mcpApps?: CordisXPlatformMcpApps
  readonly resolvedMcpApps: ReadonlyMap<string, ResolvedMcpAppItem>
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
  turn,
  isHeadSegment,
  highlightedStepId,
  mcpApps,
  resolvedMcpApps,
  onOpenActivityContextMenu,
  onMcpAppMessage,
  onMcpAppModelContext,
}: Props) {
  if (segment.kind === 'activity-run') {
    const isLiveActiveRun = turn.state === 'in-progress'
      && segmentIndex === lastRunIndex
      && segment.entries.some(entry => entry.projection.state === 'in-progress')
    return (
      <ActivityRunGroup
        entries={segment.entries}
        turnState={turn.state}
        isLiveActiveRun={isLiveActiveRun}
        durationMs={segment.durationMs}
        highlightedStepId={isHeadSegment ? highlightedStepId : undefined}
        t={t}
        onContextMenuRequest={request => onOpenActivityContextMenu(turn.id, request, isHeadSegment)}
      />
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
