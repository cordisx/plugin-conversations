import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import {
  blockReasonToDiagnosticCode,
  evaluateStagedFilesForSend,
  formatTurnMessageWithFiles,
  type StagedTurnFile,
} from './composer-attachments.js'
import type { CreateSettingsPayload } from './create-settings.js'
import { buildPendingCreateFileMigration } from './draft-files-client.js'
import { dispatchFilesWithReceipt } from './file-receipt.js'
import { dispatch, type Draft, key, Notebook, outgoing, same, sameDraft } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import { isHydratingSessionModel, registerCreatedSessionTarget } from './target-selection.js'
import type { HostFileReferencePayload } from './workspace-mentions.js'

type CreateTaskInput = Omit<Parameters<CordisXPlatform['tasks']['create']>[0], 'settings' | 'cwd'> & {
  readonly cwd?: string
  readonly settings?: CreateSettingsPayload
}
type PlatformTasksCreateCompat = {
  create(input: CreateTaskInput): ReturnType<CordisXPlatform['tasks']['create']>
}

export type CreateFirstMessageResult =
  | { readonly status: 'cancelled' }
  | {
    readonly status: 'created'
    readonly session: CordisXSessionSummary
    readonly destinationBookId?: string
    readonly sendError?: unknown
    readonly fileSendStatus?: 'accepted' | 'rejected' | 'unknown' | 'cancelled'
    readonly turnId?: string
    readonly initialProjection?: CordisXSessionProjection
    readonly persistedAccepted?: boolean
    readonly destinationDraftEditVersion?: string
    readonly migrationOperationId?: string
  }

const definiteCreationFailure = new Set([
  'permission-denied',
  'permission-scope-denied',
  'invalid-request',
  'invalid-model',
  'invalid-provider',
  'adapter-read-only',
  'permission-undeclared',
])

export function isDefiniteCreationFailure(error: unknown): boolean {
  return error instanceof Error && definiteCreationFailure.has(error.message)
}

/**
 * Preserve the creation journal and session receipt across session creation and first message submission.
 * When `files` are attached, validates `cordisx.platform-turn-files/v1` up front, never writes base64
 * into durable documents, confirms creation on the exact `ref`, clears the create journal so retries
 * never recreate a duplicate session, and performs one durable-receipt idle `submitWithFiles` on that `ref`.
 */
export async function createFirstMessage({
  platform,
  journal,
  model,
  cwd,
  settings,
  draft,
  files,
  extraFiles,
  stagedAttachments,
  fileReferences,
  live,
}: {
  platform: CordisXPlatform
  journal: Notebook
  model: CordisXModelDescriptor
  cwd?: string
  settings?: CreateSettingsPayload
  draft: Draft
  files?: readonly StagedTurnFile[]
  extraFiles?: readonly StagedTurnFile[]
  stagedAttachments?: readonly CordisXStagedAttachment[]
  fileReferences?: readonly HostFileReferencePayload[]
  live: () => boolean
}): Promise<CreateFirstMessageResult> {
  const draftEditVersion = journal.currentDraftEditVersion()
  const composerFiles = files ?? []
  const allFiles = extraFiles?.length ? [...composerFiles, ...extraFiles] : composerFiles
  const hasComposerFiles = composerFiles.length > 0
  const hasFiles = allFiles.length > 0
  const hasStaged = !!stagedAttachments && stagedAttachments.length > 0
  const hasFileRefs = Boolean(fileReferences && fileReferences.length > 0)
  let fileMessage = ''
  if (hasFiles) {
    const status = platform.status()
    const check = evaluateStagedFilesForSend({
      platform,
      supportedCapabilities: status.supportedCapabilities,
      platformMode: status.mode,
      model,
      files: allFiles,
      running: false,
      continuationPending: false,
    })
    if (!check.allowed) throw Error(blockReasonToDiagnosticCode(check.blockReason))
    fileMessage = formatTurnMessageWithFiles(draft)
  } else if (hasStaged) {
    formatTurnMessageWithFiles(draft)
  } else {
    outgoing(draft, { allowEmptyText: hasFileRefs })
  }

  // Persist only text/note draft metadata — never persist base64 file bytes to durable documents.
  await journal.saveDraft(draft, 'system')
  const id = crypto.randomUUID()
  await journal.change(d => {
    if (d.receipt) throw Error('create.pending')
    d.receipt = { id, state: 'dispatching', action: 'send', turn: '', draft }
  })
  if (!live()) {
    await journal.change(d => {
      if (d.receipt?.id === id) d.receipt = null
    })
    return { status: 'cancelled' }
  }

  const tasks = platform.tasks as unknown as PlatformTasksCreateCompat
  const trimmedCwd = cwd?.trim()
  const result = await tasks.create({
    model: model.ref,
    ...(trimmedCwd ? { cwd: trimmedCwd } : {}),
    ...(settings ? { settings } : {}),
  })
  if (!result.ok) {
    if (definiteCreationFailure.has(result.error.code)) {
      await journal.change(d => {
        if (d.receipt?.id === id) d.receipt = null
      })
    }
    throw Error(result.error.code)
  }
  const rawSession = result.value.session
  const sessionModelHydrating = isHydratingSessionModel(rawSession.model.modelId)
  if (
    rawSession.ref.providerId !== model.ref.providerId || rawSession.model.providerId !== model.ref.providerId
    || (!sessionModelHydrating && rawSession.model.modelId !== model.ref.modelId)
    || rawSession.hostId !== model.hostId
  ) {
    await journal.change(d => {
      if (d.receipt?.id !== id) throw Error('receipt.conflict')
      d.receipt.createdSession = rawSession.ref
      d.receipt.creationStatus = 'unconfirmed'
    })
    throw Error('wrong.model')
  }
  const session: CordisXSessionSummary = sessionModelHydrating
    ? { ...rawSession, model: { ...model.ref } }
    : rawSession
  const confirmed = !settings || ('settingsStatus' in result.value && result.value.settingsStatus === 'applied')
  const unexpectedInitialTurn = result.value.status !== 'created' || !!result.value.initialTurn
  await journal.change(d => {
    if (d.receipt?.id !== id) throw Error('receipt.conflict')
    d.receipt.createdSession = session.ref
    d.receipt.creationStatus = confirmed ? 'confirmed' : 'unconfirmed'
  })

  const destination = await Notebook.open(journal.docs, session.ref)
  registerCreatedSessionTarget({
    sessionKey: key(session.ref),
    bookId: destination.id,
    target: {
      providerId: model.ref.providerId,
      modelId: model.ref.modelId,
      hostId: model.hostId,
      ...(settings?.reasoningEffort ? { effort: settings.reasoningEffort } : {}),
    },
  })
  const destinationWasEmpty = !destination.data.draft.text && !destination.data.draft.note
  const initialDestinationVersion = destination.currentDraftEditVersion()
  await destination.change(d => {
    if ((d.draft.text || d.draft.note) && (d.draft.text !== draft.text || d.draft.note !== draft.note)) {
      throw Error('existing.draft')
    }
    d.draft = draft
    if (!confirmed || unexpectedInitialTurn) d.creationUnverified = true
  })
  const destinationDraftEditVersion = destinationWasEmpty
      && destination.currentDraftEditVersion() === initialDestinationVersion
    ? initialDestinationVersion
    : undefined
  if (!confirmed) throw Error('settings.unconfirmed')
  if (unexpectedInitialTurn) throw Error('create.pending')
  const pendingFileMigration = hasComposerFiles
    ? await buildPendingCreateFileMigration({
      operationId: id,
      destination: session.ref,
      fileSendStatus: 'pending',
      unmovedFiles: composerFiles,
    })
    : undefined
  await journal.change(d => {
    if (d.receipt?.id !== id) throw Error('receipt.conflict')
    d.receipt = null
    if (live() && journal.currentDraftEditVersion() === draftEditVersion && sameDraft(d.draft, draft)) {
      d.draft = { text: '', note: '' }
    }
    if (pendingFileMigration) {
      const existing = d.pendingCreateFileMigrations ?? []
      d.pendingCreateFileMigrations = [
        ...existing.filter(item => item.operationId !== id),
        pendingFileMigration,
      ]
    }
  })

  if (!live()) {
    return {
      status: 'created',
      session,
      destinationBookId: destination.id,
      ...(hasFiles ? { fileSendStatus: 'cancelled' as const, migrationOperationId: id } : {}),
    }
  }

  let readChat: CordisXSessionProjection
  try {
    const read = await platform.tasks.read({ session: session.ref })
    if (!read.ok) throw Error(read.error.code)
    if (!same(read.value.ref, session.ref)) throw Error('wrong.ref')
    const readModelHydrating = isHydratingSessionModel(read.value.model.modelId)
    if (
      read.value.hostId !== model.hostId || read.value.model.providerId !== model.ref.providerId
      || (!readModelHydrating && read.value.model.modelId !== model.ref.modelId)
    ) throw Error('wrong.model')
    if ('connectionState' in read.value && read.value.connectionState === 'resume-required') {
      throw Error('resume.needed')
    }
    readChat = readModelHydrating ? { ...read.value, model: { ...model.ref } } : read.value
  } catch (sendError) {
    return {
      status: 'created',
      session,
      destinationBookId: destination.id,
      sendError,
      ...(hasFiles ? { fileSendStatus: 'rejected' as const } : {}),
    }
  }

  if (hasFiles) {
    // dispatchFilesWithReceipt persists its own durable receipt and never throws or downgrades accepted to rejected.
    const outcome = await dispatchFilesWithReceipt({
      platform,
      book: destination,
      chat: readChat,
      expectedModelId: readChat.model.modelId,
      draft,
      message: fileMessage,
      files: allFiles,
      live,
    })
    const nextStatus = outcome.status === 'accepted'
      ? 'accepted'
      : outcome.status === 'cancelled'
      ? 'cancelled'
      : outcome.status
    await journal.change(d => {
      if (!d.pendingCreateFileMigrations) return
      d.pendingCreateFileMigrations = d.pendingCreateFileMigrations.map(item =>
        item.operationId === id
          ? {
            ...item,
            fileSendStatus: nextStatus,
            ...(outcome.status === 'accepted' ? { turnId: outcome.turnId } : {}),
          }
          : item
      )
    }).catch(() => {})
    if (outcome.status === 'accepted') {
      return {
        status: 'created',
        session,
        destinationBookId: destination.id,
        fileSendStatus: 'accepted',
        turnId: outcome.turnId,
        initialProjection: readChat,
        persistedAccepted: outcome.persistedAccepted,
        ...(destinationDraftEditVersion ? { destinationDraftEditVersion } : {}),
        migrationOperationId: id,
      }
    }
    if (outcome.status === 'cancelled') {
      return {
        status: 'created',
        session,
        destinationBookId: destination.id,
        fileSendStatus: 'cancelled',
        migrationOperationId: id,
      }
    }
    return {
      status: 'created',
      session,
      destinationBookId: destination.id,
      sendError: Error(outcome.code),
      fileSendStatus: outcome.status,
      migrationOperationId: id,
    }
  }

  try {
    await dispatch(
      platform,
      destination,
      readChat,
      draft,
      'send',
      undefined,
      live,
      undefined,
      hasStaged ? stagedAttachments : undefined,
      hasFileRefs ? fileReferences : undefined,
    )
    const turnId = destination.data.receipt?.turn
    return {
      status: 'created',
      session,
      destinationBookId: destination.id,
      initialProjection: readChat,
      ...(turnId ? { turnId } : {}),
    }
  } catch (sendError) {
    return { status: 'created', session, destinationBookId: destination.id, sendError }
  }
}
