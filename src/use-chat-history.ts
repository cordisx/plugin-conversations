import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import {
  type ArchivedMutationTracker,
  createProjectedReadGate,
  type ProjectedReadGate,
  type ReconcileSnapshotToken,
} from './archived-sessions.js'
import { reconcilePendingContinuationOnMount } from './chat-composer-controls.js'
import { type Copy, diagnostic } from './locales.js'
import { type PaginatedSessionProjection, readTaskPaginated } from './native-session-metadata.js'
import { reconcileStaleBookDraftFromOptimisticSends } from './optimistic-sends-store.js'
import type { RuntimeTarget } from './runtime-targets.js'
import {
  CHAT_TURNS_PAGE_LIMIT,
  mergePaginatedTurns,
  readCachedSessionProjection,
  writeCachedSessionProjection,
} from './session-cache.js'
import { type Draft, key, Notebook, observe, type Ref, same } from './session.js'
import {
  INITIAL_CHAT_TURNS_LIMIT,
  mergeTimelineIndexWithTailTurns,
  planTurnJumpWindow,
  resolveLoadedTurnIndexRange,
  type SessionTimelineIndex,
} from './timeline-index.js'
import {
  cacheCompletedTurns,
  getCachedCompletedTurn,
  readCachedTimelineIndex,
  writeCachedTimelineIndex,
} from './trace-context-cache.js'
import { pickPreservedContextSources } from './trace-context-sources.js'

const MAX_FALLBACK_JUMP_PAGES = 8

type ScrollRestoreAnchor = {
  readonly prevHeight: number
  readonly prevTop: number
  readonly anchorTurnId?: string
  readonly anchorOffsetTop?: number
}

function captureTopVisibleTurnAnchor(logEl: HTMLDivElement | null): ScrollRestoreAnchor | undefined {
  if (!logEl) return undefined
  const logRect = logEl.getBoundingClientRect()
  const turnNodes = Array.from(logEl.querySelectorAll<HTMLElement>('.cx-turn[data-turn-id]'))
  let anchorTurnId: string | undefined
  let anchorOffsetTop: number | undefined
  for (const el of turnNodes) {
    const rect = el.getBoundingClientRect()
    if (rect.bottom >= logRect.top - 4) {
      anchorTurnId = el.dataset.turnId
      anchorOffsetTop = rect.top - logRect.top
      break
    }
  }
  return {
    prevHeight: logEl.scrollHeight,
    prevTop: logEl.scrollTop,
    ...(anchorTurnId !== undefined && anchorOffsetTop !== undefined ? { anchorTurnId, anchorOffsetTop } : {}),
  }
}

function restoreScrollAnchor(logEl: HTMLDivElement, restore: ScrollRestoreAnchor): void {
  if (restore.anchorTurnId !== undefined && restore.anchorOffsetTop !== undefined) {
    const turnNodes = Array.from(logEl.querySelectorAll<HTMLElement>('.cx-turn[data-turn-id]'))
    for (const el of turnNodes) {
      if (el.dataset.turnId === restore.anchorTurnId) {
        const nextOffsetTop = el.getBoundingClientRect().top - logEl.getBoundingClientRect().top
        const adjust = nextOffsetTop - restore.anchorOffsetTop
        if (Math.abs(adjust) > 0.5) {
          logEl.scrollTop = Math.max(0, logEl.scrollTop + adjust)
        }
        return
      }
    }
  }
  const delta = logEl.scrollHeight - restore.prevHeight
  if (delta !== 0) {
    logEl.scrollTop = Math.max(0, restore.prevTop + delta)
  }
}

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly target: Ref
  readonly archiveGuard?: ArchivedMutationTracker
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly stickBottomRef?: { current: boolean }
  readonly aliveRef: RefObject<boolean>
  readonly onObserveAccepted: (accepted: CordisXSessionProjection) => void
  readonly onReadAccepted?: (accepted: CordisXSessionProjection) => void
  readonly updateSummary: (chat: CordisXSessionProjection, token?: ReconcileSnapshotToken) => void
  readonly showError: (message: string) => void
}

export function useChatHistory({
  t,
  platform,
  hostId,
  target,
  archiveGuard,
  logRef,
  stickBottomRef,
  aliveRef,
  onObserveAccepted,
  onReadAccepted,
  updateSummary,
  showError,
}: Params) {
  const sessionKey = key(target)
  const initialCached = readCachedSessionProjection(hostId, target)
  const initialTimelineIndex = initialCached?.timelineIndex ?? readCachedTimelineIndex(hostId, sessionKey)
  if (initialCached?.turns.length) {
    cacheCompletedTurns(sessionKey, initialCached.turns)
  }
  const [chat, showChat] = useState<PaginatedSessionProjection | undefined>(() => initialCached)
  const [timelineIndex, setTimelineIndex] = useState<SessionTimelineIndex | undefined>(
    () => initialTimelineIndex,
  )
  const [hasOlderTurns, setHasOlderTurns] = useState<boolean>(() => initialCached?.hasOlderTurns === true)
  const [hasNewerTurns, setHasNewerTurns] = useState(false)
  const [totalTurnCount, setTotalTurnCount] = useState<number | undefined>(
    () => initialTimelineIndex?.totalTurns ?? initialCached?.totalTurnCount,
  )
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loadingNewer, setLoadingNewer] = useState(false)
  const [jumpingEntryId, setJumpingEntryId] = useState<string | undefined>(undefined)

  const archiveGuardRef = useRef(archiveGuard)
  archiveGuardRef.current = archiveGuard
  const readGateRef = useRef<ProjectedReadGate>(createProjectedReadGate(() => archiveGuardRef.current))
  const chatRef = useRef<PaginatedSessionProjection | undefined>(initialCached)
  const latestWindowRef = useRef<PaginatedSessionProjection | undefined>(initialCached)
  const timelineIndexRef = useRef<SessionTimelineIndex | undefined>(initialTimelineIndex)
  const prependedTurnsRef = useRef<readonly CordisXTurnProjection[]>(
    initialCached && initialCached.turns.length > CHAT_TURNS_PAGE_LIMIT
      ? initialCached.turns.slice(0, -CHAT_TURNS_PAGE_LIMIT)
      : [],
  )
  const beforeCursorRef = useRef<string | undefined>(initialCached?.nextBeforeCursor)
  const hasOlderRef = useRef<boolean>(initialCached?.hasOlderTurns === true)
  const hasNewerRef = useRef<boolean>(false)
  const loadedEndPosRef = useRef<number | undefined>(undefined)
  const loadingOlderRef = useRef(false)
  const loadingNewerRef = useRef(false)
  const jumpGenerationRef = useRef(0)
  const failedBeforeCursorRef = useRef<string | undefined>(undefined)
  const pendingScrollRestoreRef = useRef<ScrollRestoreAnchor | undefined>(undefined)

  useLayoutEffect(() => () => {
    jumpGenerationRef.current += 1
  }, [sessionKey])

  useLayoutEffect(() => {
    const restore = pendingScrollRestoreRef.current
    if (!restore) return
    pendingScrollRestoreRef.current = undefined
    const el = logRef.current
    if (!el) return
    if (stickBottomRef?.current) {
      el.scrollTop = el.scrollHeight
      return
    }
    restoreScrollAnchor(el, restore)
    if (typeof requestAnimationFrame !== 'function' || !restore.anchorTurnId) return
    let cancelled = false
    const onUserScroll = () => {
      cancelled = true
    }
    el.addEventListener('wheel', onUserScroll, { passive: true, once: true })
    el.addEventListener('pointerdown', onUserScroll, { passive: true, once: true })
    el.addEventListener('touchstart', onUserScroll, { passive: true, once: true })
    const raf1 = requestAnimationFrame(() => {
      if (!cancelled && logRef.current === el && !stickBottomRef?.current) {
        restoreScrollAnchor(el, restore)
      }
      el.removeEventListener('wheel', onUserScroll)
      el.removeEventListener('pointerdown', onUserScroll)
      el.removeEventListener('touchstart', onUserScroll)
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(raf1)
      el.removeEventListener('wheel', onUserScroll)
      el.removeEventListener('pointerdown', onUserScroll)
      el.removeEventListener('touchstart', onUserScroll)
    }
  }, [chat?.turns.length, chat?.turns[0]?.id, loadingOlder])

  const mergeWithPrepended = (incoming: CordisXSessionProjection): PaginatedSessionProjection => {
    const record = incoming as unknown as Partial<PaginatedSessionProjection>
    const pendingQuestions = Reflect.get(incoming, 'pendingQuestions')
    if (prependedTurnsRef.current.length > 0 && chatRef.current && incoming.turns.length > 0) {
      const firstIncomingId = incoming.turns[0]?.id
      const splitIdx = firstIncomingId
        ? chatRef.current.turns.findIndex(turn => turn.id === firstIncomingId)
        : -1
      if (splitIdx > 0) {
        prependedTurnsRef.current = chatRef.current.turns.slice(0, splitIdx)
      }
    }
    const mergedTurns = mergePaginatedTurns(
      prependedTurnsRef.current,
      incoming.turns,
      Array.isArray(pendingQuestions) ? pendingQuestions : undefined,
    )
    const effectiveBeforeCursor = prependedTurnsRef.current.length > 0
      ? beforeCursorRef.current
      : record.nextBeforeCursor
    const effectiveHasOlder = prependedTurnsRef.current.length > 0
      ? hasOlderRef.current
      : (record.hasOlderTurns === true || Boolean(record.nextBeforeCursor))
    const mergedIndex = mergeTimelineIndexWithTailTurns(
      record.timelineIndex ?? timelineIndexRef.current,
      incoming.turns,
    )
    const resolvedTotal = mergedIndex?.totalTurns ?? record.totalTurnCount
    const preservedContextSources = pickPreservedContextSources(
      incoming,
      chatRef.current ?? latestWindowRef.current,
    )
    return {
      ...incoming,
      turns: mergedTurns,
      hasOlderTurns: effectiveHasOlder,
      ...(effectiveBeforeCursor ? { nextBeforeCursor: effectiveBeforeCursor } : {}),
      ...(resolvedTotal !== undefined ? { totalTurnCount: resolvedTotal } : {}),
      ...(record.historySource ? { historySource: record.historySource } : {}),
      ...(mergedIndex ? { timelineIndex: mergedIndex } : {}),
      ...(preservedContextSources ? { contextSources: preservedContextSources } : {}),
    }
  }

  const acceptRead = (
    projected: CordisXSessionProjection,
    ticket: ReturnType<ProjectedReadGate['beginRead']>,
  ): boolean =>
    readGateRef.current.accept(projected, ticket, (accepted, token) => {
      const record = accepted as unknown as Partial<PaginatedSessionProjection>
      const rawMergedIndex = mergeTimelineIndexWithTailTurns(
        record.timelineIndex ?? timelineIndexRef.current,
        accepted.turns,
      )
      const mergedIndex = rawMergedIndex
        ? writeCachedTimelineIndex(hostId, sessionKey, rawMergedIndex)
        : undefined
      if (mergedIndex) {
        timelineIndexRef.current = mergedIndex
        setTimelineIndex(mergedIndex)
      }
      cacheCompletedTurns(sessionKey, accepted.turns)
      const preservedLatestContextSources = pickPreservedContextSources(
        accepted,
        latestWindowRef.current ?? chatRef.current,
      )
      const latestProjection: PaginatedSessionProjection = {
        ...accepted,
        hasOlderTurns: record.hasOlderTurns === true || Boolean(record.nextBeforeCursor),
        ...(record.nextBeforeCursor ? { nextBeforeCursor: record.nextBeforeCursor } : {}),
        ...(mergedIndex?.totalTurns !== undefined
          ? { totalTurnCount: mergedIndex.totalTurns }
          : typeof record.totalTurnCount === 'number'
          ? { totalTurnCount: record.totalTurnCount }
          : {}),
        ...(record.historySource ? { historySource: record.historySource } : {}),
        ...(mergedIndex ? { timelineIndex: mergedIndex } : {}),
        ...(preservedLatestContextSources ? { contextSources: preservedLatestContextSources } : {}),
      }
      latestWindowRef.current = latestProjection
      writeCachedSessionProjection(hostId, latestProjection)
      updateSummary(latestProjection, token)

      // If the user is browsing a detached historical jump window, keep their viewport stable
      // while refreshing metadata & latest tail cache in the background.
      if (hasNewerRef.current) {
        if (latestProjection.totalTurnCount !== undefined) setTotalTurnCount(latestProjection.totalTurnCount)
        return
      }

      const merged = mergeWithPrepended(accepted)
      chatRef.current = merged
      beforeCursorRef.current = merged.nextBeforeCursor
      hasOlderRef.current = merged.hasOlderTurns
      onObserveAccepted(merged)
      onReadAccepted?.(merged)
      showChat(merged)
      setHasOlderTurns(merged.hasOlderTurns)
      if (merged.totalTurnCount !== undefined) setTotalTurnCount(merged.totalTurnCount)
      writeCachedSessionProjection(hostId, merged)
    })

  const fetchOlderPage = async (input: {
    readonly cursor: string
    readonly limit: number
    readonly silent?: boolean
  }): Promise<{
    readonly ok: boolean
    readonly addedCount: number
    readonly hasOlderTurns: boolean
    readonly nextBeforeCursor?: string
  }> => {
    if (loadingOlderRef.current || !aliveRef.current) {
      return { ok: false, addedCount: 0, hasOlderTurns: hasOlderRef.current, nextBeforeCursor: beforeCursorRef.current }
    }
    if (!hasOlderRef.current || beforeCursorRef.current !== input.cursor) {
      return { ok: false, addedCount: 0, hasOlderTurns: hasOlderRef.current, nextBeforeCursor: beforeCursorRef.current }
    }
    if (!input.silent && failedBeforeCursorRef.current === input.cursor) {
      return { ok: false, addedCount: 0, hasOlderTurns: hasOlderRef.current, nextBeforeCursor: beforeCursorRef.current }
    }

    loadingOlderRef.current = true
    if (!input.silent) setLoadingOlder(true)
    try {
      const r = await readTaskPaginated(platform, {
        session: target,
        limit: input.limit,
        beforeCursor: input.cursor,
      })
      if (!aliveRef.current || beforeCursorRef.current !== input.cursor) {
        return {
          ok: false,
          addedCount: 0,
          hasOlderTurns: hasOlderRef.current,
          nextBeforeCursor: beforeCursorRef.current,
        }
      }
      if (!r.ok) {
        if (!input.silent) {
          failedBeforeCursorRef.current = input.cursor
          showError(diagnostic(Error(r.error.code), t))
        }
        return {
          ok: false,
          addedCount: 0,
          hasOlderTurns: hasOlderRef.current,
          nextBeforeCursor: beforeCursorRef.current,
        }
      }
      if (!same(target, r.value.ref)) {
        if (!input.silent) {
          failedBeforeCursorRef.current = input.cursor
          showError(t('wrong.ref'))
        }
        return {
          ok: false,
          addedCount: 0,
          hasOlderTurns: hasOlderRef.current,
          nextBeforeCursor: beforeCursorRef.current,
        }
      }

      failedBeforeCursorRef.current = undefined
      cacheCompletedTurns(sessionKey, r.value.turns)
      if (!hasNewerRef.current) {
        prependedTurnsRef.current = mergePaginatedTurns(r.value.turns, prependedTurnsRef.current)
      }
      const prevBase = chatRef.current
      const prevCount = prevBase?.turns.length ?? 0
      const prevPendingQuestions = prevBase ? Reflect.get(prevBase, 'pendingQuestions') : undefined
      const mergedTurns = prevBase
        ? mergePaginatedTurns(
          r.value.turns,
          prevBase.turns,
          Array.isArray(prevPendingQuestions) ? prevPendingQuestions : undefined,
        )
        : r.value.turns
      const addedCount = Math.max(0, mergedTurns.length - prevCount)
      const nextCursor = r.value.nextBeforeCursor
      const cursorAdvanced = Boolean(nextCursor) && nextCursor !== input.cursor
      const nextHasOlder = r.value.hasOlderTurns && cursorAdvanced && r.value.turns.length > 0 && addedCount > 0
      beforeCursorRef.current = nextHasOlder ? nextCursor : undefined
      hasOlderRef.current = nextHasOlder
      const nextCursorSnapshot = beforeCursorRef.current

      if (addedCount > 0) {
        pendingScrollRestoreRef.current = captureTopVisibleTurnAnchor(logRef.current)
      }

      const activeTimelineIndex = timelineIndexRef.current
      const preservedOlderContextSources = pickPreservedContextSources(prevBase, r.value)
      const updated: PaginatedSessionProjection = {
        ...(prevBase ?? r.value),
        turns: mergedTurns,
        hasOlderTurns: nextHasOlder,
        ...(nextCursorSnapshot ? { nextBeforeCursor: nextCursorSnapshot } : {}),
        ...(activeTimelineIndex
          ? { timelineIndex: activeTimelineIndex, totalTurnCount: activeTimelineIndex.totalTurns }
          : r.value.totalTurnCount !== undefined
          ? { totalTurnCount: r.value.totalTurnCount }
          : {}),
        ...(preservedOlderContextSources ? { contextSources: preservedOlderContextSources } : {}),
      }
      chatRef.current = updated
      setHasOlderTurns(nextHasOlder)
      if (updated.totalTurnCount !== undefined) setTotalTurnCount(updated.totalTurnCount)
      showChat(updated)
      if (!hasNewerRef.current) writeCachedSessionProjection(hostId, updated)

      return {
        ok: true,
        addedCount,
        hasOlderTurns: nextHasOlder,
        ...(nextCursorSnapshot ? { nextBeforeCursor: nextCursorSnapshot } : {}),
      }
    } catch (err) {
      if (!input.silent) {
        failedBeforeCursorRef.current = input.cursor
        if (aliveRef.current) showError(diagnostic(err, t))
      }
      return { ok: false, addedCount: 0, hasOlderTurns: hasOlderRef.current, nextBeforeCursor: beforeCursorRef.current }
    } finally {
      loadingOlderRef.current = false
      if (!input.silent && aliveRef.current) setLoadingOlder(false)
    }
  }

  const read = async (): Promise<CordisXSessionProjection> => {
    const ticket = readGateRef.current.beginRead()
    const r = await readTaskPaginated(platform, {
      session: target,
      limit: INITIAL_CHAT_TURNS_LIMIT,
    })
    if (!r.ok) throw Error(r.error.code)
    if (!same(target, r.value.ref)) throw Error('wrong.ref')
    if (aliveRef.current) {
      acceptRead(r.value, ticket)
    }
    return r.value
  }

  const loadOlderTurns = useCallback(async () => {
    if (
      loadingOlderRef.current
      || pendingScrollRestoreRef.current
      || !hasOlderRef.current
      || !beforeCursorRef.current
      || failedBeforeCursorRef.current === beforeCursorRef.current
    ) {
      return
    }
    await fetchOlderPage({
      cursor: beforeCursorRef.current,
      limit: CHAT_TURNS_PAGE_LIMIT,
    })
  }, [platform, target, hostId, t])

  const loadNewerTurns = useCallback(async () => {
    const index = timelineIndexRef.current
    const currentEndPos = loadedEndPosRef.current
    if (
      loadingNewerRef.current
      || !aliveRef.current
      || !hasNewerRef.current
      || !index
      || currentEndPos === undefined
    ) {
      return
    }
    const total = index.turns.length
    const nextEndPos = Math.min(total - 1, currentEndPos + CHAT_TURNS_PAGE_LIMIT)
    const reachesTail = nextEndPos >= total - 1
    const boundaryCursor = !reachesTail ? index.turns[nextEndPos + 1]?.cursor : undefined
    if (!reachesTail && !boundaryCursor) return

    loadingNewerRef.current = true
    setLoadingNewer(true)
    try {
      const r = await readTaskPaginated(platform, {
        session: target,
        limit: CHAT_TURNS_PAGE_LIMIT,
        ...(boundaryCursor ? { beforeCursor: boundaryCursor } : {}),
      })
      if (!aliveRef.current || !r.ok || !same(target, r.value.ref)) return
      cacheCompletedTurns(sessionKey, r.value.turns)

      const base = chatRef.current ?? r.value
      const mergedTurns = mergePaginatedTurns(base.turns, r.value.turns)
      const range = resolveLoadedTurnIndexRange(index, mergedTurns)
      const nowAtTail = reachesTail || (range !== undefined && range.endPos >= total - 1)
      hasNewerRef.current = !nowAtTail
      loadedEndPosRef.current = nowAtTail ? undefined : (range?.endPos ?? nextEndPos)
      if (nowAtTail) {
        prependedTurnsRef.current = mergedTurns.length > CHAT_TURNS_PAGE_LIMIT
          ? mergedTurns.slice(0, -CHAT_TURNS_PAGE_LIMIT)
          : []
      }
      const preservedNewerContextSources = pickPreservedContextSources(base, r.value)
      const updated: PaginatedSessionProjection = {
        ...base,
        turns: mergedTurns,
        hasOlderTurns: hasOlderRef.current,
        ...(beforeCursorRef.current ? { nextBeforeCursor: beforeCursorRef.current } : {}),
        timelineIndex: index,
        totalTurnCount: index.totalTurns,
        ...(preservedNewerContextSources ? { contextSources: preservedNewerContextSources } : {}),
      }
      chatRef.current = updated
      setHasNewerTurns(!nowAtTail)
      showChat(updated)
    } catch {
      // Fail silently on downward prefetch; user can retry scrolling or jump to bottom.
    } finally {
      loadingNewerRef.current = false
      if (aliveRef.current) setLoadingNewer(false)
    }
  }, [platform, target])

  const returnToLatestWindow = useCallback(() => {
    jumpGenerationRef.current += 1
    setJumpingEntryId(undefined)
    if (!hasNewerRef.current) return
    hasNewerRef.current = false
    loadedEndPosRef.current = undefined
    setHasNewerTurns(false)
    prependedTurnsRef.current = []
    if (stickBottomRef) stickBottomRef.current = true
    const latest = latestWindowRef.current
    if (latest) {
      chatRef.current = latest
      beforeCursorRef.current = latest.nextBeforeCursor
      hasOlderRef.current = latest.hasOlderTurns
      setHasOlderTurns(latest.hasOlderTurns)
      showChat(latest)
    }
    void read().catch(() => undefined)
  }, [stickBottomRef])

  const jumpToTimelineEntry = useCallback(async (entryId: string): Promise<'scrolled' | 'loaded' | 'not-found'> => {
    const loadedIds = new Set((chatRef.current?.turns ?? []).map(turn => turn.id))
    const index = timelineIndexRef.current
    const plan = planTurnJumpWindow({
      timelineIndex: index,
      targetEntryId: entryId,
      loadedTurnIds: loadedIds,
    })
    if (!plan) return loadedIds.has(entryId) ? 'scrolled' : 'not-found'
    if (plan.action === 'scroll-only') return 'scrolled'

    const gen = ++jumpGenerationRef.current
    setJumpingEntryId(entryId)
    if (stickBottomRef) stickBottomRef.current = false
    failedBeforeCursorRef.current = undefined

    try {
      if (plan.action === 'seek-window') {
        let res = await readTaskPaginated(platform, {
          session: target,
          limit: plan.limit,
          ...(plan.beforeCursor ? { beforeCursor: plan.beforeCursor } : {}),
        })
        if (!aliveRef.current || jumpGenerationRef.current !== gen) return 'not-found'
        if (!res.ok || !same(target, res.value.ref)) {
          if (!res.ok) showError(diagnostic(Error(res.error.code), t))
          return 'not-found'
        }

        // If huge turns triggered the RPC byte cap before reaching the target turn, issue one
        // direct seek anchored right after the target turn so it is guaranteed to be included.
        if (
          !res.value.turns.some(turn => turn.id === entryId)
          && plan.directBeforeCursor
          && plan.directBeforeCursor !== plan.beforeCursor
        ) {
          const directRes = await readTaskPaginated(platform, {
            session: target,
            limit: 12,
            beforeCursor: plan.directBeforeCursor,
          })
          if (!aliveRef.current || jumpGenerationRef.current !== gen) return 'not-found'
          if (directRes.ok && same(target, directRes.value.ref)) {
            res = directRes
          }
        }

        const fetchedTurns = res.value.turns
        cacheCompletedTurns(sessionKey, fetchedTurns)
        const activeIndex = index ?? res.value.timelineIndex
        const latest = latestWindowRef.current
        const latestFirstId = latest?.turns[0]?.id
        const overlapsLatest = Boolean(latestFirstId && fetchedTurns.some(turn => turn.id === latestFirstId))
        const range = resolveLoadedTurnIndexRange(activeIndex, fetchedTurns)
        const total = activeIndex?.turns.length ?? 0
        const touchesLatest = !plan.beforeCursor
          || overlapsLatest
          || (range !== undefined && total > 0 && range.endPos >= total - 1)

        const finalTurns = touchesLatest && latest
          ? mergePaginatedTurns(fetchedTurns, latest.turns)
          : fetchedTurns
        const detached = !touchesLatest
        hasNewerRef.current = detached
        loadedEndPosRef.current = detached ? range?.endPos : undefined
        hasOlderRef.current = res.value.hasOlderTurns
        beforeCursorRef.current = res.value.hasOlderTurns ? res.value.nextBeforeCursor : undefined
        prependedTurnsRef.current = detached
          ? []
          : finalTurns.length > CHAT_TURNS_PAGE_LIMIT
          ? finalTurns.slice(0, -CHAT_TURNS_PAGE_LIMIT)
          : []

        const preservedJumpContextSources = pickPreservedContextSources(latest, res.value)
        const updated: PaginatedSessionProjection = {
          ...(latest ?? res.value),
          turns: finalTurns,
          hasOlderTurns: hasOlderRef.current,
          ...(beforeCursorRef.current ? { nextBeforeCursor: beforeCursorRef.current } : {}),
          ...(activeIndex ? { timelineIndex: activeIndex, totalTurnCount: activeIndex.totalTurns } : {}),
          ...(preservedJumpContextSources ? { contextSources: preservedJumpContextSources } : {}),
        }
        chatRef.current = updated
        setHasOlderTurns(hasOlderRef.current)
        setHasNewerTurns(detached)
        if (updated.totalTurnCount !== undefined) setTotalTurnCount(updated.totalTurnCount)
        showChat(updated)
        return finalTurns.some(turn => turn.id === entryId) ? 'loaded' : 'not-found'
      }

      // Fallback when Host index entries omit seek cursors: bounded older-page fetch.
      let pages = 0
      while (
        aliveRef.current
        && jumpGenerationRef.current === gen
        && hasOlderRef.current
        && beforeCursorRef.current
        && pages < MAX_FALLBACK_JUMP_PAGES
      ) {
        pages += 1
        const outcome = await fetchOlderPage({
          cursor: beforeCursorRef.current,
          limit: CHAT_TURNS_PAGE_LIMIT,
          silent: true,
        })
        if (!outcome.ok || outcome.addedCount <= 0) break
        if (chatRef.current?.turns.some(turn => turn.id === entryId)) {
          return 'loaded'
        }
      }
      return chatRef.current?.turns.some(turn => turn.id === entryId) ? 'loaded' : 'not-found'
    } catch (err) {
      if (aliveRef.current && jumpGenerationRef.current === gen) {
        showError(diagnostic(err, t))
      }
      return 'not-found'
    } finally {
      if (aliveRef.current && jumpGenerationRef.current === gen) {
        setJumpingEntryId(undefined)
      }
    }
  }, [platform, target, stickBottomRef, t])

  const fetchContextTurn = useCallback(async (turnId: string): Promise<'cached' | 'loaded' | 'not-found' | 'error'> => {
    if (!turnId) return 'not-found'
    if (chatRef.current?.turns.some(turn => turn.id === turnId) || getCachedCompletedTurn(sessionKey, turnId)) {
      return 'cached'
    }
    const index = timelineIndexRef.current
    if (!index || index.turns.length === 0) return 'not-found'
    const pos = index.turns.findIndex(entry => entry.turnId === turnId || `indexed-turn-${entry.index}` === turnId)
    if (pos < 0) return 'not-found'
    const nextEntry = pos + 1 < index.turns.length ? index.turns[pos + 1] : undefined
    const windowAfterEntry = pos + 4 < index.turns.length ? index.turns[pos + 4] : undefined
    const beforeCursor = windowAfterEntry?.cursor ?? nextEntry?.cursor
    const reachesEnd = pos + 1 >= index.turns.length
    if (!beforeCursor && !reachesEnd) return 'not-found'

    try {
      let res = await readTaskPaginated(platform, {
        session: target,
        limit: 12,
        ...(beforeCursor ? { beforeCursor } : {}),
      })
      if (!aliveRef.current) return 'not-found'
      if (!res.ok || !same(target, res.value.ref)) return 'error'
      cacheCompletedTurns(sessionKey, res.value.turns)
      if (res.value.turns.some(turn => turn.id === turnId)) return 'loaded'
      if (nextEntry?.cursor && nextEntry.cursor !== beforeCursor) {
        const directRes = await readTaskPaginated(platform, {
          session: target,
          limit: 6,
          beforeCursor: nextEntry.cursor,
        })
        if (!aliveRef.current) return 'not-found'
        if (!directRes.ok || !same(target, directRes.value.ref)) return 'error'
        cacheCompletedTurns(sessionKey, directRes.value.turns)
        return directRes.value.turns.some(turn => turn.id === turnId) ? 'loaded' : 'not-found'
      }
      return 'not-found'
    } catch {
      return 'error'
    }
  }, [platform, target, sessionKey])

  return {
    chat,
    timelineIndex,
    hasFullTimelineIndex: Boolean(timelineIndex && timelineIndex.turns.length > 0),
    hasOlderTurns,
    hasNewerTurns,
    totalTurnCount,
    loadingOlder,
    loadingNewer,
    jumpingEntryId,
    beginReadTicket: () => readGateRef.current.beginRead(),
    acceptRead,
    read,
    loadOlderTurns,
    loadNewerTurns,
    jumpToTimelineEntry,
    fetchContextTurn,
    returnToLatestWindow,
    clearFailedOlderCursor: () => {
      failedBeforeCursorRef.current = undefined
    },
  }
}

export function useChatPaneMount(input: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly target: Ref
  readonly initialDraft?: Draft
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly aliveRef: { current: boolean }
  readonly setBook: (book: Notebook) => void
  readonly setDraft: (draft: Draft) => void
  readonly loadAnnotationsFromBook: (book: Notebook) => void
  readonly loadQuotesFromBook: (book: Notebook) => { readonly hydratedDraftText?: string }
  readonly loadTargetStateFromBook: (book: Notebook) => void
  readonly read: () => Promise<CordisXSessionProjection>
  readonly markInitialReadOk: () => void
  readonly onReadSucceeded?: () => void
  readonly onReadFailed?: (error: unknown) => void
  readonly showError: (message: string) => void
  readonly sync: () => void
}): void {
  const inputRef = useRef(input)
  inputRef.current = input
  useEffect(() => {
    let current = true
    inputRef.current.aliveRef.current = true
    void (async () => {
      const cfg = inputRef.current
      const readPromise = cfg.read()
      readPromise.catch(() => undefined)
      const b = await Notebook.open(cfg.documents, cfg.target)
      if (!current) return
      if (cfg.initialDraft && b.revision === 0) {
        await b.change(d => {
          d.draft = cfg.initialDraft!
        })
      }
      if (!current) return
      await reconcileStaleBookDraftFromOptimisticSends(b, key(cfg.target))
      if (!current) return
      cfg.setBook(b)
      cfg.setDraft(b.data.draft)
      cfg.loadAnnotationsFromBook(b)
      const { hydratedDraftText } = cfg.loadQuotesFromBook(b)
      if (hydratedDraftText !== undefined) cfg.setDraft({ ...b.data.draft, text: hydratedDraftText })
      cfg.loadTargetStateFromBook(b)
      const c = await readPromise
      if (current) {
        inputRef.current.markInitialReadOk()
        inputRef.current.onReadSucceeded?.()
        await observe(b, c)
      }
      if (current) {
        const latest = inputRef.current
        await reconcilePendingContinuationOnMount({
          platform: latest.platform,
          documents: latest.documents,
          sourceBook: b,
          runtimeTargets: latest.runtimeTargets,
          t: latest.t,
          live: () => current && latest.aliveRef.current,
          setDraft: latest.setDraft,
          showError: latest.showError,
        })
      }
      inputRef.current.sync()
    })().catch(e => {
      if (current) {
        inputRef.current.onReadFailed?.(e)
        inputRef.current.showError(diagnostic(e, inputRef.current.t))
      }
    })
    return () => {
      current = false
      inputRef.current.aliveRef.current = false
    }
  }, [])
}
