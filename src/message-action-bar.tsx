import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import { SelectedCheck, TriggerCaret } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  CloseSmallIcon,
  CodeIcon,
  CommentIcon,
  CopyIcon,
  DeleteTrashIcon,
  EditDraftIcon,
  FullscreenIcon,
  MoreDotsIcon,
  MultiSelectIcon,
  NewChatBranchIcon,
  QuoteIcon,
  TraceAnalyticsIcon,
} from './message-action-icons.js'
import { sliceWellFormedUtf16 } from './message-annotations.js'
import { extractFencedCodeBlocks, type MessageCommentTarget } from './message-interactions.js'
import { MessageTimestampBadge } from './message-timestamp-badge.js'
import { type MessageActionKind, partitionMessageActions } from './message-ui-geometry.js'
import type { DraftAnnotation } from './session.js'

export { type MessageActionKind, partitionMessageActions }

type Props = {
  readonly t: Copy
  readonly body: string
  readonly role: 'user-message' | 'assistant-message'
  readonly originSummary?: string
  readonly messageId?: string
  readonly timestampMs?: number
  readonly disabled: boolean
  readonly onCopy: (text: string) => void
  readonly onCopyTimestampText?: (text: string) => Promise<void> | void
  readonly onQuote?: (excerpt: string) => void
  readonly onComment?: (excerpt: string) => void
  readonly onDiscussInSideChat?: (excerpt: string) => void
  readonly onEditAsDraft?: () => void
  readonly onEnterMultiSelect?: () => void
  readonly onViewInTrace?: () => void
  readonly onViewFullscreen?: () => void
}

export function MessageActionBar({
  t,
  body,
  role,
  originSummary,
  messageId,
  timestampMs,
  disabled,
  onCopy,
  onCopyTimestampText,
  onQuote,
  onComment,
  onDiscussInSideChat,
  onEditAsDraft,
  onEnterMultiSelect,
  onViewInTrace,
  onViewFullscreen,
}: Props) {
  const [moreOpen, setMoreOpen] = useState(false)
  const [timestampDetailOpen, setTimestampDetailOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const codeBlocks = useMemo(() => extractFencedCodeBlocks(body), [body])
  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
  }, [])
  if (!body.trim()) return null

  const triggerCopy = () => {
    onCopy(body)
    setCopied(true)
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = undefined
      setCopied(false)
    }, 1500)
  }

  const roleLabel = role === 'user-message' ? t('user') : t('assistant')
  const { overflow } = partitionMessageActions({
    hasCodeBlocks: codeBlocks.length > 0,
    canEditAsDraft: onEditAsDraft !== undefined,
    canMultiSelect: onEnterMultiSelect !== undefined,
    canViewInTrace: onViewInTrace !== undefined,
  })
  const hasMoreMenuItems = codeBlocks.length > 0
    || onEnterMultiSelect !== undefined
    || onViewFullscreen !== undefined
    || onViewInTrace !== undefined
    || overflow.length > 0

  const closeMore = (restoreFocus: boolean) => {
    setMoreOpen(false)
    if (restoreFocus) {
      queueMicrotask(() => {
        if (moreBtnRef.current?.isConnected) moreBtnRef.current.focus({ preventScroll: true })
      })
    }
  }

  const handleMoreKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    )
    if (items.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
      ? items.length - 1
      : event.key === 'ArrowDown'
      ? (current < 0 ? 0 : (current + 1) % items.length)
      : (current <= 0 ? items.length - 1 : current - 1)
    items[next]?.focus()
  }

  return (
    <div className='cx-message-controls'>
      <div
        className='cx-message-actions'
        role='group'
        aria-label={`${roleLabel} ${t('message.actions')}`}
        data-menu-open={moreOpen || timestampDetailOpen ? 'true' : undefined}
      >
        <button
          type='button'
          className='cx-msg-icon-btn'
          data-copied={copied ? 'true' : undefined}
          aria-label={`${copied ? t('message.copied') : t('message.copy')} (${roleLabel})`}
          title={copied ? t('message.copied') : t('message.copy')}
          onClick={triggerCopy}
        >
          {copied ? <SelectedCheck /> : <CopyIcon />}
        </button>
        {onQuote && (
          <button
            type='button'
            className='cx-msg-icon-btn'
            disabled={disabled}
            aria-label={`${t('message.quote')} (${roleLabel})`}
            title={t('message.quote')}
            onClick={() => onQuote(body)}
          >
            <QuoteIcon />
          </button>
        )}
        {onComment && (
          <button
            type='button'
            className='cx-msg-icon-btn'
            disabled={disabled}
            aria-label={`${t('message.comment')} (${roleLabel}${originSummary ? ` · ${originSummary}` : ''})`}
            title={t('message.comment')}
            onClick={() => onComment(body)}
          >
            <CommentIcon />
          </button>
        )}
        {onDiscussInSideChat && (
          <button
            type='button'
            className='cx-msg-icon-btn'
            data-msg-action='discuss-in-side'
            disabled={disabled}
            aria-label={`${t('side.conv.discuss.action')} (${roleLabel})`}
            title={t('side.conv.discuss.action')}
            onClick={() => onDiscussInSideChat(body)}
          >
            <NewChatBranchIcon />
          </button>
        )}
        {onEditAsDraft && (
          <button
            type='button'
            className='cx-msg-icon-btn'
            disabled={disabled}
            aria-label={`${t('message.edit.draft')} (${roleLabel})`}
            title={t('message.edit.draft')}
            onClick={onEditAsDraft}
          >
            <EditDraftIcon />
          </button>
        )}
        {hasMoreMenuItems && (
          <ComposerPopover
            open={moreOpen}
            onOpenChange={setMoreOpen}
            placement='bottom'
            align={role === 'user-message' ? 'end' : 'start'}
            role='menu'
            aria-label={t('message.more')}
            className='cx-msg-more-menu'
            trigger={
              <button
                ref={moreBtnRef}
                type='button'
                className='cx-msg-icon-btn'
                aria-label={`${t('message.more')} (${roleLabel})`}
                title={t('message.more')}
                aria-haspopup='menu'
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen(current => !current)}
              >
                <MoreDotsIcon />
              </button>
            }
            content={
              <div className='cx-msg-more-list' onKeyDown={handleMoreKeyDown}>
                {onEnterMultiSelect && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-context-menu-item'
                    data-menu-action='multi-select'
                    onClick={() => {
                      closeMore(false)
                      onEnterMultiSelect()
                    }}
                  >
                    <span className='cx-context-menu-icon' aria-hidden='true'>
                      <MultiSelectIcon />
                    </span>
                    <span className='cx-context-menu-label'>{t('multiselect.enter')}</span>
                  </button>
                )}
                {codeBlocks.length > 0 && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-context-menu-item'
                    data-menu-action='copy-code'
                    onClick={() => {
                      closeMore(true)
                      onCopy(codeBlocks.join('\n\n'))
                    }}
                  >
                    <span className='cx-context-menu-icon' aria-hidden='true'>
                      <CodeIcon />
                    </span>
                    <span className='cx-context-menu-label'>{t('message.copy.code')}</span>
                  </button>
                )}
                {onViewFullscreen && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-context-menu-item'
                    data-menu-action='view-fullscreen'
                    onClick={() => {
                      closeMore(false)
                      onViewFullscreen()
                    }}
                  >
                    <span className='cx-context-menu-icon' aria-hidden='true'>
                      <FullscreenIcon />
                    </span>
                    <span className='cx-context-menu-label'>{t('message.fullscreen')}</span>
                  </button>
                )}
                {onViewInTrace && (
                  <>
                    {(onEnterMultiSelect || codeBlocks.length > 0 || onViewFullscreen) && (
                      <div className='cx-context-menu-divider' role='separator' />
                    )}
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-context-menu-item'
                      data-menu-action='view-in-trace'
                      onClick={() => {
                        closeMore(false)
                        onViewInTrace()
                      }}
                    >
                      <span className='cx-context-menu-icon' aria-hidden='true'>
                        <TraceAnalyticsIcon />
                      </span>
                      <span className='cx-context-menu-label'>{t('message.view.in.trace')}</span>
                    </button>
                  </>
                )}
              </div>
            }
          />
        )}
        {timestampMs !== undefined && (
          <MessageTimestampBadge
            t={t}
            timestampMs={timestampMs}
            messageId={messageId}
            onCopyText={onCopyTimestampText}
            onDetailOpenChange={setTimestampDetailOpen}
          />
        )}
      </div>
    </div>
  )
}

export function CommentTargetPreview({
  t,
  target,
  onClear,
}: {
  readonly t: Copy
  readonly target: MessageCommentTarget
  readonly onClear?: () => void
}) {
  const roleLabel = target.role === 'user-message' ? t('user') : t('assistant')
  const preview = target.excerpt.length > 140
    ? `${sliceWellFormedUtf16(target.excerpt, 139).trimEnd()}…`
    : target.excerpt
  const offsetRange = target.startOffset !== undefined && target.endOffset !== undefined
    ? `[${target.startOffset}..${target.endOffset}]`
    : target.occurrenceIndex !== undefined && target.occurrenceCount !== undefined
    ? `#${target.occurrenceIndex}/${target.occurrenceCount}`
    : undefined
  return (
    <div className='cx-comment-target' role='region' aria-label={t('message.comment.target')}>
      <div className='cx-comment-target-head'>
        <span className='cx-comment-target-meta'>
          <strong>{roleLabel}</strong>
          <code>{target.turnId}</code>
          {offsetRange && <code title={target.occurrenceContext}>{offsetRange}</code>}
          {target.originSummary && (
            <span className='cx-comment-origin' title={t('message.origin.provenance.only')}>
              {target.originSummary}
            </span>
          )}
        </span>
        {onClear && (
          <button
            type='button'
            className='cx-msg-icon-btn cx-msg-icon-btn-sm'
            aria-label={t('message.comment.clear')}
            title={t('message.comment.clear')}
            onClick={onClear}
          >
            <CloseSmallIcon />
          </button>
        )}
      </div>
      <blockquote className='cx-comment-target-excerpt' title={target.excerpt}>{preview}</blockquote>
    </div>
  )
}

const HOVER_CLOSE_MS = 160
const NEXT_CARD_CONTROL_SELECTOR =
  '.cx-annotation-item button:not(:disabled), .cx-annotations-card-head button:not(:disabled)'

/**
 * Compact composer-internal annotation badge (with exact count) + floating manager card
 * supporting independent view, add, edit, and delete of multiple source-linked annotations.
 */
export function ComposerAnnotationsBar({
  t,
  annotations,
  pendingTarget,
  composerOpen,
  openAddSeq = 0,
  disabled,
  onOpenChange,
  onClearPendingTarget,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onFocusComposer,
}: {
  readonly t: Copy
  readonly annotations: readonly DraftAnnotation[]
  readonly pendingTarget?: MessageCommentTarget
  readonly composerOpen: boolean
  readonly openAddSeq?: number
  readonly disabled: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onClearPendingTarget: () => void
  readonly onAddAnnotation: (comment: string, target?: MessageCommentTarget) => string | undefined
  readonly onUpdateAnnotation: (id: string, comment: string) => string | undefined
  readonly onDeleteAnnotation: (id: string) => void
  readonly onFocusComposer?: () => void
}) {
  const [hoveredOpen, setHoveredOpen] = useState(false)
  const [addingNew, setAddingNew] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [editComment, setEditComment] = useState('')
  const [error, setError] = useState('')
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pillBtnRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const newInputRef = useRef<HTMLTextAreaElement>(null)
  const editInputRef = useRef<HTMLTextAreaElement>(null)

  const clearHoverTimer = () => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }

  useEffect(() => () => clearHoverTimer(), [])

  useEffect(() => {
    if (openAddSeq > 0) {
      setAddingNew(true)
      setEditingId(undefined)
      setError('')
      requestAnimationFrame(() => newInputRef.current?.focus())
    }
  }, [openAddSeq])

  useEffect(() => {
    if (pendingTarget) {
      setAddingNew(true)
      setEditingId(undefined)
      setError('')
      requestAnimationFrame(() => newInputRef.current?.focus())
    }
  }, [pendingTarget])

  useEffect(() => {
    if (composerOpen && addingNew) {
      requestAnimationFrame(() => newInputRef.current?.focus())
    }
  }, [composerOpen, addingNew])

  useEffect(() => {
    if (editingId) {
      requestAnimationFrame(() => editInputRef.current?.focus())
    }
  }, [editingId])

  useEffect(() => {
    if (editingId && !annotations.some(item => item.id === editingId)) {
      setEditingId(undefined)
      setEditComment('')
    }
  }, [annotations, editingId])

  const isInteracting = addingNew || editingId !== undefined || pendingTarget !== undefined
  const isOpen = composerOpen || hoveredOpen

  if (annotations.length === 0 && !composerOpen && !pendingTarget) return null

  const scheduleHoverClose = () => {
    if (composerOpen || isInteracting) return
    clearHoverTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined
      setHoveredOpen(false)
    }, HOVER_CLOSE_MS)
  }

  const handlePopoverOpenChange = (next: boolean) => {
    clearHoverTimer()
    setHoveredOpen(false)
    onOpenChange(next)
    if (!next) {
      setAddingNew(false)
      setNewComment('')
      setEditingId(undefined)
      setEditComment('')
      setError('')
      onClearPendingTarget()
    }
  }

  const submitNew = () => {
    const err = onAddAnnotation(newComment, pendingTarget)
    if (err) {
      setError(err)
      return
    }
    setNewComment('')
    setAddingNew(false)
    setError('')
    onClearPendingTarget()
  }

  const submitEdit = (id: string) => {
    const err = onUpdateAnnotation(id, editComment)
    if (err) {
      setError(err)
      return
    }
    setEditingId(undefined)
    setEditComment('')
    setError('')
  }

  const latestPreview = annotations.at(-1)?.comment.replace(/\s+/gu, ' ').trim()
  const pillSummary = latestPreview && latestPreview.length > 42
    ? `${latestPreview.slice(0, 41)}…`
    : latestPreview

  return (
    <div className='cx-composer-annotations-bar'>
      <ComposerPopover
        open={isOpen}
        onOpenChange={handlePopoverOpenChange}
        placement='top'
        align='start'
        role='dialog'
        aria-label={t('annotations.title')}
        className='cx-annotations-popover'
        trigger={
          <button
            ref={pillBtnRef}
            type='button'
            className='cx-annotations-pill'
            aria-expanded={isOpen}
            aria-haspopup='dialog'
            aria-label={`${t('annotations.entry')} (${annotations.length})`}
            title={t('annotations.entry')}
            onPointerEnter={event => {
              if (event.pointerType !== 'touch' && annotations.length > 0) {
                clearHoverTimer()
                setHoveredOpen(true)
              }
            }}
            onPointerLeave={event => {
              if (event.pointerType !== 'touch') scheduleHoverClose()
            }}
            onClick={() => {
              clearHoverTimer()
              if (composerOpen) {
                handlePopoverOpenChange(false)
              } else {
                setHoveredOpen(false)
                onOpenChange(true)
              }
            }}
          >
            <CommentIcon className='cx-annotations-pill-icon' />
            <span className='cx-annotations-pill-label'>{t('annotations.title')}</span>
            <span className='cx-annotations-count' data-annotation-count={annotations.length}>
              {annotations.length}
            </span>
            {pillSummary && <span className='cx-annotations-pill-preview'>{pillSummary}</span>}
            <TriggerCaret />
          </button>
        }
        content={
          <div
            ref={cardRef}
            className='cx-annotations-card'
            tabIndex={-1}
            onPointerEnter={event => {
              if (event.pointerType !== 'touch') clearHoverTimer()
            }}
            onPointerLeave={event => {
              if (event.pointerType !== 'touch') scheduleHoverClose()
            }}
          >
            <div className='cx-annotations-card-head'>
              <div className='cx-annotations-card-title'>
                <strong>{t('annotations.title')}</strong>
                <span className='cx-annotations-count'>{annotations.length}</span>
              </div>
              <div className='cx-annotations-card-head-actions'>
                {!addingNew && (
                  <button
                    type='button'
                    className='cx-annotations-text-btn'
                    disabled={disabled}
                    onClick={() => {
                      onOpenChange(true)
                      setAddingNew(true)
                      setEditingId(undefined)
                      setError('')
                    }}
                  >
                    + {t('annotations.add')}
                  </button>
                )}
                <button
                  type='button'
                  className='cx-msg-icon-btn cx-msg-icon-btn-sm'
                  aria-label={t('cancel')}
                  title={t('cancel')}
                  onClick={() => {
                    const hasRemaining = annotations.length > 0
                    handlePopoverOpenChange(false)
                    requestAnimationFrame(() => {
                      if (hasRemaining && pillBtnRef.current?.isConnected) {
                        pillBtnRef.current.focus({ preventScroll: true })
                      } else {
                        onFocusComposer?.()
                      }
                    })
                  }}
                >
                  <CloseSmallIcon />
                </button>
              </div>
            </div>

            {error && <p className='cx-annotation-error' role='alert'>{error}</p>}

            {(addingNew || pendingTarget) && (
              <div className='cx-annotation-editor'>
                {pendingTarget
                  ? (
                    <CommentTargetPreview
                      t={t}
                      target={pendingTarget}
                      onClear={onClearPendingTarget}
                    />
                  )
                  : <span className='cx-annotation-kind-badge'>{t('annotations.general')}</span>}
                <textarea
                  ref={newInputRef}
                  className='cx-chat-input cx-annotation-textarea'
                  aria-label={t('annotations.add')}
                  placeholder={t('note.placeholder')}
                  disabled={disabled}
                  maxLength={2000}
                  value={newComment}
                  onChange={event => {
                    setNewComment(event.currentTarget.value)
                    if (error) setError('')
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      event.stopPropagation()
                      setAddingNew(false)
                      setNewComment('')
                      setError('')
                      onClearPendingTarget()
                      if (annotations.length === 0) {
                        handlePopoverOpenChange(false)
                        requestAnimationFrame(() => onFocusComposer?.())
                      }
                      return
                    }
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      submitNew()
                    }
                  }}
                />
                <div className='cx-annotation-editor-actions'>
                  <Button
                    variant='ghost'
                    onClick={() => {
                      setAddingNew(false)
                      setNewComment('')
                      setError('')
                      onClearPendingTarget()
                      if (annotations.length === 0) handlePopoverOpenChange(false)
                    }}
                  >
                    {t('cancel')}
                  </Button>
                  <Button
                    variant='primary'
                    disabled={disabled || newComment.trim().length === 0}
                    onClick={submitNew}
                  >
                    {t('annotations.save')}
                  </Button>
                </div>
              </div>
            )}

            <div className='cx-annotations-list'>
              {annotations.length === 0 && !addingNew && !pendingTarget && (
                <p className='cx-annotations-empty'>{t('annotations.empty')}</p>
              )}
              {annotations.map(item => {
                const isEditing = editingId === item.id
                return (
                  <div key={item.id} className='cx-annotation-item' data-annotation-id={item.id}>
                    <div className='cx-annotation-item-head'>
                      <span className='cx-annotation-item-source'>
                        {item.target
                          ? (
                            <>
                              <strong>
                                {item.target.role === 'user-message' ? t('user') : t('assistant')}
                              </strong>
                              {item.target.startOffset !== undefined && item.target.endOffset !== undefined
                                ? <code>[{item.target.startOffset}..{item.target.endOffset}]</code>
                                : item.target.occurrenceIndex !== undefined && item.target.occurrenceCount !== undefined
                                ? (
                                  <code title={item.target.occurrenceContext}>
                                    #{item.target.occurrenceIndex}/{item.target.occurrenceCount}
                                  </code>
                                )
                                : null}
                            </>
                          )
                          : <span className='cx-annotation-kind-badge'>{t('annotations.general')}</span>}
                      </span>
                      {!isEditing && (
                        <div className='cx-annotation-item-actions'>
                          <button
                            type='button'
                            className='cx-msg-icon-btn cx-msg-icon-btn-sm'
                            disabled={disabled}
                            aria-label={t('annotations.edit')}
                            title={t('annotations.edit')}
                            onClick={() => {
                              onOpenChange(true)
                              setAddingNew(false)
                              setEditingId(item.id)
                              setEditComment(item.comment)
                              setError('')
                            }}
                          >
                            <EditDraftIcon />
                          </button>
                          <button
                            type='button'
                            className='cx-msg-icon-btn cx-msg-icon-btn-sm cx-msg-icon-btn-danger'
                            disabled={disabled}
                            aria-label={t('annotations.delete')}
                            title={t('annotations.delete')}
                            onClick={() => {
                              setError('')
                              const remaining = annotations.length - 1
                              onDeleteAnnotation(item.id)
                              if (remaining === 0 && !addingNew && !pendingTarget) {
                                handlePopoverOpenChange(false)
                                requestAnimationFrame(() => onFocusComposer?.())
                              } else {
                                requestAnimationFrame(() => {
                                  const active = document.activeElement
                                  if (!active || !active.isConnected || active === document.body) {
                                    const nextControl = cardRef.current?.querySelector<HTMLButtonElement>(
                                      NEXT_CARD_CONTROL_SELECTOR,
                                    )
                                    ;(nextControl ?? cardRef.current)?.focus({ preventScroll: true })
                                  }
                                })
                              }
                            }}
                          >
                            <DeleteTrashIcon />
                          </button>
                        </div>
                      )}
                    </div>
                    {item.target && (
                      <blockquote className='cx-annotation-item-excerpt' title={item.target.excerpt}>
                        {item.target.excerpt}
                      </blockquote>
                    )}
                    {isEditing
                      ? (
                        <div className='cx-annotation-editor'>
                          <textarea
                            ref={editInputRef}
                            className='cx-chat-input cx-annotation-textarea'
                            aria-label={t('annotations.edit')}
                            disabled={disabled}
                            maxLength={2000}
                            value={editComment}
                            onChange={event => {
                              setEditComment(event.currentTarget.value)
                              if (error) setError('')
                            }}
                            onKeyDown={event => {
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                event.stopPropagation()
                                setEditingId(undefined)
                                setEditComment('')
                                setError('')
                                return
                              }
                              if (
                                (event.metaKey || event.ctrlKey)
                                && event.key === 'Enter'
                                && !event.nativeEvent.isComposing
                              ) {
                                event.preventDefault()
                                submitEdit(item.id)
                              }
                            }}
                          />
                          <div className='cx-annotation-editor-actions'>
                            <Button
                              variant='ghost'
                              onClick={() => {
                                setEditingId(undefined)
                                setEditComment('')
                                setError('')
                              }}
                            >
                              {t('cancel')}
                            </Button>
                            <Button
                              variant='primary'
                              disabled={disabled || editComment.trim().length === 0}
                              onClick={() => submitEdit(item.id)}
                            >
                              {t('annotations.save')}
                            </Button>
                          </div>
                        </div>
                      )
                      : <p className='cx-annotation-item-comment'>{item.comment}</p>}
                  </div>
                )
              })}
            </div>
          </div>
        }
      />
    </div>
  )
}
