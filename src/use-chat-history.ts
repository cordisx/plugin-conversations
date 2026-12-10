import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import {
  type ArchivedMutationTracker,
  createProjectedReadGate,
  type ProjectedReadGate,
  type ReconcileSnapshotToken,
} from './archived-sessions.js'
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
import { type Draft, Notebook, observe, type Ref, same } from './session.js'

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
  const failedBeforeCursorRef = useRef<string | undefined>(undefined)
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
    if (delta !== 0) {
      el.scrollTop = Math.max(0, restore.prevTop + delta)
    }
  }, [chat?.turns.length, loadingOlder])

  const mergeWithPrepended = (incoming: CordisXSessionProjection): PaginatedSessionProjection => {
    const record = incoming as unknown as Partial<PaginatedSessionProjection>
    const pendingQuestions = Reflect.get(incoming, 'pendingQuestions')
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
    if (
      loadingOlderRef.current
      || !hasOlderRef.current
      || !beforeCursorRef.current
      || failedBeforeCursorRef.current === beforeCursorRef.current
    ) {
      return
    }
    const cursorToFetch = beforeCursorRef.current
    loadingOlderRef.current = true
    setLoadingOlder(true)
    try {
      const r = await readTaskPaginated(platform, {
        session: target,
        limit: CHAT_TURNS_PAGE_LIMIT,
        beforeCursor: cursorToFetch,
      })
      if (!aliveRef.current || beforeCursorRef.current !== cursorToFetch) return
      if (!r.ok) {
        failedBeforeCursorRef.current = cursorToFetch
        showError(diagnostic(Error(r.error.code), t))
        return
      }
      if (!same(target, r.value.ref)) {
        failedBeforeCursorRef.current = cursorToFetch
        showError(t('wrong.ref'))
        return
      }
      failedBeforeCursorRef.current = undefined
      prependedTurnsRef.current = mergePaginatedTurns(r.value.turns, prependedTurnsRef.current)
      const nextCursor = r.value.nextBeforeCursor
      const nextHasOlder = r.value.hasOlderTurns && Boolean(nextCursor) && r.value.turns.length > 0
      beforeCursorRef.current = nextCursor
      hasOlderRef.current = nextHasOlder
      const liveEl = logRef.current
      pendingScrollRestoreRef.current = liveEl
        ? { prevHeight: liveEl.scrollHeight, prevTop: liveEl.scrollTop }
        : undefined
      setBeforeCursor(nextCursor)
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
          ...(nextCursor ? { nextBeforeCursor: nextCursor } : {}),
          ...(r.value.totalTurnCount !== undefined ? { totalTurnCount: r.value.totalTurnCount } : {}),
        }
        writeCachedSessionProjection(hostId, updated)
        return updated
      })
    } catch (err) {
      failedBeforeCursorRef.current = cursorToFetch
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
