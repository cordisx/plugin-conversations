import { type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { CheckGlyphIcon, CloseSmallIcon, CopyIcon } from './message-action-icons.js'
import { MessageContent } from './message-content.js'
import { formatMessageTimestampDetail, resolveTimestampLocale } from './message-timestamp.js'
import { OverlayPortal } from './overlay-portal.js'
import './message-fullscreen.css'

export type FullscreenMessagePayload = {
  readonly id: string
  readonly role: 'user-message' | 'assistant-message'
  readonly displayBody: string
  readonly copyBody: string
  readonly literal: boolean
  readonly originSummary?: string
  readonly timestampMs?: number
  readonly returnFocusEl?: HTMLElement | null
}

export type MessageFullscreenModalProps = {
  readonly t: Copy
  readonly message: FullscreenMessagePayload | undefined
  readonly onCopy: (text: string) => void
  readonly onClose: () => void
}

/**
 * Fullscreen reading modal matching the image/table viewers:
 * - Centered wide sheet on desktop, full-viewport safe-area sheet on mobile (`<= 640px`).
 * - Full Markdown rendering (preserving single line breaks for user messages), uncollapsed, selectable.
 * - Closes on `Escape`, backdrop click, or close icon button, restoring focus on exit.
 */
export function MessageFullscreenModal({ t, message, onCopy, onClose }: MessageFullscreenModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    setCopied(false)
    if (!message) return
    const prevOverflow = document.body?.style.overflow
    if (document.body) document.body.style.overflow = 'hidden'
    closeBtnRef.current?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      if (document.body) document.body.style.overflow = prevOverflow ?? ''
      if (copiedTimerRef.current !== undefined) {
        clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = undefined
      }
      if (message.returnFocusEl?.isConnected) {
        message.returnFocusEl.focus({ preventScroll: true })
      }
    }
  }, [message, onClose])

  if (!message) return null

  const title = message.role === 'user-message'
    ? t('message.fullscreen.title.user')
    : t('message.fullscreen.title.assistant')
  const formattedTime = message.timestampMs !== undefined
    ? formatMessageTimestampDetail(message.timestampMs, resolveTimestampLocale(t))
    : undefined

  const handleBackdropClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      event.stopPropagation()
      onClose()
    }
  }

  const handleCopy = () => {
    onCopy(message.copyBody)
    setCopied(true)
    if (copiedTimerRef.current !== undefined) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = undefined
      setCopied(false)
    }, 1800)
  }

  return (
    <OverlayPortal>
      <div
        className='cx-msg-fullscreen-backdrop'
        data-testid='message-fullscreen-backdrop'
        onClick={handleBackdropClick}
      >
        <div
          className='cx-msg-fullscreen-panel'
          role='dialog'
          aria-modal='true'
          aria-label={title}
          data-role={message.role}
          data-message-id={message.id}
        >
          <header className='cx-msg-fullscreen-header'>
            <div className='cx-msg-fullscreen-meta'>
              <span className='cx-msg-fullscreen-title'>{title}</span>
              {message.originSummary && <span className='cx-msg-fullscreen-origin'>{message.originSummary}</span>}
              {formattedTime && <span className='cx-msg-fullscreen-time'>{formattedTime}</span>}
            </div>
            <div className='cx-msg-fullscreen-actions'>
              <button
                type='button'
                className='cx-msg-fullscreen-copy'
                data-action='fullscreen-copy'
                onClick={handleCopy}
              >
                {copied ? <CheckGlyphIcon className='cx-msg-icon' /> : <CopyIcon />}
                <span>{copied ? t('message.copied') : t('message.copy')}</span>
              </button>
              <button
                ref={closeBtnRef}
                type='button'
                className='cx-msg-fullscreen-close'
                data-action='fullscreen-close'
                aria-label={t('message.fullscreen.close')}
                title={t('message.fullscreen.close')}
                onClick={onClose}
              >
                <CloseSmallIcon />
              </button>
            </div>
          </header>
          <div className='cx-msg-fullscreen-body'>
            <MessageContent
              text={message.displayBody}
              literal={message.literal}
              parseSentQuotes={message.role === 'user-message' && !message.literal}
              preserveLineBreaks={message.role === 'user-message' && !message.literal}
              t={t}
            />
          </div>
        </div>
      </div>
    </OverlayPortal>
  )
}
