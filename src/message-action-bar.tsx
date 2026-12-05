import { useMemo } from 'cordisx/react'
import type { Copy } from './locales.js'
import { extractFencedCodeBlocks, type MessageCommentTarget } from './message-interactions.js'

type SelectionDraft = {
  readonly excerpt: string
  readonly startOffset?: number
  readonly endOffset?: number
}

type Props = {
  readonly t: Copy
  readonly body: string
  readonly role: 'user-message' | 'assistant-message'
  readonly originSummary?: string
  readonly selection?: SelectionDraft
  readonly disabled: boolean
  readonly onCopy: (text: string) => void
  readonly onQuote: (excerpt: string) => void
  readonly onComment: (
    excerpt: string,
    offsets?: { readonly startOffset?: number; readonly endOffset?: number },
  ) => void
  readonly onEditAsDraft?: () => void
  readonly onClearSelection?: () => void
}

export function MessageActionBar({
  t,
  body,
  role,
  originSummary,
  selection,
  disabled,
  onCopy,
  onQuote,
  onComment,
  onEditAsDraft,
  onClearSelection,
}: Props) {
  const codeBlocks = useMemo(() => extractFencedCodeBlocks(body), [body])
  if (!body.trim()) return null

  const roleLabel = role === 'user-message' ? t('user') : t('assistant')
  const selectionPreview = selection
    ? (selection.excerpt.length > 56 ? `${selection.excerpt.slice(0, 55)}…` : selection.excerpt)
    : undefined

  return (
    <div className='cx-message-controls'>
      {selection && selectionPreview && (
        <div
          className='cx-selection-strip'
          role='region'
          aria-label={t('message.selection.actions')}
        >
          <span className='cx-selection-preview' title={selection.excerpt}>
            {t('message.selection.label')}: “{selectionPreview}”
          </span>
          <div className='cx-selection-btns'>
            <button
              type='button'
              className='cx-msg-action-btn'
              disabled={disabled}
              onClick={() => {
                onQuote(selection.excerpt)
                onClearSelection?.()
              }}
            >
              {t('message.quote.selection')}
            </button>
            <button
              type='button'
              className='cx-msg-action-btn cx-msg-action-accent'
              disabled={disabled}
              onClick={() => {
                onComment(selection.excerpt, {
                  startOffset: selection.startOffset,
                  endOffset: selection.endOffset,
                })
                onClearSelection?.()
              }}
            >
              {t('message.comment.selection')}
            </button>
            {onClearSelection && (
              <button
                type='button'
                className='cx-msg-action-btn'
                aria-label={t('cancel')}
                onClick={onClearSelection}
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className='cx-message-actions'
        role='group'
        aria-label={`${roleLabel} ${t('message.actions')}`}
      >
        <button
          type='button'
          className='cx-msg-action-btn'
          aria-label={`${t('message.copy')} (${roleLabel})`}
          title={t('message.copy')}
          onClick={() => onCopy(body)}
        >
          {t('message.copy')}
        </button>
        {codeBlocks.length > 0 && (
          <button
            type='button'
            className='cx-msg-action-btn'
            aria-label={t('message.copy.code')}
            title={t('message.copy.code')}
            onClick={() => onCopy(codeBlocks.join('\n\n'))}
          >
            {t('message.copy.code')}
          </button>
        )}
        <button
          type='button'
          className='cx-msg-action-btn'
          disabled={disabled}
          aria-label={`${t('message.quote')} (${roleLabel})`}
          title={t('message.quote')}
          onClick={() => onQuote(selection?.excerpt || body)}
        >
          {t('message.quote')}
        </button>
        <button
          type='button'
          className='cx-msg-action-btn'
          disabled={disabled}
          aria-label={`${t('message.comment')} (${roleLabel}${originSummary ? ` · ${originSummary}` : ''})`}
          title={t('message.comment')}
          onClick={() =>
            onComment(
              selection?.excerpt || body,
              selection ? { startOffset: selection.startOffset, endOffset: selection.endOffset } : undefined,
            )}
        >
          {t('message.comment')}
        </button>
        {onEditAsDraft && (
          <button
            type='button'
            className='cx-msg-action-btn'
            disabled={disabled}
            aria-label={`${t('message.edit.draft')} (${roleLabel})`}
            title={t('message.edit.draft')}
            onClick={onEditAsDraft}
          >
            {t('message.edit.draft')}
          </button>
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
  readonly onClear: () => void
}) {
  const roleLabel = target.role === 'user-message' ? t('user') : t('assistant')
  const preview = target.excerpt.length > 140 ? `${target.excerpt.slice(0, 139)}…` : target.excerpt
  return (
    <div className='cx-comment-target' role='region' aria-label={t('message.comment.target')}>
      <div className='cx-comment-target-head'>
        <span className='cx-comment-target-meta'>
          <strong>{t('message.comment.target')}</strong>
          <span>{roleLabel}</span>
          <code>{target.sessionRef.providerId}/{target.sessionRef.remoteSessionId}</code>
          <code>{target.turnId}</code>
          {target.originSummary && (
            <span className='cx-comment-origin' title={t('message.origin.provenance.only')}>
              {target.originSummary}
            </span>
          )}
        </span>
        <button
          type='button'
          className='cx-msg-action-btn'
          aria-label={t('message.comment.clear')}
          title={t('message.comment.clear')}
          onClick={onClear}
        >
          ×
        </button>
      </div>
      <blockquote className='cx-comment-target-excerpt'>{preview}</blockquote>
    </div>
  )
}
