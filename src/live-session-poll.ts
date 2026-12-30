import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { ProjectedReadGate } from './archived-sessions.js'
import { readInBackground } from './background-read.js'
import type { InitialLiveTurnHandoff } from './chat-pane-types.js'
import { type Copy, diagnostic } from './locales.js'
import { type PaginatedSessionProjection, readTaskPaginated } from './native-session-metadata.js'
import type { SessionActions } from './session-actions.js'
import { CHAT_TURNS_PAGE_LIMIT } from './session-cache.js'
import { isSessionProjectionRunning } from './session-status.js'
import { dispatch, type Draft, nextQueued, type Notebook, observe, type Ref, same } from './session.js'
import {
  applyOptimisticPendingTurn,
  buildOptimisticPendingTurn,
  isOptimisticTurnReconciled,
  type OptimisticPendingTurn,
} from './turn-reconciliation.js'

export const INITIAL_READBACK_POLL_MS = 850
export const ACTIVE_TURN_POLL_MS = 1500
export const IDLE_POLL_MS = 10_000
export const STREAM_SILENCE_FALLBACK_MS = 6_000

const AUTH_DENIED_CODES = new Set(['permission-denied', 'permission-undeclared', 'permission-scope-denied'])

export function isStreamActivelyFlowing(input: {
  readonly streamConnected: boolean
  readonly lastStreamEventAt?: number
  readonly now?: number
  readonly silenceWindowMs?: number
}): boolean {
  if (!input.streamConnected) return false
  const lastEventAt = input.lastStreamEventAt
  if (typeof lastEventAt !== 'number' || !Number.isFinite(lastEventAt) || lastEventAt <= 0) {
    return false
  }
  const windowMs = input.silenceWindowMs ?? STREAM_SILENCE_FALLBACK_MS
  if (windowMs <= 0) return false
  const now = input.now ?? Date.now()
  return now - lastEventAt < windowMs
}

export type PollSessionOnceOutcome =
  | { readonly status: 'read'; readonly chat: CordisXSessionProjection; readonly usedFallback: boolean }
  | { readonly status: 'unauthorized'; readonly stopFallback?: boolean }
  | { readonly status: 'unsupported' }
  | { readonly status: 'error'; readonly code: string; readonly stopFallback?: boolean }

export type LivePollFailureHandling = {
  readonly stopPolling: boolean
  readonly disableFallback: boolean
  readonly errorMessage?: string
}

function isDocumentForeground(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit
  return typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
}

export function resolveLivePollFailure(input: {
  readonly result: Exclude<PollSessionOnceOutcome, { readonly status: 'read' }>
  readonly running: boolean
  readonly foreground: boolean
  readonly t: Copy
}): LivePollFailureHandling {
  const { result, running, foreground, t } = input
  if (result.status === 'error') {
    return {
      stopPolling: true,
      disableFallback: false,
      ...(running ? { errorMessage: diagnostic(Error(result.code), t) } : {}),
    }
  }
  if (result.status === 'unauthorized' && result.stopFallback) {
    return {
      stopPolling: true,
      disableFallback: true,
      ...(running ? { errorMessage: diagnostic(Error('permission-denied'), t) } : {}),
    }
  }
  // Background-read unauthorized/unsupported without a denied `tasks.read` fallback:
  // If hidden mid-flight, stay paused to resume when visible; otherwise stop quietly
  // without displaying internal background-read jargon banners.
  return {
    stopPolling: foreground,
    disableFallback: false,
  }
}

export function resolveLivePollIntervalMs(input: {
  readonly running: boolean
  readonly awaitingInitialTurnReadback: boolean
}): number {
  if (input.running && input.awaitingInitialTurnReadback) return INITIAL_READBACK_POLL_MS
  if (input.running) return ACTIVE_TURN_POLL_MS
  return IDLE_POLL_MS
}

/**
 * Poll a session once:
 * - Always attempts non-prompting `readInBackground` (`readIfAuthorized`) first.
 * - Whenever initial session `tasks.read` already succeeded in this view
 *   (`allowAuthorizedReadFallback === true`) and the tab is in the foreground
 *   (`document.visibilityState !== 'hidden'`), falls back to `readTaskPaginated` (`tasks.read`)
 *   if `readIfAuthorized` returns `unauthorized`/`unsupported` (both during active runs —
 *   including sessions started externally from Desktop/CLI — and on idle ticks).
 * - Stops immediately (`stopFallback: true`) if `tasks.read` itself denies permission so a
 *   poll loop can never prompt repeatedly.
 */
export async function pollSessionOnce(input: {
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly running: boolean
  readonly allowAuthorizedReadFallback: boolean
  readonly foreground?: boolean
  readonly readBackgroundFn?: typeof readInBackground
  readonly readPaginatedFn?: typeof readTaskPaginated
}): Promise<PollSessionOnceOutcome> {
  const readBackgroundFn = input.readBackgroundFn ?? readInBackground
  const readPaginatedFn = input.readPaginatedFn ?? readTaskPaginated

  const bg = await readBackgroundFn(input.platform, input.target)
  if (bg.status === 'read') {
    return { status: 'read', chat: bg.chat, usedFallback: false }
  }
  if (
    (bg.status === 'unauthorized' || bg.status === 'unsupported')
    && input.allowAuthorizedReadFallback
    && isDocumentForeground(input.foreground)
  ) {
    const fallback = await readPaginatedFn(input.platform, {
      session: input.target,
      limit: CHAT_TURNS_PAGE_LIMIT,
    })
    if (fallback.ok) {
      return { status: 'read', chat: fallback.value, usedFallback: true }
    }
    if (AUTH_DENIED_CODES.has(fallback.error.code)) {
      return { status: 'unauthorized', stopFallback: true }
    }
    return { status: 'error', code: fallback.error.code, stopFallback: false }
  }
  return bg
}

export function useLiveSessionPoll(input: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly book: Notebook | undefined
  readonly chat: CordisXSessionProjection | undefined
  readonly running: boolean
  readonly awaitingInitialTurnReadback: boolean
  readonly allowAuthorizedReadFallback: boolean
  readonly streamConnected?: boolean
  readonly streamActive?: boolean
  readonly lastStreamEventAtRef?: RefObject<number>
  readonly streamSilenceFallbackMs?: number
  readonly now?: () => number
  readonly actionsRef: RefObject<SessionActions>
  readonly aliveRef: RefObject<boolean>
  readonly beginReadTicket: () => ReturnType<ProjectedReadGate['beginRead']>
  readonly acceptRead: (
    projected: CordisXSessionProjection,
    ticket: ReturnType<ProjectedReadGate['beginRead']>,
  ) => boolean
  readonly onReadSucceeded?: (chat: CordisXSessionProjection) => void
  readonly prepareQueuedSend?: (
    chat: CordisXSessionProjection,
    draft: Draft,
  ) => Promise<CordisXSessionProjection>
  readonly showError: (message: string) => void
  readonly sync: () => void
}) {
  const {
    t,
    platform,
    target,
    book,
    chat,
    running,
    awaitingInitialTurnReadback,
    allowAuthorizedReadFallback,
    streamConnected = false,
    streamActive,
    lastStreamEventAtRef,
    streamSilenceFallbackMs = STREAM_SILENCE_FALLBACK_MS,
    now = Date.now,
    actionsRef,
    aliveRef,
    beginReadTicket,
    acceptRead,
    onReadSucceeded,
    prepareQueuedSend,
    showError,
    sync,
  } = input
  const fallbackDisabledRef = useRef(false)
  const callbacksRef = useRef({
    beginReadTicket,
    acceptRead,
    onReadSucceeded,
    prepareQueuedSend,
    showError,
    sync,
    now,
  })
  callbacksRef.current = {
    beginReadTicket,
    acceptRead,
    onReadSucceeded,
    prepareQueuedSend,
    showError,
    sync,
    now,
  }
  const streamFlowing = streamConnected && (
    streamActive !== undefined
      ? streamActive
      : isStreamActivelyFlowing({
        streamConnected,
        lastStreamEventAt: lastStreamEventAtRef?.current,
        now: now(),
        silenceWindowMs: streamSilenceFallbackMs,
      })
  )

  useEffect(() => {
    fallbackDisabledRef.current = false
  }, [target.providerId, target.remoteSessionId])

  useEffect(() => {
    if (streamFlowing || !book || (!chat && !awaitingInitialTurnReadback)) return
    let ended = false
    let stopped = false
    const tick = async () => {
      if (ended || stopped || !aliveRef.current || document.visibilityState === 'hidden') return
      if (
        streamConnected
        && isStreamActivelyFlowing({
          streamConnected,
          lastStreamEventAt: lastStreamEventAtRef?.current,
          now: callbacksRef.current.now(),
          silenceWindowMs: streamSilenceFallbackMs,
        })
      ) {
        return
      }
      try {
        const ticket = callbacksRef.current.beginReadTicket()
        const result = await pollSessionOnce({
          platform,
          target,
          running,
          allowAuthorizedReadFallback: allowAuthorizedReadFallback && !fallbackDisabledRef.current,
        })
        if (result.status !== 'read') {
          const failure = resolveLivePollFailure({
            result,
            running,
            foreground: isDocumentForeground(),
            t,
          })
          if (failure.disableFallback) {
            fallbackDisabledRef.current = true
          }
          if (failure.stopPolling) {
            stopped = true
            clearInterval(poll)
          }
          if (failure.errorMessage && aliveRef.current) {
            callbacksRef.current.showError(failure.errorMessage)
          }
          return
        }
        const c = result.chat
        if (!same(target, c.ref)) throw Error('wrong.ref')
        if (ended || !aliveRef.current) return
        if (!callbacksRef.current.acceptRead(c, ticket)) return
        await observe(book, c)
        callbacksRef.current.onReadSucceeded?.(c)
        const queued = nextQueued(book, c)
        if (queued && !ended && aliveRef.current && !actionsRef.current.pending) {
          const prepared = callbacksRef.current.prepareQueuedSend
            ? await callbacksRef.current.prepareQueuedSend(c, queued.draft)
            : c
          if (!ended && aliveRef.current) {
            await dispatch(platform, book, prepared, queued.draft, 'send', queued, () => aliveRef.current)
          }
        }
        callbacksRef.current.sync()
      } catch (e) {
        if (aliveRef.current) {
          stopped = true
          callbacksRef.current.showError(diagnostic(e, t))
          clearInterval(poll)
        }
      }
    }
    const intervalMs = resolveLivePollIntervalMs({ running, awaitingInitialTurnReadback })
    const poll = setInterval(() => {
      if (!stopped) void actionsRef.current.refresh(tick)
    }, intervalMs)
    const visible = () => {
      if (!stopped && document.visibilityState === 'visible') void actionsRef.current.refresh(tick)
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      ended = true
      clearInterval(poll)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [
    book,
    chat?.ref.remoteSessionId,
    chat?.turns.at(-1)?.state,
    book?.data.receipt?.state,
    book?.data.queue.length,
    running,
    awaitingInitialTurnReadback,
    allowAuthorizedReadFallback,
    streamConnected,
    streamFlowing,
    streamSilenceFallbackMs,
  ])
}

export type UseLiveSessionTurnInput = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly book: Notebook | undefined
  readonly chat: PaginatedSessionProjection | undefined
  readonly initialLiveTurn?: InitialLiveTurnHandoff
  readonly suppressTrailingPendingTurn?: boolean
  readonly streamConnected?: boolean
  readonly streamActive?: boolean
  readonly lastStreamEventAtRef?: RefObject<number>
  readonly streamSilenceFallbackMs?: number
  readonly now?: () => number
  readonly streamedChat?: PaginatedSessionProjection
  readonly actionsRef: RefObject<SessionActions>
  readonly aliveRef: RefObject<boolean>
  readonly beginReadTicket: () => ReturnType<ProjectedReadGate['beginRead']>
  readonly acceptRead: (
    projected: CordisXSessionProjection,
    ticket: ReturnType<ProjectedReadGate['beginRead']>,
  ) => boolean
  readonly onReadSucceeded?: (chat: CordisXSessionProjection) => void
  readonly prepareQueuedSend?: (
    chat: CordisXSessionProjection,
    draft: Draft,
  ) => Promise<CordisXSessionProjection>
  readonly showError: (message: string | ((prev: string) => string)) => void
  readonly sync: () => void
}

function projectDisplayedChatWithStream<T extends CordisXSessionProjection>(
  base: T | undefined,
  pending: OptimisticPendingTurn | undefined,
  fallbackProjection?: T,
  suppressTrailingPendingTurn = false,
): T | undefined {
  const resolvedBase = base ?? fallbackProjection
  if (!resolvedBase || !pending) return resolvedBase
  const optimistic = buildOptimisticPendingTurn(pending)
  const optimisticUser = optimistic.items[0]
  if (!optimisticUser) return resolvedBase

  const matchedTurnIdx = pending.turnId
    ? resolvedBase.turns.findIndex(turn => turn.id === pending.turnId)
    : -1
  if (matchedTurnIdx !== -1) {
    const matched = resolvedBase.turns[matchedTurnIdx]!
    if (matched.items.some(item => item.kind === 'user-message')) return resolvedBase
    const nextTurns = [...resolvedBase.turns]
    nextTurns[matchedTurnIdx] = {
      ...matched,
      items: [optimisticUser, ...matched.items],
    }
    return { ...resolvedBase, turns: nextTurns }
  }

  const lastIdx = resolvedBase.turns.length - 1
  const lastTurn = lastIdx >= 0 ? resolvedBase.turns[lastIdx] : undefined
  if (
    lastTurn
    && lastTurn.state === 'in-progress'
    && lastTurn.id.startsWith('stream-turn:')
    && !lastTurn.items.some(item => item.kind === 'user-message')
  ) {
    const nextTurns = [...resolvedBase.turns]
    nextTurns[lastIdx] = {
      ...lastTurn,
      items: [optimisticUser, ...lastTurn.items],
    }
    return { ...resolvedBase, turns: nextTurns }
  }

  if (suppressTrailingPendingTurn) return resolvedBase
  return applyOptimisticPendingTurn(resolvedBase, pending)
}

/** Combine optimistic turn display, reconciliation, and foreground live polling in one hook. */
export function useLiveSessionTurn(input: UseLiveSessionTurnInput) {
  const {
    t,
    platform,
    target,
    book,
    chat,
    initialLiveTurn,
    suppressTrailingPendingTurn = false,
    streamConnected = false,
    streamActive,
    lastStreamEventAtRef,
    streamSilenceFallbackMs,
    now,
    streamedChat,
    actionsRef,
    aliveRef,
    showError,
    sync,
  } = input
  const isFreshLiveTurn = Boolean(initialLiveTurn && Date.now() - initialLiveTurn.createdAt < 120_000)
  const [initialReadOk, setInitialReadOk] = useState<boolean>(() =>
    Boolean(isFreshLiveTurn && initialLiveTurn?.initialProjection)
  )
  const [localPendingTurn, setLocalPendingTurn] = useState<OptimisticPendingTurn | undefined>(() =>
    isFreshLiveTurn && initialLiveTurn?.draft
      ? {
        ...(initialLiveTurn.turnId ? { turnId: initialLiveTurn.turnId } : {}),
        draft: initialLiveTurn.draft,
        baselineTurnCount: initialLiveTurn.baselineTurnCount,
        createdAt: initialLiveTurn.createdAt,
      }
      : undefined
  )

  const receiptPendingTurn = useMemo<OptimisticPendingTurn | undefined>(() => {
    const r = book?.data.receipt
    if (!r || r.state !== 'accepted' || r.action !== 'send' || !r.draft.text.trim()) return undefined
    return {
      ...(r.turn ? { turnId: r.turn } : {}),
      ...(r.inputId ? { inputId: r.inputId } : {}),
      draft: r.draft,
      baselineTurnCount: r.previousTurns?.length ?? 0,
    }
  }, [book?.data.receipt])

  const effectivePendingTurn = useMemo<OptimisticPendingTurn | undefined>(() => {
    const candidate = receiptPendingTurn ?? localPendingTurn
    if (!candidate) return undefined
    if (chat && isOptimisticTurnReconciled(chat.turns, candidate)) return undefined
    return candidate
  }, [receiptPendingTurn, localPendingTurn, chat])

  useEffect(() => {
    if (localPendingTurn && chat && isOptimisticTurnReconciled(chat.turns, localPendingTurn)) {
      setLocalPendingTurn(undefined)
    }
  }, [chat, localPendingTurn])

  const effectiveBaseChat = streamedChat ?? chat
  const fallbackProjection = initialLiveTurn?.initialProjection as PaginatedSessionProjection | undefined
  const displayedChat = useMemo(
    () =>
      projectDisplayedChatWithStream(
        effectiveBaseChat,
        effectivePendingTurn,
        fallbackProjection,
        suppressTrailingPendingTurn,
      ),
    [effectiveBaseChat, effectivePendingTurn, fallbackProjection, suppressTrailingPendingTurn],
  )

  const pollRunning = !!(effectiveBaseChat && isSessionProjectionRunning(effectiveBaseChat))
    || (book?.data.receipt?.state === 'accepted' && !book.data.receipt.turnOutcome)
    || (book?.data.queue.length ?? 0) > 0
    || Boolean(effectivePendingTurn)
  const awaitingInitialTurnReadback = Boolean(effectivePendingTurn)
    || (book?.data.receipt?.state === 'accepted' && !book.data.receipt.turnOutcome
      && (!effectiveBaseChat || effectiveBaseChat.turns.length === 0))

  useLiveSessionPoll({
    t,
    platform,
    target,
    book,
    chat,
    running: pollRunning,
    awaitingInitialTurnReadback,
    allowAuthorizedReadFallback: initialReadOk,
    streamConnected,
    streamActive,
    lastStreamEventAtRef,
    streamSilenceFallbackMs,
    now,
    actionsRef,
    aliveRef,
    beginReadTicket: input.beginReadTicket,
    acceptRead: input.acceptRead,
    onReadSucceeded: c => {
      const reconciledLocal = !localPendingTurn || isOptimisticTurnReconciled(c.turns, localPendingTurn)
      if (localPendingTurn && reconciledLocal) setLocalPendingTurn(undefined)
      input.onReadSucceeded?.(c)
    },
    prepareQueuedSend: input.prepareQueuedSend,
    showError: msg => showError(msg),
    sync,
  })

  return {
    displayedChat,
    markInitialReadOk: () => setInitialReadOk(true),
    markSubmittedTurn: (submitted: {
      readonly mode: 'send' | 'steer' | 'queue'
      readonly turnId?: string
      readonly inputId?: string
      readonly draft: Draft
      readonly baselineTurnCount: number
    }) => {
      if (submitted.mode === 'send') {
        setLocalPendingTurn({
          ...(submitted.turnId ? { turnId: submitted.turnId } : {}),
          ...(submitted.inputId ? { inputId: submitted.inputId } : {}),
          draft: submitted.draft,
          baselineTurnCount: submitted.baselineTurnCount,
          createdAt: Date.now(),
        })
      }
    },
  }
}
