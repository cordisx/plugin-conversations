import { useMemo, useRef, useState } from 'cordisx/react'
import { type Copy, diagnostic } from './locales.js'
import {
  addDraftAnnotation,
  type AnnotationNoteLabels,
  removeDraftAnnotation,
  sameAnnotation,
  updateDraftAnnotation,
} from './message-annotations.js'
import type { MessageCommentTarget } from './message-interactions.js'
import type { DraftAnnotation, Notebook } from './session.js'

export function useMessageAnnotations(input: {
  readonly t: Copy
  readonly book: Notebook | undefined
  readonly draftNote: string
  readonly live: () => boolean
  readonly onError: (message: string) => void
}) {
  const { t, book, draftNote, live, onError } = input
  const [annotations, setAnnotations] = useState<readonly DraftAnnotation[]>([])
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [pendingTarget, setPendingTarget] = useState<MessageCommentTarget | undefined>(undefined)
  const [openAddSeq, setOpenAddSeq] = useState(0)
  const annotationsRef = useRef<readonly DraftAnnotation[]>([])
  annotationsRef.current = annotations

  const labels = useMemo<AnnotationNoteLabels>(() => ({
    noteLabel: t('annotation.heading'),
    sessionLabel: t('message.comment.session'),
    messageLabel: t('message.comment.message'),
    originLabel: t('message.comment.origin'),
    excerptLabel: t('message.comment.excerpt'),
    userRoleLabel: t('user'),
    assistantRoleLabel: t('assistant'),
  }), [t])

  const persist = (next: readonly DraftAnnotation[], targetBook = book, userEdit = true) => {
    annotationsRef.current = next
    setAnnotations(next)
    if (!targetBook) return
    if (userEdit) targetBook.markComposerEdit()
    void targetBook.change(d => {
      if (next.length > 0) d.annotations = [...next]
      else delete d.annotations
    }).catch(err => {
      if (live()) onError(diagnostic(err, t))
    })
  }

  const loadFromBook = (opened: Notebook) => {
    const loaded = opened.data.annotations ? [...opened.data.annotations] : []
    annotationsRef.current = loaded
    setAnnotations(loaded)
    setPendingTarget(undefined)
    setPopoverOpen(false)
  }

  const mapMutationError = (
    reason: 'empty' | 'not-found' | 'limit-count' | 'limit-length' | 'excerpt-too-long',
  ): string =>
    reason === 'excerpt-too-long'
      ? t('annotations.excerpt.limit')
      : reason === 'limit-count' || reason === 'limit-length'
      ? t('annotations.limit')
      : t('invalid.text')

  const addAnnotation = (comment: string, target?: MessageCommentTarget): string | undefined => {
    const result = addDraftAnnotation({
      annotations: annotationsRef.current,
      comment,
      target,
      standaloneNote: draftNote,
      labels,
    })
    if (!result.ok) return mapMutationError(result.reason)
    persist(result.annotations)
    return undefined
  }

  const updateAnnotation = (id: string, comment: string): string | undefined => {
    const result = updateDraftAnnotation({
      annotations: annotationsRef.current,
      id,
      comment,
      standaloneNote: draftNote,
      labels,
    })
    if (!result.ok) return mapMutationError(result.reason)
    persist(result.annotations)
    return undefined
  }

  const deleteAnnotation = (id: string) => {
    persist(removeDraftAnnotation(annotationsRef.current, id))
  }

  const clearSentAnnotations = (
    sentSnapshot: readonly DraftAnnotation[],
    options?: { readonly skipPersist?: boolean },
  ) => {
    if (sentSnapshot.length === 0) return
    const remaining = annotationsRef.current.filter(
      item => !sentSnapshot.some(sent => sameAnnotation(item, sent)),
    )
    if (options?.skipPersist) {
      annotationsRef.current = remaining
      setAnnotations(remaining)
      return
    }
    persist(remaining, book, false)
  }

  const restoreAnnotations = (snapshot: readonly DraftAnnotation[]) => {
    if (snapshot.length === 0) return
    const current = annotationsRef.current
    const missing = snapshot.filter(item => !current.some(existing => sameAnnotation(existing, item)))
    if (missing.length === 0) return
    persist([...missing, ...current], book, false)
  }

  const openForTarget = (target: MessageCommentTarget) => {
    setPendingTarget(target)
    setPopoverOpen(true)
  }

  const openAddGeneral = () => {
    setPendingTarget(undefined)
    setOpenAddSeq(seq => seq + 1)
    setPopoverOpen(true)
  }

  return {
    annotations,
    labels,
    popoverOpen,
    setPopoverOpen,
    pendingTarget,
    setPendingTarget,
    openAddSeq,
    loadFromBook,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
    clearSentAnnotations,
    restoreAnnotations,
    openForTarget,
    openAddGeneral,
  }
}
