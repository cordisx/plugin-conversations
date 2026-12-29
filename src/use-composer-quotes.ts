import { type KeyboardEvent, type RefObject, useMemo, useRef, useState } from 'cordisx/react'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import { hasHostPopover } from './host-popover.js'
import { isImeComposingEvent } from './ime-composition.js'
import {
  buildQuoteInlineReplacements,
  extractInlineQuoteTokenIds,
  formatInlineQuoteToken,
  hydrateInlineQuoteTokens,
  insertInlineQuoteTokens,
  isMcpAppContextChip,
  type MarkdownEditorInlineReplacement,
  rememberQuoteInUndoCache,
  removeInlineQuoteToken,
  syncQuotesWithDraftText,
} from './inline-quote-tokens.js'
import { type Copy, diagnostic } from './locales.js'
import { type AnnotationNoteLabels, composeOutgoingDraftWithAnnotations } from './message-annotations.js'
import { buildBatchQuoteDrafts, type SelectableChatMessage } from './message-batch-export.js'
import {
  addQuoteChip,
  composeOutgoingDraftWithQuotes,
  MAX_QUOTE_CHIPS,
  type QuoteChip,
  removeLastQuoteChip,
  removeQuoteChip,
  replaceQuoteChipByOrigin,
  resolveQuoteRoleLabel,
  sameQuoteChip,
  shouldRemoveLastQuoteOnBackspace,
} from './quote-attachment.js'
import { type Draft, type DraftAnnotation, type Notebook, sameDraft } from './session.js'
import type { SelectionReader } from './use-composer-recall.js'
import {
  composeOutgoingDraftWithFileReferences,
  type HostFileReferencePayload,
  supportsStructuredFileReferences,
  toHostFileReferencesPayload,
  type WorkspaceFileReference,
} from './workspace-mentions.js'

/** Compose quotes + file-reference fallback + annotations into one outgoing draft without mutating editor text. */
export function composeOutgoingDraftForSend(input: {
  readonly draft: Draft
  readonly quotes: readonly QuoteChip[]
  readonly annotations: readonly DraftAnnotation[]
  readonly hasFiles: boolean
  readonly hasLegacyFiles?: boolean
  readonly annotationLabels: AnnotationNoteLabels
  readonly fileReferences?: readonly WorkspaceFileReference[]
  readonly platform?: Parameters<typeof supportsStructuredFileReferences>[0]
  readonly t: Copy
}): {
  readonly ok: true
  readonly source: Draft
  readonly fileReferences?: readonly HostFileReferencePayload[]
} | { readonly ok: false; readonly error: string } {
  const quoted = composeOutgoingDraftWithQuotes({ draft: input.draft, quotes: input.quotes })
  if (!quoted.ok) return { ok: false, error: input.t('invalid.text') }
  const refs = input.fileReferences ?? []
  const legacyFiles = input.hasLegacyFiles ?? input.hasFiles
  const structuredSupported = supportsStructuredFileReferences(input.platform) && !legacyFiles
  const withRefs = composeOutgoingDraftWithFileReferences({
    draft: quoted.source,
    references: refs,
    structuredSupported,
  })
  if (!withRefs.ok) return { ok: false, error: input.t('invalid.text') }
  const composed = composeOutgoingDraftWithAnnotations({
    draft: withRefs.source,
    annotations: input.annotations,
    hasFiles: input.hasFiles,
    labels: input.annotationLabels,
  })
  if (!composed.ok) {
    return {
      ok: false,
      error: composed.reason === 'excerpt-too-long'
        ? input.t('annotations.excerpt.limit')
        : input.t('annotations.limit'),
    }
  }
  return {
    ok: true,
    source: composed.source,
    ...(structuredSupported && refs.length > 0 ? { fileReferences: toHostFileReferencesPayload(refs) } : {}),
  }
}

/** Compose quotes + file-reference fallback/payload for New Chat creation without expanding overview-page.tsx. */
export function composeCreateDraft(
  draft: Draft,
  quotes: readonly QuoteChip[],
  fileReferences: readonly WorkspaceFileReference[],
  hasFiles: boolean,
  platform: Parameters<typeof supportsStructuredFileReferences>[0],
  t: Copy,
): {
  readonly ok: true
  readonly draft: Draft
  readonly fileReferences?: readonly HostFileReferencePayload[]
} | { readonly ok: false } {
  const quoted = composeOutgoingDraftWithQuotes({ draft, quotes })
  if (!quoted.ok) return { ok: false }
  const structuredSupported = supportsStructuredFileReferences(platform) && !hasFiles
  const withRefs = composeOutgoingDraftWithFileReferences({
    draft: quoted.source,
    references: fileReferences,
    structuredSupported,
  })
  if (!withRefs.ok) return { ok: false }
  const nextDraft: Draft = {
    text: withRefs.source.text,
    note: withRefs.source.note,
    ...(withRefs.source.note ? { noteLabel: t('annotation.heading') } : {}),
  }
  return {
    ok: true,
    draft: nextDraft,
    ...(structuredSupported && fileReferences.length > 0
      ? { fileReferences: toHostFileReferencesPayload(fileReferences) }
      : {}),
  }
}

/** Restore the unmutated editor draft if a composed quote/annotation send was rejected or cancelled. */
export async function restoreComposedUnsentDraft(input: {
  readonly hasComposedMeta: boolean
  readonly book: Notebook
  readonly capturedDraftEditVersion: string
  readonly source: Draft
  readonly editorDraftSnapshot: Draft
  readonly live: () => boolean
  readonly setDraft: (updater: (current: Draft) => Draft) => void
}): Promise<void> {
  const { hasComposedMeta, book, capturedDraftEditVersion, source, editorDraftSnapshot, live, setDraft } = input
  if (!hasComposedMeta || book.data.receipt || book.data.continuation) return
  if (book.currentDraftEditVersion() !== capturedDraftEditVersion) return
  if (sameDraft(book.data.draft, source) && !sameDraft(editorDraftSnapshot, source)) {
    await book.saveDraft(editorDraftSnapshot, 'system').catch(() => {})
    if (live() && book.currentDraftEditVersion() === capturedDraftEditVersion) {
      setDraft(current =>
        book.currentDraftEditVersion() === capturedDraftEditVersion && sameDraft(current, source)
          ? editorDraftSnapshot
          : current
      )
    }
  }
}

export type ComposerQuoteInput = {
  readonly excerpt: string
  readonly role?: string
  readonly roleLabel?: string
  readonly originSummary?: string
  readonly turnId?: string
  readonly messageId?: string
}

function isZhCopy(t: Copy): boolean {
  return t('message.quote') === '引用'
}

/**
 * Session-scoped inline atomic quote controller:
 * - Stores structured `QuoteChip` metadata alongside the session Notebook.
 * - Inserts compact `[[quote:<id>]]` tokens directly into `draft.text` at the current editor caret
 *   so Shikitor `MarkdownEditor` renders them as true inline atomic pills (`interaction: 'atomic'`).
 * - Automatically prunes deleted quotes on Backspace/Delete/Cut while retaining an in-memory undo
 *   cache so `Cmd+Z` Undo restores both the token and its quote pill cleanly.
 * - Keeps SEP-1865 MCP App `ui/update-model-context` context chips isolated from inline user quotes.
 */
export function useComposerQuotes(input: {
  readonly t: Copy
  readonly book: Notebook | undefined
  readonly draftText: string
  readonly disabled: boolean
  readonly live: () => boolean
  readonly onError: (message: string) => void
  readonly onEditDraftText?: (nextText: string, nextCaret?: number) => void
  readonly readSelection?: SelectionReader
  readonly editorRef?: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>
  readonly onFocusComposer?: () => void
}) {
  const {
    t,
    book,
    draftText,
    disabled,
    live,
    onError,
    onEditDraftText,
    readSelection,
    editorRef,
    textareaRef,
    onFocusComposer,
  } = input
  const [quotes, setQuotes] = useState<readonly QuoteChip[]>([])
  const quotesRef = useRef<readonly QuoteChip[]>([])
  quotesRef.current = quotes
  const draftTextRef = useRef(draftText)
  draftTextRef.current = draftText
  const undoCacheRef = useRef(new Map<string, QuoteChip>())

  const persist = (next: readonly QuoteChip[], targetBook = book, userEdit = true) => {
    quotesRef.current = next
    setQuotes(next)
    if (!targetBook) return
    if (userEdit) targetBook.markComposerEdit()
    void targetBook.change(d => {
      if (next.length > 0) d.quotes = [...next]
      else delete d.quotes
    }).catch(err => {
      if (live()) onError(diagnostic(err, t))
    })
  }

  const readCurrentSelection = () => {
    if (readSelection) return readSelection()
    if (hasHostPopover() && editorRef?.current) return editorRef.current.getSelection()
    const el = textareaRef?.current
    if (el) {
      return {
        start: el.selectionStart ?? draftTextRef.current.length,
        end: el.selectionEnd ?? draftTextRef.current.length,
      }
    }
    const len = draftTextRef.current.length
    return { start: len, end: len }
  }

  const applyDraftEditWithCaret = (nextText: string, nextCaret?: number) => {
    draftTextRef.current = nextText
    onEditDraftText?.(nextText, nextCaret)
    if (nextCaret !== undefined && (editorRef || textareaRef)) {
      requestAnimationFrame(() => {
        if (hasHostPopover()) {
          editorRef?.current?.focus()
          editorRef?.current?.setSelection(nextCaret, nextCaret)
        } else if (textareaRef?.current) {
          textareaRef.current.focus()
          textareaRef.current.setSelectionRange(nextCaret, nextCaret)
        }
      })
    }
  }

  const loadFromBook = (opened: Notebook): { readonly hydratedDraftText?: string } => {
    const loaded = opened.data.quotes ? [...opened.data.quotes] : []
    undoCacheRef.current.clear()
    for (const chip of loaded) rememberQuoteInUndoCache(undoCacheRef.current, chip)
    quotesRef.current = loaded
    setQuotes(loaded)
    const hydrated = hydrateInlineQuoteTokens(opened.data.draft.text, loaded)
    draftTextRef.current = hydrated.text
    if (hydrated.hydrated) {
      void opened.saveDraft({ ...opened.data.draft, text: hydrated.text }, 'system').catch(() => {})
      return { hydratedDraftText: hydrated.text }
    }
    return {}
  }

  const insertTokensIntoDraft = (ids: readonly string[]) => {
    if (ids.length === 0) return
    const sel = readCurrentSelection()
    const inserted = insertInlineQuoteTokens(draftTextRef.current, sel, ids)
    applyDraftEditWithCaret(inserted.text, inserted.caret)
  }

  const addQuote = (quoteInput: ComposerQuoteInput): boolean => {
    const roleLabel = resolveQuoteRoleLabel(quoteInput, {
      user: t('user'),
      assistant: t('assistant'),
      tool: t('tool.event'),
      reasoning: t('reasoning.event'),
    })
    const result = addQuoteChip(quotesRef.current, {
      excerpt: quoteInput.excerpt,
      roleLabel,
      ...(quoteInput.originSummary ? { originSummary: quoteInput.originSummary } : {}),
      ...(quoteInput.turnId ? { turnId: quoteInput.turnId } : {}),
      ...(quoteInput.messageId ? { messageId: quoteInput.messageId } : {}),
    })
    if (!result.ok) {
      if (result.reason === 'limit-count' && live()) {
        onError(
          isZhCopy(t)
            ? `最多同时引用 ${MAX_QUOTE_CHIPS} 条内容，请先移除部分引用标签。`
            : `At most ${MAX_QUOTE_CHIPS} quotes can be attached at once. Remove one before adding another.`,
        )
      }
      return false
    }
    rememberQuoteInUndoCache(undoCacheRef.current, result.chip)
    if (!result.deduplicated) persist(result.quotes)
    if (!isMcpAppContextChip(result.chip)) {
      const token = formatInlineQuoteToken(result.chip.id)
      if (!draftTextRef.current.includes(token)) {
        insertTokensIntoDraft([result.chip.id])
      }
    }
    return true
  }

  const addQuotes = (
    quoteInputs: readonly ComposerQuoteInput[],
  ): { readonly added: number; readonly capped: boolean } => {
    let nextQuotes = quotesRef.current
    const idsToInsert: string[] = []
    const existingIds = new Set(extractInlineQuoteTokenIds(draftTextRef.current))
    let added = 0
    let capped = false
    for (const quoteInput of quoteInputs) {
      const roleLabel = resolveQuoteRoleLabel(quoteInput, {
        user: t('user'),
        assistant: t('assistant'),
        tool: t('tool.event'),
        reasoning: t('reasoning.event'),
      })
      const result = addQuoteChip(nextQuotes, {
        excerpt: quoteInput.excerpt,
        roleLabel,
        ...(quoteInput.originSummary ? { originSummary: quoteInput.originSummary } : {}),
        ...(quoteInput.turnId ? { turnId: quoteInput.turnId } : {}),
        ...(quoteInput.messageId ? { messageId: quoteInput.messageId } : {}),
      })
      if (!result.ok) {
        if (result.reason === 'limit-count') {
          capped = true
          break
        }
        continue
      }
      rememberQuoteInUndoCache(undoCacheRef.current, result.chip)
      if (!result.deduplicated) {
        nextQuotes = result.quotes
        added += 1
      }
      if (!isMcpAppContextChip(result.chip) && !existingIds.has(result.chip.id)) {
        existingIds.add(result.chip.id)
        idsToInsert.push(result.chip.id)
      }
    }
    if (nextQuotes !== quotesRef.current) persist(nextQuotes)
    if (idsToInsert.length > 0) insertTokensIntoDraft(idsToInsert)
    return { added, capped }
  }

  const syncWithDraftText = (nextText: string) => {
    draftTextRef.current = nextText
    const synced = syncQuotesWithDraftText(nextText, quotesRef.current, undoCacheRef.current, MAX_QUOTE_CHIPS)
    if (synced.changed) persist(synced.quotes)
  }

  const removeQuote = (id: string) => {
    const existing = quotesRef.current.find(item => item.id === id)
    if (existing) rememberQuoteInUndoCache(undoCacheRef.current, existing)
    const next = removeQuoteChip(quotesRef.current, id)
    if (next.length !== quotesRef.current.length) persist(next)
    const stripped = removeInlineQuoteToken(draftTextRef.current, id)
    if (stripped.removed) {
      applyDraftEditWithCaret(stripped.text, stripped.caret)
    }
  }

  const removeLastQuote = (): boolean => {
    const appChips = quotesRef.current.filter(isMcpAppContextChip)
    if (appChips.length === 0) return false
    const lastAppChip = appChips[appChips.length - 1]!
    removeQuote(lastAppChip.id)
    return true
  }

  const clearSentQuotes = (sentSnapshot: readonly QuoteChip[], options?: { readonly skipPersist?: boolean }) => {
    if (sentSnapshot.length === 0) return
    for (const sent of sentSnapshot) undoCacheRef.current.delete(sent.id)
    const remaining = quotesRef.current.filter(
      item => !sentSnapshot.some(sent => sameQuoteChip(item, sent)),
    )
    if (options?.skipPersist) {
      quotesRef.current = remaining
      setQuotes(remaining)
      return
    }
    persist(remaining, book, false)
  }

  const restoreQuotes = (snapshot: readonly QuoteChip[]) => {
    if (snapshot.length === 0) return
    for (const chip of snapshot) rememberQuoteInUndoCache(undoCacheRef.current, chip)
    const current = quotesRef.current
    const missing = snapshot.filter(item => !current.some(existing => sameQuoteChip(existing, item)))
    if (missing.length === 0) return
    persist([...missing, ...current].slice(0, MAX_QUOTE_CHIPS), book, false)
  }

  const handleBackspaceKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSel?: SelectionReader,
  ): boolean => {
    const appChips = quotesRef.current.filter(isMcpAppContextChip)
    if (disabled || appChips.length === 0) return false
    const sel = readSel ? readSel() : {
      start: event.currentTarget.selectionStart ?? 0,
      end: event.currentTarget.selectionEnd ?? 0,
    }
    const shouldRemove = shouldRemoveLastQuoteOnBackspace({
      key: event.key,
      draftText,
      selectionStart: sel.start,
      selectionEnd: sel.end,
      quoteCount: appChips.length,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      isComposing: isImeComposingEvent(event),
    })
    if (!shouldRemove) return false
    event.preventDefault()
    return removeLastQuote()
  }

  const handleQuoteMessage = (quoteInput: ComposerQuoteInput) => {
    if (!addQuote(quoteInput)) return
    onFocusComposer?.()
  }

  const handleRemoveQuote = (id: string) => {
    removeQuote(id)
    onFocusComposer?.()
  }

  const replaceAppContextChip = (args: {
    readonly originSummary: string
    readonly roleLabel: string
    readonly excerpt?: string
    readonly turnId?: string
  }): { readonly ok: boolean; readonly cleared?: boolean } => {
    const result = replaceQuoteChipByOrigin(
      quotesRef.current,
      args.originSummary,
      args.excerpt
        ? {
          excerpt: args.excerpt,
          roleLabel: args.roleLabel,
          ...(args.turnId ? { turnId: args.turnId } : {}),
        }
        : undefined,
    )
    if (!result.ok) {
      if (result.reason === 'limit-count' && live()) {
        onError(
          isZhCopy(t)
            ? `最多同时引用 ${MAX_QUOTE_CHIPS} 条内容，请先移除部分引用标签。`
            : `At most ${MAX_QUOTE_CHIPS} quotes can be attached at once. Remove one before adding another.`,
        )
      }
      return { ok: false }
    }
    if ('cleared' in result) {
      if (result.quotes.length !== quotesRef.current.length) persist(result.quotes)
      return { ok: true, cleared: true }
    }
    persist(result.quotes)
    return { ok: true, cleared: false }
  }

  const inlineReplacements: readonly MarkdownEditorInlineReplacement[] = useMemo(
    () => buildQuoteInlineReplacements(draftText, quotes),
    [draftText, quotes],
  )
  const appContextChips: readonly QuoteChip[] = useMemo(
    () => quotes.filter(isMcpAppContextChip),
    [quotes],
  )

  const quoteSelectedMessages = (picked: readonly SelectableChatMessage[]): 'added' | 'capped' | 'none' => {
    const drafts = buildBatchQuoteDrafts(picked)
    if (drafts.length === 0) return 'none'
    const result = addQuotes(
      drafts.map(item => ({
        excerpt: item.text,
        role: item.role === 'user' ? 'user-message' : 'assistant-message',
        turnId: item.turnId,
        messageId: item.messageId,
      })),
    )
    onFocusComposer?.()
    if (result.capped) return 'capped'
    return result.added > 0 ? 'added' : 'none'
  }

  return {
    quotes,
    appContextChips,
    inlineReplacements,
    loadFromBook,
    addQuote,
    addQuotes,
    quoteSelectedMessages,
    syncWithDraftText,
    removeQuote,
    removeLastQuote,
    clearSentQuotes,
    restoreQuotes,
    handleQuoteMessage,
    handleRemoveQuote,
    replaceAppContextChip,
    handleBackspaceKeyDown,
  }
}

/** Build deduplicated QuoteChips from multi-selected messages for "New chat with quotes". */
export function buildNewChatQuotesFromSelected(
  picked: readonly SelectableChatMessage[],
  originSummary: string,
  t: Copy,
): readonly QuoteChip[] {
  const drafts = buildBatchQuoteDrafts(picked)
  if (drafts.length === 0) return []
  let chips: readonly QuoteChip[] = []
  for (const item of drafts) {
    const res = addQuoteChip(chips, {
      excerpt: item.text,
      roleLabel: item.role === 'user' ? t('user') : t('assistant'),
      turnId: item.turnId,
      messageId: item.messageId,
      originSummary,
    })
    if (!res.ok) break
    if (!res.deduplicated) chips = res.quotes
  }
  return chips
}

export { hydrateInlineQuoteTokens, type QuoteChip, removeLastQuoteChip }
