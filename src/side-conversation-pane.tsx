import type { CordisXPlatform, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button, Icon, SearchField } from 'cordisx/ui'
import type { ConversationPaneProvider, ConversationPaneRenderContext } from './conversation-pane-contract.js'
import { RightDockChevronIcon, RightDockPlusIcon } from './conversation-pane-icons.js'
import { type ConversationDockRuntimeValue, useConversationDockRuntime } from './conversation-pane-runtime-context.js'
import { HostLoadingState } from './host-loading-state.js'
import { ComposerPopover } from './host-popover.js'
import {
  applyStreamEventToProjection,
  getPlatformTasksSubscribe,
  isTerminalTurnStatus,
} from './live-session-stream-reducer.js'
import { type Copy, diagnostic, messages } from './locales.js'
import { readTaskPaginated } from './native-session-metadata.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { readCachedSessionProjection, writeCachedSessionProjection } from './session-cache.js'
import { key, type Ref, same } from './session.js'
import {
  buildCompactSideTitle,
  buildSideConversationInheritedContext,
  extractSideItemText,
  formatSideConversationFirstTurnPrompt,
  isSideTurnStillPending,
  MAX_SIDE_POLL_ATTEMPTS,
  readSideConversationParams,
  readSideParamSessionRef,
  resolveSideConversationTargetModel,
  type SideConversationMode,
  sidePollDelayMs,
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
export { isSideTurnStillPending, MAX_SIDE_POLL_ATTEMPTS, sidePollDelayMs }

type CreateTaskCompat = {
  create(input: {
    readonly model: { readonly providerId: string; readonly modelId: string }
    readonly cwd?: string
    readonly initialMessage?: string
  }): Promise<
    | {
      readonly ok: true
      readonly value: {
        readonly status?: 'created' | 'created-initial-turn-failed'
        readonly session: CordisXSessionSummary
        readonly initialTurn?: unknown
        readonly error?: { readonly code: string; readonly message?: string }
      }
    }
    | { readonly ok: false; readonly error: { readonly code: string } }
  >
}

export async function dispatchSideConversationMessage(input: {
  readonly platform: Pick<CordisXPlatform, 'tasks' | 'turns'>
  readonly existingTargetRef?: Ref
  readonly targetModel?: { readonly providerId: string; readonly modelId: string }
  readonly cwd?: string
  readonly rawText: string
  readonly firstTurnMessage: string
  readonly onCreatedSideSession?: (session: CordisXSessionSummary) => void
}): Promise<{ readonly targetRef: Ref; readonly submittedByCreate: boolean }> {
  let targetRef = input.existingTargetRef
  let messageToSend = input.rawText
  let submittedByCreate = false

  if (!targetRef) {
    if (!input.targetModel || typeof input.platform.tasks?.create !== 'function') {
      throw Error('target.unavailable')
    }
    messageToSend = input.firstTurnMessage
    const tasksCompat = input.platform.tasks as unknown as CreateTaskCompat
    const created = await tasksCompat.create({
      model: input.targetModel,
      ...(input.cwd ? { cwd: input.cwd } : {}),
      initialMessage: messageToSend,
    })
    if (!created.ok) throw Error(created.error.code)
    if (created.value.status === 'created-initial-turn-failed') {
      throw Error(created.value.error?.code ?? 'initial-turn-failed')
    }
    targetRef = created.value.session.ref
    input.onCreatedSideSession?.(created.value.session)
    submittedByCreate = Boolean(created.value.initialTurn)
  }

  if (!submittedByCreate) {
    if (typeof input.platform.turns?.submit !== 'function') {
      throw Error('turns.unavailable')
    }
    const submitted = await input.platform.turns.submit({
      session: targetRef,
      message: messageToSend,
    })
    if (!submitted.ok) throw Error(submitted.error.code)
  }

  return { targetRef, submittedByCreate }
}

function fallbackCopy(locale?: 'zh-CN' | 'en'): Copy {
  const dict = messages(locale === 'en' ? 1 : 0)
  return ((name: string) => dict[name as keyof typeof dict] ?? name) as Copy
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
        const text = extractSideItemText(item)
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

export type SideConversationPaneProps = {
  readonly ctx: ConversationPaneRenderContext
  readonly runtimeOverride?: ConversationDockRuntimeValue
}

export function SideConversationPane({ ctx, runtimeOverride }: SideConversationPaneProps) {
  const contextRuntime = useConversationDockRuntime()
  const runtime = runtimeOverride ?? contextRuntime
  const t: Copy = runtime?.t ?? fallbackCopy(ctx.locale)

  const sessions = runtime?.sessions ?? []
  const selectedRef = useMemo(() => readSideParamSessionRef(ctx.pane.params, sessions), [ctx.pane.params, sessions])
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

  // Before the first message is sent (!selectedRef), always prefer fresh liveInherited from the latest
  // main conversation projection over a potentially stale persisted snapshot.
  const parentConversationId = !selectedRef
    ? (liveInherited?.parentConversationId ?? parsedParams.parentConversationId)
    : (parsedParams.parentConversationId ?? liveInherited?.parentConversationId)
  const parentTitle = !selectedRef
    ? (liveInherited?.parentTitle ?? parsedParams.parentTitle)
    : (parsedParams.parentTitle ?? liveInherited?.parentTitle)
  const parentUrl = !selectedRef
    ? (liveInherited?.parentUrl ?? parsedParams.parentUrl)
    : (parsedParams.parentUrl ?? liveInherited?.parentUrl)
  const parentJsonCliCommand = !selectedRef
    ? (liveInherited?.parentJsonCliCommand ?? parsedParams.parentJsonCliCommand)
    : (parsedParams.parentJsonCliCommand ?? liveInherited?.parentJsonCliCommand)
  const parentJsonApiPath = !selectedRef
    ? (liveInherited?.parentJsonApiPath ?? parsedParams.parentJsonApiPath)
    : (parsedParams.parentJsonApiPath ?? liveInherited?.parentJsonApiPath)
  const parentControlPlaneDiscovery = !selectedRef
    ? (liveInherited?.parentControlPlaneDiscovery ?? parsedParams.parentControlPlaneDiscovery)
    : (parsedParams.parentControlPlaneDiscovery ?? liveInherited?.parentControlPlaneDiscovery)
  const parentCwd = !selectedRef
    ? (liveInherited?.parentCwd ?? parsedParams.parentCwd)
    : (parsedParams.parentCwd ?? liveInherited?.parentCwd)
  const parentModel = !selectedRef
    ? (liveInherited?.parentModel ?? parsedParams.parentModel)
    : (parsedParams.parentModel ?? liveInherited?.parentModel)
  const inheritedContextSummary = !selectedRef
    ? (liveInherited?.inheritedContextSummary ?? parsedParams.inheritedContextSummary)
    : (parsedParams.inheritedContextSummary ?? liveInherited?.inheritedContextSummary)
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
  const [awaitingReply, setAwaitingReply] = useState(false)
  const [optimisticMessages, setOptimisticMessages] = useState<readonly SideMessageItem[]>([])
  const [turnError, setTurnError] = useState<SideTurnError | null>(null)
  const aliveRef = useRef(true)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pollTokenRef = useRef(0)
  const pendingTurnSessionKeyRef = useRef<string | undefined>(undefined)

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
    if (!selectedKey || pendingTurnSessionKeyRef.current !== selectedKey) {
      pendingTurnSessionKeyRef.current = undefined
      setAwaitingReply(false)
    }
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

    // Subscribe to real-time task stream events when supported by the Host so replies stream immediately.
    let unsubscribeStream: (() => void) | undefined
    const subscribe = getPlatformTasksSubscribe(runtime.platform)
    if (subscribe) {
      let cancelled = false
      void Promise.resolve(
        subscribe(
          {
            kind: 'session',
            session: { providerId: selectedRef.providerId, sessionId: selectedRef.remoteSessionId },
          },
          event => {
            if (!aliveRef.current || cancelled) return
            if (event.kind === 'snapshot' && same(event.chat.ref, selectedRef)) {
              setProjection(event.chat)
              writeCachedSessionProjection(runtime.hostId, {
                ...event.chat,
                hasOlderTurns: Boolean(event.chat.hasOlderTurns),
              })
              const lastTurn = event.chat.turns[event.chat.turns.length - 1]
              if (lastTurn && lastTurn.state !== 'in-progress') {
                pendingTurnSessionKeyRef.current = undefined
                setAwaitingReply(false)
              }
              return
            }
            if (event.kind === 'delta' || event.kind === 'item' || event.kind === 'turn') {
              setProjection(prev => (prev ? applyStreamEventToProjection(prev, event) : prev))
              if (event.kind === 'turn' && isTerminalTurnStatus(event.status)) {
                pendingTurnSessionKeyRef.current = undefined
                setAwaitingReply(false)
                void loadSession(selectedRef, true)
              }
            } else if (event.kind === 'resync') {
              void loadSession(selectedRef, true)
            }
          },
        ),
      ).then(result => {
        if (!result || !result.ok) return
        if (cancelled || !aliveRef.current) {
          result.value.unsubscribe()
          return
        }
        unsubscribeStream = result.value.unsubscribe
      }).catch(() => {/* Fall back cleanly to polling when stream subscription is unavailable. */})
      return () => {
        cancelled = true
        unsubscribeStream?.()
        window.removeEventListener('focus', revalidate)
        document.removeEventListener('visibilitychange', revalidate)
      }
    }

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
    (target: Ref, attempt = 0, baselineTurnCount = 0, token = pollTokenRef.current) => {
      if (pollTimerRef.current !== undefined) clearTimeout(pollTimerRef.current)
      if (attempt >= MAX_SIDE_POLL_ATTEMPTS) {
        pendingTurnSessionKeyRef.current = undefined
        setAwaitingReply(false)
        return
      }
      pollTimerRef.current = setTimeout(async () => {
        if (!aliveRef.current || token !== pollTokenRef.current) return
        const latest = await loadSession(target, true)
        if (!aliveRef.current || token !== pollTokenRef.current) return
        if (!latest) {
          scheduleFollowupPoll(target, attempt + 1, baselineTurnCount, token)
          return
        }
        if (extractSideTurns(latest).length > 0) {
          setOptimisticMessages([])
        }
        if (isSideTurnStillPending(latest, baselineTurnCount)) {
          scheduleFollowupPoll(target, attempt + 1, baselineTurnCount, token)
        } else {
          pendingTurnSessionKeyRef.current = undefined
          setAwaitingReply(false)
        }
      }, sidePollDelayMs(attempt))
    },
    [loadSession],
  )

  const handleSendSideMessage = async (overrideText?: string) => {
    const rawText = (overrideText ?? composerText).trim()
    if (!rawText || sending || !runtime) return
    setTurnError(null)
    setSending(true)
    setAwaitingReply(true)
    if (overrideText === undefined) setComposerText('')

    const baselineTurnCount = projection ? projection.turns.length : 0
    const pollToken = pollTokenRef.current + 1
    pollTokenRef.current = pollToken
    const optimisticId = `optimistic-${Date.now()}`
    setOptimisticMessages(prev => [
      ...prev,
      { id: optimisticId, turnId: optimisticId, kind: 'user-message', text: rawText },
    ])

    try {
      let targetRef = selectedRef
      let messageToSend = rawText
      let effectiveParentTitle = parentTitle
      let effectiveParentConversationId = parentConversationId
      let effectiveParentUrl = parentUrl
      let effectiveParentJsonCliCommand = parentJsonCliCommand
      let effectiveParentJsonApiPath = parentJsonApiPath
      let effectiveParentControlPlaneDiscovery = parentControlPlaneDiscovery
      let effectiveParentCwd = parentCwd
      let effectiveParentModel = parentModel
      let effectiveInheritedSummary = inheritedContextSummary

      // On first turn, guarantee the side AI receives the actual recent turns from the main conversation
      // by fetching the parent session live if its turns were not already cached in activeSessionProjection.
      if (!targetRef && attachInheritedContext) {
        const parentRef = liveInherited?.parentSessionRef ?? runtime.activeSessionRef
        if (parentRef && !liveInherited?.recentTurnsSummary) {
          try {
            const parentRes = await readTaskPaginated(runtime.platform, {
              session: parentRef,
              limit: INITIAL_CHAT_TURNS_LIMIT,
            })
            if (parentRes.ok && same(parentRef, parentRes.value.ref)) {
              writeCachedSessionProjection(runtime.hostId, parentRes.value)
              const rebuilt = buildSideConversationInheritedContext({
                hostId: runtime.hostId,
                activeConversationId: ctx.activeConversationId,
                activeSessionRef: parentRef,
                activeSessionProjection: parentRes.value,
                sessions,
                org: runtime.org,
                fallbackCwd: runtime.activeDraftCwd,
                fallbackModel: runtime.activeDraftModel,
                ...(focusedExcerpt ? { focusedMessage: { role: 'assistant-message', body: focusedExcerpt } } : {}),
              })
              if (rebuilt) {
                effectiveParentConversationId = rebuilt.parentConversationId
                effectiveParentTitle = rebuilt.parentTitle
                effectiveParentUrl = rebuilt.parentUrl ?? effectiveParentUrl
                effectiveParentJsonCliCommand = rebuilt.parentJsonCliCommand ?? effectiveParentJsonCliCommand
                effectiveParentJsonApiPath = rebuilt.parentJsonApiPath ?? effectiveParentJsonApiPath
                effectiveParentControlPlaneDiscovery = rebuilt.parentControlPlaneDiscovery
                  ?? effectiveParentControlPlaneDiscovery
                effectiveParentCwd = rebuilt.parentCwd ?? effectiveParentCwd
                effectiveParentModel = rebuilt.parentModel ?? effectiveParentModel
                effectiveInheritedSummary = rebuilt.inheritedContextSummary
              }
            }
          } catch { /* Best-effort live parent read; fall back to existing summary. */ }
        }
      }

      const shouldPrependContext = !targetRef && attachInheritedContext && Boolean(effectiveInheritedSummary)
      const firstTurnMessage = !targetRef
        ? formatSideConversationFirstTurnPrompt({
          userMessage: rawText,
          includeInheritedContext: shouldPrependContext,
          parentTitle: effectiveParentTitle,
          parentConversationId: effectiveParentConversationId,
          parentUrl: effectiveParentUrl,
          parentJsonCliCommand: effectiveParentJsonCliCommand,
          parentJsonApiPath: effectiveParentJsonApiPath,
          parentControlPlaneDiscovery: effectiveParentControlPlaneDiscovery,
          inheritedContextSummary: effectiveInheritedSummary,
          focusedExcerpt,
        })
        : rawText

      const dispatched = await dispatchSideConversationMessage({
        platform: runtime.platform,
        existingTargetRef: targetRef,
        targetModel,
        ...(effectiveParentCwd ? { cwd: effectiveParentCwd } : {}),
        rawText,
        firstTurnMessage,
        onCreatedSideSession: runtime.onCreatedSideSession,
      })
      targetRef = dispatched.targetRef
      pendingTurnSessionKeyRef.current = key(targetRef)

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
            ...(effectiveParentConversationId ? { parentConversationId: effectiveParentConversationId } : {}),
            ...(effectiveParentTitle ? { parentTitle: effectiveParentTitle } : {}),
            ...(effectiveParentUrl ? { parentUrl: effectiveParentUrl } : {}),
            ...(effectiveParentJsonCliCommand ? { parentJsonCliCommand: effectiveParentJsonCliCommand } : {}),
            ...(effectiveParentJsonApiPath ? { parentJsonApiPath: effectiveParentJsonApiPath } : {}),
            ...(effectiveParentControlPlaneDiscovery
              ? { parentControlPlaneDiscovery: effectiveParentControlPlaneDiscovery }
              : {}),
            ...(effectiveParentCwd ? { parentCwd: effectiveParentCwd } : {}),
            ...(effectiveParentModel ? { parentModel: effectiveParentModel } : {}),
            ...(effectiveInheritedSummary ? { inheritedContextSummary: effectiveInheritedSummary } : {}),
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
        if (refreshed && !isSideTurnStillPending(refreshed, baselineTurnCount + 1)) {
          pendingTurnSessionKeyRef.current = undefined
          setAwaitingReply(false)
        } else {
          scheduleFollowupPoll(targetRef, 0, baselineTurnCount + 1, pollToken)
        }
      }
    } catch (err) {
      if (aliveRef.current) {
        pendingTurnSessionKeyRef.current = undefined
        setAwaitingReply(false)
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
              <RightDockChevronIcon direction='down' className='cx-side-conv-caret' />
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
          parentUrl={parentUrl}
          parentJsonCliCommand={parentJsonCliCommand}
          parentJsonApiPath={parentJsonApiPath}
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
              replying={!sending && (awaitingReply || turns[turns.length - 1]?.state === 'in-progress')}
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
