import { isImeComposingEvent } from './ime-composition.js'

export type RunningSubmitBehavior = 'steer' | 'queue'

export const DEFAULT_RUNNING_SUBMIT_BEHAVIOR: RunningSubmitBehavior = 'steer'
export const DEFAULT_STEER_SHORTCUT = 'Mod+Alt+Enter'
export const DEFAULT_QUEUE_SHORTCUT = 'Mod+Shift+Enter'
export const DEFAULT_SEND_SHORTCUT = 'Mod+Enter'

export type ComposerSubmitShortcutConfig = {
  /** Default action for primary button and Mod+Enter while a turn is running. */
  readonly runningSubmitDefault: RunningSubmitBehavior
  /** Dedicated shortcut for direct Steer while running (empty string disables). */
  readonly steerShortcut: string
  /** Dedicated shortcut for Enqueue while running (empty string disables). */
  readonly queueShortcut: string
}

export const DEFAULT_COMPOSER_SUBMIT_SHORTCUT_CONFIG: ComposerSubmitShortcutConfig = Object.freeze({
  runningSubmitDefault: DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  steerShortcut: DEFAULT_STEER_SHORTCUT,
  queueShortcut: DEFAULT_QUEUE_SHORTCUT,
})

export type ShortcutKeyboardEventLike = {
  readonly key: string
  readonly code?: string
  readonly keyCode?: number
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly isComposing?: boolean
  readonly nativeEvent?: { readonly isComposing?: boolean; readonly keyCode?: number; readonly key?: string }
}

export type RunningSubmitCapabilities = {
  /** Whether the active runtime supports mid-turn steering (false on interrupt-only/v1). */
  readonly canSteer: boolean
  /** Whether steering can execute right now (draft ready, turns.control allowed, not disabled). */
  readonly canSteerNow: boolean
  /** Whether enqueuing can execute right now (draft ready, turns.submit allowed, not disabled). */
  readonly canQueueNow: boolean
}

type ParsedShortcut = {
  readonly mod: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly key: string
}

const BARE_MODIFIER_KEYS = new Set([
  'Meta',
  'Control',
  'Alt',
  'Shift',
  'OS',
  'Hyper',
  'Super',
  'CapsLock',
  'Fn',
  'FnLock',
  'NumLock',
  'ScrollLock',
  'Dead',
  'Process',
  'Unidentified',
])

const NON_PRINTABLE_MAIN_KEYS = new Set([
  'Enter',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
])

const CODE_TO_KEY: Readonly<Record<string, string>> = {
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Space: 'Space',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
}

const ALLOWED_PUNCTUATION = new Set([',', '.', '/', ';', '[', ']', '\\', '-', '=', '`'])

function normalizeMainKeyToken(rawKey: string, code?: string): string | undefined {
  const trimmed = rawKey === ' ' ? ' ' : rawKey.trim()
  if (!trimmed || BARE_MODIFIER_KEYS.has(trimmed)) return undefined
  if (trimmed === 'Escape' || trimmed === 'Esc' || trimmed === 'Backspace' || trimmed === 'Delete') return undefined

  const lower = trimmed.toLowerCase()
  if (lower === 'enter' || lower === 'return' || trimmed === '↵') return 'Enter'
  if (lower === 'tab' || trimmed === '⇥') return 'Tab'
  if (trimmed === ' ' || lower === 'space' || lower === 'spacebar') return 'Space'
  if (lower === 'arrowup' || lower === 'up' || trimmed === '↑') return 'ArrowUp'
  if (lower === 'arrowdown' || lower === 'down' || trimmed === '↓') return 'ArrowDown'
  if (lower === 'arrowleft' || lower === 'left' || trimmed === '←') return 'ArrowLeft'
  if (lower === 'arrowright' || lower === 'right' || trimmed === '→') return 'ArrowRight'

  const fnMatch = /^f([1-9]|1[0-2])$/i.exec(trimmed)
  if (fnMatch) return `F${fnMatch[1]}`

  if (/^[a-zA-Z]$/.test(trimmed)) return trimmed.toUpperCase()
  if (/^[0-9]$/.test(trimmed)) return trimmed
  if (ALLOWED_PUNCTUATION.has(trimmed)) return trimmed

  // Fallback to physical key code (essential on macOS when Option/Alt produces composed characters).
  if (code) {
    const keyCodeMatch = /^Key([A-Z])$/.exec(code)
    if (keyCodeMatch) return keyCodeMatch[1]
    const digitCodeMatch = /^Digit([0-9])$/.exec(code)
    if (digitCodeMatch) return digitCodeMatch[1]
    const fnCodeMatch = /^F([1-9]|1[0-2])$/.exec(code)
    if (fnCodeMatch) return `F${fnCodeMatch[1]}`
    const mapped = CODE_TO_KEY[code]
    if (mapped) return mapped
  }
  return undefined
}

function isValidModifierCombination(parsed: ParsedShortcut): boolean {
  if (parsed.mod || parsed.alt) return true
  return parsed.shift && NON_PRINTABLE_MAIN_KEYS.has(parsed.key)
}

function formatCanonicalShortcut(parsed: ParsedShortcut): string {
  const parts: string[] = []
  if (parsed.mod) parts.push('Mod')
  if (parsed.alt) parts.push('Alt')
  if (parsed.shift) parts.push('Shift')
  parts.push(parsed.key)
  return parts.join('+')
}

function parseShortcutString(raw: string): ParsedShortcut | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const tokens = trimmed.split('+').map(part => part.trim()).filter(Boolean)
  if (tokens.length < 2) return undefined

  let mod = false
  let alt = false
  let shift = false
  let key: string | undefined

  for (const token of tokens) {
    const lower = token.toLowerCase()
    if (
      lower === 'mod' || lower === 'meta' || lower === 'cmd' || lower === 'command'
      || lower === 'super' || lower === 'ctrl' || lower === 'control' || token === '⌘' || token === '⌃'
    ) {
      mod = true
      continue
    }
    if (lower === 'alt' || lower === 'option' || lower === 'opt' || token === '⌥') {
      alt = true
      continue
    }
    if (lower === 'shift' || token === '⇧') {
      shift = true
      continue
    }
    if (key !== undefined) return undefined
    const normalizedKey = normalizeMainKeyToken(token)
    if (!normalizedKey) return undefined
    key = normalizedKey
  }

  if (!key) return undefined
  const parsed: ParsedShortcut = { mod, alt, shift, key }
  return isValidModifierCombination(parsed) ? parsed : undefined
}

export function normalizeRunningSubmitBehavior(raw: unknown): RunningSubmitBehavior {
  return raw === 'queue' ? 'queue' : DEFAULT_RUNNING_SUBMIT_BEHAVIOR
}

/**
 * Normalize a shortcut binding string to canonical `Mod+Alt+Shift+Key` form.
 * Empty string `''` is preserved as explicitly disabled/cleared.
 * Undefined, null, or malformed values fall back to `fallback`.
 */
export function normalizeShortcutBinding(raw: unknown, fallback = ''): string {
  if (raw === undefined || raw === null || typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  const parsed = parseShortcutString(trimmed)
  return parsed ? formatCanonicalShortcut(parsed) : fallback
}

export function normalizeComposerSubmitShortcutConfig(raw: unknown): ComposerSubmitShortcutConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return DEFAULT_COMPOSER_SUBMIT_SHORTCUT_CONFIG
  }
  return {
    runningSubmitDefault: normalizeRunningSubmitBehavior(Reflect.get(raw, 'runningSubmitDefault')),
    steerShortcut: normalizeShortcutBinding(Reflect.get(raw, 'steerShortcut'), DEFAULT_STEER_SHORTCUT),
    queueShortcut: normalizeShortcutBinding(Reflect.get(raw, 'queueShortcut'), DEFAULT_QUEUE_SHORTCUT),
  }
}

export function isMacPlatform(
  nav?: { readonly platform?: string; readonly userAgent?: string },
): boolean {
  const source = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined)
  if (!source) return false
  const probe = `${source.platform ?? ''} ${source.userAgent ?? ''}`
  return /Mac|iPhone|iPad|iPod/i.test(probe)
}

const MAC_KEY_SYMBOLS: Readonly<Record<string, string>> = {
  Enter: '↵',
  Tab: '⇥',
  Space: 'Space',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}

export function formatShortcutForDisplay(
  binding: string,
  options?: { readonly mac?: boolean },
): string {
  const parsed = parseShortcutString(binding)
  if (!parsed) return ''
  const mac = options?.mac ?? isMacPlatform()
  if (mac) {
    const parts: string[] = []
    if (parsed.mod) parts.push('⌘')
    if (parsed.alt) parts.push('⌥')
    if (parsed.shift) parts.push('⇧')
    parts.push(MAC_KEY_SYMBOLS[parsed.key] ?? parsed.key)
    return parts.join('')
  }
  const parts: string[] = []
  if (parsed.mod) parts.push('Ctrl')
  if (parsed.alt) parts.push('Alt')
  if (parsed.shift) parts.push('Shift')
  parts.push(parsed.key)
  return parts.join('+')
}

export function hasSubmitShortcutConflict(steerShortcut: string, queueShortcut: string): boolean {
  const normalizedSteer = normalizeShortcutBinding(steerShortcut, '')
  const normalizedQueue = normalizeShortcutBinding(queueShortcut, '')
  return normalizedSteer !== '' && normalizedSteer === normalizedQueue
}

function isEventComposing(event: ShortcutKeyboardEventLike): boolean {
  return isImeComposingEvent(event)
}

/**
 * Convert a keyboard event into a canonical shortcut binding for Settings key-recording:
 * - Returns canonical string (e.g. `'Mod+Alt+Enter'`) when a valid modifier+key combo is pressed.
 * - Returns `''` when unmodified `Backspace` or `Delete` is pressed (clears the shortcut).
 * - Returns `undefined` when the key should be ignored (bare modifiers, IME composing, Escape, or bare typing keys).
 */
export function parseKeyboardEventToShortcut(event: ShortcutKeyboardEventLike): string | undefined {
  if (isEventComposing(event)) return undefined
  const mod = Boolean(event.metaKey || event.ctrlKey)
  const alt = Boolean(event.altKey)
  const shift = Boolean(event.shiftKey)

  if ((event.key === 'Backspace' || event.key === 'Delete') && !mod && !alt && !shift) {
    return ''
  }
  if (BARE_MODIFIER_KEYS.has(event.key) || event.key === 'Escape') {
    return undefined
  }

  const key = normalizeMainKeyToken(event.key, event.code)
  if (!key) return undefined
  const parsed: ParsedShortcut = { mod, alt, shift, key }
  if (!isValidModifierCombination(parsed)) return undefined
  return formatCanonicalShortcut(parsed)
}

export function matchesShortcutEvent(event: ShortcutKeyboardEventLike, binding: string): boolean {
  if (isEventComposing(event)) return false
  const parsed = parseShortcutString(binding)
  if (!parsed) return false

  const mod = Boolean(event.metaKey || event.ctrlKey)
  const alt = Boolean(event.altKey)
  const shift = Boolean(event.shiftKey)
  if (mod !== parsed.mod || alt !== parsed.alt || shift !== parsed.shift) return false

  const eventKey = normalizeMainKeyToken(event.key, event.code)
  return eventKey === parsed.key
}

/**
 * Resolve which running-turn submit action (`'steer'` or `'queue'`) a keyboard event triggers:
 * 1. Explicit `steerShortcut` match -> `'steer'` (only when `canSteer && canSteerNow`).
 * 2. Explicit `queueShortcut` match -> `'queue'` (only when `canQueueNow`).
 * 3. Standard `Mod+Enter` -> dispatches `runningSubmitDefault`, falling back to `'queue'`
 *    when `'steer'` is unavailable (e.g. on `interrupt-only/v1` runtimes).
 */
export function resolveRunningSubmitShortcutAction(
  event: ShortcutKeyboardEventLike,
  prefs: Partial<ComposerSubmitShortcutConfig> | undefined,
  caps: RunningSubmitCapabilities,
): RunningSubmitBehavior | undefined {
  if (isEventComposing(event)) return undefined
  const config = normalizeComposerSubmitShortcutConfig(prefs)
  const matchedSteer = config.steerShortcut !== '' && matchesShortcutEvent(event, config.steerShortcut)
  const matchedQueue = config.queueShortcut !== '' && matchesShortcutEvent(event, config.queueShortcut)

  if (matchedSteer && !matchedQueue) {
    return caps.canSteer && caps.canSteerNow ? 'steer' : undefined
  }
  if (matchedQueue && !matchedSteer) {
    return caps.canQueueNow ? 'queue' : undefined
  }
  if (matchesShortcutEvent(event, DEFAULT_SEND_SHORTCUT) || (matchedSteer && matchedQueue)) {
    if (config.runningSubmitDefault === 'queue') {
      return caps.canQueueNow ? 'queue' : undefined
    }
    if (caps.canSteer && caps.canSteerNow) return 'steer'
    if (caps.canQueueNow) return 'queue'
    return undefined
  }
  return undefined
}

function joinUniqueLabels(labels: readonly string[]): string {
  const unique: string[] = []
  for (const label of labels) {
    if (label && !unique.includes(label)) unique.push(label)
  }
  return unique.join(' / ')
}

/** Format effective tooltip shortcut labels for primary Send / Steer / Queue composer buttons. */
export function formatComposerPrimaryShortcutLabels(
  prefs: Partial<ComposerSubmitShortcutConfig> | undefined,
  options?: { readonly mac?: boolean; readonly canSteer?: boolean },
): { readonly send: string; readonly steer: string; readonly queue: string } {
  const config = normalizeComposerSubmitShortcutConfig(prefs)
  const displayOptions = options?.mac === undefined ? undefined : { mac: options.mac }
  const sendLabel = formatShortcutForDisplay(DEFAULT_SEND_SHORTCUT, displayOptions)
  const steerDedicated = formatShortcutForDisplay(config.steerShortcut, displayOptions)
  const queueDedicated = formatShortcutForDisplay(config.queueShortcut, displayOptions)
  const defaultFallsBackToQueue = config.runningSubmitDefault === 'steer' && options?.canSteer === false

  const steer = config.runningSubmitDefault === 'steer'
    ? joinUniqueLabels([sendLabel, steerDedicated])
    : steerDedicated
  const queue = config.runningSubmitDefault === 'queue' || defaultFallsBackToQueue
    ? joinUniqueLabels([sendLabel, queueDedicated])
    : queueDedicated

  return { send: sendLabel, steer, queue }
}
