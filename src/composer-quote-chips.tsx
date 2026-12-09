import { useEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { CloseSmallIcon } from './message-action-icons.js'
import type { ParsedSentQuote, QuoteChip } from './quote-attachment.js'
import './composer-quote-chips.css'

const HOVER_CLOSE_DELAY_MS = 180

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

/**
 * Antigravity-style immutable collapsed quote tags rendered inside the top of the composer box.
 * Each chip is strictly non-editable (`contentEditable={false}`), displays a crisp `❝` glyph +
 * single-line truncated snippet, supports read-only hover/click full-text preview, and can be
 * removed cleanly via `×` (or Backspace at offset 0 on an empty composer input).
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
  const activeSourceMeta = activeChip
    ? (activeChip.originSummary ? `${activeChip.roleLabel} · ${activeChip.originSummary}` : activeChip.roleLabel)
    : ''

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
          aria-label={copy.previewLabel(activeChip.roleLabel)}
          contentEditable={false}
          suppressContentEditableWarning
          onMouseEnter={() => openHover(activeChip.id)}
          onMouseLeave={() => scheduleHoverClose(activeChip.id)}
        >
          <div className='cx-quote-preview-header'>
            <span className='cx-quote-preview-source-wrap'>
              <OpeningQuoteGlyph className='cx-quote-preview-glyph' />
              <span className='cx-quote-preview-source'>{activeSourceMeta}</span>
            </span>
            <span className='cx-quote-preview-actions'>
              <span className='cx-quote-preview-readonly'>{copy.readonlyTag}</span>
              {pinnedId === activeChip.id && (
                <button
                  type='button'
                  className='cx-quote-preview-close'
                  aria-label={copy.closePreviewLabel}
                  title={copy.closePreviewLabel}
                  onClick={() => {
                    setPinnedId(undefined)
                    setHoveredId(undefined)
                  }}
                >
                  <CloseSmallIcon className='cx-quote-chip-remove-icon' />
                </button>
              )}
            </span>
          </div>
          <div className='cx-quote-preview-body' contentEditable={false} suppressContentEditableWarning>
            {activeChip.fullText}
          </div>
        </div>
      )}
    </div>
  )
}

/** Optional read-only quote chip strip for rendering parsed sent quote envelopes inside user bubbles. */
export function SentQuoteChips({
  t,
  quotes,
}: {
  readonly t: Copy
  readonly quotes: readonly ParsedSentQuote[]
}) {
  if (quotes.length === 0) return null
  const copy = resolveQuoteUiCopy(t)
  return (
    <div className='cx-sent-quote-chips' role='list' aria-label={copy.listLabel}>
      {quotes.map((quote, index) => (
        <details key={`${quote.roleLabel ?? 'q'}-${index}`} className='cx-sent-quote-item' role='listitem'>
          <summary className='cx-sent-quote-summary'>
            <OpeningQuoteGlyph className='cx-quote-chip-glyph' />
            <span className='cx-quote-chip-text'>{quote.snippet}</span>
          </summary>
          <div className='cx-sent-quote-full'>
            {quote.roleLabel && <div className='cx-sent-quote-role'>{quote.roleLabel}</div>}
            <div className='cx-quote-preview-body'>{quote.fullText}</div>
          </div>
        </details>
      ))}
    </div>
  )
}
