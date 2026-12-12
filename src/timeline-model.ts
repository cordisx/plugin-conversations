import type { SessionContinuationEvent, UnifiedTimelineEntry } from './continuation-history.js'
import { type Copy, stateLabel } from './locales.js'
import type { SessionTimelineEntry } from './message-interactions.js'

export type TimelineTickTier = '0' | '1' | '2' | '3' | 'rest'
export type TimelineDensity = 'comfortable' | 'compact' | 'dense'

export type TimelineEntryPreview = {
  readonly indexLabel?: string
  readonly title: string
  readonly summary?: string
  readonly status?: string
  readonly accessibleName: string
}

/** Resolve visual tick density so up to ~100 loaded turns fit cleanly inside the viewport without overflowing. */
export function resolveTimelineDensity(entryCount: number): TimelineDensity {
  if (entryCount > 64) return 'dense'
  if (entryCount > 32) return 'compact'
  return 'comfortable'
}

/** Resolve the visual wave tier for a tick based on distance from the previewed index. */
export function resolveTimelineTickTier(index: number, previewIndex: number | null): TimelineTickTier {
  if (previewIndex === null || previewIndex < 0) return 'rest'
  const distance = Math.abs(index - previewIndex)
  if (distance === 0) return '0'
  if (distance === 1) return '1'
  if (distance === 2) return '2'
  if (distance === 3) return '3'
  return 'rest'
}

/** Clamp floating preview card vertical offset strictly within the chat stage bounds. */
export function clampTimelineCardTop(input: {
  readonly anchorY: number
  readonly cardHeight: number
  readonly stageHeight: number
  readonly padding?: number
}): number {
  const padding = input.padding ?? 10
  const maxTop = Math.max(padding, input.stageHeight - input.cardHeight - padding)
  const centered = input.anchorY - input.cardHeight / 2
  return Math.round(Math.max(padding, Math.min(centered, maxTop)))
}

function formatImageCount(count: number, t: Copy): string {
  return count === 1 ? t('message.images.one') : `${count} ${t('message.images.many')}`
}

function activityKindLabel(kind: SessionTimelineEntry['labelKind'], t: Copy): string {
  if (kind === 'tool') return t('tool.event')
  if (kind === 'compaction') return t('activity.compaction')
  if (kind === 'error') return t('activity.error.event')
  if (kind === 'unknown') return t('activity.unknown.event')
  if (kind === 'assistant') return t('assistant')
  return t('user')
}

function projectContinuationPreview(event: SessionContinuationEvent, t: Copy): TimelineEntryPreview {
  const isOutgoing = event.direction === 'outgoing'
  const direction = event.mode === 'fork'
    ? (isOutgoing ? t('continuation.history.fork.to') : t('continuation.history.fork.from'))
    : (isOutgoing ? t('continuation.history.to') : t('continuation.history.from'))
  const badge = event.mode === 'fork'
    ? t('continuation.mode.fork')
    : event.scope === 'cross-runtime'
    ? t('continuation.scope.cross-runtime')
    : event.scope === 'same-runtime-service'
    ? t('continuation.scope.service')
    : event.scope === 'same-runtime-model'
    ? t('continuation.scope.model')
    : t('continuation.scope.general')
  const peer = event.peerVisible ? event.peerDisplay : undefined
  const peerRuntime = peer?.runtimeLabel ?? peer?.runtimeId ?? ''
  const peerService = peer?.serviceLabel ?? peer?.serviceId ?? ''
  const peerName = peerRuntime && peerService && peerService !== peerRuntime
    ? `${peerRuntime} · ${peerService}`
    : (peerRuntime || peerService)
  const peerModel = peer?.modelLabel ?? peer?.modelId ?? event.targetModel?.modelId ?? ''
  const peerRefText = event.peerVisible && event.peerRef
    ? `${event.peerRef.providerId}/${event.peerRef.remoteSessionId}`
    : t('continuation.history.peer.hidden')
  const title = peerName ? `${direction} · ${peerName}` : direction
  const meta = peerModel ? `${badge} · ${peerModel}` : badge
  const summary = `${meta} · ${peerRefText}`
  return {
    title,
    summary,
    accessibleName: `${title} (${meta}) · ${peerRefText}`,
  }
}

/** Project truthful single-line title, up-to-3-line reply summary, and real status for a timeline tick. */
export function projectTimelineEntryPreview(entry: UnifiedTimelineEntry, t: Copy): TimelineEntryPreview {
  if (entry.kind === 'continuation') {
    return projectContinuationPreview(entry.event, t)
  }

  const indexLabel = entry.totalTurns && entry.totalTurns >= entry.index
    ? `#${entry.index} / ${entry.totalTurns}`
    : `#${entry.index}`

  if (entry.loaded === false) {
    const title = entry.snippet || `${t('timeline.turn')} ${indexLabel}`
    const status = t('timeline.turn.jump.hint')
    return {
      indexLabel,
      title,
      status,
      accessibleName: `${t('timeline.turn')} ${indexLabel}: ${title} · ${status}`,
    }
  }

  const statusParts: string[] = []
  if (entry.snippet && entry.imageCount) statusParts.push(formatImageCount(entry.imageCount, t))
  if (entry.state !== 'completed') statusParts.push(stateLabel(entry.state, t))
  else if (entry.hasUnknownActivity) statusParts.push(t('activity.unknown.short'))
  const status = statusParts.length > 0 ? statusParts.join(' · ') : undefined

  if (entry.labelKind === 'user') {
    const title = entry.snippet || (entry.imageCount ? formatImageCount(entry.imageCount, t) : t('user'))
    const summary = entry.replySnippet || undefined
    const a11yTail = [status, summary].filter(Boolean).join(' · ')
    return {
      indexLabel,
      title,
      ...(summary ? { summary } : {}),
      ...(status ? { status } : {}),
      accessibleName: `${t('timeline.turn')} ${indexLabel}: ${title}${a11yTail ? ` · ${a11yTail}` : ''}`,
    }
  }

  if (entry.labelKind === 'assistant') {
    const title = t('assistant')
    const summary = entry.replySnippet || entry.snippet || undefined
    const a11yTail = [summary, status].filter(Boolean).join(' · ')
    return {
      indexLabel,
      title,
      ...(summary ? { summary } : {}),
      ...(status ? { status } : {}),
      accessibleName: `${t('timeline.turn')} ${indexLabel}: ${title}${a11yTail ? ` · ${a11yTail}` : ''}`,
    }
  }

  const title = activityKindLabel(entry.labelKind, t)
  const summary = entry.snippet || undefined
  const a11yTail = [summary, status].filter(Boolean).join(' · ')
  return {
    indexLabel,
    title,
    ...(summary ? { summary } : {}),
    ...(status ? { status } : {}),
    accessibleName: `${t('timeline.turn')} ${indexLabel}: ${title}${a11yTail ? ` · ${a11yTail}` : ''}`,
  }
}
