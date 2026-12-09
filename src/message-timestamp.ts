import { useEffect, useState } from 'cordisx/react'
import type { Copy } from './locales.js'

export type TimestampLocale = 'zh' | 'en'

export const RELATIVE_TIME_LIVE_WINDOW_MS = 10 * 60 * 1000
export const RELATIVE_TIME_TICK_INTERVAL_MS = 15_000
export const FUTURE_CLOCK_SKEW_CLAMP_MS = 60_000

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

export function resolveTimestampLocale(t: Copy): TimestampLocale {
  return t('message.time.locale') === 'en' ? 'en' : 'zh'
}

function parseTimestampValue(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : undefined
  }
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) && ms > 0 ? ms : undefined
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
  }
  return undefined
}

function readObjectTimestamp(obj: unknown, keys: readonly string[]): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  for (const key of keys) {
    const ms = parseTimestampValue(Reflect.get(obj, key))
    if (ms !== undefined) return ms
  }
  return undefined
}

/**
 * Resolve a message's effective timestamp (epoch ms) with strict precedence:
 * `item.completedAt ?? item.startedAt ?? turn.completedAt ?? turn.startedAt`,
 * falling back to `createdAt`/`timestamp` only if all four primary fields are absent.
 */
export function resolveMessageTimestamp(item: unknown, turn?: unknown): number | undefined {
  return (
    readObjectTimestamp(item, ['completedAt', 'startedAt'])
      ?? readObjectTimestamp(turn, ['completedAt', 'startedAt'])
      ?? readObjectTimestamp(item, ['createdAt', 'timestamp'])
      ?? readObjectTimestamp(turn, ['createdAt', 'timestamp'])
  )
}

/**
 * Format a message timestamp across 7 relative/calendar tiers:
 * 1. `< 60s` (clamping `< 1s` & tiny clock skew): `N 秒前` / `Ns ago`
 * 2. `60s <= diff < 10min`: `N 分钟前` / `Nm ago`
 * 3. Same local calendar day (`>= 10min`): `今天 HH:mm` / `Today HH:mm`
 * 4. Same local Mon-Sun calendar week (earlier day): `星期一`..`星期日` / `Mon`..`Sun`
 * 5. Same local year & month (earlier than this week): `${day}号` / `${monthShort} ${day}`
 * 6. Same local year (earlier month): `${month}月${day}号` / `${monthShort} ${day}`
 * 7. Previous year or earlier: `${year}年${month}月${day}号` / `YYYY-MM-DD`
 */
export function formatRelativeMessageTimestamp(
  tsMs: number,
  nowMs: number,
  locale: TimestampLocale = 'zh',
): string {
  const diffMs = nowMs - tsMs
  if (diffMs >= -FUTURE_CLOCK_SKEW_CLAMP_MS && diffMs < 60_000) {
    const seconds = Math.max(1, Math.floor(diffMs / 1000))
    return locale === 'en' ? `${seconds}s ago` : `${seconds} 秒前`
  }
  if (diffMs >= 60_000 && diffMs < RELATIVE_TIME_LIVE_WINDOW_MS) {
    const minutes = Math.floor(diffMs / 60_000)
    return locale === 'en' ? `${minutes}m ago` : `${minutes} 分钟前`
  }

  const ts = new Date(tsMs)
  const now = new Date(nowMs)
  const tsYear = ts.getFullYear()
  const tsMonth = ts.getMonth()
  const tsDay = ts.getDate()
  const nowYear = now.getFullYear()
  const nowMonth = now.getMonth()
  const nowDay = now.getDate()

  if (tsYear === nowYear && tsMonth === nowMonth && tsDay === nowDay) {
    const hhmm = `${pad2(ts.getHours())}:${pad2(ts.getMinutes())}`
    return locale === 'en' ? `Today ${hhmm}` : `今天 ${hhmm}`
  }

  const monOffset = (now.getDay() + 6) % 7
  const weekStartMs = new Date(nowYear, nowMonth, nowDay - monOffset, 0, 0, 0, 0).getTime()
  const todayStartMs = new Date(nowYear, nowMonth, nowDay, 0, 0, 0, 0).getTime()
  if (tsMs >= weekStartMs && tsMs < todayStartMs) {
    return locale === 'en' ? WEEKDAYS_EN[ts.getDay()]! : WEEKDAYS_ZH[ts.getDay()]!
  }

  if (tsYear === nowYear && tsMonth === nowMonth) {
    return locale === 'en' ? `${MONTHS_EN[tsMonth]!} ${tsDay}` : `${tsDay}号`
  }

  if (tsYear === nowYear) {
    return locale === 'en' ? `${MONTHS_EN[tsMonth]!} ${tsDay}` : `${tsMonth + 1}月${tsDay}号`
  }

  return locale === 'en'
    ? `${tsYear}-${pad2(tsMonth + 1)}-${pad2(tsDay)}`
    : `${tsYear}年${tsMonth + 1}月${tsDay}号`
}

/** Format complete local date, weekday, and HH:mm:ss timestamp for hover tooltips and popovers. */
export function formatMessageTimestampDetail(tsMs: number, locale: TimestampLocale = 'zh'): string {
  const date = new Date(tsMs)
  const year = date.getFullYear()
  const month = pad2(date.getMonth() + 1)
  const day = pad2(date.getDate())
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  if (locale === 'en') {
    return `${year}-${month}-${day} (${WEEKDAYS_EN[date.getDay()]!}) ${time}`
  }
  return `${year}年${month}月${day}日 ${WEEKDAYS_ZH[date.getDay()]!} ${time}`
}

/** Build native `title` tooltip text combining full timestamp, optional message ID, and interaction hint. */
export function formatMessageTimestampTitle(input: {
  readonly fullDetail: string
  readonly messageId?: string
  readonly hint: string
}): string {
  return input.messageId
    ? `${input.fullDetail}\nID: ${input.messageId}\n${input.hint}`
    : `${input.fullDetail}\n${input.hint}`
}

/** Return true only when a timestamp is inside the `< 10min` relative refresh window. */
export function needsLiveRelativeTick(timestampMs: number | undefined, nowMs: number): boolean {
  if (timestampMs === undefined || !Number.isFinite(timestampMs)) return false
  const diffMs = nowMs - timestampMs
  return diffMs >= -FUTURE_CLOCK_SKEW_CLAMP_MS && diffMs < RELATIVE_TIME_LIVE_WINDOW_MS
}

type TimerHandle = ReturnType<typeof globalThis.setInterval>

export type RelativeTimeTicker = {
  readonly subscribe: (timestampMs: number, listener: (nowMs: number) => void) => () => void
  readonly isRunning: () => boolean
  readonly subscriberCount: () => number
}

/**
 * Shared single-timer ticker that runs a 15s interval ONLY while at least one mounted
 * subscriber holds a `< 10min` timestamp; automatically stops when all timestamps age out.
 */
export function createRelativeTimeTicker(options?: {
  readonly now?: () => number
  readonly setIntervalFn?: (callback: () => void, ms: number) => TimerHandle
  readonly clearIntervalFn?: (handle: TimerHandle) => void
  readonly intervalMs?: number
}): RelativeTimeTicker {
  const nowFn = options?.now ?? (() => Date.now())
  const setIntervalFn: (callback: () => void, ms: number) => TimerHandle = options?.setIntervalFn
    ?? ((callback, ms) => globalThis.setInterval(callback, ms))
  const clearIntervalFn: (handle: TimerHandle) => void = options?.clearIntervalFn
    ?? (handle => globalThis.clearInterval(handle))
  const intervalMs = options?.intervalMs ?? RELATIVE_TIME_TICK_INTERVAL_MS

  const subscribers = new Map<(nowMs: number) => void, number>()
  let timer: TimerHandle | undefined

  const stopTimer = () => {
    if (timer !== undefined) {
      clearIntervalFn(timer)
      timer = undefined
    }
  }

  const hasLiveSubscriber = (nowMs: number): boolean => {
    for (const tsMs of subscribers.values()) {
      if (needsLiveRelativeTick(tsMs, nowMs)) return true
    }
    return false
  }

  const ensureTimer = () => {
    if (timer !== undefined) return
    if (!hasLiveSubscriber(nowFn())) return
    timer = setIntervalFn(() => {
      const currentNow = nowFn()
      for (const listener of Array.from(subscribers.keys())) {
        listener(currentNow)
      }
      if (!hasLiveSubscriber(currentNow)) {
        stopTimer()
      }
    }, intervalMs)
  }

  return {
    subscribe(timestampMs, listener) {
      if (!needsLiveRelativeTick(timestampMs, nowFn())) {
        return () => {}
      }
      subscribers.set(listener, timestampMs)
      ensureTimer()
      return () => {
        subscribers.delete(listener)
        if (subscribers.size === 0 || !hasLiveSubscriber(nowFn())) {
          stopTimer()
        }
      }
    },
    isRunning: () => timer !== undefined,
    subscriberCount: () => subscribers.size,
  }
}

const sharedRelativeTimeTicker = createRelativeTimeTicker()

/**
 * Lightweight hook returning the current timestamp (ms) that subscribes to the shared 15s ticker
 * ONLY when `timestampMs` is `< 10min` old (zero timers allocated for older messages).
 */
export function useRelativeTimeNow(timestampMs: number | undefined): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const effectiveNow = timestampMs !== undefined && timestampMs > nowMs ? Date.now() : nowMs
  const live = needsLiveRelativeTick(timestampMs, effectiveNow)

  useEffect(() => {
    if (!live || timestampMs === undefined) return
    return sharedRelativeTimeTicker.subscribe(timestampMs, nextNow => {
      setNowMs(nextNow)
    })
  }, [live, timestampMs])

  return effectiveNow
}

export type MessageContextMetaHeader = {
  readonly timestampText?: string
  readonly relativeText?: string
  readonly messageId?: string
}

/** Build read-only metadata header data for the message right-click context menu. */
export function buildMessageContextMetaHeader(input: {
  readonly timestampMs?: number
  readonly nowMs?: number
  readonly locale: TimestampLocale
  readonly messageId?: string
}): MessageContextMetaHeader | undefined {
  const nowMs = input.nowMs ?? Date.now()
  const timestampText = input.timestampMs !== undefined
    ? formatMessageTimestampDetail(input.timestampMs, input.locale)
    : undefined
  const relativeText = input.timestampMs !== undefined
    ? formatRelativeMessageTimestamp(input.timestampMs, nowMs, input.locale)
    : undefined
  const messageId = input.messageId?.trim() || undefined
  if (!timestampText && !messageId) return undefined
  return {
    ...(timestampText ? { timestampText } : {}),
    ...(relativeText ? { relativeText } : {}),
    ...(messageId ? { messageId } : {}),
  }
}
