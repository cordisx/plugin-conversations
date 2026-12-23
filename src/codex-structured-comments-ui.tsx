import { useEffect, useRef, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import {
  type CodexCommentImagePreview,
  type CodexParsedComment,
  type CodexStructuredUserMessage,
  formatCommentPageUrlLabel,
} from './codex-structured-comments.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import './codex-structured-comments.css'

function CommentBubbleIcon() {
  return (
    <svg className='cx-codex-comment-pill-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.25 4.25C3.25 3.42 3.92 2.75 4.75 2.75H11.25C12.08 2.75 12.75 3.42 12.75 4.25V9.25C12.75 10.08 12.08 10.75 11.25 10.75H8.25L5.5 13V10.75H4.75C3.92 10.75 3.25 10.08 3.25 9.25V4.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M5.75 5.75H10.25M5.75 8H8.75' stroke='currentColor' strokeWidth='1.3' strokeLinecap='round' />
    </svg>
  )
}

function buildCommentMetadataRows(
  comment: CodexParsedComment,
  t: Copy,
): readonly { readonly label: string; readonly value: string; readonly mono?: boolean }[] {
  const rows: { readonly label: string; readonly value: string; readonly mono?: boolean }[] = []
  if (comment.targetText) rows.push({ label: t('codex.comments.target'), value: comment.targetText })
  if (comment.nearbyText) rows.push({ label: t('codex.comments.nearby'), value: comment.nearbyText })
  if (comment.targetDetail && comment.targetDetail !== comment.targetText) {
    rows.push({ label: t('codex.comments.selector'), value: comment.targetDetail, mono: true })
  }
  if (comment.targetPath && comment.targetPath !== comment.targetDetail) {
    rows.push({ label: t('codex.comments.path'), value: comment.targetPath, mono: true })
  }
  if (comment.pageUrl) rows.push({ label: t('codex.comments.url'), value: comment.pageUrl, mono: true })
  if (comment.frame) rows.push({ label: t('codex.comments.frame'), value: comment.frame })
  if (comment.position) rows.push({ label: t('codex.comments.position'), value: comment.position, mono: true })
  return rows
}

function buildTargetTooltip(comment: CodexParsedComment): string {
  const parts = [comment.targetDetail, comment.targetPath, comment.pageUrl].filter(
    (part): part is string => Boolean(part && part.trim()),
  )
  const unique = [...new Set(parts)]
  return unique.length > 0 ? unique.join('\n') : comment.targetBadge
}

export function CodexStructuredCommentBadges({
  parsed,
  t,
  imagePreviews = [],
  hideThumbnails = false,
}: {
  readonly parsed: CodexStructuredUserMessage
  readonly t: Copy
  readonly imagePreviews?: readonly CodexCommentImagePreview[]
  readonly hideThumbnails?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const [expandedThumbId, setExpandedThumbId] = useState<string | undefined>(undefined)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearTimer = () => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }

  useEffect(() => clearTimer, [])

  const handleHoverEnter = () => {
    clearTimer()
    setOpen(true)
  }

  const handleHoverLeave = () => {
    if (pinnedOpen) return
    clearTimer()
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined
      setOpen(false)
    }, 180)
  }

  const count = parsed.comments.length
  const pillLabel = count === 1 ? t('codex.comments.one') : `${count} ${t('codex.comments.many')}`
  const expandedThumb = expandedThumbId
    ? imagePreviews.find(preview => preview.id === expandedThumbId)
    : undefined

  return (
    <div className='cx-codex-structured-wrap'>
      {!hideThumbnails && imagePreviews.length > 0 && (
        <div className='cx-codex-thumbs-wrap' aria-label={t('codex.comments.screenshots')}>
          <div className='cx-codex-thumbs-row'>
            {imagePreviews.map(preview => {
              const isExpanded = expandedThumbId === preview.id
              return (
                <button
                  key={preview.id}
                  type='button'
                  className='cx-codex-thumb-btn'
                  data-expanded={isExpanded ? 'true' : undefined}
                  aria-expanded={isExpanded}
                  aria-label={preview.alt}
                  title={preview.alt}
                  onClick={() => setExpandedThumbId(cur => (cur === preview.id ? undefined : preview.id))}
                >
                  <img className='cx-codex-thumb-img' src={preview.dataUrl} alt={preview.alt} />
                </button>
              )
            })}
          </div>
          {expandedThumb && (
            <div className='cx-codex-thumb-preview'>
              <img
                className='cx-codex-thumb-preview-img'
                src={expandedThumb.dataUrl}
                alt={expandedThumb.alt}
              />
            </div>
          )}
        </div>
      )}

      {parsed.mentionedFiles.length > 0 && (
        <div className='cx-codex-files-row' aria-label={t('codex.files.mentioned')}>
          {parsed.mentionedFiles.map(filePath => {
            const label = filePath.split(/[\\/]/u).filter(Boolean).at(-1) ?? filePath
            return (
              <span key={filePath} className='cx-codex-file-pill' title={filePath}>
                <Icon name='file' className='cx-codex-file-icon' aria-hidden='true' />
                <span>{label}</span>
              </span>
            )
          })}
        </div>
      )}

      {count > 0 && (
        <div
          className='cx-codex-comment-anchor'
          onMouseEnter={handleHoverEnter}
          onMouseLeave={handleHoverLeave}
        >
          <ComposerPopover
            open={open}
            onOpenChange={next => {
              setOpen(next)
              if (!next) setPinnedOpen(false)
            }}
            placement='top'
            align='end'
            role='dialog'
            aria-label={t('codex.comments.label')}
            className='cx-codex-comment-popover'
            trigger={
              <button
                type='button'
                className='cx-codex-comment-pill'
                data-codex-comment-pill='true'
                aria-expanded={open}
                aria-label={pillLabel}
                onClick={() => {
                  clearTimer()
                  setPinnedOpen(cur => {
                    const next = !cur
                    setOpen(next)
                    return next
                  })
                }}
              >
                <CommentBubbleIcon />
                <span>{pillLabel}</span>
              </button>
            }
            content={
              <div
                className='cx-codex-comment-card'
                data-codex-comment-card='true'
                onMouseEnter={handleHoverEnter}
                onMouseLeave={handleHoverLeave}
              >
                <div className='cx-codex-comment-list'>
                  {parsed.comments.map(comment => {
                    const urlLabel = formatCommentPageUrlLabel(comment.pageUrl)
                    const metaRows = buildCommentMetadataRows(comment, t)
                    const showQuote = Boolean(comment.quotedExcerpt && comment.quotedExcerpt !== comment.text)
                    return (
                      <div key={comment.id} className='cx-codex-comment-entry'>
                        <div className='cx-codex-comment-head'>
                          <span
                            className='cx-codex-comment-target'
                            title={buildTargetTooltip(comment)}
                          >
                            {comment.targetBadge}
                          </span>
                          {urlLabel && (
                            <span className='cx-codex-comment-origin' title={comment.pageUrl}>
                              {urlLabel}
                            </span>
                          )}
                          {comment.hasMarkerScreenshot && (
                            <span
                              className='cx-codex-comment-shot-badge'
                              title={t('codex.comments.screenshot')}
                            >
                              {t('codex.comments.screenshot')}
                            </span>
                          )}
                        </div>
                        {showQuote && (
                          <blockquote
                            className='cx-codex-comment-quote'
                            aria-label={t('codex.comments.quote')}
                            title={comment.quotedExcerpt}
                          >
                            {comment.quotedExcerpt}
                          </blockquote>
                        )}
                        <p className='cx-codex-comment-text'>{comment.text}</p>
                        {metaRows.length > 0 && (
                          <details className='cx-codex-meta-disclosure'>
                            <summary className='cx-codex-meta-summary'>{t('codex.comments.context')}</summary>
                            <dl className='cx-codex-meta-grid'>
                              {metaRows.map(row => (
                                <div key={`${comment.id}-${row.label}`} className='cx-codex-meta-row'>
                                  <dt className='cx-codex-meta-key'>{row.label}</dt>
                                  <dd
                                    className={row.mono
                                      ? 'cx-codex-meta-val cx-codex-meta-val-mono'
                                      : 'cx-codex-meta-val'}
                                  >
                                    {row.value}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </details>
                        )}
                      </div>
                    )
                  })}
                </div>
                <details className='cx-codex-raw-disclosure'>
                  <summary className='cx-codex-raw-summary'>{t('codex.comments.raw')}</summary>
                  <pre className='cx-chat-original cx-codex-raw-pre'>{parsed.rawText}</pre>
                </details>
              </div>
            }
          />
        </div>
      )}
    </div>
  )
}
