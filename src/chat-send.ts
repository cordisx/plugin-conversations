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
  evaluateStagedFilesForSteer,
  formatTurnMessageWithFiles,
  type StagedTurnFile,
} from './composer-attachments.js'
import { releaseContinuationRecord, resolveContinuationService, runConversationContinuation } from './continuation.js'
import { runConversationContinuationWithFiles } from './continuation-files.js'
import { dispatchFilesWithReceipt, dispatchSteerFilesWithReceipt } from './file-receipt.js'
import { type Copy, diagnostic } from './locales.js'
import { applyIdleModelChange } from './model-change.js'
import { prepareSendTarget } from './prepare-send-target.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, dispatch, type Draft, type Notebook, observe, outgoing, type Ref, same, sameDraft } from './session.js'
import type { CordisXStagedAttachment } from './staged-attachments.js'
import { planTarget, type TargetSelection } from './target-selection.js'
import { composeOutgoingDraftWithFileReferences, type HostFileReferencePayload } from './workspace-mentions.js'

export type AdaptedSendMode = {
  readonly mode: 'send' | 'steer' | 'queue'
  readonly turnId?: string
  readonly baselineUserItemIds?: readonly string[]
}

export type SendSessionWithFilesOutcome =
  | {
    readonly status: 'accepted'
    readonly turnId: string
    readonly inputId?: string
    readonly persistedAccepted: boolean
    readonly postAcceptWarning?: string
    readonly destination?: CordisXSessionProjection
    readonly destinationDraftEditVersion?: string
  }
  | {
    readonly status: 'send-failed'
    readonly destination: CordisXSessionProjection
    readonly code: string
    readonly fileSendStatus: 'rejected' | 'unknown'
  }
  | {
    readonly status: 'destination-ready'
    readonly destination: CordisXSessionProjection
    readonly code: 'continuation.destination-ready'
  }
  | {
    readonly status: 'destination-draft-conflict'
    readonly destination: CordisXSessionProjection
    readonly code: 'continuation.destination-draft-conflict'
  }
  | {
    readonly status: 'settings-unconfirmed'
    readonly destination: CordisXSessionProjection
    readonly code: 'continuation.settings-unconfirmed'
  }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'unknown'; readonly code: string; readonly destination?: CordisXPlatformSessionRef }
  | { readonly status: 'cancelled' }

async function resumeIfRequired(input: {
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly chat: CordisXSessionProjection
  readonly caps: readonly string[]
  readonly read: () => Promise<CordisXSessionProjection>
}): Promise<CordisXSessionProjection> {
  const { platform, target, chat, caps, read } = input
  if (!('connectionState' in chat) || chat.connectionState !== 'resume-required') return chat
  if (!caps.includes('tasks.control')) throw Error('resume.needed')
  const resumed = await platform.tasks.control({ action: 'continue', session: target })
  if (!resumed.ok) throw Error(resumed.error.code)
  if (resumed.value.action !== 'continue' || !same(resumed.value.session.ref, target)) throw Error('wrong.ref')
  const updated = await read()
  if ('connectionState' in updated && updated.connectionState === 'resume-required') throw Error('resume.needed')
  return updated
}

function isSameSessionModel(
  model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>,
  chat: Pick<CordisXSessionProjection, 'hostId' | 'model'>,
): boolean {
  return model.hostId === chat.hostId
    && model.ref.providerId === chat.model.providerId
    && model.ref.modelId === chat.model.modelId
}

/**
 * Apply any pending same-connection reasoning effort or model configuration once a running turn finishes
 * and a queued message is ready to dispatch on the now-idle session.
 */
export async function prepareQueuedSendTarget(input: {
  readonly platform: CordisXPlatform
  readonly book: Notebook
  readonly target: Ref
  readonly chat: CordisXSessionProjection
  readonly draft: Draft
  readonly models: readonly CordisXModelDescriptor[]
  readonly resolveLatestForSend: (chat: CordisXSessionProjection) => {
    readonly latestAppliedEffort?: string
    readonly activeChoice: TargetSelection
  }
  readonly recordConfirmedIdleChange: (
    model: CordisXModelDescriptor,
    effort: string | undefined,
    chat: CordisXSessionProjection,
  ) => void
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
}): Promise<CordisXSessionProjection> {
  const { platform, book, target, chat, draft, models, resolveLatestForSend, recordConfirmedIdleChange, read, live } =
    input
  const caps = platform.status().supportedCapabilities
  const { latestAppliedEffort, activeChoice } = resolveLatestForSend(chat)
  return await prepareSendTarget({
    chat,
    selection: activeChoice,
    models,
    canControl: caps.includes('tasks.control'),
    appliedEffort: latestAppliedEffort,
    configure: async (model, effort) => {
      if (book.data.receipt || book.data.modelChange || book.data.continuation) throw Error('outstanding')
      const activeChat = await resumeIfRequired({ platform, target, chat, caps, read })
      if (!live()) throw Error('changed')
      await applyIdleModelChange({
        platform,
        book,
        draft,
        chat: activeChat,
        targetModelId: model.ref.modelId,
        effort: effort ?? '',
        read,
        live,
        allowQueued: true,
      })
      if (live()) recordConfirmedIdleChange(model, effort, activeChat)
      return await read()
    },
  })
}

export function createQueuedSendPreparer(input: {
  readonly platform: CordisXPlatform
  readonly book: Notebook | undefined
  readonly target: Ref
  readonly models: readonly CordisXModelDescriptor[]
  readonly targetState: {
    readonly resolveLatestForSend: (chat: CordisXSessionProjection) => {
      readonly latestAppliedEffort?: string
      readonly activeChoice: TargetSelection
    }
    readonly recordConfirmedIdleChange: (
      model: CordisXModelDescriptor,
      effort: string | undefined,
      chat: CordisXSessionProjection,
    ) => void
  }
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
}): (chat: CordisXSessionProjection, draft: Draft) => Promise<CordisXSessionProjection> {
  return (chat, draft) =>
    input.book
      ? prepareQueuedSendTarget({
        platform: input.platform,
        book: input.book,
        target: input.target,
        chat,
        draft,
        models: input.models,
        resolveLatestForSend: input.targetState.resolveLatestForSend,
        recordConfirmedIdleChange: input.targetState.recordConfirmedIdleChange,
        read: input.read,
        live: input.live,
      })
      : Promise.resolve(chat)
}

async function configureIdleTargetModel(input: {
  readonly platform: CordisXPlatform
  readonly book: Notebook
  readonly target: Ref
  readonly source: Draft
  readonly stagedAttachments?: readonly CordisXStagedAttachment[]
  readonly mode: 'send' | 'steer' | 'queue'
  readonly chat: CordisXSessionProjection
  readonly model: CordisXModelDescriptor
  readonly effort: string | undefined
  readonly caps: readonly string[]
  readonly read: () => Promise<CordisXSessionProjection>
  readonly recordConfirmedIdleChange: (
    model: CordisXModelDescriptor,
    effort: string | undefined,
    chat: CordisXSessionProjection,
  ) => void
  readonly live: () => boolean
}): Promise<CordisXSessionProjection> {
  const {
    platform,
    book,
    target,
    source,
    stagedAttachments,
    mode,
    chat,
    model,
    effort,
    caps,
    read,
    recordConfirmedIdleChange,
    live,
  } = input
  if (
    mode !== 'send' || book.data.receipt || book.data.queue.length || book.data.modelChange || book.data.continuation
  ) {
    throw Error('outstanding')
  }
  const activeChat = await resumeIfRequired({ platform, target, chat, caps, read })
  if (!live()) throw Error('changed')
  await applyIdleModelChange({
    platform,
    book,
    draft: source,
    chat: activeChat,
    targetModelId: model.ref.modelId,
    effort: effort ?? '',
    read,
    live,
  })
  if (live()) recordConfirmedIdleChange(model, effort, activeChat)
  return await read()
}

/**
 * Orchestrate an idle `submitWithFiles` or running-turn `steerWithFiles` on an existing session:
 * - Never downgrades to text-only `turns.submit` / `turns.control`, never queues with files, never migrates across runtimes.
 * - Saves only text/note draft to durable `Notebook` (never base64 bytes).
 * - Confirms target model, exact `expectedModelId` (and exact active `expectedTurnId` for steer) before one single-shot dispatch.
 */
export async function sendSessionWithFiles(input: {
  readonly platform: CordisXPlatform
  readonly documents?: Context['documents']
  readonly book: Notebook
  readonly target: Ref
  readonly source: Draft
  readonly files: readonly StagedTurnFile[]
  readonly mode: 'send' | 'steer' | 'queue'
  readonly expectedTurnId?: string
  readonly persistDraftBeforeSend?: boolean
  readonly canSteerTurn?: boolean
  readonly runningSubmitDefault?: 'steer' | 'queue'
  readonly onModeAdapted?: (adapted: AdaptedSendMode) => void
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly resolveLatestForSend: (chat: CordisXSessionProjection) => {
    readonly latestAppliedEffort?: string
    readonly activeChoice: TargetSelection
  }
  readonly recordConfirmedIdleChange: (
    model: CordisXModelDescriptor,
    effort: string | undefined,
    chat: CordisXSessionProjection,
  ) => void
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
}): Promise<SendSessionWithFilesOutcome> {
  const {
    platform,
    documents,
    book,
    target,
    source,
    files,
    mode,
    expectedTurnId,
    persistDraftBeforeSend = true,
    canSteerTurn,
    runningSubmitDefault,
    onModeAdapted,
    models,
    runtimeTargets,
    resolveLatestForSend,
    recordConfirmedIdleChange,
    read,
    live,
  } = input

  if (mode === 'queue') return { status: 'rejected', code: 'attach.block.running' }

  const message = formatTurnMessageWithFiles(source)
  if (persistDraftBeforeSend) await book.saveDraft(source, 'system')
  let c = await read()
  if (!live()) return { status: 'cancelled' }

  const status = platform.status()
  const caps = status.supportedCapabilities
  const { latestAppliedEffort, activeChoice } = resolveLatestForSend(c)
  const plan = planTarget(c, activeChoice, models, caps.includes('tasks.control'), latestAppliedEffort)

  if (plan.kind === 'unavailable') {
    return { status: 'rejected', code: 'target.unavailable' }
  }
  let effectiveMode: 'send' | 'steer' | 'queue' = mode
  let effectiveExpectedTurnId = expectedTurnId
  const initialRunningTurn = active(c)
  if (effectiveMode === 'steer' && !initialRunningTurn && onModeAdapted !== undefined) {
    effectiveMode = 'send'
    effectiveExpectedTurnId = undefined
    onModeAdapted({ mode: 'send' })
  } else if (
    effectiveMode === 'send'
    && initialRunningTurn
    && plan.kind !== 'continuation'
    && !(plan.kind === 'configure' && !isSameSessionModel(plan.model, c))
    && canSteerTurn
    && runningSubmitDefault !== 'queue'
  ) {
    const currentModel = models.find(
      m => m.ref.providerId === c.model.providerId && m.ref.modelId === c.model.modelId && m.hostId === c.hostId,
    )
    const steerCheck = evaluateStagedFilesForSteer({
      platform,
      supportedCapabilities: caps,
      platformMode: status.mode,
      model: currentModel,
      files,
      activeTurnId: initialRunningTurn.id,
      continuationPending: false,
      targetChangePending: false,
    })
    if (steerCheck.allowed) {
      effectiveMode = 'steer'
      effectiveExpectedTurnId = initialRunningTurn.id
      onModeAdapted?.({
        mode: 'steer',
        turnId: initialRunningTurn.id,
        baselineUserItemIds: initialRunningTurn.items.filter(i => i.kind === 'user-message').map(i => i.id),
      })
    }
  }
  if (plan.kind === 'continuation') {
    if (effectiveMode !== 'send' || !documents || !runtimeTargets?.length || !resolveContinuationService(platform)) {
      return { status: 'rejected', code: 'attach.block.continuation' }
    }
    const cont = await runConversationContinuationWithFiles({
      platform,
      documents,
      sourceBook: book,
      sourceChat: c,
      targetModel: plan.model,
      ...(plan.effort ? { requestedEffort: plan.effort } : {}),
      runtimeTargets,
      draft: source,
      files,
      live,
    })
    if (cont.status === 'destination-ready') {
      return { status: 'destination-ready', destination: cont.destination, code: 'continuation.destination-ready' }
    }
    if (cont.status === 'destination-draft-conflict') {
      return {
        status: 'destination-draft-conflict',
        destination: cont.destination,
        code: 'continuation.destination-draft-conflict',
      }
    }
    if (cont.status === 'settings-unconfirmed') {
      return {
        status: 'settings-unconfirmed',
        destination: cont.destination,
        code: 'continuation.settings-unconfirmed',
      }
    }
    if (cont.status === 'unknown') {
      return {
        status: 'unknown',
        code: 'continuation.unknown',
        ...(cont.destination ? { destination: cont.destination } : {}),
      }
    }
    return cont
  }

  if (effectiveMode === 'steer') {
    const runningTurn = active(c)
    if (!runningTurn) return { status: 'rejected', code: 'turn.ended' }
    if (effectiveExpectedTurnId && runningTurn.id !== effectiveExpectedTurnId) {
      return { status: 'rejected', code: 'chat.changed' }
    }
    if (plan.kind === 'configure' && !isSameSessionModel(plan.model, c)) {
      return { status: 'rejected', code: 'target.busy' }
    }
    const currentModel = models.find(
      m => m.ref.providerId === c.model.providerId && m.ref.modelId === c.model.modelId && m.hostId === c.hostId,
    )
    const steerCheck = evaluateStagedFilesForSteer({
      platform,
      supportedCapabilities: caps,
      platformMode: status.mode,
      model: currentModel,
      files,
      activeTurnId: runningTurn.id,
      continuationPending: false,
      targetChangePending: false,
    })
    if (!steerCheck.allowed) {
      return { status: 'rejected', code: blockReasonToDiagnosticCode(steerCheck.blockReason) }
    }
    const outcome = await dispatchSteerFilesWithReceipt({
      platform,
      book,
      chat: c,
      expectedTurnId: runningTurn.id,
      expectedModelId: c.model.modelId,
      draft: source,
      message,
      files,
      live,
    })
    if (outcome.status === 'accepted') {
      if (live()) {
        try {
          const updated = await read()
          if (live()) await observe(book, updated)
        } catch {
          // Post-acceptance readback failure must never downgrade an accepted steer to rejected/retryable.
        }
      }
      return outcome
    }
    return outcome
  }

  const targetModel = plan.kind === 'configure'
    ? plan.model
    : models.find(
      m => m.ref.providerId === c.model.providerId && m.ref.modelId === c.model.modelId && m.hostId === c.hostId,
    )

  const check = evaluateStagedFilesForSend({
    platform,
    supportedCapabilities: caps,
    platformMode: status.mode,
    model: targetModel,
    files,
    running: !!active(c),
    continuationPending: false,
  })
  if (!check.allowed) {
    return { status: 'rejected', code: blockReasonToDiagnosticCode(check.blockReason) }
  }

  c = await prepareSendTarget({
    chat: c,
    selection: activeChoice,
    models,
    canControl: caps.includes('tasks.control'),
    appliedEffort: latestAppliedEffort,
    configure: (model, effort) =>
      configureIdleTargetModel({
        platform,
        book,
        target,
        source,
        mode: 'send',
        chat: c,
        model,
        effort,
        caps,
        read,
        recordConfirmedIdleChange,
        live,
      }),
  })
  c = await resumeIfRequired({ platform, target, chat: c, caps, read })
  if (!live()) return { status: 'cancelled' }

  if (c.state !== 'active' || active(c) !== undefined || c.turns.some(turn => turn.state === 'unknown')) {
    return { status: 'rejected', code: 'chat.changed' }
  }
  if (targetModel && c.model.modelId !== targetModel.ref.modelId) {
    return { status: 'rejected', code: 'wrong.model' }
  }

  const outcome = await dispatchFilesWithReceipt({
    platform,
    book,
    chat: c,
    expectedModelId: c.model.modelId,
    draft: source,
    message,
    files,
    live,
  })

  if (outcome.status === 'accepted') {
    if (live()) {
      try {
        const updated = await read()
        if (live()) await observe(book, updated)
      } catch {
        // Post-acceptance readback failure must never downgrade an accepted submission to rejected/retryable.
      }
    }
    return outcome
  }
  return outcome
}

/** Orchestrate a standard text turn (continuation, idle model configure, queue, steer, or submit). */
export async function sendSessionTextTurn(input: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents: Context['documents']
  readonly book: Notebook
  readonly target: Ref
  readonly source: Draft
  readonly stagedAttachments?: readonly CordisXStagedAttachment[]
  readonly fileReferences?: readonly HostFileReferencePayload[]
  readonly mode: 'send' | 'steer' | 'queue'
  readonly persistDraftBeforeSend?: boolean
  readonly canSteerTurn?: boolean
  readonly runningSubmitDefault?: 'steer' | 'queue'
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly resolveLatestForSend: (chat: CordisXSessionProjection) => {
    readonly latestAppliedEffort?: string
    readonly activeChoice: TargetSelection
  }
  readonly recordConfirmedIdleChange: (
    model: CordisXModelDescriptor,
    effort: string | undefined,
    chat: CordisXSessionProjection,
  ) => void
  readonly clearPendingAfterContinuation: () => void
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
  readonly onDraftSync: (draft: Draft) => void
  readonly onModeAdapted?: (adapted: AdaptedSendMode) => void
  readonly onDispatchStart?: () => void
  readonly onSubmitted?: () => void
  readonly onError: (message: string) => void
  readonly onContinuedSession?: (destination: CordisXSessionProjection, notice?: string) => void
}): Promise<void> {
  const {
    t,
    platform,
    documents,
    book,
    target,
    source,
    stagedAttachments,
    fileReferences,
    mode,
    persistDraftBeforeSend = true,
    canSteerTurn,
    runningSubmitDefault,
    models,
    runtimeTargets,
    resolveLatestForSend,
    recordConfirmedIdleChange,
    clearPendingAfterContinuation,
    read,
    live,
    onDraftSync,
    onModeAdapted,
    onDispatchStart,
    onSubmitted,
    onError,
    onContinuedSession,
  } = input

  const draftEditVersion = book.currentDraftEditVersion()
  const hasStaged = !!stagedAttachments && stagedAttachments.length > 0
  const hasFileRefs = Boolean(fileReferences && fileReferences.length > 0)
  if (hasStaged) {
    if (mode === 'queue') throw Error('attach.block.running')
    formatTurnMessageWithFiles(source)
  } else {
    outgoing(source, { allowEmptyText: hasFileRefs })
  }
  if (persistDraftBeforeSend) await book.saveDraft(source, 'system')
  let c = await read()
  if (!live()) return

  const caps = platform.status().supportedCapabilities
  const { latestAppliedEffort, activeChoice } = resolveLatestForSend(c)
  const plan = planTarget(c, activeChoice, models, caps.includes('tasks.control'), latestAppliedEffort)
  let effectiveMode: 'send' | 'steer' | 'queue' = mode
  const initialRunningTurn = active(c)
  const hasModelMismatch = plan.kind === 'configure' && !isSameSessionModel(plan.model, c)
  if (effectiveMode === 'steer' && !initialRunningTurn) {
    effectiveMode = 'send'
    onModeAdapted?.({ mode: 'send' })
  } else if (
    effectiveMode === 'send'
    && initialRunningTurn
    && plan.kind !== 'continuation'
    && plan.kind !== 'unavailable'
    && !hasModelMismatch
  ) {
    if (canSteerTurn && runningSubmitDefault !== 'queue' && caps.includes('turns.control')) {
      effectiveMode = 'steer'
      onModeAdapted?.({
        mode: 'steer',
        turnId: initialRunningTurn.id,
        baselineUserItemIds: initialRunningTurn.items.filter(i => i.kind === 'user-message').map(i => i.id),
      })
    } else if (!hasStaged && caps.includes('turns.submit') && runningSubmitDefault === 'queue') {
      effectiveMode = 'queue'
      onModeAdapted?.({ mode: 'queue' })
    }
  }
  if (plan.kind === 'continuation') {
    if (effectiveMode !== 'send') throw Error('target.busy')
    const contDraft = hasFileRefs
      ? (() => {
        const folded = composeOutgoingDraftWithFileReferences({
          draft: source,
          references: fileReferences!,
          structuredSupported: false,
        })
        if (!folded.ok) throw Error('invalid.text')
        return folded.source
      })()
      : source
    const outcome = await runConversationContinuation({
      platform,
      documents,
      sourceBook: book,
      sourceChat: c,
      targetModel: plan.model,
      requestedEffort: plan.effort,
      runtimeTargets,
      draft: contDraft,
      draftEditVersion,
      live,
    })
    if (!live()) return
    if (book.currentDraftEditVersion() === draftEditVersion) onDraftSync(book.data.draft)
    if (outcome.status === 'rejected') {
      onError(`${t('continuation.rejected')} (${outcome.code})`)
      return
    }
    if (outcome.status === 'unknown') {
      onError(t('continuation.unknown'))
      return
    }
    if (outcome.status === 'destination-draft-conflict') {
      onError(t('continuation.destination-draft-conflict'))
      return
    }
    if (outcome.status === 'settings-unconfirmed') {
      onError(t('continuation.settings-unconfirmed'))
      return
    }
    if (outcome.status === 'destination-ready') {
      onError(t('continuation.ready'))
      return
    }
    if (outcome.status === 'sent') {
      if (book.currentDraftEditVersion() === draftEditVersion) onSubmitted?.()
      clearPendingAfterContinuation()
      onContinuedSession?.(outcome.destination)
      return
    }
    if (outcome.status === 'send-failed') {
      const detail = diagnostic(outcome.sendError, t)
      const notice = `${t('continuation.send-failed')} (${detail})`
      if (onContinuedSession) {
        const opId = book.data.continuation?.operationId
        if (opId) await releaseContinuationRecord(book, opId)
        onContinuedSession(outcome.destination, notice)
      } else {
        onError(notice)
      }
      return
    }
    return
  }

  if (effectiveMode === 'send') {
    c = await prepareSendTarget({
      chat: c,
      selection: activeChoice,
      models,
      canControl: caps.includes('tasks.control'),
      appliedEffort: latestAppliedEffort,
      configure: (model, effort) =>
        configureIdleTargetModel({
          platform,
          book,
          target,
          source,
          mode: 'send',
          chat: c,
          model,
          effort,
          caps,
          read,
          recordConfirmedIdleChange,
          live,
        }),
    })
    c = await resumeIfRequired({ platform, target, chat: c, caps, read })
    if (!live()) return
    const postResumeTurn = active(c)
    if (
      postResumeTurn
      && canSteerTurn
      && runningSubmitDefault !== 'queue'
      && caps.includes('turns.control')
      && !(plan.kind === 'configure' && !isSameSessionModel(plan.model, c))
    ) {
      effectiveMode = 'steer'
      onModeAdapted?.({
        mode: 'steer',
        turnId: postResumeTurn.id,
        baselineUserItemIds: postResumeTurn.items.filter(i => i.kind === 'user-message').map(i => i.id),
      })
    }
  } else {
    if (plan.kind === 'unavailable') throw Error('target.unavailable')
    if (effectiveMode === 'steer' && plan.kind === 'configure' && !isSameSessionModel(plan.model, c)) {
      throw Error('target.busy')
    }
  }
  if (!live()) return
  if (effectiveMode === 'queue') {
    const turn = active(c)
    if (!turn) throw Error('turn.ended')
    const queuedDraft = hasFileRefs
      ? (() => {
        const folded = composeOutgoingDraftWithFileReferences({
          draft: source,
          references: fileReferences!,
          structuredSupported: false,
        })
        if (!folded.ok) throw Error('invalid.text')
        return folded.source
      })()
      : source
    await book.change(d => {
      if (d.queue.length >= 8) throw Error('queue.full')
      d.queue.push({ id: crypto.randomUUID(), draft: queuedDraft, after: turn.id })
      if (live() && book.currentDraftEditVersion() === draftEditVersion && sameDraft(d.draft, source)) {
        d.draft = { text: '', note: '' }
      }
    })
    if (book.currentDraftEditVersion() === draftEditVersion) onSubmitted?.()
  } else {
    onDispatchStart?.()
    await dispatch(
      platform,
      book,
      c,
      source,
      effectiveMode,
      undefined,
      live,
      draftEditVersion,
      hasStaged ? stagedAttachments : undefined,
      hasFileRefs ? fileReferences : undefined,
    )
    onSubmitted?.()
  }
  if (live()) {
    if (book.currentDraftEditVersion() === draftEditVersion) onDraftSync(book.data.draft)
    const updated = await read()
    await observe(book, updated)
  }
}
