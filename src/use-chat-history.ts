import type { CordisXPlatform, CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { type RefObject, useLayoutEffect, useRef, useState } from 'cordisx/react'
import {
  type ArchivedMutationTracker,
  createProjectedReadGate,
  type ProjectedReadGate,
  type ReconcileSnapshotToken,
} from './archived-sessions.js'
import { type Copy, diagnostic } from './locales.js'
import { type PaginatedSessionProjection, readTaskPaginated } from './native-session-metadata.js'
import {
  CHAT_TURNS_PAGE_LIMIT,
  mergePaginatedTurns,
  readCachedSessionProjection,
  writeCachedSessionProjection,
} from './session-cache.js'
import { type Ref, same } from './session.js'

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly target: Ref
  readonly archiveGuard?: ArchivedMutationTracker
  readonly logRef: RefObject<HTMLDivElement | null>
  readonly aliveRef: RefObject<boolean>
  readonly onObserveAccepted: (accepted: CordisXSessionProjection) => void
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
  aliveRef,
  onObserveAccepted,
  updateSummary,
  showError,
}: Params) {
  const initialCached = readCachedSessionProjection(hostId, target)
  const [chat, showChat] = useState<PaginatedSessionProjection | undefined>(() => initialCached)
  const [hasOlderTurns, setHasOlderTurns] = useState<boolean>(() => initialCached?.hasOlderTurns === true)
  const [beforeCursor, setBeforeCursor] = useState<string | undefined>(() => initialCached?.nextBeforeCursor)
  const [totalTurnCount, setTotalTurnCount] = useState<number | undefined>(() => initialCached?.totalTurnCount)
  const [loadingOlder, setLoadingOlder] = useState(false)

  const archiveGuardRef = useRef(archiveGuard)
  archiveGuardRef.current = archiveGuard
  const readGateRef = useRef<ProjectedReadGate>(createProjectedReadGate(() => archiveGuardRef.current))
  const prependedTurnsRef = useRef<readonly CordisXTurnProjection[]>([])
  const beforeCursorRef = useRef<string | undefined>(initialCached?.nextBeforeCursor)
  beforeCursorRef.current = beforeCursor
  const hasOlderRef = useRef<boolean>(initialCached?.hasOlderTurns === true)
  hasOlderRef.current = hasOlderTurns
  const loadingOlderRef = useRef(false)
  const pendingScrollRestoreRef = useRef<{ readonly prevHeight: number; readonly prevTop: number } | undefined>(
    undefined,
  )

  useLayoutEffect(() => {
    const restore = pendingScrollRestoreRef.current
    if (!restore) return
    pendingScrollRestoreRef.current = undefined
    const el = logRef.current
    if (!el) return
    const delta = el.scrollHeight - restore.prevHeight
    if (delta > 0) {
      el.scrollTop = restore.prevTop + delta
    }
  }, [chat?.turns.length])

  const mergeWithPrepended = (incoming: CordisXSessionProjection): PaginatedSessionProjection => {
    const record = incoming as unknown as Partial<PaginatedSessionProjection>
    const mergedTurns = mergePaginatedTurns(prependedTurnsRef.current, incoming.turns)
    const effectiveBeforeCursor = prependedTurnsRef.current.length > 0
      ? beforeCursorRef.current
      : record.nextBeforeCursor
    const effectiveHasOlder = prependedTurnsRef.current.length > 0
      ? hasOlderRef.current
      : (record.hasOlderTurns === true || Boolean(record.nextBeforeCursor))
    return {
      ...incoming,
      turns: mergedTurns,
      hasOlderTurns: effectiveHasOlder,
      ...(effectiveBeforeCursor ? { nextBeforeCursor: effectiveBeforeCursor } : {}),
      ...(typeof record.totalTurnCount === 'number' ? { totalTurnCount: record.totalTurnCount } : {}),
      ...(record.historySource ? { historySource: record.historySource } : {}),
    }
  }

  const acceptRead = (
    projected: CordisXSessionProjection,
    ticket: ReturnType<ProjectedReadGate['beginRead']>,
  ): boolean =>
    readGateRef.current.accept(projected, ticket, (accepted, token) => {
      const merged = mergeWithPrepended(accepted)
      onObserveAccepted(merged)
      showChat(merged)
      setHasOlderTurns(merged.hasOlderTurns)
      setBeforeCursor(merged.nextBeforeCursor)
      if (merged.totalTurnCount !== undefined) setTotalTurnCount(merged.totalTurnCount)
      writeCachedSessionProjection(hostId, merged)
      updateSummary(merged, token)
    })

  const read = async (): Promise<CordisXSessionProjection> => {
    const ticket = readGateRef.current.beginRead()
    const r = await readTaskPaginated(platform, {
      session: target,
      limit: CHAT_TURNS_PAGE_LIMIT,
    })
    if (!r.ok) throw Error(r.error.code)
    if (!same(target, r.value.ref)) throw Error('wrong.ref')
    if (aliveRef.current) acceptRead(r.value, ticket)
    return r.value
  }

  const loadOlderTurns = async () => {
    if (loadingOlderRef.current || !hasOlderRef.current || !beforeCursorRef.current) return
    const cursorToFetch = beforeCursorRef.current
    loadingOlderRef.current = true
    setLoadingOlder(true)
    const el = logRef.current
    const scrollSnapshot = el ? { prevHeight: el.scrollHeight, prevTop: el.scrollTop } : undefined
    try {
      const r = await readTaskPaginated(platform, {
        session: target,
        limit: CHAT_TURNS_PAGE_LIMIT,
        beforeCursor: cursorToFetch,
      })
      if (!aliveRef.current || beforeCursorRef.current !== cursorToFetch) return
      if (!r.ok) {
        showError(diagnostic(Error(r.error.code), t))
        return
      }
      if (!same(target, r.value.ref)) {
        showError(t('wrong.ref'))
        return
      }
      prependedTurnsRef.current = mergePaginatedTurns(r.value.turns, prependedTurnsRef.current)
      const nextCursor = r.value.nextBeforeCursor
      const nextHasOlder = r.value.hasOlderTurns && Boolean(nextCursor) && r.value.turns.length > 0
      beforeCursorRef.current = nextCursor
      hasOlderRef.current = nextHasOlder
      setBeforeCursor(nextCursor)
      setHasOlderTurns(nextHasOlder)
      if (r.value.totalTurnCount !== undefined) setTotalTurnCount(r.value.totalTurnCount)
      pendingScrollRestoreRef.current = scrollSnapshot
      showChat(current => {
        const base = current ?? r.value
        const mergedTurns = mergePaginatedTurns(r.value.turns, base.turns)
        const updated: PaginatedSessionProjection = {
          ...base,
          turns: mergedTurns,
          hasOlderTurns: nextHasOlder,
          ...(nextCursor ? { nextBeforeCursor: nextCursor } : {}),
          ...(r.value.totalTurnCount !== undefined ? { totalTurnCount: r.value.totalTurnCount } : {}),
        }
        writeCachedSessionProjection(hostId, updated)
        return updated
      })
    } catch (err) {
      if (aliveRef.current) showError(diagnostic(err, t))
    } finally {
      loadingOlderRef.current = false
      if (aliveRef.current) setLoadingOlder(false)
    }
  }

  return {
    chat,
    hasOlderTurns,
    totalTurnCount,
    loadingOlder,
    beginReadTicket: () => readGateRef.current.beginRead(),
    acceptRead,
    read,
    loadOlderTurns,
  }
}
