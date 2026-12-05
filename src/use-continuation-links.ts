import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  navigateToLinkedContinuationPeer,
  type ResolvedContinuationView,
  resolveSessionContinuationView,
  type UnifiedTimelineEntry,
} from './continuation-history.js'
import type { Copy } from './locales.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Notebook, Ref } from './session.js'

export function useContinuationLinks(input: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly chat: CordisXSessionProjection | undefined
  readonly book: Notebook | undefined
  readonly catalogSessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly onNavigateRef?: (peerRef: Ref) => Promise<void> | void
}): {
  readonly view: ResolvedContinuationView
  readonly openPeer: ((peerRef: Ref) => Promise<string | undefined>) | undefined
} {
  const { t, platform, chat, book, catalogSessions, runtimeTargets, onNavigateRef } = input
  const bookLinkCount = book?.data.continuationLinks?.length ?? 0
  const continuationPhase = book?.data.continuation?.phase

  const view = useMemo(
    () =>
      resolveSessionContinuationView({
        chat,
        book,
        catalogSessions,
        runtimeTargets,
      }),
    [chat, book, bookLinkCount, continuationPhase, catalogSessions, runtimeTargets],
  )

  const openPeer = onNavigateRef
    ? async (peerRef: Ref): Promise<string | undefined> => {
      const outcome = await navigateToLinkedContinuationPeer({
        platform,
        peerRef,
        onNavigate: onNavigateRef,
      })
      if (outcome.ok) return undefined
      if (outcome.reason === 'permission-denied') {
        return t('continuation.history.error.permission')
      }
      return t('continuation.history.error.navigation')
    }
    : undefined

  return { view, openPeer }
}

/** Manages desktop/narrow timeline open state, active entry tracking, and focus-preserving jump/highlight. */
export function useSessionTimelineNav(input: {
  readonly entries: readonly UnifiedTimelineEntry[]
  readonly narrow: boolean
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly live: () => boolean
}) {
  const { entries, narrow, logRef, stickBottom, live } = input
  const [desktopOpen, setDesktopOpen] = useState(true)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [activeEntryId, setActiveEntryId] = useState<string | undefined>(undefined)
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | undefined>(undefined)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    if (!narrow) setDrawerOpen(false)
  }, [narrow])

  useEffect(() => () => {
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
  }, [])

  const hasTimeline = entries.length >= 2 || entries.some(entry => entry.kind === 'continuation')
  const open = hasTimeline && (narrow ? drawerOpen : desktopOpen)
  const effectiveActiveEntryId = activeEntryId && entries.some(entry => entry.entryId === activeEntryId)
    ? activeEntryId
    : entries.at(-1)?.entryId

  const jumpToEntry = (entryId: string) => {
    if (!logRef.current) return
    const targetEl = Array.from(
      logRef.current.querySelectorAll<HTMLElement>('[data-turn-id], [data-continuation-id]'),
    ).find(el => el.dataset.turnId === entryId || el.dataset.continuationId === entryId)
    if (!targetEl) return
    stickBottom.current = false
    setActiveEntryId(entryId)
    setHighlightedEntryId(entryId)
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = undefined
      if (live()) setHighlightedEntryId(undefined)
    }, 1800)
    const reduceMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    targetEl.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
    targetEl.focus({ preventScroll: true })
    if (narrow) setDrawerOpen(false)
  }

  return {
    hasTimeline,
    open,
    effectiveActiveEntryId,
    highlightedEntryId,
    setActiveEntryId,
    jumpToEntry,
    toggle: () => {
      if (narrow) setDrawerOpen(prev => !prev)
      else setDesktopOpen(prev => !prev)
    },
    close: () => {
      if (narrow) setDrawerOpen(false)
      else setDesktopOpen(false)
    },
  }
}
