import type { CordisXPlatform } from 'cordisx/contracts'
import type { Draft } from './session.js'

export const WORKSPACE_ENTRIES_ENDPOINT = '/api/renderer/workspace/entries'
export const WORKSPACE_MENTION_DEBOUNCE_MS = 120
export const WORKSPACE_MENTION_DEFAULT_LIMIT = 40
export const MAX_WORKSPACE_FILE_REFERENCES = 50
const MAX_MENTION_QUERY_CHARS = 256
const MAX_OUTGOING_TEXT_CHARS = 24_000

export type WorkspaceEntryKind = 'file' | 'directory'
export type WorkspaceSearchErrorReason = 'no-workspace' | 'unsupported' | 'failed'
export type WorkspaceFileReference = {
  readonly path: string
  readonly relativePath: string
  readonly name: string
  readonly kind: WorkspaceEntryKind
  readonly size?: number
}
export type HostFileReferencePayload = Omit<WorkspaceFileReference, 'size'>
export type ActiveAtMention = { readonly start: number; readonly end: number; readonly query: string }
export type WorkspaceEntriesSearchResult =
  | { readonly ok: true; readonly entries: readonly WorkspaceFileReference[] }
  | { readonly ok: false; readonly reason: WorkspaceSearchErrorReason; readonly message?: string }
type WorkspaceSearchRpc = {
  readonly searchEntries?: (
    input: { readonly cwd: string; readonly query?: string; readonly limit?: number },
  ) => Promise<unknown>
}

export function canonicalMentionPath(ref: Pick<WorkspaceFileReference, 'path' | 'relativePath'>): string {
  const raw = (ref.path || ref.relativePath || '').trim()
  if (!raw) return ''
  return raw.replace(/\\/gu, '/').replace(/\/+$/u, '') || '/'
}

export function normalizeWorkspaceFileReference(raw: unknown): WorkspaceFileReference | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  const path = typeof rec.path === 'string' ? rec.path.trim() : ''
  const relativePath = typeof rec.relativePath === 'string' ? rec.relativePath.trim() : ''
  const name = typeof rec.name === 'string' ? rec.name.trim() : ''
  const kind = rec.kind === 'file' || rec.kind === 'directory' ? rec.kind : undefined
  if (!path || !relativePath || !name || !kind) return undefined
  if (path.includes('\0') || relativePath.includes('\0') || name.includes('\0')) return undefined
  const size = typeof rec.size === 'number' && Number.isFinite(rec.size) && rec.size >= 0 ? rec.size : undefined
  return size !== undefined ? { path, relativePath, name, kind, size } : { path, relativePath, name, kind }
}

/**
 * Detect an active `@<query>` mention token at the collapsed caret.
 * Requires `@` to be preceded by start-of-string or whitespace so emails like `foo@bar.com` never trigger.
 */
export function detectActiveAtMention(
  text: string,
  caretStart: number,
  caretEnd: number = caretStart,
): ActiveAtMention | undefined {
  if (caretStart !== caretEnd || caretStart < 1 || caretStart > text.length) return undefined
  for (let cursor = caretStart - 1; cursor >= 0; cursor -= 1) {
    const ch = text[cursor]!
    if (/\s/u.test(ch)) return undefined
    if (ch === '@') {
      if (cursor > 0 && !/\s/u.test(text[cursor - 1]!)) return undefined
      const query = text.slice(cursor + 1, caretStart)
      if (query.length > MAX_MENTION_QUERY_CHARS || query.includes('@') || /[\p{Cc}]/u.test(query)) return undefined
      return { start: cursor, end: caretStart, query }
    }
  }
  return undefined
}

/** Remove the raw `@<query>` token from composer text after selecting a reference chip. */
export function removeActiveAtMentionToken(
  text: string,
  mention: ActiveAtMention,
): { readonly text: string; readonly caret: number } {
  const before = text.slice(0, mention.start)
  const after = text.slice(mention.end)
  if (before.endsWith(' ') && after.startsWith(' ')) return { text: `${before}${after.slice(1)}`, caret: before.length }
  if (before.length === 0 && after.startsWith(' ')) return { text: after.slice(1), caret: 0 }
  return { text: `${before}${after}`, caret: before.length }
}

/** Append a file/folder reference deduplicated by canonical path (zero size/type limits; bounded to 50/turn). */
export function addWorkspaceFileReference(
  list: readonly WorkspaceFileReference[],
  entry: WorkspaceFileReference,
): { readonly references: readonly WorkspaceFileReference[]; readonly added: boolean; readonly capped?: boolean } {
  const normalized = normalizeWorkspaceFileReference(entry)
  if (!normalized) return { references: list, added: false }
  const targetKey = canonicalMentionPath(normalized)
  if (list.some(item => canonicalMentionPath(item) === targetKey)) return { references: list, added: false }
  if (list.length >= MAX_WORKSPACE_FILE_REFERENCES) return { references: list, added: false, capped: true }
  return { references: [...list, normalized], added: true }
}

export function removeWorkspaceFileReference(list: readonly WorkspaceFileReference[], path: string) {
  const targetKey = canonicalMentionPath({ path, relativePath: path })
  return list.filter(item => canonicalMentionPath(item) !== targetKey)
}

export function removeLastWorkspaceFileReference(list: readonly WorkspaceFileReference[]) {
  return list.length > 0 ? list.slice(0, -1) : list
}

export function formatMentionChipLabel(ref: Pick<WorkspaceFileReference, 'relativePath' | 'name' | 'kind'>): string {
  const raw = (ref.relativePath || ref.name).replace(/\\/gu, '/').replace(/\/+$/u, '')
  if (!raw) return ref.kind === 'directory' ? '/' : ref.name
  return ref.kind === 'directory' ? `${raw}/` : raw
}

export function splitMentionDisplayPath(
  ref: Pick<WorkspaceFileReference, 'relativePath' | 'name' | 'kind'>,
): { readonly primary: string; readonly parent?: string } {
  const normalized = (ref.relativePath || ref.name).replace(/\\/gu, '/').replace(/\/+$/u, '')
  const slashIndex = normalized.lastIndexOf('/')
  const base = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized
  const primary = ref.kind === 'directory' ? `${base || normalized}/` : (base || ref.name)
  const parent = slashIndex > 0 ? normalized.slice(0, slashIndex) : undefined
  return parent ? { primary, parent } : { primary }
}

export function shouldRemoveLastReferenceOnBackspace(input: {
  readonly key: string
  readonly draftText: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly referenceCount: number
  readonly altKey?: boolean
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly shiftKey?: boolean
  readonly isComposing?: boolean
}): boolean {
  if (input.key !== 'Backspace' || input.referenceCount <= 0 || input.draftText.length !== 0) return false
  if (input.altKey || input.ctrlKey || input.metaKey || input.shiftKey || input.isComposing) return false
  return input.selectionStart === 0 && input.selectionEnd === 0
}

export type MentionPickerKeyAction =
  | { readonly type: 'highlight'; readonly index: number }
  | { readonly type: 'select'; readonly index: number }
  | { readonly type: 'close' }
  | undefined

/** Pure keyboard navigation resolver (`ArrowDown`/`ArrowUp`/`Enter`/`Tab`/`Escape`) shared by `@` & `+` pickers. */
export function resolveMentionPickerKeyAction(input: {
  readonly key: string
  readonly count: number
  readonly highlightedIndex: number
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly isComposing?: boolean
}): MentionPickerKeyAction {
  if (input.isComposing) return undefined
  if (input.key === 'Escape') return { type: 'close' }
  if (input.key === 'ArrowDown') {
    return { type: 'highlight', index: input.count > 0 ? (input.highlightedIndex + 1) % input.count : 0 }
  }
  if (input.key === 'ArrowUp') {
    return { type: 'highlight', index: input.count > 0 ? (input.highlightedIndex - 1 + input.count) % input.count : 0 }
  }
  if (
    (input.key === 'Enter' || input.key === 'Tab') && !input.metaKey && !input.ctrlKey && !input.altKey
    && input.count > 0
  ) {
    return {
      type: 'select',
      index: input.highlightedIndex >= 0 && input.highlightedIndex < input.count ? input.highlightedIndex : 0,
    }
  }
  return undefined
}

function resolveWorkspaceSearchRpc(platform: CordisXPlatform | undefined): WorkspaceSearchRpc | undefined {
  if (!platform || typeof platform !== 'object') return undefined
  const workspace = Reflect.get(platform, 'workspace')
  if (!workspace || typeof workspace !== 'object') return undefined
  return typeof Reflect.get(workspace, 'searchEntries') === 'function' ? (workspace as WorkspaceSearchRpc) : undefined
}

export function supportsStructuredFileReferences(platform: CordisXPlatform | undefined): boolean {
  if (resolveWorkspaceSearchRpc(platform) !== undefined) return true
  if (!platform || typeof platform.status !== 'function') return false
  try {
    const caps = platform.status().supportedCapabilities
    return Array.isArray(caps) && caps.some(c => c === 'workspace.entries.search' || c === 'turns.file-references')
  } catch {
    return false
  }
}

function parseEntriesPayload(raw: unknown): WorkspaceEntriesSearchResult | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  if (rec.ok === false) {
    const errObj = rec.error && typeof rec.error === 'object' ? (rec.error as Record<string, unknown>) : undefined
    const code = typeof errObj?.code === 'string' ? errObj.code : typeof rec.code === 'string' ? rec.code : ''
    const message = typeof rec.error === 'string'
      ? rec.error
      : typeof errObj?.message === 'string'
      ? errObj.message
      : typeof rec.message === 'string'
      ? rec.message
      : undefined
    const reason: WorkspaceSearchErrorReason = code === 'unsupported' || code === 'not-supported'
      ? 'unsupported'
      : 'failed'
    return { ok: false, reason, ...(message ? { message } : {}) }
  }
  const valueRec = rec.value && typeof rec.value === 'object' && !Array.isArray(rec.value)
    ? (rec.value as Record<string, unknown>)
    : undefined
  const rawEntries = Array.isArray(rec.entries)
    ? rec.entries
    : Array.isArray(valueRec?.entries)
    ? valueRec.entries
    : undefined
  if (!rawEntries) return undefined
  const entries: WorkspaceFileReference[] = []
  const seen = new Set<string>()
  for (const item of rawEntries) {
    const normalized = normalizeWorkspaceFileReference(item)
    if (!normalized) continue
    const key = canonicalMentionPath(normalized)
    if (seen.has(key)) continue
    seen.add(key)
    entries.push(normalized)
  }
  return { ok: true, entries }
}

export async function searchWorkspaceEntries(input: {
  readonly platform?: CordisXPlatform
  readonly cwd: string | undefined
  readonly query: string
  readonly limit?: number
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}): Promise<WorkspaceEntriesSearchResult> {
  const cwd = input.cwd?.trim()
  if (!cwd) return { ok: false, reason: 'no-workspace' }
  const query = input.query.trim()
  const limit = input.limit ?? WORKSPACE_MENTION_DEFAULT_LIMIT
  const rpc = resolveWorkspaceSearchRpc(input.platform)
  if (rpc?.searchEntries) {
    try {
      return parseEntriesPayload(await rpc.searchEntries({ cwd, query, limit })) ?? { ok: false, reason: 'failed' }
    } catch (err) {
      return { ok: false, reason: 'failed', message: err instanceof Error ? err.message : undefined }
    }
  }
  const fetchFn = input.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined)
  if (!fetchFn) return { ok: false, reason: 'unsupported' }
  try {
    const res = await fetchFn(WORKSPACE_ENTRIES_ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ cwd, query, limit }),
      signal: input.signal,
    })
    if ([401, 403, 404, 405, 501].includes(res.status)) return { ok: false, reason: 'unsupported' }
    if (!res.ok) return { ok: false, reason: 'failed', message: `HTTP ${res.status}` }
    return parseEntriesPayload(await res.json()) ?? { ok: false, reason: 'failed' }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err
    return { ok: false, reason: 'failed', message: err instanceof Error ? err.message : undefined }
  }
}

export function toHostFileReferencesPayload(
  references: readonly WorkspaceFileReference[],
): readonly HostFileReferencePayload[] {
  return references.map(({ path, relativePath, name, kind }) => ({ path, relativePath, name, kind }))
}

export function formatFileReferencesFallback(references: readonly WorkspaceFileReference[]): string {
  return references.map(ref => `@${formatMentionChipLabel(ref)}`).filter(token => token.length > 1).join(' ')
}

export function composeOutgoingDraftWithFileReferences(input: {
  readonly draft: Draft
  readonly references: readonly WorkspaceFileReference[]
  readonly structuredSupported: boolean
}): { readonly ok: true; readonly source: Draft } | { readonly ok: false; readonly reason: 'too-long' } {
  const { draft, references, structuredSupported } = input
  if (references.length === 0 || structuredSupported) return { ok: true, source: draft }
  const fallbackLine = formatFileReferencesFallback(references)
  if (!fallbackLine) return { ok: true, source: draft }
  const combined = draft.text.trim().length > 0 ? `${fallbackLine}\n\n${draft.text}` : fallbackLine
  if (combined.length > MAX_OUTGOING_TEXT_CHARS) return { ok: false, reason: 'too-long' }
  return { ok: true, source: { ...draft, text: combined } }
}
