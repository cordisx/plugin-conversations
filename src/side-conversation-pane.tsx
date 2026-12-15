import type {
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTaskContentItem,
} from 'cordisx/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button, Icon, SearchField } from 'cordisx/ui'
import type { ConversationPaneProvider, ConversationPaneRenderContext } from './conversation-pane-contract.js'
import {
  type ConversationDockRuntimeValue,
  RightDockPlusIcon,
  useConversationDockRuntime,
} from './conversation-pane-runtime-context.js'
import { HostLoadingState } from './host-loading-state.js'
import { ComposerPopover } from './host-popover.js'
import { type Copy, diagnostic, messages } from './locales.js'
import { readTaskPaginated } from './native-session-metadata.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { readCachedSessionProjection, writeCachedSessionProjection } from './session-cache.js'
import { key, type Ref, same } from './session.js'
import {
  buildSideConversationInheritedContext,
  formatSideConversationFirstTurnPrompt,
  readSideConversationParams,
  resolveSideConversationTargetModel,
  type SideConversationMode,
} from './side-conversation-context.js'
import {
  SideConversationComposer,
  SideConversationInheritedBar,
  SideConversationTurnsList,
  type SideMessageItem,
  type SideTurnError,
  type SideTurnView,
} from './side-conversation-views.js'
import { INITIAL_CHAT_TURNS_LIMIT } from './timeline-index.js'
import './side-conversation-pane.css'

export const SIDE_CONVERSATION_PANE_TYPE = 'side-conversation' as const

type CreateTaskCompat = {
  create(input: {
    readonly model: { readonly providerId: string; readonly modelId: string }
    readonly cwd?: string
  }): ReturnType<CordisXPlatform['tasks']['create']>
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
      result.push({ turnId: turn.id, state: turn.state, messages: msgs, toolCount })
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

function buildCompactSideTitle(userPrompt: string, fallbackPrefix: string): string {
  const cleaned = userPrompt.replace(/\s+/gu, ' ').trim()
  if (!cleaned) return fallbackPrefix
  return cleaned.length > 28 ? `${cleaned.slice(0, 27).trimEnd()}…` : cleaned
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
  const parsedParams = useMemo(() => readSideConversationParams(ctx.pane.params), [ctx.pane.params])

  const liveInherited = useMemo(() => {
    if (selectedRef && !parsedParams.parentConversationId) return undefined
    if (parsedParams.mode === 'browse') return undefined
    return buildSideConversationInheritedContext({
      hostId: runtime?.hostId,
      activeConversationId: ctx.activeConversationId,
      activeSessionRef: runtime?.activeSessionRef,
      activeSessionProjection: runtime?.activeSessionProjection,
      sessions,
      org: runtime?.org,
      fallbackCwd: runtime?.activeDraftCwd,
      fallbackModel: runtime?.activeDraftModel,
    })
  }, [
    selectedRef,
    parsedParams.parentConversationId,
    parsedParams.mode,
    runtime?.hostId,
    runtime?.activeSessionRef,
    runtime?.activeSessionProjection,
    runtime?.org,
    runtime?.activeDraftCwd,
    runtime?.activeDraftModel,
    ctx.activeConversationId,
    sessions,
  ])

  const parentConversationId = parsedParams.parentConversationId ?? liveInherited?.parentConversationId
  const parentTitle = parsedParams.parentTitle ?? liveInherited?.parentTitle
  const parentCwd = parsedParams.parentCwd ?? liveInherited?.parentCwd
  const parentModel = parsedParams.parentModel ?? liveInherited?.parentModel
  const inheritedContextSummary = parsedParams.inheritedContextSummary ?? liveInherited?.inheritedContextSummary
  const focusedExcerpt = parsedParams.focusedExcerpt ?? liveInherited?.focusedExcerpt
  const contextApplied = parsedParams.contextApplied

  const effectiveMode: SideConversationMode = selectedRef
    ? 'chat'
    : parsedParams.mode === 'browse'
    ? 'browse'
    : parentConversationId
    ? 'new-inherited'
    : 'new'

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
  const [contextExpanded, setContextExpanded] = useState(Boolean(focusedExcerpt))
  const [attachInheritedContext, setAttachInheritedContext] = useState(true)
  const [composerText, setComposerText] = useState('')
  const [sending, setSending] = useState(false)
  const [optimisticMessages, setOptimisticMessages] = useState<readonly SideMessageItem[]>([])
  const [turnError, setTurnError] = useState<SideTurnError | null>(null)
  const aliveRef = useRef(true)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      if (pollTimerRef.current !== undefined) clearTimeout(pollTimerRef.current)
    }
  }, [])

  const loadSession = useCallback(
    async (target: Ref, background = false): Promise<CordisXSessionProjection | undefined> => {
      if (!runtime) return undefined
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
        if (!aliveRef.current) return undefined
        if (!res.ok) {
          if (!background) setError(diagnostic(Error(res.error.code), t))
          return undefined
        }
        if (!same(target, res.value.ref)) return undefined
        setProjection(res.value)
        setError('')
        writeCachedSessionProjection(runtime.hostId, res.value)
        return res.value
      } catch (err) {
        if (!aliveRef.current) return undefined
        if (!background) setError(diagnostic(err, t))
        return undefined
      } finally {
        if (aliveRef.current && !background) setLoading(false)
      }
    },
    [runtime, t],
  )

  useEffect(() => {
    setOptimisticMessages([])
    setTurnError(null)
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
  const activeParentSummary = useMemo(
    () => (runtime?.activeSessionRef ? sessions.find(s => same(s.ref, runtime.activeSessionRef!)) : undefined),
    [sessions, runtime?.activeSessionRef],
  )

  const selectedTitle = selectedSummary
    ? resolveSessionLabel(selectedSummary, runtime)
    : projection
    ? resolveSessionDisplayTitle(projection).trim() || selectedRef?.remoteSessionId || t('side.conv.title')
    : selectedRef
    ? (ctx.pane.title?.trim() || selectedRef.remoteSessionId)
    : effectiveMode === 'browse'
    ? t('side.conv.pick.placeholder')
    : t('side.conv.new.label')

  const handlePickSession = (summary: CordisXSessionSummary) => {
    const title = resolveSessionLabel(summary, runtime)
    setPickerOpen(false)
    setSearchTerm('')
    setActiveCommentMsgId(null)
    setCommentText('')
    setTurnError(null)
    setOptimisticMessages([])
    ctx.updatePane({
      title,
      params: {
        ...ctx.pane.params,
        mode: 'chat',
        threadId: key(summary.ref),
        sessionRef: {
          providerId: summary.ref.providerId,
          remoteSessionId: summary.ref.remoteSessionId,
        },
        parentConversationId: undefined,
        parentTitle: undefined,
        parentCwd: undefined,
        parentModel: undefined,
        inheritedContextSummary: undefined,
        focusedExcerpt: undefined,
        contextApplied: undefined,
      },
    })
  }

  const handleSwitchToNewInherited = () => {
    const freshInherited = buildSideConversationInheritedContext({
      hostId: runtime?.hostId,
      activeConversationId: ctx.activeConversationId,
      activeSessionRef: runtime?.activeSessionRef,
      activeSessionProjection: runtime?.activeSessionProjection,
      sessions,
      org: runtime?.org,
      fallbackCwd: runtime?.activeDraftCwd,
      fallbackModel: runtime?.activeDraftModel,
    })
    setPickerOpen(false)
    setSearchTerm('')
    setActiveCommentMsgId(null)
    setCommentText('')
    setTurnError(null)
    setOptimisticMessages([])
    setProjection(undefined)
    setAttachInheritedContext(true)
    ctx.updatePane({
      title: freshInherited
        ? `${t('side.conv.title')} · ${freshInherited.parentTitle.slice(0, 18)}`
        : t('side.conv.new.label'),
      params: {
        mode: freshInherited ? 'new-inherited' : 'new',
        threadId: undefined,
        sessionRef: undefined,
        ...(freshInherited
          ? {
            parentConversationId: freshInherited.parentConversationId,
            parentTitle: freshInherited.parentTitle,
            ...(freshInherited.parentCwd ? { parentCwd: freshInherited.parentCwd } : {}),
            ...(freshInherited.parentModel ? { parentModel: freshInherited.parentModel } : {}),
            inheritedContextSummary: freshInherited.inheritedContextSummary,
          }
          : {
            parentConversationId: undefined,
            parentTitle: undefined,
            parentCwd: undefined,
            parentModel: undefined,
            inheritedContextSummary: undefined,
          }),
        focusedExcerpt: undefined,
        contextApplied: false,
      },
    })
  }

  const turns = useMemo(() => extractSideTurns(projection), [projection])

  const platformCaps = runtime?.platform.status().supportedCapabilities ?? []
  const platformMode = runtime?.platform.status().mode ?? 'read-only'
  const targetModel = useMemo(
    () =>
      resolveSideConversationTargetModel({
        parentModel,
        models: runtime?.models,
        activeSessionSummary: activeParentSummary,
        sessions,
      }),
    [parentModel, runtime?.models, activeParentSummary, sessions],
  )
  const canCreateSideChat = Boolean(
    runtime
      && platformMode !== 'read-only'
      && typeof runtime.platform.tasks?.create === 'function'
      && typeof runtime.platform.turns?.submit === 'function'
      && targetModel
      && (platformCaps.length === 0
        || (platformCaps.includes('tasks.create') && platformCaps.includes('turns.submit'))),
  )
  const canSendInExisting = Boolean(
    runtime
      && selectedRef
      && platformMode !== 'read-only'
      && typeof runtime.platform.turns?.submit === 'function'
      && (platformCaps.length === 0 || platformCaps.includes('turns.submit')),
  )
  const canCompose = selectedRef ? canSendInExisting : canCreateSideChat
  const showComposer = effectiveMode !== 'browse' || Boolean(selectedRef)

  const scheduleFollowupPoll = useCallback(
    (target: Ref, attempt = 0) => {
      if (pollTimerRef.current !== undefined) clearTimeout(pollTimerRef.current)
      if (attempt >= 8) return
      pollTimerRef.current = setTimeout(async () => {
        if (!aliveRef.current) return
        const latest = await loadSession(target, true)
        if (!aliveRef.current || !latest) return
        setOptimisticMessages([])
        const lastTurn = latest.turns[latest.turns.length - 1]
        if (lastTurn && lastTurn.state === 'in-progress') {
          scheduleFollowupPoll(target, attempt + 1)
        }
      }, attempt === 0 ? 450 : 1200)
    },
    [loadSession],
  )

  const handleSendSideMessage = async (overrideText?: string) => {
    const rawText = (overrideText ?? composerText).trim()
    if (!rawText || sending || !runtime) return
    setTurnError(null)
    setSending(true)
    if (overrideText === undefined) setComposerText('')

    const optimisticId = `optimistic-${Date.now()}`
    setOptimisticMessages(prev => [
      ...prev,
      { id: optimisticId, turnId: optimisticId, kind: 'user-message', text: rawText },
    ])

    try {
      let targetRef = selectedRef
      let messageToSend = rawText
      const shouldPrependContext = !targetRef && attachInheritedContext && Boolean(inheritedContextSummary)

      if (!targetRef) {
        if (!targetModel || typeof runtime.platform.tasks?.create !== 'function') {
          throw Error('target.unavailable')
        }
        const tasksCompat = runtime.platform.tasks as unknown as CreateTaskCompat
        const created = await tasksCompat.create({
          model: targetModel,
          ...(parentCwd ? { cwd: parentCwd } : {}),
        })
        if (!created.ok) throw Error(created.error.code)
        targetRef = created.value.session.ref
        runtime.onCreatedSideSession?.(created.value.session)
        messageToSend = formatSideConversationFirstTurnPrompt({
          userMessage: rawText,
          includeInheritedContext: shouldPrependContext,
          parentTitle,
          parentConversationId,
          inheritedContextSummary,
          focusedExcerpt,
        })
      }

      if (typeof runtime.platform.turns?.submit !== 'function') {
        throw Error('turns.unavailable')
      }
      const submitted = await runtime.platform.turns.submit({
        session: targetRef,
        message: messageToSend,
      })
      if (!submitted.ok) throw Error(submitted.error.code)

      if (!selectedRef && targetRef) {
        ctx.updatePane({
          title: buildCompactSideTitle(rawText, t('side.conv.title')),
          params: {
            ...ctx.pane.params,
            mode: 'chat',
            threadId: key(targetRef),
            sessionRef: {
              providerId: targetRef.providerId,
              remoteSessionId: targetRef.remoteSessionId,
            },
            ...(parentConversationId ? { parentConversationId } : {}),
            ...(parentTitle ? { parentTitle } : {}),
            ...(parentCwd ? { parentCwd } : {}),
            ...(parentModel ? { parentModel } : {}),
            ...(inheritedContextSummary ? { inheritedContextSummary } : {}),
            ...(focusedExcerpt ? { focusedExcerpt } : {}),
            contextApplied: shouldPrependContext,
          },
        })
      }

      const refreshed = await loadSession(targetRef, true)
      if (aliveRef.current) {
        if (refreshed && extractSideTurns(refreshed).length > 0) {
          setOptimisticMessages([])
        }
        scheduleFollowupPoll(targetRef, 0)
      }
    } catch (err) {
      if (aliveRef.current) {
        setOptimisticMessages(prev => prev.filter(item => item.id !== optimisticId))
        setTurnError({
          id: `err-${Date.now()}`,
          failedText: rawText,
          message: diagnostic(err, t),
        })
        if (overrideText === undefined) setComposerText(rawText)
      }
    } finally {
      if (aliveRef.current) {
        setSending(false)
        requestAnimationFrame(() => {
          if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
        })
      }
    }
  }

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

  const showInheritedBanner = Boolean(parentConversationId && parentTitle)

  return (
    <div
      className='cx-side-conv'
      data-side-conversation-pane='true'
      data-side-conv-mode={effectiveMode}
      data-has-inherited-context={showInheritedBanner ? 'true' : undefined}
    >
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
              <button
                type='button'
                className='cx-side-conv-new-option'
                data-side-conv-new='true'
                onClick={handleSwitchToNewInherited}
              >
                <RightDockPlusIcon className='cx-side-conv-new-icon' />
                <span>
                  {ctx.activeConversationId ? t('side.conv.new.action') : t('side.conv.new.action.plain')}
                </span>
              </button>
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

      {showInheritedBanner && parentConversationId && parentTitle && (
        <SideConversationInheritedBar
          t={t}
          parentConversationId={parentConversationId}
          parentTitle={parentTitle}
          parentCwd={parentCwd}
          modelId={targetModel?.modelId}
          inheritedContextSummary={inheritedContextSummary}
          focusedExcerpt={focusedExcerpt}
          contextApplied={contextApplied}
          hasSelectedSession={Boolean(selectedRef)}
          contextExpanded={contextExpanded}
          attachInheritedContext={attachInheritedContext}
          onToggleExpand={() => setContextExpanded(prev => !prev)}
          onToggleAttach={setAttachInheritedContext}
        />
      )}

      <div ref={bodyRef} className='cx-side-conv-body'>
        {!selectedRef && optimisticMessages.length === 0
          ? (
            <div className='cx-side-conv-empty'>
              <p className='cx-side-conv-empty-text'>
                {effectiveMode === 'browse' ? t('side.conv.empty.pick') : t('side.conv.empty.new.desc')}
              </p>
              {sessions.length > 0 && (
                <div className='cx-side-conv-quick-section'>
                  {effectiveMode !== 'browse' && (
                    <div className='cx-side-conv-quick-heading'>{t('side.conv.quick.existing.heading')}</div>
                  )}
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
                </div>
              )}
              {turnError && (
                <div className='cx-side-conv-turn-error' role='alert' data-side-turn-error='true'>
                  <p className='cx-side-conv-turn-error-text'>{turnError.message}</p>
                  <Button variant='secondary' onClick={() => void handleSendSideMessage(turnError.failedText)}>
                    {t('side.conv.error.retry')}
                  </Button>
                </div>
              )}
            </div>
          )
          : error
          ? (
            <div className='cx-side-conv-empty' role='alert'>
              <p className='cx-side-conv-empty-text'>{error}</p>
              {selectedRef && (
                <Button variant='secondary' onClick={() => void loadSession(selectedRef, false)}>
                  {t('side.conv.retry')}
                </Button>
              )}
            </div>
          )
          : loading && !projection && optimisticMessages.length === 0
          ? (
            <div className='cx-side-conv-empty'>
              <HostLoadingState variant='inline' label={t('side.conv.loading')} />
            </div>
          )
          : turns.length === 0 && optimisticMessages.length === 0
          ? (
            <div className='cx-side-conv-empty'>
              <p className='cx-side-conv-empty-text'>{t('side.conv.empty.turns')}</p>
            </div>
          )
          : (
            <SideConversationTurnsList
              t={t}
              turns={turns}
              optimisticMessages={optimisticMessages}
              sending={sending}
              turnError={turnError}
              activeCommentMsgId={activeCommentMsgId}
              commentText={commentText}
              submittingComment={submittingComment}
              onToggleComment={msgId => {
                if (activeCommentMsgId === msgId) {
                  setActiveCommentMsgId(null)
                  setCommentText('')
                } else {
                  setActiveCommentMsgId(msgId)
                  setCommentText('')
                }
              }}
              onChangeCommentText={setCommentText}
              onCancelComment={() => {
                setActiveCommentMsgId(null)
                setCommentText('')
              }}
              onSubmitComment={(msg, mode) => void handleSubmitComment(msg, mode)}
              onRetryError={failedText => void handleSendSideMessage(failedText)}
            />
          )}
      </div>

      {showComposer && (
        <SideConversationComposer
          t={t}
          value={composerText}
          canCompose={canCompose}
          sending={sending}
          modelHint={selectedSummary?.model.modelId ?? projection?.model.modelId ?? targetModel?.modelId ?? ''}
          onChange={setComposerText}
          onSend={() => void handleSendSideMessage()}
        />
      )}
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
