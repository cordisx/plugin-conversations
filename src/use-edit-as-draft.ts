import { useEffect, useState } from 'cordisx/react'
import {
  type DraftEditSnapshot,
  type EditAsDraftResolutionAction,
  type HistoricalDraftCandidate,
  type PendingEditAsDraftConflict,
  persistEditAsDraft,
  planEditAsDraft,
  resolveEditAsDraftConflict,
} from './edit-as-draft.js'
import { type Copy, diagnostic } from './locales.js'
import type { MessageCommentTarget } from './message-interactions.js'
import { type Draft, key, type Notebook, type Ref, same } from './session.js'

export type EditAsDraftController = {
  readonly pendingConflict: PendingEditAsDraftConflict | undefined
  readonly canUndo: boolean
  readonly omittedImageCount: number | undefined
  readonly requestEditAsDraft: (candidate: HistoricalDraftCandidate) => void
  readonly resolveConflict: (action: EditAsDraftResolutionAction) => void
  readonly undoLastEdit: () => void
  readonly dismissOmittedImageNotice: () => void
  readonly clearAll: () => void
  readonly clearPendingConflict: () => void
}

/**
 * Session-scoped UI controller for loading an immutable historical message into the active
 * session's composer draft without altering history, silently overwriting drafts/notes,
 * mis-binding unrelated staged files, or triggering any send/control API.
 */
export function useEditAsDraft(input: {
  readonly t: Copy
  readonly book: Notebook | undefined
  readonly target: Ref
  readonly draft: Draft
  readonly commentTarget: MessageCommentTarget | undefined
  readonly hasAnnotations?: boolean
  readonly stagedFileCount: number
  readonly busy: boolean
  readonly live: () => boolean
  readonly onApplyDraft: (nextDraft: Draft) => void
  readonly onRestoreCommentTarget: (nextTarget: MessageCommentTarget | undefined) => void
  readonly onClearStagedFiles: () => void
  readonly onResetRecall: () => void
  readonly onFocusComposer: () => void
  readonly onError: (message: string) => void
}): EditAsDraftController {
  const {
    t,
    book,
    target,
    draft,
    commentTarget,
    hasAnnotations = false,
    stagedFileCount,
    busy,
    live,
    onApplyDraft,
    onRestoreCommentTarget,
    onClearStagedFiles,
    onResetRecall,
    onFocusComposer,
    onError,
  } = input

  const targetKey = key(target)
  const [pendingConflict, setPendingConflict] = useState<PendingEditAsDraftConflict | undefined>(undefined)
  const [undoSnapshot, setUndoSnapshot] = useState<DraftEditSnapshot | undefined>(undefined)
  const [omittedImageCount, setOmittedImageCount] = useState<number | undefined>(undefined)

  useEffect(() => {
    setPendingConflict(undefined)
    setUndoSnapshot(undefined)
    setOmittedImageCount(undefined)
  }, [targetKey])

  const commitDraft = async (options: {
    readonly targetSessionRef: Ref
    readonly nextDraft: Draft
    readonly clearStagedFiles: boolean
    readonly nextUndo: DraftEditSnapshot | undefined
    readonly nextCommentTarget?: MessageCommentTarget | undefined
    readonly restoreCommentTarget?: boolean
    readonly nextOmittedImages: number | undefined
  }) => {
    if (!book || busy) return
    const saved = await persistEditAsDraft({
      book,
      activeSessionRef: target,
      targetSessionRef: options.targetSessionRef,
      nextDraft: options.nextDraft,
      live,
    })
    if (!live()) return
    if (!saved.ok) {
      onError(diagnostic(Error(saved.code), t))
      return
    }
    onResetRecall()
    if (options.clearStagedFiles) onClearStagedFiles()
    if (options.restoreCommentTarget) onRestoreCommentTarget(options.nextCommentTarget)
    onApplyDraft(options.nextDraft)
    setPendingConflict(undefined)
    setUndoSnapshot(options.nextUndo)
    setOmittedImageCount(options.nextOmittedImages)
    onFocusComposer()
  }

  const requestEditAsDraft = (candidate: HistoricalDraftCandidate) => {
    if (!book || busy) return
    const plan = planEditAsDraft({
      activeSessionRef: target,
      candidate,
      currentDraft: draft,
      hasCommentTarget: commentTarget !== undefined || hasAnnotations,
      stagedFileCount,
    })
    if (!plan) return
    if (plan.kind === 'noop-same-draft') {
      setPendingConflict(undefined)
      onFocusComposer()
      return
    }
    if (plan.kind === 'apply-directly') {
      void commitDraft({
        targetSessionRef: candidate.sessionRef,
        nextDraft: plan.nextDraft,
        clearStagedFiles: false,
        nextUndo: undefined,
        nextOmittedImages: candidate.omittedImageCount,
      })
      return
    }
    setPendingConflict(plan.conflict)
  }

  const resolveConflict = (action: EditAsDraftResolutionAction) => {
    if (!pendingConflict) return
    if (action === 'cancel') {
      setPendingConflict(undefined)
      onFocusComposer()
      return
    }
    const resolution = resolveEditAsDraftConflict({
      activeSessionRef: target,
      conflict: pendingConflict,
      action,
      currentDraft: draft,
      currentCommentTarget: commentTarget,
      stagedFileCount,
    })
    if (resolution.kind === 'cancelled') {
      setPendingConflict(undefined)
      return
    }
    if (resolution.kind === 'rejected') {
      if (resolution.reason === 'draft-too-long') {
        onError(t('invalid.text'))
      } else if (resolution.reason === 'session-mismatch') {
        setPendingConflict(undefined)
      }
      return
    }
    void commitDraft({
      targetSessionRef: pendingConflict.candidate.sessionRef,
      nextDraft: resolution.nextDraft,
      clearStagedFiles: resolution.clearStagedFiles,
      nextUndo: resolution.undoSnapshot,
      nextOmittedImages: resolution.omittedImageCount,
    })
  }

  const undoLastEdit = () => {
    if (!undoSnapshot || !same(target, undoSnapshot.sessionRef)) {
      setUndoSnapshot(undefined)
      return
    }
    void commitDraft({
      targetSessionRef: undoSnapshot.sessionRef,
      nextDraft: undoSnapshot.draft,
      clearStagedFiles: false,
      nextUndo: undefined,
      nextCommentTarget: undoSnapshot.commentTarget,
      restoreCommentTarget: true,
      nextOmittedImages: undefined,
    })
  }

  return {
    pendingConflict,
    canUndo: undoSnapshot !== undefined && same(target, undoSnapshot.sessionRef),
    omittedImageCount,
    requestEditAsDraft,
    resolveConflict,
    undoLastEdit,
    dismissOmittedImageNotice: () => setOmittedImageCount(undefined),
    clearAll: () => {
      setPendingConflict(undefined)
      setUndoSnapshot(undefined)
      setOmittedImageCount(undefined)
    },
    clearPendingConflict: () => setPendingConflict(undefined),
  }
}
