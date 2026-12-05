import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import type { SessionContinuationEvent, UnifiedTimelineEntry } from './continuation-history.js'
import { type Copy, stateLabel } from './locales.js'
import type { SessionTimelineEntry } from './message-interactions.js'

type Props = {
  readonly t: Copy
  readonly entries: readonly UnifiedTimelineEntry[]
  readonly activeEntryId?: string
  readonly open: boolean
  readonly narrow: boolean
  readonly onClose: () => void
  readonly onSelectEntry: (entryId: string) => void
}

function formatImageCount(count: number, t: Copy): string {
  return count === 1 ? t('message.images.one') : `${count} ${t('message.images.many')}`
}

function entryFallbackLabel(entry: SessionTimelineEntry, t: Copy): string {
  if (entry.snippet) return entry.snippet
  if (entry.imageCount) return formatImageCount(entry.imageCount, t)
  if (entry.labelKind === 'tool') return t('tool.event')
  if (entry.labelKind === 'compaction') return t('activity.compaction')
  if (entry.labelKind === 'error') return t('activity.error.event')
  if (entry.labelKind === 'unknown') return t('activity.unknown.event')
  if (entry.labelKind === 'assistant') return t('assistant')
  return t('user')
}

function continuationTimelineCopy(event: SessionContinuationEvent, t: Copy): {
  readonly label: string
  readonly meta: string
  readonly accessibleName: string
} {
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
  const peer = event.peerDisplay
  const peerRuntime = peer?.runtimeLabel ?? peer?.runtimeId ?? ''
  const peerService = peer?.serviceLabel ?? peer?.serviceId ?? ''
  const peerName = peerRuntime && peerService && peerService !== peerRuntime
    ? `${peerRuntime} · ${peerService}`
    : (peerRuntime || peerService)
  const peerModel = peer?.modelLabel ?? peer?.modelId ?? event.targetModel?.modelId ?? ''
  const peerRefText = event.peerVisible && event.peerRef
    ? `${event.peerRef.providerId}/${event.peerRef.remoteSessionId}`
    : t('continuation.history.peer.hidden')
  const label = peerName ? `${direction} · ${peerName}` : direction
  const meta = peerModel ? `${badge} · ${peerModel}` : badge
  return {
    label,
    meta,
    accessibleName: `${label} (${meta}) · ${peerRefText}`,
  }
}

export function SessionTimeline({
  t,
  entries,
  activeEntryId,
  open,
  narrow,
  onClose,
  onSelectEntry,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open || !activeEntryId || !listRef.current) return
    const buttons = Array.from(listRef.current.querySelectorAll<HTMLButtonElement>('button[data-timeline-entry]'))
    const activeBtn = buttons.find(btn => btn.dataset.timelineEntry === activeEntryId)
    activeBtn?.scrollIntoView({ block: 'nearest' })
  }, [activeEntryId, open])

  useEffect(() => {
    if (!open || !narrow) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [narrow, onClose, open])

  const hasContinuationEntry = entries.some(entry => entry.kind === 'continuation')
  if ((entries.length < 2 && !hasContinuationEntry) || !open) return null

  const handleListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-timeline-entry]'),
    )
    if (buttons.length === 0) return
    event.preventDefault()
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
      ? buttons.length - 1
      : event.key === 'ArrowDown'
      ? (current < 0 ? 0 : (current + 1) % buttons.length)
      : (current <= 0 ? buttons.length - 1 : current - 1)
    buttons[next]?.focus()
  }

  return (
    <nav
      className='cx-timeline-rail'
      data-drawer={narrow ? 'true' : undefined}
      aria-label={t('timeline.nav')}
    >
      <div className='cx-timeline-header'>
        <span className='cx-timeline-heading'>{t('timeline.title')}</span>
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-timeline-close'
          aria-label={t('timeline.hide')}
          title={t('timeline.hide')}
          onClick={onClose}
        >
          <Icon name='host:close' className='cx-btn-icon' aria-hidden='true' />
        </Button>
      </div>
      <div
        ref={listRef}
        className='cx-timeline-list'
        onKeyDown={handleListKeyDown}
      >
        {entries.map(entry => {
          const isActive = entry.entryId === activeEntryId
          if (entry.kind === 'continuation') {
            const copy = continuationTimelineCopy(entry.event, t)
            return (
              <button
                key={entry.entryId}
                type='button'
                className='cx-timeline-item cx-timeline-item-continuation'
                data-timeline-entry={entry.entryId}
                data-kind='continuation'
                data-direction={entry.event.direction}
                data-active={isActive ? 'true' : undefined}
                aria-current={isActive ? 'location' : undefined}
                aria-label={copy.accessibleName}
                title={copy.accessibleName}
                onClick={() => onSelectEntry(entry.entryId)}
              >
                <span
                  className='cx-timeline-dot'
                  data-kind='continuation'
                  data-direction={entry.event.direction}
                  aria-hidden='true'
                />
                <span className='cx-timeline-text'>
                  <span className='cx-timeline-snippet'>{copy.label}</span>
                  <span className='cx-timeline-meta'>{copy.meta}</span>
                </span>
              </button>
            )
          }

          const label = entryFallbackLabel(entry, t)
          const imageSuffix = entry.snippet && entry.imageCount
            ? ` · ${formatImageCount(entry.imageCount, t)}`
            : ''
          const statusSuffix = entry.state !== 'completed' ? ` · ${stateLabel(entry.state, t)}` : ''
          const accessibleName = `${t('timeline.turn')} ${entry.index}: ${label}${imageSuffix}${statusSuffix}`
          const metaParts: string[] = []
          if (entry.snippet && entry.imageCount) metaParts.push(formatImageCount(entry.imageCount, t))
          if (entry.state !== 'completed') metaParts.push(stateLabel(entry.state, t))
          else if (entry.hasUnknownActivity) metaParts.push(t('activity.unknown.short'))
          return (
            <button
              key={entry.entryId}
              type='button'
              className='cx-timeline-item'
              data-timeline-entry={entry.entryId}
              data-timeline-turn={entry.turnId}
              data-state={entry.state}
              data-active={isActive ? 'true' : undefined}
              aria-current={isActive ? 'location' : undefined}
              aria-label={accessibleName}
              title={accessibleName}
              onClick={() => onSelectEntry(entry.entryId)}
            >
              <span className='cx-timeline-dot' data-state={entry.state} aria-hidden='true' />
              <span className='cx-timeline-text'>
                <span className='cx-timeline-snippet'>{label}</span>
                {metaParts.length > 0 && <span className='cx-timeline-meta'>{metaParts.join(' · ')}</span>}
              </span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}
