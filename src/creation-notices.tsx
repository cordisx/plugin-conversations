import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform } from 'cordisx/contracts'
import { useEffect, useRef } from 'cordisx/react'
import { reconcilePendingCreateFileMigration, resolveDraftFilesService } from './draft-files-client.js'
import type { Copy } from './locales.js'
import {
  type Draft,
  key,
  Notebook,
  type PendingCreateFileMigrationRecord,
  readPendingCreateFileMigrations,
  type Ref,
} from './session.js'
import { dismissToast, getToastsSnapshot, pushToast } from './toast-notifications.js'

const ACTIONABLE_TOAST_DURATION_MS = 8000

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly error: string
  readonly pending: boolean
  readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
  readonly busy: boolean
  readonly documents: Context['documents']
  readonly getJournal: () => Notebook | undefined
  readonly refresh: () => Promise<unknown>
  readonly work: (run: () => Promise<unknown>) => Promise<void>
  readonly live: () => boolean
  readonly onRecoveredSession: (destination: Ref) => void
  readonly onRecoveredDraft: (draft: Draft) => void
  readonly onClearedPending: () => void
  readonly onDetachMovedCreateFiles: (ids: readonly string[]) => void
  readonly onUpdatePendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
}

export function CreationNotices({
  t,
  platform,
  error,
  pending,
  pendingCreateMigrations,
  busy,
  documents,
  getJournal,
  refresh,
  work,
  live,
  onRecoveredSession,
  onRecoveredDraft,
  onClearedPending,
  onDetachMovedCreateFiles,
  onUpdatePendingCreateMigrations,
}: Props) {
  const errorToastIdRef = useRef<string | undefined>(undefined)
  const lastErrorRef = useRef<string>('')
  const pendingToastIdRef = useRef<string | undefined>(undefined)
  const pendingNotifiedRef = useRef<boolean>(false)
  const migrationToastIdsRef = useRef<Map<string, string>>(new Map())
  const seenMigrationKeysRef = useRef<Set<string>>(new Set())

  const actionsRef = useRef({
    t,
    platform,
    documents,
    getJournal,
    refresh,
    work,
    live,
    onRecoveredSession,
    onRecoveredDraft,
    onClearedPending,
    onDetachMovedCreateFiles,
    onUpdatePendingCreateMigrations,
  })
  actionsRef.current = {
    t,
    platform,
    documents,
    getJournal,
    refresh,
    work,
    live,
    onRecoveredSession,
    onRecoveredDraft,
    onClearedPending,
    onDetachMovedCreateFiles,
    onUpdatePendingCreateMigrations,
  }

  const ackPendingCreation = () => {
    const a = actionsRef.current
    void a.work(async () => {
      await a.refresh()
      const journalBook = a.getJournal()
      const receipt = journalBook?.data.receipt
      if (!journalBook || !receipt) return
      const destination = receipt.createdSession
      const confirmed = receipt.creationStatus === 'confirmed'
      if (destination) {
        const dest = await Notebook.open(a.documents, destination)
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
      if (!a.live()) return
      if (destination && confirmed) {
        a.onRecoveredSession(destination)
      } else if (receipt.draft.text || receipt.draft.note) {
        a.onRecoveredDraft(receipt.draft)
      }
      a.onClearedPending()
    })
  }

  const openAndReconcileMigration = (migration: PendingCreateFileMigrationRecord) => {
    const a = actionsRef.current
    const draftFilesSvc = resolveDraftFilesService(a.platform)
    a.onRecoveredSession(migration.destination)
    if (!draftFilesSvc) return
    void a.work(async () => {
      const book = a.getJournal()
      if (!book) return
      const res = await reconcilePendingCreateFileMigration({
        draftFiles: draftFilesSvc,
        journal: book,
        migration,
      })
      if (!a.live()) return
      if (res.movedIds.length > 0) a.onDetachMovedCreateFiles(res.movedIds)
      a.onUpdatePendingCreateMigrations(readPendingCreateFileMigrations(book.data))
    })
  }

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
      dedupeKey: `creation:error:${trimmed}`,
    })
  }, [error])

  useEffect(() => {
    if (!pending) {
      if (pendingToastIdRef.current) {
        dismissToast(pendingToastIdRef.current)
        pendingToastIdRef.current = undefined
      }
      pendingNotifiedRef.current = false
      return
    }
    const stillVisible = pendingToastIdRef.current
      ? getToastsSnapshot().some(item => item.id === pendingToastIdRef.current)
      : false
    if (!pendingNotifiedRef.current || stillVisible) {
      pendingNotifiedRef.current = true
      pendingToastIdRef.current = pushToast({
        tone: 'warning',
        message: t('check.creation'),
        dedupeKey: 'creation:pending',
        durationMs: ACTIONABLE_TOAST_DURATION_MS,
        action: {
          label: t('ack.creation'),
          disabled: busy,
          onClick: ackPendingCreation,
        },
      })
    }
  }, [pending, busy, t])

  useEffect(() => {
    const activeKeys = new Set<string>()
    for (const [idx, migration] of pendingCreateMigrations.entries()) {
      const migrationKey = migration.operationId ?? `${key(migration.destination)}:${idx}`
      activeKeys.add(migrationKey)
      const existingId = migrationToastIdsRef.current.get(migrationKey)
      const stillVisible = existingId
        ? getToastsSnapshot().some(item => item.id === existingId)
        : false
      if (!seenMigrationKeysRef.current.has(migrationKey) || stillVisible) {
        seenMigrationKeysRef.current.add(migrationKey)
        const id = pushToast({
          tone: 'warning',
          message: t('attach.accepted.reconcile'),
          dedupeKey: `creation:migration:${migrationKey}`,
          durationMs: ACTIONABLE_TOAST_DURATION_MS,
          action: {
            label: t('continuation.open-destination'),
            disabled: busy,
            onClick: () => openAndReconcileMigration(migration),
          },
        })
        if (id) migrationToastIdsRef.current.set(migrationKey, id)
      }
    }

    for (const [migrationKey, toastId] of [...migrationToastIdsRef.current.entries()]) {
      if (!activeKeys.has(migrationKey)) {
        dismissToast(toastId)
        migrationToastIdsRef.current.delete(migrationKey)
        seenMigrationKeysRef.current.delete(migrationKey)
      }
    }
  }, [pendingCreateMigrations, busy, t])

  useEffect(() => () => {
    if (errorToastIdRef.current) dismissToast(errorToastIdRef.current)
    if (pendingToastIdRef.current) dismissToast(pendingToastIdRef.current)
    for (const toastId of migrationToastIdsRef.current.values()) {
      dismissToast(toastId)
    }
    migrationToastIdsRef.current.clear()
  }, [])

  return null
}
