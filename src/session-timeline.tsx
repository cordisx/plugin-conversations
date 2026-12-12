import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import type { UnifiedTimelineEntry } from './continuation-history.js'
import type { Copy } from './locales.js'
import {
  clampTimelineCardTop,
  projectTimelineEntryPreview,
  resolveTimelineDensity,
  resolveTimelineTickTier,
} from './timeline-model.js'

type Props = {
  readonly t: Copy
  readonly entries: readonly UnifiedTimelineEntry[]
  readonly activeEntryId?: string
  readonly jumpingEntryId?: string
  readonly hasFullIndex?: boolean
  readonly hasOlderTurns?: boolean
  readonly loadingOlder?: boolean
  readonly narrow: boolean
  readonly onSelectEntry: (entryId: string) => void
}

const HOVER_CLOSE_DELAY_MS = 140

export const SessionTimeline = memo(function SessionTimeline({
  t,
  entries,
  activeEntryId,
  jumpingEntryId,
  hasFullIndex = false,
  hasOlderTurns = false,
  loadingOlder = false,
  narrow,
  onSelectEntry,
}: Props) {
  const previewId = useId()
  const overlayRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLButtonElement>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const escapeDismissedIdRef = useRef<string | undefined>(undefined)

  const [previewEntryId, setPreviewEntryId] = useState<string | undefined>(undefined)
  const [focusedEntryId, setFocusedEntryId] = useState<string | undefined>(undefined)
  const [cardTop, setCardTop] = useState<number | null>(null)

  const visible = entries.length > 0

  const previews = useMemo(
    () => entries.map(entry => projectTimelineEntryPreview(entry, t)),
    [entries, t],
  )
  const previewIndex = previewEntryId ? entries.findIndex(entry => entry.entryId === previewEntryId) : -1
  const effectivePreviewIndex = previewIndex >= 0 ? previewIndex : null
  const previewEntry = effectivePreviewIndex !== null ? entries[effectivePreviewIndex] : undefined
  const previewContent = effectivePreviewIndex !== null ? previews[effectivePreviewIndex] : undefined

  const cancelScheduledClose = () => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }

  const closePreview = () => {
    cancelScheduledClose()
    setPreviewEntryId(undefined)
  }

  const scheduleClose = () => {
    cancelScheduledClose()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined
      setPreviewEntryId(undefined)
    }, HOVER_CLOSE_DELAY_MS)
  }

  const openPreview = (entryId: string) => {
    cancelScheduledClose()
    escapeDismissedIdRef.current = undefined
    setPreviewEntryId(entryId)
  }

  useEffect(() => () => {
    cancelScheduledClose()
  }, [])

  // Clear stale preview id if the underlying entry disappears across session switch or updates.
  useEffect(() => {
    if (previewEntryId && previewIndex < 0) {
      setPreviewEntryId(undefined)
    }
  }, [previewEntryId, previewIndex])

  // Keep the current tick visible inside the tick rail only (never scrolling the chat log).
  useEffect(() => {
    const list = listRef.current
    if (!visible || !activeEntryId || !list || list.scrollHeight <= list.clientHeight) return
    const activeBtn = Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-timeline-entry]'))
      .find(btn => btn.dataset.timelineEntry === activeEntryId)
    if (!activeBtn) return
    const btnTop = activeBtn.offsetTop
    const btnBottom = btnTop + activeBtn.offsetHeight
    if (btnTop < list.scrollTop + 12) {
      list.scrollTop = Math.max(0, btnTop - 12)
    } else if (btnBottom > list.scrollTop + list.clientHeight - 12) {
      list.scrollTop = btnBottom - list.clientHeight + 12
    }
  }, [activeEntryId, visible])

  const measurePreviewCardTop = () => {
    if (!previewEntry || !overlayRef.current || !listRef.current) {
      setCardTop(null)
      return
    }
    const tickBtn = Array.from(listRef.current.querySelectorAll<HTMLButtonElement>('button[data-timeline-entry]'))
      .find(btn => btn.dataset.timelineEntry === previewEntry.entryId)
    if (!tickBtn) {
      setCardTop(null)
      return
    }
    const overlayRect = overlayRef.current.getBoundingClientRect()
    const tickRect = tickBtn.getBoundingClientRect()
    const anchorY = tickRect.top + tickRect.height / 2 - overlayRect.top
    const cardHeight = cardRef.current?.getBoundingClientRect().height || 96
    const nextTop = clampTimelineCardTop({
      anchorY,
      cardHeight,
      stageHeight: overlayRect.height,
      padding: narrow ? 8 : 10,
    })
    setCardTop(prev => (prev !== null && Math.abs(prev - nextTop) < 0.5 ? prev : nextTop))
  }

  useLayoutEffect(() => {
    measurePreviewCardTop()
  }, [
    narrow,
    previewEntry?.entryId,
    previewContent?.title,
    previewContent?.summary,
    previewContent?.status,
    entries.length,
  ])

  useEffect(() => {
    if (!previewEntry) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        escapeDismissedIdRef.current = previewEntry.entryId
        closePreview()
      }
    }
    const onPointerDownOutside = (event: Event) => {
      if (!(event.target instanceof Node)) return
      if (navRef.current?.contains(event.target) || cardRef.current?.contains(event.target)) return
      closePreview()
    }
    const onResize = () => {
      measurePreviewCardTop()
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDownOutside)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDownOutside)
      window.removeEventListener('resize', onResize)
    }
  }, [previewEntry?.entryId, narrow])

  if (entries.length === 0) return null

  const tabStopId = (focusedEntryId && entries.some(entry => entry.entryId === focusedEntryId)
    ? focusedEntryId
    : undefined)
    ?? (activeEntryId && entries.some(entry => entry.entryId === activeEntryId) ? activeEntryId : undefined)
    ?? entries[0]?.entryId

  const handleListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && previewEntry) {
      event.preventDefault()
      event.stopPropagation()
      escapeDismissedIdRef.current = previewEntry.entryId
      closePreview()
      return
    }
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
    escapeDismissedIdRef.current = undefined
    buttons[next]?.focus()
  }

  const handleNavBlur = (event: ReactFocusEvent<HTMLElement>) => {
    const nextFocused = event.relatedTarget
    if (
      nextFocused instanceof Node
      && (navRef.current?.contains(nextFocused) || cardRef.current?.contains(nextFocused))
    ) {
      return
    }
    escapeDismissedIdRef.current = undefined
    closePreview()
  }

  const handleTickClick = (entryId: string) => {
    closePreview()
    onSelectEntry(entryId)
  }

  const handlePreviewCardClick = () => {
    if (!previewEntry) return
    const targetId = previewEntry.entryId
    closePreview()
    onSelectEntry(targetId)
  }

  const density = resolveTimelineDensity(entries.length)
  const olderLabel = t(loadingOlder ? 'timeline.older.loading' : 'timeline.older.available')

  return (
    <div ref={overlayRef} className='cx-timeline-overlay' data-narrow={narrow ? 'true' : undefined}>
      <nav
        ref={navRef}
        className='cx-timeline-nav'
        data-density={density}
        data-expanded={effectivePreviewIndex !== null ? 'true' : undefined}
        aria-label={t('timeline.nav')}
        onPointerEnter={event => {
          if (event.pointerType !== 'touch') cancelScheduledClose()
        }}
        onPointerLeave={event => {
          if (event.pointerType !== 'touch') scheduleClose()
        }}
        onBlur={handleNavBlur}
      >
        {hasOlderTurns && !hasFullIndex && (
          <div
            className='cx-timeline-older-indicator'
            data-loading={loadingOlder ? 'true' : undefined}
            role='note'
            title={olderLabel}
            aria-label={olderLabel}
          >
            <span className='cx-timeline-older-dot' aria-hidden='true' />
            <span className='cx-timeline-older-dot' aria-hidden='true' />
            <span className='cx-timeline-older-dot' aria-hidden='true' />
          </div>
        )}
        <div
          ref={listRef}
          className='cx-timeline-list'
          data-density={density}
          onKeyDown={handleListKeyDown}
          onScroll={() => {
            if (previewEntry) measurePreviewCardTop()
          }}
        >
          {entries.map((entry, idx) => {
            const isCurrent = entry.entryId === activeEntryId
            const isPreviewed = entry.entryId === previewEntry?.entryId
            const isJumping = entry.entryId === jumpingEntryId
            const isUnloaded = entry.kind === 'turn' && entry.loaded === false
            const tier = resolveTimelineTickTier(idx, effectivePreviewIndex)
            const preview = previews[idx]!
            return (
              <button
                key={entry.entryId}
                type='button'
                className={entry.kind === 'continuation' ? 'cx-timeline-btn cx-timeline-btn-cont' : 'cx-timeline-btn'}
                tabIndex={entry.entryId === tabStopId ? 0 : -1}
                data-timeline-entry={entry.entryId}
                data-timeline-turn={entry.kind === 'turn' ? entry.turnId : undefined}
                data-timeline-index={entry.kind === 'turn' ? entry.index : undefined}
                data-kind={entry.kind}
                data-loaded={isUnloaded ? 'false' : undefined}
                data-jumping={isJumping ? 'true' : undefined}
                data-direction={entry.kind === 'continuation' ? entry.event.direction : undefined}
                data-state={entry.kind === 'turn' ? entry.state : undefined}
                data-has-images={entry.kind === 'turn' && entry.imageCount ? 'true' : undefined}
                data-current={isCurrent ? 'true' : undefined}
                data-preview={isPreviewed ? 'true' : undefined}
                data-distance={tier}
                aria-current={isCurrent ? 'location' : undefined}
                aria-busy={isJumping || undefined}
                aria-describedby={isPreviewed ? previewId : undefined}
                aria-label={preview.accessibleName}
                onPointerEnter={event => {
                  if (event.pointerType !== 'touch') openPreview(entry.entryId)
                }}
                onFocus={() => {
                  setFocusedEntryId(entry.entryId)
                  if (escapeDismissedIdRef.current !== entry.entryId) {
                    openPreview(entry.entryId)
                  }
                }}
                onClick={() => handleTickClick(entry.entryId)}
              >
                <span className='cx-timeline-tick' aria-hidden='true' />
              </button>
            )
          })}
        </div>
      </nav>
      {previewEntry && previewContent && (
        <button
          ref={cardRef}
          id={previewId}
          type='button'
          tabIndex={-1}
          className='cx-timeline-preview'
          data-kind={previewEntry.kind}
          data-loaded={previewEntry.kind === 'turn' && previewEntry.loaded === false ? 'false' : undefined}
          data-positioned={cardTop !== null ? 'true' : undefined}
          style={{ top: `${cardTop ?? 10}px` }}
          aria-label={previewContent.accessibleName}
          onPointerEnter={event => {
            if (event.pointerType !== 'touch') cancelScheduledClose()
          }}
          onPointerLeave={event => {
            if (event.pointerType !== 'touch') scheduleClose()
          }}
          onClick={handlePreviewCardClick}
        >
          <span className='cx-timeline-preview-head'>
            {previewContent.indexLabel && (
              <span className='cx-timeline-preview-index'>{previewContent.indexLabel}</span>
            )}
            <span className='cx-timeline-preview-title'>{previewContent.title}</span>
          </span>
          {previewContent.summary && <span className='cx-timeline-preview-summary'>{previewContent.summary}</span>}
          {previewContent.status && <span className='cx-timeline-preview-status'>{previewContent.status}</span>}
        </button>
      )}
    </div>
  )
})
