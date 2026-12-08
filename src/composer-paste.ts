import {
  type FileStageRejection,
  resolveAllowedMediaType,
  type StagedTurnFile,
  TURN_FILE_MAX_BYTES,
  TURN_FILE_MIN_BYTES,
  TURN_FILES_MAX_COUNT,
  TURN_FILES_MAX_TOTAL_BYTES,
  validateTurnFileName,
} from './composer-attachments.js'
import type { ComposerFileIntakeQueue, ReadableUserFile } from './composer-file-queue.js'

export type ClipboardPasteOutcome =
  | { readonly kind: 'plain-text' }
  | { readonly kind: 'blocked-disabled'; readonly preventedDefault: true; readonly names: readonly string[] }
  | {
    readonly kind: 'unreadable-file'
    readonly preventedDefault: true
    readonly rejections: readonly FileStageRejection[]
  }
  | {
    readonly kind: 'enqueue'
    readonly preventedDefault: boolean
    readonly anyStageableSync: boolean
    readonly files: readonly ReadableUserFile[]
  }

function sanitizeLabel(rawName: string, fallbackIndex: number): string {
  const cleaned = rawName.replace(/[\r\n\p{Cc}]+/gu, ' ').trim().slice(0, 80)
  return cleaned || `file-${fallbackIndex}`
}

/**
 * Synchronous pre-flight check matching `ComposerFileIntakeQueue` limits (without touching `arrayBuffer()`).
 * Distinguishes local memory staging (format + size + budget) from authorized network submission so valid
 * user pastes can be staged in memory while switching to a compatible model or explicitly removing them.
 */
export function canSynchronouslyStagePastedFile(
  file: Pick<ReadableUserFile, 'name' | 'type' | 'size'>,
  currentFiles: readonly StagedTurnFile[],
): boolean {
  if (file.name && !validateTurnFileName(file.name)) return false
  const mediaType = resolveAllowedMediaType(file.type, file.name)
  if (!mediaType) return false
  if (file.size < TURN_FILE_MIN_BYTES || file.size > TURN_FILE_MAX_BYTES) return false
  if (currentFiles.length >= TURN_FILES_MAX_COUNT) return false
  const usedBytes = currentFiles.reduce((sum, item) => sum + item.byteLength, 0)
  if (usedBytes + file.size > TURN_FILES_MAX_TOTAL_BYTES) return false
  return true
}

/**
 * Classify a composer paste event synchronously:
 * - Pure plain-text pastes (`files.length === 0` and no unreadable file entries) are untouched.
 * - Valid user-pasted files are locally staged in memory regardless of the *currently selected*
 *   model/Host send capability (`allowImages: true`); `evaluateStagedFilesForSend` continues to
 *   enforce strict target authorization and prevents silent downgrade to plain-text sending.
 * - Unstageable pastes (all files fail sync pre-check, unreadable file items, or composer disabled)
 *   call `preventDefault()` to preserve the original draft and enter a dismissible blocked state.
 */
export function classifyComposerPaste(input: {
  readonly files: readonly ReadableUserFile[]
  readonly fallbackFileNames: readonly string[]
  readonly hasPlainText: boolean
  readonly disabled: boolean
  readonly currentFiles: readonly StagedTurnFile[]
}): ClipboardPasteOutcome {
  const { files, fallbackFileNames, hasPlainText, disabled, currentFiles } = input
  if (files.length === 0) {
    if (fallbackFileNames.length === 0) return { kind: 'plain-text' }
    if (disabled) {
      return { kind: 'blocked-disabled', preventedDefault: true, names: fallbackFileNames }
    }
    return {
      kind: 'unreadable-file',
      preventedDefault: true,
      rejections: fallbackFileNames.map((name, idx) => ({
        name: sanitizeLabel(name, idx + 1),
        reason: 'read-failed',
      })),
    }
  }

  if (disabled) {
    return {
      kind: 'blocked-disabled',
      preventedDefault: true,
      names: files.map((file, idx) => sanitizeLabel(file.name, idx + 1)),
    }
  }

  const anyStageableSync = files.some(file => canSynchronouslyStagePastedFile(file, currentFiles))
  // Preserve the original draft when no pasted file can even pass sync pre-checks, or when no plain text exists.
  const preventedDefault = !anyStageableSync || !hasPlainText
  return {
    kind: 'enqueue',
    preventedDefault,
    anyStageableSync,
    files,
  }
}

export type ComposerPasteExecutionResult = {
  readonly outcome: ClipboardPasteOutcome
  readonly staged?: readonly StagedTurnFile[]
  readonly rejected?: readonly FileStageRejection[]
  readonly stale?: boolean
  readonly shouldBlockSendUntilDismissed: boolean
}

/**
 * Execute a classified paste against the session's `ComposerFileIntakeQueue`.
 * Directly unit-testable in Node and invoked by `useComposerFiles.handlePaste`.
 */
export async function executeComposerPaste(input: {
  readonly queue: ComposerFileIntakeQueue
  readonly files: readonly ReadableUserFile[]
  readonly fallbackFileNames: readonly string[]
  readonly hasPlainText: boolean
  readonly disabled: boolean
  readonly makeId?: () => string
  readonly preventDefault?: () => void
  readonly onDisabledPaste?: (names: readonly string[]) => void
  readonly onUnreadableRejections?: (rejections: readonly FileStageRejection[]) => void
  readonly onPasteBlockedChange?: (blocked: boolean) => void
}): Promise<ComposerPasteExecutionResult> {
  const {
    queue,
    files,
    fallbackFileNames,
    hasPlainText,
    disabled,
    makeId,
    preventDefault,
    onDisabledPaste,
    onUnreadableRejections,
    onPasteBlockedChange,
  } = input

  const outcome = classifyComposerPaste({
    files,
    fallbackFileNames,
    hasPlainText,
    disabled,
    currentFiles: queue.getFiles(),
  })

  if (outcome.kind === 'plain-text') {
    return { outcome, shouldBlockSendUntilDismissed: false }
  }

  if (outcome.preventedDefault) preventDefault?.()

  if (outcome.kind === 'blocked-disabled') {
    onDisabledPaste?.(outcome.names)
    onPasteBlockedChange?.(true)
    return { outcome, shouldBlockSendUntilDismissed: true }
  }

  if (outcome.kind === 'unreadable-file') {
    onUnreadableRejections?.(outcome.rejections)
    onPasteBlockedChange?.(true)
    return { outcome, rejected: outcome.rejections, shouldBlockSendUntilDismissed: true }
  }

  // Stage locally in memory (`allowImages: true`) within existing count/size/byte/scope fences;
  // network submission remains strictly gated by `evaluateStagedFilesForSend`.
  const batch = await queue.enqueue(outcome.files, {
    allowGeneratedName: true,
    allowImages: true,
    ...(makeId ? { makeId } : {}),
  })
  const blocked = !batch.stale && batch.rejected.length > 0
  if (blocked) onPasteBlockedChange?.(true)
  return {
    outcome,
    staged: batch.files,
    rejected: batch.rejected,
    stale: batch.stale,
    shouldBlockSendUntilDismissed: blocked,
  }
}
