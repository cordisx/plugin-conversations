import { useEffect, useState } from 'cordisx/react'
import type { MessageEnvelopeChannelSourceV1, MessageEnvelopeSenderV1 } from './message-envelope.js'

export interface HostChannelSenderAvatarRequest {
  readonly adapterId: string
  readonly userId: string
  readonly accountId?: string
  readonly tenantId?: string
}

export type HostChannelSenderAvatarResult =
  | { readonly ok: true; readonly dataUrl: string | null }
  | { readonly ok: false; readonly code?: string }

type HostChannelSenderAvatarBridge = (
  request: HostChannelSenderAvatarRequest,
) => Promise<HostChannelSenderAvatarResult>

const HOST_AVATAR_BRIDGE_KEY = '__cordisxPlatformChannelSenderAvatarV1'
const SAFE_DATA_IMAGE_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u
const MAX_CACHE_ENTRIES = 256
const NEGATIVE_CACHE_MS = 60_000

const positiveCache = new Map<string, string>()
const negativeCache = new Map<string, number>()
const inflight = new Map<string, Promise<string | undefined>>()

function readHostAvatarBridge(): HostChannelSenderAvatarBridge | undefined {
  const candidate = Reflect.get(globalThis, HOST_AVATAR_BRIDGE_KEY)
  return typeof candidate === 'function' ? candidate as HostChannelSenderAvatarBridge : undefined
}

function buildCacheKey(req: HostChannelSenderAvatarRequest): string {
  return JSON.stringify([req.adapterId, req.accountId ?? '', req.tenantId ?? '', req.userId])
}

function setPositive(key: string, dataUrl: string): void {
  positiveCache.delete(key)
  positiveCache.set(key, dataUrl)
  negativeCache.delete(key)
  while (positiveCache.size > MAX_CACHE_ENTRIES) {
    const oldest = positiveCache.keys().next().value
    if (oldest !== undefined) positiveCache.delete(oldest)
  }
}

function setNegative(key: string): void {
  negativeCache.delete(key)
  negativeCache.set(key, Date.now() + NEGATIVE_CACHE_MS)
  while (negativeCache.size > MAX_CACHE_ENTRIES) {
    const oldest = negativeCache.keys().next().value
    if (oldest !== undefined) negativeCache.delete(oldest)
  }
}

export function normalizeChannelAvatarQuery(
  channel?: Pick<MessageEnvelopeChannelSourceV1, 'adapterId' | 'accountId' | 'tenantId'>,
  sender?: Pick<MessageEnvelopeSenderV1, 'id'>,
): HostChannelSenderAvatarRequest | undefined {
  const adapterId = channel?.adapterId?.trim().toLowerCase()
  const userId = sender?.id?.trim()
  if (!adapterId || !userId) return undefined
  if (adapterId !== 'feishu' && adapterId !== 'lark') return undefined
  const accountId = channel?.accountId?.trim() || undefined
  const tenantId = channel?.tenantId?.trim() || undefined
  return {
    adapterId,
    userId,
    ...(accountId ? { accountId } : {}),
    ...(tenantId ? { tenantId } : {}),
  }
}

/** Resolve a verified `data:image/*;base64,...` sender avatar through the Host-authenticated Channel bridge. */
export async function resolveChannelSenderAvatar(
  request: HostChannelSenderAvatarRequest,
): Promise<string | undefined> {
  const key = buildCacheKey(request)
  const hit = positiveCache.get(key)
  if (hit) return hit
  const negUntil = negativeCache.get(key)
  if (negUntil !== undefined && negUntil > Date.now()) return undefined
  const existing = inflight.get(key)
  if (existing) return await existing
  const bridge = readHostAvatarBridge()
  if (!bridge) return undefined
  const task = (async (): Promise<string | undefined> => {
    try {
      const result = await bridge(request)
      if (
        result && result.ok === true && typeof result.dataUrl === 'string'
        && SAFE_DATA_IMAGE_URL_RE.test(result.dataUrl)
      ) {
        setPositive(key, result.dataUrl)
        return result.dataUrl
      }
      setNegative(key)
      return undefined
    } catch {
      setNegative(key)
      return undefined
    }
  })()
  inflight.set(key, task)
  try {
    return await task
  } finally {
    if (inflight.get(key) === task) inflight.delete(key)
  }
}

export function useResolvedChannelSenderAvatar(
  channel: Pick<MessageEnvelopeChannelSourceV1, 'adapterId' | 'accountId' | 'tenantId'> | undefined,
  sender: Pick<MessageEnvelopeSenderV1, 'id'> | undefined,
  explicitAvatarUrl: string | undefined,
): string | undefined {
  const query = explicitAvatarUrl ? undefined : normalizeChannelAvatarQuery(channel, sender)
  const key = query ? buildCacheKey(query) : undefined
  const cached = key ? positiveCache.get(key) : undefined
  const [resolved, setResolved] = useState<string | undefined>(cached)

  useEffect(() => {
    if (explicitAvatarUrl || !query || !key) {
      setResolved(undefined)
      return
    }
    const immediate = positiveCache.get(key)
    if (immediate) {
      setResolved(immediate)
      return
    }
    let active = true
    void resolveChannelSenderAvatar(query).then(url => {
      if (active && url) setResolved(url)
    })
    return () => {
      active = false
    }
  }, [explicitAvatarUrl, key])

  return explicitAvatarUrl ?? cached ?? resolved
}

export function resetChannelSenderAvatarCacheForTests(): void {
  positiveCache.clear()
  negativeCache.clear()
  inflight.clear()
}
