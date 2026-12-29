import { type RefObject, useEffect, useRef } from 'cordisx/react'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import type { InitialLiveTurnHandoff } from './chat-pane-types.js'

export const FRESH_HANDOFF_FOCUS_WINDOW_MS = 30_000

export type RefocusComposerOptions = {
  /** Allow returning focus from the composer's Note textarea when send was triggered directly from it. */
  readonly allowNoteFocus?: boolean
  /** True only on the immediate synchronous click of the composer's own Send/Steer/Queue/Continue button. */
  readonly fromSubmitButton?: boolean
}

export function isFreshLiveTurnHandoff(
  initialLiveTurn: InitialLiveTurnHandoff | undefined,
  now = Date.now(),
): boolean {
  if (!initialLiveTurn) return false
  const age = now - initialLiveTurn.createdAt
  return age >= -5_000 && age < FRESH_HANDOFF_FOCUS_WINDOW_MS
}

function isModalDialogOpen(doc: Document): boolean {
  if (typeof doc.querySelector !== 'function') return false
  return Boolean(doc.querySelector('[role="dialog"][aria-modal="true"], dialog[open]'))
}

function isElement(node: unknown): node is HTMLElement {
  return Boolean(node && typeof node === 'object' && 'nodeType' in node && (node as Node).nodeType === 1)
}

function matchesSelector(el: HTMLElement, selector: string): boolean {
  if (typeof el.matches === 'function') {
    try {
      return el.matches(selector)
    } catch {
      return false
    }
  }
  return false
}

function hasClosest(el: HTMLElement, selector: string): boolean {
  if (typeof el.closest === 'function') {
    try {
      return Boolean(el.closest(selector))
    } catch {
      return false
    }
  }
  return matchesSelector(el, selector)
}

export function isComposerInputElement(el: HTMLElement | null | undefined, composerBox: HTMLElement | null): boolean {
  if (!el) return false
  if (composerBox && !composerBox.contains(el)) return false
  return matchesSelector(el, '.cxr-markdown-editor__input, .cx-composer-textarea')
    || hasClosest(el, '.cxr-markdown-editor')
}

export function isComposerPrimaryActionElement(
  el: HTMLElement | null | undefined,
  composerBox: HTMLElement | null,
): boolean {
  if (!el) return false
  if (composerBox && !composerBox.contains(el)) return false
  return matchesSelector(el, '.cx-composer-send') || hasClosest(el, '.cx-composer-primary-group')
}

/**
 * Decide whether restoring focus to the composer input is safe without stealing intentional user focus
 * from another control (modal/dialog, sidebar search, another pane, toolbar popover, or note editor).
 */
export function shouldRestoreComposerFocus(input: {
  readonly doc?: Document | null
  readonly composerBox: HTMLElement | null
  readonly disabled?: boolean
  readonly allowNoteFocus?: boolean
  readonly fromSubmitButton?: boolean
  readonly noteElement?: HTMLElement | null
}): boolean {
  if (input.disabled) return false
  const doc = input.doc === undefined
    ? (typeof document !== 'undefined' ? document : null)
    : input.doc
  if (!doc) return true
  if (isModalDialogOpen(doc)) return false
  if (input.fromSubmitButton) return true

  const active = doc.activeElement
  if (!active || active === doc.body || active === doc.documentElement) return true
  if (!isElement(active)) return false

  if (input.composerBox && input.composerBox.contains(active)) {
    if (isComposerInputElement(active, input.composerBox)) return true
    if (isComposerPrimaryActionElement(active, input.composerBox)) return true
    if (input.allowNoteFocus && input.noteElement && active === input.noteElement) return true
    return false
  }
  return false
}

export function focusComposerInput(input: {
  readonly editorRef: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>
  readonly disabled?: boolean
  readonly alive?: () => boolean
}): boolean {
  if (input.disabled || (input.alive && !input.alive())) return false
  const editor = input.editorRef.current
  if (editor) {
    editor.focus({ preventScroll: true })
    return true
  }
  const textarea = input.textareaRef.current
  if (textarea && !textarea.disabled) {
    textarea.focus({ preventScroll: true })
    return true
  }
  return false
}

export function useComposerFocusController(input: {
  readonly editorRef: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>
  readonly composerBoxRef: RefObject<HTMLDivElement | null>
  readonly noteRef: RefObject<HTMLTextAreaElement | null>
  readonly aliveRef: RefObject<boolean>
  readonly disabled: boolean
  readonly canAutoFocusHandoff: boolean
  readonly initialLiveTurn?: InitialLiveTurnHandoff
  readonly composerMounted: boolean
}) {
  const latestRef = useRef(input)
  latestRef.current = input
  const pendingFramesRef = useRef(new Set<number>())
  const didAutoFocusHandoffRef = useRef(false)

  useEffect(() => () => {
    if (typeof cancelAnimationFrame === 'function') {
      for (const id of pendingFramesRef.current) cancelAnimationFrame(id)
    }
    pendingFramesRef.current.clear()
  }, [])

  const scheduleFrame = (fn: () => void) => {
    if (typeof requestAnimationFrame !== 'function') {
      fn()
      return
    }
    const id = requestAnimationFrame(() => {
      pendingFramesRef.current.delete(id)
      fn()
    })
    pendingFramesRef.current.add(id)
  }

  const focusNow = () => {
    const cur = latestRef.current
    return focusComposerInput({
      editorRef: cur.editorRef,
      textareaRef: cur.textareaRef,
      disabled: cur.disabled,
      alive: () => cur.aliveRef.current,
    })
  }

  const focusComposer = () => {
    scheduleFrame(() => {
      focusNow()
    })
  }

  const restoreIfSafe = (options?: RefocusComposerOptions) => {
    const cur = latestRef.current
    if (!cur.aliveRef.current || cur.disabled) return false
    const doc = cur.composerBoxRef.current?.ownerDocument ?? (typeof document !== 'undefined' ? document : null)
    if (
      !shouldRestoreComposerFocus({
        doc,
        composerBox: cur.composerBoxRef.current,
        disabled: cur.disabled,
        allowNoteFocus: options?.allowNoteFocus,
        fromSubmitButton: options?.fromSubmitButton,
        noteElement: cur.noteRef.current,
      })
    ) {
      return false
    }
    // Avoid redundant DOM focus calls when the composer input already holds focus (preserves IME/caret).
    if (doc && isElement(doc.activeElement) && isComposerInputElement(doc.activeElement, cur.composerBoxRef.current)) {
      return true
    }
    return focusNow()
  }

  const refocusComposerAfterSend = (options?: RefocusComposerOptions) => {
    restoreIfSafe(options)
    // Verify again on the next animation frame after React commits draft clearing, button disabling,
    // note panel collapse, or Shikitor value updates. Omit `fromSubmitButton` / `allowNoteFocus` on the
    // deferred frame so intentional focus changes made immediately after send are always respected.
    scheduleFrame(() => {
      restoreIfSafe({ allowNoteFocus: false, fromSubmitButton: false })
    })
  }

  useEffect(() => {
    if (!input.composerMounted || didAutoFocusHandoffRef.current) return
    if (!input.canAutoFocusHandoff || !isFreshLiveTurnHandoff(input.initialLiveTurn)) return
    didAutoFocusHandoffRef.current = true
    scheduleFrame(() => {
      restoreIfSafe({ allowNoteFocus: false, fromSubmitButton: false })
    })
  }, [input.composerMounted, input.canAutoFocusHandoff, input.initialLiveTurn])

  const onPrimaryActionSubmit = () => {
    refocusComposerAfterSend({ allowNoteFocus: true, fromSubmitButton: true })
  }

  return {
    focusComposer,
    refocusComposerAfterSend,
    onPrimaryActionSubmit,
  }
}
