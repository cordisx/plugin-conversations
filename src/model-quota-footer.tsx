import { useEffect, useState } from 'cordisx/react'
import './model-quota-footer.css'

export type ComposerQuotaWindow = {
  readonly id: string
  readonly label: string
  readonly usedPercent: number
  readonly remainingPercent?: number
  readonly resetAt?: string
}

export type ComposerQuotaBalance = {
  readonly amount: number
  readonly currency: string
  readonly label?: string
}

export type ComposerQuotaEntry = {
  readonly id: string
  readonly kind: 'runtime-subscription' | 'model-service'
  readonly runtime?: string
  readonly profileId?: string
  readonly providerId?: string
  readonly displayName: string
  readonly status: string
  readonly windows: readonly ComposerQuotaWindow[]
  readonly balance?: ComposerQuotaBalance
}

export type ComposerQuotaSnapshot = {
  readonly fetchedAt: string
  readonly entries: readonly ComposerQuotaEntry[]
}

const QUOTA_CACHE_TTL_MS = 30_000

let cachedSnapshot: ComposerQuotaSnapshot | null = null
let cachedAt = 0
let inflightRequest: Promise<ComposerQuotaSnapshot | null> | null = null

function isGuestReadOnly(): boolean {
  if (typeof window === 'undefined') return false
  const principal = (window as { readonly __cordisxSessionPrincipalV1?: { readonly mode?: string } })
    .__cordisxSessionPrincipalV1
  return principal?.mode === 'guest-readonly'
}

/** Clear the in-memory `/api/quotas` cache (used by tests). */
export function resetQuotaFooterCache(): void {
  cachedSnapshot = null
  cachedAt = 0
  inflightRequest = null
}

/** Fetch `/api/quotas` with a 30s TTL in-memory cache; fails silently to `null` on errors or guest-readonly mode. */
export async function fetchQuotaSnapshotCached(
  fetchImpl?: typeof fetch,
  force = false,
): Promise<ComposerQuotaSnapshot | null> {
  if (isGuestReadOnly()) return null
  const now = Date.now()
  if (!force && cachedAt > 0 && now - cachedAt < QUOTA_CACHE_TTL_MS) {
    return cachedSnapshot
  }
  if (!force && inflightRequest) return inflightRequest
  const fetchFn = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetchFn) return null
  const request = (async () => {
    try {
      const response = await fetchFn('/api/quotas', { credentials: 'same-origin' })
      if (!response.ok) {
        cachedSnapshot = null
        cachedAt = Date.now()
        return null
      }
      const data = await response.json() as Partial<ComposerQuotaSnapshot> | null
      if (!data || !Array.isArray(data.entries)) {
        cachedSnapshot = null
        cachedAt = Date.now()
        return null
      }
      const snapshot: ComposerQuotaSnapshot = {
        fetchedAt: typeof data.fetchedAt === 'string' ? data.fetchedAt : new Date().toISOString(),
        entries: data.entries,
      }
      cachedSnapshot = snapshot
      cachedAt = Date.now()
      return snapshot
    } catch {
      cachedSnapshot = null
      cachedAt = Date.now()
      return null
    } finally {
      inflightRequest = null
    }
  })()
  inflightRequest = request
  return request
}

/** Strip a `mesh:<nodeId>:` prefix from a provider/service identifier. */
export function stripMeshProviderPrefix(id?: string): string | undefined {
  if (typeof id !== 'string') return undefined
  const trimmed = id.trim()
  if (!trimmed) return undefined
  if (!trimmed.startsWith('mesh:')) return trimmed
  const rest = trimmed.slice(5)
  const sep = rest.indexOf(':')
  if (sep <= 0 || sep >= rest.length - 1) return trimmed
  return rest.slice(sep + 1).trim() || undefined
}

function normalizeQuotaRuntimeAlias(raw?: string): string | undefined {
  const stripped = stripMeshProviderPrefix(raw)?.toLowerCase()
  if (!stripped) return undefined
  if (stripped === 'codex' || stripped === 'codex-ssh' || stripped === 'openai') return 'codex'
  if (stripped === 'claude-code' || stripped === 'claude' || stripped === 'claude-code-local') return 'claude-code'
  if (stripped === 'agy' || stripped === 'antigravity' || stripped === 'agy-local') return 'agy'
  if (stripped === 'dsh') return 'dsh'
  return undefined
}

export function isQuotaEntryLive(entry: ComposerQuotaEntry | undefined): entry is ComposerQuotaEntry {
  return Boolean(entry && (entry.windows.length > 0 || entry.balance !== undefined))
}

/**
 * Match the active runtime / service / provider to a live quota entry:
 * - First checks exact `provider:<serviceId>` / `provider:<providerId>` (after stripping any `mesh:` prefix).
 * - Falls back to `runtime:<canonicalRuntime>:...` (preferring `:default` when multiple profiles exist).
 */
export function matchQuotaEntry(
  snapshot: ComposerQuotaSnapshot | null,
  target: {
    readonly runtimeId?: string
    readonly serviceId?: string
    readonly providerId?: string
  },
): ComposerQuotaEntry | undefined {
  if (!snapshot || snapshot.entries.length === 0) return undefined
  const providerCandidates = [
    stripMeshProviderPrefix(target.serviceId)?.toLowerCase(),
    stripMeshProviderPrefix(target.providerId)?.toLowerCase(),
  ].filter((value, index, list): value is string => Boolean(value) && list.indexOf(value) === index)

  for (const candidate of providerCandidates) {
    const exact = snapshot.entries.find(
      entry =>
        entry.kind === 'model-service'
        && (entry.providerId?.toLowerCase() === candidate || entry.id.toLowerCase() === `provider:${candidate}`)
        && isQuotaEntryLive(entry),
    )
    if (exact) return exact
  }

  const runtimeCandidates = [
    normalizeQuotaRuntimeAlias(target.serviceId),
    normalizeQuotaRuntimeAlias(target.providerId),
    normalizeQuotaRuntimeAlias(target.runtimeId),
  ].filter((value, index, list): value is string => Boolean(value) && list.indexOf(value) === index)

  for (const runtime of runtimeCandidates) {
    const matches = snapshot.entries.filter(
      entry =>
        entry.kind === 'runtime-subscription'
        && (entry.runtime?.toLowerCase() === runtime || entry.id.toLowerCase().startsWith(`runtime:${runtime}:`))
        && isQuotaEntryLive(entry),
    )
    if (matches.length > 0) {
      return matches.find(entry => (entry.profileId ?? 'default') === 'default') ?? matches[0]
    }
  }
  return undefined
}

/** Build the Manager Web deep-link URL for a matched quota entry. */
export function quotaEntryTargetPath(entry: ComposerQuotaEntry): string | undefined {
  if (entry.kind === 'runtime-subscription' && entry.runtime) {
    return `/manager/model-services?subscription=${
      encodeURIComponent(`${entry.runtime}:${entry.profileId ?? 'default'}`)
    }`
  }
  if (entry.kind === 'model-service' && entry.providerId) {
    return `/manager/model-services/${encodeURIComponent(entry.providerId)}`
  }
  return undefined
}

/** Compute clamped remaining percentage (`0..100`) from `remainingPercent` or `100 - usedPercent`. */
export function remainingPercentOf(window: Pick<ComposerQuotaWindow, 'usedPercent' | 'remainingPercent'>): number {
  const raw = typeof window.remainingPercent === 'number' && Number.isFinite(window.remainingPercent)
    ? window.remainingPercent
    : 100 - (Number.isFinite(window.usedPercent) ? window.usedPercent : 0)
  return Math.max(0, Math.min(100, raw))
}

/** Color tone aligned with remaining quota: green >= 30%, amber 15%..30%, red <= 15%. */
export function quotaRemainingTone(remainingPercent: number): 'ok' | 'warning' | 'danger' {
  if (remainingPercent <= 15) return 'danger'
  if (remainingPercent < 30) return 'warning'
  return 'ok'
}

export function formatQuotaBalanceShort(balance: ComposerQuotaBalance): string {
  const currency = balance.currency.toUpperCase()
  const symbol = currency === 'USD' ? '$' : currency === 'CNY' ? '¥' : ''
  const formatted = Number.isFinite(balance.amount) ? balance.amount.toFixed(2) : '0.00'
  return symbol ? `${symbol}${formatted}` : `${formatted} ${currency}`
}

export function formatQuotaResetShort(
  resetAt: string | undefined,
  zh: boolean,
  nowMs = Date.now(),
): string | undefined {
  if (!resetAt) return undefined
  const targetMs = Date.parse(resetAt)
  if (!Number.isFinite(targetMs)) return undefined
  const diffSeconds = (targetMs - nowMs) / 1000
  if (diffSeconds <= 0) return zh ? '即将重置' : 'soon'
  const totalMinutes = Math.max(1, Math.floor(diffSeconds / 60))
  const days = Math.floor(totalMinutes / (24 * 60))
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return zh ? `${days}天${hours}小时` : `${days}d ${hours}h`
  if (hours > 0) return zh ? `${hours}小时${minutes}分` : `${hours}h ${minutes}m`
  return zh ? `${minutes}分钟` : `${minutes}m`
}

function ChevronRightGlyph() {
  return (
    <svg className='cx-model-quota-chevron' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M4.5 2.5L8 6L4.5 9.5'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function ModelQuotaFooter({
  runtimeId,
  serviceId,
  providerId,
  zh,
  open,
  snapshotOverride,
  onNavigate,
}: {
  readonly runtimeId?: string
  readonly serviceId?: string
  readonly providerId?: string
  readonly zh: boolean
  readonly open: boolean
  readonly snapshotOverride?: ComposerQuotaSnapshot | null
  readonly onNavigate?: (targetPath: string) => void
}) {
  const [snapshot, setSnapshot] = useState<ComposerQuotaSnapshot | null>(() =>
    snapshotOverride !== undefined ? snapshotOverride : cachedSnapshot
  )

  useEffect(() => {
    if (snapshotOverride !== undefined) {
      setSnapshot(snapshotOverride)
      return
    }
    if (!open) return
    let cancelled = false
    void fetchQuotaSnapshotCached().then(next => {
      if (!cancelled) setSnapshot(next)
    })
    return () => {
      cancelled = true
    }
  }, [open, snapshotOverride])

  const entry = matchQuotaEntry(snapshotOverride !== undefined ? snapshotOverride : snapshot, {
    runtimeId,
    serviceId,
    providerId,
  })
  if (!isQuotaEntryLive(entry)) return null

  const windows = entry.windows.slice(0, 2)
  const targetPath = quotaEntryTargetPath(entry)

  const handleClick = () => {
    if (!targetPath) return
    onNavigate?.(targetPath)
    if (onNavigate) return
    if (typeof window !== 'undefined' && window.location?.assign) {
      window.location.assign(targetPath)
    }
  }

  const label = zh ? `查看 ${entry.displayName} 额度详情` : `View ${entry.displayName} quota details`

  return (
    <div className='cx-model-quota-footer' data-model-quota-footer={entry.id}>
      <button
        type='button'
        className='cx-model-quota-button'
        aria-label={label}
        title={label}
        data-quota-target={targetPath}
        onClick={handleClick}
      >
        <span className='cx-model-quota-content'>
          {windows.length > 0
            ? windows.map(win => {
              const remaining = remainingPercentOf(win)
              const rounded = Math.round(remaining)
              const tone = quotaRemainingTone(remaining)
              const resetShort = formatQuotaResetShort(win.resetAt, zh)
              return (
                <span key={win.id} className='cx-model-quota-row' data-quota-window={win.id}>
                  <span className='cx-model-quota-row-head'>
                    <span className='cx-model-quota-label-group'>
                      <span className='cx-model-quota-label'>{win.label}</span>
                      {resetShort && <span className='cx-model-quota-reset'>{resetShort}</span>}
                    </span>
                    <span className='cx-model-quota-value' data-tone={tone}>
                      {zh ? `剩余 ${rounded}%` : `${rounded}% left`}
                    </span>
                  </span>
                  <span
                    className='cx-model-quota-bar'
                    role='progressbar'
                    aria-label={`${entry.displayName} ${win.label}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={rounded}
                  >
                    <span
                      className='cx-model-quota-bar-fill'
                      data-tone={tone}
                      style={{ width: `${remaining}%` }}
                    />
                  </span>
                </span>
              )
            })
            : entry.balance
            ? (
              <span className='cx-model-quota-balance-row'>
                <span className='cx-model-quota-label'>{entry.balance.label ?? (zh ? '余额' : 'Balance')}</span>
                <span className='cx-model-quota-value'>{formatQuotaBalanceShort(entry.balance)}</span>
              </span>
            )
            : null}
        </span>
        <ChevronRightGlyph />
      </button>
    </div>
  )
}
