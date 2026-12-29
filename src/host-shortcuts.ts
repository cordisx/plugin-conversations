import { type RefObject, useEffect, useMemo } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import {
  type ComposerSubmitShortcutConfig,
  DEFAULT_QUEUE_SHORTCUT,
  DEFAULT_STEER_SHORTCUT,
  type RunningSubmitBehavior,
  type RunningSubmitCapabilities,
} from './composer-submit-preferences.js'

export type ShortcutPlatform = 'mac' | 'other'

export type LocalizedShortcutText =
  | string
  | {
    readonly 'zh-CN'?: string
    readonly 'en-US'?: string
    readonly default?: string
  }

export type PlatformShortcutDefault =
  | string
  | {
    readonly mac?: string
    readonly default: string
  }

export type ShortcutSceneDescriptor = {
  readonly id: string
  readonly label: LocalizedShortcutText
  readonly description?: LocalizedShortcutText
  readonly order?: number
}

export type ShortcutDefinition = {
  readonly id: string
  readonly pluginId: string
  readonly pluginLabel: LocalizedShortcutText
  readonly scene: ShortcutSceneDescriptor
  readonly label: LocalizedShortcutText
  readonly description?: LocalizedShortcutText
  readonly defaultBinding: PlatformShortcutDefault
  readonly allowedPresets?: readonly string[]
  readonly restrictToPresets?: boolean
  readonly allowEmpty?: boolean
  readonly order?: number
}

export type ShortcutKeyboardEventLike = {
  readonly key: string
  readonly code?: string
  readonly keyCode?: number
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly isComposing?: boolean
  readonly nativeEvent?: {
    readonly isComposing?: boolean
    readonly keyCode?: number
  }
}

export type UseShortcutBindingOptions = {
  readonly fallback?: string
  readonly platform?: ShortcutPlatform
}

export type UseShortcutBindingsOptions<Id extends string = string> = {
  readonly fallbacks?: Partial<Record<Id, string>>
  readonly platform?: ShortcutPlatform
}

export type HostShortcutRuntimeLike = {
  readonly registerShortcutDefinitions?: (definitions: readonly ShortcutDefinition[]) => () => void
  readonly useRegisteredShortcuts?: (definitions: readonly ShortcutDefinition[]) => void
  readonly getShortcutBinding?: (id: string, options?: UseShortcutBindingOptions) => string
  readonly useShortcutBinding?: (id: string, options?: UseShortcutBindingOptions) => string
  readonly useShortcutBindings?: <Id extends string>(
    ids: readonly Id[],
    options?: UseShortcutBindingsOptions<Id>,
  ) => Readonly<Record<Id, string>>
  readonly matchesShortcutEvent?: (
    event: ShortcutKeyboardEventLike,
    binding: string,
    platform?: ShortcutPlatform,
  ) => boolean
  readonly formatShortcutLabel?: (binding: string, platform?: ShortcutPlatform) => string
}

export const COMPOSER_SEND_SHORTCUT_ID = 'conversations:composer.send' as const
export const COMPOSER_NEWLINE_SHORTCUT_ID = 'conversations:composer.newline' as const
export const COMPOSER_STEER_SHORTCUT_ID = 'conversations:composer.steer' as const
export const COMPOSER_QUEUE_SHORTCUT_ID = 'conversations:composer.queue' as const

export type ConversationsShortcutId =
  | typeof COMPOSER_SEND_SHORTCUT_ID
  | typeof COMPOSER_NEWLINE_SHORTCUT_ID
  | typeof COMPOSER_STEER_SHORTCUT_ID
  | typeof COMPOSER_QUEUE_SHORTCUT_ID

export const CONVERSATIONS_SHORTCUT_IDS: readonly ConversationsShortcutId[] = [
  COMPOSER_SEND_SHORTCUT_ID,
  COMPOSER_NEWLINE_SHORTCUT_ID,
  COMPOSER_STEER_SHORTCUT_ID,
  COMPOSER_QUEUE_SHORTCUT_ID,
]

const CONVERSATIONS_PLUGIN_LABEL: LocalizedShortcutText = {
  'zh-CN': '对话',
  'en-US': 'Conversations',
  default: 'Conversations',
}

export const COMPOSER_SEND_SCENE: ShortcutSceneDescriptor = {
  id: 'composer-send',
  label: {
    'zh-CN': '对话输入 · 发送与换行',
    'en-US': 'Composer · Send & Newline',
    default: 'Composer · Send & Newline',
  },
  description: {
    'zh-CN': '配置空闲对话与新建对话中的发送消息和换行按键',
    'en-US': 'Configure send and newline keys in idle and new conversations',
    default: 'Configure send and newline keys in idle and new conversations',
  },
  order: 10,
}

export const COMPOSER_RUNNING_SCENE: ShortcutSceneDescriptor = {
  id: 'composer-running',
  label: {
    'zh-CN': '对话运行中 · 引导与入队',
    'en-US': 'Running Turn · Steer & Queue',
    default: 'Running Turn · Steer & Queue',
  },
  description: {
    'zh-CN': '配置对话运行中即时引导 (Steer) 与下一轮入队 (Queue) 快捷键',
    'en-US': 'Configure mid-turn steer and next-turn queue shortcuts while running',
    default: 'Configure mid-turn steer and next-turn queue shortcuts while running',
  },
  order: 20,
}

export const CONVERSATIONS_SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  {
    id: COMPOSER_SEND_SHORTCUT_ID,
    pluginId: 'conversations',
    pluginLabel: CONVERSATIONS_PLUGIN_LABEL,
    scene: COMPOSER_SEND_SCENE,
    label: {
      'zh-CN': '发送消息',
      'en-US': 'Send message',
      default: 'Send message',
    },
    description: {
      'zh-CN': '在空闲对话或新建对话中提交消息（支持多组触发按键，用 | 分隔）',
      'en-US': 'Submit message in idle or new conversations (supports multiple triggers separated by |)',
      default: 'Submit message in idle or new conversations (supports multiple triggers separated by |)',
    },
    defaultBinding: 'Enter | Mod+Enter',
    allowedPresets: ['Enter', 'Mod+Enter', 'Ctrl+Enter'],
    order: 10,
  },
  {
    id: COMPOSER_NEWLINE_SHORTCUT_ID,
    pluginId: 'conversations',
    pluginLabel: CONVERSATIONS_PLUGIN_LABEL,
    scene: COMPOSER_SEND_SCENE,
    label: {
      'zh-CN': '换行',
      'en-US': 'Insert newline',
      default: 'Insert newline',
    },
    description: {
      'zh-CN': '在输入框内插入换行（当发送改为 ⌘/Ctrl+Enter 时，Enter 也可直接换行）',
      'en-US': 'Insert a newline in the composer (Enter also inserts a newline when Send is set to ⌘/Ctrl+Enter)',
      default: 'Insert a newline in the composer (Enter also inserts a newline when Send is set to ⌘/Ctrl+Enter)',
    },
    defaultBinding: 'Shift+Enter',
    allowedPresets: ['Shift+Enter', 'Enter', 'Alt+Enter'],
    order: 20,
  },
  {
    id: COMPOSER_STEER_SHORTCUT_ID,
    pluginId: 'conversations',
    pluginLabel: CONVERSATIONS_PLUGIN_LABEL,
    scene: COMPOSER_RUNNING_SCENE,
    label: {
      'zh-CN': '即时引导 (Steer)',
      'en-US': 'Steer running turn',
      default: 'Steer running turn',
    },
    description: {
      'zh-CN': '对话运行中将当前输入作为即时引导发给 Agent（支持多组触发按键，用 | 分隔）',
      'en-US':
        'Send the current input as a live steer while the agent is running (supports multiple triggers separated by |)',
      default:
        'Send the current input as a live steer while the agent is running (supports multiple triggers separated by |)',
    },
    defaultBinding: 'Enter | Mod+Enter',
    allowedPresets: ['Enter', 'Mod+Enter', 'Alt+Enter', 'Shift+Enter'],
    allowEmpty: true,
    order: 10,
  },
  {
    id: COMPOSER_QUEUE_SHORTCUT_ID,
    pluginId: 'conversations',
    pluginLabel: CONVERSATIONS_PLUGIN_LABEL,
    scene: COMPOSER_RUNNING_SCENE,
    label: {
      'zh-CN': '加入队列 (Queue)',
      'en-US': 'Queue for next turn',
      default: 'Queue for next turn',
    },
    description: {
      'zh-CN': '对话运行中将当前输入排入下一轮队列',
      'en-US': 'Queue the current input to send automatically on the next turn',
      default: 'Queue the current input to send automatically on the next turn',
    },
    defaultBinding: 'Alt+Enter',
    allowedPresets: ['Alt+Enter', 'Mod+Enter', 'Mod+Shift+Enter', 'Enter'],
    allowEmpty: true,
    order: 20,
  },
]

const DEFAULT_BINDING_BY_ID: Readonly<Record<ConversationsShortcutId, string>> = {
  [COMPOSER_SEND_SHORTCUT_ID]: 'Enter | Mod+Enter',
  [COMPOSER_NEWLINE_SHORTCUT_ID]: 'Shift+Enter',
  [COMPOSER_STEER_SHORTCUT_ID]: 'Enter | Mod+Enter',
  [COMPOSER_QUEUE_SHORTCUT_ID]: 'Alt+Enter',
}

let runtimeOverrideForTests: HostShortcutRuntimeLike | undefined

/** Test seam allowing unit tests to exercise both Host SDK and older-Host fallback paths. */
export function setHostShortcutRuntimeOverrideForTests(override: HostShortcutRuntimeLike | undefined): void {
  runtimeOverrideForTests = override
}

function readUiFunction<Fn>(key: string): Fn | undefined {
  const candidate = Reflect.get(cordisxUi, key)
  return typeof candidate === 'function' ? (candidate as Fn) : undefined
}

export function resolveHostShortcutRuntime(): HostShortcutRuntimeLike {
  if (runtimeOverrideForTests !== undefined) return runtimeOverrideForTests
  return {
    registerShortcutDefinitions: readUiFunction<HostShortcutRuntimeLike['registerShortcutDefinitions']>(
      'registerShortcutDefinitions',
    ),
    useRegisteredShortcuts: readUiFunction<HostShortcutRuntimeLike['useRegisteredShortcuts']>('useRegisteredShortcuts'),
    getShortcutBinding: readUiFunction<HostShortcutRuntimeLike['getShortcutBinding']>('getShortcutBinding'),
    useShortcutBinding: readUiFunction<HostShortcutRuntimeLike['useShortcutBinding']>('useShortcutBinding'),
    useShortcutBindings: readUiFunction<HostShortcutRuntimeLike['useShortcutBindings']>('useShortcutBindings'),
    matchesShortcutEvent: readUiFunction<HostShortcutRuntimeLike['matchesShortcutEvent']>('matchesShortcutEvent'),
    formatShortcutLabel: readUiFunction<HostShortcutRuntimeLike['formatShortcutLabel']>('formatShortcutLabel'),
  }
}

export function hasHostShortcutsSdk(): boolean {
  const runtime = resolveHostShortcutRuntime()
  return typeof runtime.registerShortcutDefinitions === 'function'
    && typeof runtime.useShortcutBindings === 'function'
}

export function detectShortcutPlatform(
  nav?: { readonly platform?: string; readonly userAgent?: string },
): ShortcutPlatform {
  const source = nav ?? (typeof navigator !== 'undefined' ? navigator : undefined)
  if (!source) return 'other'
  const probe = `${source.platform ?? ''} ${source.userAgent ?? ''}`
  return /Mac|iPhone|iPad|iPod/i.test(probe) ? 'mac' : 'other'
}

type ParsedHostShortcut = {
  readonly mod: boolean
  readonly ctrl: boolean
  readonly meta: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly key: string
}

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

function normalizeKeyToken(rawKey: string, code?: string): string | undefined {
  const trimmed = rawKey === ' ' ? ' ' : rawKey.trim()
  if (!trimmed) return undefined
  const lower = trimmed.toLowerCase()
  if (lower === 'enter' || lower === 'return' || trimmed === '↵') return 'Enter'
  if (lower === 'tab' || trimmed === '⇥') return 'Tab'
  if (trimmed === ' ' || lower === 'space' || lower === 'spacebar') return 'Space'
  if (lower === 'escape' || lower === 'esc') return 'Escape'
  if (lower === 'arrowup' || lower === 'up' || trimmed === '↑') return 'ArrowUp'
  if (lower === 'arrowdown' || lower === 'down' || trimmed === '↓') return 'ArrowDown'
  if (lower === 'arrowleft' || lower === 'left' || trimmed === '←') return 'ArrowLeft'
  if (lower === 'arrowright' || lower === 'right' || trimmed === '→') return 'ArrowRight'
  const fnMatch = /^f([1-9]|1[0-2])$/i.exec(trimmed)
  if (fnMatch) return `F${fnMatch[1]}`
  if (/^[a-zA-Z]$/.test(trimmed)) return trimmed.toUpperCase()
  if (/^[0-9]$/.test(trimmed)) return trimmed
  if (ALLOWED_PUNCTUATION.has(trimmed)) return trimmed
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

export function parseHostShortcutBinding(raw: string): ParsedHostShortcut | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const tokens = trimmed.split('+').map(part => part.trim()).filter(Boolean)
  if (tokens.length === 0) return undefined

  let mod = false
  let ctrl = false
  let meta = false
  let alt = false
  let shift = false
  let key: string | undefined

  for (const token of tokens) {
    const lower = token.toLowerCase()
    if (lower === 'mod') {
      mod = true
      continue
    }
    if (lower === 'ctrl' || lower === 'control' || token === '⌃') {
      ctrl = true
      continue
    }
    if (lower === 'meta' || lower === 'cmd' || lower === 'command' || lower === 'super' || token === '⌘') {
      meta = true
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
    const normalized = normalizeKeyToken(token)
    if (!normalized) return undefined
    key = normalized
  }

  if (!key) return undefined
  return { mod, ctrl, meta, alt, shift, key }
}

function isImeComposing(event: ShortcutKeyboardEventLike): boolean {
  return Boolean(
    event.isComposing
      || event.nativeEvent?.isComposing
      || event.keyCode === 229
      || event.nativeEvent?.keyCode === 229
      || event.key === 'Process',
  )
}

export function splitHostShortcutBindings(raw: string): readonly string[] {
  return raw.split('|').map(part => part.trim()).filter(Boolean)
}

function fallbackMatchesSingleShortcutEvent(
  event: ShortcutKeyboardEventLike,
  chord: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): boolean {
  const parsed = parseHostShortcutBinding(chord)
  if (!parsed) return false

  const expectMeta = parsed.meta || (parsed.mod && platform === 'mac')
  const expectCtrl = parsed.ctrl || (parsed.mod && platform !== 'mac')
  const expectAlt = parsed.alt
  const expectShift = parsed.shift

  if (Boolean(event.metaKey) !== expectMeta) return false
  if (Boolean(event.ctrlKey) !== expectCtrl) return false
  if (Boolean(event.altKey) !== expectAlt) return false
  if (Boolean(event.shiftKey) !== expectShift) return false

  const eventKey = normalizeKeyToken(event.key, event.code)
  return eventKey === parsed.key
}

function fallbackMatchesShortcutEvent(
  event: ShortcutKeyboardEventLike,
  binding: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): boolean {
  if (isImeComposing(event)) return false
  return splitHostShortcutBindings(binding).some(chord => fallbackMatchesSingleShortcutEvent(event, chord, platform))
}

const MAC_KEY_SYMBOLS: Readonly<Record<string, string>> = {
  Enter: '↵',
  Tab: '⇥',
  Space: 'Space',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}

function fallbackFormatSingleShortcutLabel(
  chord: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): string {
  const parsed = parseHostShortcutBinding(chord)
  if (!parsed) return ''
  if (platform === 'mac') {
    const tokens: string[] = []
    if (parsed.ctrl) tokens.push('⌃')
    if (parsed.alt) tokens.push('⌥')
    if (parsed.shift) tokens.push('⇧')
    if (parsed.mod || parsed.meta) tokens.push('⌘')
    tokens.push(MAC_KEY_SYMBOLS[parsed.key] ?? parsed.key)
    return tokens.join(' ')
  }
  const tokens: string[] = []
  if (parsed.mod || parsed.ctrl) tokens.push('Ctrl')
  if (parsed.alt) tokens.push('Alt')
  if (parsed.shift) tokens.push('Shift')
  if (parsed.meta) tokens.push('Meta')
  tokens.push(parsed.key)
  return tokens.join(' + ')
}

function fallbackFormatShortcutLabel(
  binding: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): string {
  const out: string[] = []
  for (const chord of splitHostShortcutBindings(binding)) {
    const label = fallbackFormatSingleShortcutLabel(chord, platform)
    if (label && !out.includes(label)) out.push(label)
  }
  return out.join(' / ')
}

export function formatAriaKeyShortcuts(
  binding: string,
  platform: ShortcutPlatform = detectShortcutPlatform(),
): string {
  const out: string[] = []
  for (const chord of splitHostShortcutBindings(binding)) {
    const parsed = parseHostShortcutBinding(chord)
    if (!parsed) continue
    const parts: string[] = []
    if (parsed.ctrl || (parsed.mod && platform !== 'mac')) parts.push('Control')
    if (parsed.alt) parts.push('Alt')
    if (parsed.shift) parts.push('Shift')
    if (parsed.meta || (parsed.mod && platform === 'mac')) parts.push('Meta')
    parts.push(parsed.key)
    const token = parts.join('+')
    if (token && !out.includes(token)) out.push(token)
  }
  return out.join(' ')
}

export function registerHostShortcutDefinitions(definitions: readonly ShortcutDefinition[]): () => void {
  const register = resolveHostShortcutRuntime().registerShortcutDefinitions
  if (typeof register !== 'function') return () => {}
  try {
    const dispose = register(definitions)
    return typeof dispose === 'function' ? dispose : () => {}
  } catch {
    return () => {}
  }
}

export function registerConversationsShortcuts(): () => void {
  return registerHostShortcutDefinitions(CONVERSATIONS_SHORTCUT_DEFINITIONS)
}

export function useHostRegisteredShortcuts(definitions: readonly ShortcutDefinition[]): void {
  const hostHook = resolveHostShortcutRuntime().useRegisteredShortcuts
  useEffect(() => {
    if (typeof hostHook === 'function') return
    return registerHostShortcutDefinitions(definitions)
  }, [definitions, hostHook])
  if (typeof hostHook === 'function') {
    hostHook(definitions)
  }
}

export function matchesHostShortcutEvent(
  event: ShortcutKeyboardEventLike,
  binding: string,
  platform?: ShortcutPlatform,
): boolean {
  const chords = splitHostShortcutBindings(binding)
  if (chords.length === 0) return false
  if (isImeComposing(event)) return false
  const hostMatch = resolveHostShortcutRuntime().matchesShortcutEvent
  if (typeof hostMatch === 'function') {
    try {
      return chords.some(chord => hostMatch(event, chord, platform))
    } catch { /* Fall back to pure-JS matcher on malformed Host implementations. */ }
  }
  return fallbackMatchesShortcutEvent(event, binding, platform)
}

export function formatHostShortcutLabel(binding: string, platform?: ShortcutPlatform): string {
  const chords = splitHostShortcutBindings(binding)
  if (chords.length === 0) return ''
  const hostFormat = resolveHostShortcutRuntime().formatShortcutLabel
  if (typeof hostFormat === 'function') {
    try {
      const formattedParts: string[] = []
      for (const chord of chords) {
        const formatted = hostFormat(chord, platform)
        if (typeof formatted === 'string' && formatted.trim() && !formattedParts.includes(formatted.trim())) {
          formattedParts.push(formatted.trim())
        }
      }
      if (formattedParts.length > 0) return formattedParts.join(' / ')
    } catch { /* Fall back to pure-JS formatter. */ }
  }
  return fallbackFormatShortcutLabel(binding, platform)
}

export function getHostShortcutBinding(id: string, options?: UseShortcutBindingOptions): string {
  const hostGet = resolveHostShortcutRuntime().getShortcutBinding
  if (typeof hostGet === 'function') {
    try {
      return hostGet(id, options)
    } catch { /* Fall back to local default. */ }
  }
  if (options?.fallback !== undefined) return options.fallback
  return (DEFAULT_BINDING_BY_ID as Readonly<Record<string, string>>)[id] ?? ''
}

export function useHostShortcutBinding(id: string, options?: UseShortcutBindingOptions): string {
  const hostHook = resolveHostShortcutRuntime().useShortcutBinding
  if (typeof hostHook === 'function') {
    return hostHook(id, options)
  }
  return getHostShortcutBinding(id, options)
}

export function useHostShortcutBindings<Id extends string>(
  ids: readonly Id[],
  options?: UseShortcutBindingsOptions<Id>,
): Readonly<Record<Id, string>> {
  const hostHook = resolveHostShortcutRuntime().useShortcutBindings
  const fallbacks = options?.fallbacks
  const platform = options?.platform
  const fallbackBindings = useMemo(() => {
    const result = {} as Record<Id, string>
    for (const id of ids) {
      result[id] = getHostShortcutBinding(id, {
        fallback: fallbacks?.[id],
        platform,
      })
    }
    return result
  }, [ids, fallbacks, platform])
  if (typeof hostHook === 'function') {
    return hostHook(ids, options)
  }
  return fallbackBindings
}

export type ResolvedComposerShortcutBindings = {
  readonly send: string
  readonly newline: string
  readonly steer: string
  readonly queue: string
}

/**
 * Derive migration fallbacks for composer shortcuts while honoring any legacy
 * local `uiPrefs.steerShortcut` / `uiPrefs.queueShortcut` / `runningSubmitDefault` overrides.
 */
export function buildComposerShortcutFallbacks(
  uiPrefs?: Partial<ComposerSubmitShortcutConfig>,
): Readonly<Record<ConversationsShortcutId, string>> {
  const hasCustomSteer = uiPrefs?.steerShortcut !== undefined && uiPrefs.steerShortcut !== DEFAULT_STEER_SHORTCUT
  const hasCustomQueue = uiPrefs?.queueShortcut !== undefined && uiPrefs.queueShortcut !== DEFAULT_QUEUE_SHORTCUT
  const queueDefault = uiPrefs?.runningSubmitDefault === 'queue'

  const steer = hasCustomSteer
    ? uiPrefs.steerShortcut!
    : queueDefault
    ? 'Alt+Enter'
    : DEFAULT_BINDING_BY_ID[COMPOSER_STEER_SHORTCUT_ID]
  const queue = hasCustomQueue
    ? uiPrefs.queueShortcut!
    : queueDefault
    ? 'Enter | Mod+Enter'
    : DEFAULT_BINDING_BY_ID[COMPOSER_QUEUE_SHORTCUT_ID]

  return {
    [COMPOSER_SEND_SHORTCUT_ID]: DEFAULT_BINDING_BY_ID[COMPOSER_SEND_SHORTCUT_ID],
    [COMPOSER_NEWLINE_SHORTCUT_ID]: DEFAULT_BINDING_BY_ID[COMPOSER_NEWLINE_SHORTCUT_ID],
    [COMPOSER_STEER_SHORTCUT_ID]: steer,
    [COMPOSER_QUEUE_SHORTCUT_ID]: queue,
  }
}

function joinUniqueLabels(labels: readonly string[]): string {
  const unique: string[] = []
  for (const label of labels) {
    if (label && !unique.includes(label)) unique.push(label)
  }
  return unique.join(' / ')
}

export type ComposerShortcutHints = {
  readonly labels: {
    readonly send: string
    readonly newline: string
    readonly steer: string
    readonly queue: string
  }
  readonly ariaKeyShortcuts: {
    readonly send: string
    readonly steer: string
    readonly queue: string
  }
}

export function formatComposerShortcutHints(
  bindings: ResolvedComposerShortcutBindings,
  options?: {
    readonly platform?: ShortcutPlatform
    readonly canSteer?: boolean
    readonly runningSubmitDefault?: RunningSubmitBehavior
  },
): ComposerShortcutHints {
  const platform = options?.platform
  const sendLabel = formatHostShortcutLabel(bindings.send, platform)
  const newlineLabel = formatHostShortcutLabel(bindings.newline, platform)
  const steerLabel = formatHostShortcutLabel(bindings.steer, platform)
  const queueLabel = formatHostShortcutLabel(bindings.queue, platform)
  const steerFallsBackToQueue = options?.canSteer === false && Boolean(steerLabel)
  const effectiveQueueLabel = steerFallsBackToQueue
    ? joinUniqueLabels([queueLabel, steerLabel])
    : queueLabel

  const queueAria = steerFallsBackToQueue
    ? [
      ...new Set(
        [
          ...formatAriaKeyShortcuts(bindings.queue, platform).split(' '),
          ...formatAriaKeyShortcuts(bindings.steer, platform).split(' '),
        ].filter(Boolean),
      ),
    ].join(' ')
    : formatAriaKeyShortcuts(bindings.queue, platform)

  return {
    labels: {
      send: sendLabel,
      newline: newlineLabel,
      steer: steerLabel,
      queue: effectiveQueueLabel,
    },
    ariaKeyShortcuts: {
      send: formatAriaKeyShortcuts(bindings.send, platform),
      steer: formatAriaKeyShortcuts(bindings.steer, platform),
      queue: queueAria,
    },
  }
}

export function useConversationsComposerShortcuts(
  uiPrefs?: Partial<ComposerSubmitShortcutConfig>,
  options?: { readonly platform?: ShortcutPlatform; readonly canSteer?: boolean },
): {
  readonly bindings: ResolvedComposerShortcutBindings
  readonly hints: ComposerShortcutHints
} {
  useHostRegisteredShortcuts(CONVERSATIONS_SHORTCUT_DEFINITIONS)
  const fallbacks = useMemo(
    () => buildComposerShortcutFallbacks(uiPrefs),
    [uiPrefs?.runningSubmitDefault, uiPrefs?.steerShortcut, uiPrefs?.queueShortcut],
  )
  const resolved = useHostShortcutBindings(CONVERSATIONS_SHORTCUT_IDS, {
    fallbacks,
    platform: options?.platform,
  })
  const bindings = useMemo<ResolvedComposerShortcutBindings>(
    () => ({
      send: resolved[COMPOSER_SEND_SHORTCUT_ID] ?? fallbacks[COMPOSER_SEND_SHORTCUT_ID],
      newline: resolved[COMPOSER_NEWLINE_SHORTCUT_ID] ?? fallbacks[COMPOSER_NEWLINE_SHORTCUT_ID],
      steer: resolved[COMPOSER_STEER_SHORTCUT_ID] ?? fallbacks[COMPOSER_STEER_SHORTCUT_ID],
      queue: resolved[COMPOSER_QUEUE_SHORTCUT_ID] ?? fallbacks[COMPOSER_QUEUE_SHORTCUT_ID],
    }),
    [resolved, fallbacks],
  )
  const hints = useMemo(
    () =>
      formatComposerShortcutHints(bindings, {
        platform: options?.platform,
        canSteer: options?.canSteer,
        runningSubmitDefault: uiPrefs?.runningSubmitDefault,
      }),
    [bindings, options?.platform, options?.canSteer, uiPrefs?.runningSubmitDefault],
  )
  return { bindings, hints }
}

function isNativeTextareaNewlineEvent(event: ShortcutKeyboardEventLike): boolean {
  const key = normalizeKeyToken(event.key, event.code)
  if (key !== 'Enter') return false
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  return true
}

export type ComposerIdleKeyAction = 'submit' | 'insert-newline' | 'prevent-empty-submit' | 'native'

/**
 * Decide how a keydown event in an idle or new-chat composer should be handled:
 * - Matching `send` submits (or prevents stray newlines when send is disabled/empty).
 * - Bare `Enter` (when not bound to `send`) and `Shift+Enter` (when not bound to `send`)
 *   return `'native'` so `<textarea>` / `PublicMarkdownEditor` inserts `\n` natively.
 * - Any non-native custom `newline` binding (e.g. `Alt+Enter`) returns `'insert-newline'`
 *   so the caller prevents default and inserts `\n` at the active selection.
 */
export function resolveComposerIdleKeyAction(
  event: ShortcutKeyboardEventLike,
  bindings: Pick<ResolvedComposerShortcutBindings, 'send' | 'newline'>,
  options: { readonly canSubmit: boolean; readonly platform?: ShortcutPlatform },
): ComposerIdleKeyAction {
  if (isImeComposing(event)) return 'native'
  if (bindings.send && matchesHostShortcutEvent(event, bindings.send, options.platform)) {
    return options.canSubmit ? 'submit' : 'prevent-empty-submit'
  }
  if (
    bindings.newline
    && matchesHostShortcutEvent(event, bindings.newline, options.platform)
    && !isNativeTextareaNewlineEvent(event)
  ) {
    return 'insert-newline'
  }
  return 'native'
}

export type ComposerRunningKeyAction = 'steer' | 'queue' | 'insert-newline' | 'prevent-empty-submit' | 'native'

/**
 * Decide how a keydown event while a turn is running should be handled using
 * `conversations:composer.steer`, `conversations:composer.queue`, and `conversations:composer.newline`,
 * staying compatible with `canSteer` and `runningSubmitDefault` fallback semantics.
 */
export function resolveComposerRunningKeyAction(
  event: ShortcutKeyboardEventLike,
  bindings: Pick<ResolvedComposerShortcutBindings, 'newline' | 'steer' | 'queue'>,
  caps: RunningSubmitCapabilities,
  options?: {
    readonly runningSubmitDefault?: RunningSubmitBehavior
    readonly platform?: ShortcutPlatform
  },
): ComposerRunningKeyAction {
  if (isImeComposing(event)) return 'native'
  const platform = options?.platform
  const matchedSteer = Boolean(bindings.steer) && matchesHostShortcutEvent(event, bindings.steer, platform)
  const matchedQueue = Boolean(bindings.queue) && matchesHostShortcutEvent(event, bindings.queue, platform)

  if (matchedSteer && matchedQueue) {
    if (options?.runningSubmitDefault === 'queue') {
      if (caps.canQueueNow) return 'queue'
      if (caps.canSteer && caps.canSteerNow) return 'steer'
      return 'prevent-empty-submit'
    }
    if (caps.canSteer && caps.canSteerNow) return 'steer'
    if (caps.canQueueNow) return 'queue'
    return 'prevent-empty-submit'
  }
  if (matchedSteer) {
    if (caps.canSteer && caps.canSteerNow) return 'steer'
    if (!caps.canSteer && caps.canQueueNow) return 'queue'
    return 'prevent-empty-submit'
  }
  if (matchedQueue) {
    return caps.canQueueNow ? 'queue' : 'prevent-empty-submit'
  }
  if (
    bindings.newline
    && matchesHostShortcutEvent(event, bindings.newline, platform)
    && !isNativeTextareaNewlineEvent(event)
  ) {
    return 'insert-newline'
  }
  return 'native'
}

export function insertNewlineIntoText(
  text: string,
  selection: { readonly start: number; readonly end: number },
): { readonly text: string; readonly caret: number } {
  const start = Math.max(0, Math.min(text.length, Number.isFinite(selection.start) ? Math.trunc(selection.start) : 0))
  const end = Math.max(start, Math.min(text.length, Number.isFinite(selection.end) ? Math.trunc(selection.end) : start))
  return {
    text: `${text.slice(0, start)}\n${text.slice(end)}`,
    caret: start + 1,
  }
}

export function applyComposerNewlineToEditor(input: {
  readonly event: {
    readonly currentTarget?: { readonly selectionStart?: number | null; readonly selectionEnd?: number | null }
  }
  readonly text: string
  readonly readSelection?: () => { readonly start: number; readonly end: number }
  readonly editorRef?: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>
  readonly useEditor?: boolean
  readonly onChangeText: (nextText: string) => void
}): void {
  const selection = input.readSelection?.() ?? {
    start: input.event.currentTarget?.selectionStart ?? input.text.length,
    end: input.event.currentTarget?.selectionEnd ?? input.text.length,
  }
  const next = insertNewlineIntoText(input.text, selection)
  input.onChangeText(next.text)
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (input.useEditor && input.editorRef?.current) {
        input.editorRef.current.focus()
        input.editorRef.current.setSelection(next.caret, next.caret)
      } else if (input.textareaRef?.current) {
        input.textareaRef.current.focus()
        input.textareaRef.current.setSelectionRange(next.caret, next.caret)
      }
    })
  }
}
