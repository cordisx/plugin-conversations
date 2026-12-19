import { type ComponentType, type ReactNode, useEffect, useId, useRef, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import { TriggerCaret } from './brand-icons.js'
import { formatCommentPageUrlLabel } from './codex-structured-comments.js'
import type { Copy } from './locales.js'
import { CloseSmallIcon, CommentIcon, DeleteTrashIcon, EditDraftIcon } from './message-action-icons.js'
import type { PendingUiReviewComment } from './ui-review-comments.js'
import type { ChatPaneUiReviewCommentsBinding } from './use-ui-review-comments.js'
import './composer-ui-review-bar.css'

const { Button } = cordisxUi

type HostDialogComponent = ComponentType<{
  readonly open: boolean
  readonly title: string
  readonly description?: string
  readonly tone?: 'neutral' | 'danger'
  readonly width?: 'small' | 'medium'
  readonly children?: ReactNode
  readonly actions?: ReactNode
  readonly onClose: (reason: string) => void
}>

function resolveHostDialog(): HostDialogComponent | undefined {
  const candidate = Reflect.get(cordisxUi, 'Dialog')
  return typeof candidate === 'function' ? candidate as HostDialogComponent : undefined
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,/iu

function isSafeImageDataUrl(value: string | undefined): value is string {
  return typeof value === 'string' && SAFE_IMAGE_DATA_URL_RE.test(value.trim())
}

function collapseText(value: string | undefined): string {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : ''
}

function formatBoundsLabel(item: PendingUiReviewComment): string | undefined {
  const bounds = item.bounds
  if (!bounds) return undefined
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return undefined
  const width = Math.round(bounds.width)
  const height = Math.round(bounds.height)
  if (width <= 0 || height <= 0) return undefined
  return `${width}×${height}`
}

function buildTargetSummary(item: PendingUiReviewComment): {
  readonly primary?: string
  readonly secondary?: string
  readonly tooltip?: string
} {
  const targetLabel = collapseText(item.targetLabel)
  const selector = collapseText(item.selector)
  const rawUrl = collapseText(item.sourceUrl)
  const formattedUrl = rawUrl ? formatCommentPageUrlLabel(rawUrl) : ''
  const parts = [targetLabel, selector, rawUrl].filter(Boolean)
  const tooltip = parts.length > 0 ? [...new Set(parts)].join('\n') : undefined
  const primary = targetLabel || selector || formattedUrl || undefined
  const secondaryCandidate = primary === targetLabel
    ? (selector && selector !== targetLabel
      ? selector
      : formattedUrl && formattedUrl !== targetLabel
      ? formattedUrl
      : '')
    : primary === selector
    ? (formattedUrl && formattedUrl !== selector ? formattedUrl : '')
    : ''
  return {
    ...(primary ? { primary } : {}),
    ...(secondaryCandidate ? { secondary: secondaryCandidate } : {}),
    ...(tooltip ? { tooltip } : {}),
  }
}

function buildLatestPreview(item: PendingUiReviewComment | undefined): string {
  if (!item) return ''
  const target = buildTargetSummary(item).primary ?? ''
  const comment = collapseText(item.comment)
  if (target && comment) return `${target} · ${comment}`
  return comment || target
}

function formatReviewCountLabel(t: Copy, count: number): string {
  if (count === 1) return t('composer.review.bar.count.one')
  return t('composer.review.bar.count', { count }).replace('{count}', String(count))
}

export type ComposerUiReviewBarProps = {
  readonly t: Copy
  readonly binding?: ChatPaneUiReviewCommentsBinding
  readonly items?: readonly PendingUiReviewComment[]
  readonly disabled?: boolean
  readonly onUpdateComment?: (id: string, comment: string) => void
  readonly onRemoveComment?: (id: string) => void
  readonly onClearAll?: () => void
}

/**
 * Collapsible pending UI review comments bar anchored directly above the chat/create composer card.
 * Keeps the composer input box untouched while letting users inspect crop thumbnails, metadata,
 * inline-edit comments, delete single items, or clear all before sending.
 */
export function ComposerUiReviewBar({
  t,
  binding,
  items,
  disabled = false,
  onUpdateComment,
  onRemoveComment,
  onClearAll,
}: ComposerUiReviewBarProps) {
  const effectiveItems = binding?.items ?? items ?? []
  const handleUpdate = binding?.updateComment ?? onUpdateComment
  const handleRemove = binding?.removeComment ?? onRemoveComment
  const handleClearAll = binding ? () => binding.clearAll() : onClearAll
  const scopeKey = binding?.conversationKey

  const [expanded, setExpanded] = useState(false)
  const [editingId, setEditingId] = useState<string | undefined>(undefined)
  const [editDraft, setEditDraft] = useState('')
  const [zoomedId, setZoomedId] = useState<string | undefined>(undefined)
  const editTextareaRef = useRef<HTMLTextAreaElement>(null)
  const panelId = useId()

  useEffect(() => {
    setExpanded(false)
    setEditingId(undefined)
    setEditDraft('')
    setZoomedId(undefined)
  }, [scopeKey])

  useEffect(() => {
    if (effectiveItems.length === 0) {
      setExpanded(false)
      setEditingId(undefined)
      setEditDraft('')
      setZoomedId(undefined)
      return
    }
    if (editingId && !effectiveItems.some(item => item.id === editingId)) {
      setEditingId(undefined)
      setEditDraft('')
    }
    if (zoomedId && !effectiveItems.some(item => item.id === zoomedId)) {
      setZoomedId(undefined)
    }
  }, [effectiveItems, editingId, zoomedId])

  useEffect(() => {
    if (editingId) {
      requestAnimationFrame(() => editTextareaRef.current?.focus())
    }
  }, [editingId])

  const zoomedItem = zoomedId ? effectiveItems.find(item => item.id === zoomedId) : undefined
  const zoomedImageUrl = isSafeImageDataUrl(zoomedItem?.screenshotDataUrl) ? zoomedItem.screenshotDataUrl : undefined

  useEffect(() => {
    if (!zoomedImageUrl) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setZoomedId(undefined)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [zoomedImageUrl])

  if (effectiveItems.length === 0) return null

  const count = effectiveItems.length
  const countLabel = formatReviewCountLabel(t, count)
  const latestPreview = buildLatestPreview(effectiveItems[count - 1])

  const submitEdit = (id: string) => {
    const trimmed = editDraft.trim()
    if (!trimmed || disabled) return
    handleUpdate?.(id, trimmed)
    setEditingId(undefined)
    setEditDraft('')
  }

  const closeZoom = () => setZoomedId(undefined)
  const HostDialog = resolveHostDialog()

  return (
    <section
      className='cx-ui-review-bar'
      data-expanded={expanded ? 'true' : 'false'}
      aria-label={t('composer.review.bar.label')}
    >
      <div className='cx-ui-review-bar-head'>
        <button
          type='button'
          className='cx-ui-review-bar-toggle'
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded(current => !current)}
        >
          <span className='cx-ui-review-bar-lead'>
            <CommentIcon className='cx-ui-review-bar-icon' />
            <span className='cx-ui-review-bar-count' data-review-count={count}>
              {countLabel}
            </span>
            {latestPreview && (
              <span className='cx-ui-review-bar-preview' title={latestPreview}>
                {latestPreview}
              </span>
            )}
          </span>
          <span className='cx-ui-review-bar-cue'>
            <span className='cx-ui-review-bar-cue-label'>
              {expanded ? t('composer.review.bar.collapse') : t('composer.review.bar.expand')}
            </span>
            <span className='cx-ui-review-bar-chevron' data-expanded={expanded ? 'true' : undefined}>
              <TriggerCaret />
            </span>
          </span>
        </button>
        {handleClearAll && (
          <button
            type='button'
            className='cx-ui-review-bar-clear'
            disabled={disabled}
            data-review-action='clear-all'
            aria-label={t('composer.review.bar.clear.label')}
            title={t('composer.review.bar.clear.label')}
            onClick={() => {
              setExpanded(false)
              setEditingId(undefined)
              setEditDraft('')
              setZoomedId(undefined)
              handleClearAll()
            }}
          >
            <DeleteTrashIcon className='cx-ui-review-bar-clear-icon' />
            <span>{t('composer.review.bar.clear')}</span>
          </button>
        )}
      </div>

      {expanded && (
        <div id={panelId} className='cx-ui-review-bar-panel' role='list'>
          {effectiveItems.map((item, index) => {
            const isEditing = editingId === item.id
            const boundsLabel = formatBoundsLabel(item)
            const targetSummary = buildTargetSummary(item)
            const hasScreenshot = isSafeImageDataUrl(item.screenshotDataUrl)
            const paneBadge = collapseText(item.paneTitle) || collapseText(item.paneType)

            return (
              <div
                key={item.id}
                className='cx-ui-review-card'
                role='listitem'
                data-review-comment-id={item.id}
              >
                <div className='cx-ui-review-card-head'>
                  <div className='cx-ui-review-card-meta'>
                    <span className='cx-ui-review-card-index'>#{index + 1}</span>
                    {paneBadge && (
                      <span className='cx-ui-review-card-pane' title={paneBadge}>
                        {paneBadge}
                      </span>
                    )}
                    {boundsLabel && <span className='cx-ui-review-card-bounds'>{boundsLabel}</span>}
                    {targetSummary.primary && (
                      <span className='cx-ui-review-card-target' title={targetSummary.tooltip}>
                        {targetSummary.primary}
                      </span>
                    )}
                    {targetSummary.secondary && (
                      <code className='cx-ui-review-card-selector' title={targetSummary.tooltip}>
                        {targetSummary.secondary}
                      </code>
                    )}
                  </div>
                  {!isEditing && (handleUpdate || handleRemove) && (
                    <div className='cx-ui-review-card-actions'>
                      {handleUpdate && (
                        <button
                          type='button'
                          className='cx-msg-icon-btn cx-msg-icon-btn-sm'
                          disabled={disabled}
                          data-review-action='edit'
                          aria-label={t('composer.review.bar.edit')}
                          title={t('composer.review.bar.edit')}
                          onClick={() => {
                            setEditingId(item.id)
                            setEditDraft(item.comment)
                          }}
                        >
                          <EditDraftIcon />
                        </button>
                      )}
                      {handleRemove && (
                        <button
                          type='button'
                          className='cx-msg-icon-btn cx-msg-icon-btn-sm cx-msg-icon-btn-danger'
                          disabled={disabled}
                          data-review-action='delete'
                          aria-label={t('composer.review.bar.delete')}
                          title={t('composer.review.bar.delete')}
                          onClick={() => handleRemove(item.id)}
                        >
                          <DeleteTrashIcon />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className='cx-ui-review-card-body'>
                  {hasScreenshot && (
                    <button
                      type='button'
                      className='cx-ui-review-thumb-btn'
                      data-review-action='zoom'
                      aria-label={t('composer.review.bar.zoom')}
                      title={t('composer.review.bar.zoom')}
                      onClick={() => setZoomedId(item.id)}
                    >
                      <img
                        className='cx-ui-review-thumb-img'
                        src={item.screenshotDataUrl}
                        alt={targetSummary.primary || t('composer.review.bar.zoom.title')}
                      />
                    </button>
                  )}

                  <div className='cx-ui-review-card-content'>
                    {isEditing
                      ? (
                        <div className='cx-ui-review-editor'>
                          <textarea
                            ref={editTextareaRef}
                            className='cx-chat-input cx-ui-review-edit-textarea'
                            aria-label={t('composer.review.bar.edit')}
                            disabled={disabled}
                            maxLength={2000}
                            value={editDraft}
                            onChange={event => setEditDraft(event.currentTarget.value)}
                            onKeyDown={event => {
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                event.stopPropagation()
                                setEditingId(undefined)
                                setEditDraft('')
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
                          <div className='cx-ui-review-editor-actions'>
                            <Button
                              variant='ghost'
                              onClick={() => {
                                setEditingId(undefined)
                                setEditDraft('')
                              }}
                            >
                              {t('cancel')}
                            </Button>
                            <Button
                              variant='primary'
                              disabled={disabled || editDraft.trim().length === 0}
                              onClick={() => submitEdit(item.id)}
                            >
                              {t('composer.review.bar.save')}
                            </Button>
                          </div>
                        </div>
                      )
                      : (
                        <p
                          className='cx-ui-review-card-comment'
                          data-empty={item.comment ? undefined : 'true'}
                        >
                          {item.comment || t('composer.review.bar.no.comment')}
                        </p>
                      )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {zoomedItem && zoomedImageUrl && (
        HostDialog
          ? (
            <HostDialog
              open
              width='medium'
              title={t('composer.review.bar.zoom.title')}
              description={buildTargetSummary(zoomedItem).primary}
              actions={
                <Button variant='secondary' onClick={closeZoom}>
                  {t('composer.review.bar.close')}
                </Button>
              }
              onClose={closeZoom}
            >
              <div className='cx-ui-review-lightbox-body'>
                <img
                  className='cx-ui-review-lightbox-img'
                  src={zoomedImageUrl}
                  alt={buildTargetSummary(zoomedItem).primary || t('composer.review.bar.zoom.title')}
                />
                {zoomedItem.comment && <p className='cx-ui-review-lightbox-caption'>{zoomedItem.comment}</p>}
              </div>
            </HostDialog>
          )
          : (
            <div
              className='cx-ui-review-lightbox-backdrop'
              role='dialog'
              aria-modal='true'
              aria-label={t('composer.review.bar.zoom.title')}
              onClick={event => {
                if (event.target === event.currentTarget) closeZoom()
              }}
            >
              <div className='cx-ui-review-lightbox-card'>
                <div className='cx-ui-review-lightbox-head'>
                  <strong className='cx-ui-review-lightbox-title'>{t('composer.review.bar.zoom.title')}</strong>
                  <button
                    type='button'
                    className='cx-msg-icon-btn cx-msg-icon-btn-sm'
                    data-review-action='close-zoom'
                    aria-label={t('composer.review.bar.close')}
                    title={t('composer.review.bar.close')}
                    onClick={closeZoom}
                  >
                    <CloseSmallIcon />
                  </button>
                </div>
                <div className='cx-ui-review-lightbox-body'>
                  <img
                    className='cx-ui-review-lightbox-img'
                    src={zoomedImageUrl}
                    alt={buildTargetSummary(zoomedItem).primary || t('composer.review.bar.zoom.title')}
                  />
                  {zoomedItem.comment && <p className='cx-ui-review-lightbox-caption'>{zoomedItem.comment}</p>}
                </div>
              </div>
            </div>
          )
      )}
    </section>
  )
}
