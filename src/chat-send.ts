import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import {
  blockReasonToDiagnosticCode,
  evaluateStagedFilesForSend,
  evaluateStagedFilesForSteer,
  formatTurnMessageWithFiles,
  type StagedTurnFile,
} from './composer-attachments.js'
import { releaseContinuationRecord, runConversationContinuation } from './continuation.js'
import { dispatchFilesWithReceipt, dispatchSteerFilesWithReceipt } from './file-receipt.js'
import { type Copy, diagnostic } from './locales.js'
import { applyIdleModelChange } from './model-change.js'
import { prepareSendTarget } from './prepare-send-target.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, dispatch, type Draft, type Notebook, observe, outgoing, type Ref, same } from './session.js'
import { planTarget, type TargetSelection } from './target-selection.js'

export type SendSessionWithFilesOutcome =
  | {
    readonly status: 'accepted'
    readonly turnId: string
    readonly inputId?: string
    readonly persistedAccepted: boolean
    readonly postAcceptWarning?: string
  }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'unknown'; readonly code: string }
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

async function configureIdleTargetModel(input: {
  readonly platform: CordisXPlatform
  readonly book: Notebook
  readonly target: Ref
  readonly source: Draft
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
  readonly book: Notebook
  readonly target: Ref
  readonly source: Draft
  readonly files: readonly StagedTurnFile[]
  readonly mode: 'send' | 'steer' | 'queue'
  readonly expectedTurnId?: string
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
}): Promise<SendSessionWithFilesOutcome> {
  const {
    platform,
    book,
    target,
    source,
    files,
    mode,
    expectedTurnId,
    models,
    resolveLatestForSend,
    recordConfirmedIdleChange,
    read,
    live,
  } = input

  if (mode === 'queue') return { status: 'rejected', code: 'attach.block.running' }

  const message = formatTurnMessageWithFiles(source)
  await book.saveDraft(source)
  let c = await read()
  if (!live()) return { status: 'cancelled' }

  const status = platform.status()
  const caps = status.supportedCapabilities
  const { latestAppliedEffort, activeChoice } = resolveLatestForSend(c)
  const plan = planTarget(c, activeChoice, models, caps.includes('tasks.control'), latestAppliedEffort)

  if (plan.kind === 'unavailable') {
    return { status: 'rejected', code: 'target.unavailable' }
  }
  if (plan.kind === 'continuation') {
    return { status: 'rejected', code: 'attach.block.continuation' }
  }

  if (mode === 'steer') {
    const runningTurn = active(c)
    if (!runningTurn) return { status: 'rejected', code: 'turn.ended' }
    if (expectedTurnId && runningTurn.id !== expectedTurnId) {
      return { status: 'rejected', code: 'chat.changed' }
    }
    if (plan.kind === 'configure') {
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
        mode,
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
  readonly mode: 'send' | 'steer' | 'queue'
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
    mode,
    models,
    runtimeTargets,
    resolveLatestForSend,
    recordConfirmedIdleChange,
    clearPendingAfterContinuation,
    read,
    live,
    onDraftSync,
    onSubmitted,
    onError,
    onContinuedSession,
  } = input

  outgoing(source)
  await book.saveDraft(source)
  let c = await read()
  if (!live()) return

  const caps = platform.status().supportedCapabilities
  const { latestAppliedEffort, activeChoice } = resolveLatestForSend(c)
  const plan = planTarget(c, activeChoice, models, caps.includes('tasks.control'), latestAppliedEffort)
  if (plan.kind === 'continuation') {
    if (mode !== 'send') throw Error('target.busy')
    const outcome = await runConversationContinuation({
      platform,
      documents,
      sourceBook: book,
      sourceChat: c,
      targetModel: plan.model,
      requestedEffort: plan.effort,
      runtimeTargets,
      draft: source,
      live,
    })
    if (!live()) return
    onDraftSync(book.data.draft)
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
    if (outcome.status === 'sent') {
      onSubmitted?.()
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
        mode,
        chat: c,
        model,
        effort,
        caps,
        read,
        recordConfirmedIdleChange,
        live,
      }),
  })
  if (mode === 'send') c = await resumeIfRequired({ platform, target, chat: c, caps, read })
  if (!live()) return
  if (mode === 'queue') {
    const turn = active(c)
    if (!turn) throw Error('turn.ended')
    await book.change(d => {
      if (d.queue.length >= 8) throw Error('queue.full')
      d.queue.push({ id: crypto.randomUUID(), draft: source, after: turn.id })
      d.draft = { text: '', note: '' }
    })
    onSubmitted?.()
  } else {
    await dispatch(platform, book, c, source, mode, undefined, live)
    onSubmitted?.()
  }
  if (live()) {
    onDraftSync(book.data.draft)
    const updated = await read()
    await observe(book, updated)
  }
}
