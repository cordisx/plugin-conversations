import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import {
  buildInlineQuoteLabel,
  buildQuoteInlineReplacements,
  type MarkdownEditorInlineReplacement,
  type MarkdownEditorInlineReplacementRect,
  rememberQuoteInUndoCache,
  removeInlineQuoteToken,
  syncQuotesWithDraftText,
} from './inline-quote-tokens.js'
import type { Copy } from './locales.js'
import { CloseSmallIcon } from './message-action-icons.js'
import { MAX_QUOTE_CHIPS, type ParsedSentQuote, type QuoteChip, removeQuoteChip } from './quote-attachment.js'
import './composer-quote-chips.css'

const HOVER_CLOSE_DELAY_MS = 180
const MAX_POPOVER_WIDTH_PX = 416
const MIN_POPOVER_WIDTH_PX = 240
const INLINE_POPOVER_GAP_PX = 8
const SENT_QUOTE_DISPLAY_MAX_CHARS = 26

type QuoteUiCopy = {
  readonly listLabel: string
  readonly readonlyTag: string
  readonly previewLabel: (roleLabel: string) => string
  readonly removeLabel: (roleLabel: string, snippet: string) => string
  readonly closePreviewLabel: string
}

function resolveQuoteUiCopy(t: Copy): QuoteUiCopy {
  const zh = t('message.quote') === '引用'
  return zh
    ? {
      listLabel: '已引用的消息片段',
      readonlyTag: '引用 · 只读',
      previewLabel: roleLabel => `查看${roleLabel}引用原文`,
      removeLabel: (roleLabel, snippet) => `移除来自${roleLabel}的引用：${snippet}`,
      closePreviewLabel: '关闭引用预览',
    }
    : {
      listLabel: 'Quoted message snippets',
      readonlyTag: 'Quoted · Read-only',
      previewLabel: roleLabel => `Preview full ${roleLabel} quote`,
      removeLabel: (roleLabel, snippet) => `Remove quote from ${roleLabel}: ${snippet}`,
      closePreviewLabel: 'Close quote preview',
    }
}

/** Crisp double-opening-quote glyph (`❝`) matching Antigravity's collapsed quote tag aesthetic. */
function OpeningQuoteGlyph({ className = 'cx-quote-chip-glyph' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='currentColor' aria-hidden='true'>
      <path d='M6.6 3.5C4.2 4.5 2.7 6.5 2.7 9.2c0 1.9 1.1 3.3 2.7 3.3 1.4 0 2.4-1 2.4-2.3 0-1.3-.9-2.2-2.2-2.2-.3 0-.6.1-.9.2.2-1.4 1.1-2.6 2.5-3.3l-.6-1.4zm6.4 0c-2.4 1-3.9 3-3.9 5.7 0 1.9 1.1 3.3 2.7 3.3 1.4 0 2.4-1 2.4-2.3 0-1.3-.9-2.2-2.2-2.2-.3 0-.6.1-.9.2.2-1.4 1.1-2.6 2.5-3.3l-.6-1.4z' />
    </svg>
  )
}

type InlinePreviewEntry = {
  readonly id: string
  readonly rect?: MarkdownEditorInlineReplacementRect
}

export interface InlineQuotePreviewController {
  readonly activeChip: QuoteChip | undefined
  readonly activeRect: MarkdownEditorInlineReplacementRect | undefined
  readonly isPinned: boolean
  readonly popoverRef: RefObject<HTMLDivElement | null>
  readonly onInlineReplacementHover: (
    id: string | undefined,
    rect?: MarkdownEditorInlineReplacementRect,
  ) => void
  readonly onInlineReplacementClick: (
    id: string,
    rect?: MarkdownEditorInlineReplacementRect,
  ) => void
  readonly keepOpen: () => void
  readonly scheduleClose: () => void
  readonly close: () => void
}

/**
 * Shared hover/click preview controller for Shikitor inline quote pills.
 * Never steals editor focus or shifts composer layout.
 */
export function useInlineQuotePreview(input: {
  readonly quotes: readonly QuoteChip[]
}): InlineQuotePreviewController {
  const { quotes } = input
  const [hovered, setHovered] = useState<InlinePreviewEntry | undefined>(undefined)
  const [pinned, setPinned] = useState<InlinePreviewEntry | undefined>(undefined)
  const popoverRef = useRef<HTMLDivElement>(null)
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current !== undefined) {
      clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = undefined
    }
  }

  useEffect(() => () => clearHoverCloseTimer(), [])

  useEffect(() => {
    if (pinned && !quotes.some(item => item.id === pinned.id)) setPinned(undefined)
    if (hovered && !quotes.some(item => item.id === hovered.id)) setHovered(undefined)
  }, [quotes, pinned, hovered])

  useEffect(() => {
    if (!pinned) return
    const onPointerDown = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node | null)) {
        setPinned(undefined)
        setHovered(undefined)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinned(undefined)
        setHovered(undefined)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [pinned])

  const scheduleClose = () => {
    clearHoverCloseTimer()
    hoverCloseTimerRef.current = setTimeout(() => {
      hoverCloseTimerRef.current = undefined
      setHovered(undefined)
    }, HOVER_CLOSE_DELAY_MS)
  }

  const onInlineReplacementHover = (
    id: string | undefined,
    rect?: MarkdownEditorInlineReplacementRect,
  ) => {
    if (!id) {
      scheduleClose()
      return
    }
    clearHoverCloseTimer()
    setHovered({ id, ...(rect ? { rect } : {}) })
  }

  const onInlineReplacementClick = (
    id: string,
    rect?: MarkdownEditorInlineReplacementRect,
  ) => {
    clearHoverCloseTimer()
    setPinned(current => (current?.id === id ? undefined : { id, ...(rect ? { rect } : {}) }))
  }

  const keepOpen = () => {
    clearHoverCloseTimer()
  }

  const close = () => {
    clearHoverCloseTimer()
    setPinned(undefined)
    setHovered(undefined)
  }

  const activeEntry = pinned ?? hovered
  const activeChip = activeEntry ? quotes.find(item => item.id === activeEntry.id) : undefined
  const activeRect = activeEntry?.rect
  const isPinned = Boolean(pinned && activeChip && pinned.id === activeChip.id)

  return {
    activeChip,
    activeRect,
    isPinned,
    popoverRef,
    onInlineReplacementHover,
    onInlineReplacementClick,
    keepOpen,
    scheduleClose,
    close,
  }
}

function resolveInlinePopoverAnchorStyle(
  anchorRect: MarkdownEditorInlineReplacementRect | undefined,
  anchorContainer: HTMLElement | null,
): CSSProperties | undefined {
  if (!anchorRect || !anchorContainer) return undefined
  const boxRect = anchorContainer.getBoundingClientRect()
  if (boxRect.width <= 0 || boxRect.height <= 0) return undefined
  const estimatedWidth = Math.min(MAX_POPOVER_WIDTH_PX, Math.max(MIN_POPOVER_WIDTH_PX, boxRect.width))
  const maxLeft = Math.max(0, boxRect.width - estimatedWidth)
  const rawLeft = anchorRect.left - boxRect.left
  const clampedLeft = Math.max(0, Math.min(rawLeft, maxLeft))
  const bottomOffset = Math.max(0, boxRect.bottom - anchorRect.top) + INLINE_POPOVER_GAP_PX
  return {
    left: `${Math.round(clampedLeft)}px`,
    bottom: `${Math.round(bottomOffset)}px`,
  }
}

/**
 * Read-only quote preview popover anchored neatly above a hovered/clicked Shikitor inline quote pill
 * (or the composer box) without stealing editor focus or causing any layout shift.
 */
export function InlineQuotePreviewPopover({
  t,
  preview,
  anchorContainerRef,
}: {
  readonly t: Copy
  readonly preview: InlineQuotePreviewController
  readonly anchorContainerRef?: RefObject<HTMLDivElement | null>
}) {
  const { activeChip, activeRect, popoverRef, keepOpen, scheduleClose } = preview
  if (!activeChip) return null

  const copy = resolveQuoteUiCopy(t)
  const anchorStyle = resolveInlinePopoverAnchorStyle(activeRect, anchorContainerRef?.current ?? null)

  return (
    <div
      ref={popoverRef}
      className='cx-quote-preview-popover'
      data-inline-anchor={anchorStyle ? 'true' : undefined}
      style={anchorStyle}
      role='dialog'
      aria-label={`${copy.previewLabel(activeChip.roleLabel)} (${copy.readonlyTag})`}
      contentEditable={false}
      suppressContentEditableWarning
      onMouseEnter={keepOpen}
      onMouseLeave={scheduleClose}
    >
      <div className='cx-quote-preview-body' contentEditable={false} suppressContentEditableWarning>
        {activeChip.fullText}
      </div>
    </div>
  )
}

/**
 * Shared inline quote controller for `CreateComposer` (New Chat / Fork carrying quotes):
 * computes Shikitor `inlineReplacements`, syncs atomic deletion & `Cmd+Z` Undo via an in-memory
 * undo cache, and exposes hover/click preview + remove handlers.
 */
export function useCreateInlineQuotes(input: {
  readonly draftText: string
  readonly quotes: readonly QuoteChip[]
  readonly onReplaceDraftText: (nextText: string, nextCaret?: number) => void
  readonly onQuotesChange?: (next: readonly QuoteChip[]) => void
  readonly onRemoveQuote?: (id: string) => void
  readonly onFocusComposer?: () => void
}) {
  const { draftText, quotes, onReplaceDraftText, onQuotesChange, onRemoveQuote, onFocusComposer } = input
  const undoCacheRef = useRef(new Map<string, QuoteChip>())

  for (const chip of quotes) {
    rememberQuoteInUndoCache(undoCacheRef.current, chip)
  }

  const inlineReplacements: readonly MarkdownEditorInlineReplacement[] = useMemo(
    () => buildQuoteInlineReplacements(draftText, quotes),
    [draftText, quotes],
  )
  const preview = useInlineQuotePreview({ quotes })

  const syncWithDraftText = (nextText: string) => {
    const synced = syncQuotesWithDraftText(nextText, quotes, undoCacheRef.current, MAX_QUOTE_CHIPS)
    if (!synced.changed) return
    if (onQuotesChange) {
      onQuotesChange(synced.quotes)
      return
    }
    if (onRemoveQuote) {
      const nextIds = new Set(synced.quotes.map(item => item.id))
      for (const chip of quotes) {
        if (!nextIds.has(chip.id)) onRemoveQuote(chip.id)
      }
    }
  }

  const handleRemoveInlineQuote = (id: string) => {
    const existing = quotes.find(item => item.id === id)
    if (existing) rememberQuoteInUndoCache(undoCacheRef.current, existing)
    if (preview.activeChip?.id === id) preview.close()
    const stripped = removeInlineQuoteToken(draftText, id)
    if (stripped.removed) onReplaceDraftText(stripped.text, stripped.caret)
    if (onQuotesChange) onQuotesChange(removeQuoteChip(quotes, id))
    else onRemoveQuote?.(id)
    onFocusComposer?.()
  }

  return {
    inlineReplacements,
    preview,
    syncWithDraftText,
    handleRemoveInlineQuote,
  }
}

/**
 * Combined composer quote overlay for `ChatPane`:
 * renders ONLY non-inline MCP App `ui/update-model-context` context chips (never user/message
 * quotes!) plus the read-only hover/click preview popover for Shikitor inline quote pills.
 */
export function ChatComposerQuoteSurface({
  t,
  appContextChips,
  preview,
  anchorContainerRef,
  disabled = false,
  onRemove,
}: {
  readonly t: Copy
  readonly appContextChips: readonly QuoteChip[]
  readonly preview: InlineQuotePreviewController
  readonly anchorContainerRef?: RefObject<HTMLDivElement | null>
  readonly disabled?: boolean
  readonly onRemove: (id: string) => void
}) {
  return (
    <>
      {appContextChips.length > 0 && (
        <ComposerQuoteChips t={t} quotes={appContextChips} disabled={disabled} onRemove={onRemove} />
      )}
      <InlineQuotePreviewPopover t={t} preview={preview} anchorContainerRef={anchorContainerRef} />
    </>
  )
}

/**
 * Immutable context chip strip used exclusively for non-inline SEP-1865 MCP App
 * `ui/update-model-context` chips (user/message quotes live inline inside Shikitor `MarkdownEditor`).
 */
export function ComposerQuoteChips({
  t,
  quotes,
  disabled = false,
  onRemove,
}: {
  readonly t: Copy
  readonly quotes: readonly QuoteChip[]
  readonly disabled?: boolean
  readonly onRemove: (id: string) => void
}) {
  const [hoveredId, setHoveredId] = useState<string | undefined>(undefined)
  const [pinnedId, setPinnedId] = useState<string | undefined>(undefined)
  const containerRef = useRef<HTMLDivElement>(null)
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current !== undefined) {
      clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = undefined
    }
  }

  useEffect(() => () => clearHoverCloseTimer(), [])

  useEffect(() => {
    if (pinnedId && !quotes.some(item => item.id === pinnedId)) setPinnedId(undefined)
    if (hoveredId && !quotes.some(item => item.id === hoveredId)) setHoveredId(undefined)
  }, [quotes, pinnedId, hoveredId])

  useEffect(() => {
    if (!pinnedId) return
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node | null)) {
        setPinnedId(undefined)
        setHoveredId(undefined)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinnedId(undefined)
        setHoveredId(undefined)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [pinnedId])

  if (quotes.length === 0) return null

  const copy = resolveQuoteUiCopy(t)
  const activePreviewId = pinnedId ?? hoveredId
  const activeChip = activePreviewId ? quotes.find(item => item.id === activePreviewId) : undefined

  const openHover = (id: string) => {
    clearHoverCloseTimer()
    setHoveredId(id)
  }

  const scheduleHoverClose = (id: string) => {
    clearHoverCloseTimer()
    hoverCloseTimerRef.current = setTimeout(() => {
      hoverCloseTimerRef.current = undefined
      setHoveredId(current => (current === id ? undefined : current))
    }, HOVER_CLOSE_DELAY_MS)
  }

  return (
    <div
      ref={containerRef}
      className='cx-quote-chips-bar'
      role='list'
      aria-label={copy.listLabel}
      contentEditable={false}
      suppressContentEditableWarning
    >
      {quotes.map(chip => {
        const previewOpen = activePreviewId === chip.id
        const isPinned = pinnedId === chip.id
        return (
          <div
            key={chip.id}
            className='cx-quote-chip-wrap'
            role='listitem'
            data-quote-chip-id={chip.id}
            data-preview-open={previewOpen ? 'true' : undefined}
            onMouseEnter={() => openHover(chip.id)}
            onMouseLeave={() => scheduleHoverClose(chip.id)}
          >
            <div
              className='cx-quote-chip'
              contentEditable={false}
              suppressContentEditableWarning
              data-pinned={isPinned ? 'true' : undefined}
            >
              <button
                type='button'
                className='cx-quote-chip-trigger'
                aria-expanded={previewOpen}
                aria-label={`${copy.previewLabel(chip.roleLabel)}: ${chip.snippet}`}
                title={chip.snippet}
                onClick={() => {
                  clearHoverCloseTimer()
                  setPinnedId(current => (current === chip.id ? undefined : chip.id))
                }}
                onFocus={() => openHover(chip.id)}
                onBlur={event => {
                  const nextFocused = event.relatedTarget as Node | null
                  if (!containerRef.current?.contains(nextFocused)) {
                    scheduleHoverClose(chip.id)
                  }
                }}
              >
                <OpeningQuoteGlyph />
                <span className='cx-quote-chip-text'>{chip.snippet}</span>
              </button>
              <button
                type='button'
                className='cx-quote-chip-remove'
                disabled={disabled}
                aria-label={copy.removeLabel(chip.roleLabel, chip.snippet)}
                title={copy.removeLabel(chip.roleLabel, chip.snippet)}
                onClick={event => {
                  event.stopPropagation()
                  clearHoverCloseTimer()
                  if (pinnedId === chip.id) setPinnedId(undefined)
                  if (hoveredId === chip.id) setHoveredId(undefined)
                  onRemove(chip.id)
                }}
              >
                <CloseSmallIcon className='cx-quote-chip-remove-icon' />
              </button>
            </div>
          </div>
        )
      })}
      {activeChip && (
        <div
          className='cx-quote-preview-popover'
          role='dialog'
          aria-label={`${copy.previewLabel(activeChip.roleLabel)} (${copy.readonlyTag})`}
          contentEditable={false}
          suppressContentEditableWarning
          onMouseEnter={() => openHover(activeChip.id)}
          onMouseLeave={() => scheduleHoverClose(activeChip.id)}
        >
          <div className='cx-quote-preview-body' contentEditable={false} suppressContentEditableWarning>
            {activeChip.fullText}
          </div>
        </div>
      )}
    </div>
  )
}

type SentQuotePopoverLayout = {
  readonly alignEnd: boolean
  readonly placeBelow: boolean
}

function measureSentQuotePopoverLayout(anchor: HTMLElement | null): SentQuotePopoverLayout {
  if (!anchor || typeof window === 'undefined') {
    return { alignEnd: false, placeBelow: false }
  }
  const rect = anchor.getBoundingClientRect()
  const alignEnd = rect.left + MAX_POPOVER_WIDTH_PX > window.innerWidth - 16 && rect.right > MAX_POPOVER_WIDTH_PX / 2
  const placeBelow = rect.top < 160
  return { alignEnd, placeBelow }
}

/**
 * Inline read-only quote chips for rendering parsed sent quote envelopes inside user bubbles.
 * Renders as borderless, fill-free soft-blue inline text at rest; hovering or clicking reveals
 * a subtle rounded neutral highlight and a minimal floating preview popover with the full quote.
 */
export function SentQuoteChips({
  t,
  quotes,
  onJumpToQuote,
}: {
  readonly t: Copy
  readonly quotes: readonly ParsedSentQuote[]
  readonly onJumpToQuote?: (quote: ParsedSentQuote) => boolean | void
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | undefined>(undefined)
  const [pinnedIndex, setPinnedIndex] = useState<number | undefined>(undefined)
  const [popoverLayout, setPopoverLayout] = useState<SentQuotePopoverLayout>({
    alignEnd: false,
    placeBelow: false,
  })
  const containerRef = useRef<HTMLSpanElement>(null)
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current !== undefined) {
      clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = undefined
    }
  }

  useEffect(() => () => clearHoverCloseTimer(), [])

  useEffect(() => {
    if (pinnedIndex === undefined) return
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (target && containerRef.current?.contains(target)) return
      setPinnedIndex(undefined)
      setHoveredIndex(undefined)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinnedIndex(undefined)
        setHoveredIndex(undefined)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [pinnedIndex])

  if (quotes.length === 0) return null
  const copy = resolveQuoteUiCopy(t)
  const activeIndex = pinnedIndex ?? hoveredIndex

  const openHover = (index: number, anchor?: HTMLElement | null) => {
    clearHoverCloseTimer()
    if (anchor) setPopoverLayout(measureSentQuotePopoverLayout(anchor))
    setHoveredIndex(index)
  }

  const scheduleHoverClose = (index: number) => {
    clearHoverCloseTimer()
    hoverCloseTimerRef.current = setTimeout(() => {
      hoverCloseTimerRef.current = undefined
      setHoveredIndex(current => (current === index ? undefined : current))
    }, HOVER_CLOSE_DELAY_MS)
  }

  return (
    <span ref={containerRef} className='cx-sent-quote-chips' role='list' aria-label={copy.listLabel}>
      {quotes.map((quote, index) => {
        const isOpen = activeIndex === index
        const isPinned = pinnedIndex === index
        const roleLabel = quote.roleLabel || copy.listLabel
        return (
          <span
            key={`${quote.roleLabel ?? 'q'}-${index}`}
            className='cx-sent-quote-item'
            role='listitem'
            data-quote-role={quote.roleLabel || undefined}
            data-jumpable={onJumpToQuote ? 'true' : undefined}
            data-preview-open={isOpen ? 'true' : undefined}
            data-pinned={isPinned ? 'true' : undefined}
            onMouseEnter={event => openHover(index, event.currentTarget)}
            onMouseLeave={() => scheduleHoverClose(index)}
          >
            <button
              type='button'
              className='cx-sent-quote-summary'
              aria-expanded={isOpen}
              aria-label={`${copy.previewLabel(roleLabel)}: ${quote.snippet}`}
              onClick={event => {
                clearHoverCloseTimer()
                if (onJumpToQuote?.(quote) === true) {
                  setPinnedIndex(undefined)
                  setHoveredIndex(undefined)
                  return
                }
                setPopoverLayout(measureSentQuotePopoverLayout(event.currentTarget))
                setPinnedIndex(current => (current === index ? undefined : index))
              }}
              onFocus={event => openHover(index, event.currentTarget)}
              onBlur={event => {
                const nextFocused = event.relatedTarget as Node | null
                if (!containerRef.current?.contains(nextFocused)) {
                  scheduleHoverClose(index)
                }
              }}
            >
              <OpeningQuoteGlyph className='cx-quote-chip-glyph' />
              <span className='cx-quote-chip-text'>
                {buildInlineQuoteLabel(quote.snippet, SENT_QUOTE_DISPLAY_MAX_CHARS)}
              </span>
            </button>
            {isOpen && (
              <div
                className='cx-quote-preview-popover cx-sent-quote-popover'
                data-align={popoverLayout.alignEnd ? 'end' : undefined}
                data-placement={popoverLayout.placeBelow ? 'bottom' : undefined}
                role='dialog'
                aria-label={`${copy.previewLabel(roleLabel)} (${copy.readonlyTag})`}
                onMouseEnter={() => openHover(index)}
                onMouseLeave={() => scheduleHoverClose(index)}
              >
                <div className='cx-quote-preview-body'>{quote.fullText}</div>
              </div>
            )}
          </span>
        )
      })}
    </span>
  )
}
