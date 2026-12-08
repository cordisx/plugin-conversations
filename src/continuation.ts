import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXPlatformResult,
  CordisXPlatformSessionRef,
  CordisXSessionProjection,
} from 'cordisx/contracts'
import type { RuntimeTarget } from './runtime-targets.js'
import { buildAppliedContinuationLink, persistAppliedContinuationLink } from './continuation-history.js'
import {
  active,
  type ContinuationRecord,
  dispatch,
  type Draft,
  normalizeSessionRef,
  Notebook,
  outgoing,
  sameDraft,
} from './session.js'
import {
  checkContinuationWorkspaceCompatibility,
  CONTINUATION_PREVIEW_REQUEST_CONTRACT_V1,
  CONTINUATION_REQUEST_CONTRACT_V1,
  type PlatformContinuationResultV1,
  REQUIRED_CONTINUATION_CATEGORIES,
  resolveContinuationService,
  validateContinuationDisclosure,
  validateContinuationResult,
  verifyContinuedDestination,
} from './continuation-validation.js'

export {
  checkContinuationWorkspaceCompatibility,
  CONTINUATION_DISCLOSURE_CONTRACT_V1,
  CONTINUATION_PREVIEW_REQUEST_CONTRACT_V1,
  CONTINUATION_REQUEST_CONTRACT_V1,
  CONTINUATION_RESULT_CONTRACT_V1,
  type PlatformContinuationDisclosureV1,
  type PlatformContinuationPreviewRequestV1,
  type PlatformContinuationRequestV1,
  type PlatformContinuationResultV1,
  type PlatformConversationContinuationV1,
  REQUIRED_CONTINUATION_CATEGORIES,
  resolveContinuationService,
  validateContinuationDisclosure,
  validateContinuationResult,
  verifyContinuedDestination,
} from './continuation-validation.js'

export type ContinuationOutcome =
  | { readonly status: 'cancelled' }
  | { readonly status: 'unknown'; readonly destination?: CordisXPlatformSessionRef }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'destination-draft-conflict'; readonly destination: CordisXSessionProjection }
  | { readonly status: 'settings-unconfirmed'; readonly destination: CordisXSessionProjection }
  | { readonly status: 'destination-ready'; readonly destination: CordisXSessionProjection }
  | { readonly status: 'sent'; readonly destination: CordisXSessionProjection }
  | { readonly status: 'send-failed'; readonly destination: CordisXSessionProjection; readonly sendError: unknown }

function errorCodeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code
  if (error instanceof Error && error.message) return error.message
  return 'unknown'
}

/**
 * Complete an already-applied continuation: read and verify destination identity + cwd,
 * copy draft to destination Notebook without overwriting a conflicting draft,
 * clear source draft only after confirmed persistence, and optionally dispatch once.
 */
async function completeAppliedContinuation(input: {
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly sourceBook: Notebook
  readonly operationId: string
  readonly destinationRef: CordisXPlatformSessionRef
  readonly settingsStatus?: 'applied' | 'unconfirmed'
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly allowDispatch: boolean
  readonly live: () => boolean
}): Promise<ContinuationOutcome> {
  const {
    platform,
    documents,
    sourceBook,
    operationId,
    destinationRef,
    settingsStatus,
    runtimeTargets,
    allowDispatch,
    live,
  } = input
  const normalizedDest = normalizeSessionRef(destinationRef)
  await sourceBook.change(d => {
    if (d.continuation?.operationId !== operationId) throw Error('receipt.conflict')
    d.continuation.destination = normalizedDest
    if (d.continuation.phase === 'starting' || d.continuation.phase === 'unknown') {
      d.continuation.phase = 'transferring'
    }
  })

  const record = sourceBook.data.continuation
  if (!record || record.operationId !== operationId) throw Error('receipt.conflict')

  const readResult = await platform.tasks.read({ session: normalizedDest })
  if (!readResult.ok) {
    throw Error(readResult.error.code)
  }
  const destChat = readResult.value
  if (!verifyContinuedDestination(destChat, normalizedDest, record, runtimeTargets)) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.errorCode = 'continuation.destination-mismatch'
      }
    })
    throw Error('continuation.destination-mismatch')
  }

  const destBook = await Notebook.open(documents, normalizedDest)
  const destinationDraftEditVersion = destBook.currentDraftEditVersion()

  // Host has returned `state: 'applied'` and destination identity is verified: idempotently persist
  // the confirmed link on source & destination Notebooks (label enrichment + legacy Host fallback).
  const appliedLink = buildAppliedContinuationLink({ record, destChat, runtimeTargets })
  if (appliedLink) {
    await persistAppliedContinuationLink({ sourceBook, destBook, link: appliedLink })
  }

  const destHasDraft = !!(destBook.data.draft.text || destBook.data.draft.note)
  const destHasDifferentDraft = destHasDraft && !sameDraft(destBook.data.draft, record.draft)
  const destHasOutstanding = !!(
    destBook.data.receipt || destBook.data.modelChange || destBook.data.continuation || destBook.data.queue.length
  )
  if (destHasDifferentDraft || (destHasOutstanding && record.draftOwner === 'source')) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'destination-ready'
        d.continuation.destination = normalizedDest
        d.continuation.errorCode = 'existing.draft'
      }
    })
    return { status: 'destination-draft-conflict', destination: destChat }
  }

  const settingsConfirmed = !record.requestedEffort || settingsStatus === 'applied'

  if (record.draftOwner === 'source') {
    if (!destHasDraft) {
      await destBook.change(d => {
        const hasOther = (d.draft.text || d.draft.note) && !sameDraft(d.draft, record.draft)
        if (hasOther) throw Error('existing.draft')
        d.draft = record.draft
        if (!settingsConfirmed) d.creationUnverified = true
      })
    } else if (!settingsConfirmed) {
      await destBook.change(d => {
        d.creationUnverified = true
      })
    }
    await sourceBook.change(d => {
      if (d.continuation?.operationId !== operationId) throw Error('receipt.conflict')
      d.continuation.draftOwner = 'destination'
      d.continuation.phase = 'destination-ready'
      d.continuation.destination = normalizedDest
      if (!settingsConfirmed) {
        d.continuation.errorCode = 'settings.unconfirmed'
      } else {
        delete d.continuation.errorCode
      }
      if (
        !record.preserveSourceDraft && settingsConfirmed && live() && record.draftEditVersion !== undefined
        && sourceBook.currentDraftEditVersion() === record.draftEditVersion && sameDraft(d.draft, record.draft)
      ) {
        d.draft = { text: '', note: '' }
      }
    })
  } else if (!settingsConfirmed) {
    await destBook.change(d => {
      d.creationUnverified = true
    })
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'destination-ready'
        d.continuation.destination = normalizedDest
        d.continuation.errorCode = 'settings.unconfirmed'
      }
    })
  }

  if (!settingsConfirmed) {
    return { status: 'settings-unconfirmed', destination: destChat }
  }

  if (!allowDispatch || !live()) {
    return { status: 'destination-ready', destination: destChat }
  }

  if ('connectionState' in destChat && destChat.connectionState === 'resume-required') {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'send-failed'
        d.continuation.errorCode = 'resume.needed'
      }
    })
    return { status: 'send-failed', destination: destChat, sendError: Error('resume.needed') }
  }

  let dispatched = false
  try {
    await dispatch(platform, destBook, destChat, record.draft, 'send', undefined, live, destinationDraftEditVersion)
    dispatched = true
    await sourceBook.changeWithReceiptRetry(d => {
      if (d.continuation?.operationId === operationId) delete d.continuation
    })
    return { status: 'sent', destination: destChat }
  } catch (sendError) {
    const code = errorCodeOf(sendError)
    const uncertain = dispatched || code === 'receipt.result-unknown' || destBook.data.receipt?.state === 'dispatching'
    await sourceBook.changeWithReceiptRetry(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = uncertain ? 'unknown' : 'send-failed'
        d.continuation.errorCode = code
      }
    })
    if (uncertain) return { status: 'unknown', destination: normalizedDest }
    return { status: 'send-failed', destination: destChat, sendError }
  }
}

/**
 * Run one user-initiated continuation on Send: preview -> validate disclosure ->
 * persist operationId -> start once -> verify destination -> transfer draft -> dispatch once.
 * After `start()` is dispatched, only a validated closed `rejected` result with matching
 * `operationId` proves zero native side effect; any top-level error keeps the fence locked
 * in `phase: 'unknown'` for read-only `reconcile()`.
 */
export async function runConversationContinuation(input: {
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly sourceBook: Notebook
  readonly sourceChat: CordisXSessionProjection
  readonly targetModel: CordisXModelDescriptor
  readonly requestedEffort?: string
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly draft: Draft
  readonly draftEditVersion?: string
  readonly allowDispatch?: boolean
  readonly allowEmptyText?: boolean
  readonly preserveSourceDraft?: boolean
  readonly live: () => boolean
}): Promise<ContinuationOutcome> {
  const {
    platform,
    documents,
    sourceBook,
    sourceChat,
    targetModel,
    requestedEffort,
    runtimeTargets,
    draft,
    live,
  } = input

  const draftEditVersion = input.draftEditVersion ?? sourceBook.currentDraftEditVersion()
  if (input.allowEmptyText && input.allowDispatch !== false) throw Error('invalid.text')
  if (input.allowEmptyText) {
    if (draft.text.length > 24000 || draft.note.length > 4000) throw Error('invalid.text')
  } else {
    outgoing(draft)
  }

  if (
    sourceChat.state !== 'active'
    || active(sourceChat)
    || sourceChat.turns.some(turn => turn.state === 'unknown')
  ) {
    throw Error('target.busy')
  }
  if (sourceBook.data.creationUnverified) throw Error('unverified.session')
  if (
    sourceBook.data.receipt
    || sourceBook.data.modelChange
    || sourceBook.data.continuation
    || sourceBook.data.queue.length > 0
  ) {
    throw Error('outstanding')
  }

  const continuation = resolveContinuationService(platform)
  if (!continuation) {
    throw Error('target.continuation-unavailable')
  }

  if (
    requestedEffort
    && (!(targetModel.features?.includes('creation-settings/v1') ?? false)
      || !(targetModel.features?.includes(`reasoning-effort/${requestedEffort}`) ?? false))
  ) {
    throw Error('continuation.effort-unsupported')
  }

  const requestedSettings = requestedEffort
    ? {
      contract: 'cordisx.platform-creation-settings/v1' as const,
      schemaVersion: 1 as const,
      reasoningEffort: requestedEffort,
    }
    : undefined

  const workspaceCheck = checkContinuationWorkspaceCompatibility({
    sourceChat,
    targetModel,
    runtimeTargets,
  })
  if (!workspaceCheck.ok) {
    throw Error(workspaceCheck.code)
  }

  const sourceRef = normalizeSessionRef(sourceChat.ref)
  const previewResult = await continuation.preview({
    contract: CONTINUATION_PREVIEW_REQUEST_CONTRACT_V1,
    source: sourceRef,
    target: { providerId: targetModel.ref.providerId, modelId: targetModel.ref.modelId },
    mode: 'linked',
    ...(requestedSettings ? { settings: requestedSettings } : {}),
  })
  if (!previewResult.ok) {
    if (
      requestedEffort
      && (previewResult.error.code === 'invalid-request' || previewResult.error.code === 'adapter-unavailable')
    ) {
      throw Error('continuation.effort-unsupported')
    }
    throw Error(previewResult.error.code)
  }
  const validated = validateContinuationDisclosure({
    disclosure: previewResult.value,
    source: sourceRef,
    target: targetModel.ref,
    expectedTarget: workspaceCheck.expectedTarget,
    ...(requestedEffort ? { expectedEffort: requestedEffort } : {}),
  })
  if (!validated.ok) {
    throw Error(validated.code)
  }
  const disclosure = validated.disclosure
  if (!live()) return { status: 'cancelled' }

  const operationId = crypto.randomUUID()
  const record: ContinuationRecord = {
    operationId,
    phase: 'starting',
    source: sourceRef,
    sourceCwd: workspaceCheck.sourceCwd,
    sourceModelId: sourceChat.model.modelId,
    ...(workspaceCheck.sourceTarget.model.label ? { sourceModelLabel: workspaceCheck.sourceTarget.model.label } : {}),
    sourceRuntimeId: workspaceCheck.sourceTarget.runtimeId,
    sourceRuntimeLabel: workspaceCheck.sourceTarget.runtimeLabel,
    sourceServiceId: workspaceCheck.sourceTarget.serviceId,
    sourceServiceLabel: workspaceCheck.sourceTarget.serviceLabel,
    target: { providerId: targetModel.ref.providerId, modelId: targetModel.ref.modelId },
    ...(targetModel.label ? { targetModelLabel: targetModel.label } : {}),
    targetHostId: targetModel.hostId,
    destinationRuntimeId: disclosure.destination.runtimeId,
    destinationServiceId: disclosure.destination.serviceId,
    destinationRuntimeLabel: disclosure.destination.runtimeLabel,
    destinationServiceLabel: disclosure.destination.serviceLabel,
    mode: 'linked',
    historyCategories: [...REQUIRED_CONTINUATION_CATEGORIES],
    disclosureDigest: disclosure.disclosureDigest,
    ...(requestedEffort ? { requestedEffort } : {}),
    draft,
    draftEditVersion,
    ...(input.preserveSourceDraft ? { preserveSourceDraft: true } : {}),
    draftOwner: 'source',
  }

  await sourceBook.change(d => {
    if (d.creationUnverified) throw Error('unverified.session')
    if (d.receipt || d.modelChange || d.continuation || d.queue.length > 0) throw Error('outstanding')
    d.continuation = record
  })

  if (!live()) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId && d.continuation.phase === 'starting') {
        delete d.continuation
      }
    })
    return { status: 'cancelled' }
  }

  let startResult: CordisXPlatformResult<PlatformContinuationResultV1>
  try {
    startResult = await continuation.start({
      contract: CONTINUATION_REQUEST_CONTRACT_V1,
      operationId,
      source: sourceRef,
      target: { providerId: targetModel.ref.providerId, modelId: targetModel.ref.modelId },
      mode: 'linked',
      historyCategories: [...REQUIRED_CONTINUATION_CATEGORIES],
      disclosureDigest: disclosure.disclosureDigest,
      ...(requestedSettings ? { settings: requestedSettings } : {}),
    })
  } catch (error) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = errorCodeOf(error)
      }
    })
    return { status: 'unknown' }
  }

  if (!startResult.ok) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = startResult.error.code
      }
    })
    return { status: 'unknown' }
  }

  const parsed = validateContinuationResult(startResult.value, operationId)
  if (!parsed) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = 'continuation.invalid-result'
      }
    })
    return { status: 'unknown' }
  }

  if (parsed.state === 'rejected') {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) delete d.continuation
    })
    return { status: 'rejected', code: parsed.code }
  }

  if (parsed.state === 'pending' || parsed.state === 'unknown') {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === operationId) {
        d.continuation.phase = 'unknown'
        if (parsed.state === 'unknown' && parsed.destination) {
          d.continuation.destination = normalizeSessionRef(parsed.destination)
        }
      }
    })
    return {
      status: 'unknown',
      ...(parsed.state === 'unknown' && parsed.destination ? { destination: parsed.destination } : {}),
    }
  }

  return await completeAppliedContinuation({
    platform,
    documents,
    sourceBook,
    operationId,
    destinationRef: parsed.destination,
    ...(parsed.settingsStatus ? { settingsStatus: parsed.settingsStatus } : {}),
    runtimeTargets,
    allowDispatch: input.allowDispatch !== false,
    live,
  })
}

/**
 * Read-only reconciliation for an interrupted/unknown/reloaded continuation.
 * Never retries `start()` and never dispatches a business message automatically.
 */
export async function reconcileConversationContinuation(input: {
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly sourceBook: Notebook
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly live: () => boolean
}): Promise<ContinuationOutcome | undefined> {
  const { platform, documents, sourceBook, runtimeTargets, live } = input
  const existing = sourceBook.data.continuation
  if (!existing) return undefined

  if (existing.phase === 'transferring' && existing.destination) {
    return await completeAppliedContinuation({
      platform,
      documents,
      sourceBook,
      operationId: existing.operationId,
      destinationRef: existing.destination,
      runtimeTargets,
      allowDispatch: false,
      live,
    })
  }
  if (existing.phase === 'destination-ready' || existing.phase === 'send-failed') {
    return undefined
  }

  const continuation = resolveContinuationService(platform)
  if (!continuation) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === existing.operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = 'target.continuation-unavailable'
      }
    })
    return { status: 'unknown' }
  }

  let reconcileResult: CordisXPlatformResult<PlatformContinuationResultV1>
  try {
    reconcileResult = await continuation.reconcile({ operationId: existing.operationId })
  } catch (error) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === existing.operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = errorCodeOf(error)
      }
    })
    return { status: 'unknown' }
  }

  if (!reconcileResult.ok) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === existing.operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = reconcileResult.error.code
      }
    })
    return { status: 'unknown' }
  }

  const parsed = validateContinuationResult(reconcileResult.value, existing.operationId)
  if (!parsed) {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === existing.operationId) {
        d.continuation.phase = 'unknown'
        d.continuation.errorCode = 'continuation.invalid-result'
      }
    })
    return { status: 'unknown' }
  }

  if (parsed.state === 'rejected') {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === existing.operationId) delete d.continuation
    })
    return { status: 'rejected', code: parsed.code }
  }

  if (parsed.state === 'pending' || parsed.state === 'unknown') {
    await sourceBook.change(d => {
      if (d.continuation?.operationId === existing.operationId) {
        d.continuation.phase = 'unknown'
        if (parsed.state === 'unknown' && parsed.destination) {
          d.continuation.destination = normalizeSessionRef(parsed.destination)
        }
      }
    })
    return {
      status: 'unknown',
      ...(parsed.state === 'unknown' && parsed.destination ? { destination: parsed.destination } : {}),
    }
  }

  return await completeAppliedContinuation({
    platform,
    documents,
    sourceBook,
    operationId: existing.operationId,
    destinationRef: parsed.destination,
    ...(parsed.settingsStatus ? { settingsStatus: parsed.settingsStatus } : {}),
    runtimeTargets,
    allowDispatch: false,
    live,
  })
}

export function releaseContinuationRecord(book: Notebook, operationId: string): Promise<void> {
  return book.change(d => {
    if (d.continuation?.operationId === operationId) delete d.continuation
  })
}
