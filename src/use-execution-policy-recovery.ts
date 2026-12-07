import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import {
  canRecoverExecutionPolicyObservation,
  type ExecutionPolicyRecoveryState,
  formatExecutionPolicyRecoveryMessage,
  hasUsableNativeExecutionPolicy,
  recoverExecutionPolicyObservation,
} from './execution-policy-recovery.js'
import type { HostSessionExecutionPolicyObservationRecovery } from './host-execution-policy.js'
import { type Copy, diagnostic } from './locales.js'
import type { SessionActions } from './session-actions.js'
import { key, type Notebook, observe, type Ref, same } from './session.js'

type ScopedRecoveryState = {
  readonly sessionKey: string
  readonly state: ExecutionPolicyRecoveryState
  readonly message?: string
}

/**
 * Coordinates observation-only execution-policy recovery inside `ChatPane`,
 * bound to exact `{ providerId, remoteSessionId }`, mount generation, and `ChatPane.work`.
 */
export function useExecutionPolicyRecovery({
  t,
  chat,
  book,
  target,
  platform,
  running,
  busy,
  actionsRef,
  aliveRef,
  work,
  read,
}: {
  readonly t: Copy
  readonly chat: CordisXSessionProjection | undefined
  readonly book: Notebook | undefined
  readonly target: Ref
  readonly platform: CordisXPlatform
  readonly running: boolean
  readonly busy: boolean
  readonly actionsRef: RefObject<SessionActions>
  readonly aliveRef: RefObject<boolean>
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly read: () => Promise<CordisXSessionProjection>
}): HostSessionExecutionPolicyObservationRecovery | undefined {
  const [scoped, setScoped] = useState<ScopedRecoveryState | undefined>(undefined)
  const generationRef = useRef(0)
  const targetRef = useRef(target)
  targetRef.current = target
  const bookRef = useRef(book)
  bookRef.current = book

  const sessionKey = key(target)
  const observed = hasUsableNativeExecutionPolicy(chat)
  const status = platform.status()
  const hasOutstanding = () =>
    !!(bookRef.current?.data.receipt || bookRef.current?.data.modelChange || bookRef.current?.data.continuation
      || bookRef.current?.data.queue.length)
  const canRecover = canRecoverExecutionPolicyObservation({
    chat,
    supportedCapabilities: status.supportedCapabilities,
    platformMode: status.mode,
    hasActiveTurn: running,
    hasUnknownTurn: chat?.turns.some(turn => turn.state === 'unknown'),
    hasOutstandingOperation: hasOutstanding(),
    creationUnverified: !!book?.data.creationUnverified,
  })

  useEffect(() => {
    return () => {
      generationRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (observed) setScoped(undefined)
  }, [observed, sessionKey])

  if (observed || !chat) return undefined

  const currentScoped = scoped?.sessionKey === sessionKey ? scoped : undefined
  if (!canRecover) {
    if (currentScoped?.state === 'pending') return { state: 'pending', disabled: true }
    return currentScoped?.message
      ? { state: currentScoped.state, message: currentScoped.message }
      : undefined
  }

  const handleRequest = () => {
    if (actionsRef.current.pending) return
    const exactRef: Ref = { providerId: target.providerId, remoteSessionId: target.remoteSessionId }
    const gen = ++generationRef.current
    const isCurrent = () => aliveRef.current && generationRef.current === gen && same(exactRef, targetRef.current)
    return work(async () => {
      setScoped({ sessionKey, state: 'pending' })
      try {
        const outcome = await recoverExecutionPolicyObservation({
          platform,
          session: exactRef,
          read,
          isCurrent,
          hasOutstanding,
          creationUnverified: () => !!bookRef.current?.data.creationUnverified,
        })
        if (!isCurrent()) return
        if (outcome.status === 'observed') {
          if (bookRef.current) await observe(bookRef.current, outcome.chat)
          if (isCurrent()) setScoped(undefined)
          return
        }
        if (outcome.status === 'stale') return
        setScoped({
          sessionKey,
          state: outcome.status,
          message: formatExecutionPolicyRecoveryMessage(outcome, t),
        })
      } catch (err) {
        if (isCurrent()) {
          setScoped({ sessionKey, state: 'failed', message: diagnostic(err, t) })
        }
      }
    })
  }

  const handleRecovered = () => {
    if (actionsRef.current.pending) return
    const exactRef: Ref = { providerId: target.providerId, remoteSessionId: target.remoteSessionId }
    const gen = ++generationRef.current
    const isCurrent = () => aliveRef.current && generationRef.current === gen && same(exactRef, targetRef.current)
    return work(async () => {
      setScoped({ sessionKey, state: 'pending' })
      try {
        const after = await read()
        if (!isCurrent()) return
        if (!same(exactRef, after.ref)) {
          setScoped({
            sessionKey,
            state: 'unconfirmed',
            message: formatExecutionPolicyRecoveryMessage({ status: 'unconfirmed', code: 'wrong.ref' }, t),
          })
          return
        }
        if (hasUsableNativeExecutionPolicy(after)) {
          if (bookRef.current) await observe(bookRef.current, after)
          if (isCurrent()) setScoped(undefined)
          return
        }
        setScoped({
          sessionKey,
          state: 'unconfirmed',
          message: formatExecutionPolicyRecoveryMessage({ status: 'unconfirmed', code: 'policy.unobserved' }, t),
        })
      } catch (err) {
        if (isCurrent()) {
          setScoped({ sessionKey, state: 'failed', message: diagnostic(err, t) })
        }
      }
    })
  }

  return {
    state: currentScoped?.state ?? 'idle',
    ...(currentScoped?.message ? { message: currentScoped.message } : {}),
    disabled: busy,
    hostManaged: true,
    onRecovered: handleRecovered,
    onRequest: handleRequest,
  }
}
