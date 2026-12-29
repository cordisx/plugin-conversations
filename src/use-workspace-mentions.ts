import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import {
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from 'cordisx/react'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import { resolveComposerWorkspace } from './composer-workspace.js'
import { hasHostPopover } from './host-popover.js'
import { isImeComposingEvent } from './ime-composition.js'
import type { Copy } from './locales.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, key, type Ref } from './session.js'
import {
  type ActiveAtMention,
  addWorkspaceFileReference,
  detectActiveAtMention,
  removeActiveAtMentionToken,
  removeLastWorkspaceFileReference,
  removeWorkspaceFileReference,
  resolveMentionPickerKeyAction,
  searchWorkspaceEntries,
  shouldRemoveLastReferenceOnBackspace,
  WORKSPACE_MENTION_DEBOUNCE_MS,
  type WorkspaceFileReference,
  type WorkspaceSearchErrorReason,
} from './workspace-mentions.js'

export type WorkspaceMentionPickerMode = 'closed' | 'at' | 'browse'

export type WorkspaceMentionsController = {
  readonly references: readonly WorkspaceFileReference[]
  readonly cwd: string | undefined
  readonly hasWorkspace: boolean
  readonly mode: WorkspaceMentionPickerMode
  readonly activeAt: ActiveAtMention | undefined
  readonly query: string
  readonly entries: readonly WorkspaceFileReference[]
  readonly loading: boolean
  readonly errorReason: WorkspaceSearchErrorReason | undefined
  readonly highlightedIndex: number
  readonly setBrowseQuery: (value: string) => void
  readonly setHighlightedIndex: (index: number) => void
  readonly openBrowsePicker: () => void
  readonly closePopover: (restoreFocus?: boolean) => void
  readonly selectEntry: (entry: WorkspaceFileReference) => void
  readonly removeReference: (path: string) => void
  readonly clearReferences: () => void
  readonly restoreReferences: (snapshot: readonly WorkspaceFileReference[]) => void
  readonly handleTextChange: (nextText: string, caretStart?: number, caretEnd?: number) => void
  readonly handleTextareaChange: (event: ChangeEvent<HTMLTextAreaElement>) => void
  readonly handleTextareaSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => void
  readonly handleSelectionChange: (selection: { readonly start: number; readonly end: number }) => void
  readonly handleComposerKeyDown: (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSelection?: () => { readonly start: number; readonly end: number },
  ) => boolean
}

export function resolveSessionMentionWorkspace(input: {
  readonly chat?: CordisXSessionProjection
  readonly catalogSessions?: readonly CordisXSessionSummary[]
  readonly target?: Ref
  readonly runtimeTargets?: readonly RuntimeTarget[]
}): { readonly cwd: string | undefined; readonly isRemoteOrCloud: boolean } {
  const fallbackSummary = input.target && input.catalogSessions
    ? input.catalogSessions.find(item => key(item.ref) === key(input.target!))
    : undefined
  const ws = resolveComposerWorkspace({
    session: input.chat,
    fallbackSummary,
    runtimeTargets: input.runtimeTargets,
  })
  if (ws.kind === 'local' && ws.path) return { cwd: ws.path, isRemoteOrCloud: false }
  return { cwd: undefined, isRemoteOrCloud: ws.kind === 'remote' || ws.kind === 'cloud' }
}

/** Session-composer wrapper combining workspace resolution, editor bindings & toolbar props. */
export function useSessionWorkspaceMentions(
  ctx: {
    readonly t: Copy
    readonly platform: CordisXPlatform
    readonly chat?: CordisXSessionProjection
    readonly catalogSessions?: readonly CordisXSessionSummary[]
    readonly target: Ref
    readonly runtimeTargets?: readonly RuntimeTarget[]
  },
  composer: {
    readonly draft: Draft
    readonly edit: (next: Draft) => void
    readonly busy: boolean
    readonly focusComposer: () => void
    readonly editorRef: RefObject<MarkdownEditorHandle | null>
    readonly textareaRef: RefObject<HTMLTextAreaElement | null>
  },
) {
  const ws = resolveSessionMentionWorkspace(ctx)
  const controller = useWorkspaceMentions({
    platform: ctx.platform,
    cwd: ws.cwd,
    text: composer.draft.text,
    disabled: composer.busy,
    onReplaceText: nextText => composer.edit({ ...composer.draft, text: nextText }),
    onFocusComposer: composer.focusComposer,
    editorRef: composer.editorRef,
    textareaRef: composer.textareaRef,
  })
  return {
    ...controller,
    editorHandlers: {
      onValueChange: (text: string) => {
        composer.edit({ ...composer.draft, text })
        controller.handleTextChange(text)
      },
      onSelectionChange: controller.handleSelectionChange,
    },
    textareaHandlers: {
      onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
        composer.edit({ ...composer.draft, text: event.currentTarget.value })
        controller.handleTextareaChange(event)
      },
      onSelect: controller.handleTextareaSelect,
    },
    toolbarProps: {
      canReferenceWorkspace: controller.hasWorkspace,
      referenceWorkspaceDisabledReason: ws.isRemoteOrCloud
        ? ctx.t('mentions.remote.unavailable')
        : ctx.t('mentions.no.workspace'),
      onOpenWorkspaceMentions: controller.openBrowsePicker,
    },
  }
}

export function useWorkspaceMentions(input: {
  readonly platform?: CordisXPlatform
  readonly cwd: string | undefined
  readonly text: string
  readonly disabled?: boolean
  readonly references?: readonly WorkspaceFileReference[]
  readonly onReferencesChange?: (next: readonly WorkspaceFileReference[]) => void
  readonly onReplaceText: (nextText: string, nextCaret?: number) => void
  readonly onFocusComposer?: () => void
  readonly readSelection?: () => { readonly start: number; readonly end: number }
  readonly editorRef?: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>
}): WorkspaceMentionsController {
  const {
    platform,
    cwd,
    text,
    disabled = false,
    references: controlledRefs,
    onReferencesChange,
    onReplaceText,
    onFocusComposer,
    readSelection,
    editorRef,
    textareaRef,
  } = input
  const readActiveSelection = () => {
    if (readSelection) return readSelection()
    if (hasHostPopover() && editorRef?.current) return editorRef.current.getSelection()
    const el = textareaRef?.current
    if (el) {
      return { start: el.selectionStart ?? textRef.current.length, end: el.selectionEnd ?? textRef.current.length }
    }
    return { start: textRef.current.length, end: textRef.current.length }
  }
  const applyReplacedText = (nextText: string, nextCaret?: number) => {
    onReplaceText(nextText, nextCaret)
    if (nextCaret !== undefined && (editorRef || textareaRef)) {
      requestAnimationFrame(() => {
        if (hasHostPopover()) editorRef?.current?.setSelection(nextCaret, nextCaret)
        else textareaRef?.current?.setSelectionRange(nextCaret, nextCaret)
      })
    }
  }
  const trimmedCwd = cwd?.trim() || undefined
  const hasWorkspace = Boolean(trimmedCwd)

  const [internalRefs, setInternalRefs] = useState<readonly WorkspaceFileReference[]>([])
  const references = controlledRefs ?? internalRefs
  const refsRef = useRef(references)
  refsRef.current = references

  const [mode, setMode] = useState<WorkspaceMentionPickerMode>('closed')
  const [activeAt, setActiveAt] = useState<ActiveAtMention | undefined>(undefined)
  const [browseQuery, setBrowseQuery] = useState('')
  const [entries, setEntries] = useState<readonly WorkspaceFileReference[]>([])
  const [loading, setLoading] = useState(false)
  const [errorReason, setErrorReason] = useState<WorkspaceSearchErrorReason | undefined>(undefined)
  const [highlightedIndex, setHighlightedIndex] = useState(0)

  const textRef = useRef(text)
  textRef.current = text
  const modeRef = useRef(mode)
  modeRef.current = mode
  const activeAtRef = useRef(activeAt)
  activeAtRef.current = activeAt
  const entriesRef = useRef(entries)
  entriesRef.current = entries
  const highlightedRef = useRef(highlightedIndex)
  highlightedRef.current = highlightedIndex
  const suppressedAtRef = useRef<{ readonly start: number; readonly query: string } | undefined>(undefined)
  const requestSeqRef = useRef(0)

  const updateReferences = (next: readonly WorkspaceFileReference[]) => {
    refsRef.current = next
    if (onReferencesChange) onReferencesChange(next)
    else setInternalRefs(next)
  }

  const query = mode === 'at' ? (activeAt?.query ?? '') : browseQuery

  useEffect(() => {
    if (!hasWorkspace) {
      setMode('closed')
      setActiveAt(undefined)
      setEntries([])
      setErrorReason(undefined)
      setLoading(false)
    }
  }, [hasWorkspace])

  useEffect(() => {
    if (mode === 'closed' || !trimmedCwd || disabled) return
    const controller = new AbortController()
    const seq = ++requestSeqRef.current
    setLoading(true)
    setErrorReason(undefined)
    const delayMs = mode === 'browse' && query === '' ? 0 : WORKSPACE_MENTION_DEBOUNCE_MS
    const timer = setTimeout(() => {
      void searchWorkspaceEntries({ platform, cwd: trimmedCwd, query, signal: controller.signal }).then(result => {
        if (controller.signal.aborted || requestSeqRef.current !== seq) return
        setLoading(false)
        setHighlightedIndex(0)
        if (result.ok) {
          setEntries(result.entries)
          setErrorReason(undefined)
        } else {
          setEntries([])
          setErrorReason(result.reason)
        }
      }).catch(() => {
        if (controller.signal.aborted || requestSeqRef.current !== seq) return
        setLoading(false)
        setEntries([])
        setErrorReason('failed')
      })
    }, delayMs)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [mode, trimmedCwd, query, disabled, platform])

  const closePopover = (restoreFocus = false) => {
    setMode('closed')
    setActiveAt(undefined)
    if (restoreFocus) onFocusComposer?.()
  }

  const syncAtFromCaret = (nextText: string, caretStart: number, caretEnd = caretStart) => {
    if (disabled || !hasWorkspace) {
      if (modeRef.current === 'at') closePopover(false)
      return
    }
    const detected = detectActiveAtMention(nextText, caretStart, caretEnd)
    if (!detected) {
      suppressedAtRef.current = undefined
      if (modeRef.current === 'at') closePopover(false)
      return
    }
    const suppressed = suppressedAtRef.current
    if (suppressed && suppressed.start === detected.start && suppressed.query === detected.query) return
    suppressedAtRef.current = undefined
    setActiveAt(detected)
    setMode('at')
  }

  const handleTextChange = (nextText: string, caretStart?: number, caretEnd?: number) => {
    textRef.current = nextText
    const sel = caretStart !== undefined ? { start: caretStart, end: caretEnd ?? caretStart } : readActiveSelection()
    syncAtFromCaret(nextText, sel.start, sel.end)
  }

  const handleTextareaChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    handleTextChange(el.value, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length)
  }

  const handleTextareaSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    syncAtFromCaret(textRef.current, el.selectionStart ?? 0, el.selectionEnd ?? 0)
  }

  const handleSelectionChange = (selection: { readonly start: number; readonly end: number }) => {
    syncAtFromCaret(textRef.current, selection.start, selection.end)
  }

  const openBrowsePicker = () => {
    if (disabled || !hasWorkspace) return
    setActiveAt(undefined)
    setBrowseQuery('')
    setHighlightedIndex(0)
    setMode('browse')
  }

  const selectEntry = (entry: WorkspaceFileReference) => {
    const res = addWorkspaceFileReference(refsRef.current, entry)
    if (res.added) updateReferences(res.references)
    const currentAt = activeAtRef.current
    if (modeRef.current === 'at' && currentAt) {
      const removed = removeActiveAtMentionToken(textRef.current, currentAt)
      textRef.current = removed.text
      applyReplacedText(removed.text, removed.caret)
    }
    setMode('closed')
    setActiveAt(undefined)
    onFocusComposer?.()
  }

  const removeReference = (path: string) => {
    const next = removeWorkspaceFileReference(refsRef.current, path)
    if (next.length !== refsRef.current.length) updateReferences(next)
    onFocusComposer?.()
  }

  const clearReferences = () => {
    if (refsRef.current.length > 0) updateReferences([])
    closePopover(false)
  }

  const restoreReferences = (snapshot: readonly WorkspaceFileReference[]) => {
    if (snapshot.length === 0) return
    let next = refsRef.current
    for (const entry of snapshot) {
      const res = addWorkspaceFileReference(next, entry)
      if (res.added) next = res.references
    }
    if (next !== refsRef.current) updateReferences(next)
  }

  const handleComposerKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSel?: () => { readonly start: number; readonly end: number },
  ): boolean => {
    const composing = isImeComposingEvent(event)
    if (disabled || composing) return false
    if (modeRef.current === 'at') {
      const list = entriesRef.current
      const action = resolveMentionPickerKeyAction({
        key: event.key,
        count: list.length,
        highlightedIndex: highlightedRef.current,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        isComposing: composing,
      })
      if (!action) return false
      event.preventDefault()
      if (action.type === 'highlight') setHighlightedIndex(action.index)
      else if (action.type === 'select' && list[action.index]) selectEntry(list[action.index]!)
      else if (action.type === 'close') {
        if (activeAtRef.current) {
          suppressedAtRef.current = { start: activeAtRef.current.start, query: activeAtRef.current.query }
        }
        closePopover(false)
      }
      return true
    }
    if (refsRef.current.length === 0) return false
    const sel = readSel ? readSel() : {
      start: event.currentTarget.selectionStart ?? 0,
      end: event.currentTarget.selectionEnd ?? 0,
    }
    if (
      shouldRemoveLastReferenceOnBackspace({
        key: event.key,
        draftText: textRef.current,
        selectionStart: sel.start,
        selectionEnd: sel.end,
        referenceCount: refsRef.current.length,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        isComposing: composing,
      })
    ) {
      event.preventDefault()
      updateReferences(removeLastWorkspaceFileReference(refsRef.current))
      return true
    }
    return false
  }

  return {
    references,
    cwd: trimmedCwd,
    hasWorkspace,
    mode,
    activeAt,
    query,
    entries,
    loading,
    errorReason,
    highlightedIndex,
    setBrowseQuery,
    setHighlightedIndex,
    openBrowsePicker,
    closePopover,
    selectEntry,
    removeReference,
    clearReferences,
    restoreReferences,
    handleTextChange,
    handleTextareaChange,
    handleTextareaSelect,
    handleSelectionChange,
    handleComposerKeyDown,
  }
}
