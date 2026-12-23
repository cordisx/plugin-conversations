import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import { buildLiveTurnHandoff, type InitialLiveTurnHandoff } from './chat-pane-types.js'
import { notifyCreatedConversationHandoff } from './conversation-pane-state.js'
import type { ConversationRoute } from './conversation-route.js'
import { createFirstMessage } from './create-first-message.js'
import { type Choices, creationSettings } from './create-settings.js'
import {
  finalizeCreateDraftFileMigration,
  hasBlockedCreateMigrationFiles,
  resolveDraftFilesService,
} from './draft-files-client.js'
import { appendPendingFileHandoff, type PendingFileHandoffStore } from './file-handoff-store.js'
import { type Copy, diagnostic } from './locales.js'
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
} from './session.js'
import { applyCreateIntentToOrg, type CreateChatIntent, maybePinSessionNatively } from './sidebar-group-actions.js'
import { isHydratingSessionModel, registerCreatedSessionTarget } from './target-selection.js'
import {
  cleanupUnusedUploadedReviewAttachments,
  MAX_OUTGOING_REVIEW_TEXT_CHARS,
  type PendingUiReviewComment,
  prepareReviewCommentAttachmentsForSend,
  spliceUiReviewCommentsIntoText,
} from './ui-review-comments.js'
import type { ComposerFilesController } from './use-composer-files.js'
import { composeCreateDraft, type QuoteChip } from './use-composer-quotes.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import { isCloudRuntimeTarget } from './workspace-picker-model.js'

export const OPTIMISTIC_SESSION_PREFIX = '__optimistic__:'
const MAX_OPTIMISTIC_TITLE_LEN = 72

export type OptimisticCreateStatus = 'creating' | 'failed' | 'pending-reconcile'

const selectionKeyForModel = (model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>) =>
  JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId])

export type FailedCreateAttempt = {
  readonly messageText: string
  readonly note: string
  readonly attachmentNames: readonly string[]
}

export type OptimisticCreateSession = {
  readonly id: string
  readonly tempRef: Ref
  readonly title: string
  readonly messageText: string
  readonly note: string
  readonly attachmentNames: readonly string[]
  readonly model: CordisXModelDescriptor
  readonly effort?: string
  readonly cwd?: string
  readonly matchedTarget?: RuntimeTarget
  readonly intent?: CreateChatIntent
  readonly createdAt: string
  readonly status?: OptimisticCreateStatus
  readonly draft?: Draft
  readonly quotes?: readonly QuoteChip[]
  readonly fileReferences?: readonly WorkspaceFileReference[]
  readonly fileReferencesPayload?: readonly import('./workspace-mentions.js').HostFileReferencePayload[]
  readonly stagedAttachments?: readonly import('./staged-attachments.js').CordisXStagedAttachment[]
  readonly choices?: Choices
  readonly updatedAt?: string
  readonly errorMessage?: string
  readonly errorCode?: string
  readonly createdSessionRef?: Ref
  readonly hadVolatileFiles?: boolean
  /** Set once `tasks.create` resolved in routed mode so the sidebar drops the temp entry while route settles. */
  readonly handedOffRef?: Ref
}

export function isOptimisticSessionRef(ref?: Ref): boolean {
  return Boolean(ref?.remoteSessionId.startsWith(OPTIMISTIC_SESSION_PREFIX))
}

/** Derive a concise single-line preview title from the user's first message or attachment name. */
export function deriveOptimisticTitle(input: {
  readonly text: string
  readonly note?: string
  readonly attachmentNames?: readonly string[]
  readonly fallbackTitle: string
}): string {
  const candidates = [input.text, input.note ?? '']
  for (const raw of candidates) {
    const firstLine = raw
      .split(/\r?\n/u)
      .map(line => line.trim())
      .find(line => line.length > 0)
    if (firstLine) {
      const compact = firstLine.replace(/\s+/gu, ' ')
      return compact.length > MAX_OPTIMISTIC_TITLE_LEN
        ? `${compact.slice(0, MAX_OPTIMISTIC_TITLE_LEN - 1)}…`
        : compact
    }
  }
  const firstAttachment = input.attachmentNames?.find(name => name.trim().length > 0)?.trim()
  if (firstAttachment) {
    return firstAttachment.length > MAX_OPTIMISTIC_TITLE_LEN
      ? `${firstAttachment.slice(0, MAX_OPTIMISTIC_TITLE_LEN - 1)}…`
      : firstAttachment
  }
  return input.fallbackTitle
}

/** Build the optimistic session state captured synchronously when Send is clicked in New Chat. */
export function createOptimisticSessionState(input: {
  readonly id?: string
  readonly draft: Draft
  readonly attachmentNames?: readonly string[]
  readonly model: CordisXModelDescriptor
  readonly effort?: string
  readonly cwd?: string
  readonly matchedTarget?: RuntimeTarget
  readonly intent?: CreateChatIntent
  readonly fallbackTitle: string
  readonly createdAt?: string
}): OptimisticCreateSession {
  const id = input.id ?? crypto.randomUUID()
  const attachmentNames = input.attachmentNames ?? []
  const title = deriveOptimisticTitle({
    text: input.draft.text,
    note: input.draft.note,
    attachmentNames,
    fallbackTitle: input.fallbackTitle,
  })
  return {
    id,
    tempRef: {
      providerId: input.model.ref.providerId,
      remoteSessionId: `${OPTIMISTIC_SESSION_PREFIX}${id}`,
    },
    title,
    messageText: input.draft.text,
    note: input.draft.note,
    attachmentNames,
    model: input.model,
    ...(input.effort ? { effort: input.effort } : {}),
    ...(input.cwd ? { cwd: input.cwd } : {}),
    ...(input.matchedTarget ? { matchedTarget: input.matchedTarget } : {}),
    ...(input.intent ? { intent: input.intent } : {}),
    createdAt: input.createdAt ?? new Date().toISOString(),
  }
}

/** Build a synthetic sidebar summary for the optimistic chat entry with live running metadata. */
export function buildOptimisticSessionSummary(optimistic: OptimisticCreateSession): CordisXSessionSummary {
  const base: CordisXSessionSummary = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: optimistic.tempRef,
    hostId: optimistic.model.hostId,
    model: optimistic.model.ref,
    title: optimistic.title,
    state: 'active',
    cwd: optimistic.cwd ?? '',
    createdAt: optimistic.createdAt,
    updatedAt: optimistic.createdAt,
  }
  const status: OptimisticCreateStatus = optimistic.status ?? 'creating'
  const runtimeMeta: Record<string, unknown> = {
    runState: status === 'creating' ? 'in-progress' : status === 'failed' ? 'failed' : 'interrupted',
    activeTurn: status === 'creating',
    ...(optimistic.matchedTarget
      ? {
        runtimeId: optimistic.matchedTarget.runtimeId,
        runtimeLabel: optimistic.matchedTarget.runtimeLabel,
      }
      : {}),
  }
  return Object.assign(base, runtimeMeta)
}

/**
 * Normalize an initial session projection after `tasks.create` so `ChatPane` and SWR cache
 * always preserve the exact chosen creation model (never `'unknown'`).
 */
export function buildCreatedSessionInitialProjection(input: {
  readonly session: CordisXSessionSummary
  readonly initialProjection?: CordisXSessionProjection
  readonly model: CordisXModelDescriptor
  readonly effort?: string
  readonly titleFallback?: string
}): CordisXSessionProjection {
  const { session, initialProjection, model, effort, titleFallback } = input
  const base: CordisXSessionProjection = initialProjection ?? {
    ...session,
    turns: [],
  }
  const resolvedModel = isHydratingSessionModel(base.model.modelId)
    ? { providerId: model.ref.providerId, modelId: model.ref.modelId }
    : base.model
  const resolvedTitle = base.title?.trim() || session.title?.trim() || titleFallback
  const normalized: CordisXSessionProjection = {
    ...base,
    hostId: base.hostId || model.hostId,
    model: resolvedModel,
    ...(resolvedTitle ? { title: resolvedTitle } : {}),
  }
  if (effort && !('reasoningEffort' in normalized)) {
    return Object.assign({}, normalized, { reasoningEffort: effort })
  }
  return normalized
}

/** Overlay active/failed/pending optimistic chat entries onto the sidebar sessions and organization state. */
export function buildSidebarOptimisticOverlay(input: {
  readonly optimistic?: OptimisticCreateSession
  readonly optimisticSessions?: readonly OptimisticCreateSession[]
  readonly sessions: readonly CordisXSessionSummary[]
  readonly org: OrganizationState
  readonly selected?: Ref
  readonly creating: boolean
}): {
  readonly sessions: readonly CordisXSessionSummary[]
  readonly org: OrganizationState
  readonly selected?: Ref
  readonly creating: boolean
} {
  const { optimistic, optimisticSessions, sessions, org, selected, creating } = input
  if (optimisticSessions !== undefined) {
    const activeEntries = optimisticSessions.filter(item => !item.handedOffRef)
    if (activeEntries.length === 0) return { sessions, org, selected, creating }
    const existingKeys = new Set(sessions.map(item => key(item.ref)))
    const summaries: CordisXSessionSummary[] = []
    let nextOrg = org
    for (const entry of activeEntries) {
      if (!existingKeys.has(key(entry.tempRef))) summaries.push(buildOptimisticSessionSummary(entry))
      if (entry.intent) nextOrg = applyCreateIntentToOrg(nextOrg, entry.tempRef, entry.intent)
    }
    return {
      sessions: [...summaries, ...sessions],
      org: nextOrg,
      selected,
      creating,
    }
  }
  if (!optimistic || optimistic.handedOffRef) {
    return { sessions, org, selected, creating }
  }
  const summary = buildOptimisticSessionSummary(optimistic)
  const nextOrg = optimistic.intent
    ? applyCreateIntentToOrg(org, optimistic.tempRef, optimistic.intent)
    : org
  return {
    sessions: [summary, ...sessions],
    org: nextOrg,
    selected: optimistic.tempRef,
    creating: false,
  }
}

export type ExecuteOptimisticCreateInput = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly caps: readonly string[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly chosen: string
  readonly cwd: string
  readonly meshCwd?: string
  readonly choices: Choices
  readonly createDraft: Draft
  readonly createQuotes: readonly QuoteChip[]
  readonly createFileRefs: readonly WorkspaceFileReference[]
  readonly createReviewComments?: readonly PendingUiReviewComment[]
  readonly createFiles: ComposerFilesController
  readonly pending: boolean
  readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
  readonly getJournal: () => Notebook | undefined
  readonly getCreateIntent: () => CreateChatIntent | undefined
  readonly setCreateIntent: (next: CreateChatIntent | undefined) => void
  readonly getLatestView: () => {
    readonly route?: ConversationRoute
    readonly routeKey: string
    readonly creating: boolean
  }
  readonly isLive: () => boolean
  readonly setError: (message: string) => void
  readonly onCreateError?: (message: string) => void
  readonly onCreateAttemptFailed?: (attempt: FailedCreateAttempt, message: string) => void
  readonly setPending: (next: boolean) => void
  readonly setPendingCreateMigrations: (next: readonly PendingCreateFileMigrationRecord[]) => void
  readonly setOptimisticCreate: (
    next:
      | OptimisticCreateSession
      | undefined
      | ((cur: OptimisticCreateSession | undefined) => OptimisticCreateSession | undefined),
  ) => void
  readonly setCreateDraft: (next: Draft) => void
  readonly setCreateQuotes: (next: readonly QuoteChip[]) => void
  readonly setCreateFileRefs: (next: readonly WorkspaceFileReference[]) => void
  readonly onClearSentReviewComments?: (sentIds: readonly string[]) => void
  readonly onReviewImageWarning?: () => void
  readonly clearCreateComposer: () => void
  readonly setSessions: (fn: (old: readonly CordisXSessionSummary[]) => readonly CordisXSessionSummary[]) => void
  readonly mutateOrg: (edit: (state: OrganizationState) => OrganizationState) => void
  readonly updatePendingFileHandoffs: (fn: (cur: PendingFileHandoffStore) => PendingFileHandoffStore) => void
  readonly setRecentLiveTurn: (next: InitialLiveTurnHandoff) => void
  readonly activateSession: (ref: Ref, notice?: string) => void
  readonly onSessionCreated?: (sessionKey: string) => void
}

/**
 * Optimistically transition New Chat into the active chat stage on Send, execute `createFirstMessage`
 * in the background, preserve exact creation model/effort into `ChatPane`, and roll back cleanly on failure.
 */
export async function executeOptimisticCreate(input: ExecuteOptimisticCreateInput): Promise<void> {
  const {
    t,
    platform,
    hostId,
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
    pending,
    pendingCreateMigrations,
    getJournal,
    getCreateIntent,
    setCreateIntent,
    getLatestView,
    isLive,
    setError,
    onCreateError,
    onCreateAttemptFailed,
    setPending,
    setPendingCreateMigrations,
    setOptimisticCreate,
    setCreateDraft,
    setCreateQuotes,
    setCreateFileRefs,
    onClearSentReviewComments,
    onReviewImageWarning,
    clearCreateComposer,
    setSessions,
    mutateOrg,
    updatePendingFileHandoffs,
    setRecentLiveTurn,
    activateSession,
    onSessionCreated,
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
    return
  }
  const workspaceAllowed = workspace.valid
    || (workspace.kind === 'local' && !workspace.cwd)
    || (workspace.kind === 'mesh' && !workspace.cwd)
    || (matchedTarget !== undefined && isCloudRuntimeTarget(matchedTarget))
  if (
    !book || !model || (hasRuntimeCatalog && !matchedTarget) || !workspaceAllowed || !hasCreateContent
    || createFiles.reading || createFiles.stagedUploading || createFiles.pasteRejectionBlocked
    || (hasCreateFiles && !createFiles.sendEvaluation.allowed)
    || !caps.includes('tasks.create') || !caps.includes('turns.submit') || pending || !isLive()
  ) return

  const activeIntent = getCreateIntent()
  const settings = creationSettings(model, choices)
  const chosenEffort = choices.effort || undefined
  const initialCreateDraft: Draft = { text: createDraft.text, note: createDraft.note }
  const initialCreateQuotes = [...createQuotes]
  const initialCreateFileRefs = [...createFileRefs]
  const startRouteKey = getLatestView().routeKey
  const prepared = composeCreateDraft(createDraft, createQuotes, createFileRefs, hasCreateFiles, platform, t)
  if (!prepared.ok) {
    setError(t('invalid.text'))
    return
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
      return
    }
    draft = { ...draft, text: splicedText }
  }
  const filesToSend = hasCreateFiles ? [...createFiles.files] : undefined
  const reviewExtraFiles = preparedReview?.legacyTurnFiles.length ? preparedReview.legacyTurnFiles : undefined
  const hasAnyLegacyFiles = Boolean(filesToSend?.length || reviewExtraFiles?.length)
  const uploadedReviewAttachments = preparedReview?.uploadedStagedAttachments ?? []
  const composerStagedIds = stagedToSend.map(a => a.id)
  const combinedStagedToSend = [...stagedToSend, ...uploadedReviewAttachments]
  const optimisticDraft: Draft = initialCreateDraft.text.trim()
    ? initialCreateDraft
    : reviewSnapshot.length > 0
    ? { text: reviewSnapshot[0]?.comment || draft.text, note: initialCreateDraft.note }
    : initialCreateDraft
  const optimisticSession = createOptimisticSessionState({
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
  const restoreCreateInput = () => {
    setOptimisticCreate(undefined)
    setCreateIntent(activeIntent)
    setCreateDraft(initialCreateDraft)
    setCreateQuotes(initialCreateQuotes)
    setCreateFileRefs(initialCreateFileRefs)
  }

  setOptimisticCreate(optimisticSession)
  clearCreateComposer()

  try {
    const outcome = await createFirstMessage({
      platform,
      journal: book,
      model,
      cwd: workspace.cwd || undefined,
      settings,
      draft,
      files: filesToSend,
      extraFiles: reviewExtraFiles,
      stagedAttachments: combinedStagedToSend,
      fileReferences: createFileRefsPayload,
      live: isLive,
    })
    if (outcome.status === 'cancelled') {
      if (uploadedReviewAttachments.length > 0) {
        void cleanupUnusedUploadedReviewAttachments(platform, uploadedReviewAttachments)
      }
      if (isLive()) restoreCreateInput()
      return
    }
    const sendAccepted = hasAnyLegacyFiles ? outcome.fileSendStatus === 'accepted' : outcome.sendError === undefined
    if (sendAccepted) {
      if (composerStagedIds.length > 0) createFiles.consumeStagedAttachments(composerStagedIds)
      if (sentReviewIds.length > 0) onClearSentReviewComments?.(sentReviewIds)
    } else if (uploadedReviewAttachments.length > 0) {
      void cleanupUnusedUploadedReviewAttachments(platform, uploadedReviewAttachments)
    }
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
      if (!isLive()) return
      if (draftFilesSvc) {
        if (migrated.movedIds.length > 0) createFiles.detachLocalFiles(migrated.movedIds)
        setPendingCreateMigrations(readPendingCreateFileMigrations(book.data))
        allFilesMoved = migrated.allMoved
      } else {
        createFiles.removeFiles(filesToSend.map(file => file.id))
      }
    } else if (!isLive()) {
      return
    }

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
      titleFallback: optimisticSession.title,
    })
    writeCachedSessionProjection(hostId, { ...normalizedProjection, hasOlderTurns: false })
    const resolvedSummary = outcome.session.title?.trim()
      ? outcome.session
      : { ...outcome.session, title: optimisticSession.title }
    setSessions(old => [resolvedSummary, ...old.filter(v => key(v.ref) !== targetKey)])
    if (activeIntent) {
      setCreateIntent(undefined)
      mutateOrg(state => applyCreateIntentToOrg(state, outcome.session.ref, activeIntent))
      if (activeIntent.pinOnCreate) void maybePinSessionNatively(platform, caps, resolvedSummary)
    }

    const latestView = getLatestView()
    const stillInCreate = latestView.route
      ? latestView.routeKey === startRouteKey
        && (latestView.route.view.kind === 'create' || latestView.route.view.kind === 'list')
      : latestView.creating
    const finishTransition = (notice?: string) => {
      if (getLatestView().route) {
        setOptimisticCreate(cur => (cur?.id === optimisticSession.id
          ? { ...cur, handedOffRef: outcome.session.ref }
          : cur)
        )
      } else {
        setOptimisticCreate(undefined)
      }
      activateSession(outcome.session.ref, notice)
    }

    if (
      filesToSend
      && (outcome.fileSendStatus === 'rejected' || outcome.fileSendStatus === 'unknown'
        || outcome.fileSendStatus === 'cancelled')
    ) {
      updatePendingFileHandoffs(current =>
        appendPendingFileHandoff(current, { id: crypto.randomUUID(), targetKey, files: filesToSend })
      )
      if (stillInCreate && allFilesMoved) {
        finishTransition(
          outcome.fileSendStatus === 'unknown'
            ? t('attach.uncertain')
            : (outcome.sendError !== undefined ? diagnostic(outcome.sendError, t) : undefined),
        )
      } else if (stillInCreate && !allFilesMoved) {
        setOptimisticCreate(undefined)
        const message = t('attach.uncertain')
        onCreateAttemptFailed?.(
          {
            messageText: initialCreateDraft.text,
            note: initialCreateDraft.note,
            attachmentNames: optimisticSession.attachmentNames,
          },
          message,
        )
        if (!onCreateAttemptFailed) setError(message)
      } else {
        setOptimisticCreate(undefined)
      }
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
                sourceDraft: draft,
                editorDraft: draft,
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
      if (stillInCreate && allFilesMoved) {
        setRecentLiveTurn(
          buildLiveTurnHandoff(targetKey, {
            turnId: outcome.turnId,
            draft,
            baselineTurnCount: 0,
            initialProjection: normalizedProjection,
          }),
        )
        finishTransition(outcome.persistedAccepted === false ? t('attach.accepted.reconcile') : undefined)
      } else if (stillInCreate && !allFilesMoved) {
        setOptimisticCreate(undefined)
        const message = t('attach.accepted.reconcile')
        onCreateAttemptFailed?.(
          {
            messageText: initialCreateDraft.text,
            note: initialCreateDraft.note,
            attachmentNames: optimisticSession.attachmentNames,
          },
          message,
        )
        if (!onCreateAttemptFailed) setError(message)
      } else {
        setOptimisticCreate(undefined)
      }
    } else if (stillInCreate) {
      const sendErrorNotice = outcome.sendError !== undefined ? diagnostic(outcome.sendError, t) : undefined
      if (sendErrorNotice === undefined) {
        setRecentLiveTurn(
          buildLiveTurnHandoff(targetKey, {
            turnId: outcome.turnId,
            draft,
            baselineTurnCount: 0,
            initialProjection: normalizedProjection,
          }),
        )
      }
      finishTransition(sendErrorNotice)
    } else {
      setOptimisticCreate(undefined)
    }
  } catch (err) {
    if (uploadedReviewAttachments.length > 0) {
      void cleanupUnusedUploadedReviewAttachments(platform, uploadedReviewAttachments)
    }
    if (isLive()) {
      restoreCreateInput()
      const message = diagnostic(err, t)
      onCreateAttemptFailed?.(
        {
          messageText: initialCreateDraft.text,
          note: initialCreateDraft.note,
          attachmentNames: optimisticSession.attachmentNames,
        },
        message,
      )
      if (onCreateError) {
        onCreateError(message)
        return
      }
      if (onCreateAttemptFailed) return
    }
    throw err
  } finally {
    if (isLive()) setPending(!!getJournal()?.data.receipt)
  }
}
