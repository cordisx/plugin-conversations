import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  extractLinkedEdgesFromContinuationLinks,
  extractLinkedEdgesFromSession,
  type LinkedContinuationEdge,
  mergeKnownLinkedEdges,
} from './continuation-chain.js'
import type { ResolvedContinuationView, UnifiedTimelineEntry } from './continuation-history.js'
import {
  buildStitchedContinuationSegments,
  collectSelectableStitchedMessages,
  type LoadedAncestorHop,
  loadLinkedContinuationAncestors,
  scopedSegmentTurnKey,
  type StitchedContinuationSegment,
} from './continuation-timeline.js'
import { buildIndexedSessionTimeline, type SessionTimelineIndex } from './timeline-index.js'
import type { SelectableChatMessage } from './message-batch-export.js'
import type { Copy } from './locales.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { key, type Notebook, type Ref, same } from './session.js'
import { useContinuationLinks } from './use-continuation-links.js'

export function useContinuationAncestors(input: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly hostId: string
  readonly chat: CordisXSessionProjection | undefined
  readonly displayedChat: CordisXSessionProjection | undefined
  readonly headTimelineIndex?: SessionTimelineIndex
  readonly book: Notebook | undefined
  readonly catalogSessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly knownLinks?: readonly LinkedContinuationEdge[]
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottom: { current: boolean }
  readonly onNavigateRef?: (peerRef: Ref) => Promise<void> | void
  readonly onObserveContinuationLinks?: (edges: readonly LinkedContinuationEdge[]) => void
}): {
  readonly view: ResolvedContinuationView
  readonly openPeer: ((peerRef: Ref) => Promise<string | undefined>) | undefined
  readonly segments: readonly StitchedContinuationSegment[]
  readonly timelineEntries: readonly UnifiedTimelineEntry[]
  readonly selectableMessages: readonly SelectableChatMessage[]
  readonly orderedSelectableIds: readonly string[]
  readonly ancestorSignature: string
} {
  const {
    t,
    platform,
    documents,
    hostId,
    chat,
    displayedChat,
    headTimelineIndex,
    book,
    catalogSessions,
    runtimeTargets,
    knownLinks = [],
    logRef,
    stickBottom,
    onNavigateRef,
    onObserveContinuationLinks,
  } = input

  const { view, openPeer } = useContinuationLinks({
    t,
    platform,
    chat,
    book,
    catalogSessions,
    runtimeTargets,
    onNavigateRef,
  })

  const [ancestors, setAncestors] = useState<readonly LoadedAncestorHop[]>([])
  const pendingScrollRestoreRef = useRef<{ readonly prevHeight: number; readonly prevTop: number } | undefined>(
    undefined,
  )
  const latestCatalogRef = useRef(catalogSessions)
  latestCatalogRef.current = catalogSessions
  const latestTargetsRef = useRef(runtimeTargets)
  latestTargetsRef.current = runtimeTargets
  const latestKnownLinksRef = useRef(knownLinks)
  latestKnownLinksRef.current = knownLinks
  const latestViewRef = useRef(view)
  latestViewRef.current = view
  const latestChatRef = useRef(chat)
  latestChatRef.current = chat
  const onObserveRef = useRef(onObserveContinuationLinks)
  onObserveRef.current = onObserveContinuationLinks

  const chatKey = chat ? key(chat.ref) : ''
  const bookLinkCount = book?.data.continuationLinks?.length ?? 0

  // Report any newly discovered linked edges from the active chat/notebook up to OverviewPage
  // so sidebar chain folding works even on legacy Hosts omitting summary continuationEvents.
  useEffect(() => {
    if (!onObserveRef.current) return
    const edges = mergeKnownLinkedEdges(
      extractLinkedEdgesFromSession(chat),
      extractLinkedEdgesFromContinuationLinks(book?.data.continuationLinks),
    )
    if (edges.length > 0) onObserveRef.current(edges)
  }, [chatKey, book, bookLinkCount, view.sourceKind, view.leading.length, view.trailing.length])

  // Compute a stable trigger signature for the immediate incoming linked parent so live turn
  // streaming updates on head C do NOT re-fetch ancestors unnecessarily.
  const incomingLinkedSignature = useMemo(() => {
    if (!chat) return ''
    const leadingLinked = view.leading.filter(ev => ev.mode === 'linked' && ev.peerVisible && ev.peerRef)
    if (leadingLinked.length > 0) {
      return leadingLinked.map(ev => `${ev.eventId}:${key(ev.peerRef!)}`).join('|')
    }
    const hasHostProjection = Object.hasOwn(chat, 'continuationEvents')
      && Reflect.get(chat, 'continuationEvents') !== undefined
    if (hasHostProjection) return ''
    const incomingKnown = knownLinks.filter(edge => same(edge.destination, chat.ref))
    return incomingKnown.map(edge => `${key(edge.source)}=>${key(edge.destination)}`).join('|')
  }, [chatKey, view.leading, knownLinks])

  useEffect(() => {
    const activeChat = latestChatRef.current
    if (!activeChat || !incomingLinkedSignature) {
      setAncestors(prev => (prev.length === 0 ? prev : []))
      return
    }
    let cancelled = false

    const applyAncestorsWithScrollGuard = (next: readonly LoadedAncestorHop[]) => {
      if (cancelled) return
      const el = logRef.current
      if (el && !stickBottom.current) {
        pendingScrollRestoreRef.current = { prevHeight: el.scrollHeight, prevTop: el.scrollTop }
      }
      setAncestors(next)
      if (onObserveRef.current && next.length > 0) {
        const discovered = mergeKnownLinkedEdges(...next.map(hop => extractLinkedEdgesFromSession(hop.chat)))
        if (discovered.length > 0) onObserveRef.current(discovered)
      }
    }

    void loadLinkedContinuationAncestors({
      headChat: activeChat,
      headView: latestViewRef.current,
      platform,
      documents,
      hostId,
      catalogSessions: latestCatalogRef.current,
      runtimeTargets: latestTargetsRef.current,
      knownLinks: latestKnownLinksRef.current,
      isCancelled: () => cancelled,
      onProgress: applyAncestorsWithScrollGuard,
    }).then(finalAncestors => {
      if (!cancelled && finalAncestors !== undefined) {
        applyAncestorsWithScrollGuard(finalAncestors)
      }
    })

    return () => {
      cancelled = true
    }
  }, [chatKey, incomingLinkedSignature, platform, documents, hostId])

  const ancestorSignature = useMemo(
    () => ancestors.map(hop => `${key(hop.ref)}:${hop.chat.turns.length}`).join('|'),
    [ancestors],
  )

  useLayoutEffect(() => {
    const restore = pendingScrollRestoreRef.current
    if (!restore) return
    pendingScrollRestoreRef.current = undefined
    const el = logRef.current
    if (!el || stickBottom.current) return
    const delta = el.scrollHeight - restore.prevHeight
    if (delta !== 0) {
      el.scrollTop = Math.max(0, restore.prevTop + delta)
    }
  }, [ancestorSignature, logRef, stickBottom])

  const segments = useMemo(
    () =>
      buildStitchedContinuationSegments({
        headChat: displayedChat,
        headView: view,
        ancestors,
        runtimeTargets,
      }),
    [displayedChat, view, ancestors, runtimeTargets],
  )

  const timelineEntries = useMemo(
    () =>
      buildIndexedSessionTimeline({
        segments,
        headTimelineIndex,
        scopedTurnKey: scopedSegmentTurnKey,
      }),
    [segments, headTimelineIndex],
  )

  const selectableMessages = useMemo(
    () => collectSelectableStitchedMessages(segments),
    [segments],
  )

  const orderedSelectableIds = useMemo(
    () => selectableMessages.map(msg => msg.id),
    [selectableMessages],
  )

  return {
    view,
    openPeer,
    segments,
    timelineEntries,
    selectableMessages,
    orderedSelectableIds,
    ancestorSignature,
  }
}
