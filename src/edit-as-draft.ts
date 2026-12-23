import type { CordisXSessionProjection, CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { stripInlineCodexImageTags } from './codex-structured-comments.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import { extractMessageCopyBody, type MessageCommentTarget } from './message-interactions.js'
import { type Draft, normalizeSessionRef, type Notebook, type PersistedSessionRef, type Ref, same } from './session.js'

export const EDIT_DRAFT_MAX_CHARS = 24_000

export type HistoricalDraftCandidate = {
  readonly sessionRef: PersistedSessionRef
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly text: string
  readonly literal: boolean
  readonly originSummary?: string
  readonly omittedImageCount?: number
}

export type DraftEditSnapshot = {
  readonly sessionRef: PersistedSessionRef
  readonly draft: Draft
  readonly commentTarget?: MessageCommentTarget
}

export type DraftEditConflictReason = 'draft-text' | 'draft-note' | 'comment-target' | 'staged-files'

export type PendingEditAsDraftConflict = {
  readonly candidate: HistoricalDraftCandidate
  readonly reasons: readonly DraftEditConflictReason[]
  readonly stagedFileCount: number
}

export type EditAsDraftPlan =
  | {
    readonly kind: 'noop-same-draft'
    readonly candidate: HistoricalDraftCandidate
    readonly shouldFocusComposer: true
  }
  | {
    readonly kind: 'apply-directly'
    readonly candidate: HistoricalDraftCandidate
    readonly nextDraft: Draft
    readonly shouldFocusComposer: true
  }
  | {
    readonly kind: 'confirm-conflict'
    readonly conflict: PendingEditAsDraftConflict
  }

export type EditAsDraftResolutionAction = 'replace-text' | 'append' | 'clear-files-and-load' | 'cancel'

export type EditAsDraftResolutionResult =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'rejected'; readonly reason: 'session-mismatch' | 'draft-too-long' | 'files-must-be-cleared' }
  | {
    readonly kind: 'apply'
    readonly nextDraft: Draft
    readonly clearStagedFiles: boolean
    readonly undoSnapshot: DraftEditSnapshot
    readonly shouldFocusComposer: true
    readonly omittedImageCount?: number
  }

/**
 * Extract an editable plain-text draft from an immutable historical message:
 * - Reuses `extractMessageCopyBody` (which delegates to `@cordisx/protocol/message-origin/v1`)
 *   so valid origin envelopes yield their exact multiline body without impersonating origin,
 *   while malformed prefixes stay untouched verbatim.
 * - Fails closed (`undefined`) for non-message items, actively streaming assistant items,
 *   pure image-only messages with no text body, or messages exceeding the composer draft limit.
 * - Records `omittedImageCount` when a text+image user message has count-only image history
 *   so the UI never pretends to restore original attachment files.
 */
export function extractHistoricalDraftCandidate(input: {
  readonly chat: CordisXSessionProjection | undefined
  readonly turn: Pick<CordisXTurnProjection, 'id' | 'state'>
  readonly item: CordisXTaskContentItem
}): HistoricalDraftCandidate | undefined {
  const { chat, turn, item } = input
  if (!chat) return undefined
  if (item.kind !== 'user-message' && item.kind !== 'assistant-message') return undefined
  if (turn.state === 'in-progress' && item.kind === 'assistant-message') return undefined
  if (item.kind === 'user-message' && isSystemNoticeEnvelope(parseMessageEnvelope(item.text ?? ''))) {
    return undefined
  }

  const { body: rawBody, literal, originSummary } = extractMessageCopyBody(item.text)
  const stripped = item.kind === 'user-message' && !literal
    ? stripInlineCodexImageTags(rawBody)
    : { text: rawBody, imageCount: 0 }
  const body = stripped.text
  if (body.trim().length === 0) return undefined
  if (body.length > EDIT_DRAFT_MAX_CHARS) return undefined

  const rawOmitted = Math.max(parseUserAttachmentSummary(item)?.images ?? 0, stripped.imageCount)
  const omittedImageCount = rawOmitted > 0 ? rawOmitted : undefined
  return {
    sessionRef: normalizeSessionRef(chat.ref),
    turnId: turn.id,
    itemId: item.id,
    role: item.kind,
    text: body,
    literal,
    ...(originSummary ? { originSummary } : {}),
    ...(omittedImageCount !== undefined ? { omittedImageCount } : {}),
  }
}

/**
 * Plan how an "Edit as draft" action interacts with the active session's composer state:
 * - Refuses cross-session candidates (`undefined`).
 * - Applies immediately with composer focus when the composer has no conflicting draft/note/comment/files.
 * - Prompts with explicit non-destructive options whenever different text, a note, a comment target,
 *   or staged files are already present so nothing is silently overwritten, cleared, or mis-bound.
 */
export function planEditAsDraft(input: {
  readonly activeSessionRef: Ref
  readonly candidate: HistoricalDraftCandidate
  readonly currentDraft: Draft
  readonly hasCommentTarget: boolean
  readonly stagedFileCount: number
}): EditAsDraftPlan | undefined {
  const { activeSessionRef, candidate, currentDraft, hasCommentTarget, stagedFileCount } = input
  if (!same(activeSessionRef, candidate.sessionRef)) return undefined

  const hasText = currentDraft.text.trim().length > 0
  const hasSameText = currentDraft.text === candidate.text
  const hasDifferentText = hasText && !hasSameText
  const hasNote = currentDraft.note.trim().length > 0
  const hasFiles = stagedFileCount > 0

  if (!hasDifferentText && !hasNote && !hasCommentTarget && !hasFiles) {
    if (hasSameText) {
      return { kind: 'noop-same-draft', candidate, shouldFocusComposer: true }
    }
    return {
      kind: 'apply-directly',
      candidate,
      nextDraft: { text: candidate.text, note: '' },
      shouldFocusComposer: true,
    }
  }

  const reasons: DraftEditConflictReason[] = []
  if (hasDifferentText) reasons.push('draft-text')
  if (hasNote) reasons.push('draft-note')
  if (hasCommentTarget) reasons.push('comment-target')
  if (hasFiles) reasons.push('staged-files')

  return {
    kind: 'confirm-conflict',
    conflict: {
      candidate,
      reasons,
      stagedFileCount,
    },
  }
}

/**
 * Resolve an explicit user choice on a non-empty draft/note/attachment conflict:
 * - Never silently drops notes or binds unrelated staged files to a replaced message.
 * - Always captures a session-bound `undoSnapshot` so the user can restore their previous draft.
 */
export function resolveEditAsDraftConflict(input: {
  readonly activeSessionRef: Ref
  readonly conflict: PendingEditAsDraftConflict
  readonly action: EditAsDraftResolutionAction
  readonly currentDraft: Draft
  readonly currentCommentTarget?: MessageCommentTarget
  readonly stagedFileCount: number
}): EditAsDraftResolutionResult {
  const { activeSessionRef, conflict, action, currentDraft, currentCommentTarget, stagedFileCount } = input
  if (action === 'cancel') return { kind: 'cancelled' }
  if (!same(activeSessionRef, conflict.candidate.sessionRef)) {
    return { kind: 'rejected', reason: 'session-mismatch' }
  }

  const undoSnapshot: DraftEditSnapshot = {
    sessionRef: normalizeSessionRef(activeSessionRef),
    draft: { ...currentDraft },
    ...(currentCommentTarget ? { commentTarget: currentCommentTarget } : {}),
  }

  if (action === 'append') {
    const nextText = currentDraft.text.trim().length === 0
      ? conflict.candidate.text
      : `${currentDraft.text.replace(/\s+$/u, '')}\n\n${conflict.candidate.text}`
    if (nextText.length > EDIT_DRAFT_MAX_CHARS) {
      return { kind: 'rejected', reason: 'draft-too-long' }
    }
    return {
      kind: 'apply',
      nextDraft: { ...currentDraft, text: nextText },
      clearStagedFiles: false,
      undoSnapshot,
      shouldFocusComposer: true,
      ...(conflict.candidate.omittedImageCount !== undefined
        ? { omittedImageCount: conflict.candidate.omittedImageCount }
        : {}),
    }
  }

  if (action === 'replace-text') {
    if (stagedFileCount > 0) {
      return { kind: 'rejected', reason: 'files-must-be-cleared' }
    }
    return {
      kind: 'apply',
      nextDraft: { ...currentDraft, text: conflict.candidate.text },
      clearStagedFiles: false,
      undoSnapshot,
      shouldFocusComposer: true,
      ...(conflict.candidate.omittedImageCount !== undefined
        ? { omittedImageCount: conflict.candidate.omittedImageCount }
        : {}),
    }
  }

  // `clear-files-and-load`: explicitly clears unrelated staged files so they are never mis-bound.
  return {
    kind: 'apply',
    nextDraft: { ...currentDraft, text: conflict.candidate.text },
    clearStagedFiles: stagedFileCount > 0,
    undoSnapshot,
    shouldFocusComposer: true,
    ...(conflict.candidate.omittedImageCount !== undefined
      ? { omittedImageCount: conflict.candidate.omittedImageCount }
      : {}),
  }
}

/**
 * Persist an edit-as-draft change to the authorized session's `Notebook` using its CAS revision check.
 * Never mutates receipts, queues, history turns, or invokes any send/control platform method.
 */
export async function persistEditAsDraft(input: {
  readonly book: Notebook
  readonly activeSessionRef: Ref
  readonly targetSessionRef: Ref
  readonly nextDraft: Draft
  readonly live?: () => boolean
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string }> {
  const { book, activeSessionRef, targetSessionRef, nextDraft, live = () => true } = input
  if (!same(activeSessionRef, targetSessionRef)) {
    return { ok: false, code: 'wrong.ref' }
  }
  if (!live()) {
    return { ok: false, code: 'changed' }
  }
  if (nextDraft.text.length > EDIT_DRAFT_MAX_CHARS) {
    return { ok: false, code: 'invalid.text' }
  }
  try {
    await book.saveDraft(nextDraft)
    return { ok: true }
  } catch (err) {
    const code = err instanceof Error && err.message.trim() ? err.message.trim() : 'conflict'
    return { ok: false, code }
  }
}
