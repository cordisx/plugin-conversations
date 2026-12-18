import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform } from 'cordisx/contracts'
import { useEffect, useRef } from 'cordisx/react'
import { reconcilePendingCreateFileMigration, resolveDraftFilesService } from './draft-files-client.js'
import type { Copy } from './locales.js'
import {
  type Draft,
  Notebook,
  type PendingCreateFileMigrationRecord,
  readPendingCreateFileMigrations,
  type Ref,
} from './session.js'
import { dismissToast, pushToast } from './toast-notifications.js'

export async function ackPendingCreationReceipt(input: {
  readonly documents: Context['documents']
  readonly getJournal: () => Notebook | undefined
  readonly refresh: () => Promise<unknown>
  readonly live: () => boolean
  readonly onRecoveredSession: (destination: Ref) => void
  readonly onRecoveredDraft: (draft: Draft) => void
  readonly onClearedPending: () => void
}): Promise<void> {
  await input.refresh()
  const journalBook = input.getJournal()
  const receipt = journalBook?.data.receipt
  if (!journalBook || !receipt) return
  const destination = receipt.createdSession
  const confirmed = receipt.creationStatus === 'confirmed'
  if (destination) {
    const dest = await Notebook.open(input.documents, destination)
    await dest.change(d => {
      if (!confirmed) d.creationUnverified = true
      if (!confirmed) return
      if (
        (d.draft.text || d.draft.note)
        && (d.draft.text !== receipt.draft.text || d.draft.note !== receipt.draft.note)
      ) {
        throw Error('existing.draft')
      }
      d.draft = receipt.draft
    })
  }
  await journalBook.change(d => {
    if (d.receipt?.id !== receipt.id) throw Error('receipt.conflict')
    d.receipt = null
    d.draft = destination && confirmed ? { text: '', note: '' } : receipt.draft
  })
  if (!input.live()) return
  if (destination && confirmed) {
    input.onRecoveredSession(destination)
  } else if (receipt.draft.text || receipt.draft.note) {
    input.onRecoveredDraft(receipt.draft)
  }
  input.onClearedPending()
}

export async function reconcileCreateFileMigration(input: {
  readonly platform: CordisXPlatform
  readonly migration: PendingCreateFileMigrationRecord
  readonly getJournal: () => Notebook | undefined
  readonly live: () => boolean
  readonly onRecoveredSession: (destination: Ref) => void
  readonly onDetachMovedCreateFiles: (ids: readonly string[]) => void
  readonly onUpdatePendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
}): Promise<void> {
  const draftFilesSvc = resolveDraftFilesService(input.platform)
  input.onRecoveredSession(input.migration.destination)
  if (!draftFilesSvc) return
  const book = input.getJournal()
  if (!book) return
  const res = await reconcilePendingCreateFileMigration({
    draftFiles: draftFilesSvc,
    journal: book,
    migration: input.migration,
  })
  if (!input.live()) return
  if (res.movedIds.length > 0) input.onDetachMovedCreateFiles(res.movedIds)
  input.onUpdatePendingCreateMigrations(readPendingCreateFileMigrations(book.data))
}

export function createOverviewPendingHandlers(input: {
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly work: (run: () => Promise<unknown>) => Promise<void>
  readonly getJournal: () => Notebook | undefined
  readonly refresh: () => Promise<unknown>
  readonly live: () => boolean
  readonly onRecoveredSession: (destination: Ref) => void
  readonly onRecoveredDraft: (draft: Draft) => void
  readonly onClearedPending: () => void
  readonly onDetachMovedCreateFiles: (ids: readonly string[]) => void
  readonly onUpdatePendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
}) {
  return {
    handleAckPendingCreation: () =>
      void input.work(() =>
        ackPendingCreationReceipt({
          documents: input.documents,
          getJournal: input.getJournal,
          refresh: input.refresh,
          live: input.live,
          onRecoveredSession: input.onRecoveredSession,
          onRecoveredDraft: input.onRecoveredDraft,
          onClearedPending: input.onClearedPending,
        })
      ),
    handleOpenPendingMigration: (migration: PendingCreateFileMigrationRecord) =>
      void input.work(() =>
        reconcileCreateFileMigration({
          platform: input.platform,
          migration,
          getJournal: input.getJournal,
          live: input.live,
          onRecoveredSession: input.onRecoveredSession,
          onDetachMovedCreateFiles: input.onDetachMovedCreateFiles,
          onUpdatePendingCreateMigrations: input.onUpdatePendingCreateMigrations,
        })
      ),
  }
}

type Props = {
  readonly t: Copy
  readonly platform?: CordisXPlatform
  readonly error: string
  readonly pending?: boolean
  readonly pendingCreateMigrations?: readonly PendingCreateFileMigrationRecord[]
  readonly busy?: boolean
  readonly documents?: Context['documents']
  readonly getJournal?: () => Notebook | undefined
  readonly refresh?: () => Promise<unknown>
  readonly work?: (run: () => Promise<unknown>) => Promise<void>
  readonly live?: () => boolean
  readonly onRecoveredSession?: (destination: Ref) => void
  readonly onRecoveredDraft?: (draft: Draft) => void
  readonly onClearedPending?: () => void
  readonly onDetachMovedCreateFiles?: (ids: readonly string[]) => void
  readonly onUpdatePendingCreateMigrations?: (next: readonly PendingCreateFileMigrationRecord[]) => void
}

/**
 * Surfaces sidebar/catalog/list/archive failures as non-layout-shifting floating Toasts.
 * New Chat creation errors and pending creation checks render inside `OverviewCreatePane`'s
 * conversation history list rather than sidebar banners or Toast spam.
 */
export function CreationNotices({ error }: Props) {
  const errorToastIdRef = useRef<string | undefined>(undefined)
  const lastErrorRef = useRef<string>('')

  useEffect(() => {
    const trimmed = error.trim()
    if (!trimmed) {
      if (errorToastIdRef.current) {
        dismissToast(errorToastIdRef.current)
        errorToastIdRef.current = undefined
      }
      lastErrorRef.current = ''
      return
    }
    if (lastErrorRef.current === trimmed) return
    if (errorToastIdRef.current) dismissToast(errorToastIdRef.current)
    lastErrorRef.current = trimmed
    errorToastIdRef.current = pushToast({
      tone: 'error',
      message: trimmed,
      dedupeKey: `sidebar:error:${trimmed}`,
    })
  }, [error])

  useEffect(() => () => {
    if (errorToastIdRef.current) dismissToast(errorToastIdRef.current)
  }, [])

  return null
}
