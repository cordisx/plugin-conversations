import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import {
  lazy,
  type MutableRefObject,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import type { ProviderIconMap } from './brand-icons.js'
import { isChannelTaskChildSession, listLinkedChannelTasksForParent } from './channel-task.js'
import {
  type ConversationPaneReviewComment,
  ensureDefaultConversationPaneProviders,
} from './conversation-pane-contract.js'
import { RIGHT_DOCK_MOBILE_BREAKPOINT_PX } from './conversation-pane-state.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { SideConversationRelationKind } from './side-conversation-relations.js'
import { readSideParamSessionRef } from './side-conversation-context.js'

const LazyConversationPaneDock = lazy(async () => ({
  default: (await import('./conversation-pane-dock.js')).ConversationPaneDock,
}))
import {
  ConversationDockRuntimeContext,
  type ConversationDockRuntimeValue,
  type OpenSideConversationOptions,
} from './conversation-pane-runtime-context.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, key, type Ref } from './session.js'
import { buildSideConversationInheritedContext } from './side-conversation-context.js'
import { LAZY_SIDE_CONVERSATION_PANE_PROVIDER } from './side-conversation-pane-builtin.js'
import { pushToast } from './toast-notifications.js'

const SIDE_CONVERSATION_PANE_TYPE = 'side-conversation' as const
const BUILTIN_CONVERSATION_PANE_PROVIDERS = [LAZY_SIDE_CONVERSATION_PANE_PROVIDER] as const
import { applyReviewCommentToCreateComposer, type ReviewCommentBridgeRef } from './use-chat-review-bridge.js'
import type { ComposerFilesController } from './use-composer-files.js'
import { useRightPaneDock } from './use-right-pane-dock.js'

export type OverviewRightDockControls = {
  readonly rightDockOpen: boolean
  readonly rightDockHasTabs: boolean
  readonly onToggleRightDock: () => void
  readonly onOpenSessionInRightDock: (session: CordisXSessionSummary) => void
  readonly reviewCommentBridgeRef: ReviewCommentBridgeRef
}

export type OverviewRightDockActionsHandle = {
  openSessionInRightDock?: (session: CordisXSessionSummary) => void
  closePanesForSessionKeys?: (sessionKeys: ReadonlySet<string>) => void
}

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents?: Context['documents']
  readonly hostId: string
  readonly activeConversationId: string | null
  readonly activeSessionRef?: Ref
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly activeDraftCwd?: string
  readonly activeDraftModel?: CordisXModelDescriptor['ref']
  readonly creating: boolean
  readonly narrow: boolean
  readonly listCollapsed?: boolean
  readonly onToggleListSidebar?: () => void
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  readonly org?: OrganizationState
  readonly providerIcons?: ProviderIconMap
  readonly createDraft: Draft
  readonly createQuotes: readonly QuoteChip[]
  readonly createFiles: Pick<ComposerFilesController, 'enqueueExternalFiles'>
  readonly canCreateAndSend: boolean
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onEditCreateDraft: (next: Draft) => void
  readonly onSetCreateQuotes: (next: readonly QuoteChip[]) => void
  readonly onOpenCreate: () => void
  readonly onSendCreate: () => Promise<void>
  readonly onOpenSessionInMain: (ref: Ref) => void
  readonly onUpdateSessionSummary?: (chat: CordisXSessionProjection) => void
  readonly onCreatedSideSession?: (session: CordisXSessionSummary) => void
  readonly onLinkSideConversation?: (childRef: Ref, parentKey: string, relation: SideConversationRelationKind) => void
  readonly onArchiveSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  readonly onRestoreSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  readonly onForkedSession?: (forked: CordisXSessionSummary) => void
  readonly onDeletedSession?: (ref: Ref) => void
  readonly actionsRef?: MutableRefObject<OverviewRightDockActionsHandle>
  readonly children: (controls: OverviewRightDockControls) => ReactNode
}

export function OverviewRightDockShell({
  t,
  platform,
  documents,
  hostId,
  activeConversationId,
  activeSessionRef,
  activeSessionProjection,
  activeDraftCwd,
  activeDraftModel,
  creating,
  narrow,
  listCollapsed = false,
  onToggleListSidebar,
  sessions,
  models,
  runtimeTargets,
  runtimeDefaultPolicies,
  org,
  providerIcons,
  createDraft,
  createQuotes,
  createFiles,
  canCreateAndSend,
  resolveSessionLink,
  onEditCreateDraft,
  onSetCreateQuotes,
  onOpenCreate,
  onSendCreate,
  onOpenSessionInMain,
  onUpdateSessionSummary,
  onCreatedSideSession,
  onLinkSideConversation,
  onArchiveSession,
  onRestoreSession,
  onForkedSession,
  onDeletedSession,
  actionsRef,
  children,
}: Props) {
  ensureDefaultConversationPaneProviders(BUILTIN_CONVERSATION_PANE_PROVIDERS)

  const splitContainerRef = useRef<HTMLDivElement>(null)
  const reviewCommentBridgeRef = useRef<((payload: ConversationPaneReviewComment) => Promise<void>) | undefined>(
    undefined,
  )
  const latestCreateRef = useRef({
    creating,
    createDraft,
    createQuotes,
    createFiles,
    canCreateAndSend,
    onEditCreateDraft,
    onSetCreateQuotes,
    onOpenCreate,
    onSendCreate,
  })
  latestCreateRef.current = {
    creating,
    createDraft,
    createQuotes,
    createFiles,
    canCreateAndSend,
    onEditCreateDraft,
    onSetCreateQuotes,
    onOpenCreate,
    onSendCreate,
  }

  const dock = useRightPaneDock({
    hostId,
    activeConversationId,
    narrow,
  })
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenMainActive, setFullscreenMainActive] = useState(false)
  const [hasOpenedDockOnce, setHasOpenedDockOnce] = useState(() => dock.open)
  const [mobileViewport, setMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    if (typeof window.matchMedia === 'function') {
      try {
        return window.matchMedia(`(max-width: ${RIGHT_DOCK_MOBILE_BREAKPOINT_PX}px)`).matches
      } catch { /* Fallback to innerWidth. */ }
    }
    return window.innerWidth <= RIGHT_DOCK_MOBILE_BREAKPOINT_PX
  })
  const prevVisibleCountRef = useRef(dock.visiblePanes.length)
  const prevFocusRequestSeqRef = useRef(dock.focusRequestSeq ?? 0)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    let mql: MediaQueryList | undefined
    const handleChange = (event: MediaQueryListEvent) => setMobileViewport(event.matches)
    try {
      mql = window.matchMedia(`(max-width: ${RIGHT_DOCK_MOBILE_BREAKPOINT_PX}px)`)
      setMobileViewport(mql.matches)
      mql.addEventListener?.('change', handleChange)
    } catch { /* Ignore non-standard matchMedia stubs. */ }
    return () => {
      mql?.removeEventListener?.('change', handleChange)
    }
  }, [])

  useEffect(() => {
    if (dock.open && !hasOpenedDockOnce) setHasOpenedDockOnce(true)
  }, [dock.open, hasOpenedDockOnce])

  useEffect(() => {
    if (!dock.open && fullscreen) {
      setFullscreen(false)
      setFullscreenMainActive(false)
    }
  }, [dock.open, fullscreen])

  useEffect(() => {
    const nextSeq = dock.focusRequestSeq ?? 0
    if (
      fullscreen && (dock.visiblePanes.length > prevVisibleCountRef.current || nextSeq > prevFocusRequestSeqRef.current)
    ) {
      setFullscreenMainActive(false)
    }
    prevVisibleCountRef.current = dock.visiblePanes.length
    prevFocusRequestSeqRef.current = nextSeq
  }, [dock.visiblePanes.length, dock.focusRequestSeq, fullscreen])

  const effectiveMobile = narrow || mobileViewport
  const isFullscreen = fullscreen && dock.open && !effectiveMobile

  const mainTabTitle = useMemo(() => {
    if (creating) return t('new.chat')
    const activeKey = activeSessionRef ? key(activeSessionRef) : undefined
    const customTitle = activeKey ? org?.sessions?.[activeKey]?.customTitle?.trim() : undefined
    if (customTitle) return customTitle
    if (activeSessionProjection) {
      return resolveSessionDisplayTitle(activeSessionProjection) || t('right.dock.main.tab.fallback')
    }
    const matched = activeKey ? sessions.find(item => key(item.ref) === activeKey) : undefined
    if (matched) return resolveSessionDisplayTitle(matched) || t('right.dock.main.tab.fallback')
    return t('right.dock.main.tab.fallback')
  }, [activeSessionProjection, activeSessionRef, creating, org?.sessions, sessions, t])

  const handleToggleFullscreen = useCallback(() => {
    setFullscreen(prev => {
      const next = !prev
      if (!next) setFullscreenMainActive(false)
      else setFullscreenMainActive(false)
      return next
    })
  }, [])

  const handleSelectMainTab = useCallback(() => {
    setFullscreenMainActive(true)
  }, [])

  const handleSelectRightPane = useCallback(
    (paneId: string) => {
      setFullscreenMainActive(false)
      dock.selectPane(paneId)
    },
    [dock.selectPane],
  )

  const handleOpenSessionInRightDock = useCallback(
    (session: CordisXSessionSummary) => {
      const targetKey = key(session.ref)
      const existing = dock.visiblePanes.find(pane => {
        if (pane.type !== SIDE_CONVERSATION_PANE_TYPE) return false
        const ref = readSideParamSessionRef(pane.params)
        return Boolean(ref && key(ref) === targetKey)
      })
      if (existing) {
        setFullscreenMainActive(false)
        dock.selectPane(existing.paneId)
        dock.setOpen(true)
        return
      }
      const customTitle = org?.sessions?.[targetKey]?.customTitle?.trim()
      const title = customTitle || resolveSessionDisplayTitle(session) || session.ref.remoteSessionId
      const parentKey = activeSessionRef ? key(activeSessionRef) : undefined
      if (parentKey && parentKey !== targetKey && !isChannelTaskChildSession(session)) {
        onLinkSideConversation?.(session.ref, parentKey, 'attached-tab')
      }
      setFullscreenMainActive(false)
      dock.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
        title,
        params: {
          mode: 'chat',
          threadId: targetKey,
          sessionRef: {
            providerId: session.ref.providerId,
            remoteSessionId: session.ref.remoteSessionId,
          },
        },
      })
    },
    [dock, org?.sessions, activeSessionRef, onLinkSideConversation],
  )

  const handleClosePanesForSessionKeys = useCallback(
    (sessionKeys: ReadonlySet<string>) => {
      if (sessionKeys.size === 0) return
      for (const pane of dock.state.panes) {
        if (pane.type !== SIDE_CONVERSATION_PANE_TYPE) continue
        const ref = readSideParamSessionRef(pane.params)
        const threadId = typeof pane.params?.threadId === 'string' ? pane.params.threadId : undefined
        if ((ref && sessionKeys.has(key(ref))) || (threadId && sessionKeys.has(threadId))) {
          dock.closePane(pane.paneId, 'close')
        }
      }
    },
    [dock],
  )

  useEffect(() => {
    if (!actionsRef) return
    actionsRef.current = {
      openSessionInRightDock: handleOpenSessionInRightDock,
      closePanesForSessionKeys: handleClosePanesForSessionKeys,
    }
    return () => {
      actionsRef.current = {}
    }
  }, [actionsRef, handleOpenSessionInRightDock, handleClosePanesForSessionKeys])

  const handleOpenSideConversation = useCallback(
    (options?: OpenSideConversationOptions) => {
      if (options?.sessionRef) {
        const matched = sessions.find(item => key(item.ref) === key(options.sessionRef!))
        if (matched) {
          handleOpenSessionInRightDock(matched)
          return
        }
        const targetKey = key(options.sessionRef)
        dock.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
          title: options.title ?? options.sessionRef.remoteSessionId,
          params: {
            mode: 'chat',
            threadId: targetKey,
            sessionRef: {
              providerId: options.sessionRef.providerId,
              remoteSessionId: options.sessionRef.remoteSessionId,
            },
          },
        })
        return
      }
      if (options?.mode === 'browse') {
        dock.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
          title: options.title ?? t('side.conv.title'),
          params: { mode: 'browse' },
        })
        return
      }
      const inherited = buildSideConversationInheritedContext({
        hostId,
        activeConversationId,
        activeSessionRef,
        activeSessionProjection,
        sessions,
        org,
        fallbackCwd: activeDraftCwd,
        fallbackModel: activeDraftModel,
        focusedMessage: options?.focusedMessage,
      })
      dock.openProvider(SIDE_CONVERSATION_PANE_TYPE, {
        title: options?.title
          ?? (inherited ? `${t('side.conv.title')} · ${inherited.parentTitle.slice(0, 18)}` : t('side.conv.title')),
        params: inherited
          ? {
            mode: 'new-inherited',
            parentConversationId: inherited.parentConversationId,
            parentTitle: inherited.parentTitle,
            ...(inherited.parentCwd ? { parentCwd: inherited.parentCwd } : {}),
            ...(inherited.parentModel ? { parentModel: inherited.parentModel } : {}),
            inheritedContextSummary: inherited.inheritedContextSummary,
            ...(inherited.focusedExcerpt ? { focusedExcerpt: inherited.focusedExcerpt } : {}),
            contextApplied: false,
          }
          : { mode: 'new' },
      })
    },
    [
      dock.openProvider,
      hostId,
      activeConversationId,
      activeSessionRef,
      activeSessionProjection,
      sessions,
      org,
      activeDraftCwd,
      activeDraftModel,
      t,
    ],
  )

  const runtimeValue = useMemo<ConversationDockRuntimeValue>(
    () => ({
      t,
      platform,
      documents,
      hostId,
      sessions,
      models,
      runtimeTargets,
      runtimeDefaultPolicies,
      org,
      providerIcons,
      activeSessionRef,
      activeSessionProjection,
      activeDraftCwd,
      activeDraftModel,
      resolveSessionLink,
      onUpdateSessionSummary,
      onOpenSessionInMain,
      onOpenSideConversation: handleOpenSideConversation,
      onCreatedSideSession,
      onLinkSideConversation,
      onArchiveSession,
      onRestoreSession,
      onForkedSession,
      onDeletedSession,
    }),
    [
      t,
      platform,
      documents,
      hostId,
      sessions,
      models,
      runtimeTargets,
      runtimeDefaultPolicies,
      org,
      providerIcons,
      activeSessionRef,
      activeSessionProjection,
      activeDraftCwd,
      activeDraftModel,
      resolveSessionLink,
      onUpdateSessionSummary,
      onOpenSessionInMain,
      handleOpenSideConversation,
      onCreatedSideSession,
      onLinkSideConversation,
      onArchiveSession,
      onRestoreSession,
      onForkedSession,
      onDeletedSession,
    ],
  )

  const handleSubmitReviewComment = useCallback(
    async (payload: ConversationPaneReviewComment) => {
      if (reviewCommentBridgeRef.current) {
        await reviewCommentBridgeRef.current(payload)
        if (effectiveMobile) dock.setOpen(false)
        return
      }
      const cfg = latestCreateRef.current
      if (!cfg.creating) {
        if (payload.mode === 'send') {
          void pushToast({ tone: 'error', message: t('right.dock.review.no.session') })
        }
        cfg.onOpenCreate()
      }
      await applyReviewCommentToCreateComposer(
        cfg.creating ? payload : { ...payload, mode: 'draft' },
        {
          t,
          getDraft: () => latestCreateRef.current.createDraft,
          setDraft: next => latestCreateRef.current.onEditCreateDraft(next),
          getQuotes: () => latestCreateRef.current.createQuotes,
          setQuotes: next => latestCreateRef.current.onSetCreateQuotes(next),
          filesController: latestCreateRef.current.createFiles,
          canSend: latestCreateRef.current.canCreateAndSend,
          onSend: () => latestCreateRef.current.onSendCreate(),
        },
      )
      if (effectiveMobile) dock.setOpen(false)
    },
    [dock.setOpen, effectiveMobile, t],
  )

  useEffect(() => {
    if (dock.open && dock.visiblePanes.length === 0 && dock.providers.length === 0) {
      ensureDefaultConversationPaneProviders(BUILTIN_CONVERSATION_PANE_PROVIDERS)
    }
  }, [dock.open, dock.visiblePanes.length, dock.providers.length])

  const linkedChannelTasks = useMemo(() => {
    if (creating || !activeSessionRef) return []
    return listLinkedChannelTasksForParent(sessions, key(activeSessionRef))
  }, [creating, activeSessionRef, sessions])

  const controls: OverviewRightDockControls = {
    rightDockOpen: dock.open,
    rightDockHasTabs: dock.visiblePanes.length > 0,
    onToggleRightDock: dock.toggleOpen,
    onOpenSessionInRightDock: handleOpenSessionInRightDock,
    reviewCommentBridgeRef,
  }

  return (
    <ConversationDockRuntimeContext.Provider value={runtimeValue}>
      <div
        ref={splitContainerRef}
        className='cx-chat-split-body'
        data-right-dock-open={dock.open ? 'true' : undefined}
        data-right-dock-fullscreen={isFullscreen ? 'true' : undefined}
        data-right-dock-fullscreen-main={isFullscreen && fullscreenMainActive ? 'true' : undefined}
      >
        <div className='cx-chat-split-primary'>{children(controls)}</div>
        {(dock.open || hasOpenedDockOnce) && (
          <Suspense fallback={null}>
            <LazyConversationPaneDock
              t={t}
              controller={dock}
              activeConversationId={activeConversationId}
              narrow={narrow}
              splitContainerRef={splitContainerRef}
              onSubmitReviewComment={handleSubmitReviewComment}
              fullscreen={isFullscreen}
              fullscreenMainActive={fullscreenMainActive}
              mainTabTitle={mainTabTitle}
              onToggleFullscreen={handleToggleFullscreen}
              onSelectMainTab={handleSelectMainTab}
              onExitFullscreenMain={() => setFullscreenMainActive(false)}
              onSelectRightPane={handleSelectRightPane}
              showSidebarToggle={!narrow && Boolean(listCollapsed) && Boolean(onToggleListSidebar)}
              sidebarCollapsed={listCollapsed}
              onToggleSidebar={onToggleListSidebar}
              linkedChannelTasks={linkedChannelTasks}
              onOpenLinkedTask={handleOpenSessionInRightDock}
            />
          </Suspense>
        )}
      </div>
    </ConversationDockRuntimeContext.Provider>
  )
}
