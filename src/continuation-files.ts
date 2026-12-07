import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXPlatformSessionRef,
  CordisXSessionProjection,
} from 'cordisx/contracts'
import {
  blockReasonToDiagnosticCode,
  evaluateStagedFilesForSend,
  formatTurnMessageWithFiles,
  type StagedTurnFile,
} from './composer-attachments.js'
import { runConversationContinuation } from './continuation.js'
import { dispatchFilesWithReceipt } from './file-receipt.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, type Draft, Notebook, same } from './session.js'

export type ContinuationWithFilesOutcome =
  | { readonly status: 'cancelled' }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'unknown'; readonly destination?: CordisXPlatformSessionRef }
  | { readonly status: 'destination-draft-conflict'; readonly destination: CordisXSessionProjection }
  | { readonly status: 'settings-unconfirmed'; readonly destination: CordisXSessionProjection }
  | { readonly status: 'destination-ready'; readonly destination: CordisXSessionProjection }
  | {
    readonly status: 'accepted'
    readonly destination: CordisXSessionProjection
    readonly turnId: string
    readonly persistedAccepted: boolean
    readonly postAcceptWarning?: string
    readonly destinationDraftEditVersion: string
  }
  | {
    readonly status: 'send-failed'
    readonly destination: CordisXSessionProjection
    readonly code: string
    readonly fileSendStatus: 'rejected' | 'unknown'
  }

async function markSourceContinuationSendFailed(
  sourceBook: Notebook,
  destinationRef: CordisXPlatformSessionRef,
  code: string,
): Promise<void> {
  try {
    await sourceBook.change(d => {
      if (d.continuation?.destination && same(d.continuation.destination, destinationRef)) {
        d.continuation.phase = 'send-failed'
        d.continuation.errorCode = code
      }
    })
  } catch {
    // Best-effort source phase update; never drop destination draft or receipt.
  }
}

/**
 * Orchestrate cross-runtime/service continuation with newly staged files:
 * 1. Validates target `turns.submitWithFiles` capability and staged files before invoking continuation.
 * 2. Runs public v1 `runConversationContinuation({ allowDispatch: false, allowEmptyText: true })` once
 *    (text history only; never claims historical attachments are transferred).
 * 3. Only after `destination-ready` with verified destination identity/model/workspace/settings and an idle
 *    destination session, opens the destination `Notebook` and dispatches `dispatchFilesWithReceipt` at most once.
 * 4. Preserves recoverable draft, files, and receipts on `accepted`, `rejected`, or `unknown` without auto-retrying.
 */
export async function runConversationContinuationWithFiles(input: {
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly sourceBook: Notebook
  readonly sourceChat: CordisXSessionProjection
  readonly targetModel: CordisXModelDescriptor
  readonly requestedEffort?: string
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly draft: Draft
  readonly files: readonly StagedTurnFile[]
  readonly live: () => boolean
}): Promise<ContinuationWithFilesOutcome> {
  const {
    platform,
    documents,
    sourceBook,
    sourceChat,
    targetModel,
    requestedEffort,
    runtimeTargets,
    draft,
    files,
    live,
  } = input

  if (files.length === 0) {
    return { status: 'rejected', code: 'invalid-request' }
  }

  const status = platform.status()
  const check = evaluateStagedFilesForSend({
    platform,
    supportedCapabilities: status.supportedCapabilities,
    platformMode: status.mode,
    model: targetModel,
    files,
    running: false,
    continuationPending: false,
  })
  if (!check.allowed) {
    return { status: 'rejected', code: blockReasonToDiagnosticCode(check.blockReason) }
  }

  const message = formatTurnMessageWithFiles(draft)

  const continuationOutcome = await runConversationContinuation({
    platform,
    documents,
    sourceBook,
    sourceChat,
    targetModel,
    ...(requestedEffort ? { requestedEffort } : {}),
    runtimeTargets,
    draft,
    allowDispatch: false,
    allowEmptyText: true,
    preserveSourceDraft: true,
    live,
  })

  if (continuationOutcome.status !== 'destination-ready') {
    if (continuationOutcome.status === 'sent' || continuationOutcome.status === 'send-failed') {
      return { status: 'unknown', destination: continuationOutcome.destination.ref }
    }
    return continuationOutcome
  }

  const destination = continuationOutcome.destination
  if (!live()) {
    return { status: 'destination-ready', destination }
  }

  if ('connectionState' in destination && destination.connectionState === 'resume-required') {
    await markSourceContinuationSendFailed(sourceBook, destination.ref, 'resume.needed')
    return { status: 'send-failed', destination, code: 'resume.needed', fileSendStatus: 'rejected' }
  }

  if (
    destination.state !== 'active'
    || active(destination) !== undefined
    || destination.turns.some(turn => turn.state === 'unknown')
  ) {
    await markSourceContinuationSendFailed(sourceBook, destination.ref, 'chat.changed')
    return { status: 'send-failed', destination, code: 'chat.changed', fileSendStatus: 'rejected' }
  }

  if (
    destination.model.providerId !== targetModel.ref.providerId
    || destination.model.modelId !== targetModel.ref.modelId
    || destination.hostId !== targetModel.hostId
  ) {
    await markSourceContinuationSendFailed(sourceBook, destination.ref, 'wrong.model')
    return { status: 'send-failed', destination, code: 'wrong.model', fileSendStatus: 'rejected' }
  }

  const destBook = await Notebook.open(documents, destination.ref)
  const destinationDraftEditVersion = destBook.currentDraftEditVersion()
  if (!live()) {
    return { status: 'destination-ready', destination }
  }

  const sendOutcome = await dispatchFilesWithReceipt({
    platform,
    book: destBook,
    chat: destination,
    expectedModelId: destination.model.modelId,
    draft,
    message,
    files,
    live,
  })

  if (sendOutcome.status === 'cancelled') {
    return { status: 'destination-ready', destination }
  }

  if (sendOutcome.status === 'accepted') {
    try {
      await sourceBook.change(d => {
        if (d.continuation?.destination && same(d.continuation.destination, destination.ref)) {
          delete d.continuation
        }
      })
    } catch {
      // Never downgrade an accepted file turn if clearing the source continuation record fails.
    }
    return {
      status: 'accepted',
      destination,
      turnId: sendOutcome.turnId,
      persistedAccepted: sendOutcome.persistedAccepted,
      destinationDraftEditVersion,
      ...(sendOutcome.postAcceptWarning ? { postAcceptWarning: sendOutcome.postAcceptWarning } : {}),
    }
  }

  await markSourceContinuationSendFailed(sourceBook, destination.ref, sendOutcome.code)
  return {
    status: 'send-failed',
    destination,
    code: sendOutcome.code,
    fileSendStatus: sendOutcome.status,
  }
}
