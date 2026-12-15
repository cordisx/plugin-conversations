import type { CordisXSessionProjection, CordisXSessionSummary, CordisXTaskContentItem } from 'cordisx/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button, Icon, MarkdownViewer, SearchField } from 'cordisx/ui'
import type { ConversationPaneProvider, ConversationPaneRenderContext } from './conversation-pane-contract.js'
import { type ConversationDockRuntimeValue, useConversationDockRuntime } from './conversation-pane-runtime-context.js'
import { ComposerPopover } from './host-popover.js'
import { HostLoadingState } from './host-loading-state.js'
import { type Copy, diagnostic, messages } from './locales.js'
import { readTaskPaginated } from './native-session-metadata.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { readCachedSessionProjection, writeCachedSessionProjection } from './session-cache.js'
import { key, type Ref, same } from './session.js'
import { INITIAL_CHAT_TURNS_LIMIT } from './timeline-index.js'
import './side-conversation-pane.css'

export const SIDE_CONVERSATION_PANE_TYPE = 'side-conversation' as const

type SideMessageItem = {
  readonly id: string
  readonly turnId: string
  readonly kind: 'user-message' | 'assistant-message'
  readonly text: string
}

type SideTurnView = {
  readonly turnId: string
  readonly state: string
  readonly messages: readonly SideMessageItem[]
  readonly toolCount: number
}

function fallbackCopy(locale?: 'zh-CN' | 'en'): Copy {
  const dict = messages(locale === 'en' ? 1 : 0)
  return ((name: string) => dict[name as keyof typeof dict] ?? name) as Copy
}

function parseThreadIdRef(
  threadId: string,
  sessions?: readonly CordisXSessionSummary[],
): Ref | undefined {
  const trimmed = threadId.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (
        Array.isArray(parsed)
        && parsed.length === 2
        && typeof parsed[0] === 'string'
        && typeof parsed[1] === 'string'
        && parsed[0].trim()
        && parsed[1].trim()
      ) {
        return { providerId: parsed[0].trim(), remoteSessionId: parsed[1].trim() }
      }
    } catch { /* Fall through to delimiter / session lookup. */ }
  }
  const sepIndex = trimmed.indexOf(':')
  if (sepIndex > 0 && sepIndex < trimmed.length - 1) {
    const providerId = trimmed.slice(0, sepIndex).trim()
    const remoteSessionId = trimmed.slice(sepIndex + 1).trim()
    if (providerId && remoteSessionId) return { providerId, remoteSessionId }
  }
  const matched = sessions?.find(s => s.ref.remoteSessionId === trimmed || key(s.ref) === trimmed)
  if (matched) return matched.ref
  return undefined
}

function readParamSessionRef(
  params: Readonly<Record<string, unknown>>,
  sessions?: readonly CordisXSessionSummary[],
): Ref | undefined {
  const raw = params.sessionRef
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const providerId = typeof Reflect.get(raw, 'providerId') === 'string'
      ? (Reflect.get(raw, 'providerId') as string).trim()
      : ''
    const remoteSessionId = typeof Reflect.get(raw, 'remoteSessionId') === 'string'
      ? (Reflect.get(raw, 'remoteSessionId') as string).trim()
      : ''
    if (providerId && remoteSessionId) return { providerId, remoteSessionId }
  }
  if (typeof params.threadId === 'string' && params.threadId.trim()) {
    return parseThreadIdRef(params.threadId, sessions)
  }
  return undefined
}

function extractItemText(item: CordisXTaskContentItem): string {
  const directText = Reflect.get(item, 'text')
  if (typeof directText === 'string' && directText.trim()) return directText.trim()
  const content = Reflect.get(item, 'content')
  if (typeof content === 'string' && content.trim()) return content.trim()
  return ''
}

function extractSideTurns(projection: CordisXSessionProjection | undefined): readonly SideTurnView[] {
  if (!projection) return []
  const result: SideTurnView[] = []
  for (const turn of projection.turns) {
    const msgs: SideMessageItem[] = []
    let toolCount = 0
    for (let idx = 0; idx < turn.items.length; idx += 1) {
      const item = turn.items[idx]!
      if (item.kind === 'user-message' || item.kind === 'assistant-message') {
        const text = extractItemText(item)
        if (!text) continue
        msgs.push({
          id: item.id || `${turn.id}-${idx}`,
          turnId: turn.id,
          kind: item.kind,
          text,
        })
      } else if (item.kind === 'tool') {
        toolCount += 1
      }
    }
    if (msgs.length > 0 || toolCount > 0) {
      result.push({
        turnId: turn.id,
        state: turn.state,
        messages: msgs,
        toolCount,
      })
    }
  }
  return result
}

function resolveSessionLabel(
  summary: CordisXSessionSummary,
  runtime?: ConversationDockRuntimeValue,
): string {
  const custom = runtime?.org?.sessions[key(summary.ref)]?.customTitle?.trim()
  if (custom) return custom
  const resolved = resolveSessionDisplayTitle(summary).trim()
  return resolved || summary.ref.remoteSessionId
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

function ChevronDownGlyph() {
  return (
    <svg className='cx-side-conv-caret' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5L6 7.5L9 4.5'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export type SideConversationPaneProps = {
  readonly ctx: ConversationPaneRenderContext
  readonly runtimeOverride?: ConversationDockRuntimeValue
}

export function SideConversationPane({ ctx, runtimeOverride }: SideConversationPaneProps) {
  const contextRuntime = useConversationDockRuntime()
  const runtime = runtimeOverride ?? contextRuntime
  const t: Copy = runtime?.t ?? fallbackCopy(ctx.locale)

  const sessions = runtime?.sessions ?? []
  const selectedRef = useMemo(() => readParamSessionRef(ctx.pane.params, sessions), [ctx.pane.params, sessions])
  const selectedKey = selectedRef ? key(selectedRef) : undefined

  const [pickerOpen, setPickerOpen] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [projection, setProjection] = useState<CordisXSessionProjection | undefined>(() =>
    selectedRef && runtime ? readCachedSessionProjection(runtime.hostId, selectedRef) : undefined
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeCommentMsgId, setActiveCommentMsgId] = useState<string | null>(null)
  const [commentText, setCommentText] = useState('')
  const [submittingComment, setSubmittingComment] = useState(false)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const loadSession = useCallback(
    async (target: Ref, background = false) => {
      if (!runtime) return
      if (!background) {
        const cached = readCachedSessionProjection(runtime.hostId, target)
        setProjection(cached)
        if (!cached) setLoading(true)
        setError('')
      }
      try {
        const res = await readTaskPaginated(runtime.platform, {
          session: target,
          limit: INITIAL_CHAT_TURNS_LIMIT,
        })
        if (!aliveRef.current) return
        if (!res.ok) {
          if (!background) setError(diagnostic(Error(res.error.code), t))
          return
        }
        if (!same(target, res.value.ref)) return
        setProjection(res.value)
        setError('')
        writeCachedSessionProjection(runtime.hostId, res.value)
      } catch (err) {
        if (!aliveRef.current) return
        if (!background) setError(diagnostic(err, t))
      } finally {
        if (aliveRef.current && !background) setLoading(false)
      }
    },
    [runtime, t],
  )

  // Initial load + SWR revalidation on window focus / visibilitychange (no manual refresh button).
  useEffect(() => {
    if (!selectedRef || !runtime) {
      setProjection(undefined)
      setLoading(false)
      setError('')
      return
    }
    void loadSession(selectedRef, false)
    if (typeof window === 'undefined') return
    const revalidate = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void loadSession(selectedRef, true)
    }
    window.addEventListener('focus', revalidate)
    document.addEventListener('visibilitychange', revalidate)
    return () => {
      window.removeEventListener('focus', revalidate)
      document.removeEventListener('visibilitychange', revalidate)
    }
  }, [selectedKey, runtime, loadSession])

  const filteredSessions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    if (!q) return sessions
    return sessions.filter(s => {
      const title = resolveSessionLabel(s, runtime).toLowerCase()
      const modelId = s.model.modelId.toLowerCase()
      return title.includes(q) || modelId.includes(q) || s.ref.remoteSessionId.toLowerCase().includes(q)
    })
  }, [sessions, searchTerm, runtime])

  const selectedSummary = useMemo(
    () => (selectedRef ? sessions.find(s => same(s.ref, selectedRef)) : undefined),
    [sessions, selectedRef],
  )

  const selectedTitle = selectedSummary
    ? resolveSessionLabel(selectedSummary, runtime)
    : projection
    ? resolveSessionDisplayTitle(projection).trim() || selectedRef?.remoteSessionId || t('side.conv.title')
    : selectedRef
    ? (ctx.pane.title?.trim() || selectedRef.remoteSessionId)
    : t('side.conv.pick.placeholder')

  const handlePickSession = (summary: CordisXSessionSummary) => {
    const title = resolveSessionLabel(summary, runtime)
    setPickerOpen(false)
    setSearchTerm('')
    setActiveCommentMsgId(null)
    setCommentText('')
    ctx.updatePane({
      title,
      params: {
        ...ctx.pane.params,
        threadId: key(summary.ref),
        sessionRef: {
          providerId: summary.ref.providerId,
          remoteSessionId: summary.ref.remoteSessionId,
        },
      },
    })
  }

  const turns = useMemo(() => extractSideTurns(projection), [projection])

  const handleSubmitComment = async (msg: SideMessageItem, mode: 'draft' | 'send') => {
    if (submittingComment) return
    setSubmittingComment(true)
    try {
      const roleLabel = msg.kind === 'user-message' ? t('user') : t('assistant')
      await ctx.submitReviewComment({
        paneType: SIDE_CONVERSATION_PANE_TYPE,
        paneTitle: selectedRef ? selectedTitle : t('side.conv.title'),
        targetLabel: roleLabel,
        domSnippet: msg.text,
        comment: commentText.trim(),
        mode,
      })
      if (aliveRef.current) {
        setActiveCommentMsgId(null)
        setCommentText('')
      }
    } finally {
      if (aliveRef.current) setSubmittingComment(false)
    }
  }

  const renderMarkdown = (source: string) => {
    if (typeof MarkdownViewer === 'function') {
      return <MarkdownViewer source={source} />
    }
    return <p className='cx-side-conv-plain-text'>{source}</p>
  }

  return (
    <div className='cx-side-conv' data-side-conversation-pane='true'>
      <div className='cx-side-conv-toolbar'>
        <ComposerPopover
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          placement='bottom'
          align='start'
          role='listbox'
          aria-label={t('side.conv.picker.label')}
          className='cx-side-conv-picker-popover'
          trigger={
            <button
              type='button'
              className='cx-side-conv-picker-trigger'
              data-side-conv-picker='true'
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen(open => !open)}
            >
              <span className='cx-side-conv-picker-label'>{selectedTitle}</span>
              <ChevronDownGlyph />
            </button>
          }
          content={
            <div className='cx-side-conv-picker-panel'>
              <SearchField
                value={searchTerm}
                onChange={setSearchTerm}
                placeholder={t('side.conv.search.placeholder')}
                aria-label={t('side.conv.search.placeholder')}
                className='cx-side-conv-search'
              />
              <div className='cx-side-conv-picker-list'>
                {filteredSessions.length === 0
                  ? <div className='cx-side-conv-picker-empty'>{t('side.conv.empty.sessions')}</div>
                  : filteredSessions.map(summary => {
                    const sKey = key(summary.ref)
                    const isSelected = selectedKey === sKey
                    const isCurrentMain = runtime?.activeSessionRef
                      ? same(summary.ref, runtime.activeSessionRef)
                      : false
                    const title = resolveSessionLabel(summary, runtime)
                    return (
                      <button
                        key={sKey}
                        type='button'
                        role='option'
                        aria-selected={isSelected}
                        className='cx-side-conv-picker-option'
                        data-selected={isSelected ? 'true' : undefined}
                        data-session-id={summary.ref.remoteSessionId}
                        onClick={() => handlePickSession(summary)}
                      >
                        <span className='cx-side-conv-picker-option-head'>
                          <span className='cx-side-conv-picker-option-title'>{title}</span>
                          {isCurrentMain && (
                            <span className='cx-side-conv-current-badge'>{t('side.conv.current.tag')}</span>
                          )}
                        </span>
                        <span className='cx-side-conv-picker-option-meta'>{summary.model.modelId}</span>
                      </button>
                    )
                  })}
              </div>
            </div>
          }
        />
        {selectedRef && runtime?.onOpenSessionInMain && (
          <Button
            variant='ghost'
            presentation='icon'
            className='cx-side-conv-open-btn'
            aria-label={t('side.conv.open.main')}
            title={t('side.conv.open.main')}
            onClick={() => runtime.onOpenSessionInMain?.(selectedRef)}
          >
            <Icon name='host:open' className='cx-btn-icon' aria-hidden='true' />
          </Button>
        )}
      </div>

      <div className='cx-side-conv-body'>
        {!selectedRef
          ? (
            <div className='cx-side-conv-empty'>
              <p className='cx-side-conv-empty-text'>{t('side.conv.empty.pick')}</p>
              {sessions.length > 0 && (
                <div className='cx-side-conv-quick-list'>
                  {sessions.slice(0, 5).map(summary => {
                    const sKey = key(summary.ref)
                    const title = resolveSessionLabel(summary, runtime)
                    return (
                      <button
                        key={sKey}
                        type='button'
                        className='cx-side-conv-quick-item'
                        data-quick-session-id={summary.ref.remoteSessionId}
                        onClick={() => handlePickSession(summary)}
                      >
                        <span className='cx-side-conv-quick-title'>{title}</span>
                        <span className='cx-side-conv-quick-meta'>{summary.model.modelId}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )
          : error
          ? (
            <div className='cx-side-conv-empty' role='alert'>
              <p className='cx-side-conv-empty-text'>{error}</p>
              <Button variant='secondary' onClick={() => void loadSession(selectedRef, false)}>
                {t('side.conv.retry')}
              </Button>
            </div>
          )
          : loading && !projection
          ? (
            <div className='cx-side-conv-empty'>
              <HostLoadingState variant='inline' label={t('side.conv.loading')} />
            </div>
          )
          : turns.length === 0
          ? (
            <div className='cx-side-conv-empty'>
              <p className='cx-side-conv-empty-text'>{t('side.conv.empty.turns')}</p>
            </div>
          )
          : (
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
                            onClick={() => {
                              if (isCommentOpen) {
                                setActiveCommentMsgId(null)
                                setCommentText('')
                              } else {
                                setActiveCommentMsgId(msg.id)
                                setCommentText('')
                              }
                            }}
                          >
                            <SideCommentGlyph />
                            <span>{t('side.conv.comment.action')}</span>
                          </button>
                        </div>
                        <div className='cx-side-conv-msg-body'>{renderMarkdown(msg.text)}</div>
                        {isCommentOpen && (
                          <div className='cx-side-conv-comment-box' data-side-comment-box={msg.id}>
                            <textarea
                              className='cx-side-conv-comment-input'
                              rows={2}
                              value={commentText}
                              placeholder={t('side.conv.comment.placeholder')}
                              aria-label={t('side.conv.comment.action')}
                              disabled={submittingComment}
                              onChange={e => setCommentText(e.target.value)}
                            />
                            <div className='cx-side-conv-comment-actions'>
                              <Button
                                variant='ghost'
                                disabled={submittingComment}
                                onClick={() => {
                                  setActiveCommentMsgId(null)
                                  setCommentText('')
                                }}
                              >
                                {t('side.conv.comment.cancel')}
                              </Button>
                              <Button
                                variant='secondary'
                                data-side-comment-submit='send'
                                disabled={submittingComment}
                                onClick={() => void handleSubmitComment(msg, 'send')}
                              >
                                {t('side.conv.comment.send')}
                              </Button>
                              <Button
                                variant='primary'
                                data-side-comment-submit='draft'
                                disabled={submittingComment}
                                onClick={() => void handleSubmitComment(msg, 'draft')}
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
            </div>
          )}
      </div>
    </div>
  )
}

/** Built-in Side Conversation provider registered via the standard `cordisx.conversation-pane/v1` contract. */
export function createSideConversationPaneProvider(locale: 'zh-CN' | 'en' = 'zh-CN'): ConversationPaneProvider {
  const t = fallbackCopy(locale)
  return {
    type: SIDE_CONVERSATION_PANE_TYPE,
    title: t('side.conv.title'),
    description: t('side.conv.description'),
    icon: 'host:chat',
    group: 'builtin',
    order: 10,
    keepAlive: true,
    supportsRemoteNode: false,
    supportsReviewComments: true,
    defaultScope: 'conversation',
    defaultParams: {},
    render: ctx => <SideConversationPane ctx={ctx} />,
  }
}

export const BUILTIN_CONVERSATION_PANE_PROVIDERS: readonly ConversationPaneProvider[] = [
  createSideConversationPaneProvider('zh-CN'),
]
