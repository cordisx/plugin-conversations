import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'cordisx/react'
import type { ProjectedReadGate } from './archived-sessions.js'
import {
  isStreamActivelyFlowing,
  STREAM_SILENCE_FALLBACK_MS,
  useLiveSessionTurn,
  type UseLiveSessionTurnInput,
} from './live-session-poll.js'
import {
  applySessionsChangedEventToList,
  applySessionStatusEventToList,
  applyStreamEventToProjection,
  type CordisXTaskStreamCatalogChangeReason,
  type CordisXTaskStreamEvent,
  type CordisXTaskStreamSubscribeFn,
  type CordisXTaskStreamSubscribeRequest,
  getPlatformTasksSubscribe,
  isTerminalTurnStatus,
  rebaseStreamOverlayOntoChat,
} from './live-session-stream-reducer.js'
import { type PaginatedSessionProjection, readTaskPaginated } from './native-session-metadata.js'
import type { SessionActions } from './session-actions.js'
import { CHAT_TURNS_PAGE_LIMIT } from './session-cache.js'
import { dispatch, type Draft, nextQueued, type Notebook, observe, type Ref, same } from './session.js'

export {
  applySessionsChangedEventToList,
  applySessionStatusEventToList,
  applyStreamEventToProjection,
  type CordisXSessionsChangedStreamEvent,
  type CordisXSessionStatusStreamEvent,
  type CordisXTaskStreamCatalogChangeReason,
  type CordisXTaskStreamDeltaChannel,
  type CordisXTaskStreamEvent,
  type CordisXTaskStreamItemStatus,
  type CordisXTaskStreamItemType,
  type CordisXTaskStreamMessageRole,
  type CordisXTaskStreamResyncReason,
  type CordisXTaskStreamSessionStatus,
  type CordisXTaskStreamSubscribeFn,
  type CordisXTaskStreamSubscribeRequest,
  type CordisXTaskStreamSubscribeResult,
  type CordisXTaskStreamTurnStatus,
  getPlatformTasksSubscribe,
  isTerminalTurnStatus,
  type StreamingTaskContentItem,
  streamScrollSignature,
} from './live-session-stream-reducer.js'

async function acceptAndObserveProjection(input: {
  readonly platform: CordisXPlatform
  readonly book: Notebook | undefined
  readonly projected: CordisXSessionProjection
  readonly ticket: ReturnType<ProjectedReadGate['beginRead']>
  readonly actionsRef: RefObject<SessionActions>
  readonly aliveRef: RefObject<boolean>
  readonly isEnded: () => boolean
  readonly acceptRead: (
    projected: CordisXSessionProjection,
    ticket: ReturnType<ProjectedReadGate['beginRead']>,
  ) => boolean
  readonly onReadSucceeded?: (chat: CordisXSessionProjection) => void
  readonly prepareQueuedSend?: (
    chat: CordisXSessionProjection,
    draft: Draft,
  ) => Promise<CordisXSessionProjection>
  readonly sync: () => void
}): Promise<void> {
  if (input.isEnded() || !input.aliveRef.current) return
  if (!input.acceptRead(input.projected, input.ticket)) return
  if (input.book) {
    await observe(input.book, input.projected)
    const queued = nextQueued(input.book, input.projected)
    if (queued && !input.isEnded() && input.aliveRef.current && !input.actionsRef.current.pending) {
      const prepared = input.prepareQueuedSend
        ? await input.prepareQueuedSend(input.projected, queued.draft)
        : input.projected
      if (!input.isEnded() && input.aliveRef.current) {
        await dispatch(
          input.platform,
          input.book,
          prepared,
          queued.draft,
          'send',
          queued,
          () => input.aliveRef.current,
        )
      }
    }
  }
  input.onReadSucceeded?.(input.projected)
  input.sync()
}

function attachManagedSubscription(input: {
  readonly subscribe: CordisXTaskStreamSubscribeFn
  readonly request: CordisXTaskStreamSubscribeRequest
  readonly onEvent: (event: CordisXTaskStreamEvent) => void
  readonly onConnectedChange: (connected: boolean) => void
}): () => void {
  let ended = false
  let unsubscribe: (() => void) | undefined

  const safeUnsubscribe = (fn: (() => void) | undefined) => {
    if (!fn) return
    try {
      fn()
    } catch {
      /* Ignore unsubscribe cleanup errors. */
    }
  }

  void Promise.resolve()
    .then(() => input.subscribe(input.request, input.onEvent))
    .then(result => {
      if (ended) {
        if (result.ok) safeUnsubscribe(result.value.unsubscribe)
        return
      }
      if (result.ok) {
        unsubscribe = result.value.unsubscribe
        input.onConnectedChange(true)
      } else {
        input.onConnectedChange(false)
      }
    })
    .catch(() => {
      if (!ended) input.onConnectedChange(false)
    })

  return () => {
    ended = true
    const fn = unsubscribe
    unsubscribe = undefined
    safeUnsubscribe(fn)
  }
}

function isStreamDisconnectEvent(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false
  const kind = Reflect.get(event, 'kind')
  return kind === 'error' || kind === 'disconnected' || kind === 'closed'
}

type StreamOverlayState<T extends CordisXSessionProjection> = {
  readonly baseChat: T | undefined
  readonly projection: T | undefined
}

export type UseLiveSessionStreamInput<T extends CordisXSessionProjection = CordisXSessionProjection> = {
  readonly enabled?: boolean
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly book?: Notebook
  readonly chat: T | undefined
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
  readonly sync: () => void
  readonly readPaginatedFn?: typeof readTaskPaginated
  readonly streamSilenceFallbackMs?: number
  readonly now?: () => number
}

const MAX_BUSY_RECONCILE_RETRIES = 6
const BUSY_RECONCILE_RETRY_MS = 150

/**
 * Subscribe to the Host WebSocket real-time event stream for a single session via
 * `platform.tasks.subscribe({ kind: 'session', session }, onEvent)`.
 *
 * - Applies `snapshot`, `delta`, `item`, and `turn` events immediately onto `liveChat`.
 * - Schedules ONE lightweight authoritative `tasks.read` reconcile on terminal `turn` status
 *   or `resync` events.
 * - Tracks actual stream payload activity (`streamActive` + `lastStreamEventAtRef`) so
 *   `useLiveSessionPoll` only suppresses polling while realtime events are actively flowing,
 *   and keeps active/idle polling alive whenever a connected WS stream is silent (e.g.
 *   out-of-process Desktop/CLI turns or older Hosts).
 */
export function useLiveSessionStream<T extends CordisXSessionProjection = CordisXSessionProjection>(
  input: UseLiveSessionStreamInput<T>,
): {
  readonly liveChat: T | undefined
  readonly streamConnected: boolean
  readonly streamActive: boolean
  readonly lastStreamEventAtRef: RefObject<number>
} {
  const {
    enabled = true,
    platform,
    target,
    book,
    chat,
    actionsRef,
    aliveRef,
    beginReadTicket,
    acceptRead,
    onReadSucceeded,
    prepareQueuedSend,
    sync,
    readPaginatedFn,
    streamSilenceFallbackMs = STREAM_SILENCE_FALLBACK_MS,
    now = Date.now,
  } = input

  const [streamConnected, setStreamConnected] = useState(false)
  const [streamActive, setStreamActive] = useState(false)
  const [overlay, setOverlay] = useState<StreamOverlayState<T> | undefined>(undefined)
  const lastStreamEventAtRef = useRef<number>(0)

  const chatRef = useRef<T | undefined>(chat)
  chatRef.current = chat
  const bookRef = useRef<Notebook | undefined>(book)
  bookRef.current = book
  const resolveEffectiveOverlay = (
    currentOverlay: StreamOverlayState<T> | undefined,
    baseChat: T | undefined,
  ): StreamOverlayState<T> | undefined => {
    if (!currentOverlay?.projection) return undefined
    if (Object.is(currentOverlay.baseChat, baseChat)) return currentOverlay
    if (!baseChat) return undefined
    const rebased = rebaseStreamOverlayOntoChat(currentOverlay.projection, baseChat)
    return rebased ? { baseChat, projection: rebased } : undefined
  }
  const overlayRef = useRef<StreamOverlayState<T> | undefined>(overlay)
  overlayRef.current = resolveEffectiveOverlay(overlay, chat)
  const callbacksRef = useRef({
    beginReadTicket,
    acceptRead,
    onReadSucceeded,
    prepareQueuedSend,
    sync,
    readPaginatedFn: readPaginatedFn ?? readTaskPaginated,
    silenceWindowMs: streamSilenceFallbackMs,
    now,
  })
  callbacksRef.current = {
    beginReadTicket,
    acceptRead,
    onReadSucceeded,
    prepareQueuedSend,
    sync,
    readPaginatedFn: readPaginatedFn ?? readTaskPaginated,
    silenceWindowMs: streamSilenceFallbackMs,
    now,
  }

  useEffect(() => {
    overlayRef.current = undefined
    lastStreamEventAtRef.current = 0
    setOverlay(undefined)
    setStreamConnected(false)
    setStreamActive(false)
    if (!enabled) return
    const subscribe = getPlatformTasksSubscribe(platform)
    if (!subscribe) return

    let ended = false
    let reconcileScheduled = false
    let reconcileInFlight = false
    let followUpReconcile = false
    let silenceTimer: ReturnType<typeof setTimeout> | undefined
    let reconcileRetryTimer: ReturnType<typeof setTimeout> | undefined
    let reconcileRetryCount = 0
    let reconcilingReceiptId: string | undefined

    const clearSilenceTimer = () => {
      if (silenceTimer !== undefined) {
        clearTimeout(silenceTimer)
        silenceTimer = undefined
      }
    }

    const clearReconcileRetryTimer = () => {
      if (reconcileRetryTimer !== undefined) {
        clearTimeout(reconcileRetryTimer)
        reconcileRetryTimer = undefined
      }
    }

    const markStreamDisconnected = () => {
      clearSilenceTimer()
      lastStreamEventAtRef.current = 0
      setStreamActive(false)
      setStreamConnected(false)
    }

    const recordStreamActivity = () => {
      const windowMs = callbacksRef.current.silenceWindowMs
      lastStreamEventAtRef.current = callbacksRef.current.now()
      setStreamConnected(true)
      clearSilenceTimer()
      if (windowMs <= 0) {
        setStreamActive(false)
        return
      }
      setStreamActive(true)
      silenceTimer = setTimeout(() => {
        silenceTimer = undefined
        if (!ended && aliveRef.current) {
          setStreamActive(false)
        }
      }, windowMs)
    }

    const runAuthoritativeReconcile = () => {
      if (ended || !aliveRef.current) return
      reconcileInFlight = true
      const started = actionsRef.current.refresh(async () => {
        try {
          if (ended || !aliveRef.current) return
          const ticket = callbacksRef.current.beginReadTicket()
          const result = await callbacksRef.current.readPaginatedFn(platform, {
            session: target,
            limit: CHAT_TURNS_PAGE_LIMIT,
          })
          if (!result.ok || ended || !aliveRef.current || !same(target, result.value.ref)) return
          await acceptAndObserveProjection({
            platform,
            book: bookRef.current,
            projected: result.value,
            ticket,
            actionsRef,
            aliveRef,
            isEnded: () => ended,
            acceptRead: callbacksRef.current.acceptRead,
            onReadSucceeded: callbacksRef.current.onReadSucceeded,
            prepareQueuedSend: callbacksRef.current.prepareQueuedSend,
            sync: callbacksRef.current.sync,
          })
        } catch {
          // Keep UI calm; if the stream drops, polling acts as silent fallback.
        } finally {
          reconcileInFlight = false
          reconcileRetryCount = 0
          if (followUpReconcile && !ended && aliveRef.current) {
            followUpReconcile = false
            scheduleReconcile(false)
          }
        }
      })
      if (!started) {
        reconcileInFlight = false
        if (reconcileRetryCount < MAX_BUSY_RECONCILE_RETRIES && reconcileRetryTimer === undefined) {
          reconcileRetryCount += 1
          reconcileRetryTimer = setTimeout(() => {
            reconcileRetryTimer = undefined
            if (!ended && aliveRef.current) {
              scheduleReconcile(false)
            }
          }, BUSY_RECONCILE_RETRY_MS)
        }
      }
    }

    const scheduleReconcile = (queueIfInFlight: boolean) => {
      if (ended || !aliveRef.current) return
      if (reconcileInFlight) {
        if (queueIfInFlight) followUpReconcile = true
        return
      }
      if (reconcileScheduled) return
      reconcileScheduled = true
      queueMicrotask(() => {
        reconcileScheduled = false
        runAuthoritativeReconcile()
      })
    }

    const handleEvent = (event: CordisXTaskStreamEvent) => {
      if (ended || !aliveRef.current) return
      if (isStreamDisconnectEvent(event)) {
        markStreamDisconnected()
        return
      }
      if (event.kind === 'resync') {
        recordStreamActivity()
        scheduleReconcile(true)
        return
      }
      if (event.providerId !== target.providerId || event.sessionId !== target.remoteSessionId) return
      if (event.kind === 'session-status') {
        recordStreamActivity()
        return
      }

      if (event.kind === 'snapshot') {
        if (!event.chat || !same(target, event.chat.ref)) return
        recordStreamActivity()
        const sanitized = (applyStreamEventToProjection(chatRef.current, event) ?? event.chat) as T
        const nextOverlay: StreamOverlayState<T> = {
          baseChat: chatRef.current,
          projection: sanitized,
        }
        overlayRef.current = nextOverlay
        setOverlay(nextOverlay)
        void actionsRef.current.refresh(async () => {
          try {
            if (ended || !aliveRef.current) return
            const ticket = callbacksRef.current.beginReadTicket()
            await acceptAndObserveProjection({
              platform,
              book: bookRef.current,
              projected: sanitized,
              ticket,
              actionsRef,
              aliveRef,
              isEnded: () => ended,
              acceptRead: callbacksRef.current.acceptRead,
              onReadSucceeded: callbacksRef.current.onReadSucceeded,
              sync: callbacksRef.current.sync,
            })
          } catch {
            // Silent recovery on transient observe error.
          }
        })
        return
      }

      recordStreamActivity()

      const current = resolveEffectiveOverlay(overlayRef.current, chatRef.current)?.projection ?? chatRef.current
      const updated = applyStreamEventToProjection(current, event)
      if (updated !== current) {
        const nextOverlay: StreamOverlayState<T> = {
          baseChat: chatRef.current,
          projection: updated,
        }
        overlayRef.current = nextOverlay
        setOverlay(nextOverlay)
      }

      const activeBook = bookRef.current
      const activeReceipt = activeBook?.data.receipt
      if (
        updated
        && activeBook
        && activeReceipt
        && !activeReceipt.withFiles
        && activeReceipt.action === 'send'
        && activeReceipt.state === 'accepted'
        && activeReceipt.turn
        && event.kind !== 'sessions-changed'
        && event.turnId === activeReceipt.turn
        && reconcilingReceiptId !== activeReceipt.id
      ) {
        const receiptId = activeReceipt.id
        reconcilingReceiptId = receiptId
        void observe(activeBook, updated)
          .then(() => {
            if (!ended && aliveRef.current) callbacksRef.current.sync()
          })
          .catch(() => {
            // Keep UI calm; authoritative reconcile or manual refresh can retry.
          })
          .finally(() => {
            if (reconcilingReceiptId === receiptId) reconcilingReceiptId = undefined
          })
      }

      if (event.kind === 'turn' && isTerminalTurnStatus(event.status)) {
        scheduleReconcile(false)
      }
    }

    const handleVisibilityChange = () => {
      if (ended || !aliveRef.current || typeof document === 'undefined' || document.visibilityState !== 'visible') {
        return
      }
      if (
        !isStreamActivelyFlowing({
          streamConnected: true,
          lastStreamEventAt: lastStreamEventAtRef.current,
          now: callbacksRef.current.now(),
          silenceWindowMs: callbacksRef.current.silenceWindowMs,
        })
      ) {
        clearSilenceTimer()
        setStreamActive(false)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }

    const dispose = attachManagedSubscription({
      subscribe,
      request: {
        kind: 'session',
        session: {
          providerId: target.providerId,
          sessionId: target.remoteSessionId,
        },
      },
      onEvent: handleEvent,
      onConnectedChange: connected => {
        if (connected) {
          setStreamConnected(true)
        } else {
          markStreamDisconnected()
        }
      },
    })

    return () => {
      ended = true
      clearSilenceTimer()
      clearReconcileRetryTimer()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      dispose()
    }
  }, [enabled, platform, target.providerId, target.remoteSessionId])

  const effectiveOverlay = resolveEffectiveOverlay(overlay, chat)
  const liveChat = effectiveOverlay ? effectiveOverlay.projection : chat
  return { liveChat, streamConnected, streamActive, lastStreamEventAtRef }
}

export type SidebarCatalogChangeSignal = {
  readonly reason: CordisXTaskStreamCatalogChangeReason | 'reconnected'
  readonly providerId?: string
  readonly sessionId?: string
}

/**
 * Subscribe once to live sidebar session status transitions (`running` / `idle` / `awaiting-approval` / `error`)
 * and catalog changes (`sessions-changed` / `resync` / unknown session discovery)
 * via `platform.tasks.subscribe({ kind: 'status' }, onEvent)`.
 */
export function useLiveSidebarStatusStream(input: {
  readonly platform: CordisXPlatform
  readonly liveRef: RefObject<boolean>
  readonly setSessions: Dispatch<SetStateAction<readonly CordisXSessionSummary[]>>
  readonly sessionsRef?: { current: readonly CordisXSessionSummary[] }
  readonly onCatalogChange?: (signal: SidebarCatalogChangeSignal) => void
}): { readonly statusStreamConnected: boolean } {
  const { platform, liveRef, setSessions, sessionsRef, onCatalogChange } = input
  const [statusStreamConnected, setStatusStreamConnected] = useState(false)
  const settersRef = useRef({ setSessions, sessionsRef, onCatalogChange })
  settersRef.current = { setSessions, sessionsRef, onCatalogChange }

  useEffect(() => {
    setStatusStreamConnected(false)
    const subscribe = getPlatformTasksSubscribe(platform)
    if (!subscribe) return
    let ended = false

    const handleEvent = (event: CordisXTaskStreamEvent) => {
      if (ended || !liveRef.current) return
      if (isStreamDisconnectEvent(event)) {
        setStatusStreamConnected(false)
        return
      }
      if (event.kind === 'resync') {
        setStatusStreamConnected(true)
        settersRef.current.onCatalogChange?.({ reason: 'reconnected' })
        return
      }
      if (event.kind === 'sessions-changed') {
        setStatusStreamConnected(true)
        settersRef.current.setSessions(prev => {
          const next = applySessionsChangedEventToList(prev, event)
          if (next !== prev && settersRef.current.sessionsRef) {
            settersRef.current.sessionsRef.current = next
          }
          return next
        })
        settersRef.current.onCatalogChange?.({
          reason: event.reason,
          providerId: event.providerId,
          sessionId: event.sessionId,
        })
        return
      }
      if (event.kind !== 'session-status') return
      setStatusStreamConnected(true)
      const currentList = settersRef.current.sessionsRef?.current
      const isKnownSession = currentList !== undefined
        ? currentList.some(
          s => s.ref.providerId === event.providerId && s.ref.remoteSessionId === event.sessionId,
        )
        : true
      settersRef.current.setSessions(prev => {
        const next = applySessionStatusEventToList(prev, event)
        if (next !== prev && settersRef.current.sessionsRef) {
          settersRef.current.sessionsRef.current = next
        }
        return next
      })
      if (!isKnownSession) {
        settersRef.current.onCatalogChange?.({
          reason: 'created',
          providerId: event.providerId,
          sessionId: event.sessionId,
        })
      }
    }

    const dispose = attachManagedSubscription({
      subscribe,
      request: { kind: 'status' },
      onEvent: handleEvent,
      onConnectedChange: setStatusStreamConnected,
    })

    return () => {
      ended = true
      dispose()
    }
  }, [platform])

  return { statusStreamConnected }
}

/**
 * Combined session live-stream + fallback-polling controller for `ChatPane`.
 * Keeps `ChatPane` compact while suppressing polling timers whenever WebSocket streaming is active.
 */
export function useLiveSessionTurnWithStream(input: UseLiveSessionTurnInput) {
  const markInitialReadOkRef = useRef<() => void>(() => {})
  const onStreamReadSucceeded = (chat: CordisXSessionProjection) => {
    markInitialReadOkRef.current()
    input.onReadSucceeded?.(chat)
  }
  const stream = useLiveSessionStream<PaginatedSessionProjection>({
    platform: input.platform,
    target: input.target,
    book: input.book,
    chat: input.chat,
    actionsRef: input.actionsRef,
    aliveRef: input.aliveRef,
    beginReadTicket: input.beginReadTicket,
    acceptRead: input.acceptRead,
    onReadSucceeded: onStreamReadSucceeded,
    prepareQueuedSend: input.prepareQueuedSend,
    sync: input.sync,
    streamSilenceFallbackMs: input.streamSilenceFallbackMs,
    now: input.now,
  })
  const turn = useLiveSessionTurn({
    ...input,
    streamConnected: stream.streamConnected,
    streamActive: stream.streamActive,
    lastStreamEventAtRef: stream.lastStreamEventAtRef,
    streamedChat: stream.liveChat,
  })
  markInitialReadOkRef.current = turn.markInitialReadOk
  return {
    ...turn,
    liveChat: stream.liveChat,
    streamConnected: stream.streamConnected,
    streamActive: stream.streamActive,
  }
}
