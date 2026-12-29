import { type KeyboardEvent, useRef, useState } from 'cordisx/react'
import { isImeComposingEvent } from './ime-composition.js'

export type SelectionReader = () => { readonly start: number; readonly end: number }

export type ComposerRecallController = {
  readonly canRecallPrevious: boolean
  readonly canRestoreStashedDraft: boolean
  readonly recallPrevious: () => boolean
  readonly restoreStashedDraft: () => void
  readonly resetRecall: () => void
  readonly handleRecallKeyDown: (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSelection?: SelectionReader,
  ) => boolean
}

/**
 * Manages ArrowUp/ArrowDown recall of prior user messages in the composer without ever losing
 * an unsubmitted user draft.
 */
export function useComposerRecall({
  userHistory,
  draftText,
  disabled,
  onReplaceDraftText,
}: {
  readonly userHistory: readonly string[]
  readonly draftText: string
  readonly disabled: boolean
  readonly onReplaceDraftText: (nextText: string) => void
}): ComposerRecallController {
  const [recallIndex, setRecallIndex] = useState<number | null>(null)
  const [stashedDraft, setStashedDraft] = useState<string | null>(null)
  const recallIndexRef = useRef<number | null>(null)
  const stashedDraftRef = useRef<string | null>(null)
  recallIndexRef.current = recallIndex
  stashedDraftRef.current = stashedDraft

  const resetRecall = () => {
    if (recallIndexRef.current !== null || stashedDraftRef.current !== null) {
      recallIndexRef.current = null
      stashedDraftRef.current = null
      setRecallIndex(null)
      setStashedDraft(null)
    }
  }

  const recallPrevious = () => {
    if (disabled || userHistory.length === 0) return false
    const currentIndex = recallIndexRef.current
    if (currentIndex === null) {
      const nextIndex = userHistory.length - 1
      stashedDraftRef.current = draftText
      recallIndexRef.current = nextIndex
      setStashedDraft(draftText)
      setRecallIndex(nextIndex)
      onReplaceDraftText(userHistory[nextIndex]!)
      return true
    }
    if (currentIndex <= 0) return false
    const nextIndex = currentIndex - 1
    recallIndexRef.current = nextIndex
    setRecallIndex(nextIndex)
    onReplaceDraftText(userHistory[nextIndex]!)
    return true
  }

  const recallNext = () => {
    if (disabled) return false
    const currentIndex = recallIndexRef.current
    if (currentIndex === null) return false
    if (currentIndex < userHistory.length - 1) {
      const nextIndex = currentIndex + 1
      recallIndexRef.current = nextIndex
      setRecallIndex(nextIndex)
      onReplaceDraftText(userHistory[nextIndex]!)
      return true
    }
    const restored = stashedDraftRef.current ?? ''
    resetRecall()
    onReplaceDraftText(restored)
    return true
  }

  const restoreStashedDraft = () => {
    if (stashedDraftRef.current === null) return
    const restored = stashedDraftRef.current
    resetRecall()
    onReplaceDraftText(restored)
  }

  const handleRecallKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSelection?: SelectionReader,
  ): boolean => {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isImeComposingEvent(event)) {
      return false
    }
    if (event.key === 'ArrowUp') {
      const sel = readSelection ? readSelection() : {
        start: event.currentTarget.selectionStart ?? 0,
        end: event.currentTarget.selectionEnd ?? 0,
      }
      const noSelection = sel.start === sel.end
      const onFirstLine = !draftText.slice(0, sel.start).includes('\n')
      const eligible = noSelection && onFirstLine && (draftText.length === 0 || recallIndexRef.current !== null)
      if (eligible && recallPrevious()) {
        event.preventDefault()
        return true
      }
    } else if (event.key === 'ArrowDown' && recallIndexRef.current !== null) {
      const sel = readSelection ? readSelection() : {
        start: event.currentTarget.selectionStart ?? 0,
        end: event.currentTarget.selectionEnd ?? 0,
      }
      const noSelection = sel.start === sel.end
      const onLastLine = !draftText.slice(sel.end).includes('\n')
      if (noSelection && onLastLine && recallNext()) {
        event.preventDefault()
        return true
      }
    }
    return false
  }

  return {
    canRecallPrevious: userHistory.length > 0,
    canRestoreStashedDraft: stashedDraft !== null && stashedDraft.trim().length > 0,
    recallPrevious,
    restoreStashedDraft,
    resetRecall,
    handleRecallKeyDown,
  }
}
