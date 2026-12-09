import { type KeyboardEvent, useRef, useState } from 'cordisx/react'
import { type Copy, diagnostic } from './locales.js'
import { type AnnotationNoteLabels, composeOutgoingDraftWithAnnotations } from './message-annotations.js'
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
}

function isZhCopy(t: Copy): boolean {
  return t('message.quote') === '引用'
}

/**
 * Session-scoped immutable quote chip controller:
 * stores structured QuoteChips alongside the session Notebook without splicing raw `>` lines
 * into the editable composer draft text.
 */
export function useComposerQuotes(input: {
  readonly t: Copy
  readonly book: Notebook | undefined
  readonly draftText: string
  readonly disabled: boolean
  readonly live: () => boolean
  readonly onError: (message: string) => void
  readonly onFocusComposer?: () => void
}) {
  const { t, book, draftText, disabled, live, onError, onFocusComposer } = input
  const [quotes, setQuotes] = useState<readonly QuoteChip[]>([])
  const quotesRef = useRef<readonly QuoteChip[]>([])
  quotesRef.current = quotes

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

  const loadFromBook = (opened: Notebook) => {
    const loaded = opened.data.quotes ? [...opened.data.quotes] : []
    quotesRef.current = loaded
    setQuotes(loaded)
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
    if (!result.deduplicated) persist(result.quotes)
    return true
  }

  const addQuotes = (
    quoteInputs: readonly ComposerQuoteInput[],
  ): { readonly added: number; readonly capped: boolean } => {
    let nextQuotes = quotesRef.current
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
      })
      if (!result.ok) {
        if (result.reason === 'limit-count') {
          capped = true
          break
        }
        continue
      }
      if (!result.deduplicated) {
        nextQuotes = result.quotes
        added += 1
      }
    }
    if (nextQuotes !== quotesRef.current) persist(nextQuotes)
    return { added, capped }
  }

  const removeQuote = (id: string) => {
    const next = removeQuoteChip(quotesRef.current, id)
    if (next.length !== quotesRef.current.length) persist(next)
  }

  const removeLastQuote = (): boolean => {
    if (quotesRef.current.length === 0) return false
    persist(removeLastQuoteChip(quotesRef.current))
    return true
  }

  const clearSentQuotes = (sentSnapshot: readonly QuoteChip[]) => {
    if (sentSnapshot.length === 0) return
    const remaining = quotesRef.current.filter(
      item => !sentSnapshot.some(sent => sameQuoteChip(item, sent)),
    )
    persist(remaining, book, false)
  }

  const handleBackspaceKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    readSelection?: SelectionReader,
  ): boolean => {
    if (disabled || quotesRef.current.length === 0) return false
    const sel = readSelection ? readSelection() : {
      start: event.currentTarget.selectionStart ?? 0,
      end: event.currentTarget.selectionEnd ?? 0,
    }
    const shouldRemove = shouldRemoveLastQuoteOnBackspace({
      key: event.key,
      draftText,
      selectionStart: sel.start,
      selectionEnd: sel.end,
      quoteCount: quotesRef.current.length,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      isComposing: event.nativeEvent.isComposing,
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

  const replaceAppContextChip = (input: {
    readonly originSummary: string
    readonly roleLabel: string
    readonly excerpt?: string
    readonly turnId?: string
  }): { readonly ok: boolean; readonly cleared?: boolean } => {
    const result = replaceQuoteChipByOrigin(
      quotesRef.current,
      input.originSummary,
      input.excerpt
        ? {
          excerpt: input.excerpt,
          roleLabel: input.roleLabel,
          ...(input.turnId ? { turnId: input.turnId } : {}),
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

  return {
    quotes,
    loadFromBook,
    addQuote,
    addQuotes,
    removeQuote,
    removeLastQuote,
    clearSentQuotes,
    handleQuoteMessage,
    handleRemoveQuote,
    replaceAppContextChip,
    handleBackspaceKeyDown,
  }
}
