import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type RefObject, useCallback, useRef, useState } from 'cordisx/react'
import type { ProviderIconMap } from './brand-icons.js'
import type { ChatPaneRightDockBinding, InitialLiveTurnHandoff } from './chat-pane-types.js'
import type { Choices } from './create-settings.js'
import type { PendingFileHandoffStore } from './file-handoff-store.js'
import type { Copy } from './locales.js'
import {
  clearOptimisticVolatileFiles,
  extractOptimisticIdFromRef,
  findOptimisticSessionByRef,
  findReconciledSessionForOptimistic,
  migrateLegacyCreationReceiptToOptimistic,
  readPersistedOptimisticSessions,
  removeOptimisticSessionRecord,
  upsertOptimisticSessionRecord,
  writePersistedOptimisticSessions,
} from './optimistic-conversations-store.js'
import {
  executeOptimisticCreateInstance,
  type OptimisticInstanceCallbacks,
  retryOptimisticCreateInstance,
} from './optimistic-create-execution.js'
import type { OptimisticCreateSession } from './optimistic-create-state.js'
import type { OrganizationState } from './organization.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, type Notebook, type PendingCreateFileMigrationRecord, type Ref, same } from './session.js'
import type { CreateChatIntent } from './sidebar-group-actions.js'
import type { PendingUiReviewComment } from './ui-review-comments.js'
import type { ComposerFilesController } from './use-composer-files.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'

type HookInput = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly caps: readonly string[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly providerIcons?: ProviderIconMap
  readonly getJournal: () => Notebook | undefined
  readonly getSelectedRef: () => Ref | undefined
  readonly isCreatingView: () => boolean
  readonly isLive: () => boolean
  readonly setSessions: (fn: (old: readonly CordisXSessionSummary[]) => readonly CordisXSessionSummary[]) => void
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
  readonly updatePendingFileHandoffs: (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => void
  readonly setPendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
  readonly setRecentLiveTurn: (next: InitialLiveTurnHandoff) => void
  readonly refreshCatalog: () => Promise<{ readonly sessions: readonly CordisXSessionSummary[] } | undefined>
  readonly getLatestView?: () => { readonly selected?: Ref; readonly creating: boolean }
  readonly select: (next: Ref | undefined | ((cur: Ref | undefined) => Ref | undefined)) => void
  readonly createMode: (next: boolean) => void
  readonly setMobileList: (next: boolean) => void
  readonly activateSession: (ref: Ref, notice?: string) => void
  readonly onPromoteSessionKey?: (tempRef: Ref, realRef: Ref) => void
  readonly onDiscardSessionKey?: (tempRef: Ref) => void
  readonly onSelectOptimistic?: (tempRef: Ref) => void
  readonly onPromoteView?: (input: { readonly tempRef: Ref; readonly realRef: Ref; readonly notice?: string }) => void
  readonly onDiscardView?: (tempRef: Ref) => void
  readonly userInteractedRef: RefObject<boolean>
}

export function useOptimisticConversations(input: HookInput) {
  const { t, hostId } = input
  const [optimisticSessions, setOptimisticSessions] = useState<readonly OptimisticCreateSession[]>(() =>
    readPersistedOptimisticSessions(hostId, t('optimistic.status.reloaded'))
  )
  const [reconcileMessageById, setReconcileMessageById] = useState<Readonly<Record<string, string>>>({})
  const sessionsRef = useRef(optimisticSessions)
  sessionsRef.current = optimisticSessions
  const pendingSelectedRef = useRef<Ref | undefined>(undefined)
  const inFlightIdsRef = useRef(new Set<string>())
  const callbacksInputRef = useRef(input)
  callbacksInputRef.current = input

  const getEffectiveSelectedRef = () => pendingSelectedRef.current ?? callbacksInputRef.current.getSelectedRef()

  const defaultSelectOptimistic = (tempRef: Ref) => {
    const cur = callbacksInputRef.current
    cur.userInteractedRef.current = true
    pendingSelectedRef.current = tempRef
    cur.select(tempRef)
    cur.createMode(false)
    cur.setMobileList(false)
  }
  const defaultPromoteView = (
    { tempRef, realRef, notice }: { readonly tempRef: Ref; readonly realRef: Ref; readonly notice?: string },
  ) => {
    const cur = callbacksInputRef.current
    cur.onPromoteSessionKey?.(tempRef, realRef)
    const selectedNow = getEffectiveSelectedRef()
    if (selectedNow && same(selectedNow, tempRef)) {
      pendingSelectedRef.current = realRef
      cur.activateSession(realRef, notice)
    }
  }
  const defaultDiscardView = (tempRef: Ref) => {
    const cur = callbacksInputRef.current
    cur.onDiscardSessionKey?.(tempRef)
    const selectedNow = getEffectiveSelectedRef()
    if (selectedNow && same(selectedNow, tempRef)) {
      pendingSelectedRef.current = undefined
      cur.select(undefined)
      cur.createMode(true)
      cur.setMobileList(false)
    }
  }

  const commitSessions = useCallback(
    (updater: (prev: readonly OptimisticCreateSession[]) => readonly OptimisticCreateSession[]) => {
      const next = updater(sessionsRef.current)
      sessionsRef.current = next
      writePersistedOptimisticSessions(callbacksInputRef.current.hostId, next)
      if (callbacksInputRef.current.isLive()) setOptimisticSessions(next)
    },
    [],
  )

  const upsertOptimisticSession = useCallback((record: OptimisticCreateSession) => {
    commitSessions(prev => upsertOptimisticSessionRecord(prev, record))
  }, [commitSessions])

  const removeOptimisticSession = useCallback((id: string) => {
    clearOptimisticVolatileFiles(id)
    inFlightIdsRef.current.delete(id)
    setReconcileMessageById(prev => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
    commitSessions(prev => removeOptimisticSessionRecord(prev, id))
  }, [commitSessions])

  const buildCallbacks = (): OptimisticInstanceCallbacks => {
    const cur = callbacksInputRef.current
    return {
      t: cur.t,
      platform: cur.platform,
      hostId: cur.hostId,
      caps: cur.caps,
      models: cur.models,
      runtimeTargets: cur.runtimeTargets,
      getJournal: cur.getJournal,
      getSelectedRef: getEffectiveSelectedRef,
      isCreatingView: cur.isCreatingView,
      isLive: cur.isLive,
      upsertOptimisticSession,
      onOptimisticCreated: cur.onSelectOptimistic ?? defaultSelectOptimistic,
      onPromoteOptimisticSession: ({ optimisticId, tempRef, realRef, notice }) => {
        ;(cur.onPromoteView ?? defaultPromoteView)({ tempRef, realRef, ...(notice !== undefined ? { notice } : {}) })
        removeOptimisticSession(optimisticId)
      },
      setSessions: cur.setSessions,
      mutateOrg: cur.mutateOrg,
      updatePendingFileHandoffs: cur.updatePendingFileHandoffs,
      setPendingCreateMigrations: cur.setPendingCreateMigrations,
      setRecentLiveTurn: cur.setRecentLiveTurn,
    }
  }

  const startCreate = useCallback(async (params: {
    readonly chosen: string
    readonly cwd: string
    readonly meshCwd?: string
    readonly choices: Choices
    readonly createDraft: Draft
    readonly createQuotes: readonly QuoteChip[]
    readonly createFileRefs: readonly WorkspaceFileReference[]
    readonly createReviewComments?: readonly PendingUiReviewComment[]
    readonly createFiles: ComposerFilesController
    readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
    readonly getCreateIntent: () => CreateChatIntent | undefined
    readonly setCreateIntent: (next: CreateChatIntent | undefined) => void
    readonly setError: (message: string) => void
    readonly onClearSentReviewComments?: (sentIds: readonly string[]) => void
    readonly onReviewImageWarning?: () => void
    readonly clearCreateComposer: () => void
  }) => {
    const created = await executeOptimisticCreateInstance({
      ...buildCallbacks(),
      ...params,
    })
    return created
  }, [])

  const retryOptimistic = useCallback(async (id: string, editedText?: string) => {
    if (inFlightIdsRef.current.has(id)) return
    const target = sessionsRef.current.find(item => item.id === id)
    if (!target) return
    inFlightIdsRef.current.add(id)
    setReconcileMessageById(prev => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
    try {
      await retryOptimisticCreateInstance({
        ...buildCallbacks(),
        optimistic: target,
        ...(editedText !== undefined ? { editedText } : {}),
      })
    } finally {
      inFlightIdsRef.current.delete(id)
    }
  }, [])

  const reconcileOptimistic = useCallback(async (id: string) => {
    if (inFlightIdsRef.current.has(id)) return
    const target = sessionsRef.current.find(item => item.id === id)
    if (!target) return
    inFlightIdsRef.current.add(id)
    try {
      const fetched = await callbacksInputRef.current.refreshCatalog()
      const matched = fetched ? findReconciledSessionForOptimistic(target, fetched.sessions) : undefined
      if (matched) {
        removeOptimisticSession(id)
        const curSelected = callbacksInputRef.current.getSelectedRef()
        if (curSelected && same(curSelected, target.tempRef)) {
          ;(callbacksInputRef.current.onPromoteView ?? defaultPromoteView)({
            tempRef: target.tempRef,
            realRef: matched.ref,
            notice: callbacksInputRef.current.t('optimistic.reconcile.matched'),
          })
        }
        return
      }
      setReconcileMessageById(prev => ({
        ...prev,
        [id]: callbacksInputRef.current.t('optimistic.reconcile.not.found'),
      }))
    } finally {
      inFlightIdsRef.current.delete(id)
    }
  }, [removeOptimisticSession])

  const openCreatedFromOptimistic = useCallback((id: string, ref: Ref) => {
    const target = sessionsRef.current.find(item => item.id === id)
    removeOptimisticSession(id)
    if (target) {
      ;(callbacksInputRef.current.onPromoteView ?? defaultPromoteView)({ tempRef: target.tempRef, realRef: ref })
    }
  }, [removeOptimisticSession])

  const discardOptimistic = useCallback((id: string) => {
    const target = sessionsRef.current.find(item => item.id === id)
    removeOptimisticSession(id)
    if (target) (callbacksInputRef.current.onDiscardView ?? defaultDiscardView)(target.tempRef)
  }, [removeOptimisticSession])

  const discardOptimisticByRef = useCallback((ref: Ref) => {
    const id = extractOptimisticIdFromRef(ref)
    if (id) discardOptimistic(id)
  }, [discardOptimistic])

  const migrateLegacyReceipt = useCallback(
    async (journalBook: Notebook, availableModels: readonly CordisXModelDescriptor[]) => {
      const receipt = journalBook.data.receipt
      if (!receipt) return
      const fallbackModel: CordisXModelDescriptor = availableModels[0] ?? {
        ref: { providerId: receipt.createdSession?.providerId ?? 'openai', modelId: 'unknown' },
        hostId: callbacksInputRef.current.hostId,
        label: 'unknown',
        capabilities: [],
        isDefault: false,
        state: 'ready',
      } as unknown as CordisXModelDescriptor
      const migrated = migrateLegacyCreationReceiptToOptimistic({
        receipt,
        fallbackModel,
        fallbackTitle: callbacksInputRef.current.t('new.chat'),
        message: callbacksInputRef.current.t('optimistic.status.reloaded'),
        hostId: callbacksInputRef.current.hostId,
      })
      upsertOptimisticSession(migrated)
      await journalBook.change(d => {
        if (d.receipt?.id === receipt.id) {
          d.receipt = null
          if (
            d.draft.text === receipt.draft.text
            && d.draft.note === receipt.draft.note
          ) {
            d.draft = { text: '', note: '' }
          }
        }
      }).catch(() => {})
      if (!callbacksInputRef.current.userInteractedRef.current) {
        ;(callbacksInputRef.current.onSelectOptimistic ?? defaultSelectOptimistic)(migrated.tempRef)
      }
    },
    [upsertOptimisticSession],
  )

  const selectOptimistic = useCallback((ref: Ref) => {
    ;(callbacksInputRef.current.onSelectOptimistic ?? defaultSelectOptimistic)(ref)
  }, [])

  const clearPendingSelected = useCallback(() => {
    pendingSelectedRef.current = undefined
  }, [])

  const paneProps = (
    target: OptimisticCreateSession,
    extra: {
      readonly showExpandListButton: boolean
      readonly listOpen: boolean
      readonly busy: boolean
      readonly onExpandList: () => void
      readonly onReturnToList: () => void
      readonly rightDock?: ChatPaneRightDockBinding
    },
  ) => ({
    t: callbacksInputRef.current.t,
    optimistic: target,
    runtimeTargets: callbacksInputRef.current.runtimeTargets,
    providerIcons: callbacksInputRef.current.providerIcons,
    showExpandListButton: extra.showExpandListButton,
    listOpen: extra.listOpen,
    busy: extra.busy,
    reconcileMessage: reconcileMessageById[target.id],
    onExpandList: extra.onExpandList,
    onReturnToList: extra.onReturnToList,
    onRetry: (id: string, text?: string) => void retryOptimistic(id, text),
    onReconcile: (id: string) => void reconcileOptimistic(id),
    onOpenCreatedSession: openCreatedFromOptimistic,
    onDiscard: discardOptimistic,
    rightDock: extra.rightDock,
  })

  return {
    optimisticSessions,
    reconcileMessageById,
    findByRef: (ref?: Ref) => findOptimisticSessionByRef(optimisticSessions, ref),
    paneProps,
    selectOptimistic,
    clearPendingSelected,
    startCreate,
    retryOptimistic,
    reconcileOptimistic,
    openCreatedFromOptimistic,
    discardOptimistic,
    discardOptimisticByRef,
    migrateLegacyReceipt,
  }
}
