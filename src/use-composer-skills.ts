import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import {
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import { isImeComposingEvent, useImeCompositionGuard } from './ime-composition.js'
import {
  type ActiveSkillTrigger,
  applySkillSelection,
  COMPOSER_SKILL_DEBOUNCE_MS,
  detectActiveSkillTrigger,
  fetchWorkspaceSkills,
  filterWorkspaceSkills,
  hasWorkspaceSkillsBridge,
  inferComposerSkillRuntimeId,
  readCachedWorkspaceSkills,
  resolveSkillMenuKeyAction,
  type WorkspaceSkillEntry,
} from './composer-skills.js'
import { hasHostPopover } from './host-popover.js'
import { findTargetForModel, resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { type Draft, key, type Ref } from './session.js'
import type { TargetSelection } from './target-selection.js'
import type { WorkspaceMentionsController } from './use-workspace-mentions.js'

export interface ComposerSkillsController {
  readonly open: boolean
  readonly active: ActiveSkillTrigger | undefined
  readonly workspacePath: string | undefined
  readonly runtimeId: string | undefined
  readonly skills: readonly WorkspaceSkillEntry[]
  readonly loading: boolean
  readonly error: boolean
  readonly highlightedIndex: number
  readonly setHighlightedIndex: (index: number) => void
  readonly closeMenu: (restoreFocus?: boolean) => void
  readonly selectSkill: (skill: WorkspaceSkillEntry) => void
  readonly handleTextChange: (nextText: string, caretStart?: number, caretEnd?: number) => void
  readonly handleTextareaChange: (event: ChangeEvent<HTMLTextAreaElement>) => void
  readonly handleTextareaSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => void
  readonly handleSelectionChange: (selection: { readonly start: number; readonly end: number }) => void
  readonly handleComposerKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean
}

/** Resolve the effective runtime ID for session-composer skill lookup (pending selection > active session). */
export function resolveSessionSkillRuntimeId(input: {
  readonly chat?: CordisXSessionProjection
  readonly catalogSessions?: readonly CordisXSessionSummary[]
  readonly target?: Ref
  readonly selection?: TargetSelection
  readonly runtimeTargets?: readonly RuntimeTarget[]
}): string | undefined {
  const targets = input.runtimeTargets ?? []
  if (targets.length > 0 && input.selection?.providerId && input.selection.modelId) {
    const matched = findTargetForModel(
      targets,
      { providerId: input.selection.providerId, modelId: input.selection.modelId },
      input.selection.hostId,
    )
    if (matched?.runtimeId) return matched.runtimeId
  }
  if (input.selection?.providerId) {
    const inferred = inferComposerSkillRuntimeId(input.selection.providerId)
    if (inferred) return inferred
  }
  if (input.chat) {
    const resolved = resolveSessionRuntime(targets, input.chat)
    if (resolved?.runtimeId) return resolved.runtimeId
    const inferred = inferComposerSkillRuntimeId(input.chat.model.providerId)
    if (inferred) return inferred
  }
  if (input.target && input.catalogSessions) {
    const summary = input.catalogSessions.find(item => key(item.ref) === key(input.target!))
    if (summary) {
      const resolved = resolveSessionRuntime(targets, summary)
      if (resolved?.runtimeId) return resolved.runtimeId
      const inferred = inferComposerSkillRuntimeId(summary.model.providerId)
      if (inferred) return inferred
    }
  }
  return undefined
}

export function useComposerSkills(input: {
  readonly workspacePath: string | undefined
  readonly runtimeId?: string
  readonly text: string
  readonly disabled?: boolean
  readonly suppressed?: boolean
  readonly onReplaceText: (nextText: string, nextCaret?: number) => void
  readonly onFocusComposer?: () => void
  readonly readSelection?: () => { readonly start: number; readonly end: number }
  readonly editorRef?: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>
}): ComposerSkillsController {
  const {
    workspacePath,
    runtimeId,
    text,
    disabled = false,
    suppressed = false,
    onReplaceText,
    onFocusComposer,
    readSelection,
    editorRef,
    textareaRef,
  } = input

  const normalizedWorkspacePath = workspacePath?.trim() || undefined
  const normalizedRuntimeId = runtimeId?.trim() || undefined
  const [active, setActive] = useState<ActiveSkillTrigger | undefined>(undefined)
  const [catalog, setCatalog] = useState<readonly WorkspaceSkillEntry[]>(() =>
    readCachedWorkspaceSkills(normalizedWorkspacePath, normalizedRuntimeId)?.skills ?? []
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)

  const textRef = useRef(text)
  textRef.current = text
  const activeRef = useRef(active)
  activeRef.current = active
  const highlightedRef = useRef(highlightedIndex)
  highlightedRef.current = highlightedIndex
  const suppressedTriggerRef = useRef<
    { readonly trigger: '/' | '$'; readonly start: number; readonly query: string } | undefined
  >(undefined)
  const requestSeqRef = useRef(0)

  const bridgeAvailable = hasWorkspaceSkillsBridge()
  const open = Boolean(active && !disabled && !suppressed && bridgeAvailable)

  const skills = useMemo(
    () => (active ? filterWorkspaceSkills(catalog, active.query) : []),
    [catalog, active?.query],
  )
  const skillsRef = useRef(skills)
  skillsRef.current = skills

  const readActiveSelection = () => {
    if (readSelection) return readSelection()
    if (hasHostPopover() && editorRef?.current) return editorRef.current.getSelection()
    const el = textareaRef?.current
    if (el) {
      return { start: el.selectionStart ?? textRef.current.length, end: el.selectionEnd ?? textRef.current.length }
    }
    return { start: textRef.current.length, end: textRef.current.length }
  }

  // Sync cached skills immediately when workspacePath or runtimeId switches.
  useEffect(() => {
    const cached = readCachedWorkspaceSkills(normalizedWorkspacePath, normalizedRuntimeId)
    setCatalog(cached?.skills ?? [])
    setError(false)
  }, [normalizedWorkspacePath, normalizedRuntimeId])

  // Close menu if disabled or suppressed (e.g. `@` file mention becomes active).
  useEffect(() => {
    if (disabled || suppressed) setActive(undefined)
  }, [disabled, suppressed])

  // Reset highlight index when the active trigger/query changes.
  useEffect(() => {
    setHighlightedIndex(0)
  }, [active?.trigger, active?.query, normalizedRuntimeId])

  // Keep highlight index within bounds if skill list shrinks after refresh.
  useEffect(() => {
    if (highlightedIndex >= skills.length && skills.length > 0) {
      setHighlightedIndex(0)
    }
  }, [highlightedIndex, skills.length])

  // Instant cached results + debounced Host refresh keyed by (workspacePath, runtimeId).
  useEffect(() => {
    if (!open) return
    const cached = readCachedWorkspaceSkills(normalizedWorkspacePath, normalizedRuntimeId)
    if (cached) {
      setCatalog(cached.skills)
      setError(false)
      if (cached.fresh) {
        setLoading(false)
        return
      }
    }
    let cancelled = false
    const seq = ++requestSeqRef.current
    if (!cached) setLoading(true)
    setError(false)
    const delayMs = cached ? COMPOSER_SKILL_DEBOUNCE_MS : 0
    const timer = setTimeout(() => {
      void fetchWorkspaceSkills({
        workspacePath: normalizedWorkspacePath,
        runtimeId: normalizedRuntimeId,
        force: Boolean(cached && !cached.fresh),
      }).then(result => {
        if (cancelled || requestSeqRef.current !== seq) return
        setLoading(false)
        if (result.ok) {
          setCatalog(result.skills)
          setError(false)
        } else if (result.reason === 'unsupported') {
          setCatalog([])
          setActive(undefined)
        } else if (!cached) {
          setError(true)
        }
      }).catch(() => {
        if (cancelled || requestSeqRef.current !== seq) return
        setLoading(false)
        if (!cached) setError(true)
      })
    }, delayMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, normalizedWorkspacePath, normalizedRuntimeId])

  const closeMenu = (restoreFocus = false) => {
    setActive(undefined)
    if (restoreFocus) onFocusComposer?.()
  }

  const syncFromCaret = (nextText: string, caretStart: number, caretEnd = caretStart) => {
    if (disabled || suppressed || !hasWorkspaceSkillsBridge()) {
      if (activeRef.current) setActive(undefined)
      return
    }
    const detected = detectActiveSkillTrigger(nextText, caretStart, caretEnd)
    if (!detected) {
      suppressedTriggerRef.current = undefined
      if (activeRef.current) setActive(undefined)
      return
    }
    const dismissed = suppressedTriggerRef.current
    if (
      dismissed
      && dismissed.trigger === detected.trigger
      && dismissed.start === detected.start
      && dismissed.query === detected.query
    ) return
    suppressedTriggerRef.current = undefined
    setActive(detected)
  }

  const handleTextChange = (nextText: string, caretStart?: number, caretEnd?: number) => {
    textRef.current = nextText
    const sel = caretStart !== undefined ? { start: caretStart, end: caretEnd ?? caretStart } : readActiveSelection()
    syncFromCaret(nextText, sel.start, sel.end)
  }

  const handleTextareaChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    handleTextChange(el.value, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length)
  }

  const handleTextareaSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    syncFromCaret(textRef.current, el.selectionStart ?? 0, el.selectionEnd ?? 0)
  }

  const handleSelectionChange = (selection: { readonly start: number; readonly end: number }) => {
    syncFromCaret(textRef.current, selection.start, selection.end)
  }

  const selectSkill = (skill: WorkspaceSkillEntry) => {
    const current = activeRef.current
    if (!current) return
    const applied = applySkillSelection(textRef.current, current, skill)
    textRef.current = applied.text
    setActive(undefined)
    suppressedTriggerRef.current = undefined
    onReplaceText(applied.text, applied.caret)
    if (editorRef || textareaRef) {
      requestAnimationFrame(() => {
        if (hasHostPopover() && editorRef?.current) {
          editorRef.current.focus()
          editorRef.current.setSelection(applied.caret, applied.caret)
        } else if (textareaRef?.current) {
          textareaRef.current.focus()
          textareaRef.current.setSelectionRange(applied.caret, applied.caret)
        }
      })
    } else {
      onFocusComposer?.()
    }
  }

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const composing = isImeComposingEvent(event)
    if (!activeRef.current || disabled || suppressed || !hasWorkspaceSkillsBridge() || composing) {
      return false
    }
    const list = skillsRef.current
    const action = resolveSkillMenuKeyAction({
      key: event.key,
      count: list.length,
      highlightedIndex: highlightedRef.current,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      isComposing: composing,
    })
    if (!action) return false
    event.preventDefault()
    if (action.type === 'highlight') {
      setHighlightedIndex(action.index)
    } else if (action.type === 'select' && list[action.index]) {
      selectSkill(list[action.index]!)
    } else if (action.type === 'close') {
      suppressedTriggerRef.current = {
        trigger: activeRef.current.trigger,
        start: activeRef.current.start,
        query: activeRef.current.query,
      }
      closeMenu(false)
    }
    return true
  }

  return {
    open,
    active,
    workspacePath: normalizedWorkspacePath,
    runtimeId: normalizedRuntimeId,
    skills,
    loading,
    error,
    highlightedIndex,
    setHighlightedIndex,
    closeMenu,
    selectSkill,
    handleTextChange,
    handleTextareaChange,
    handleTextareaSelect,
    handleSelectionChange,
    handleComposerKeyDown,
  }
}

export interface SessionComposerSkillsController extends ComposerSkillsController {
  readonly editorHandlers: {
    readonly onValueChange: (text: string) => void
    readonly onSelectionChange: (selection: { readonly start: number; readonly end: number }) => void
    readonly onCompositionStart: ReturnType<typeof useImeCompositionGuard>['editorProps']['onCompositionStart']
    readonly onCompositionEnd: ReturnType<typeof useImeCompositionGuard>['editorProps']['onCompositionEnd']
  }
  readonly textareaHandlers: {
    readonly onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void
    readonly onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => void
  } & ReturnType<typeof useImeCompositionGuard>['textareaProps']
  readonly boxImeProps: ReturnType<typeof useImeCompositionGuard>['boxProps']
  readonly handleCombinedKeyDown: (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSelection?: () => { readonly start: number; readonly end: number },
  ) => boolean
}

/** Composes `@` workspace mentions and `/`/`$` skill autocomplete cleanly for `ChatPane`. */
export function useSessionComposerSkills(
  workspaceMentions: WorkspaceMentionsController,
  composer: {
    readonly draft: Draft
    readonly edit: (next: Draft) => void
    readonly busy: boolean
    readonly focusComposer: () => void
    readonly editorRef: RefObject<MarkdownEditorHandle | null>
    readonly textareaRef: RefObject<HTMLTextAreaElement | null>
  },
  sessionCtx?: {
    readonly chat?: CordisXSessionProjection
    readonly catalogSessions?: readonly CordisXSessionSummary[]
    readonly target?: Ref
    readonly runtimeTargets?: readonly RuntimeTarget[]
    readonly selection?: TargetSelection
  },
): SessionComposerSkillsController {
  const runtimeId = resolveSessionSkillRuntimeId(sessionCtx ?? {})
  const skills = useComposerSkills({
    workspacePath: workspaceMentions.cwd,
    runtimeId,
    text: composer.draft.text,
    disabled: composer.busy,
    suppressed: workspaceMentions.mode !== 'closed',
    onReplaceText: nextText => composer.edit({ ...composer.draft, text: nextText }),
    onFocusComposer: composer.focusComposer,
    editorRef: composer.editorRef,
    textareaRef: composer.textareaRef,
  })
  const composerIme = useImeCompositionGuard()
  return {
    ...skills,
    editorHandlers: {
      onValueChange: (text: string) => {
        composer.edit({ ...composer.draft, text })
        workspaceMentions.handleTextChange(text)
        skills.handleTextChange(text)
      },
      onSelectionChange: selection => {
        workspaceMentions.handleSelectionChange(selection)
        skills.handleSelectionChange(selection)
      },
      ...composerIme.editorProps,
    },
    textareaHandlers: {
      onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
        composer.edit({ ...composer.draft, text: event.currentTarget.value })
        workspaceMentions.handleTextareaChange(event)
        skills.handleTextareaChange(event)
      },
      onSelect: event => {
        workspaceMentions.handleTextareaSelect(event)
        skills.handleTextareaSelect(event)
      },
      ...composerIme.textareaProps,
    },
    boxImeProps: composerIme.boxProps,
    handleCombinedKeyDown: (event, readSel) =>
      composerIme.isComposingKeyDown(event)
      || workspaceMentions.handleComposerKeyDown(event, readSel)
      || skills.handleComposerKeyDown(event),
  }
}
