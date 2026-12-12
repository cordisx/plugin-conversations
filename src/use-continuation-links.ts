import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import {
  type RefObject,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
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

/** Manages active timeline entry tracking and focus-preserving jump/highlight (including unloaded turns). */
export function useSessionTimelineNav(input: {
  readonly entries: readonly UnifiedTimelineEntry[]
  readonly loadedSignature?: string
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly live: () => boolean
  readonly onLoadEntry?: (entryId: string) => Promise<'scrolled' | 'loaded' | 'not-found'>
}) {
  const { entries, loadedSignature = '', logRef, stickBottom, live, onLoadEntry } = input
  const [activeEntryId, setActiveEntryId] = useState<string | undefined>(undefined)
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | undefined>(undefined)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const jumpLockUntilRef = useRef(0)
  const pendingJumpRef = useRef<string | undefined>(undefined)
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  const onLoadEntryRef = useRef(onLoadEntry)
  onLoadEntryRef.current = onLoadEntry
  const liveRef = useRef(live)
  liveRef.current = live

  useEffect(() => () => {
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
  }, [])

  useEffect(() => {
    const el = logRef.current
    if (!el) return
    const releaseJumpLock = () => {
      jumpLockUntilRef.current = 0
    }
    el.addEventListener('wheel', releaseJumpLock, { passive: true })
    el.addEventListener('pointerdown', releaseJumpLock, { passive: true })
    el.addEventListener('touchstart', releaseJumpLock, { passive: true })
    return () => {
      el.removeEventListener('wheel', releaseJumpLock)
      el.removeEventListener('pointerdown', releaseJumpLock)
      el.removeEventListener('touchstart', releaseJumpLock)
    }
  }, [logRef, entries.length])

  const hasTimeline = entries.length > 0
  const effectiveActiveEntryId = activeEntryId && entries.some(entry => entry.entryId === activeEntryId)
    ? activeEntryId
    : entries.at(-1)?.entryId

  const setActiveEntryIdFromScroll = useCallback((nextId: string | undefined) => {
    if (Date.now() < jumpLockUntilRef.current) return
    startTransition(() => {
      setActiveEntryId(prev => (prev === nextId ? prev : nextId))
    })
  }, [])

  const scrollAndHighlightElement = useCallback((entryId: string, instant: boolean): boolean => {
    const container = logRef.current
    if (!container) return false
    const targetEl = Array.from(
      container.querySelectorAll<HTMLElement>('[data-turn-id], [data-continuation-id]'),
    ).find(el => el.dataset.turnId === entryId || el.dataset.continuationId === entryId)
    if (!targetEl) return false
    const isLast = entriesRef.current.at(-1)?.entryId === entryId
    stickBottom.current = isLast
    jumpLockUntilRef.current = Date.now() + 700
    setActiveEntryId(entryId)
    setHighlightedEntryId(entryId)
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = undefined
      if (liveRef.current()) setHighlightedEntryId(undefined)
    }, 1800)
    const reduceMotion = instant
      || (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    targetEl.scrollIntoView({ block: isLast ? 'end' : 'start', behavior: reduceMotion ? 'auto' : 'smooth' })
    if (instant && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (targetEl.isConnected) {
          targetEl.scrollIntoView({ block: isLast ? 'end' : 'start', behavior: 'auto' })
        }
      })
    }
    targetEl.focus({ preventScroll: true })
    return true
  }, [logRef, stickBottom])

  useLayoutEffect(() => {
    const pendingId = pendingJumpRef.current
    if (!pendingId) return
    if (scrollAndHighlightElement(pendingId, true)) {
      pendingJumpRef.current = undefined
    }
  }, [loadedSignature, entries.length, scrollAndHighlightElement])

  const jumpToEntry = useCallback((entryId: string) => {
    if (scrollAndHighlightElement(entryId, false)) {
      pendingJumpRef.current = undefined
      return
    }
    const loader = onLoadEntryRef.current
    if (!loader) return
    stickBottom.current = false
    jumpLockUntilRef.current = Date.now() + 1500
    setActiveEntryId(entryId)
    pendingJumpRef.current = entryId
    void loader(entryId).then(outcome => {
      if (!liveRef.current()) return
      if (outcome === 'not-found') {
        if (pendingJumpRef.current === entryId) pendingJumpRef.current = undefined
        return
      }
      if (pendingJumpRef.current === entryId && scrollAndHighlightElement(entryId, outcome === 'loaded')) {
        pendingJumpRef.current = undefined
      }
    })
  }, [scrollAndHighlightElement, stickBottom])

  return {
    hasTimeline,
    effectiveActiveEntryId,
    highlightedEntryId,
    setActiveEntryId: setActiveEntryIdFromScroll,
    jumpToEntry,
  }
}
