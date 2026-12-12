export const HOST_WORKSPACE_SKILLS_BRIDGE_KEY = '__cordisxPlatformWorkspaceSkillsV1'
export const COMPOSER_SKILL_DEBOUNCE_MS = 120
export const COMPOSER_SKILL_CACHE_TTL_MS = 8_000
export const COMPOSER_SKILL_DEFAULT_LIMIT = 256
export const COMPOSER_SKILL_VISIBLE_LIMIT = 40
const MAX_SKILL_QUERY_CHARS = 128
const MAX_CACHE_ENTRIES = 32

export type SkillTriggerChar = '/' | '$'
export type WorkspaceSkillScope = 'workspace' | 'user'

export interface WorkspaceSkillEntry {
  readonly name: string
  readonly description?: string
  readonly scope: WorkspaceSkillScope
  readonly sourceDir: string
  readonly relativePath: string
}

export interface WorkspaceSkillsRequest {
  readonly workspacePath?: string
  readonly runtimeId?: string
  readonly query?: string
  readonly limit?: number
}

export type WorkspaceSkillsBridgeResult =
  | { readonly ok: true; readonly skills: readonly WorkspaceSkillEntry[] }
  | { readonly ok: false; readonly error?: string; readonly code?: string }

export type WorkspaceSkillsBridge = (
  request?: WorkspaceSkillsRequest,
) => Promise<WorkspaceSkillsBridgeResult>

export interface ActiveSkillTrigger {
  readonly trigger: SkillTriggerChar
  readonly start: number
  readonly end: number
  readonly query: string
}

export type WorkspaceSkillsFetchResult =
  | { readonly ok: true; readonly skills: readonly WorkspaceSkillEntry[] }
  | { readonly ok: false; readonly reason: 'unsupported' | 'failed'; readonly message?: string }

export type SkillMenuKeyAction =
  | { readonly type: 'highlight'; readonly index: number }
  | { readonly type: 'select'; readonly index: number }
  | { readonly type: 'close' }
  | undefined

export interface SkillNameSegment {
  readonly text: string
  readonly match: boolean
}

type CacheRecord = {
  readonly skills: readonly WorkspaceSkillEntry[]
  readonly fetchedAt: number
}

const catalogCache = new Map<string, CacheRecord>()
const inflightRequests = new Map<string, Promise<WorkspaceSkillsFetchResult>>()

function normalizeWorkspaceKey(workspacePath?: string): string {
  const trimmed = workspacePath?.trim() ?? ''
  if (!trimmed) return ''
  return trimmed.replace(/\\/gu, '/').replace(/\/+$/u, '') || '/'
}

/** Map known runtime or provider aliases to a canonical skill runtime family when recognizable. */
export function inferComposerSkillRuntimeId(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined
  const clean = raw.trim().toLowerCase()
  if (!clean) return undefined
  if (clean === 'codex' || clean === 'openai' || clean.startsWith('codex-') || clean.startsWith('codex_')) {
    return 'codex'
  }
  if (
    clean === 'claude'
    || clean === 'claude-code'
    || clean === 'claude_code'
    || clean.startsWith('claude-')
    || clean.startsWith('claude_')
  ) {
    return 'claude-code'
  }
  if (
    clean === 'agy'
    || clean === 'antigravity'
    || clean.startsWith('agy-')
    || clean.startsWith('agy_')
    || clean.startsWith('antigravity-')
    || clean.startsWith('antigravity_')
  ) {
    return 'agy'
  }
  if (clean === 'aiden' || clean === 'acp-aiden' || clean.startsWith('aiden-') || clean.startsWith('aiden_')) {
    return 'aiden'
  }
  if (
    clean === 'dsh'
    || clean === 'deepseek-harness'
    || clean === 'deepseek_harness'
    || clean === 'acp-dsh'
    || clean.startsWith('dsh-')
    || clean.startsWith('dsh_')
  ) {
    return 'dsh'
  }
  return undefined
}

function normalizeRuntimeKey(runtimeId?: string): string {
  const trimmed = runtimeId?.trim().toLowerCase() ?? ''
  if (!trimmed) return ''
  return inferComposerSkillRuntimeId(trimmed) ?? trimmed
}

function buildCatalogCacheKey(workspacePath?: string, runtimeId?: string): string {
  return `${normalizeWorkspaceKey(workspacePath)}\0r:${normalizeRuntimeKey(runtimeId)}`
}

function readWorkspaceSkillsBridge(): WorkspaceSkillsBridge | undefined {
  const candidate = Reflect.get(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY)
  return typeof candidate === 'function' ? candidate as WorkspaceSkillsBridge : undefined
}

export function hasWorkspaceSkillsBridge(): boolean {
  return readWorkspaceSkillsBridge() !== undefined
}

export function normalizeWorkspaceSkillEntry(raw: unknown): WorkspaceSkillEntry | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  const name = typeof rec.name === 'string' ? rec.name.trim() : ''
  const scope = rec.scope === 'workspace' || rec.scope === 'user' ? rec.scope : undefined
  const sourceDir = typeof rec.sourceDir === 'string' ? rec.sourceDir.trim() : ''
  const relativePath = typeof rec.relativePath === 'string' ? rec.relativePath.trim() : ''
  if (!name || !scope || !sourceDir || !relativePath) return undefined
  if (
    name.includes('\0') || /\s/u.test(name) || sourceDir.includes('\0') || relativePath.includes('\0')
  ) return undefined
  const rawDescription = typeof rec.description === 'string' ? rec.description.replace(/\s+/gu, ' ').trim() : ''
  const description = rawDescription.length > 0 ? rawDescription : undefined
  return description
    ? { name, description, scope, sourceDir, relativePath }
    : { name, scope, sourceDir, relativePath }
}

function parseSkillsBridgePayload(raw: unknown): WorkspaceSkillsFetchResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'failed' }
  }
  const rec = raw as Record<string, unknown>
  if (rec.ok === false) {
    const code = typeof rec.code === 'string' ? rec.code : ''
    const message = typeof rec.error === 'string'
      ? rec.error
      : typeof rec.message === 'string'
      ? rec.message
      : undefined
    const reason = code === 'unsupported' || code === 'not-supported' ? 'unsupported' : 'failed'
    return { ok: false, reason, ...(message ? { message } : {}) }
  }
  if (!Array.isArray(rec.skills)) return { ok: false, reason: 'failed' }
  const skills: WorkspaceSkillEntry[] = []
  const seen = new Set<string>()
  for (const item of rec.skills) {
    const normalized = normalizeWorkspaceSkillEntry(item)
    if (!normalized) continue
    const key = normalized.name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    skills.push(normalized)
  }
  return { ok: true, skills }
}

function isInsideBacktickCode(text: string, index: number): boolean {
  const prefix = text.slice(0, index)
  const fenceMatches = prefix.match(/```/gu)
  if (fenceMatches && fenceMatches.length % 2 === 1) return true
  const lineStart = prefix.lastIndexOf('\n') + 1
  const linePrefix = prefix.slice(lineStart).replace(/```/gu, '')
  let backticks = 0
  for (let i = 0; i < linePrefix.length; i += 1) {
    if (linePrefix[i] === '`' && (i === 0 || linePrefix[i - 1] !== '\\')) backticks += 1
  }
  return backticks % 2 === 1
}

/**
 * Detect an active `/<query>` or `$<query>` skill token at a collapsed caret.
 * Trigger must appear at index `0` or immediately after whitespace, outside code spans,
 * and never inside URLs (`https://foo/bar`), paths (`src/app.ts`), prices (`100$`, `$50`),
 * identifiers (`foo$bar`), or `@` file mentions.
 */
export function detectActiveSkillTrigger(
  text: string,
  caretStart: number,
  caretEnd: number = caretStart,
): ActiveSkillTrigger | undefined {
  if (caretStart !== caretEnd || caretStart < 1 || caretStart > text.length) return undefined
  let tokenStart = caretStart
  while (tokenStart > 0 && !/\s/u.test(text[tokenStart - 1]!)) tokenStart -= 1
  if (tokenStart >= caretStart) return undefined

  const firstChar = text[tokenStart]
  if (firstChar !== '/' && firstChar !== '$') return undefined
  if (tokenStart > 0 && !/\s/u.test(text[tokenStart - 1]!)) return undefined
  if (isInsideBacktickCode(text, tokenStart)) return undefined

  let tokenEnd = caretStart
  while (tokenEnd < text.length && !/\s/u.test(text[tokenEnd]!)) tokenEnd += 1

  const query = text.slice(tokenStart + 1, caretStart)
  const fullRest = text.slice(tokenStart + 1, tokenEnd)
  if (fullRest.length > MAX_SKILL_QUERY_CHARS) return undefined
  if (
    fullRest.includes('/') || fullRest.includes('$') || fullRest.includes('@') || fullRest.includes('`')
    || /[\p{Cc}]/u.test(fullRest)
  ) return undefined
  if (firstChar === '$' && /^\d+(?:[.,]\d*)*$/u.test(fullRest)) return undefined

  return { trigger: firstChar, start: tokenStart, end: tokenEnd, query }
}

/**
 * Replace the active `/<query>` or `$<query>` token with `<trigger><skill.name> `,
 * preserving the original trigger character and placing the caret right after the trailing space.
 */
export function applySkillSelection(
  text: string,
  active: ActiveSkillTrigger,
  skill: Pick<WorkspaceSkillEntry, 'name'>,
): { readonly text: string; readonly caret: number } {
  const before = text.slice(0, active.start)
  const after = text.slice(active.end)
  const rest = after.startsWith(' ') ? after.slice(1) : after
  const inserted = `${active.trigger}${skill.name} `
  return {
    text: `${before}${inserted}${rest}`,
    caret: before.length + inserted.length,
  }
}

function isWordBoundary(text: string, index: number): boolean {
  if (index <= 0) return true
  const prev = text[index - 1]!
  return prev === '-' || prev === '_' || prev === '.' || prev === ':' || prev === '/'
}

function isSubsequenceMatch(haystack: string, needle: string): boolean {
  let j = 0
  for (let i = 0; i < haystack.length && j < needle.length; i += 1) {
    if (haystack[i] === needle[j]) j += 1
  }
  return j === needle.length
}

function scoreWorkspaceSkill(skill: WorkspaceSkillEntry, queryLower: string): number {
  const nameLower = skill.name.toLowerCase()
  if (nameLower === queryLower) return 0
  if (nameLower.startsWith(queryLower)) return 1
  const subIdx = nameLower.indexOf(queryLower)
  if (subIdx > 0) return isWordBoundary(nameLower, subIdx) ? 2 : 3
  if (isSubsequenceMatch(nameLower, queryLower)) return 4
  const sourceLower = skill.sourceDir.toLowerCase()
  if (sourceLower.includes(queryLower)) return 5
  const descLower = skill.description?.toLowerCase() ?? ''
  if (descLower.includes(queryLower)) return 6
  return -1
}

/** Instant client-side filter & rank for responsive (<16ms) autocomplete typing. */
export function filterWorkspaceSkills(
  skills: readonly WorkspaceSkillEntry[],
  query: string,
  limit = COMPOSER_SKILL_VISIBLE_LIMIT,
): readonly WorkspaceSkillEntry[] {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) {
    return [...skills]
      .sort((a, b) => {
        if (a.scope !== b.scope) return a.scope === 'workspace' ? -1 : 1
        return a.name.localeCompare(b.name)
      })
      .slice(0, limit)
  }
  const ranked: { readonly skill: WorkspaceSkillEntry; readonly score: number }[] = []
  for (const skill of skills) {
    const score = scoreWorkspaceSkill(skill, trimmed)
    if (score >= 0) ranked.push({ skill, score })
  }
  ranked.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    if (a.skill.scope !== b.skill.scope) return a.skill.scope === 'workspace' ? -1 : 1
    if (a.skill.name.length !== b.skill.name.length) return a.skill.name.length - b.skill.name.length
    return a.skill.name.localeCompare(b.skill.name)
  })
  return ranked.slice(0, limit).map(entry => entry.skill)
}

/** Split `skill.name` into highlighted/plain spans for substring query matches. */
export function highlightSkillNameMatch(name: string, query: string): readonly SkillNameSegment[] {
  const trimmed = query.trim()
  if (!trimmed) return [{ text: name, match: false }]
  const idx = name.toLowerCase().indexOf(trimmed.toLowerCase())
  if (idx < 0) return [{ text: name, match: false }]
  const segments: SkillNameSegment[] = []
  if (idx > 0) segments.push({ text: name.slice(0, idx), match: false })
  segments.push({ text: name.slice(idx, idx + trimmed.length), match: true })
  if (idx + trimmed.length < name.length) {
    segments.push({ text: name.slice(idx + trimmed.length), match: false })
  }
  return segments
}

/** Keyboard navigation resolver (`ArrowDown` / `ArrowUp` / `Enter` / `Tab` / `Escape`). */
export function resolveSkillMenuKeyAction(input: {
  readonly key: string
  readonly count: number
  readonly highlightedIndex: number
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly isComposing?: boolean
}): SkillMenuKeyAction {
  if (input.isComposing) return undefined
  if (input.key === 'Escape') return { type: 'close' }
  if (input.key === 'ArrowDown') {
    return { type: 'highlight', index: input.count > 0 ? (input.highlightedIndex + 1) % input.count : 0 }
  }
  if (input.key === 'ArrowUp') {
    return { type: 'highlight', index: input.count > 0 ? (input.highlightedIndex - 1 + input.count) % input.count : 0 }
  }
  if (
    (input.key === 'Enter' || input.key === 'Tab')
    && !input.metaKey && !input.ctrlKey && !input.altKey && !input.shiftKey
    && input.count > 0
  ) {
    return {
      type: 'select',
      index: input.highlightedIndex >= 0 && input.highlightedIndex < input.count ? input.highlightedIndex : 0,
    }
  }
  return undefined
}

function writeCatalogCache(cacheKey: string, skills: readonly WorkspaceSkillEntry[], now: number): void {
  catalogCache.delete(cacheKey)
  catalogCache.set(cacheKey, { skills, fetchedAt: now })
  while (catalogCache.size > MAX_CACHE_ENTRIES) {
    const oldest = catalogCache.keys().next().value
    if (oldest !== undefined) catalogCache.delete(oldest)
  }
}

export function readCachedWorkspaceSkills(
  workspacePath?: string,
  runtimeId?: string,
  now = Date.now(),
): { readonly skills: readonly WorkspaceSkillEntry[]; readonly fresh: boolean } | undefined {
  const key = buildCatalogCacheKey(workspacePath, runtimeId)
  const hit = catalogCache.get(key)
  if (!hit) return undefined
  return { skills: hit.skills, fresh: now - hit.fetchedAt < COMPOSER_SKILL_CACHE_TTL_MS }
}

/** Fetch the skill catalog via Host-closure bridge `window.__cordisxPlatformWorkspaceSkillsV1`. */
export async function fetchWorkspaceSkills(input: {
  readonly workspacePath?: string
  readonly runtimeId?: string
  readonly query?: string
  readonly limit?: number
  readonly force?: boolean
  readonly now?: number
} = {}): Promise<WorkspaceSkillsFetchResult> {
  const bridge = readWorkspaceSkillsBridge()
  if (!bridge) return { ok: false, reason: 'unsupported' }

  const workspacePath = input.workspacePath?.trim() || undefined
  const runtimeId = input.runtimeId?.trim() || undefined
  const query = input.query?.trim() || undefined
  const limit = input.limit ?? COMPOSER_SKILL_DEFAULT_LIMIT
  const now = input.now ?? Date.now()
  const cacheKey = buildCatalogCacheKey(workspacePath, runtimeId)

  if (!query && !input.force) {
    const cached = readCachedWorkspaceSkills(workspacePath, runtimeId, now)
    if (cached?.fresh) return { ok: true, skills: cached.skills }
  }

  const inflightKey = query ? `${cacheKey}\0q:${query}\0l:${limit}` : `${cacheKey}\0l:${limit}`
  const existing = inflightRequests.get(inflightKey)
  if (existing) return await existing

  const request: WorkspaceSkillsRequest = {
    ...(workspacePath ? { workspacePath } : {}),
    ...(runtimeId ? { runtimeId } : {}),
    ...(query ? { query } : {}),
    limit,
  }

  const task = (async (): Promise<WorkspaceSkillsFetchResult> => {
    try {
      const parsed = parseSkillsBridgePayload(await bridge(request))
      if (parsed.ok && !query) writeCatalogCache(cacheKey, parsed.skills, Date.now())
      return parsed
    } catch (err) {
      return { ok: false, reason: 'failed', message: err instanceof Error ? err.message : undefined }
    }
  })()

  inflightRequests.set(inflightKey, task)
  try {
    return await task
  } finally {
    if (inflightRequests.get(inflightKey) === task) inflightRequests.delete(inflightKey)
  }
}

export function resetWorkspaceSkillsCacheForTests(): void {
  catalogCache.clear()
  inflightRequests.clear()
}
