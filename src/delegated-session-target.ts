import type { CordisXSessionSummary } from 'cordisx/contracts'
import type { MessageEnvelopeHeaderV1 } from './message-envelope.js'
import type { OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { key, type Ref } from './session.js'

export type DelegatedSessionLookupEntry = {
  readonly ref: Ref
  readonly title?: string
}

export type DelegatedSessionLookup = ReadonlyMap<string, readonly DelegatedSessionLookupEntry[]>

export type ResolvedDelegatedSessionTarget = {
  readonly ref: Ref
  readonly providerId: string
  readonly sessionId: string
  readonly title?: string
  readonly isCurrentSession: boolean
}

function resolveKnownSessionTitle(
  session: CordisXSessionSummary,
  org?: OrganizationState,
): string | undefined {
  const customTitle = org?.sessions[key(session.ref)]?.customTitle?.trim()
  if (customTitle) return customTitle
  const unwrapped = displayTitle(session.title, '').trim()
  if (!unwrapped || unwrapped === session.ref.remoteSessionId) return undefined
  return unwrapped
}

/**
 * Build an O(1) lookup index from `remoteSessionId` to known catalog session refs & display titles.
 * Multiple providers sharing the same remoteSessionId are preserved so exact `providerId` matches win.
 */
export function buildDelegatedSessionLookup(
  sessions?: readonly CordisXSessionSummary[],
  org?: OrganizationState,
): DelegatedSessionLookup {
  const map = new Map<string, DelegatedSessionLookupEntry[]>()
  if (!sessions || sessions.length === 0) return map
  for (const session of sessions) {
    const sessionId = session.ref.remoteSessionId.trim()
    const providerId = session.ref.providerId.trim()
    if (!sessionId || !providerId) continue
    const title = resolveKnownSessionTitle(session, org)
    const entry: DelegatedSessionLookupEntry = {
      ref: { providerId, remoteSessionId: sessionId },
      ...(title ? { title } : {}),
    }
    const existing = map.get(sessionId)
    if (existing) {
      if (!existing.some(item => item.ref.providerId === providerId)) {
        existing.push(entry)
      }
    } else {
      map.set(sessionId, [entry])
    }
  }
  return map
}

/**
 * Resolve exact `{ providerId, sessionId, title? }` navigation metadata for an `agent-delegated` envelope.
 * Returns `undefined` for non-delegated envelopes, missing `sessionId`, or unresolvable `providerId`.
 */
export function resolveDelegatedSessionTarget(input: {
  readonly header: MessageEnvelopeHeaderV1
  readonly sessionLookup?: DelegatedSessionLookup
  readonly currentSessionRef?: Ref
}): ResolvedDelegatedSessionTarget | undefined {
  const { header, sessionLookup, currentSessionRef } = input
  if (header.kind !== 'agent-delegated') return undefined
  const originSession = header.source?.originSession
  const sessionId = originSession?.sessionId?.trim()
  if (!sessionId) return undefined

  const envelopeProviderId = originSession?.providerId?.trim()
  const candidates = sessionLookup?.get(sessionId)
  const matched = candidates && candidates.length > 0
    ? (envelopeProviderId
      ? candidates.find(entry => entry.ref.providerId === envelopeProviderId) ?? candidates[0]
      : (currentSessionRef
        ? candidates.find(entry => entry.ref.providerId === currentSessionRef.providerId) ?? candidates[0]
        : candidates[0]))
    : undefined

  const providerId = matched?.ref.providerId
    || envelopeProviderId
    || currentSessionRef?.providerId.trim()
  if (!providerId) return undefined

  const envelopeLabel = originSession?.label?.trim()
  const title = matched?.title
    ?? (envelopeLabel && envelopeLabel !== sessionId ? envelopeLabel : undefined)
  const isCurrentSession = Boolean(
    currentSessionRef
      && currentSessionRef.providerId === providerId
      && currentSessionRef.remoteSessionId === sessionId,
  )

  return {
    ref: { providerId, remoteSessionId: sessionId },
    providerId,
    sessionId,
    ...(title ? { title } : {}),
    isCurrentSession,
  }
}
