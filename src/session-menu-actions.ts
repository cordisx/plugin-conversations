import type {
  CordisXPlatform,
  CordisXPlatformResult,
  CordisXPlatformSessionRef,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTaskControlInput,
  CordisXTaskControlOutcome,
} from 'cordisx/contracts'
import { formatEnvelopeMarkdownMetaLines, isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { same } from './session.js'

export const RENAME_CONTROL_ACTION_V1 = 'rename-v1' as const
export const DEFAULT_ACTION_COOLDOWN_MS = 650

const MAX_NATIVE_TITLE_LENGTH = 120

export type SessionWithSupportedActions = Pick<CordisXSessionSummary, 'ref' | 'state'> & {
  readonly supportedControlActions?: readonly string[]
}

export type SessionControlCapabilities = {
  readonly canFork: boolean
  readonly canArchive: boolean
  readonly canRestore: boolean
  readonly canDelete: boolean
  readonly canRenameNative: boolean
}

export function normalizeSupportedControlActions(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim()
    if (!clean || clean.length > 64 || seen.has(clean)) continue
    seen.add(clean)
    result.push(clean)
  }
  return result
}

/**
 * Determine per-action native `tasks.control` availability strictly from Host-advertised
 * per-session `supportedControlActions` plus global `tasks.control` capability and session state.
 * Never infer capabilities from model descriptors, `hostId`, `runtimeId` names, or global `tasks.control` alone.
 * Missing `supportedControlActions` fails closed (hides all native control mutations).
 */
export function resolveSessionControlCapabilities(input: {
  readonly supportedCapabilities: readonly string[]
  readonly session: SessionWithSupportedActions
  readonly activeTurn?: boolean
  readonly hasUnknownTurn?: boolean
  readonly creationUnverified?: boolean
  readonly hasOutstanding?: boolean
}): SessionControlCapabilities {
  const {
    supportedCapabilities,
    session,
    activeTurn = false,
    hasUnknownTurn = false,
    creationUnverified = false,
    hasOutstanding = false,
  } = input

  if (session.ref.remoteSessionId.startsWith('__optimistic__:')) {
    return { canFork: false, canArchive: false, canRestore: false, canDelete: true, canRenameNative: false }
  }

  if (!supportedCapabilities.includes('tasks.control')) {
    return { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false }
  }

  const normalized = normalizeSupportedControlActions(session.supportedControlActions)
  if (!normalized || normalized.length === 0) {
    return { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false }
  }
  const actions = new Set(normalized)

  return {
    canFork: actions.has('fork')
      && session.state === 'active'
      && !activeTurn
      && !hasUnknownTurn
      && !creationUnverified
      && !hasOutstanding,
    canArchive: actions.has('archive') && session.state === 'active' && !activeTurn && !hasOutstanding,
    canRestore: actions.has('restore') && session.state === 'archived' && !hasOutstanding,
    canDelete: actions.has('delete') && session.state !== 'deleted' && !activeTurn && !hasOutstanding,
    canRenameNative: actions.has(RENAME_CONTROL_ACTION_V1)
      && session.state !== 'deleted'
      && !activeTurn
      && !hasOutstanding,
  }
}

export function normalizeNativeSessionTitle(raw: string): string {
  return raw.replace(/[\r\n\p{Cc}]+/gu, ' ').trim().replace(/\s+/gu, ' ').slice(0, MAX_NATIVE_TITLE_LENGTH)
}

/**
 * Validate that a Host-generated session link is an http(s) URL matching the current origin.
 * Rejects cross-origin URLs, `javascript:`, `data:`, control characters, or empty strings.
 */
export function validateSameOriginSessionUrl(
  rawUrl: string | undefined,
  currentOrigin: string | undefined = globalThis.window?.location?.origin,
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined
  if (!currentOrigin || currentOrigin === 'null') return undefined
  const trimmed = rawUrl.trim()
  if (!trimmed || /[\p{Cc}]/u.test(trimmed)) return undefined
  try {
    const parsed = new URL(trimmed, currentOrigin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    if (parsed.origin !== currentOrigin) return undefined
    return parsed.href
  } catch {
    return undefined
  }
}

/**
 * Serialize projected user/assistant messages to Markdown while preserving all
 * user/assistant body line breaks and structured origin metadata (`source`, `sender`, `chat`).
 */
export function formatSessionAsMarkdown(
  chat: Pick<CordisXSessionProjection, 'ref' | 'title' | 'turns'>,
  customTitle?: string,
): string {
  const nativeTitle = resolveSessionDisplayTitle(chat)
  const heading = customTitle?.trim() || nativeTitle
  const sections: string[] = [`# ${heading}`]
  if (customTitle?.trim() && customTitle.trim() !== nativeTitle) {
    sections.push(`> Native title: ${nativeTitle}`)
  }
  for (const turn of chat.turns) {
    for (const item of turn.items) {
      if (item.kind !== 'user-message' && item.kind !== 'assistant-message') continue
      const rawText = item.text ?? ''
      const parsed = parseMessageEnvelope(rawText)
      if (isSystemNoticeEnvelope(parsed)) continue
      const metadataLines = formatEnvelopeMarkdownMetaLines(parsed)
      const bodyRaw = (parsed.version === 'plain' ? parsed.raw : parsed.body).replace(/\r\n/gu, '\n')
      const hasBody = bodyRaw.trim().length > 0
      if (!hasBody && metadataLines.length === 0) continue

      const speaker = item.kind === 'user-message' ? 'User' : 'Assistant'
      const parts: string[] = [`## ${speaker}`]
      if (metadataLines.length > 0) parts.push(metadataLines.join('\n'))
      if (hasBody) parts.push(bodyRaw)
      sections.push(parts.join('\n\n'))
    }
  }
  return sections.join('\n\n')
}

export type ClipboardLike = Partial<Pick<Clipboard, 'writeText' | 'write'>>

export type ClipboardTextareaLike = {
  value: string
  readOnly: boolean
  style: Record<string, string>
  setAttribute?: (name: string, value: string) => void
  focus: (options?: { readonly preventScroll?: boolean }) => void
  select: () => void
  setSelectionRange?: (start: number, end: number) => void
  remove: () => void
}

export type ClipboardDocumentLike = {
  readonly body: { appendChild: (node: ClipboardTextareaLike) => unknown } | null
  readonly activeElement?: { focus?: (options?: { readonly preventScroll?: boolean }) => void } | null
  readonly createElement: (tag: 'textarea') => ClipboardTextareaLike
  readonly execCommand?: (commandId: string) => boolean
}

/**
 * Legacy write-only clipboard fallback via a visually hidden read-only textarea and
 * `document.execCommand('copy')`. Works on plain-HTTP LAN origins where `navigator.clipboard`
 * is undefined because `window.isSecureContext === false`.
 */
export function copyTextViaExecCommand(
  text: string,
  doc: ClipboardDocumentLike | undefined = globalThis.document as unknown as ClipboardDocumentLike | undefined,
): boolean {
  if (!doc || !doc.body || typeof doc.createElement !== 'function' || typeof doc.execCommand !== 'function') {
    return false
  }
  const previousFocus = doc.activeElement
  const textarea = doc.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  textarea.setAttribute?.('aria-hidden', 'true')
  textarea.setAttribute?.('tabindex', '-1')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '0'
  textarea.style.width = '1px'
  textarea.style.height = '1px'
  textarea.style.padding = '0'
  textarea.style.border = '0'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  textarea.style.fontSize = '16px'
  doc.body.appendChild(textarea)
  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    textarea.setSelectionRange?.(0, text.length)
    return Boolean(doc.execCommand('copy'))
  } catch {
    return false
  } finally {
    textarea.remove()
    if (previousFocus && typeof previousFocus.focus === 'function') {
      try {
        previousFocus.focus({ preventScroll: true })
      } catch {
        // Ignore focus restoration errors if previous node detached.
      }
    }
  }
}

/**
 * Write-only clipboard helper; never reads the user clipboard.
 * Tries `navigator.clipboard.writeText` in Secure Contexts and falls back to
 * `document.execCommand('copy')` on plain-HTTP LAN origins or when `writeText` rejects.
 */
export async function writeTextToClipboard(
  text: string,
  clipboard: ClipboardLike | undefined = globalThis.navigator?.clipboard,
  doc: ClipboardDocumentLike | undefined = globalThis.document as unknown as ClipboardDocumentLike | undefined,
): Promise<void> {
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text)
      return
    } catch {
      // Fall through to legacy execCommand('copy') fallback below.
    }
  }
  if (copyTextViaExecCommand(text, doc)) {
    return
  }
  throw Error('clipboard.unavailable')
}

export type WriteTextPromiseOptions = {
  readonly clipboard?: ClipboardLike
  readonly ClipboardItemCtor?: typeof ClipboardItem
  readonly doc?: ClipboardDocumentLike
}

/**
 * Write-only async clipboard helper for text produced by an async request (e.g. `POST /api/shares`).
 * In Secure Contexts with `ClipboardItem` + `clipboard.write`, binds the `Promise<Blob>` synchronously
 * inside the click handler so Safari / strict Chrome preserve user-gesture activation across `fetch()`.
 * Falls back cleanly to `writeTextToClipboard` (`writeText` -> `execCommand('copy')`) otherwise.
 */
export async function writeTextPromiseToClipboard(
  textPromise: Promise<string>,
  options?: WriteTextPromiseOptions,
): Promise<void> {
  const clipboard = options && 'clipboard' in options ? options.clipboard : globalThis.navigator?.clipboard
  const ClipboardItemCtor = options && 'ClipboardItemCtor' in options
    ? options.ClipboardItemCtor
    : globalThis.ClipboardItem
  const doc = options && 'doc' in options
    ? options.doc
    : (globalThis.document as unknown as ClipboardDocumentLike | undefined)

  if (
    clipboard
    && typeof clipboard.write === 'function'
    && typeof ClipboardItemCtor === 'function'
    && typeof Blob === 'function'
  ) {
    let writeOp: Promise<void> | undefined
    try {
      const blobPromise = textPromise.then(value => new Blob([value], { type: 'text/plain' }))
      void blobPromise.catch(() => {})
      writeOp = clipboard.write([new ClipboardItemCtor({ 'text/plain': blobPromise })])
    } catch {
      writeOp = undefined
    }
    if (writeOp) {
      try {
        await writeOp
        return
      } catch {
        // Fall through: either textPromise rejected (re-thrown below) or ClipboardItem failed.
      }
    }
  }

  const text = await textPromise
  await writeTextToClipboard(text, clipboard, doc)
}

export type ActionCooldownGate = {
  readonly isLocked: () => boolean
  readonly run: <T>(
    action: () => Promise<T>,
  ) => Promise<{ readonly skipped: true } | { readonly skipped: false; readonly value: T }>
  readonly reset: () => void
}

/**
 * Guard sensitive session mutations against overlapping clicks and immediate post-action double-dispatches.
 */
export function createActionCooldownGate(
  cooldownMs: number = DEFAULT_ACTION_COOLDOWN_MS,
  now: () => number = () => Date.now(),
): ActionCooldownGate {
  let inFlight = false
  let cooldownUntil = 0
  return {
    isLocked: () => inFlight || now() < cooldownUntil,
    async run<T>(action: () => Promise<T>) {
      if (inFlight || now() < cooldownUntil) return { skipped: true as const }
      inFlight = true
      try {
        const value = await action()
        return { skipped: false as const, value }
      } finally {
        inFlight = false
        cooldownUntil = now() + cooldownMs
      }
    },
    reset() {
      inFlight = false
      cooldownUntil = 0
    },
  }
}

type NativeRenameControlInputV1 = {
  readonly action: typeof RENAME_CONTROL_ACTION_V1
  readonly session: CordisXPlatformSessionRef
  readonly title: string
}

type NativeRenameControlOutcomeV1 = {
  readonly action: typeof RENAME_CONTROL_ACTION_V1
  readonly session: CordisXSessionSummary & { readonly supportedControlActions?: readonly string[] }
}

/** Narrow compatibility adapter allowing `rename-v1` compilation against older SDK types without bypassing Host authorization. */
type PlatformTasksControlCompat = {
  control(
    input: CordisXTaskControlInput | NativeRenameControlInputV1,
  ): Promise<CordisXPlatformResult<CordisXTaskControlOutcome | NativeRenameControlOutcomeV1>>
}

/** Dispatch native `tasks.control` `rename-v1` and verify response `action`, exact `ref`, and confirmed `title`. */
export async function renameNativeSession(
  platform: Pick<CordisXPlatform, 'tasks'>,
  session: CordisXPlatformSessionRef,
  rawTitle: string,
): Promise<CordisXSessionSummary & { readonly supportedControlActions?: readonly string[] }> {
  const title = normalizeNativeSessionTitle(rawTitle)
  if (!title) throw Error('invalid-request')
  const tasks = platform.tasks as unknown as PlatformTasksControlCompat
  const result = await tasks.control({ action: RENAME_CONTROL_ACTION_V1, session, title })
  if (!result.ok) throw Error(result.error.code)
  const value = result.value as Partial<NativeRenameControlOutcomeV1>
  if (
    value.action !== RENAME_CONTROL_ACTION_V1
    || !value.session
    || !same(value.session.ref, session)
  ) {
    throw Error('wrong.ref')
  }
  if (typeof value.session.title !== 'string' || normalizeNativeSessionTitle(value.session.title) !== title) {
    throw Error('rename.unconfirmed')
  }
  return value.session
}

/** Dispatch native `tasks.control` fork for one exact session and verify a distinct forked ref is returned. */
export async function forkNativeSession(
  platform: Pick<CordisXPlatform, 'tasks'>,
  session: CordisXPlatformSessionRef,
): Promise<CordisXSessionSummary & { readonly supportedControlActions?: readonly string[] }> {
  const result = await platform.tasks.control({ action: 'fork', session })
  if (!result.ok) throw Error(result.error.code)
  if (result.value.action !== 'fork' || same(result.value.session.ref, session)) throw Error('wrong.ref')
  return result.value.session
}

/** Dispatch native `tasks.control` delete for one exact session and require explicit `deleted: true` confirmation. */
export async function deleteNativeSession(
  platform: Pick<CordisXPlatform, 'tasks'>,
  session: CordisXPlatformSessionRef,
): Promise<void> {
  const result = await platform.tasks.control({ action: 'delete', session })
  if (!result.ok) throw Error(result.error.code)
  if (result.value.action !== 'delete' || !result.value.deleted || !same(result.value.session, session)) {
    throw Error('wrong.ref')
  }
}
