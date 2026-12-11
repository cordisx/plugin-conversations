import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import {
  type ArchivedMutationTracker,
  createProjectedReadGate,
  type ProjectedReadGate,
  type ReconcileSnapshotToken,
} from './archived-sessions.js'
import {
  type BackfillPageOutcome,
  backfillRecentHistoryTurns,
  RECENT_TIMELINE_TURN_TARGET,
} from './chat-history-backfill.js'
import { reconcilePendingContinuationOnMount } from './chat-composer-controls.js'
import { type Copy, diagnostic } from './locales.js'
import { type PaginatedSessionProjection, readTaskPaginated } from './native-session-metadata.js'
import type { RuntimeTarget } from './runtime-targets.js'
import {
  CHAT_TURNS_PAGE_LIMIT,
  mergePaginatedTurns,
  readCachedSessionProjection,
  writeCachedSessionProjection,
} from './session-cache.js'
import { type Draft, key, Notebook, observe, type Ref, same } from './session.js'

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
  updateSummary,
  showError,
}: Params) {
  const sessionKey = key(target)
  const initialCached = readCachedSessionProjection(hostId, target)
  const [chat, showChat] = useState<PaginatedSessionProjection | undefined>(() => initialCached)
  const [hasOlderTurns, setHasOlderTurns] = useState<boolean>(() => initialCached?.hasOlderTurns === true)
  const [beforeCursor, setBeforeCursor] = useState<string | undefined>(() => initialCached?.nextBeforeCursor)
  const [totalTurnCount, setTotalTurnCount] = useState<number | undefined>(() => initialCached?.totalTurnCount)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [backfilling, setBackfilling] = useState(false)

  const archiveGuardRef = useRef(archiveGuard)
  archiveGuardRef.current = archiveGuard
  const readGateRef = useRef<ProjectedReadGate>(createProjectedReadGate(() => archiveGuardRef.current))
  const chatRef = useRef<PaginatedSessionProjection | undefined>(initialCached)
  const prependedTurnsRef = useRef<readonly CordisXTurnProjection[]>(
    initialCached && initialCached.turns.length > CHAT_TURNS_PAGE_LIMIT
      ? initialCached.turns.slice(0, -CHAT_TURNS_PAGE_LIMIT)
      : [],
  )
  const beforeCursorRef = useRef<string | undefined>(initialCached?.nextBeforeCursor)
  const hasOlderRef = useRef<boolean>(initialCached?.hasOlderTurns === true)
  const loadingOlderRef = useRef(false)
  const backfillingRef = useRef(false)
  const backfillGenerationRef = useRef(0)
  const backfillStartedForKeyRef = useRef<string | undefined>(undefined)
  const failedBeforeCursorRef = useRef<string | undefined>(undefined)
  const pendingScrollRestoreRef = useRef<{ readonly prevHeight: number; readonly prevTop: number } | undefined>(
    undefined,
  )

  useLayoutEffect(() => () => {
    backfillGenerationRef.current += 1
    backfillingRef.current = false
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
    const delta = el.scrollHeight - restore.prevHeight
    if (delta !== 0) {
      el.scrollTop = Math.max(0, restore.prevTop + delta)
    }
  }, [chat?.turns.length, loadingOlder])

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
      chatRef.current = merged
      beforeCursorRef.current = merged.nextBeforeCursor
      hasOlderRef.current = merged.hasOlderTurns
      onObserveAccepted(merged)
      showChat(merged)
      setHasOlderTurns(merged.hasOlderTurns)
      setBeforeCursor(merged.nextBeforeCursor)
      if (merged.totalTurnCount !== undefined) setTotalTurnCount(merged.totalTurnCount)
      writeCachedSessionProjection(hostId, merged)
      updateSummary(merged, token)
    })

  const fetchOlderPage = async (input: {
    readonly cursor: string
    readonly limit: number
    readonly mode: 'scroll' | 'backfill'
    readonly generation?: number
  }): Promise<BackfillPageOutcome> => {
    if (loadingOlderRef.current) return { ok: false, reason: 'busy' }
    const isBackfill = input.mode === 'backfill'
    const isStaleBackfill = () => isBackfill && input.generation !== backfillGenerationRef.current
    if (!aliveRef.current || isStaleBackfill()) return { ok: false, reason: 'cancelled' }
    if (!hasOlderRef.current || beforeCursorRef.current !== input.cursor) {
      return { ok: false, reason: 'stale-cursor' }
    }
    if (!isBackfill && failedBeforeCursorRef.current === input.cursor) {
      return { ok: false, reason: 'error' }
    }

    loadingOlderRef.current = true
    if (!isBackfill) setLoadingOlder(true)
    try {
      const r = await readTaskPaginated(platform, {
        session: target,
        limit: input.limit,
        beforeCursor: input.cursor,
      })
      if (!aliveRef.current || isStaleBackfill()) return { ok: false, reason: 'cancelled' }
      if (beforeCursorRef.current !== input.cursor) return { ok: false, reason: 'stale-cursor' }
      if (!r.ok) {
        if (!isBackfill) {
          failedBeforeCursorRef.current = input.cursor
          showError(diagnostic(Error(r.error.code), t))
        }
        return { ok: false, reason: 'error' }
      }
      if (!same(target, r.value.ref)) {
        if (!isBackfill) {
          failedBeforeCursorRef.current = input.cursor
          showError(t('wrong.ref'))
        }
        return { ok: false, reason: 'error' }
      }

      failedBeforeCursorRef.current = undefined
      prependedTurnsRef.current = mergePaginatedTurns(r.value.turns, prependedTurnsRef.current)
      const prevBase = chatRef.current
      const prevCount = prevBase?.turns.length ?? 0
      const prevPendingQuestions = prevBase ? Reflect.get(prevBase, 'pendingQuestions') : undefined
      const previewMergedTurns = prevBase
        ? mergePaginatedTurns(
          r.value.turns,
          prevBase.turns,
          Array.isArray(prevPendingQuestions) ? prevPendingQuestions : undefined,
        )
        : r.value.turns
      const addedCount = Math.max(0, previewMergedTurns.length - prevCount)
      const nextCursor = r.value.nextBeforeCursor
      const cursorAdvanced = Boolean(nextCursor) && nextCursor !== input.cursor
      const nextHasOlder = r.value.hasOlderTurns && cursorAdvanced && r.value.turns.length > 0 && addedCount > 0
      beforeCursorRef.current = nextHasOlder ? nextCursor : undefined
      hasOlderRef.current = nextHasOlder
      const nextCursorSnapshot = beforeCursorRef.current
      const syncUpdated: PaginatedSessionProjection = {
        ...(prevBase ?? r.value),
        turns: previewMergedTurns,
        hasOlderTurns: nextHasOlder,
        ...(nextCursorSnapshot ? { nextBeforeCursor: nextCursorSnapshot } : {}),
        ...(r.value.totalTurnCount !== undefined ? { totalTurnCount: r.value.totalTurnCount } : {}),
      }
      chatRef.current = syncUpdated

      if (addedCount > 0) {
        const liveEl = logRef.current
        pendingScrollRestoreRef.current = pendingScrollRestoreRef.current
          ?? (liveEl ? { prevHeight: liveEl.scrollHeight, prevTop: liveEl.scrollTop } : undefined)
      }

      setBeforeCursor(nextCursorSnapshot)
      setHasOlderTurns(nextHasOlder)
      if (r.value.totalTurnCount !== undefined) setTotalTurnCount(r.value.totalTurnCount)
      showChat(current => {
        const base = current ?? r.value
        const pendingQuestions = Reflect.get(base, 'pendingQuestions')
        const mergedTurns = mergePaginatedTurns(
          r.value.turns,
          base.turns,
          Array.isArray(pendingQuestions) ? pendingQuestions : undefined,
        )
        const updated: PaginatedSessionProjection = {
          ...base,
          turns: mergedTurns,
          hasOlderTurns: nextHasOlder,
          ...(nextCursorSnapshot ? { nextBeforeCursor: nextCursorSnapshot } : {}),
          ...(r.value.totalTurnCount !== undefined ? { totalTurnCount: r.value.totalTurnCount } : {}),
        }
        chatRef.current = updated
        writeCachedSessionProjection(hostId, updated)
        return updated
      })

      return {
        ok: true,
        addedCount,
        totalLoadedCount: previewMergedTurns.length,
        hasOlderTurns: nextHasOlder,
        ...(beforeCursorRef.current ? { nextBeforeCursor: beforeCursorRef.current } : {}),
      }
    } catch (err) {
      if (!isBackfill) {
        failedBeforeCursorRef.current = input.cursor
        if (aliveRef.current) showError(diagnostic(err, t))
      }
      return { ok: false, reason: 'error' }
    } finally {
      loadingOlderRef.current = false
      if (!isBackfill && aliveRef.current) setLoadingOlder(false)
    }
  }

  const startRecentBackfill = async () => {
    const initialCount = chatRef.current?.turns.length ?? 0
    if (
      !aliveRef.current
      || backfillingRef.current
      || !hasOlderRef.current
      || !beforeCursorRef.current
      || initialCount >= RECENT_TIMELINE_TURN_TARGET
    ) {
      return
    }
    const generation = ++backfillGenerationRef.current
    backfillingRef.current = true
    setBackfilling(true)
    try {
      await backfillRecentHistoryTurns({
        initialTurnCount: initialCount,
        initialHasOlder: hasOlderRef.current,
        initialBeforeCursor: beforeCursorRef.current,
        targetTurnCount: RECENT_TIMELINE_TURN_TARGET,
        pageLimit: CHAT_TURNS_PAGE_LIMIT,
        isCancelled: () => !aliveRef.current || backfillGenerationRef.current !== generation,
        fetchOlderPage: (cursor, limit) =>
          fetchOlderPage({
            cursor,
            limit,
            mode: 'backfill',
            generation,
          }),
      })
    } finally {
      if (backfillGenerationRef.current === generation) {
        backfillingRef.current = false
        if (aliveRef.current) {
          setBackfilling(false)
          setLoadingOlder(false)
        }
      }
    }
  }

  const read = async (): Promise<CordisXSessionProjection> => {
    const ticket = readGateRef.current.beginRead()
    const r = await readTaskPaginated(platform, {
      session: target,
      limit: CHAT_TURNS_PAGE_LIMIT,
    })
    if (!r.ok) throw Error(r.error.code)
    if (!same(target, r.value.ref)) throw Error('wrong.ref')
    if (aliveRef.current) {
      const accepted = acceptRead(r.value, ticket)
      if (accepted && backfillStartedForKeyRef.current !== sessionKey) {
        backfillStartedForKeyRef.current = sessionKey
        void startRecentBackfill()
      }
    }
    return r.value
  }

  const loadOlderTurns = async () => {
    if (loadingOlderRef.current) {
      if (backfillingRef.current && aliveRef.current) setLoadingOlder(true)
      return
    }
    if (
      pendingScrollRestoreRef.current
      || !hasOlderRef.current
      || !beforeCursorRef.current
      || failedBeforeCursorRef.current === beforeCursorRef.current
    ) {
      return
    }
    await fetchOlderPage({
      cursor: beforeCursorRef.current,
      limit: CHAT_TURNS_PAGE_LIMIT,
      mode: 'scroll',
    })
  }

  return {
    chat,
    hasOlderTurns,
    totalTurnCount,
    loadingOlder,
    backfilling,
    beginReadTicket: () => readGateRef.current.beginRead(),
    acceptRead,
    read,
    loadOlderTurns,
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
      const b = await Notebook.open(cfg.documents, cfg.target)
      if (!current) return
      if (cfg.initialDraft && b.revision === 0) {
        await b.change(d => {
          d.draft = cfg.initialDraft!
        })
      }
      if (!current) return
      cfg.setBook(b)
      cfg.setDraft(b.data.draft)
      cfg.loadAnnotationsFromBook(b)
      const { hydratedDraftText } = cfg.loadQuotesFromBook(b)
      if (hydratedDraftText !== undefined) cfg.setDraft({ ...b.data.draft, text: hydratedDraftText })
      cfg.loadTargetStateFromBook(b)
      const c = await cfg.read()
      if (current) {
        inputRef.current.markInitialReadOk()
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
      if (current) inputRef.current.showError(diagnostic(e, inputRef.current.t))
    })
    return () => {
      current = false
      inputRef.current.aliveRef.current = false
    }
  }, [])
}
