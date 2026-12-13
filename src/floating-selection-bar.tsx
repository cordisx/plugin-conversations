import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { Copy } from './locales.js'
import { CloseSmallIcon, CommentIcon, CopyIcon, QuoteIcon } from './message-action-icons.js'
import { sliceWellFormedUtf16 } from './message-annotations.js'
import type { MessageCommentTarget } from './message-interactions.js'
import {
  computeFloatingSelectionPosition,
  type FloatingSelectionLayout,
  type SelectionRect,
} from './message-ui-geometry.js'
import type { Ref } from './session.js'

export { computeFloatingSelectionPosition, type FloatingSelectionLayout, type SelectionRect }

export type CapturedMessageSelection = {
  readonly sessionRef: Ref
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly excerpt: string
  readonly originSummary?: string
  readonly startOffset?: number
  readonly endOffset?: number
  readonly occurrenceIndex?: number
  readonly occurrenceCount?: number
  readonly occurrenceContext?: string
  readonly anchorRect: SelectionRect
}

function liveSelectionRectInsideItem(container: HTMLElement | null, itemId: string): SelectionRect | undefined {
  if (!container || typeof window === 'undefined') return undefined
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return undefined
  const article = Array.from(container.querySelectorAll<HTMLElement>('[data-item-id]'))
    .find(el => el.dataset.itemId === itemId)
  if (!article) return undefined
  const anchorNode = sel.anchorNode
  const focusNode = sel.focusNode
  if (!anchorNode || !focusNode || !article.contains(anchorNode) || !article.contains(focusNode)) return undefined
  const range = sel.getRangeAt(0)
  const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0)
  if (rects.length > 0) {
    let top = rects[0]!.top
    let bottom = rects[0]!.bottom
    let left = rects[0]!.left
    let right = rects[0]!.right
    for (const r of rects) {
      if (r.top < top) top = r.top
      if (r.bottom > bottom) bottom = r.bottom
      if (r.left < left) left = r.left
      if (r.right > right) right = r.right
    }
    return { top, bottom, left, right }
  }
  const rect = range.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return undefined
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

type Props = {
  readonly t: Copy
  readonly selection: CapturedMessageSelection | undefined
  readonly disabled: boolean
  readonly containerRef: RefObject<HTMLDivElement | null>
  readonly barRef: RefObject<HTMLDivElement | null>
  readonly onCopy: (text: string) => void
  readonly onQuote?: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
  }) => void
  readonly onAddAnnotation?: (target: MessageCommentTarget, comment: string) => string | undefined
  readonly onDismiss: () => void
}

export function FloatingSelectionBar({
  t,
  selection,
  disabled,
  containerRef,
  barRef,
  onCopy,
  onQuote,
  onAddAnnotation,
  onDismiss,
}: Props) {
  const [annotating, setAnnotating] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [commentError, setCommentError] = useState('')
  const [layout, setLayout] = useState<FloatingSelectionLayout | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dismissBar = (restoreFocusToMessage: boolean) => {
    const hadFocus = Boolean(barRef.current?.contains(document.activeElement))
    const itemId = selection?.itemId
    onDismiss()
    if (!restoreFocusToMessage || !hadFocus || !itemId) return
    requestAnimationFrame(() => {
      const container = containerRef.current
      if (!container) return
      const article = Array.from(container.querySelectorAll<HTMLElement>('[data-item-id]'))
        .find(el => el.dataset.itemId === itemId)
      const fallbackTarget = article?.querySelector<HTMLElement>('.cx-msg-icon-btn:not(:disabled)')
        ?? article?.closest<HTMLElement>('section.cx-turn')
      if (fallbackTarget?.isConnected) fallbackTarget.focus({ preventScroll: true })
    })
  }
  const latestDismiss = useRef(dismissBar)
  latestDismiss.current = dismissBar

  const selectionKey = selection
    ? `${selection.itemId}:${selection.startOffset ?? ''}:${selection.endOffset ?? ''}:${
      selection.occurrenceIndex ?? ''
    }:${selection.excerpt}`
    : ''

  useEffect(() => {
    setAnnotating(false)
    setCommentText('')
    setCommentError('')
  }, [selectionKey])

  useEffect(() => {
    if (annotating) {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [annotating])

  const measure = () => {
    if (!selection || !barRef.current) {
      setLayout(null)
      return
    }
    const rect = liveSelectionRectInsideItem(containerRef.current, selection.itemId) ?? selection.anchorRect
    const barRect = barRef.current.getBoundingClientRect()
    const containerRect = containerRef.current?.getBoundingClientRect()
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    setLayout(
      computeFloatingSelectionPosition({
        selectionRect: rect,
        barWidth: barRect.width || (annotating ? 288 : 220),
        barHeight: barRect.height || (annotating ? 164 : 38),
        viewportWidth,
        viewportHeight,
        containerBounds: containerRect
          ? {
            top: containerRect.top,
            bottom: containerRect.bottom,
            left: containerRect.left,
            right: containerRect.right,
          }
          : undefined,
      }),
    )
  }

  useLayoutEffect(() => {
    measure()
  }, [selectionKey, annotating, commentError])

  useEffect(() => {
    if (!selection) return
    const onScrollOrResize = () => measure()
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && barRef.current?.contains(event.target)) return
      if (annotating) return
      // Let message mouseup recompute a fresh selection; dismiss if clicking outside selectable text.
      if (event.target instanceof Element && event.target.closest('.cx-message-selectable')) return
      latestDismiss.current(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (annotating) {
        setAnnotating(false)
        setCommentError('')
      } else {
        latestDismiss.current(true)
      }
    }
    const container = containerRef.current
    container?.addEventListener('scroll', onScrollOrResize, { passive: true })
    window.addEventListener('resize', onScrollOrResize)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      container?.removeEventListener('scroll', onScrollOrResize)
      window.removeEventListener('resize', onScrollOrResize)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [selectionKey, annotating])

  if (!selection) return null

  const target: MessageCommentTarget = {
    sessionRef: selection.sessionRef,
    turnId: selection.turnId,
    itemId: selection.itemId,
    role: selection.role,
    excerpt: selection.excerpt,
    ...(selection.originSummary ? { originSummary: selection.originSummary } : {}),
    ...(selection.startOffset !== undefined ? { startOffset: selection.startOffset } : {}),
    ...(selection.endOffset !== undefined ? { endOffset: selection.endOffset } : {}),
    ...(selection.occurrenceIndex !== undefined && selection.occurrenceCount !== undefined
      ? { occurrenceIndex: selection.occurrenceIndex, occurrenceCount: selection.occurrenceCount }
      : {}),
    ...(selection.occurrenceContext ? { occurrenceContext: selection.occurrenceContext } : {}),
  }

  const submitQuickAnnotation = () => {
    if (!onAddAnnotation) return
    const error = onAddAnnotation(target, commentText)
    if (error) {
      setCommentError(error)
      return
    }
    setAnnotating(false)
    setCommentText('')
    setCommentError('')
    dismissBar(true)
  }

  const previewExcerpt = selection.excerpt.length > 96
    ? `${sliceWellFormedUtf16(selection.excerpt, 95).trimEnd()}…`
    : selection.excerpt

  return (
    <div
      ref={barRef}
      className={annotating ? 'cx-floating-selection-bar cx-floating-selection-editor' : 'cx-floating-selection-bar'}
      role={annotating ? 'dialog' : 'toolbar'}
      aria-label={t('message.selection.actions')}
      data-positioned={layout?.visible ? 'true' : undefined}
      data-side={layout?.side ?? 'top'}
      style={{
        left: `${layout?.left ?? selection.anchorRect.left}px`,
        top: `${layout?.top ?? selection.anchorRect.top}px`,
      }}
    >
      {!annotating
        ? (
          <div className='cx-floating-selection-actions'>
            {onQuote && (
              <button
                type='button'
                className='cx-floating-sel-btn'
                disabled={disabled}
                aria-label={t('message.quote.selection')}
                title={t('message.quote.selection')}
                onMouseDown={event => event.preventDefault()}
                onClick={() => {
                  onQuote({
                    excerpt: selection.excerpt,
                    role: selection.role,
                    originSummary: selection.originSummary,
                  })
                  onDismiss()
                }}
              >
                <QuoteIcon />
                <span>{t('message.quote')}</span>
              </button>
            )}
            {onAddAnnotation && (
              <button
                type='button'
                className='cx-floating-sel-btn cx-floating-sel-btn-accent'
                disabled={disabled}
                aria-label={t('message.comment.selection')}
                title={t('message.comment.selection')}
                onMouseDown={event => event.preventDefault()}
                onClick={() => {
                  setCommentError('')
                  setAnnotating(true)
                }}
              >
                <CommentIcon />
                <span>{t('annotations.title')}</span>
              </button>
            )}
            <button
              type='button'
              className='cx-floating-sel-btn cx-floating-sel-icon'
              aria-label={t('message.copy.selection')}
              title={t('message.copy.selection')}
              onMouseDown={event => event.preventDefault()}
              onClick={() => {
                onCopy(selection.excerpt)
                dismissBar(true)
              }}
            >
              <CopyIcon />
            </button>
            <button
              type='button'
              className='cx-floating-sel-btn cx-floating-sel-icon'
              aria-label={t('cancel')}
              title={t('cancel')}
              onMouseDown={event => event.preventDefault()}
              onClick={() => dismissBar(true)}
            >
              <CloseSmallIcon />
            </button>
          </div>
        )
        : (
          <div className='cx-floating-annotation-form'>
            <div className='cx-floating-annotation-head'>
              <span className='cx-floating-annotation-quote' title={selection.excerpt}>
                “{previewExcerpt}”
              </span>
              <button
                type='button'
                className='cx-floating-sel-btn cx-floating-sel-icon'
                aria-label={t('cancel')}
                title={t('cancel')}
                onClick={() => {
                  setAnnotating(false)
                  setCommentError('')
                }}
              >
                <CloseSmallIcon />
              </button>
            </div>
            <textarea
              ref={inputRef}
              className='cx-chat-input cx-floating-annotation-input'
              aria-label={t('message.comment.selection')}
              placeholder={t('note.placeholder')}
              disabled={disabled}
              maxLength={2000}
              value={commentText}
              onChange={event => {
                setCommentText(event.currentTarget.value)
                if (commentError) setCommentError('')
              }}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  submitQuickAnnotation()
                }
              }}
            />
            {commentError && <p className='cx-annotation-error' role='alert'>{commentError}</p>}
            <div className='cx-floating-annotation-actions'>
              <Button
                variant='ghost'
                onClick={() => {
                  setAnnotating(false)
                  setCommentError('')
                }}
              >
                {t('cancel')}
              </Button>
              <Button
                variant='primary'
                disabled={disabled || commentText.trim().length === 0}
                onClick={submitQuickAnnotation}
              >
                {t('annotations.save')}
              </Button>
            </div>
          </div>
        )}
    </div>
  )
}
