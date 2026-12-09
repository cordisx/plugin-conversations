export const ARCHIVE_CONFIRM_TIMEOUT_MS = 5000
export const ARCHIVE_CONFIRM_LEAVE_DELAY_MS = 260

type TimerHandle = ReturnType<typeof setTimeout>

export type InlineArchiveConfirmOptions = {
  readonly onArmedChange: (armed: boolean) => void
  readonly onConfirm: () => void
  readonly timeoutMs?: number
  readonly leaveDelayMs?: number
  readonly setTimer?: (callback: () => void, ms: number) => TimerHandle
  readonly clearTimer?: (handle: TimerHandle) => void
}

export type InlineArchivePressResult = 'ignored' | 'armed' | 'confirmed'

export type InlineArchiveConfirmController = {
  readonly isArmed: () => boolean
  readonly press: (
    input: { readonly requiresConfirmation: boolean; readonly disabled?: boolean },
  ) => InlineArchivePressResult
  readonly disarm: () => void
  readonly handleEscape: () => boolean
  readonly handleOutsidePointerDown: (isInsideButton: boolean) => boolean
  readonly handleButtonBlur: (relatedTargetInsideButton: boolean) => boolean
  readonly handleRowMouseLeave: () => void
  readonly handleRowMouseEnter: () => void
  readonly dispose: () => void
}

/**
 * Pure two-step inline confirmation controller for sidebar conversation archiving.
 * Click 1 arms the button inline; Click 2 disarms and confirms without opening a modal dialog.
 * Automatically disarms on Escape, outside click/blur, pointer leave, timeout, or unmount.
 */
export function createInlineArchiveConfirmController(
  options: InlineArchiveConfirmOptions,
): InlineArchiveConfirmController {
  const timeoutMs = options.timeoutMs ?? ARCHIVE_CONFIRM_TIMEOUT_MS
  const leaveDelayMs = options.leaveDelayMs ?? ARCHIVE_CONFIRM_LEAVE_DELAY_MS
  const setTimer = options.setTimer ?? ((cb, ms) => globalThis.setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? (handle => globalThis.clearTimeout(handle))

  let armed = false
  let autoDisarmTimer: TimerHandle | null = null
  let leaveTimer: TimerHandle | null = null

  const clearAutoDisarmTimer = () => {
    if (autoDisarmTimer !== null) {
      clearTimer(autoDisarmTimer)
      autoDisarmTimer = null
    }
  }

  const clearLeaveTimer = () => {
    if (leaveTimer !== null) {
      clearTimer(leaveTimer)
      leaveTimer = null
    }
  }

  const clearAllTimers = () => {
    clearAutoDisarmTimer()
    clearLeaveTimer()
  }

  const disarm = () => {
    clearAllTimers()
    if (!armed) return
    armed = false
    options.onArmedChange(false)
  }

  const arm = () => {
    clearAllTimers()
    armed = true
    options.onArmedChange(true)
    if (timeoutMs > 0) {
      autoDisarmTimer = setTimer(() => {
        autoDisarmTimer = null
        disarm()
      }, timeoutMs)
    }
  }

  return {
    isArmed: () => armed,
    press({ requiresConfirmation, disabled = false }) {
      if (disabled) return 'ignored'
      if (!requiresConfirmation) {
        disarm()
        options.onConfirm()
        return 'confirmed'
      }
      if (!armed) {
        arm()
        return 'armed'
      }
      disarm()
      options.onConfirm()
      return 'confirmed'
    },
    disarm,
    handleEscape() {
      if (!armed) return false
      disarm()
      return true
    },
    handleOutsidePointerDown(isInsideButton) {
      if (!armed || isInsideButton) return false
      disarm()
      return true
    },
    handleButtonBlur(relatedTargetInsideButton) {
      if (!armed || relatedTargetInsideButton) return false
      disarm()
      return true
    },
    handleRowMouseLeave() {
      if (!armed) return
      clearLeaveTimer()
      if (leaveDelayMs <= 0) {
        disarm()
        return
      }
      leaveTimer = setTimer(() => {
        leaveTimer = null
        disarm()
      }, leaveDelayMs)
    },
    handleRowMouseEnter() {
      clearLeaveTimer()
    },
    dispose() {
      clearAllTimers()
      armed = false
    },
  }
}
