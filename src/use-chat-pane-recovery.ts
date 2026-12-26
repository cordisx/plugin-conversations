import type { CordisXModelDescriptor, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'cordisx/react'
import { type Copy, diagnostic } from './locales.js'
import { fetchLiveMeshStatusPeers, useChatSessionMeshPeer } from './mesh-live-peers.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { SessionActions } from './session-actions.js'
import { type Notebook, observe } from './session.js'

export const DEFAULT_CHAT_RECOVERY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const

const TERMINAL_READ_ERROR_TOKENS = [
  'permission-denied',
  'permission-scope-denied',
  'not-found',
  'invalid-request',
  'wrong.ref',
  'adapter-read-only',
  'unsupported',
] as const

const TRANSIENT_READ_ERROR_TOKENS = [
  'adapter-unavailable',
  'adapter-failure',
  'unavailable',
  'timeout',
  'timed out',
  'network',
  'failed to fetch',
  'load failed',
  'econnrefused',
  'econnreset',
  'socket',
  '502',
  '503',
  '504',
] as const

export function isTransientChatReadError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const normalized = raw.trim().toLocaleLowerCase()
  if (!normalized) return false
  for (const token of TERMINAL_READ_ERROR_TOKENS) {
    if (normalized === token || normalized.includes(token)) return false
  }
  for (const token of TRANSIENT_READ_ERROR_TOKENS) {
    if (normalized.includes(token)) return true
  }
  return false
}

export type ChatRecoveryController = {
  readonly triggerNow: (resetBackoff?: boolean) => void
  readonly startBackoff: () => void
  readonly stop: () => void
  readonly dispose: () => void
}

export type ChatRecoveryTimerApi = {
  readonly setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  readonly clearTimeout: (id: ReturnType<typeof setTimeout>) => void
}

export type ChatRecoveryEventTarget = {
  readonly addEventListener: (type: string, listener: () => void) => void
  readonly removeEventListener: (type: string, listener: () => void) => void
}

export type ChatRecoveryDocument = {
  readonly visibilityState?: string
  readonly addEventListener?: (type: string, listener: () => void) => void
  readonly removeEventListener?: (type: string, listener: () => void) => void
}

export function createChatRecoveryController(input: {
  readonly attempt: () => Promise<'recovered' | 'transient' | 'terminal' | 'skipped'>
  readonly isActive: () => boolean
  readonly hasTransientError: () => boolean
  readonly shouldRecoverOnReconnect: () => boolean
  readonly retryDelaysMs?: readonly number[]
  readonly timers?: ChatRecoveryTimerApi
  readonly win?: ChatRecoveryEventTarget
  readonly doc?: ChatRecoveryDocument
  readonly onReconnectSignal?: () => void
}): ChatRecoveryController {
  const delays = input.retryDelaysMs ?? DEFAULT_CHAT_RECOVERY_DELAYS_MS
  const timers: ChatRecoveryTimerApi = input.timers ?? {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
  }
  let disposed = false
  let inFlight = false
  let attemptIndex = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const clearTimer = () => {
    if (timer !== undefined) {
      timers.clearTimeout(timer)
      timer = undefined
    }
  }

  const stop = () => {
    clearTimer()
    attemptIndex = 0
  }

  const scheduleNext = () => {
    if (disposed || !input.isActive() || !input.hasTransientError() || timer !== undefined) return
    if (attemptIndex >= delays.length) return
    const delay = delays[attemptIndex]!
    attemptIndex += 1
    timer = timers.setTimeout(() => {
      timer = undefined
      if (disposed || !input.isActive() || !input.hasTransientError()) return
      if (input.doc?.visibilityState === 'hidden') {
        scheduleNext()
        return
      }
      void runAttempt()
    }, delay)
  }

  const runAttempt = async (): Promise<void> => {
    if (disposed || !input.isActive() || inFlight) return
    inFlight = true
    try {
      const outcome = await input.attempt()
      if (disposed || !input.isActive()) return
      if (outcome === 'recovered' || outcome === 'terminal') {
        stop()
        return
      }
      if ((outcome === 'transient' || outcome === 'skipped') && input.hasTransientError()) {
        scheduleNext()
      }
    } finally {
      inFlight = false
    }
  }

  const triggerNow = (resetBackoff = true) => {
    if (disposed || !input.isActive()) return
    if (resetBackoff) {
      clearTimer()
      attemptIndex = 0
    }
    void runAttempt()
  }

  const startBackoff = () => {
    if (disposed || !input.isActive() || !input.hasTransientError()) return
    if (timer === undefined && !inFlight) {
      scheduleNext()
    }
  }

  const handleReconnected = () => {
    input.onReconnectSignal?.()
    if (!input.shouldRecoverOnReconnect()) return
    triggerNow(true)
  }

  const handleOnline = () => {
    input.onReconnectSignal?.()
    if (!input.hasTransientError()) return
    triggerNow(true)
  }

  const handleVisibility = () => {
    if (input.doc?.visibilityState !== 'visible') return
    if (!input.hasTransientError()) return
    triggerNow(true)
  }

  input.win?.addEventListener('cordisx:reconnected', handleReconnected)
  input.win?.addEventListener('online', handleOnline)
  input.doc?.addEventListener?.('visibilitychange', handleVisibility)

  const dispose = () => {
    if (disposed) return
    disposed = true
    stop()
    input.win?.removeEventListener('cordisx:reconnected', handleReconnected)
    input.win?.removeEventListener('online', handleOnline)
    input.doc?.removeEventListener?.('visibilitychange', handleVisibility)
  }

  return { triggerNow, startBackoff, stop, dispose }
}

export type ChatPaneRecoveryHandle = {
  readonly markFailed: (error: unknown) => void
  readonly markRecovered: () => void
  readonly clear: () => void
  readonly dismissError: () => void
}

export function useChatPaneRecovery(input: {
  readonly t: Copy
  readonly aliveRef: RefObject<boolean>
  readonly actionsRef: RefObject<SessionActions>
  readonly book: Notebook | undefined
  readonly hasChat: boolean
  readonly meshPeerOnline: boolean
  readonly streamConnected: boolean
  readonly read: () => Promise<CordisXSessionProjection>
  readonly markInitialReadOk: () => void
  readonly showError: (message: string) => void
  readonly sync: () => void
  readonly retryDelaysMs?: readonly number[]
}): ChatPaneRecoveryHandle {
  const [transientReadError, setTransientReadError] = useState(false)
  const transientRef = useRef(false)
  const activeReadErrorRef = useRef(false)
  const hasChatRef = useRef(input.hasChat)
  const bookRef = useRef(input.book)
  const latestRef = useRef(input)
  hasChatRef.current = input.hasChat
  bookRef.current = input.book
  latestRef.current = input

  const controllerRef = useRef<ChatRecoveryController | undefined>(undefined)
  const prevMeshOnlineRef = useRef(input.meshPeerOnline)
  const prevStreamConnectedRef = useRef(input.streamConnected)

  const clear = useCallback(() => {
    transientRef.current = false
    activeReadErrorRef.current = false
    setTransientReadError(false)
    controllerRef.current?.stop()
  }, [])

  const dismissError = useCallback(() => {
    clear()
    latestRef.current.showError('')
  }, [clear])

  const markRecovered = useCallback(() => {
    const hadReadError = activeReadErrorRef.current || transientRef.current
    if (!hadReadError) return
    transientRef.current = false
    activeReadErrorRef.current = false
    setTransientReadError(false)
    controllerRef.current?.stop()
    latestRef.current.markInitialReadOk()
    latestRef.current.showError('')
  }, [])

  const markFailed = useCallback((error: unknown) => {
    if (!isTransientChatReadError(error)) {
      transientRef.current = false
      activeReadErrorRef.current = true
      setTransientReadError(false)
      controllerRef.current?.stop()
      return
    }
    transientRef.current = true
    activeReadErrorRef.current = true
    setTransientReadError(true)
    controllerRef.current?.startBackoff()
  }, [])

  useEffect(() => {
    const controller = createChatRecoveryController({
      retryDelaysMs: latestRef.current.retryDelaysMs,
      isActive: () => latestRef.current.aliveRef.current,
      hasTransientError: () => transientRef.current,
      shouldRecoverOnReconnect: () => transientRef.current || !hasChatRef.current,
      win: typeof window !== 'undefined' ? window : undefined,
      doc: typeof document !== 'undefined' ? document : undefined,
      onReconnectSignal: () => {
        void fetchLiveMeshStatusPeers({ force: true })
      },
      attempt: async () => {
        const cfg = latestRef.current
        if (!cfg.aliveRef.current || cfg.actionsRef.current.pending) return 'skipped'
        let result: 'recovered' | 'transient' | 'terminal' | 'skipped' = 'skipped'
        const poll = cfg.actionsRef.current.refresh(async () => {
          if (!cfg.aliveRef.current) return
          try {
            const projected = await cfg.read()
            if (!cfg.aliveRef.current) return
            transientRef.current = false
            activeReadErrorRef.current = false
            setTransientReadError(false)
            cfg.markInitialReadOk()
            cfg.showError('')
            if (bookRef.current) await observe(bookRef.current, projected)
            cfg.sync()
            result = 'recovered'
          } catch (err) {
            if (!cfg.aliveRef.current) return
            if (!isTransientChatReadError(err)) {
              transientRef.current = false
              activeReadErrorRef.current = true
              setTransientReadError(false)
              cfg.showError(diagnostic(err, cfg.t))
              result = 'terminal'
              return
            }
            result = 'transient'
          }
        })
        if (!poll) return 'skipped'
        await poll
        return result
      },
    })
    controllerRef.current = controller
    if (transientRef.current) controller.startBackoff()
    return () => {
      controller.dispose()
      if (controllerRef.current === controller) controllerRef.current = undefined
    }
  }, [])

  useEffect(() => {
    if (transientReadError) controllerRef.current?.startBackoff()
  }, [transientReadError])

  useEffect(() => {
    const prev = prevMeshOnlineRef.current
    prevMeshOnlineRef.current = input.meshPeerOnline
    if (!prev && input.meshPeerOnline && (transientRef.current || !hasChatRef.current)) {
      controllerRef.current?.triggerNow(true)
    }
  }, [input.meshPeerOnline])

  useEffect(() => {
    const prev = prevStreamConnectedRef.current
    prevStreamConnectedRef.current = input.streamConnected
    if (!prev && input.streamConnected && (transientRef.current || !hasChatRef.current)) {
      controllerRef.current?.triggerNow(true)
    }
  }, [input.streamConnected])

  return { markFailed, markRecovered, clear, dismissError }
}

/** Combine Mesh peer resolution with automatic ChatPane read recovery so ChatPane stays compact. */
export function useChatPaneMeshAndRecovery(input: {
  readonly t: Copy
  readonly target: { readonly providerId: string; readonly remoteSessionId?: string }
  readonly displayedChat?: CordisXSessionProjection
  readonly targets: readonly RuntimeTarget[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly sessions: readonly CordisXSessionSummary[]
  readonly aliveRef: RefObject<boolean>
  readonly actionsRef: RefObject<SessionActions>
  readonly book: Notebook | undefined
  readonly history: { readonly chat?: CordisXSessionProjection; readonly read: () => Promise<CordisXSessionProjection> }
  readonly liveTurn: { readonly streamConnected: boolean; readonly markInitialReadOk: () => void }
  readonly externalSyncSeq: number
  readonly recoveryRef: { current: ChatPaneRecoveryHandle | undefined }
  readonly showError: (message: string) => void
  readonly sync: () => void
}) {
  const mesh = useChatSessionMeshPeer({
    t: input.t,
    target: input.target,
    chat: input.displayedChat,
    targets: input.targets,
    models: input.models,
    sessions: input.sessions,
  })
  const recovery = useChatPaneRecovery({
    t: input.t,
    aliveRef: input.aliveRef,
    actionsRef: input.actionsRef,
    book: input.book,
    hasChat: !!input.history.chat,
    meshPeerOnline: !mesh.offline,
    streamConnected: input.liveTurn.streamConnected,
    read: input.history.read,
    markInitialReadOk: input.liveTurn.markInitialReadOk,
    showError: input.showError,
    sync: input.sync,
  })
  input.recoveryRef.current = recovery
  useEffect(() => {
    if (input.externalSyncSeq === 0 || !input.aliveRef.current) return
    void input.actionsRef.current.refresh(async () => {
      if (input.aliveRef.current) await input.history.read()
    })
  }, [input.externalSyncSeq])
  return { ...mesh, recovery }
}
