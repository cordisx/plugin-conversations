import type {
  CordisXPlatform,
  CordisXPlatformResult,
  CordisXSessionProjection,
  CordisXTurnStart,
} from 'cordisx/contracts'
import {
  buildSubmitWithFilesPayload,
  hasCallableSubmitWithFiles,
  isDefiniteTurnFilesRejection,
  type PlatformTurnsWithFilesCompat,
  type StagedTurnFile,
  type SubmitWithFilesInput,
} from './composer-attachments.js'
import { active, type Draft, normalizeSessionRef, type Notebook, same, sameDraft } from './session.js'

export type DispatchFilesWithReceiptOutcome =
  | {
    readonly status: 'accepted'
    readonly turnId: string
    readonly persistedAccepted: boolean
    readonly postAcceptWarning?: string
  }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'unknown'; readonly code: string }
  | { readonly status: 'cancelled' }

/**
 * Durable-receipt file submission bound to one exact session, model, and verifiable `turnId`:
 * 1. Persists a minimal pending receipt (`withFiles: true`, exact `session`, `fileCount`, empty `draft` —
 *    zero message text, zero base64 bytes, zero filenames) BEFORE invoking `turns.submitWithFiles`.
 * 2. Dispatches `submitWithFiles` at most once (never auto-retrying or downgrading to text-only `turns.submit`).
 * 3. Clears the pending receipt ONLY when non-execution is proven (pre-dispatch cancellation or definite rejection).
 * 4. Once Host accepts a verifiable `turnId`, NEVER downgrades the result to `rejected` even if subsequent local
 *    `Notebook` persistence or readback throws, and preserves any newer draft text typed concurrently by the user.
 */
export async function dispatchFilesWithReceipt(input: {
  readonly platform: Pick<CordisXPlatform, 'status' | 'turns'>
  readonly book: Notebook
  readonly chat: CordisXSessionProjection
  readonly expectedModelId: string
  readonly draft: Draft
  readonly message: string
  readonly files: readonly StagedTurnFile[]
  readonly live?: () => boolean
}): Promise<DispatchFilesWithReceiptOutcome> {
  const { platform, book, chat, expectedModelId, draft, message, files, live = () => true } = input

  const status = platform.status()
  if (status.mode !== 'read-write') return { status: 'rejected', code: 'adapter-read-only' }
  if (!status.supportedCapabilities.includes('turns.submit')) {
    return { status: 'rejected', code: 'permission-denied' }
  }
  if (!hasCallableSubmitWithFiles(platform)) {
    return { status: 'rejected', code: 'adapter-unavailable' }
  }
  if (chat.state !== 'active' || active(chat) !== undefined || chat.turns.some(turn => turn.state === 'unknown')) {
    return { status: 'rejected', code: 'chat.changed' }
  }
  if (!expectedModelId || chat.model.modelId !== expectedModelId) {
    return { status: 'rejected', code: 'wrong.model' }
  }

  let payload: SubmitWithFilesInput
  try {
    payload = buildSubmitWithFilesPayload({ session: chat.ref, expectedModelId, message, files })
  } catch (err) {
    return { status: 'rejected', code: err instanceof Error && err.message ? err.message : 'invalid-request' }
  }

  const id = crypto.randomUUID()
  const exactRef = normalizeSessionRef(chat.ref)
  try {
    await book.change(d => {
      if (d.creationUnverified) throw Error('unverified.session')
      if (d.receipt || d.modelChange || d.continuation || d.queue.length) throw Error('outstanding')
      d.receipt = {
        id,
        draft: { text: '', note: '' },
        state: 'dispatching',
        action: 'send',
        turn: '',
        withFiles: true,
        session: exactRef,
        fileCount: files.length,
      }
    })
  } catch (err) {
    return { status: 'rejected', code: err instanceof Error && err.message ? err.message : 'conflict' }
  }

  if (!live()) {
    try {
      await book.change(d => {
        if (d.receipt?.id === id && d.receipt.state === 'dispatching') d.receipt = null
      })
    } catch {
      return { status: 'unknown', code: 'conflict' }
    }
    return { status: 'cancelled' }
  }

  const turnsCompat = platform.turns as PlatformTurnsWithFilesCompat
  let result: CordisXPlatformResult<CordisXTurnStart>
  try {
    result = await turnsCompat.submitWithFiles!(payload)
  } catch (err) {
    // Outcome is unknown after dispatch; keep durable dispatching receipt locked (never auto-retry).
    const code = err instanceof Error && err.message.trim() ? err.message.trim() : 'unknown'
    return { status: 'unknown', code }
  }

  if (!result.ok) {
    const code = result.error.code || 'unknown'
    if (isDefiniteTurnFilesRejection(code)) {
      try {
        await book.change(d => {
          if (d.receipt?.id === id && d.receipt.state === 'dispatching') d.receipt = null
        })
      } catch {
        // Fail closed: keep the pending receipt if clearing storage conflicted.
        return { status: 'unknown', code }
      }
      return { status: 'rejected', code }
    }
    return { status: 'unknown', code }
  }

  if (
    !same(result.value.session, exactRef)
    || typeof result.value.turnId !== 'string'
    || result.value.turnId.trim().length === 0
  ) {
    return { status: 'unknown', code: 'wrong.receipt' }
  }

  // Point of no return: Host accepted `turnId`. Never downgrade to `rejected` on local storage errors.
  const turnId = result.value.turnId
  let persistedAccepted = false
  let postAcceptWarning: string | undefined
  try {
    await book.change(d => {
      if (d.receipt?.id !== id) throw Error('receipt.conflict')
      d.receipt = { ...d.receipt, state: 'accepted', turn: turnId }
      if (sameDraft(d.draft, draft)) {
        d.draft = { text: '', note: '' }
      }
    })
    persistedAccepted = true
  } catch (err) {
    postAcceptWarning = err instanceof Error && err.message.trim() ? err.message.trim() : 'conflict'
  }

  return {
    status: 'accepted',
    turnId,
    persistedAccepted,
    ...(postAcceptWarning ? { postAcceptWarning } : {}),
  }
}
