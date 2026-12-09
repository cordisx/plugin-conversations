import { useRef, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import type { CodexStructuredUserMessage } from './codex-structured-comments.js'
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

export function CodexStructuredCommentBadges({
  parsed,
  t,
}: {
  readonly parsed: CodexStructuredUserMessage
  readonly t: Copy
}) {
  const [open, setOpen] = useState(false)
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearTimer = () => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }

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

  return (
    <div className='cx-codex-structured-wrap'>
      {parsed.mentionedFiles.length > 0 && (
        <div className='cx-codex-files-row' aria-label={t('codex.files.mentioned')}>
          {parsed.mentionedFiles.map(filePath => {
            const label = filePath.split('/').filter(Boolean).at(-1) ?? filePath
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
                  {parsed.comments.map(comment => (
                    <div key={comment.id} className='cx-codex-comment-entry'>
                      <span
                        className='cx-codex-comment-target'
                        title={comment.targetDetail ?? comment.targetBadge}
                      >
                        {comment.targetBadge}
                      </span>
                      <p className='cx-codex-comment-text'>{comment.text}</p>
                    </div>
                  ))}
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
