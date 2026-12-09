import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'cordisx/react'
import { SelectedCheck, TriggerCaret } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  CloseSmallIcon,
  CodeIcon,
  CopyIcon,
  ExportFileIcon,
  MarkdownIcon,
  NewChatBranchIcon,
  QuoteIcon,
  ShareImageIcon,
} from './message-action-icons.js'
import {
  buildExportFilename,
  copySelectedMessagesToClipboard,
  formatSelectedMessagesHtml,
  formatSelectedMessagesJson,
  formatSelectedMessagesMarkdown,
  type MessageBatchExportMeta,
  type MessageExportTheme,
  type SelectableChatMessage,
  triggerBlobDownload,
} from './message-batch-export.js'
import { copyPngBlobToClipboard, type RenderedShareImage, renderMessagesShareImage } from './message-share-image.js'
import './message-multiselect.css'

type Props = {
  readonly t: Copy
  readonly selectedMessages: readonly SelectableChatMessage[]
  readonly totalSelectableCount: number
  readonly exportMeta: MessageBatchExportMeta
  readonly canStartNewChat?: boolean
  readonly disabled?: boolean
  readonly onSelectAll: () => void
  readonly onClear: () => void
  readonly onExit: () => void
  readonly onQuoteFollowup: (messages: readonly SelectableChatMessage[]) => void
  readonly onStartNewChat?: (messages: readonly SelectableChatMessage[]) => void
  readonly onFeedback?: (message: string) => void
  readonly onError?: (message: string) => void
}

function detectPreferredTheme(): MessageExportTheme {
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    const attr = (root.dataset.theme ?? root.getAttribute('data-color-scheme') ?? '').toLowerCase()
    if (attr.includes('light')) return 'light'
    if (attr.includes('dark')) return 'dark'
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  }
  return 'dark'
}

export function MessageMultiSelectBar({
  t,
  selectedMessages,
  totalSelectableCount,
  exportMeta,
  canStartNewChat = true,
  disabled = false,
  onSelectAll,
  onClear,
  onExit,
  onQuoteFollowup,
  onStartNewChat,
  onFeedback,
  onError,
}: Props) {
  const [copiedText, setCopiedText] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareTheme, setShareTheme] = useState<MessageExportTheme>(() => detectPreferredTheme())
  const [shareRendering, setShareRendering] = useState(false)
  const [shareError, setShareError] = useState('')
  const [shareImage, setShareImage] = useState<RenderedShareImage | undefined>(undefined)
  const [copiedImage, setCopiedImage] = useState(false)

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copyImgTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const shareRequestSeqRef = useRef(0)
  const exportBtnRef = useRef<HTMLButtonElement>(null)
  const closePreviewBtnRef = useRef<HTMLButtonElement>(null)

  const selectedCount = selectedMessages.length
  const hasSelection = selectedCount > 0
  const allSelected = totalSelectableCount > 0 && selectedCount >= totalSelectableCount

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    if (copyImgTimerRef.current !== undefined) clearTimeout(copyImgTimerRef.current)
  }, [])

  // Close preview overlay on Escape before bubbling to multi-select's global Escape exit.
  useEffect(() => {
    if (!shareOpen || typeof document === 'undefined') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setShareOpen(false)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [shareOpen])

  useEffect(() => {
    if (shareOpen) {
      requestAnimationFrame(() => closePreviewBtnRef.current?.focus({ preventScroll: true }))
    }
  }, [shareOpen])

  const renderShareCard = async (theme: MessageExportTheme) => {
    if (!hasSelection) return
    const reqId = ++shareRequestSeqRef.current
    setShareRendering(true)
    setShareError('')
    setCopiedImage(false)
    try {
      const resolvedMeta: MessageBatchExportMeta = exportMeta.sessionUrl?.trim()
        ? exportMeta
        : typeof window !== 'undefined' && window.location?.href
        ? { ...exportMeta, sessionUrl: window.location.href }
        : exportMeta
      const rendered = await renderMessagesShareImage(selectedMessages, resolvedMeta, { theme })
      if (shareRequestSeqRef.current !== reqId) return
      setShareImage(rendered)
    } catch {
      if (shareRequestSeqRef.current !== reqId) return
      setShareImage(undefined)
      setShareError(t('multiselect.share.failed'))
    } finally {
      if (shareRequestSeqRef.current === reqId) setShareRendering(false)
    }
  }

  const handleCopyMarkdown = async () => {
    if (!hasSelection) return
    const ok = await copySelectedMessagesToClipboard(selectedMessages, exportMeta)
    if (!ok) {
      onError?.(t('multiselect.copy.failed'))
      return
    }
    setCopiedText(true)
    onFeedback?.(t('multiselect.copied'))
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = undefined
      setCopiedText(false)
    }, 1600)
  }

  const handleExport = (format: 'md' | 'json' | 'html') => {
    setExportMenuOpen(false)
    if (!hasSelection) return
    const theme = detectPreferredTheme()
    const content = format === 'md'
      ? formatSelectedMessagesMarkdown(selectedMessages, exportMeta)
      : format === 'json'
      ? formatSelectedMessagesJson(selectedMessages, exportMeta)
      : formatSelectedMessagesHtml(selectedMessages, exportMeta, theme)
    const mime = format === 'md'
      ? 'text/markdown;charset=utf-8'
      : format === 'json'
      ? 'application/json;charset=utf-8'
      : 'text/html;charset=utf-8'
    const filename = buildExportFilename(exportMeta.sessionTitle, selectedCount, format)
    triggerBlobDownload(new Blob([content], { type: mime }), filename)
    onFeedback?.(t('multiselect.exported'))
  }

  const handleOpenShareImage = () => {
    if (!hasSelection) return
    const nextTheme = detectPreferredTheme()
    setShareTheme(nextTheme)
    setShareOpen(true)
    void renderShareCard(nextTheme)
  }

  const handleSwitchShareTheme = (nextTheme: MessageExportTheme) => {
    if (nextTheme === shareTheme && shareImage) return
    setShareTheme(nextTheme)
    void renderShareCard(nextTheme)
  }

  const handleCopyShareImage = async () => {
    if (!shareImage) return
    const status = await copyPngBlobToClipboard(shareImage.blob)
    if (status === 'copied') {
      setCopiedImage(true)
      onFeedback?.(t('multiselect.share.copied.image'))
      if (copyImgTimerRef.current !== undefined) clearTimeout(copyImgTimerRef.current)
      copyImgTimerRef.current = setTimeout(() => {
        copyImgTimerRef.current = undefined
        setCopiedImage(false)
      }, 1600)
    } else {
      onError?.(t('multiselect.share.copy.unsupported'))
    }
  }

  const handleDownloadShareImage = () => {
    if (!shareImage) return
    const filename = buildExportFilename(exportMeta.sessionTitle, selectedCount, 'png')
    triggerBlobDownload(shareImage.blob, filename)
    onFeedback?.(t('multiselect.share.downloaded'))
  }

  const handleExportMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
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

  const countSuffix = t('multiselect.selected.suffix')
  const selectedSummaryText = countSuffix
    ? `${t('multiselect.selected.prefix')} ${selectedCount} ${countSuffix}`
    : `${t('multiselect.selected.prefix')} ${selectedCount}`

  return (
    <>
      <div
        className='cx-ms-bar'
        role='region'
        aria-label={t('multiselect.bar.label')}
        data-multiselect-bar='true'
      >
        <div className='cx-ms-bar-top'>
          <div className='cx-ms-summary-group'>
            <span className='cx-ms-count-pill' data-multiselect-count={selectedCount}>
              {selectedSummaryText}
            </span>
            <button
              type='button'
              className='cx-ms-link-btn'
              data-multiselect-control='select-all'
              disabled={totalSelectableCount === 0 || allSelected}
              onClick={onSelectAll}
            >
              {t('multiselect.select.all')}
            </button>
            <button
              type='button'
              className='cx-ms-link-btn'
              data-multiselect-control='clear'
              disabled={!hasSelection}
              onClick={onClear}
            >
              {t('multiselect.clear')}
            </button>
          </div>
          <button
            type='button'
            className='cx-ms-cancel-btn'
            data-multiselect-control='cancel'
            onClick={onExit}
          >
            {t('multiselect.cancel')}
          </button>
        </div>

        <div className='cx-ms-actions' role='toolbar' aria-label={t('multiselect.bar.label')}>
          <div className='cx-ms-actions-group cx-ms-actions-secondary' data-multiselect-group='secondary'>
            <button
              type='button'
              className='cx-ms-action-btn'
              data-multiselect-action='copy'
              data-copied={copiedText ? 'true' : undefined}
              disabled={!hasSelection}
              title={hasSelection ? t('multiselect.copy') : t('multiselect.empty.hint')}
              onClick={() => void handleCopyMarkdown()}
            >
              <span className='cx-ms-action-icon' aria-hidden='true'>
                {copiedText ? <SelectedCheck /> : <CopyIcon />}
              </span>
              <span className='cx-ms-action-label'>
                {copiedText ? t('multiselect.copied') : t('multiselect.copy')}
              </span>
            </button>

            <ComposerPopover
              open={exportMenuOpen}
              onOpenChange={setExportMenuOpen}
              placement='top'
              align='start'
              role='menu'
              aria-label={t('multiselect.export.menu')}
              className='cx-ms-export-menu'
              trigger={
                <button
                  ref={exportBtnRef}
                  type='button'
                  className='cx-ms-action-btn'
                  data-multiselect-action='export'
                  disabled={!hasSelection}
                  aria-haspopup='menu'
                  aria-expanded={exportMenuOpen}
                  title={hasSelection ? t('multiselect.export') : t('multiselect.empty.hint')}
                  onClick={() => setExportMenuOpen(current => !current)}
                >
                  <span className='cx-ms-action-icon' aria-hidden='true'>
                    <ExportFileIcon />
                  </span>
                  <span className='cx-ms-action-label'>{t('multiselect.export')}</span>
                  <TriggerCaret />
                </button>
              }
              content={
                <div className='cx-ms-export-list' onKeyDown={handleExportMenuKeyDown}>
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-context-menu-item'
                    data-export-format='md'
                    onClick={() => handleExport('md')}
                  >
                    <span className='cx-context-menu-icon' aria-hidden='true'>
                      <MarkdownIcon />
                    </span>
                    <span className='cx-context-menu-label'>{t('multiselect.export.md')}</span>
                  </button>
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-context-menu-item'
                    data-export-format='json'
                    onClick={() => handleExport('json')}
                  >
                    <span className='cx-context-menu-icon' aria-hidden='true'>
                      <CodeIcon />
                    </span>
                    <span className='cx-context-menu-label'>{t('multiselect.export.json')}</span>
                  </button>
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-context-menu-item'
                    data-export-format='html'
                    onClick={() => handleExport('html')}
                  >
                    <span className='cx-context-menu-icon' aria-hidden='true'>
                      <ExportFileIcon />
                    </span>
                    <span className='cx-context-menu-label'>{t('multiselect.export.html')}</span>
                  </button>
                </div>
              }
            />

            <button
              type='button'
              className='cx-ms-action-btn'
              data-multiselect-action='share-image'
              disabled={!hasSelection || shareRendering}
              title={hasSelection ? t('multiselect.share.image') : t('multiselect.empty.hint')}
              onClick={handleOpenShareImage}
            >
              <span className='cx-ms-action-icon' aria-hidden='true'>
                <ShareImageIcon />
              </span>
              <span className='cx-ms-action-label'>
                {shareRendering ? t('multiselect.share.generating') : t('multiselect.share.image')}
              </span>
            </button>
          </div>

          <div className='cx-ms-actions-group cx-ms-actions-primary' data-multiselect-group='primary'>
            <button
              type='button'
              className='cx-ms-action-btn cx-ms-action-btn-accent'
              data-multiselect-action='quote-followup'
              disabled={!hasSelection || disabled}
              title={hasSelection ? t('multiselect.quote.followup') : t('multiselect.empty.hint')}
              onClick={() => onQuoteFollowup(selectedMessages)}
            >
              <span className='cx-ms-action-icon' aria-hidden='true'>
                <QuoteIcon />
              </span>
              <span className='cx-ms-action-label'>{t('multiselect.quote.followup')}</span>
            </button>

            {onStartNewChat && (
              <button
                type='button'
                className='cx-ms-action-btn cx-ms-action-btn-primary'
                data-multiselect-action='new-chat'
                disabled={!hasSelection || !canStartNewChat || disabled}
                title={hasSelection ? t('multiselect.new.chat') : t('multiselect.empty.hint')}
                onClick={() => onStartNewChat(selectedMessages)}
              >
                <span className='cx-ms-action-icon' aria-hidden='true'>
                  <NewChatBranchIcon />
                </span>
                <span className='cx-ms-action-label'>{t('multiselect.new.chat')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {shareOpen && (
        <div
          className='cx-ms-share-backdrop'
          role='presentation'
          onClick={event => {
            if (event.target === event.currentTarget) setShareOpen(false)
          }}
        >
          <div
            className='cx-ms-share-modal'
            role='dialog'
            aria-modal='true'
            aria-label={t('multiselect.share.preview.title')}
            data-share-image-preview='true'
          >
            <div className='cx-ms-share-head'>
              <div className='cx-ms-share-title-group'>
                <strong className='cx-ms-share-title'>{t('multiselect.share.preview.title')}</strong>
                <span className='cx-ms-share-meta'>{selectedSummaryText}</span>
              </div>
              <div className='cx-ms-share-head-controls'>
                <div className='cx-ms-theme-toggle' role='group' aria-label={t('multiselect.share.preview.title')}>
                  <button
                    type='button'
                    className='cx-ms-theme-btn'
                    data-active={shareTheme === 'dark' ? 'true' : undefined}
                    onClick={() => handleSwitchShareTheme('dark')}
                  >
                    {t('multiselect.share.theme.dark')}
                  </button>
                  <button
                    type='button'
                    className='cx-ms-theme-btn'
                    data-active={shareTheme === 'light' ? 'true' : undefined}
                    onClick={() => handleSwitchShareTheme('light')}
                  >
                    {t('multiselect.share.theme.light')}
                  </button>
                </div>
                <button
                  ref={closePreviewBtnRef}
                  type='button'
                  className='cx-msg-icon-btn'
                  aria-label={t('multiselect.close.preview')}
                  title={t('multiselect.close.preview')}
                  onClick={() => setShareOpen(false)}
                >
                  <CloseSmallIcon />
                </button>
              </div>
            </div>

            {shareImage && shareImage.truncatedCount > 0 && (
              <p className='cx-ms-share-truncated' role='status'>
                {`${t('multiselect.share.truncated.prefix')} ${shareImage.truncatedCount} ${
                  t('multiselect.share.truncated.suffix')
                }`}
              </p>
            )}

            <div className='cx-ms-share-body'>
              {shareRendering && (
                <p className='cx-ms-share-status' role='status'>{t('multiselect.share.generating')}</p>
              )}
              {!shareRendering && shareError && <p className='cx-ms-share-error' role='alert'>{shareError}</p>}
              {!shareRendering && !shareError && shareImage && (
                <img
                  className='cx-ms-share-img'
                  src={shareImage.dataUrl}
                  alt={exportMeta.sessionTitle || t('multiselect.share.preview.title')}
                />
              )}
            </div>

            <div className='cx-ms-share-footer'>
              <button
                type='button'
                className='cx-ms-action-btn'
                data-share-action='copy-image'
                data-copied={copiedImage ? 'true' : undefined}
                disabled={!shareImage || shareRendering}
                onClick={() => void handleCopyShareImage()}
              >
                <span className='cx-ms-action-icon' aria-hidden='true'>
                  {copiedImage ? <SelectedCheck /> : <CopyIcon />}
                </span>
                <span className='cx-ms-action-label'>
                  {copiedImage ? t('multiselect.share.copied.image') : t('multiselect.share.copy.image')}
                </span>
              </button>
              <button
                type='button'
                className='cx-ms-action-btn cx-ms-action-btn-primary'
                data-share-action='download-png'
                disabled={!shareImage || shareRendering}
                onClick={handleDownloadShareImage}
              >
                <span className='cx-ms-action-icon' aria-hidden='true'>
                  <ExportFileIcon />
                </span>
                <span className='cx-ms-action-label'>{t('multiselect.share.download.png')}</span>
              </button>
              <button
                type='button'
                className='cx-ms-cancel-btn'
                data-share-action='close'
                onClick={() => setShareOpen(false)}
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
