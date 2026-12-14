import type { Ref } from './session.js'

export interface CordisXSessionPrincipalScopeV1 {
  readonly providerId: string
  readonly remoteSessionId: string
  readonly allowLiveStream: boolean
}

export interface CordisXSessionPrincipalAccountV1 {
  readonly accountId: string
  readonly role: 'admin' | 'member' | 'viewer'
  readonly displayName: string
  readonly avatarUrl?: string
}

export interface CordisXSessionPrincipalV1 {
  readonly mode: 'owner' | 'member' | 'guest-readonly'
  readonly canManageShares: boolean
  readonly shareId?: string
  readonly scope?: CordisXSessionPrincipalScopeV1
  readonly account?: CordisXSessionPrincipalAccountV1
}

export interface ShareRecordPublic {
  readonly shareId: string
  readonly providerId: string
  readonly remoteSessionId: string
  readonly title?: string
  readonly createdAt: string
  readonly expiresAt?: string | null
  readonly revokedAt?: string | null
  readonly allowLiveStream: boolean
  readonly url?: string
  readonly jsonUrl?: string
}

export interface ListSharesResponse {
  readonly shares: readonly ShareRecordPublic[]
  readonly publicOrigin: string | null
}

export interface CreateShareRequest {
  readonly providerId: string
  readonly remoteSessionId: string
  readonly title?: string
  readonly ttlSeconds?: number | null
  readonly allowLiveStream?: boolean
}

export interface CreateShareResponse {
  readonly share: ShareRecordPublic
  readonly url: string
  readonly jsonUrl?: string
}

export interface RevokeShareResponse {
  readonly revoked: true
  readonly shareId: string
}

const PRINCIPAL_GLOBAL_KEY = '__cordisxSessionPrincipalV1'
const VALID_MODES = new Set(['owner', 'member', 'guest-readonly'])
const VALID_ROLES = new Set(['admin', 'member', 'viewer'])
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function parseScope(value: unknown): CordisXSessionPrincipalScopeV1 | undefined {
  if (!isRecord(value)) return undefined
  const providerId = readNonEmptyString(value.providerId)
  const remoteSessionId = readNonEmptyString(value.remoteSessionId)
  if (!providerId || !remoteSessionId) return undefined
  return {
    providerId,
    remoteSessionId,
    allowLiveStream: value.allowLiveStream === true,
  }
}

function parseAccount(value: unknown): CordisXSessionPrincipalAccountV1 | undefined {
  if (!isRecord(value)) return undefined
  const accountId = readNonEmptyString(value.accountId)
  const displayName = readNonEmptyString(value.displayName)
  const role = typeof value.role === 'string' && VALID_ROLES.has(value.role)
    ? value.role as CordisXSessionPrincipalAccountV1['role']
    : undefined
  if (!accountId || !displayName || !role) return undefined
  const avatarUrl = readNonEmptyString(value.avatarUrl)
  return {
    accountId,
    role,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
  }
}

/** Read and validate the Host-injected `window.__cordisxSessionPrincipalV1` contract. */
export function readSessionPrincipal(hostGlobal?: unknown): CordisXSessionPrincipalV1 | undefined {
  const target = hostGlobal ?? (typeof window !== 'undefined' ? window : globalThis)
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return undefined
  let raw: unknown
  try {
    raw = Reflect.get(target as object, PRINCIPAL_GLOBAL_KEY)
  } catch {
    return undefined
  }
  if (!isRecord(raw)) return undefined
  const mode = typeof raw.mode === 'string' && VALID_MODES.has(raw.mode)
    ? raw.mode as CordisXSessionPrincipalV1['mode']
    : undefined
  if (!mode) return undefined
  const shareId = readNonEmptyString(raw.shareId)
  const scope = parseScope(raw.scope)
  const account = parseAccount(raw.account)
  return {
    mode,
    canManageShares: raw.canManageShares === true,
    ...(shareId ? { shareId } : {}),
    ...(scope ? { scope } : {}),
    ...(account ? { account } : {}),
  }
}

export function isGuestReadOnlyPrincipal(principal?: CordisXSessionPrincipalV1): boolean {
  return principal?.mode === 'guest-readonly'
}

export function canManageSessionShares(principal?: CordisXSessionPrincipalV1): boolean {
  return principal?.canManageShares === true
}

export function resolveGuestScopeRef(principal?: CordisXSessionPrincipalV1): Ref | undefined {
  if (!isGuestReadOnlyPrincipal(principal) || !principal?.scope) return undefined
  return {
    providerId: principal.scope.providerId,
    remoteSessionId: principal.scope.remoteSessionId,
  }
}

export function buildInteractiveConversationPath(target: Ref, currentSearch?: string): string {
  const params = new URLSearchParams()
  params.set('p.providerId', JSON.stringify(target.providerId))
  params.set('p.sessionId', JSON.stringify(target.remoteSessionId))
  const rawSearch = currentSearch ?? (typeof window !== 'undefined' ? window.location.search : '')
  if (rawSearch) {
    const source = new URLSearchParams(rawSearch).get('source')?.trim()
    if (source) params.set('source', source)
  }
  return `/manager/app/conversations%3Aopen-web/web-chat-session?${params.toString()}`
}

export function buildGuestContinueToChatUrl(target: Ref, currentSearch?: string): string {
  const targetPath = buildInteractiveConversationPath(target, currentSearch)
  return `/api/auth/continue?next=${encodeURIComponent(targetPath)}`
}

export function isLoopbackOrigin(origin: string | null | undefined, fallbackHref?: string): boolean {
  const candidate = origin?.trim() || fallbackHref?.trim()
    || (typeof window !== 'undefined' ? window.location.href : '')
  if (!candidate) return true
  try {
    const parsed = new URL(candidate)
    const host = parsed.hostname.toLowerCase()
    return LOOPBACK_HOSTNAMES.has(host) || host.endsWith('.localhost')
  } catch {
    return true
  }
}

function parseShareRecord(raw: unknown): ShareRecordPublic | undefined {
  if (!isRecord(raw)) return undefined
  const shareId = readNonEmptyString(raw.shareId)
  const providerId = readNonEmptyString(raw.providerId)
  const remoteSessionId = readNonEmptyString(raw.remoteSessionId)
  const createdAt = readNonEmptyString(raw.createdAt)
  if (!shareId || !providerId || !remoteSessionId || !createdAt) return undefined
  const title = readNonEmptyString(raw.title)
  const expiresAt = typeof raw.expiresAt === 'string' ? raw.expiresAt : raw.expiresAt === null ? null : undefined
  const revokedAt = typeof raw.revokedAt === 'string' ? raw.revokedAt : raw.revokedAt === null ? null : undefined
  const url = readNonEmptyString(raw.url) ?? readNonEmptyString(raw.shareUrl)
  const jsonUrl = readNonEmptyString(raw.jsonUrl)
  return {
    shareId,
    providerId,
    remoteSessionId,
    ...(title ? { title } : {}),
    createdAt,
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(revokedAt !== undefined ? { revokedAt } : {}),
    allowLiveStream: raw.allowLiveStream === true,
    ...(url ? { url } : {}),
    ...(jsonUrl ? { jsonUrl } : {}),
  }
}

const SHARE_URL_CACHE_STORAGE_KEY = 'cordisx.conversations.shareUrls.v1'
const MAX_CACHED_SHARE_URLS = 200

type CachedShareUrlEntry = {
  readonly url: string
  readonly sessionKey: string
  readonly updatedAt: number
}

export type ShareUrlStorageLike = Pick<Storage, 'getItem' | 'setItem'>

function getDefaultShareUrlStorage(): ShareUrlStorageLike | undefined {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : undefined
  } catch {
    return undefined
  }
}

function readRawShareUrlEntries(
  storage: ShareUrlStorageLike | undefined = getDefaultShareUrlStorage(),
): Record<string, CachedShareUrlEntry> {
  if (!storage) return {}
  try {
    const raw = storage.getItem(SHARE_URL_CACHE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed)) return {}
    const entries: Record<string, CachedShareUrlEntry> = {}
    for (const [shareId, value] of Object.entries(parsed)) {
      if (!shareId.trim() || !isRecord(value)) continue
      const url = readNonEmptyString(value.url)
      const sessionKey = readNonEmptyString(value.sessionKey) ?? ''
      const updatedAt = typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt) ? value.updatedAt : 0
      if (url) entries[shareId] = { url, sessionKey, updatedAt }
    }
    return entries
  } catch {
    return {}
  }
}

function writeRawShareUrlEntries(
  entries: Record<string, CachedShareUrlEntry>,
  storage: ShareUrlStorageLike | undefined = getDefaultShareUrlStorage(),
): void {
  if (!storage) return
  try {
    const ordered = Object.entries(entries)
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_CACHED_SHARE_URLS)
    storage.setItem(SHARE_URL_CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(ordered)))
  } catch {
    /* Ignore storage quota or private-mode errors. */
  }
}

function entriesToUrlMap(entries: Record<string, CachedShareUrlEntry>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [shareId, entry] of Object.entries(entries)) {
    result[shareId] = entry.url
  }
  return result
}

export function buildShareSessionCacheKey(ref: Ref): string {
  return `${ref.providerId}\u0000${ref.remoteSessionId}`
}

export function readCachedShareUrlMap(
  storage: ShareUrlStorageLike | undefined = getDefaultShareUrlStorage(),
): Record<string, string> {
  return entriesToUrlMap(readRawShareUrlEntries(storage))
}

export function cacheShareUrl(
  shareId: string,
  url: string,
  sessionKey: string,
  storage: ShareUrlStorageLike | undefined = getDefaultShareUrlStorage(),
  nowMs = Date.now(),
): Record<string, string> {
  const entries = readRawShareUrlEntries(storage)
  entries[shareId] = { url, sessionKey, updatedAt: nowMs }
  writeRawShareUrlEntries(entries, storage)
  return entriesToUrlMap(entries)
}

export function removeCachedShareUrl(
  shareId: string,
  storage: ShareUrlStorageLike | undefined = getDefaultShareUrlStorage(),
): Record<string, string> {
  const entries = readRawShareUrlEntries(storage)
  if (shareId in entries) {
    delete entries[shareId]
    writeRawShareUrlEntries(entries, storage)
  }
  return entriesToUrlMap(entries)
}

export function pruneCachedShareUrlsForSession(
  sessionKey: string,
  activeShareIds: ReadonlySet<string>,
  storage: ShareUrlStorageLike | undefined = getDefaultShareUrlStorage(),
): Record<string, string> {
  const entries = readRawShareUrlEntries(storage)
  let changed = false
  for (const [shareId, entry] of Object.entries(entries)) {
    if (entry.sessionKey === sessionKey && !activeShareIds.has(shareId)) {
      delete entries[shareId]
      changed = true
    }
  }
  if (changed) writeRawShareUrlEntries(entries, storage)
  return entriesToUrlMap(entries)
}

/** Prefer server-returned `item.url`, falling back to same-browser `localStorage` cache for older Hosts. */
export function resolveShareRecordUrl(
  record: Pick<ShareRecordPublic, 'shareId' | 'url'>,
  cachedUrls?: Readonly<Record<string, string>>,
): string | undefined {
  return readNonEmptyString(record.url) ?? readNonEmptyString(cachedUrls?.[record.shareId])
}

/** Derive `/s/:token.json` from an existing share URL without clobbering query/hash segments. */
export function deriveShareJsonUrl(url: string | undefined): string | undefined {
  const clean = readNonEmptyString(url)
  if (!clean) return undefined
  try {
    const parsed = new URL(clean)
    if (!parsed.pathname.endsWith('.json')) {
      parsed.pathname = `${parsed.pathname}.json`
    }
    return parsed.href
  } catch {
    return clean.endsWith('.json') ? clean : `${clean}.json`
  }
}

/** Prefer server-returned `item.jsonUrl`, falling back to deriving `${url}.json` from the share URL. */
export function resolveShareRecordJsonUrl(
  record: Pick<ShareRecordPublic, 'shareId' | 'url' | 'jsonUrl'>,
  cachedUrls?: Readonly<Record<string, string>>,
): string | undefined {
  return readNonEmptyString(record.jsonUrl) ?? deriveShareJsonUrl(resolveShareRecordUrl(record, cachedUrls))
}

export function isActiveShareRecord(record: ShareRecordPublic, nowMs = Date.now()): boolean {
  if (record.revokedAt) return false
  if (record.expiresAt) {
    const expMs = Date.parse(record.expiresAt)
    if (Number.isFinite(expMs) && expMs <= nowMs) return false
  }
  return true
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const data = await res.json() as Record<string, unknown>
    const msg = readNonEmptyString(data.message) ?? readNonEmptyString(data.error)
    if (msg) return msg
  } catch {
    /* Fall back to HTTP status text. */
  }
  return `HTTP ${res.status}`
}

export async function listSessionShares(
  ref: Ref,
  fetchFn: FetchLike = fetch,
): Promise<ListSharesResponse> {
  const params = new URLSearchParams({
    providerId: ref.providerId,
    remoteSessionId: ref.remoteSessionId,
  })
  const res = await fetchFn(`/api/shares?${params.toString()}`, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(await readErrorMessage(res))
  const body = await res.json() as Record<string, unknown>
  const rawShares = Array.isArray(body.shares) ? body.shares : []
  const shares = rawShares
    .map(parseShareRecord)
    .filter((item): item is ShareRecordPublic => item !== undefined)
  const publicOrigin = typeof body.publicOrigin === 'string' && body.publicOrigin.trim()
    ? body.publicOrigin.trim()
    : null
  return { shares, publicOrigin }
}

export async function createSessionShare(
  input: CreateShareRequest,
  fetchFn: FetchLike = fetch,
): Promise<CreateShareResponse> {
  const res = await fetchFn('/api/shares', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  })
  if (!res.ok) throw new Error(await readErrorMessage(res))
  const body = await res.json() as Record<string, unknown>
  const share = parseShareRecord(body.share)
  const url = readNonEmptyString(body.url)
  const jsonUrl = readNonEmptyString(body.jsonUrl)
  if (!share || !url) throw new Error('Invalid share response')
  return { share, url, ...(jsonUrl ? { jsonUrl } : {}) }
}

export async function revokeSessionShare(
  shareId: string,
  fetchFn: FetchLike = fetch,
): Promise<RevokeShareResponse> {
  const res = await fetchFn(`/api/shares/${encodeURIComponent(shareId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(await readErrorMessage(res))
  const body = await res.json() as Record<string, unknown>
  return {
    revoked: true,
    shareId: readNonEmptyString(body.shareId) ?? shareId,
  }
}
