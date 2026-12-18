import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXCreationSettings,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { SearchField } from 'cordisx/ui'
import { RuntimeGlyph } from './brand-icons.js'
import { ChatPane } from './chat-pane.js'
import { buildLiveTurnHandoff, type InitialLiveTurnHandoff } from './chat-pane-types.js'
import type { ConversationPaneProvider, ConversationPaneRenderContext } from './conversation-pane-contract.js'
import { type ConversationDockRuntimeValue, useConversationDockRuntime } from './conversation-pane-runtime-context.js'
import { resolveCreateHydrationDefaults } from './create-hydration.js'
import { creationSettings, defaults } from './create-settings.js'
import { CREATE_DRAFT_FILE_SCOPE } from './draft-files-client.js'
import { type Copy, diagnostic, messages } from './locales.js'
import { parseMeshProviderId } from './mesh-peer-meta.js'
import { modelSelectionKey } from './model-display.js'
import { readTaskPaginated } from './native-session-metadata.js'
import type { FailedCreateAttempt } from './optimistic-create-state.js'
import { OverviewCreatePane } from './overview-create-pane.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import type { QuoteChip } from './quote-attachment.js'
import { resolveSessionRuntime } from './runtime-targets.js'
import { type Draft, key, type Ref, same } from './session.js'
import {
  buildCompactSideTitle,
  buildSideConversationInheritedContext,
  formatSideConversationFirstTurnPrompt,
  isSideTurnStillPending,
  MAX_SIDE_POLL_ATTEMPTS,
  readSideConversationParams,
  readSideParamSessionRef,
  resolveSideConversationTargetModel,
  type SideConversationMode,
  sidePollDelayMs,
} from './side-conversation-context.js'
import { INITIAL_CHAT_TURNS_LIMIT } from './timeline-index.js'
import { useComposerFiles } from './use-composer-files.js'
import { composeOutgoingDraftForSend } from './use-composer-quotes.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import './side-conversation-pane.css'

export const SIDE_CONVERSATION_PANE_TYPE = 'side-conversation' as const
export { isSideTurnStillPending, MAX_SIDE_POLL_ATTEMPTS, sidePollDelayMs }

type CreateTaskCompat = {
  create(input: {
    readonly model: { readonly providerId: string; readonly modelId: string }
    readonly cwd?: string
    readonly initialMessage?: string
    readonly settings?: CordisXCreationSettings
  }): Promise<
    | {
      readonly ok: true
      readonly value: {
        readonly status?: 'created' | 'created-initial-turn-failed'
        readonly session: CordisXSessionSummary
        readonly initialTurn?: { readonly turnId?: string } | unknown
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
  readonly settings?: CordisXCreationSettings
  readonly rawText: string
  readonly firstTurnMessage: string
  readonly onCreatedSideSession?: (session: CordisXSessionSummary) => void
}): Promise<{
  readonly targetRef: Ref
  readonly submittedByCreate: boolean
  readonly turnId?: string
}> {
  let targetRef = input.existingTargetRef
  let messageToSend = input.rawText
  let submittedByCreate = false
  let turnId: string | undefined

  if (!targetRef) {
    if (!input.targetModel || typeof input.platform.tasks?.create !== 'function') {
      throw Error('target.unavailable')
    }
    messageToSend = input.firstTurnMessage
    const tasksCompat = input.platform.tasks as unknown as CreateTaskCompat
    const created = await tasksCompat.create({
      model: input.targetModel,
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.settings ? { settings: input.settings } : {}),
      initialMessage: messageToSend,
    })
    if (!created.ok) throw Error(created.error.code)
    if (created.value.status === 'created-initial-turn-failed') {
      throw Error(created.value.error?.code ?? 'initial-turn-failed')
    }
    targetRef = created.value.session.ref
    input.onCreatedSideSession?.(created.value.session)
    submittedByCreate = Boolean(created.value.initialTurn)
    const rawTurnId = created.value.initialTurn && typeof created.value.initialTurn === 'object'
      ? Reflect.get(created.value.initialTurn, 'turnId')
      : undefined
    if (typeof rawTurnId === 'string' && rawTurnId) turnId = rawTurnId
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
    const rawTurnId = submitted.value && typeof submitted.value === 'object'
      ? Reflect.get(submitted.value, 'turnId')
      : undefined
    if (typeof rawTurnId === 'string' && rawTurnId) turnId = rawTurnId
  }

  return { targetRef, submittedByCreate, ...(turnId ? { turnId } : {}) }
}

function createEphemeralDocuments(): Context['documents'] {
  const store = new Map<string, { revision: number; schemaVersion: number; value: unknown }>()
  return {
    load: async (id: string) => {
      const hit = store.get(id)
      return hit
        ? {
          status: 'loaded',
          snapshot: { revision: hit.revision, schemaVersion: hit.schemaVersion, value: structuredClone(hit.value) },
        }
        : { status: 'missing' }
    },
    replace: async (
      input: { documentId: string; schemaVersion: number; expectedRevision?: number; value: unknown },
    ) => {
      const nextRev = (store.get(input.documentId)?.revision ?? 0) + 1
      const entry = { revision: nextRev, schemaVersion: input.schemaVersion, value: structuredClone(input.value) }
      store.set(input.documentId, entry)
      return { status: 'accepted', snapshot: entry }
    },
  } as unknown as Context['documents']
}

function fallbackCopy(locale?: 'zh-CN' | 'en'): Copy {
  const dict = messages(locale === 'en' ? 1 : 0)
  return ((name: string) => dict[name as keyof typeof dict] ?? name) as Copy
}

function resolveSessionLabel(
  summary: CordisXSessionSummary,
  runtime?: ConversationDockRuntimeValue,
): string {
  const custom = runtime?.org?.sessions[key(summary.ref)]?.customTitle?.trim()
  return custom || resolveSessionDisplayTitle(summary) || summary.ref.remoteSessionId
}

export function SideConversationPane({
  ctx,
  runtimeOverride,
}: {
  readonly ctx: ConversationPaneRenderContext
  readonly runtimeOverride?: ConversationDockRuntimeValue
}) {
  const contextRuntime = useConversationDockRuntime()
  const runtime = runtimeOverride ?? contextRuntime
  const t = runtime?.t ?? fallbackCopy(ctx.locale)
  const fallbackDocsRef = useRef<Context['documents'] | undefined>(undefined)
  const effectiveDocuments = useMemo(() => {
    if (runtime?.documents) return runtime.documents
    if (!fallbackDocsRef.current) fallbackDocsRef.current = createEphemeralDocuments()
    return fallbackDocsRef.current
  }, [runtime?.documents])

  const sessions = runtime?.sessions ?? []
  const models = runtime?.models ?? []
  const runtimeTargets = runtime?.runtimeTargets ?? []
  const status = runtime?.platform.status()
  const caps = status?.supportedCapabilities ?? []

  const parsedParams = useMemo(() => readSideConversationParams(ctx.pane.params), [ctx.pane.params])
  const selectedRef = useMemo(() => readSideParamSessionRef(ctx.pane.params, sessions), [ctx.pane.params, sessions])
  const effectiveMode: SideConversationMode = selectedRef
    ? 'chat'
    : parsedParams.mode ?? (parsedParams.parentConversationId ? 'new-inherited' : 'new')

  const liveInherited = useMemo(() => {
    if (!runtime) return undefined
    return buildSideConversationInheritedContext({
      hostId: runtime.hostId,
      activeConversationId: ctx.activeConversationId,
      activeSessionRef: runtime.activeSessionRef,
      activeSessionProjection: runtime.activeSessionProjection,
      sessions: runtime.sessions,
      org: runtime.org,
      fallbackCwd: runtime.activeDraftCwd,
      fallbackModel: runtime.activeDraftModel,
      ...(parsedParams.focusedExcerpt
        ? { focusedMessage: { role: 'assistant-message' as const, body: parsedParams.focusedExcerpt } }
        : {}),
    })
  }, [
    runtime,
    ctx.activeConversationId,
    parsedParams.focusedExcerpt,
  ])

  const preferredModelRef = useMemo(() => {
    return resolveSideConversationTargetModel({
      parentModel: liveInherited?.parentModel ?? parsedParams.parentModel ?? runtime?.activeDraftModel,
      models,
      sessions,
    })
  }, [liveInherited?.parentModel, parsedParams.parentModel, runtime?.activeDraftModel, models, sessions])

  const initialHydration = useMemo(() => {
    const matchedModel = preferredModelRef
      ? models.find(m =>
        m.ref.providerId === preferredModelRef.providerId && m.ref.modelId === preferredModelRef.modelId
      )
      : undefined
    const defaultsResolved = resolveCreateHydrationDefaults({
      models,
      sessions,
      runtimeTargets,
      chosen: matchedModel ? modelSelectionKey(matchedModel) : '',
      cwd: liveInherited?.parentCwd ?? parsedParams.parentCwd ?? runtime?.activeDraftCwd ?? '',
    })
    return {
      chosen: matchedModel ? modelSelectionKey(matchedModel) : (defaultsResolved.chosen ?? ''),
      providerFilter: matchedModel?.ref.providerId ?? defaultsResolved.providerId ?? '',
      cwd: liveInherited?.parentCwd ?? parsedParams.parentCwd ?? runtime?.activeDraftCwd ?? defaultsResolved.cwd ?? '',
    }
  }, [
    preferredModelRef,
    models,
    sessions,
    runtimeTargets,
    liveInherited?.parentCwd,
    parsedParams.parentCwd,
    runtime?.activeDraftCwd,
  ])

  const [chosen, setChosen] = useState(initialHydration.chosen)
  const [providerFilter, setProviderFilter] = useState(initialHydration.providerFilter)
  const [cwd, setCwd] = useState(initialHydration.cwd)
  const [meshCwdByNode, setMeshCwdByNode] = useState<Readonly<Record<string, string>>>({})
  const [choices, setChoices] = useState(defaults)
  const [draft, setDraft] = useState<Draft>({ text: '', note: '' })
  const [quotes, setQuotes] = useState<readonly QuoteChip[]>([])
  const [fileReferences, setFileReferences] = useState<readonly WorkspaceFileReference[]>([])
  const [sending, setSending] = useState(false)
  const [createError, setCreateError] = useState('')
  const [failedAttempt, setFailedAttempt] = useState<FailedCreateAttempt>()
  const [pendingLiveTurn, setPendingLiveTurn] = useState<InitialLiveTurnHandoff>()
  const [browseSearch, setBrowseSearch] = useState('')

  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // Sync hydrated model/cwd once catalog loads if user hasn't picked one yet
  useEffect(() => {
    if (!chosen && initialHydration.chosen) setChosen(initialHydration.chosen)
    if (!providerFilter && initialHydration.providerFilter) setProviderFilter(initialHydration.providerFilter)
    if (!cwd && initialHydration.cwd) setCwd(initialHydration.cwd)
  }, [chosen, providerFilter, cwd, initialHydration.chosen, initialHydration.providerFilter, initialHydration.cwd])

  const selectedModel = useMemo(
    () =>
      models.find(m => modelSelectionKey(m) === chosen)
        ?? models.find(m => JSON.stringify(m.ref) === chosen)
        ?? models[0],
    [models, chosen],
  )

  const filesController = useComposerFiles({
    scopeKey: `side-create:${ctx.pane.paneId}`,
    draftFileScope: CREATE_DRAFT_FILE_SCOPE,
    platform: runtime?.platform ?? ({
      status: () => ({ mode: 'unavailable', hostId: 'side-fallback', supportedCapabilities: [] }),
    } as unknown as CordisXPlatform),
    supportedCapabilities: caps,
    platformMode: status?.mode ?? 'unavailable',
    model: selectedModel,
    disabled: sending,
  })

  const bindExistingSession = useCallback(
    (summary: CordisXSessionSummary) => {
      const nextTitle = resolveSessionLabel(summary, runtime)
      const parentKey = runtime?.activeSessionRef ? key(runtime.activeSessionRef) : undefined
      if (parentKey && parentKey !== key(summary.ref)) {
        runtime?.onLinkSideConversation?.(summary.ref, parentKey, 'attached-tab')
      }
      ctx.updatePane({
        title: nextTitle,
        params: {
          ...ctx.pane.params,
          mode: 'chat',
          threadId: key(summary.ref),
          sessionRef: {
            providerId: summary.ref.providerId,
            remoteSessionId: summary.ref.remoteSessionId,
          },
        },
      })
    },
    [ctx, runtime],
  )

  const handleSideCreateSend = useCallback(async () => {
    if (!runtime || sending) return
    const composed = composeOutgoingDraftForSend({
      draft,
      quotes,
      annotations: [],
      hasFiles: filesController.files.length > 0,
      annotationLabels: {
        noteLabel: t('annotation.heading'),
        sessionLabel: t('message.comment.session'),
        messageLabel: t('message.comment.message'),
        originLabel: t('message.comment.origin'),
        excerptLabel: t('message.comment.excerpt'),
        userRoleLabel: t('user'),
        assistantRoleLabel: t('assistant'),
      },
      fileReferences,
      t,
    })
    if (!composed.ok) {
      setCreateError(composed.error)
      return
    }
    const rawText = [composed.source.text.trim(), composed.source.note.trim()].filter(Boolean).join('\n\n')
    if (!rawText) return
    const targetModel = selectedModel?.ref ?? preferredModelRef
    if (!targetModel) {
      setCreateError(diagnostic(Error('target.unavailable'), t))
      return
    }

    setSending(true)
    setCreateError('')
    setFailedAttempt(undefined)

    try {
      const useFreshInherited = Boolean(liveInherited)
      let effectiveParentConversationId = useFreshInherited
        ? liveInherited?.parentConversationId
        : (parsedParams.parentConversationId ?? liveInherited?.parentConversationId)
      let effectiveParentTitle = useFreshInherited
        ? liveInherited?.parentTitle
        : (parsedParams.parentTitle ?? liveInherited?.parentTitle)
      let effectiveParentUrl = useFreshInherited
        ? (liveInherited?.parentUrl ?? parsedParams.parentUrl)
        : (parsedParams.parentUrl ?? liveInherited?.parentUrl)
      let effectiveParentJsonCliCommand = useFreshInherited
        ? (liveInherited?.parentJsonCliCommand ?? parsedParams.parentJsonCliCommand)
        : (parsedParams.parentJsonCliCommand ?? liveInherited?.parentJsonCliCommand)
      let effectiveParentJsonApiPath = useFreshInherited
        ? (liveInherited?.parentJsonApiPath ?? parsedParams.parentJsonApiPath)
        : (parsedParams.parentJsonApiPath ?? liveInherited?.parentJsonApiPath)
      let effectiveParentControlPlaneDiscovery = useFreshInherited
        ? (liveInherited?.parentControlPlaneDiscovery ?? parsedParams.parentControlPlaneDiscovery)
        : (parsedParams.parentControlPlaneDiscovery ?? liveInherited?.parentControlPlaneDiscovery)
      const activeSideMeshNodeId = parseMeshProviderId(selectedModel?.ref.providerId)?.nodeId
      const activeSideCwd = activeSideMeshNodeId ? (meshCwdByNode[activeSideMeshNodeId] ?? '') : cwd
      let effectiveParentCwd = activeSideCwd.trim()
        || (useFreshInherited
          ? (liveInherited?.parentCwd ?? parsedParams.parentCwd)
          : (parsedParams.parentCwd ?? liveInherited?.parentCwd))
      let effectiveInheritedSummary = useFreshInherited
        ? liveInherited?.inheritedContextSummary
        : (parsedParams.inheritedContextSummary ?? liveInherited?.inheritedContextSummary)
      const focusedExcerpt = parsedParams.focusedExcerpt ?? liveInherited?.focusedExcerpt

      const parentRef = liveInherited?.parentSessionRef ?? runtime.activeSessionRef
      const hasRecentTurns = Boolean(effectiveInheritedSummary?.includes('近期上下文摘要：'))
      if (parentRef && !hasRecentTurns && typeof runtime.platform.tasks?.read === 'function') {
        try {
          const parentRes = await readTaskPaginated(runtime.platform, {
            session: parentRef,
            limit: INITIAL_CHAT_TURNS_LIMIT,
          })
          if (parentRes.ok) {
            const rebuilt = buildSideConversationInheritedContext({
              hostId: runtime.hostId,
              activeConversationId: ctx.activeConversationId,
              activeSessionRef: parentRef,
              activeSessionProjection: parentRes.value,
              sessions,
              org: runtime.org,
              fallbackCwd: runtime.activeDraftCwd,
              fallbackModel: runtime.activeDraftModel,
              ...(focusedExcerpt
                ? { focusedMessage: { role: 'assistant-message' as const, body: focusedExcerpt } }
                : {}),
            })
            if (rebuilt) {
              effectiveParentConversationId = rebuilt.parentConversationId
              effectiveParentTitle = rebuilt.parentTitle
              effectiveParentUrl = rebuilt.parentUrl ?? effectiveParentUrl
              effectiveParentJsonCliCommand = rebuilt.parentJsonCliCommand ?? effectiveParentJsonCliCommand
              effectiveParentJsonApiPath = rebuilt.parentJsonApiPath ?? effectiveParentJsonApiPath
              effectiveParentControlPlaneDiscovery = rebuilt.parentControlPlaneDiscovery
                ?? effectiveParentControlPlaneDiscovery
              effectiveParentCwd = effectiveParentCwd || rebuilt.parentCwd || ''
              effectiveInheritedSummary = rebuilt.inheritedContextSummary
            }
          }
        } catch { /* Best-effort live parent read; fall back to existing summary. */ }
      }

      const includeInheritedContext = Boolean(effectiveInheritedSummary)
      const firstTurnMessage = formatSideConversationFirstTurnPrompt({
        userMessage: rawText,
        includeInheritedContext,
        parentTitle: effectiveParentTitle,
        parentConversationId: effectiveParentConversationId,
        parentUrl: effectiveParentUrl,
        parentJsonCliCommand: effectiveParentJsonCliCommand,
        parentJsonApiPath: effectiveParentJsonApiPath,
        parentControlPlaneDiscovery: effectiveParentControlPlaneDiscovery,
        inheritedContextSummary: effectiveInheritedSummary,
        focusedExcerpt,
      })

      const settings = selectedModel ? creationSettings(selectedModel, choices) : undefined
      const dispatched = await dispatchSideConversationMessage({
        platform: runtime.platform,
        targetModel,
        ...(effectiveParentCwd ? { cwd: effectiveParentCwd } : {}),
        ...(settings ? { settings } : {}),
        rawText,
        firstTurnMessage,
        onCreatedSideSession: runtime.onCreatedSideSession,
      })

      if (effectiveParentConversationId && effectiveParentConversationId !== key(dispatched.targetRef)) {
        runtime.onLinkSideConversation?.(dispatched.targetRef, effectiveParentConversationId, 'side-branch')
      }

      if (aliveRef.current) {
        setPendingLiveTurn(
          buildLiveTurnHandoff(key(dispatched.targetRef), {
            ...(dispatched.turnId ? { turnId: dispatched.turnId } : {}),
            draft: { text: rawText, note: '' },
            baselineTurnCount: 0,
          }),
        )
        setDraft({ text: '', note: '' })
        setQuotes([])
        setFileReferences([])
        ctx.updatePane({
          title: buildCompactSideTitle(rawText, t('side.conv.title')),
          params: {
            ...ctx.pane.params,
            mode: 'chat',
            threadId: key(dispatched.targetRef),
            sessionRef: {
              providerId: dispatched.targetRef.providerId,
              remoteSessionId: dispatched.targetRef.remoteSessionId,
            },
            ...(effectiveParentConversationId ? { parentConversationId: effectiveParentConversationId } : {}),
            ...(effectiveParentTitle ? { parentTitle: effectiveParentTitle } : {}),
            contextApplied: includeInheritedContext,
          },
        })
      }
    } catch (err) {
      if (aliveRef.current) {
        const message = diagnostic(err, t)
        setCreateError(message)
        setFailedAttempt({
          messageText: draft.text,
          note: draft.note,
          attachmentNames: filesController.files.map(file => file.name),
        })
      }
    } finally {
      if (aliveRef.current) setSending(false)
    }
  }, [
    runtime,
    sending,
    draft,
    quotes,
    fileReferences,
    selectedModel,
    preferredModelRef,
    liveInherited,
    parsedParams,
    cwd,
    choices,
    sessions,
    ctx,
    t,
    filesController.files,
  ])

  const handleSideUpdateSummary = useCallback(
    (chat: CordisXSessionProjection) => {
      runtime?.onUpdateSessionSummary?.(chat)
      const resolvedTitle = runtime?.org?.sessions[key(chat.ref)]?.customTitle?.trim()
        || resolveSessionDisplayTitle(chat).trim()
      if (
        resolvedTitle
        && (ctx.pane.title === t('side.conv.title') || ctx.pane.title.startsWith(`${t('side.conv.title')} · `))
      ) {
        ctx.updatePane({ title: buildCompactSideTitle(resolvedTitle, t('side.conv.title')) })
      }
    },
    [runtime, ctx, t],
  )

  const filteredBrowseSessions = useMemo(() => {
    const q = browseSearch.trim().toLowerCase()
    if (!q) return sessions
    return sessions.filter(summary => {
      const title = resolveSessionLabel(summary, runtime).toLowerCase()
      return title.includes(q)
        || summary.model.modelId.toLowerCase().includes(q)
        || summary.ref.remoteSessionId.toLowerCase().includes(q)
    })
  }, [sessions, browseSearch, runtime])

  // 1. Bound to a real session -> mount the EXACT SAME real ChatPane (no extra bars!)
  if (selectedRef && runtime) {
    const selectedKey = key(selectedRef)
    return (
      <div
        className='cx-side-conv'
        data-side-conversation-pane='true'
        data-side-conversation-mode='chat'
        data-side-session-key={selectedKey}
      >
        <ChatPane
          key={selectedKey}
          t={t}
          platform={runtime.platform}
          documents={effectiveDocuments}
          target={selectedRef}
          narrow={false}
          embeddedInRightDock
          models={models}
          catalogSessions={sessions}
          runtimeTargets={runtimeTargets}
          runtimeDefaultPolicies={runtime.runtimeDefaultPolicies}
          providerIcons={runtime.providerIcons}
          org={runtime.org}
          initialLiveTurn={pendingLiveTurn?.targetKey === selectedKey ? pendingLiveTurn : undefined}
          updateSummary={handleSideUpdateSummary}
          resolveSessionLink={runtime.resolveSessionLink}
          onArchiveSession={runtime.onArchiveSession}
          onRestoreSession={runtime.onRestoreSession}
          onForkedSession={runtime.onForkedSession}
          onDeletedSession={runtime.onDeletedSession}
          onOpenLinkedSession={peerRef => {
            const matched = sessions.find(item => same(item.ref, peerRef))
            if (matched) {
              bindExistingSession(matched)
              return
            }
            ctx.updatePane({
              title: peerRef.remoteSessionId,
              params: {
                ...ctx.pane.params,
                mode: 'chat',
                threadId: key(peerRef),
                sessionRef: { providerId: peerRef.providerId, remoteSessionId: peerRef.remoteSessionId },
              },
            })
          }}
        />
      </div>
    )
  }

  // 2. Pick an existing conversation -> clean centered searchable list (zero extra bars!)
  if (effectiveMode === 'browse') {
    return (
      <div
        className='cx-side-conv cx-side-conv-browse'
        data-side-conversation-pane='true'
        data-side-conversation-mode='browse'
      >
        <div className='cx-side-conv-browse-inner'>
          <SearchField
            value={browseSearch}
            onChange={setBrowseSearch}
            placeholder={t('side.conv.search.placeholder')}
            aria-label={t('side.conv.search.placeholder')}
            className='cx-side-conv-browse-search'
          />
          <div className='cx-side-conv-browse-list' role='listbox' aria-label={t('side.conv.pick.placeholder')}>
            {filteredBrowseSessions.length === 0
              ? <div className='cx-side-conv-browse-empty'>{t('side.conv.empty.sessions')}</div>
              : filteredBrowseSessions.map(summary => {
                const title = resolveSessionLabel(summary, runtime)
                const isMainCurrent = runtime?.activeSessionRef ? same(summary.ref, runtime.activeSessionRef) : false
                const rt = resolveSessionRuntime(runtimeTargets, summary)
                return (
                  <button
                    key={key(summary.ref)}
                    type='button'
                    role='option'
                    aria-selected={false}
                    className='cx-side-conv-browse-item'
                    data-side-pick-session={summary.ref.remoteSessionId}
                    onClick={() => bindExistingSession(summary)}
                  >
                    <span className='cx-side-conv-browse-icon' aria-hidden='true'>
                      <RuntimeGlyph runtimeId={rt?.runtimeId} size={16} />
                    </span>
                    <span className='cx-side-conv-browse-text'>
                      <span className='cx-side-conv-browse-title'>{title}</span>
                      <span className='cx-side-conv-browse-meta'>{summary.model.modelId}</span>
                    </span>
                    {isMainCurrent && <span className='cx-side-conv-browse-tag'>{t('side.conv.current.tag')}</span>}
                  </button>
                )
              })}
          </div>
        </div>
      </div>
    )
  }

  // 3. Brand-new side conversation -> mount the EXACT SAME real OverviewCreatePane (bottom-aligned, zero extra bars!)
  const canCreateAndSend = Boolean(
    runtime && caps.includes('tasks.create') && (caps.includes('turns.submit') || models.length > 0),
  )

  return (
    <div
      className='cx-side-conv'
      data-side-conversation-pane='true'
      data-side-conversation-mode={effectiveMode}
    >
      <OverviewCreatePane
        t={t}
        platform={runtime?.platform}
        embeddedInRightDock
        showExpandListButton={false}
        models={models}
        sessions={sessions}
        runtimeTargets={runtimeTargets}
        runtimeDefaultPolicies={runtime?.runtimeDefaultPolicies}
        providerIcons={runtime?.providerIcons}
        providerFilter={providerFilter}
        setProviderFilter={setProviderFilter}
        chosen={chosen}
        setChosen={setChosen}
        selectedModel={selectedModel}
        choices={choices}
        setChoices={setChoices}
        cwd={cwd}
        setCwd={setCwd}
        meshCwdByNode={meshCwdByNode}
        onMeshCwdChange={(nodeId, nextCwd) => setMeshCwdByNode(prev => ({ ...prev, [nodeId]: nextCwd }))}
        draft={draft}
        onDraftChange={setDraft}
        quotes={quotes}
        onQuotesChange={setQuotes}
        onRemoveQuote={id => setQuotes(prev => prev.filter(q => q.id !== id))}
        fileReferences={fileReferences}
        onFileReferencesChange={setFileReferences}
        filesController={filesController}
        busy={sending}
        pending={false}
        canCreateAndSend={canCreateAndSend}
        createError={createError}
        failedAttempt={failedAttempt}
        onDismissCreateError={() => {
          setCreateError('')
          setFailedAttempt(undefined)
        }}
        onExpandList={() => {}}
        onReturnToList={() => {}}
        onSend={() => void handleSideCreateSend()}
      />
    </div>
  )
}

export function createSideConversationPaneProvider(
  localeOrCopy?: 'zh-CN' | 'en' | Copy,
): ConversationPaneProvider {
  const copy = typeof localeOrCopy === 'function' ? localeOrCopy : fallbackCopy(localeOrCopy ?? 'zh-CN')
  return {
    type: SIDE_CONVERSATION_PANE_TYPE,
    title: copy('side.conv.title'),
    description: copy('side.conv.description'),
    icon: 'host:chat',
    group: 'builtin',
    order: 10,
    keepAlive: true,
    supportsRemoteNode: false,
    supportsReviewComments: true,
    defaultScope: 'conversation',
    render: ctx => <SideConversationPane ctx={ctx} />,
  }
}

export const DEFAULT_SIDE_CONVERSATION_PANE_PROVIDER: ConversationPaneProvider = {
  type: SIDE_CONVERSATION_PANE_TYPE,
  title: '侧边对话',
  description: '新建侧边对话或并排打开任意已有对话。',
  icon: 'host:chat',
  group: 'builtin',
  order: 10,
  keepAlive: true,
  supportsRemoteNode: false,
  supportsReviewComments: true,
  defaultScope: 'conversation',
  render: ctx => <SideConversationPane ctx={ctx} />,
}

export const BUILTIN_CONVERSATION_PANE_PROVIDERS: readonly ConversationPaneProvider[] = [
  DEFAULT_SIDE_CONVERSATION_PANE_PROVIDER,
]
