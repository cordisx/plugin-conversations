import type { CordisXPlatform } from 'cordisx/contracts'
import {
  type ArchivedMutationTracker,
  type ArchivedMutator,
  type ArchivedSessionRecord,
  assertArchivedCapacity,
  isLocalArchivedRecord,
  MAX_ARCHIVED_SESSIONS,
  removeArchivedRecord,
  runTwoPhaseArchiveOrRestore,
  type SessionWithOptionalRuntime,
  type TwoPhaseArchiveOutcome,
  upsertArchivedRecord,
} from './archived-sessions.js'
import {
  normalizeSupportedControlActions,
  resolveSessionControlCapabilities,
  type SessionControlCapabilities,
} from './session-menu-actions.js'
import { key } from './session.js'

const NATIVE_ARCHIVE_FALLBACK_CODES = new Set([
  'adapter-failure',
  'result-unknown',
  'receipt.result-unknown',
  'adapter-unavailable',
  'adapter-read-only',
  'unsupported',
  'not-supported',
  'unsupported-action',
  'method-not-found',
  'task-not-found',
  'timeout',
  'chat.changed',
])

const NATIVE_ARCHIVE_FALLBACK_MESSAGE_RE =
  /\b(?:result[\s._-]?unknown|adapter[\s._-]?(?:failure|unavailable|read[\s._-]?only)|method[\s._-]+not[\s._-]+found|not[\s._-]?supported|unsupported(?:[\s._-]+action)?)\b/iu

/**
 * Determine whether an error thrown by native `runTwoPhaseArchiveOrRestore`
 * indicates that the Host/Desktop bridge could not confirm or does not support
 * native archiving, so the caller should cleanly revert any pending native
 * write-ahead entry and fall back to plugin-local archive (`localOnly: true`).
 */
export function isNativeArchiveFallbackError(error: unknown): boolean {
  const rawMessage = error instanceof Error
    ? error.message
    : typeof error === 'string'
    ? error
    : error && typeof error === 'object' && typeof Reflect.get(error, 'code') === 'string'
    ? String(Reflect.get(error, 'code'))
    : ''
  const trimmed = rawMessage.trim()
  if (!trimmed) return false
  const lower = trimmed.toLowerCase()
  if (NATIVE_ARCHIVE_FALLBACK_CODES.has(lower)) return true
  return NATIVE_ARCHIVE_FALLBACK_MESSAGE_RE.test(trimmed)
}

export type SessionArchiveSupport = {
  readonly canArchive: boolean
  readonly canRestore: boolean
  readonly mode: 'native' | 'local' | 'none'
}

/**
 * Resolve archive/restore UI availability combining Host-advertised native
 * capabilities with plugin-local archive fallback for runtimes (such as ACP /
 * DSH / AGY) that do not advertise native `archive` / `restore` control actions.
 */
export function resolveSessionArchiveSupport(input: {
  readonly session: Pick<SessionWithOptionalRuntime, 'state'>
  readonly controlCaps: Pick<SessionControlCapabilities, 'canArchive' | 'canRestore'>
  readonly archivedRecord?: ArchivedSessionRecord
  readonly allowLocal?: boolean
}): SessionArchiveSupport {
  const allowLocal = input.allowLocal ?? true
  if (allowLocal && isLocalArchivedRecord(input.archivedRecord)) {
    return { canArchive: false, canRestore: true, mode: 'local' }
  }
  if (input.controlCaps.canArchive) {
    return { canArchive: true, canRestore: false, mode: 'native' }
  }
  if (input.controlCaps.canRestore) {
    return { canArchive: false, canRestore: true, mode: 'native' }
  }
  if (allowLocal && input.session.state === 'active') {
    return { canArchive: true, canRestore: false, mode: 'local' }
  }
  return { canArchive: false, canRestore: false, mode: 'none' }
}

/**
 * Determine whether an archive/restore mutation should invoke Host `tasks.control`
 * or operate on plugin-local `org.archivedSessions`.
 */
export function shouldUseNativeArchiveOrRestore(input: {
  readonly canTaskControl: boolean
  readonly session: SessionWithOptionalRuntime
  readonly action: 'archive' | 'restore'
  readonly existingRecord?: ArchivedSessionRecord
}): boolean {
  if (!input.canTaskControl) return false
  if (input.action === 'restore' && isLocalArchivedRecord(input.existingRecord)) {
    return false
  }
  const advertised = normalizeSupportedControlActions(input.session.supportedControlActions)
  if (!advertised || !advertised.includes(input.action)) {
    return false
  }
  const caps = resolveSessionControlCapabilities({
    supportedCapabilities: ['tasks.control'],
    session: input.session,
  })
  return input.action === 'archive' ? caps.canArchive : caps.canRestore
}

/**
 * Persist a plugin-local archive or restore in `org.archivedSessions` without
 * invoking Host `tasks.control`. Enforces the same bounded capacity and mutation
 * guard epoch protection as native two-phase archive/restore.
 */
export async function runLocalArchiveOrRestore(input: {
  readonly session: SessionWithOptionalRuntime
  readonly action: 'archive' | 'restore'
  readonly currentArchived: Readonly<Record<string, ArchivedSessionRecord>>
  readonly persistArchived: ArchivedMutator
  readonly guard?: ArchivedMutationTracker
  readonly limit?: number
  readonly now?: () => string
}): Promise<TwoPhaseArchiveOutcome> {
  const limit = input.limit ?? MAX_ARCHIVED_SESSIONS
  const now = input.now ?? (() => new Date().toISOString())

  if (input.action === 'archive') {
    assertArchivedCapacity(input.currentArchived, input.session.ref, limit)
    const releaseGuard = input.guard?.begin(input.session.ref)
    try {
      const timestamp = now()
      await input.persistArchived(archived =>
        upsertArchivedRecord(archived, input.session, {
          archivedAt: timestamp,
          status: 'archived',
          localOnly: true,
          limit,
        })
      )
      return {
        action: 'archive',
        session: { ...input.session, state: 'archived' },
        persisted: true,
      }
    } finally {
      releaseGuard?.()
    }
  }

  const releaseGuard = input.guard?.begin(input.session.ref)
  try {
    await input.persistArchived(archived => removeArchivedRecord(archived, input.session.ref))
    return {
      action: 'restore',
      session: { ...input.session, state: 'active' },
      persisted: true,
    }
  } finally {
    releaseGuard?.()
  }
}

/**
 * Execute an archive/restore mutation preferring native `tasks.control` only when
 * explicitly advertised, and automatically falling back to plugin-local archive
 * (`localOnly: true`) if native archive fails with an unconfirmed/unsupported
 * Host/Desktop bridge error. Any pending native write-ahead `archiving` entry is
 * reverted cleanly before persisting the confirmed local archive record.
 */
export async function executeArchiveOrRestoreWithFallback(input: {
  readonly platform: Pick<CordisXPlatform, 'tasks'>
  readonly canTaskControl: boolean
  readonly session: SessionWithOptionalRuntime
  readonly action: 'archive' | 'restore'
  readonly existingRecord?: ArchivedSessionRecord
  readonly currentArchived: Readonly<Record<string, ArchivedSessionRecord>>
  readonly persistArchived: ArchivedMutator
  readonly guard?: ArchivedMutationTracker
  readonly limit?: number
  readonly now?: () => string
}): Promise<TwoPhaseArchiveOutcome> {
  const useNative = shouldUseNativeArchiveOrRestore({
    canTaskControl: input.canTaskControl,
    session: input.session,
    action: input.action,
    existingRecord: input.existingRecord,
  })

  if (useNative) {
    try {
      return await runTwoPhaseArchiveOrRestore({
        platform: input.platform,
        canTaskControl: input.canTaskControl,
        session: input.session,
        action: input.action,
        currentArchived: input.currentArchived,
        persistArchived: input.persistArchived,
        guard: input.guard,
        limit: input.limit,
        now: input.now,
      })
    } catch (error) {
      if (input.action !== 'archive' || !isNativeArchiveFallbackError(error)) {
        throw error
      }
      const canonical = key(input.session.ref)
      const revertedArchived = await input.persistArchived(archived => {
        const entry = archived[canonical]
        if (entry && entry.status === 'archiving' && !isLocalArchivedRecord(entry)) {
          return removeArchivedRecord(archived, input.session.ref)
        }
        return archived
      })
      return await runLocalArchiveOrRestore({
        session: input.session,
        action: 'archive',
        currentArchived: revertedArchived,
        persistArchived: input.persistArchived,
        guard: input.guard,
        limit: input.limit,
        now: input.now,
      })
    }
  }

  if (input.action === 'archive' || isLocalArchivedRecord(input.existingRecord)) {
    return await runLocalArchiveOrRestore({
      session: input.session,
      action: input.action,
      currentArchived: input.currentArchived,
      persistArchived: input.persistArchived,
      guard: input.guard,
      limit: input.limit,
      now: input.now,
    })
  }

  return await runTwoPhaseArchiveOrRestore({
    platform: input.platform,
    canTaskControl: input.canTaskControl,
    session: input.session,
    action: input.action,
    currentArchived: input.currentArchived,
    persistArchived: input.persistArchived,
    guard: input.guard,
    limit: input.limit,
    now: input.now,
  })
}
