import type { KeyboardEvent as ReactKeyboardEvent } from 'cordisx/react'
import { Button, MarkdownViewer } from 'cordisx/ui'
import { RightDockContextLinkIcon, RightDockSendIcon } from './conversation-pane-runtime-context.js'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import { splitSideInheritedFirstTurn } from './side-conversation-context.js'
import './side-conversation-context.css'

export type SideMessageItem = {
  readonly id: string
  readonly turnId: string
  readonly kind: 'user-message' | 'assistant-message'
  readonly text: string
}

export type SideTurnView = {
  readonly turnId: string
  readonly state: string
  readonly messages: readonly SideMessageItem[]
  readonly toolCount: number
}

export type SideTurnError = {
  readonly id: string
  readonly failedText: string
  readonly message: string
}

function SideCommentGlyph() {
  return (
    <svg className='cx-side-conv-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.75 4.25C2.75 3.42 3.42 2.75 4.25 2.75H11.75C12.58 2.75 13.25 3.42 13.25 4.25V9.25C13.25 10.08 12.58 10.75 11.75 10.75H6.5L3.75 13V10.75H4.25C3.42 10.75 2.75 10.08 2.75 9.25V4.25Z'
        stroke='currentColor'
        strokeWidth='1.25'
        strokeLinejoin='round'
      />
      <path d='M5.5 6.5H10.5M5.5 8.5H8.5' stroke='currentColor' strokeWidth='1.2' strokeLinecap='round' />
    </svg>
  )
}

function renderMarkdown(source: string) {
  if (typeof MarkdownViewer === 'function') {
    return <MarkdownViewer source={source} />
  }
  return <p className='cx-side-conv-plain-text'>{source}</p>
}

export function SideConversationInheritedBar({
  t,
  parentConversationId,
  parentTitle,
  parentUrl,
  parentJsonCliCommand,
  parentJsonApiPath,
  parentCwd,
  modelId,
  inheritedContextSummary,
  focusedExcerpt,
  contextApplied,
  hasSelectedSession,
  contextExpanded,
  attachInheritedContext,
  onToggleExpand,
  onToggleAttach,
}: {
  readonly t: Copy
  readonly parentConversationId: string
  readonly parentTitle: string
  readonly parentUrl?: string
  readonly parentJsonCliCommand?: string
  readonly parentJsonApiPath?: string
  readonly parentCwd?: string
  readonly modelId?: string
  readonly inheritedContextSummary?: string
  readonly focusedExcerpt?: string
  readonly contextApplied: boolean
  readonly hasSelectedSession: boolean
  readonly contextExpanded: boolean
  readonly attachInheritedContext: boolean
  readonly onToggleExpand: () => void
  readonly onToggleAttach: (checked: boolean) => void
}) {
  return (
    <div
      className='cx-side-conv-context-bar'
      data-side-inherited-pill='true'
      data-parent-conversation-id={parentConversationId}
      data-context-applied={contextApplied ? 'true' : undefined}
    >
      <div className='cx-side-conv-context-head'>
        <span className='cx-side-conv-context-title'>
          <RightDockContextLinkIcon />
          <span className='cx-side-conv-context-label'>
            {`${contextApplied ? t('side.conv.inherited.applied') : t('side.conv.inherited.from')}：${parentTitle}`}
          </span>
        </span>
        {inheritedContextSummary && (
          <button
            type='button'
            className='cx-side-conv-context-toggle'
            data-side-context-expand='true'
            aria-expanded={contextExpanded}
            onClick={onToggleExpand}
          >
            {contextExpanded ? t('right.dock.context.collapse') : t('right.dock.context.expand')}
          </button>
        )}
      </div>
      {!hasSelectedSession && (
        <div className='cx-side-conv-context-meta-row'>
          {modelId && (
            <span className='cx-side-conv-context-chip' data-inherited-model={modelId}>
              {`${t('side.conv.context.model')}: ${modelId}`}
            </span>
          )}
          {parentCwd && (
            <span className='cx-side-conv-context-chip' data-inherited-cwd={parentCwd} title={parentCwd}>
              {`${t('side.conv.context.workspace')}: ${parentCwd.split('/').filter(Boolean).pop() ?? parentCwd}`}
            </span>
          )}
          <label className='cx-side-conv-context-check'>
            <input
              type='checkbox'
              checked={attachInheritedContext}
              onChange={e => onToggleAttach(e.target.checked)}
            />
            <span>{t('side.conv.inherited.toggle.on')}</span>
          </label>
        </div>
      )}
      {contextExpanded && (
        <div className='cx-side-conv-context-preview' data-side-context-preview='true'>
          {(parentUrl || parentJsonCliCommand || parentJsonApiPath) && (
            <div className='cx-side-conv-context-refs' data-side-context-refs='true'>
              {parentUrl && (
                <div className='cx-side-conv-context-ref-row'>
                  <span className='cx-side-conv-context-ref-label'>{t('side.conv.context.parent.url')}</span>
                  <a
                    className='cx-side-conv-context-ref-link'
                    data-side-parent-url='true'
                    href={parentUrl}
                    target='_blank'
                    rel='noreferrer'
                  >
                    {parentUrl}
                  </a>
                </div>
              )}
              {(parentJsonCliCommand || parentJsonApiPath) && (
                <div className='cx-side-conv-context-ref-row'>
                  <span className='cx-side-conv-context-ref-label'>{t('side.conv.context.json.query')}</span>
                  <code className='cx-side-conv-context-ref-code' data-side-parent-json-cmd='true'>
                    {parentJsonCliCommand ?? parentJsonApiPath}
                  </code>
                </div>
              )}
            </div>
          )}
          {focusedExcerpt && (
            <blockquote className='cx-side-conv-focused-quote'>
              <span className='cx-side-conv-focused-quote-label'>{t('side.conv.focused.quote')}</span>
              <span>{focusedExcerpt}</span>
            </blockquote>
          )}
          {inheritedContextSummary && (
            <pre className='cx-side-conv-context-summary'>
              {focusedExcerpt
                ? inheritedContextSummary
                  .split('\n')
                  .filter(line => !line.startsWith('聚焦') && line.trim() !== focusedExcerpt.trim())
                  .join('\n')
                  .trim()
                : inheritedContextSummary}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

export function SideConversationTurnsList({
  t,
  turns,
  optimisticMessages,
  sending,
  replying = false,
  turnError,
  activeCommentMsgId,
  commentText,
  submittingComment,
  onToggleComment,
  onChangeCommentText,
  onCancelComment,
  onSubmitComment,
  onRetryError,
}: {
  readonly t: Copy
  readonly turns: readonly SideTurnView[]
  readonly optimisticMessages: readonly SideMessageItem[]
  readonly sending: boolean
  readonly replying?: boolean
  readonly turnError: SideTurnError | null
  readonly activeCommentMsgId: string | null
  readonly commentText: string
  readonly submittingComment: boolean
  readonly onToggleComment: (msgId: string) => void
  readonly onChangeCommentText: (text: string) => void
  readonly onCancelComment: () => void
  readonly onSubmitComment: (msg: SideMessageItem, mode: 'draft' | 'send') => void
  readonly onRetryError: (failedText: string) => void
}) {
  return (
    <div className='cx-side-conv-turns'>
      {turns.map(turn => (
        <div key={turn.turnId} className='cx-side-conv-turn'>
          {turn.toolCount > 0 && (
            <div className='cx-side-conv-tool-pill'>
              {`${turn.toolCount} ${t('side.conv.tools.summary')}`}
            </div>
          )}
          {turn.messages.map(msg => {
            const isCommentOpen = activeCommentMsgId === msg.id
            const roleLabel = msg.kind === 'user-message' ? t('user') : t('assistant')
            const parsedUserTurn = msg.kind === 'user-message' ? splitSideInheritedFirstTurn(msg.text) : null
            const displayBody = parsedUserTurn ? parsedUserTurn.userMessage : msg.text
            return (
              <article
                key={msg.id}
                className='cx-side-conv-msg'
                data-role={msg.kind}
                data-message-id={msg.id}
              >
                <div className='cx-side-conv-msg-head'>
                  <span className='cx-side-conv-msg-role'>{roleLabel}</span>
                  <button
                    type='button'
                    className='cx-side-conv-comment-btn'
                    data-side-comment-trigger={msg.id}
                    aria-expanded={isCommentOpen}
                    title={t('side.conv.comment.action')}
                    onClick={() => onToggleComment(msg.id)}
                  >
                    <SideCommentGlyph />
                    <span>{t('side.conv.comment.action')}</span>
                  </button>
                </div>
                {parsedUserTurn?.contextHeader && (
                  <details className='cx-side-conv-inherited-fold' data-side-inherited-fold='true'>
                    <summary className='cx-side-conv-inherited-fold-summary'>
                      <RightDockContextLinkIcon />
                      <span>{t('side.conv.inherited.bubble.label')}</span>
                    </summary>
                    {parsedUserTurn.contextBody && (
                      <pre className='cx-side-conv-inherited-fold-body'>{parsedUserTurn.contextBody}</pre>
                    )}
                  </details>
                )}
                <div className='cx-side-conv-msg-body'>{renderMarkdown(displayBody)}</div>
                {isCommentOpen && (
                  <div className='cx-side-conv-comment-box' data-side-comment-box={msg.id}>
                    <textarea
                      className='cx-side-conv-comment-input'
                      rows={2}
                      value={commentText}
                      placeholder={t('side.conv.comment.placeholder')}
                      aria-label={t('side.conv.comment.action')}
                      disabled={submittingComment}
                      onChange={e => onChangeCommentText(e.target.value)}
                    />
                    <div className='cx-side-conv-comment-actions'>
                      <Button variant='ghost' disabled={submittingComment} onClick={onCancelComment}>
                        {t('side.conv.comment.cancel')}
                      </Button>
                      <Button
                        variant='secondary'
                        data-side-comment-submit='send'
                        disabled={submittingComment}
                        onClick={() => onSubmitComment(msg, 'send')}
                      >
                        {t('side.conv.comment.send')}
                      </Button>
                      <Button
                        variant='primary'
                        data-side-comment-submit='draft'
                        disabled={submittingComment}
                        onClick={() => onSubmitComment(msg, 'draft')}
                      >
                        {t('side.conv.comment.draft')}
                      </Button>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      ))}
      {optimisticMessages.map(msg => (
        <article
          key={msg.id}
          className='cx-side-conv-msg'
          data-role={msg.kind}
          data-optimistic='true'
        >
          <div className='cx-side-conv-msg-head'>
            <span className='cx-side-conv-msg-role'>{t('user')}</span>
          </div>
          <div className='cx-side-conv-msg-body'>{renderMarkdown(msg.text)}</div>
        </article>
      ))}
      {sending && (
        <div className='cx-side-conv-sending-row' data-side-conv-sending='true'>
          <HostLoadingState variant='inline' label={t('side.conv.composer.sending')} />
        </div>
      )}
      {!sending && replying && (
        <div className='cx-side-conv-sending-row' data-side-conv-replying='true'>
          <HostLoadingState variant='inline' label={t('side.conv.composer.replying')} />
        </div>
      )}
      {turnError && (
        <div className='cx-side-conv-turn-error' role='alert' data-side-turn-error='true'>
          <p className='cx-side-conv-turn-error-text'>{turnError.message}</p>
          <Button variant='secondary' onClick={() => onRetryError(turnError.failedText)}>
            {t('side.conv.error.retry')}
          </Button>
        </div>
      )}
    </div>
  )
}

export function SideConversationComposer({
  t,
  value,
  canCompose,
  sending,
  modelHint,
  onChange,
  onSend,
}: {
  readonly t: Copy
  readonly value: string
  readonly canCompose: boolean
  readonly sending: boolean
  readonly modelHint: string
  readonly onChange: (next: string) => void
  readonly onSend: () => void
}) {
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onSend()
    }
  }
  return (
    <div className='cx-side-conv-composer' data-side-conv-composer='true'>
      <div className='cx-side-conv-composer-box'>
        <textarea
          className='cx-side-conv-composer-input'
          data-side-conv-input='true'
          rows={2}
          value={value}
          disabled={!canCompose || sending}
          placeholder={canCompose ? t('side.conv.composer.placeholder') : t('side.conv.composer.readonly')}
          aria-label={t('side.conv.composer.placeholder')}
          onChange={e => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <div className='cx-side-conv-composer-footer'>
          <span className='cx-side-conv-composer-hint'>{modelHint}</span>
          <Button
            variant='primary'
            className='cx-side-conv-send-btn'
            data-side-conv-send='true'
            disabled={!canCompose || sending || !value.trim()}
            aria-label={t('side.conv.composer.send')}
            title={t('side.conv.composer.send')}
            onClick={onSend}
          >
            <RightDockSendIcon />
            <span>{sending ? t('side.conv.composer.sending') : t('side.conv.composer.send')}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
