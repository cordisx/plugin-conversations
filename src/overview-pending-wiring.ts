import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import type { Dispatch, RefObject, SetStateAction } from 'cordisx/react'
import type { Choices } from './create-settings.js'
import { createOverviewPendingHandlers } from './creation-notices.js'
import { type Copy, diagnostic } from './locales.js'
import { parseMeshProviderId } from './mesh-peer-meta.js'
import { isOptimisticSessionRef } from './optimistic-create-state.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Draft, Notebook, PendingCreateFileMigrationRecord, Ref } from './session.js'
import {
  type CreateChatIntent,
  normalizeCreateChatIntent,
  resolveWorkspaceIntentSelection,
} from './sidebar-group-actions.js'
import { pushToast } from './toast-notifications.js'
import { NEW_CHAT_REVIEW_CONVERSATION_KEY } from './ui-review-comments.js'
import type { ComposerFilesController } from './use-composer-files.js'
import type { UiReviewCommentsStoreController } from './use-ui-review-comments.js'
import { getWorkspaceGitMetaSnapshot } from './workspace-git-client.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'

export function createOverviewOpenCreate(input: {
  readonly userInteractedRef: RefObject<boolean>
  readonly createIntentRef: RefObject<CreateChatIntent | undefined>
  readonly latestRef: RefObject<{
    runtimeTargets: readonly RuntimeTarget[]
    models: readonly CordisXModelDescriptor[]
    sessions: readonly CordisXSessionSummary[]
    chosen: string
    cwd: string
  }>
  readonly setCwd: Dispatch<SetStateAction<string>>
  readonly updateMeshCwdForNode: (nodeId: string, nextCwd: string) => void
  readonly setProviderFilter: Dispatch<SetStateAction<string>>
  readonly chooseModel: (next: string) => void
  readonly clearPendingSelected: () => void
  readonly select: Dispatch<SetStateAction<Ref | undefined>>
  readonly createMode: Dispatch<SetStateAction<boolean>>
  readonly setMobileList: Dispatch<SetStateAction<boolean>>
  readonly navigateToCreate: () => boolean
  readonly hydrateCreateMode: (replaceDraftFromJournal: boolean) => void
}) {
  return (rawIntent?: CreateChatIntent) => {
    input.userInteractedRef.current = true
    const intent = normalizeCreateChatIntent(rawIntent)
    input.createIntentRef.current = intent
    const ws = resolveWorkspaceIntentSelection({
      intent,
      runtimeTargets: input.latestRef.current.runtimeTargets,
      models: input.latestRef.current.models,
      sessions: input.latestRef.current.sessions,
      chosen: input.latestRef.current.chosen,
      gitMetaByKey: getWorkspaceGitMetaSnapshot(),
    })
    if (ws.cwd !== undefined) {
      input.latestRef.current = { ...input.latestRef.current, cwd: ws.cwd }
      input.setCwd(ws.cwd)
    }
    if (ws.meshNodeId && ws.meshCwd !== undefined) input.updateMeshCwdForNode(ws.meshNodeId, ws.meshCwd)
    if (ws.providerId) input.setProviderFilter(ws.providerId)
    if (ws.chosen) {
      input.latestRef.current = { ...input.latestRef.current, chosen: ws.chosen }
      input.chooseModel(ws.chosen)
    }
    input.clearPendingSelected()
    input.select(cur => (isOptimisticSessionRef(cur) ? undefined : cur))
    input.createMode(true)
    input.setMobileList(false)
    if (input.navigateToCreate()) return
    input.hydrateCreateMode(true)
  }
}

export function createOverviewCreateSubmit(input: {
  readonly t: Copy
  readonly selectedModel?: CordisXModelDescriptor
  readonly chosen: string
  readonly cwd: string
  readonly meshCwdByNode: Readonly<Record<string, string>>
  readonly choices: Choices
  readonly getLatestCreateDraft: () => Draft
  readonly getLatestCreateQuotes: () => readonly QuoteChip[]
  readonly createFileRefs: readonly WorkspaceFileReference[]
  readonly uiReviewComments: UiReviewCommentsStoreController
  readonly createFiles: ComposerFilesController
  readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
  readonly createIntentRef: RefObject<CreateChatIntent | undefined>
  readonly journalRef: RefObject<Notebook | undefined>
  readonly resetCreateErrors: () => void
  readonly setCreateError: (message: string) => void
  readonly onCreateError?: (message: string) => void
  readonly clearDraftState: () => void
  readonly startCreate: (params: {
    readonly chosen: string
    readonly cwd: string
    readonly meshCwd?: string
    readonly choices: Choices
    readonly createDraft: Draft
    readonly createQuotes: readonly QuoteChip[]
    readonly createFileRefs: readonly WorkspaceFileReference[]
    readonly createReviewComments: ReturnType<UiReviewCommentsStoreController['getItems']>
    readonly createFiles: ComposerFilesController
    readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
    readonly getCreateIntent: () => CreateChatIntent | undefined
    readonly setCreateIntent: (next: CreateChatIntent | undefined) => void
    readonly setError: (message: string) => void
    readonly onClearSentReviewComments: (ids: readonly string[]) => void
    readonly onReviewImageWarning: () => void
    readonly clearCreateComposer: () => void
  }) => Promise<unknown>
}): () => Promise<void> {
  return async () => {
    input.resetCreateErrors()
    const meshNodeId = parseMeshProviderId(input.selectedModel?.ref.providerId)?.nodeId
    await input.startCreate({
      chosen: input.chosen,
      cwd: input.cwd,
      meshCwd: meshNodeId ? (input.meshCwdByNode[meshNodeId] ?? '') : undefined,
      choices: input.choices,
      createDraft: input.getLatestCreateDraft(),
      createQuotes: input.getLatestCreateQuotes(),
      createFileRefs: input.createFileRefs,
      createReviewComments: input.uiReviewComments.getItems(NEW_CHAT_REVIEW_CONVERSATION_KEY),
      createFiles: input.createFiles,
      pendingCreateMigrations: input.pendingCreateMigrations,
      getCreateIntent: () => input.createIntentRef.current,
      setCreateIntent: next => {
        input.createIntentRef.current = next
      },
      setError: msg => {
        input.setCreateError(msg)
        input.onCreateError?.(msg)
      },
      onClearSentReviewComments: ids => input.uiReviewComments.clearSent(NEW_CHAT_REVIEW_CONVERSATION_KEY, ids),
      onReviewImageWarning: () => {
        void pushToast({ tone: 'info', message: input.t('right.dock.review.image.failed') })
      },
      clearCreateComposer: () => {
        input.clearDraftState()
        if (input.journalRef.current) {
          void input.journalRef.current.saveDraft({ text: '', note: '' }, 'system').catch(() => {})
        }
      },
    })
  }
}

export function buildOverviewComposerUpdaters(input: {
  readonly t: Copy
  readonly latestRef: RefObject<{
    createDraft: Draft
    createQuotes: readonly QuoteChip[]
    meshCwdByNode: Readonly<Record<string, string>>
  }>
  readonly journalRef: RefObject<Notebook | undefined>
  readonly liveRef: RefObject<boolean>
  readonly setCreateDraft: Dispatch<SetStateAction<Draft>>
  readonly setCreateQuotes: Dispatch<SetStateAction<readonly QuoteChip[]>>
  readonly setMeshCwdByNode: Dispatch<SetStateAction<Readonly<Record<string, string>>>>
  readonly setError: Dispatch<SetStateAction<string>>
}) {
  return {
    editCreateDraft: (next: Draft) => {
      input.latestRef.current = { ...input.latestRef.current, createDraft: next }
      input.setCreateDraft(next)
      if (input.journalRef.current) {
        void input.journalRef.current.saveDraft(next).catch(e => {
          if (input.liveRef.current) input.setError(diagnostic(e, input.t))
        })
      }
    },
    updateCreateQuotes: (next: readonly QuoteChip[]) => {
      input.latestRef.current = { ...input.latestRef.current, createQuotes: next }
      input.setCreateQuotes(next)
    },
    updateMeshCwdForNode: (nodeId: string, nextCwd: string) => {
      input.setMeshCwdByNode(prev => {
        const next = { ...prev, [nodeId]: nextCwd }
        input.latestRef.current = { ...input.latestRef.current, meshCwdByNode: next }
        return next
      })
    },
  }
}

export function buildOverviewPendingHandlers(input: {
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly work: (run: () => Promise<unknown>) => Promise<void>
  readonly journalRef: RefObject<Notebook | undefined>
  readonly refresh: () => Promise<unknown>
  readonly liveRef: RefObject<boolean>
  readonly userInteractedRef: RefObject<boolean>
  readonly resetCreateErrors: () => void
  readonly activateSession: (ref: Ref) => void
  readonly setCreateDraft: (draft: Draft) => void
  readonly navigateToCreate: () => boolean
  readonly createMode: (next: boolean) => void
  readonly setMobileList: (next: boolean) => void
  readonly setPending: (next: boolean) => void
  readonly createFiles: ComposerFilesController
  readonly setPendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
}) {
  return createOverviewPendingHandlers({
    platform: input.platform,
    documents: input.documents,
    work: input.work,
    getJournal: () => input.journalRef.current,
    refresh: input.refresh,
    live: () => input.liveRef.current,
    onRecoveredSession: destination => {
      input.resetCreateErrors()
      input.activateSession(destination)
    },
    onRecoveredDraft: recovered => {
      input.userInteractedRef.current = true
      input.setCreateDraft(recovered)
      if (!input.navigateToCreate()) {
        input.createMode(true)
        input.setMobileList(false)
      }
    },
    onClearedPending: () => {
      input.setPending(false)
      input.resetCreateErrors()
    },
    onDetachMovedCreateFiles: ids => input.createFiles.detachLocalFiles(ids),
    onUpdatePendingCreateMigrations: input.setPendingCreateMigrations,
  })
}
