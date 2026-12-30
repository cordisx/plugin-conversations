import type { CordisXSessionSummary } from 'cordisx/contracts'
import { resolveSessionIndicatorTone } from './session-status.js'

export const SIDEBAR_SILENT_SYNC_DEBOUNCE_MS = 200
export const SIDEBAR_FOCUS_REFRESH_COOLDOWN_MS = 3_000
export const SIDEBAR_DISCONNECTED_FALLBACK_POLL_MS = 15_000
export const SIDEBAR_CONNECTED_ACTIVE_POLL_MS = 5_000
export const SIDEBAR_CONNECTED_IDLE_POLL_MS = 15_000

export type SidebarRealtimeSyncOptions = {
  readonly debounceMs?: number
  readonly focusCooldownMs?: number
  readonly disconnectedPollMs?: number
  readonly connectedActivePollMs?: number
  readonly connectedIdlePollMs?: number
  readonly now?: () => number
}

export function resolveSidebarRealtimeSyncConfig(options?: SidebarRealtimeSyncOptions) {
  return {
    debounceMs: options?.debounceMs ?? SIDEBAR_SILENT_SYNC_DEBOUNCE_MS,
    focusCooldownMs: options?.focusCooldownMs ?? SIDEBAR_FOCUS_REFRESH_COOLDOWN_MS,
    disconnectedPollMs: options?.disconnectedPollMs ?? SIDEBAR_DISCONNECTED_FALLBACK_POLL_MS,
    connectedActivePollMs: options?.connectedActivePollMs ?? SIDEBAR_CONNECTED_ACTIVE_POLL_MS,
    connectedIdlePollMs: options?.connectedIdlePollMs ?? SIDEBAR_CONNECTED_IDLE_POLL_MS,
    now: options?.now ?? Date.now,
  }
}

export function hasActiveSidebarSession(sessions: readonly CordisXSessionSummary[]): boolean {
  return sessions.some(session => {
    const tone = resolveSessionIndicatorTone(session)
    return tone === 'running' || tone === 'waiting'
  })
}

export function resolveConnectedSidebarPollMs(input: {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly activePollMs: number
  readonly idlePollMs: number
}): number {
  const hasActive = hasActiveSidebarSession(input.sessions)
  return Math.max(50, hasActive ? input.activePollMs : input.idlePollMs)
}

/**
 * Schedule quiet foreground sidebar catalog refreshes:
 * - When WS status stream is disconnected, uses fixed `setInterval(disconnectedPollMs)`.
 * - When WS status stream is connected, uses a self-rescheduling `setTimeout` that polls
 *   faster (`connectedActivePollMs`) while any session is running/waiting and gently
 *   (`connectedIdlePollMs`) otherwise so unconnected external/Mesh sessions stay fresh
 *   without flicker or excess requests.
 */
export function startForegroundSidebarPoll(input: {
  readonly statusStreamConnected: boolean
  readonly getSessions: () => readonly CordisXSessionSummary[]
  readonly isLive: () => boolean
  readonly disconnectedPollMs: number
  readonly connectedActivePollMs: number
  readonly connectedIdlePollMs: number
  readonly onPoll: () => void
}): () => void {
  const isForeground = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'

  if (!input.statusStreamConnected) {
    const pollMs = Math.max(100, input.disconnectedPollMs)
    const timer = setInterval(() => {
      if (!input.isLive() || !isForeground()) return
      input.onPoll()
    }, pollMs)
    return () => {
      clearInterval(timer)
    }
  }

  let ended = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const scheduleNext = () => {
    if (ended || !input.isLive()) return
    const delayMs = resolveConnectedSidebarPollMs({
      sessions: input.getSessions(),
      activePollMs: input.connectedActivePollMs,
      idlePollMs: input.connectedIdlePollMs,
    })
    timer = setTimeout(() => {
      timer = undefined
      if (ended || !input.isLive()) return
      if (isForeground()) input.onPoll()
      scheduleNext()
    }, delayMs)
  }
  scheduleNext()
  return () => {
    ended = true
    if (timer !== undefined) clearTimeout(timer)
  }
}
