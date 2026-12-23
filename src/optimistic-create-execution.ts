import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { buildLiveTurnHandoff, type InitialLiveTurnHandoff } from './chat-pane-types.js'
import type { StagedTurnFile } from './composer-attachments.js'
import { notifyCreatedConversationHandoff } from './conversation-pane-state.js'
import {
  createFirstMessage,
  CreateFirstMessageFailureError,
  isDefiniteCreationFailure,
} from './create-first-message.js'
import { type Choices, creationSettings, defaults as defaultChoices } from './create-settings.js'
import {
  finalizeCreateDraftFileMigration,
  hasBlockedCreateMigrationFiles,
  resolveDraftFilesService,
} from './draft-files-client.js'
import { appendPendingFileHandoff, type PendingFileHandoffStore } from './file-handoff-store.js'
import { type Copy, diagnostic } from './locales.js'
import {
  clearOptimisticVolatileFiles,
  getOptimisticVolatileFiles,
  setOptimisticVolatileFiles,
} from './optimistic-conversations-store.js'
import {
  buildCreatedSessionInitialProjection,
  createOptimisticSessionState,
  type OptimisticCreateSession,
  type OptimisticCreateStatus,
} from './optimistic-create-state.js'
import type { OrganizationState } from './organization.js'
import { findTargetForModel, resolveCreateWorkspace, type RuntimeTarget } from './runtime-targets.js'
import { writeCachedSessionProjection } from './session-cache.js'
import {
  type Draft,
  key,
  type Notebook,
  type PendingCreateFileMigrationRecord,
  readPendingCreateFileMigrations,
  type Ref,
  same,
} from './session.js'
import { applyCreateIntentToOrg, type CreateChatIntent, maybePinSessionNatively } from './sidebar-group-actions.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import { registerCreatedSessionTarget } from './target-selection.js'
import {
  cleanupUnusedUploadedReviewAttachments,
  MAX_OUTGOING_REVIEW_TEXT_CHARS,
  type PendingUiReviewComment,
  prepareReviewCommentAttachmentsForSend,
  spliceUiReviewCommentsIntoText,
} from './ui-review-comments.js'
import type { ComposerFilesController } from './use-composer-files.js'
import { composeCreateDraft, type QuoteChip } from './use-composer-quotes.js'
import type { HostFileReferencePayload, WorkspaceFileReference } from './workspace-mentions.js'
import { isCloudRuntimeTarget } from './workspace-picker-model.js'

const selectionKeyForModel = (model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>) =>
  JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId])

function resolveFailureDetails(err: unknown, t: Copy): {
  readonly status: OptimisticCreateStatus
  readonly errorMessage: string
  readonly errorCode: string
  readonly createdSessionRef?: Ref
} {
  const definite = isDefiniteCreationFailure(err)
  const rawCode = err instanceof Error ? err.message : ''
  const createdSessionRef = err instanceof CreateFirstMessageFailureError ? err.createdSession : undefined
  const formatted = diagnostic(err, t)
  const isGenericUnknown = formatted === t('unknown') || formatted.startsWith(`${t('unknown')} (`)
  const errorMessage = definite
    ? (isGenericUnknown ? `${t('optimistic.status.failed')}${rawCode ? ` (${rawCode})` : ''}` : formatted)
    : (isGenericUnknown ? t('optimistic.status.uncertain') : formatted)
  return {
    status: definite ? 'failed' : 'pending-reconcile',
    errorMessage,
    errorCode: rawCode || (definite ? 'create-failed' : 'network-error'),
    ...(createdSessionRef ? { createdSessionRef } : {}),
  }
}

export type PromoteOptimisticInput = {
  readonly optimisticId: string
  readonly tempRef: Ref
  readonly realRef: Ref
  readonly notice?: string
}

export type OptimisticInstanceCallbacks = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly caps: readonly string[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly getJournal: () => Notebook | undefined
  readonly getSelectedRef: () => Ref | undefined
  readonly isCreatingView: () => boolean
  readonly isLive: () => boolean
  readonly upsertOptimisticSession: (record: OptimisticCreateSession) => void
  readonly onOptimisticCreated: (tempRef: Ref) => void
  readonly onPromoteOptimisticSession: (input: PromoteOptimisticInput) => void
  readonly setSessions: (fn: (old: readonly CordisXSessionSummary[]) => readonly CordisXSessionSummary[]) => void
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
  readonly updatePendingFileHandoffs: (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => void
  readonly setPendingCreateMigrations?: (next: readonly PendingCreateFileMigrationRecord[]) => void
  readonly setRecentLiveTurn: (next: InitialLiveTurnHandoff) => void
  readonly onSessionCreated?: (sessionKey: string) => void
}

async function runIsolatedCreateAttempt(input: {
  readonly callbacks: OptimisticInstanceCallbacks
  readonly optimistic: OptimisticCreateSession
  readonly model: CordisXModelDescriptor
  readonly choices: Choices
  readonly cwd?: string
  readonly draftToSend: Draft
  readonly filesToSend?: readonly StagedTurnFile[]
  readonly extraFiles?: readonly StagedTurnFile[]
  readonly stagedAttachments?: readonly CordisXStagedAttachment[]
  readonly fileReferencesPayload?: readonly HostFileReferencePayload[]
  readonly onSuccessCleanup?: (sendAccepted: boolean) => void
  readonly onLegacyFilesMigrated?: (movedIds: readonly string[]) => void
}): Promise<boolean> {
  const {
    callbacks,
    optimistic,
    model,
    choices,
    cwd,
    draftToSend,
    filesToSend,
    extraFiles,
    stagedAttachments,
    fileReferencesPayload,
    onSuccessCleanup,
    onLegacyFilesMigrated,
  } = input
  const {
    t,
    platform,
    hostId,
    caps,
    getJournal,
    getSelectedRef,
    isLive,
    upsertOptimisticSession,
    onPromoteOptimisticSession,
    setSessions,
    mutateOrg,
    updatePendingFileHandoffs,
    setPendingCreateMigrations,
    setRecentLiveTurn,
    onSessionCreated,
  } = callbacks
  const book = getJournal()
  if (!book) {
    upsertOptimisticSession({
      ...optimistic,
      status: 'pending-reconcile',
      errorMessage: t('optimistic.status.uncertain'),
      updatedAt: new Date().toISOString(),
    })
    return false
  }
  const hasAnyLegacyFiles = Boolean(filesToSend?.length || extraFiles?.length)
  const settings = creationSettings(model, choices)
  const chosenEffort = choices.effort || optimistic.effort || undefined

  try {
    const outcome = await createFirstMessage({
      platform,
      journal: book,
      model,
      cwd,
      settings,
      draft: draftToSend,
      files: filesToSend,
      extraFiles,
      stagedAttachments,
      fileReferences: fileReferencesPayload,
      live: isLive,
      isolated: true,
    })
    if (outcome.status === 'cancelled') {
      onSuccessCleanup?.(false)
      if (isLive()) {
        upsertOptimisticSession({
          ...optimistic,
          status: 'pending-reconcile',
          errorMessage: t('optimistic.status.reloaded'),
          updatedAt: new Date().toISOString(),
        })
      }
      return false
    }

    const sendAccepted = hasAnyLegacyFiles ? outcome.fileSendStatus === 'accepted' : outcome.sendError === undefined
    onSuccessCleanup?.(sendAccepted)

    let allFilesMoved = true
    if (filesToSend) {
      const draftFilesSvc = resolveDraftFilesService(platform)
      const migrated = await finalizeCreateDraftFileMigration({
        ...(outcome.migrationOperationId ? { operationId: outcome.migrationOperationId } : {}),
        draftFiles: draftFilesSvc,
        journal: book,
        destination: outcome.session.ref,
        fileSendStatus: outcome.fileSendStatus ?? 'unknown',
        ...(outcome.turnId ? { turnId: outcome.turnId } : {}),
        files: filesToSend,
      })
      if (!isLive()) return true
      if (draftFilesSvc) {
        if (migrated.movedIds.length > 0) onLegacyFilesMigrated?.(migrated.movedIds)
        setPendingCreateMigrations?.(readPendingCreateFileMigrations(book.data))
        allFilesMoved = migrated.allMoved
      }
    } else if (!isLive()) {
      return true
    }

    clearOptimisticVolatileFiles(optimistic.id)
    const targetKey = key(outcome.session.ref)
    notifyCreatedConversationHandoff(hostId, targetKey)
    onSessionCreated?.(targetKey)
    registerCreatedSessionTarget({
      sessionKey: targetKey,
      bookId: outcome.destinationBookId,
      target: {
        providerId: model.ref.providerId,
        modelId: model.ref.modelId,
        hostId: model.hostId,
        ...(chosenEffort ? { effort: chosenEffort } : {}),
      },
    })
    const normalizedProjection = buildCreatedSessionInitialProjection({
      session: outcome.session,
      initialProjection: outcome.initialProjection,
      model,
      effort: chosenEffort,
      titleFallback: optimistic.title,
    })
    writeCachedSessionProjection(hostId, { ...normalizedProjection, hasOlderTurns: false })
    const resolvedSummary = outcome.session.title?.trim()
      ? outcome.session
      : { ...outcome.session, title: optimistic.title }
    setSessions(old => [resolvedSummary, ...old.filter(v => key(v.ref) !== targetKey)])
    if (optimistic.intent) {
      mutateOrg(state => applyCreateIntentToOrg(state, outcome.session.ref, optimistic.intent!))
      if (optimistic.intent.pinOnCreate) void maybePinSessionNatively(platform, caps, resolvedSummary)
    }

    let notice: string | undefined
    if (
      filesToSend
      && (outcome.fileSendStatus === 'rejected' || outcome.fileSendStatus === 'unknown'
        || outcome.fileSendStatus === 'cancelled')
    ) {
      updatePendingFileHandoffs(current =>
        appendPendingFileHandoff(current, { id: crypto.randomUUID(), targetKey, files: filesToSend })
      )
      notice = outcome.fileSendStatus === 'unknown' || !allFilesMoved
        ? t('attach.uncertain')
        : (outcome.sendError !== undefined ? diagnostic(outcome.sendError, t) : undefined)
    } else if (filesToSend && outcome.fileSendStatus === 'accepted') {
      updatePendingFileHandoffs(current =>
        appendPendingFileHandoff(current, {
          id: crypto.randomUUID(),
          targetKey,
          files: filesToSend,
          ...(outcome.persistedAccepted !== false && outcome.turnId
            ? {
              acceptedHandoff: {
                action: 'send' as const,
                session: outcome.session.ref,
                turnId: outcome.turnId,
                sourceDraft: draftToSend,
                editorDraft: draftToSend,
                annotations: [],
                fileIds: filesToSend.map(file => file.id),
                ...(outcome.destinationDraftEditVersion !== undefined
                  ? { draftEditVersion: outcome.destinationDraftEditVersion }
                  : {}),
              },
            }
            : {}),
        })
      )
      setRecentLiveTurn(
        buildLiveTurnHandoff(targetKey, {
          turnId: outcome.turnId,
          draft: draftToSend,
          baselineTurnCount: 0,
          initialProjection: normalizedProjection,
        }),
      )
      notice = outcome.persistedAccepted === false || !allFilesMoved ? t('attach.accepted.reconcile') : undefined
    } else {
      notice = outcome.sendError !== undefined ? diagnostic(outcome.sendError, t) : undefined
      if (notice === undefined) {
        setRecentLiveTurn(
          buildLiveTurnHandoff(targetKey, {
            turnId: outcome.turnId,
            draft: draftToSend,
            baselineTurnCount: 0,
            initialProjection: normalizedProjection,
          }),
        )
      }
    }

    const viewingThis = Boolean(getSelectedRef() && same(getSelectedRef()!, optimistic.tempRef))
    onPromoteOptimisticSession({
      optimisticId: optimistic.id,
      tempRef: optimistic.tempRef,
      realRef: outcome.session.ref,
      ...(viewingThis && notice !== undefined ? { notice } : {}),
    })
    return true
  } catch (err) {
    onSuccessCleanup?.(false)
    if (isLive()) {
      const details = resolveFailureDetails(err, t)
      upsertOptimisticSession({
        ...optimistic,
        status: details.status,
        errorMessage: details.errorMessage,
        errorCode: details.errorCode,
        ...(details.createdSessionRef ? { createdSessionRef: details.createdSessionRef } : {}),
        updatedAt: new Date().toISOString(),
      })
    }
    return false
  }
}

export type ExecuteOptimisticCreateInstanceInput = OptimisticInstanceCallbacks & {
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
}

/**
 * Immediately spawn a standalone persistent optimistic conversation instance,
 * clear New Chat so the user can always start another conversation concurrently,
 * and execute `createFirstMessage({ isolated: true })` in the background.
 */
export async function executeOptimisticCreateInstance(
  input: ExecuteOptimisticCreateInstanceInput,
): Promise<OptimisticCreateSession | undefined> {
  const {
    t,
    platform,
    caps,
    models,
    runtimeTargets,
    chosen,
    cwd,
    meshCwd,
    choices,
    createDraft,
    createQuotes,
    createFileRefs,
    createReviewComments,
    createFiles,
    pendingCreateMigrations,
    getJournal,
    getCreateIntent,
    setCreateIntent,
    isLive,
    setError,
    onClearSentReviewComments,
    onReviewImageWarning,
    clearCreateComposer,
    upsertOptimisticSession,
    onOptimisticCreated,
  } = input

  const model = models.find(m => selectionKeyForModel(m) === chosen)
    ?? models.find(m => JSON.stringify(m.ref) === chosen)
  const book = getJournal()
  const hasRuntimeCatalog = runtimeTargets.length > 0
  const matchedTarget = hasRuntimeCatalog && model
    ? findTargetForModel(runtimeTargets, model.ref, model.hostId)
    : undefined
  const workspace = resolveCreateWorkspace({
    localCwd: cwd,
    meshCwd,
    target: matchedTarget,
    hasRuntimeCatalog,
  })
  const hasCreateFiles = createFiles.files.length > 0
  const stagedToSend = createFiles.readyStagedAttachments
  const reviewSnapshot = createReviewComments ?? []
  const sentReviewIds = reviewSnapshot.map(item => item.id)
  const hasCreateContent = !!(
    createDraft.text.trim() || createQuotes.length || createFileRefs.length || hasCreateFiles || stagedToSend.length
    || reviewSnapshot.length
  )
  if (hasBlockedCreateMigrationFiles(pendingCreateMigrations, createFiles.files)) {
    setError(t('attach.accepted.reconcile'))
    return undefined
  }
  const workspaceAllowed = workspace.valid
    || (workspace.kind === 'local' && !workspace.cwd)
    || (workspace.kind === 'mesh' && !workspace.cwd)
    || (matchedTarget !== undefined && isCloudRuntimeTarget(matchedTarget))
  if (
    !book || !model || (hasRuntimeCatalog && !matchedTarget) || !workspaceAllowed || !hasCreateContent
    || createFiles.reading || createFiles.stagedUploading || createFiles.pasteRejectionBlocked
    || (hasCreateFiles && !createFiles.sendEvaluation.allowed)
    || !caps.includes('tasks.create') || !caps.includes('turns.submit') || !isLive()
  ) return undefined

  const activeIntent = getCreateIntent()
  const chosenEffort = choices.effort || undefined
  const initialCreateDraft: Draft = { text: createDraft.text, note: createDraft.note }
  const initialCreateQuotes = [...createQuotes]
  const initialCreateFileRefs = [...createFileRefs]
  const prepared = composeCreateDraft(createDraft, createQuotes, createFileRefs, hasCreateFiles, platform, t)
  if (!prepared.ok) {
    setError(t('invalid.text'))
    return undefined
  }
  const preparedReview = reviewSnapshot.length > 0
    ? await prepareReviewCommentAttachmentsForSend({
      platform,
      comments: reviewSnapshot,
      stagingMode: createFiles.stagingMode,
      existingLegacyFileCount: hasCreateFiles ? createFiles.files.length : 0,
      existingLegacyTotalBytes: hasCreateFiles ? createFiles.files.reduce((sum, f) => sum + f.byteLength, 0) : 0,
      allowLegacyImages: createFiles.capability.canSelectImages,
    })
    : undefined
  if (preparedReview && preparedReview.failedScreenshotCount > 0) {
    onReviewImageWarning?.()
  }
  let { draft } = prepared
  const { fileReferences: createFileRefsPayload } = prepared
  if (reviewSnapshot.length > 0) {
    const splicedText = spliceUiReviewCommentsIntoText(draft.text, reviewSnapshot, {
      screenshotNoteById: preparedReview?.screenshotNoteById,
    })
    if (splicedText.length > MAX_OUTGOING_REVIEW_TEXT_CHARS) {
      if (preparedReview?.uploadedStagedAttachments.length) {
        void cleanupUnusedUploadedReviewAttachments(platform, preparedReview.uploadedStagedAttachments)
      }
      setError(t('invalid.text'))
      return undefined
    }
    draft = { ...draft, text: splicedText }
  }

  const filesToSend = hasCreateFiles ? [...createFiles.files] : undefined
  const reviewExtraFiles = preparedReview?.legacyTurnFiles.length ? preparedReview.legacyTurnFiles : undefined
  const uploadedReviewAttachments = preparedReview?.uploadedStagedAttachments ?? []
  const composerStagedIds = stagedToSend.map(a => a.id)
  const combinedStagedToSend = [...stagedToSend, ...uploadedReviewAttachments]
  const optimisticDraft: Draft = initialCreateDraft.text.trim()
    ? initialCreateDraft
    : reviewSnapshot.length > 0
    ? { text: reviewSnapshot[0]?.comment || draft.text, note: initialCreateDraft.note }
    : initialCreateDraft
  const baseOptimistic = createOptimisticSessionState({
    draft: optimisticDraft,
    attachmentNames: [
      ...(filesToSend?.map(file => file.name) ?? []),
      ...(reviewExtraFiles?.map(file => file.name) ?? []),
      ...combinedStagedToSend.map(item => item.name),
      ...initialCreateFileRefs.map(ref => ref.name),
    ],
    model,
    effort: chosenEffort,
    cwd: workspace.cwd || undefined,
    matchedTarget,
    intent: activeIntent,
    fallbackTitle: t('new.chat'),
  })
  const hadVolatileFiles = Boolean(filesToSend?.length || reviewExtraFiles?.length)
  const optimisticSession: OptimisticCreateSession = {
    ...baseOptimistic,
    status: 'creating',
    draft,
    quotes: initialCreateQuotes,
    fileReferences: initialCreateFileRefs,
    ...(createFileRefsPayload?.length ? { fileReferencesPayload: createFileRefsPayload } : {}),
    ...(combinedStagedToSend.length ? { stagedAttachments: combinedStagedToSend } : {}),
    choices,
    ...(hadVolatileFiles ? { hadVolatileFiles: true } : {}),
    updatedAt: baseOptimistic.createdAt,
  }
  if (hadVolatileFiles) {
    setOptimisticVolatileFiles(optimisticSession.id, { files: filesToSend, extraFiles: reviewExtraFiles })
  }

  // Immediately spawn standalone instance and completely unlock/clear New Chat.
  upsertOptimisticSession(optimisticSession)
  setCreateIntent(undefined)
  clearCreateComposer()
  if (composerStagedIds.length > 0) createFiles.consumeStagedAttachments(composerStagedIds)
  if (filesToSend?.length) createFiles.removeFiles(filesToSend.map(file => file.id))
  if (sentReviewIds.length > 0) onClearSentReviewComments?.(sentReviewIds)
  onOptimisticCreated(optimisticSession.tempRef)

  void runIsolatedCreateAttempt({
    callbacks: input,
    optimistic: optimisticSession,
    model,
    choices,
    cwd: workspace.cwd || undefined,
    draftToSend: draft,
    filesToSend,
    extraFiles: reviewExtraFiles,
    stagedAttachments: combinedStagedToSend,
    fileReferencesPayload: createFileRefsPayload,
    onSuccessCleanup: sendAccepted => {
      if (!sendAccepted && uploadedReviewAttachments.length > 0) {
        void cleanupUnusedUploadedReviewAttachments(platform, uploadedReviewAttachments)
      }
    },
    onLegacyFilesMigrated: movedIds => {
      if (movedIds.length > 0) createFiles.detachLocalFiles(movedIds)
    },
  })

  return optimisticSession
}

/**
 * Retry a failed or `pending-reconcile` optimistic conversation in place,
 * reusing its preserved prompt, settings, quotes, staged attachments, and any
 * in-memory binary files from the current tab session.
 */
export async function retryOptimisticCreateInstance(
  input: OptimisticInstanceCallbacks & {
    readonly optimistic: OptimisticCreateSession
    readonly editedText?: string
  },
): Promise<boolean> {
  const { optimistic, editedText, models, upsertOptimisticSession, isLive } = input
  if (!isLive()) return false
  const liveModel = models.find(m => selectionKeyForModel(m) === selectionKeyForModel(optimistic.model))
    ?? optimistic.model
  const nextText = editedText !== undefined ? editedText : (optimistic.draft?.text ?? optimistic.messageText)
  const nextDraft: Draft = {
    text: nextText,
    note: optimistic.draft?.note ?? optimistic.note,
    ...(optimistic.draft?.noteLabel ? { noteLabel: optimistic.draft.noteLabel } : {}),
  }
  const volatile = getOptimisticVolatileFiles(optimistic.id)
  const choices: Choices = optimistic.choices ?? {
    ...defaultChoices,
    ...(optimistic.effort ? { effort: optimistic.effort } : {}),
  }
  const retrying: OptimisticCreateSession = {
    ...optimistic,
    status: 'creating',
    messageText: editedText !== undefined ? editedText : optimistic.messageText,
    draft: nextDraft,
    model: liveModel,
    errorMessage: undefined,
    errorCode: undefined,
    updatedAt: new Date().toISOString(),
  }
  upsertOptimisticSession(retrying)
  return await runIsolatedCreateAttempt({
    callbacks: input,
    optimistic: retrying,
    model: liveModel,
    choices,
    cwd: optimistic.cwd,
    draftToSend: nextDraft,
    filesToSend: volatile?.files,
    extraFiles: volatile?.extraFiles,
    stagedAttachments: optimistic.stagedAttachments,
    fileReferencesPayload: optimistic.fileReferencesPayload,
  })
}
