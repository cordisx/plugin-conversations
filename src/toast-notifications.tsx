import { useEffect, useState } from 'cordisx/react'
import './toast-notifications.css'

export type ToastTone = 'error' | 'warning' | 'info'

export type ToastAction = {
  readonly label: string
  readonly onClick: () => void
  readonly disabled?: boolean
}

export type PushToastInput = {
  readonly tone: ToastTone
  readonly message: string
  readonly action?: ToastAction
  readonly durationMs?: number
  readonly dedupeKey?: string
  readonly onDismiss?: () => void
}

export type ToastNotification = {
  readonly id: string
  readonly tone: ToastTone
  readonly message: string
  readonly dedupeKey: string
  readonly action?: ToastAction
  readonly durationMs: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly count: number
  readonly onDismiss?: () => void
}

export const DEFAULT_TOAST_DURATION_MS = 5000
export const MAX_VISIBLE_TOASTS = 4

const MIN_RESUME_MS = 400

type TimerState = {
  timerId?: ReturnType<typeof setTimeout>
  remainingMs: number
  startedAt: number
  paused: boolean
}

let nextToastSeq = 1
let toastList: readonly ToastNotification[] = []
const listeners = new Set<() => void>()
const timers = new Map<string, TimerState>()

function emitChange() {
  for (const listener of [...listeners]) {
    listener()
  }
}

function clearTimer(id: string) {
  const state = timers.get(id)
  if (!state) return
  if (state.timerId !== undefined) {
    clearTimeout(state.timerId)
    state.timerId = undefined
  }
  timers.delete(id)
}

function removeToastInternal(id: string, invokeOnDismiss: boolean) {
  const existing = toastList.find(item => item.id === id)
  if (!existing) return
  clearTimer(id)
  toastList = toastList.filter(item => item.id !== id)
  emitChange()
  if (invokeOnDismiss) {
    try {
      existing.onDismiss?.()
    } catch {
      /* Ignore consumer dismissal errors so toast cleanup never breaks. */
    }
  }
}

function scheduleTimer(id: string, durationMs: number) {
  clearTimer(id)
  if (!Number.isFinite(durationMs) || durationMs <= 0) return
  const startedAt = Date.now()
  const state: TimerState = {
    remainingMs: durationMs,
    startedAt,
    paused: false,
  }
  state.timerId = setTimeout(() => {
    removeToastInternal(id, true)
  }, durationMs)
  timers.set(id, state)
}

export function normalizeToastDuration(durationMs: number | undefined): number {
  if (durationMs === undefined) return DEFAULT_TOAST_DURATION_MS
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0
  return durationMs
}

export function pushToast(input: PushToastInput): string {
  const message = input.message.trim()
  if (!message) return ''

  const durationMs = normalizeToastDuration(input.durationMs)
  const dedupeKey = input.dedupeKey?.trim() || `${input.tone}:${message}`
  const now = Date.now()
  const existingIndex = toastList.findIndex(
    item => item.dedupeKey === dedupeKey || (item.tone === input.tone && item.message === message),
  )

  if (existingIndex >= 0) {
    const existing = toastList[existingIndex]
    const updated: ToastNotification = {
      ...existing,
      tone: input.tone,
      message,
      action: input.action,
      durationMs,
      updatedAt: now,
      count: existing.count + 1,
      onDismiss: input.onDismiss,
    }
    toastList = [
      ...toastList.slice(0, existingIndex),
      updated,
      ...toastList.slice(existingIndex + 1),
    ]
    const timerState = timers.get(existing.id)
    if (timerState?.paused) {
      timerState.remainingMs = durationMs
      timerState.startedAt = now
    } else {
      scheduleTimer(existing.id, durationMs)
    }
    emitChange()
    return existing.id
  }

  const id = `cx-toast-${nextToastSeq++}`
  const created: ToastNotification = {
    id,
    tone: input.tone,
    message,
    dedupeKey,
    action: input.action,
    durationMs,
    createdAt: now,
    updatedAt: now,
    count: 1,
    onDismiss: input.onDismiss,
  }

  let next = [...toastList, created]
  while (next.length > MAX_VISIBLE_TOASTS) {
    const evicted = next.shift()
    if (evicted) clearTimer(evicted.id)
  }
  toastList = next
  scheduleTimer(id, durationMs)
  emitChange()
  return id
}

export function dismissToast(id: string): void {
  if (!id) return
  removeToastInternal(id, false)
}

export function dismissToastByUser(id: string): void {
  if (!id) return
  removeToastInternal(id, true)
}

export function pauseToastTimer(id: string): void {
  const state = timers.get(id)
  if (!state || state.paused) return
  if (state.timerId !== undefined) {
    clearTimeout(state.timerId)
    state.timerId = undefined
  }
  const elapsed = Math.max(0, Date.now() - state.startedAt)
  state.remainingMs = Math.max(0, state.remainingMs - elapsed)
  state.paused = true
}

export function resumeToastTimer(id: string): void {
  const state = timers.get(id)
  if (!state || !state.paused) return
  state.paused = false
  const nextDelay = Math.max(MIN_RESUME_MS, state.remainingMs)
  state.startedAt = Date.now()
  state.timerId = setTimeout(() => {
    removeToastInternal(id, true)
  }, nextDelay)
}

export function clearAllToasts(): void {
  for (const item of toastList) {
    clearTimer(item.id)
  }
  if (toastList.length === 0) return
  toastList = []
  emitChange()
}

export function getToastsSnapshot(): readonly ToastNotification[] {
  return toastList
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useToasts(): readonly ToastNotification[] {
  const [toasts, setToasts] = useState<readonly ToastNotification[]>(getToastsSnapshot)
  useEffect(() => {
    setToasts(getToastsSnapshot())
    return subscribeToasts(() => {
      setToasts(getToastsSnapshot())
    })
  }, [])
  return toasts
}

function ToastToneIcon({ tone }: { readonly tone: ToastTone }) {
  if (tone === 'error') {
    return (
      <svg width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='8' r='6.25' stroke='currentColor' strokeWidth='1.4' />
        <path d='M8 4.75V8.5' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
        <circle cx='8' cy='11.2' r='0.85' fill='currentColor' />
      </svg>
    )
  }
  if (tone === 'warning') {
    return (
      <svg width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M7.14 2.72a1 1 0 0 1 1.72 0l5.2 8.95A1 1 0 0 1 13.2 13.2H2.8a1 1 0 0 1-.86-1.53l5.2-8.95Z'
          stroke='currentColor'
          strokeWidth='1.35'
          strokeLinejoin='round'
        />
        <path d='M8 6.1V9.1' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
        <circle cx='8' cy='11.15' r='0.78' fill='currentColor' />
      </svg>
    )
  }
  return (
    <svg width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='6.25' stroke='currentColor' strokeWidth='1.4' />
      <path d='M8 7.3V11.1' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
      <circle cx='8' cy='5.1' r='0.8' fill='currentColor' />
    </svg>
  )
}

function ToastCloseIcon() {
  return (
    <svg width='12' height='12' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 3L9 9M9 3L3 9'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function ToastViewport({
  dismissLabel = 'Dismiss',
  regionLabel = 'Notifications',
}: {
  readonly dismissLabel?: string
  readonly regionLabel?: string
}) {
  const toasts = useToasts()
  if (toasts.length === 0) return null

  return (
    <div className='cx-toast-viewport' role='region' aria-label={regionLabel}>
      {toasts.map(toast => (
        <div
          key={toast.id}
          className='cx-toast-card'
          data-toast-id={toast.id}
          data-toast-tone={toast.tone}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
          onMouseEnter={() => pauseToastTimer(toast.id)}
          onMouseLeave={() => resumeToastTimer(toast.id)}
          onFocus={() => pauseToastTimer(toast.id)}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              resumeToastTimer(toast.id)
            }
          }}
        >
          <span className='cx-toast-icon' aria-hidden='true'>
            <ToastToneIcon tone={toast.tone} />
          </span>
          <div className='cx-toast-body'>
            <p className='cx-toast-message'>{toast.message}</p>
            {toast.action && (
              <button
                type='button'
                className='cx-toast-action'
                disabled={toast.action.disabled}
                onClick={() => {
                  const action = toast.action
                  dismissToast(toast.id)
                  action?.onClick()
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
          <button
            type='button'
            className='cx-toast-dismiss'
            aria-label={dismissLabel}
            title={dismissLabel}
            onClick={() => dismissToastByUser(toast.id)}
          >
            <ToastCloseIcon />
          </button>
        </div>
      ))}
    </div>
  )
}
