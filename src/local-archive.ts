import {
  type ArchivedMutationTracker,
  type ArchivedMutator,
  type ArchivedSessionRecord,
  assertArchivedCapacity,
  isLocalArchivedRecord,
  MAX_ARCHIVED_SESSIONS,
  removeArchivedRecord,
  type SessionWithOptionalRuntime,
  type TwoPhaseArchiveOutcome,
  upsertArchivedRecord,
} from './archived-sessions.js'
import { resolveSessionControlCapabilities, type SessionControlCapabilities } from './session-menu-actions.js'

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
  if (input.action === 'restore' && isLocalArchivedRecord(input.existingRecord)) {
    return false
  }
  const caps = resolveSessionControlCapabilities({
    supportedCapabilities: input.canTaskControl ? ['tasks.control'] : [],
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
