export const PANE_OBSERVABILITY_EVENTS_ENDPOINT = '/api/pane-observability/events' as const

export type PaneObservabilityBounds = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type PaneObservabilityEventPayload = {
  readonly conversationId?: string | null
  readonly paneId: string
  readonly paneType: string
  readonly targetNodeId?: string
  readonly action: string
  readonly summary: string
  readonly url?: string
  readonly targetLabel?: string
  readonly selector?: string
  readonly bounds?: PaneObservabilityBounds
  readonly metadata?: Readonly<Record<string, unknown>>
}

export type PaneObservabilityEmitOptions = {
  readonly endpoint?: string
  readonly fetcher?: typeof fetch
}

const SENSITIVE_KEY_RE = /(?:pass(?:word|wd)?|secret|token|authorization|cookie|api[-_]?key|credential)/iu
const SENSITIVE_VALUE_RE = /\b(?:cxk_[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/-]{8,})\b/gu

let hostEndpointUnsupported = false

export function resetPaneObservabilityUnsupportedForTests(): void {
  hostEndpointUnsupported = false
}

function sanitizeTelemetryString(value: string, maxLen = 512): string {
  const redacted = value.replace(SENSITIVE_VALUE_RE, '[REDACTED]')
  return redacted.length > maxLen ? redacted.slice(0, maxLen) : redacted
}

function sanitizeTelemetryMetadata(
  raw: Readonly<Record<string, unknown>> | undefined,
  depth = 0,
  seen = new WeakSet<object>(),
): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || depth > 3) return undefined
  if (seen.has(raw)) return undefined
  seen.add(raw)
  const out: Record<string, unknown> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 24) break
    if (!k || SENSITIVE_KEY_RE.test(k)) continue
    if (typeof v === 'string') {
      out[k] = sanitizeTelemetryString(v, 256)
      count += 1
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v
      count += 1
    } else if (typeof v === 'boolean' || v === null) {
      out[k] = v
      count += 1
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = sanitizeTelemetryMetadata(v as Record<string, unknown>, depth + 1, seen)
      if (nested && Object.keys(nested).length > 0) {
        out[k] = nested
        count += 1
      }
    }
  }
  return count > 0 ? out : undefined
}

function canPostToRelativeEndpoint(): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.location?.protocol !== 'string') return false
    return window.location.protocol === 'http:' || window.location.protocol === 'https:'
  } catch {
    return false
  }
}

export function buildPaneObservabilityBody(event: PaneObservabilityEventPayload): Record<string, unknown> {
  const metadata = sanitizeTelemetryMetadata(event.metadata)
  const body: Record<string, unknown> = {
    paneId: event.paneId.slice(0, 128),
    paneType: event.paneType.slice(0, 80),
    action: event.action.slice(0, 64),
    summary: sanitizeTelemetryString(event.summary, 300),
  }
  if (event.conversationId !== undefined) body.conversationId = event.conversationId
  if (event.targetNodeId) body.targetNodeId = event.targetNodeId.slice(0, 128)
  if (event.url) body.url = sanitizeTelemetryString(event.url, 1024)
  if (event.targetLabel) body.targetLabel = sanitizeTelemetryString(event.targetLabel, 200)
  if (event.selector) body.selector = sanitizeTelemetryString(event.selector, 300)
  if (event.bounds) body.bounds = event.bounds
  if (metadata) body.metadata = metadata
  return body
}

/**
 * Best-effort fire-and-forget UI action telemetry to `POST /api/pane-observability/events`.
 * Silently ignored if disabled, offline, or the Host does not expose the endpoint (404/405).
 */
export function emitPaneObservabilityEvent(
  event: PaneObservabilityEventPayload,
  options?: PaneObservabilityEmitOptions,
): void {
  if (!options?.fetcher && hostEndpointUnsupported) return
  const fetcher = options?.fetcher ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetcher) return
  if (!options?.fetcher && !canPostToRelativeEndpoint()) return

  const endpoint = options?.endpoint ?? PANE_OBSERVABILITY_EVENTS_ENDPOINT
  try {
    const body = JSON.stringify(buildPaneObservabilityBody(event))
    void Promise.resolve(
      fetcher(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        keepalive: true,
      }),
    )
      .then(res => {
        if (!options?.fetcher && res && (res.status === 404 || res.status === 405)) {
          hostEndpointUnsupported = true
        }
      })
      .catch(() => {/* Best-effort telemetry must never surface errors. */})
  } catch { /* Ignore serialization/runtime failures. */ }
}
