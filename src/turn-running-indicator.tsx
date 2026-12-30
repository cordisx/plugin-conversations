import type { CordisXTurnProjection } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import { resolveActivityProjection } from './history-activity.js'
import { type Copy, stateLabel } from './locales.js'
import { isContinueInterruptedEnvelope, parseMessageEnvelope } from './message-envelope.js'
import type { FoldedTurnSegment } from './turn-process-folding.js'
import './turn-running-indicator.css'

/** Quiet-gap delay before revealing the trailing waiting indicator to eliminate transition flicker. */
export const TURN_RUNNING_WAIT_DELAY_MS = 300

export type TurnRunningWaitPhase = 'initial' | 'continuing'

export type TurnRunningIndicatorDecision =
  | { readonly kind: 'none' }
  | { readonly kind: 'terminal'; readonly state: CordisXTurnProjection['state'] }
  | { readonly kind: 'suppressed' }
  | { readonly kind: 'waiting'; readonly phase: TurnRunningWaitPhase }

function isItemActivelyStreaming(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false
  const rec = item as Record<string, unknown>
  return rec.streaming === true || rec.status === 'in-progress'
}

/**
 * Single source of truth for whether a turn footer should display a terminal status,
 * be suppressed (because an active tool/reasoning/streaming tail is already shown),
 * or enter a phase-aware waiting state.
 */
export function resolveTurnRunningIndicatorState(
  turn: Pick<CordisXTurnProjection, 'state'>,
  segments: readonly FoldedTurnSegment[],
  lastRunIndex: number,
): TurnRunningIndicatorDecision {
  if (turn.state === 'completed') return { kind: 'none' }
  if (turn.state !== 'in-progress') {
    return { kind: 'terminal', state: turn.state }
  }

  // 1. Suppress if an active live activity-run is displayed or if the trailing segment is an
  //    activity-run (which merges the continuing state inline without mounting a separate footer).
  if (lastRunIndex >= 0) {
    const lastRun = segments[lastRunIndex]
    if (
      lastRun?.kind === 'activity-run'
      && (lastRunIndex === segments.length - 1
        || lastRun.entries.some(entry => entry.projection.state === 'in-progress'))
    ) {
      return { kind: 'suppressed' }
    }
  }

  // 2. Suppress if the trailing segment itself is actively running or streaming text.
  const lastSegment = segments.at(-1)
  if (lastSegment) {
    if (
      lastSegment.kind === 'promoted-message'
      || lastSegment.kind === 'inline-card'
      || lastSegment.kind === 'mcp-app'
      || lastSegment.kind === 'notable-tool'
    ) {
      if (lastSegment.projection.state === 'in-progress') {
        return { kind: 'suppressed' }
      }
    } else if (lastSegment.kind === 'standalone') {
      const projection = resolveActivityProjection(lastSegment.item, turn.state, false)
      if (projection.state === 'in-progress' || isItemActivelyStreaming(lastSegment.item)) {
        return { kind: 'suppressed' }
      }
    } else if (lastSegment.kind === 'message' && lastSegment.item.kind === 'assistant-message') {
      const hasVisibleText = (lastSegment.item.text ?? '').trim().length > 0
      if (hasVisibleText && isItemActivelyStreaming(lastSegment.item)) {
        return { kind: 'suppressed' }
      }
    }
  }

  // 3. No active tail indicator is shown: choose initial vs post-step waiting phase.
  const hasPriorAssistantOrActivity = segments.some(segment =>
    segment.kind !== 'message'
    || (segment.item.kind === 'assistant-message' && (segment.item.text ?? '').trim().length > 0)
  )

  return {
    kind: 'waiting',
    phase: hasPriorAssistantOrActivity ? 'continuing' : 'initial',
  }
}

/** Resolve the localized dynamic label for a waiting phase. */
export function resolveTurnRunningLabel(phase: TurnRunningWaitPhase, t: Copy): string {
  return phase === 'continuing' ? t('turn.running.continuing') : t('turn.running.thinking')
}

export type TurnWaitingTimerApi = {
  readonly setTimeout: (fn: () => void, ms: number) => unknown
  readonly clearTimeout: (id: unknown) => void
}

const DEFAULT_TIMER_API: TurnWaitingTimerApi = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: id => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
}

/**
 * Deterministic anti-flicker waiting-gap controller:
 * - Never reveals before `delayMs` (~300ms) of continuous waiting.
 * - Cancels pending reveal if active content resumes or turn completes/changes within `delayMs`.
 * - Hides immediately when waiting stops and cleans up all timers on `dispose()`.
 */
export function createDelayedTurnWaitingController(
  onChange: (visible: boolean) => void,
  timers: TurnWaitingTimerApi = DEFAULT_TIMER_API,
) {
  let visible = false
  let pendingTimer: unknown = undefined
  let lastResetKey: string | undefined = undefined

  const clearPending = () => {
    if (pendingTimer !== undefined) {
      timers.clearTimeout(pendingTimer)
      pendingTimer = undefined
    }
  }

  const setVisible = (next: boolean) => {
    if (visible !== next) {
      visible = next
      onChange(next)
    }
  }

  return {
    update(shouldWait: boolean, resetKey: string, delayMs: number = TURN_RUNNING_WAIT_DELAY_MS) {
      const keyChanged = lastResetKey !== undefined && lastResetKey !== resetKey
      lastResetKey = resetKey

      if (!shouldWait) {
        clearPending()
        setVisible(false)
        return
      }

      if (keyChanged) {
        clearPending()
        setVisible(false)
      }

      if (delayMs <= 0) {
        clearPending()
        setVisible(true)
        return
      }

      if (visible || pendingTimer !== undefined) return

      pendingTimer = timers.setTimeout(() => {
        pendingTimer = undefined
        setVisible(true)
      }, delayMs)
    },
    isVisible: () => visible,
    hasPendingTimer: () => pendingTimer !== undefined,
    dispose() {
      clearPending()
      visible = false
    },
  }
}

/**
 * Hysteresis / anti-flicker delay hook: waits `delayMs` (~300ms) of continuous waiting
 * before revealing the indicator, and hides immediately once active content resumes or turn ends.
 */
export function useDelayedTurnWaiting(
  shouldWait: boolean,
  resetKey: string,
  delayMs: number = TURN_RUNNING_WAIT_DELAY_MS,
): boolean {
  const [visible, setVisible] = useState(false)
  const controllerRef = useRef<ReturnType<typeof createDelayedTurnWaitingController> | null>(null)

  useEffect(() => {
    const controller = createDelayedTurnWaitingController(setVisible)
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    controllerRef.current?.update(shouldWait, resetKey, delayMs)
  }, [shouldWait, resetKey, delayMs])

  return shouldWait && visible
}

export type InterruptedTurnPresentation = {
  readonly suppressInterruptedFooter: boolean
  readonly canContinueInline: boolean
  readonly continuedFromInterrupted: boolean
}

/** True when the turn's first user-message item is a structured `turn.continue-interrupted` notice. */
export function turnStartsWithContinueNotice(turn: Pick<CordisXTurnProjection, 'items'>): boolean {
  const firstUser = turn.items.find(item => item.kind === 'user-message')
  if (!firstUser?.text) return false
  return isContinueInterruptedEnvelope(parseMessageEnvelope(firstUser.text))
}

/** True when an optimistic send entry carries a `turn.continue-interrupted` system notice. */
export function optimisticSendIsContinueNotice(composedText: string | undefined): boolean {
  if (!composedText) return false
  return isContinueInterruptedEnvelope(parseMessageEnvelope(composedText))
}

/**
 * Compute unified divider presentation & inline-continue eligibility for one turn:
 * - Suppresses an interrupted turn's standalone divider when immediately followed by a continue notice.
 * - Enables inline continue strictly on the very last interrupted turn in the live head window.
 * - Marks a leading continue notice as `continuedFromInterrupted` when immediately preceded by an interrupted turn.
 */
export function resolveInterruptedTurnPresentation(input: {
  readonly turn: Pick<CordisXTurnProjection, 'state' | 'items'>
  readonly prevTurn?: Pick<CordisXTurnProjection, 'state'>
  readonly nextTurn?: Pick<CordisXTurnProjection, 'items'>
  readonly isHeadSegment: boolean
  readonly hasNewerTurns: boolean
  readonly isLastSegment: boolean
  readonly isLastTurnInSegment: boolean
  readonly optimisticSends?: readonly { readonly composedText?: string }[]
  readonly hasContinueAction: boolean
}): InterruptedTurnPresentation {
  const {
    turn,
    prevTurn,
    nextTurn,
    isHeadSegment,
    hasNewerTurns,
    isLastSegment,
    isLastTurnInSegment,
    optimisticSends = [],
    hasContinueAction,
  } = input
  const isTailOfLiveHead = isHeadSegment && !hasNewerTurns && isLastSegment && isLastTurnInSegment
  const followedByOptimisticContinue = isTailOfLiveHead && optimisticSends.length > 0
    && optimisticSendIsContinueNotice(optimisticSends[0]?.composedText)
  const suppressInterruptedFooter = turn.state === 'interrupted'
    && (nextTurn ? turnStartsWithContinueNotice(nextTurn) : followedByOptimisticContinue)
  const canContinueInline = turn.state === 'interrupted'
    && !suppressInterruptedFooter
    && isTailOfLiveHead
    && optimisticSends.length === 0
    && hasContinueAction
  const continuedFromInterrupted = prevTurn?.state === 'interrupted' && turnStartsWithContinueNotice(turn)
  return { suppressInterruptedFooter, canContinueInline, continuedFromInterrupted }
}

function ContinueDividerPlayIcon() {
  return (
    <svg className='cx-turn-continue-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M5.25 3.65c0-.62.68-1 1.21-.68l6.2 3.85c.5.31.5 1.05 0 1.36l-6.2 3.85a.79.79 0 0 1-1.21-.68V3.65Z'
        fill='currentColor'
      />
    </svg>
  )
}

export type TurnRunningIndicatorTarget = {
  readonly turn: Pick<CordisXTurnProjection, 'state'>
  readonly scopedTurnId: string
  readonly segments: readonly FoldedTurnSegment[]
}

export type TurnRunningIndicatorProps = {
  readonly prepared: TurnRunningIndicatorTarget
  readonly lastRunIndex?: number
  readonly t: Copy
  readonly waitDelayMs?: number
  readonly suppressInterrupted?: boolean
  readonly canContinueInterrupted?: boolean
  readonly busy?: boolean
  readonly onContinueInterrupted?: () => void
}

export function TurnRunningIndicator({
  prepared,
  lastRunIndex,
  t,
  waitDelayMs = TURN_RUNNING_WAIT_DELAY_MS,
  suppressInterrupted = false,
  canContinueInterrupted = false,
  busy = false,
  onContinueInterrupted,
}: TurnRunningIndicatorProps) {
  const { turn, scopedTurnId, segments } = prepared
  const resolvedLastRunIndex = lastRunIndex ?? segments.findLastIndex(segment => segment.kind === 'activity-run')
  const decision = resolveTurnRunningIndicatorState(turn, segments, resolvedLastRunIndex)
  const shouldWait = decision.kind === 'waiting'
  const showWaiting = useDelayedTurnWaiting(shouldWait, scopedTurnId, waitDelayMs)

  if (decision.kind === 'none' || decision.kind === 'suppressed') {
    return null
  }

  if (decision.kind === 'terminal') {
    if (decision.state === 'interrupted') {
      if (suppressInterrupted) return null
      const interruptedLabel = stateLabel('interrupted', t)
      const showContinue = canContinueInterrupted && Boolean(onContinueInterrupted)
      return (
        <div
          className='cx-turn-divider'
          data-turn-divider='interrupted'
          data-state='interrupted'
          role='note'
          aria-label={interruptedLabel}
        >
          <span className='cx-turn-divider-line' aria-hidden='true' />
          <span className='cx-turn-divider-center'>
            <span className='cx-turn-state' data-state='interrupted'>{interruptedLabel}</span>
            {showContinue && (
              <button
                type='button'
                className='cx-turn-continue-btn'
                data-action='continue-interrupted'
                aria-label={t('continue.interrupted')}
                title={t('continue.interrupted')}
                disabled={busy}
                onClick={onContinueInterrupted}
              >
                <ContinueDividerPlayIcon />
              </button>
            )}
          </span>
          <span className='cx-turn-divider-line' aria-hidden='true' />
        </div>
      )
    }
    return (
      <div className='cx-turn-footer'>
        <span className='cx-turn-state' data-state={decision.state}>{stateLabel(decision.state, t)}</span>
      </div>
    )
  }

  if (!showWaiting) {
    return null
  }

  const label = resolveTurnRunningLabel(decision.phase, t)
  return (
    <div className='cx-turn-footer'>
      <span
        className='cx-turn-running'
        data-state='in-progress'
        data-phase={decision.phase}
        role='status'
        aria-live='polite'
      >
        <span className='cx-turn-running-label'>{label}</span>
      </span>
    </div>
  )
}
