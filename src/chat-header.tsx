import type {
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTurnProjection,
} from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { filterLocallyArchivedSessions, isLocalArchivedRecord } from './archived-sessions.js'
import { SelectedCheck } from './brand-icons.js'
import { listLinkedChannelTasksForParent } from './channel-task.js'
import { CoordinatorTasksHeaderPopover } from './channel-task-ui.js'
import type { ChatPaneRightDockBinding, ChatPaneSplitActions } from './chat-pane-types.js'
import { RightDockToggleIcon } from './conversation-pane-runtime-context.js'
import { SplitPaneHeaderActions } from './split-pane-icons.js'
import { resolveSessionArchiveSupport } from './local-archive.js'
import { type Copy, diagnostic } from './locales.js'
import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import { MeshNodeBadge } from './mesh-peer-ui.js'
import { TraceAnalyticsIcon } from './message-action-icons.js'
import { collectAllTags, hasNativeBucketMetadata, isSessionPinned, type OrganizationState } from './organization.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { SessionHeaderMenu } from './session-header-menu.js'
import { canManageSessionShares, readSessionPrincipal } from './session-principal.js'
import { SessionSharePopover } from './session-share-popover.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'
import {
  deleteNativeSession,
  forkNativeSession,
  renameNativeSession,
  resolveSessionControlCapabilities,
  validateSameOriginSessionUrl,
  writeTextToClipboard,
} from './session-menu-actions.js'
import { key, type Ref, same } from './session.js'
import './chat-header.css'

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly chat?: CordisXSessionProjection
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly meshPeer?: MeshPeerDescriptor
  readonly run?: CordisXTurnProjection
  readonly supportedCapabilities: readonly string[]
  readonly creationUnverified: boolean
  readonly hasOutstanding: boolean
  readonly busy: boolean
  readonly error?: string
  readonly feedback: string
  readonly unsupportedQuestion?: boolean
  readonly onExpandList?: () => void
  readonly onBack?: () => void
  readonly listOpen?: boolean
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly org?: OrganizationState
  readonly onTogglePin?: (ref: Ref) => void
  readonly onHideSession?: (ref: Ref) => void
  readonly onUnhideSession?: (ref: Ref) => void
  readonly onSetCustomTitle?: (ref: Ref, title: string) => void
  readonly onSetSessionGroup?: (ref: Ref, groupId: string | null) => void
  readonly onCreateGroupAndMove?: (name: string, ref: Ref) => void
  readonly onSetSessionTags?: (ref: Ref, tags: readonly string[]) => void
  readonly onArchiveSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  readonly onRestoreSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  readonly onForkedSession?: (forked: CordisXSessionSummary) => void
  readonly onDeletedSession?: (ref: Ref) => void
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
  readonly onFeedback: (message: string) => void
  readonly onError: (message: string) => void
  readonly traceOpen?: boolean
  readonly traceIssueCount?: number
  readonly onToggleTrace?: () => void
  readonly onCloseTrace?: () => void
  readonly readOnly?: boolean
  readonly onOpenInteractiveChat?: () => void
  readonly canManageShares?: boolean
  readonly shareFetchFn?: typeof fetch
  readonly shareWriteClipboard?: (text: string) => Promise<void>
  readonly rightDockOpen?: boolean
  readonly rightDockHasTabs?: boolean
  readonly onToggleRightDock?: () => void
  readonly rightDock?: Pick<
    ChatPaneRightDockBinding,
    'rightDockOpen' | 'rightDockHasTabs' | 'onToggleRightDock' | 'onOpenSessionInRightDock'
  >
  readonly splitPaneActions?: ChatPaneSplitActions
  readonly channelTasks?: {
    readonly sessions: readonly CordisXSessionSummary[]
    readonly runtimeTargets?: readonly RuntimeTarget[]
    readonly onOpenInMain?: (ref: Ref) => Promise<void> | void
  }
}

export function ChatHeader({
  t,
  platform,
  target,
  chat,
  runtime,
  meshPeer,
  run,
  supportedCapabilities,
  creationUnverified,
  hasOutstanding,
  busy,
  feedback,
  onExpandList,
  onBack,
  listOpen = false,
  resolveSessionLink,
  org,
  onTogglePin,
  onHideSession,
  onUnhideSession,
  onSetCustomTitle,
  onSetSessionGroup,
  onCreateGroupAndMove,
  onSetSessionTags,
  onArchiveSession,
  onRestoreSession,
  onForkedSession,
  onDeletedSession,
  work,
  read,
  live,
  onFeedback,
  onError,
  traceOpen = false,
  traceIssueCount = 0,
  onToggleTrace,
  onCloseTrace,
  readOnly = false,
  onOpenInteractiveChat,
  canManageShares,
  shareFetchFn,
  shareWriteClipboard,
  rightDockOpen,
  rightDockHasTabs,
  onToggleRightDock,
  rightDock,
  splitPaneActions,
  channelTasks,
}: Props) {
  const effectiveRightDockOpen = rightDockOpen ?? rightDock?.rightDockOpen ?? false
  const effectiveRightDockHasTabs = rightDockHasTabs ?? rightDock?.rightDockHasTabs ?? false
  const effectiveToggleRightDock = onToggleRightDock ?? rightDock?.onToggleRightDock
  const openTaskInRightDock = rightDock?.onOpenSessionInRightDock
  const linkedChannelTasks = !readOnly && channelTasks
    ? listLinkedChannelTasksForParent(
      (org ? filterLocallyArchivedSessions(channelTasks.sessions, org.archivedSessions) : channelTasks.sessions)
        .filter(item => item.state !== 'archived'),
      key(chat?.ref ?? target),
    )
    : []
  const effectiveCanManageShares = !readOnly && (canManageShares ?? canManageSessionShares(readSessionPrincipal()))
  const [safeSessionUrl, setSafeSessionUrl] = useState<string | undefined>(undefined)
  const [linkCopied, setLinkCopied] = useState(false)
  const linkCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const targetKey = key(target)
  const targetOrg = org?.sessions[targetKey]
  const customTitle = targetOrg?.customTitle
  const titleText = customTitle || (chat ? resolveSessionDisplayTitle(chat) : '')
  const isPinned = chat && org ? isSessionPinned(org, chat) : false
  const isHiddenInSection = targetOrg?.hidden === true
  const hasActiveNativeBucket = Boolean(
    chat && hasNativeBucketMetadata(chat) && !targetOrg?.groupId && !targetOrg?.unassignedGroup,
  )

  useEffect(() => () => {
    if (linkCopiedTimerRef.current !== undefined) clearTimeout(linkCopiedTimerRef.current)
  }, [])

  useEffect(() => {
    setLinkCopied(false)
    if (!chat || !resolveSessionLink) {
      setSafeSessionUrl(undefined)
      return
    }
    let active = true
    void resolveSessionLink(chat.ref)
      .then(url => {
        if (!active) return
        setSafeSessionUrl(validateSameOriginSessionUrl(url))
      })
      .catch(() => {
        if (active) setSafeSessionUrl(undefined)
      })
    return () => {
      active = false
    }
  }, [resolveSessionLink, chat?.ref.providerId, chat?.ref.remoteSessionId])

  const handleCopySessionLink = async (): Promise<boolean> => {
    if (!chat || !resolveSessionLink) return false
    try {
      const resolvedUrl = safeSessionUrl ?? validateSameOriginSessionUrl(await resolveSessionLink(chat.ref))
      if (!resolvedUrl) {
        onError(diagnostic(Error('session.link.unavailable'), t))
        return false
      }
      await (shareWriteClipboard ?? writeTextToClipboard)(resolvedUrl)
      if (!live()) return false
      setLinkCopied(true)
      if (linkCopiedTimerRef.current !== undefined) clearTimeout(linkCopiedTimerRef.current)
      linkCopiedTimerRef.current = setTimeout(() => {
        linkCopiedTimerRef.current = undefined
        if (live()) setLinkCopied(false)
      }, 1800)
      onFeedback(t('session.copied.link'))
      return true
    } catch (err) {
      if (live()) onError(diagnostic(err, t))
      return false
    }
  }
  const sessionControlCaps = chat
    ? resolveSessionControlCapabilities({
      supportedCapabilities,
      session: chat,
      activeTurn: !!run,
      hasUnknownTurn: chat.turns.some(turn => turn.state === 'unknown'),
      creationUnverified,
      hasOutstanding,
    })
    : { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false }
  const archivedRecord = chat && org ? org.archivedSessions[key(chat.ref)] : undefined
  const isLocallyArchived = isLocalArchivedRecord(archivedRecord)
  const archiveSupport = chat
    ? resolveSessionArchiveSupport({
      session: chat,
      controlCaps: sessionControlCaps,
      archivedRecord,
      allowLocal: Boolean(org && onArchiveSession && onRestoreSession),
    })
    : { canArchive: false, canRestore: false, mode: 'none' as const }
  const localArchiveAction = archiveSupport.mode === 'local'
    ? (archiveSupport.canRestore ? 'restore' as const : archiveSupport.canArchive ? 'archive' as const : undefined)
    : undefined
  const allTags = org ? collectAllTags(org) : []

  const runRestore = async () => {
    if (!chat) return
    let persisted = true
    if (onRestoreSession) {
      const outcome = await onRestoreSession(chat)
      persisted = outcome.persisted
    } else {
      const r = await platform.tasks.control({ action: 'restore', session: chat.ref })
      if (!r.ok) throw Error(r.error.code)
      if (r.value.action !== 'restore' || !same(r.value.session.ref, chat.ref)) throw Error('wrong.ref')
      if (r.value.session.state !== 'active') throw Error('chat.changed')
    }
    await read()
    if (!persisted) throw Error('archived.persist.pending')
  }

  const runArchive = async () => {
    if (!chat) return
    let persisted = true
    if (onArchiveSession) {
      const outcome = await onArchiveSession(chat)
      persisted = outcome.persisted
    } else {
      const r = await platform.tasks.control({ action: 'archive', session: chat.ref })
      if (!r.ok) throw Error(r.error.code)
      if (r.value.action !== 'archive' || !same(r.value.session.ref, chat.ref)) throw Error('wrong.ref')
    }
    await read()
    if (!persisted) throw Error('archived.persist.pending')
  }

  const runRenameNative = async (nextTitle: string) => {
    if (!chat) return
    await renameNativeSession(platform, chat.ref, nextTitle)
    if (customTitle && onSetCustomTitle) onSetCustomTitle(chat.ref, '')
    await read()
    if (live()) onFeedback(t('session.renamed.native'))
  }

  const runFork = async () => {
    if (!chat) return
    const forked = await forkNativeSession(platform, chat.ref)
    if (live()) onForkedSession?.(forked)
  }

  const runDelete = async () => {
    if (!chat) return
    await deleteNativeSession(platform, chat.ref)
    if (live()) onDeletedSession?.(chat.ref)
  }

  return (
    <div className='cx-chat-top'>
      <header className='cx-pane-header' data-guest-readonly={readOnly ? 'true' : undefined}>
        <div className='cx-header-main'>
          {!readOnly && onExpandList && (
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-expand-list-btn'
              aria-label={t('expand.list')}
              title={t('expand.list')}
              aria-expanded={false}
              onClick={onExpandList}
            >
              <Icon name='host:sidebar-expand' className='cx-btn-icon' aria-hidden='true' />
            </Button>
          )}
          {!readOnly && onBack && (
            <span className='cx-back-wrap'>
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn cx-back-btn'
                aria-label={t('expand.list')}
                title={t('expand.list')}
                aria-expanded={listOpen}
                onClick={onBack}
              >
                <Icon name='host:sidebar-expand' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            </span>
          )}
          <div
            className='cx-header-identity'
            {...(splitPaneActions?.isMultiPane ? splitPaneActions.dragHandleProps : {})}
          >
            {chat && (
              <SessionRuntimeStatusIcon
                t={t}
                session={chat}
                projection={chat}
                runtime={runtime}
                archived={isLocallyArchived}
                placement='below'
                size={16}
                className='cx-header-runtime-icon'
                tabIndex={0}
              />
            )}
            {traceOpen && chat
              ? (
                <nav className='cx-header-breadcrumb' aria-label={t('trace.breadcrumb.nav')}>
                  <button
                    type='button'
                    className='cx-header-breadcrumb-link'
                    title={t('trace.back.chat')}
                    onClick={onCloseTrace ?? onToggleTrace}
                  >
                    {titleText || t('sessions')}
                  </button>
                  <span className='cx-header-breadcrumb-sep' aria-hidden='true'>/</span>
                  <span className='cx-header-breadcrumb-current' aria-current='page'>Trace</span>
                </nav>
              )
              : readOnly && !chat
              ? (
                <span
                  className='cx-header-title-skeleton'
                  role='status'
                  aria-busy='true'
                  aria-label={t('guest.readonly.title')}
                  data-guest-title-skeleton='true'
                />
              )
              : (
                <h2 className='cx-pane-title' title={titleText || undefined}>
                  {titleText || (readOnly ? t('guest.readonly.title') : t('sessions'))}
                </h2>
              )}
            {meshPeer && (
              <MeshNodeBadge
                t={t}
                peer={meshPeer}
                variant='header'
                className='cx-header-mesh-badge'
              />
            )}
            {readOnly && (
              <span className='cx-header-readonly-badge' data-guest-readonly-badge='true'>
                {t('guest.readonly.badge')}
              </span>
            )}
          </div>
        </div>
        {(chat
          || (!readOnly && splitPaneActions?.isMultiPane)
          || (!readOnly && effectiveToggleRightDock && !effectiveRightDockOpen)
          || (!readOnly && linkedChannelTasks.length > 0 && openTaskInRightDock)
          || (readOnly && onOpenInteractiveChat)) && (
          <div className='cx-header-actions'>
            {chat && !readOnly && archiveSupport.canRestore && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn'
                disabled={busy}
                aria-label={t('restore')}
                title={t('restore')}
                onClick={() => void work(runRestore)}
              >
                <Icon name='reset' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            )}
            {chat && !readOnly && onTogglePin && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn'
                data-header-action='pin'
                data-active={isPinned ? 'true' : undefined}
                aria-label={isPinned ? t('card.unpin') : t('card.pin')}
                title={isPinned ? t('card.unpin') : t('card.pin')}
                aria-pressed={isPinned}
                onClick={() => onTogglePin(chat.ref)}
              >
                <Icon name={isPinned ? 'host:pinned' : 'host:pin'} className='cx-btn-icon' aria-hidden='true' />
              </Button>
            )}
            {chat && !readOnly && (effectiveCanManageShares
              ? (
                <SessionSharePopover
                  t={t}
                  sessionRef={chat.ref}
                  sessionTitle={titleText || undefined}
                  hasInternalLink={Boolean(resolveSessionLink)}
                  onCopyInternalLink={resolveSessionLink ? handleCopySessionLink : undefined}
                  live={live}
                  onFeedback={onFeedback}
                  fetchFn={shareFetchFn}
                  writeClipboard={shareWriteClipboard}
                />
              )
              : resolveSessionLink
              ? (
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-header-quick-btn'
                  data-header-action='copy-link'
                  data-copied={linkCopied ? 'true' : undefined}
                  aria-label={linkCopied ? t('session.copied.link.short') : t('session.copy.link')}
                  title={linkCopied ? t('session.copied.link.short') : t('session.copy.link')}
                  onClick={() => void handleCopySessionLink()}
                >
                  {linkCopied
                    ? <SelectedCheck />
                    : <Icon name='host:link' className='cx-btn-icon' aria-hidden='true' />}
                </Button>
              )
              : null)}
            {chat && onToggleTrace && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn cx-header-trace-btn'
                data-header-action='trace'
                data-active={traceOpen ? 'true' : undefined}
                data-has-issues={traceIssueCount > 0 ? 'true' : undefined}
                aria-label={t('trace.toggle')}
                title={t('trace.toggle')}
                aria-pressed={traceOpen}
                onClick={onToggleTrace}
              >
                <span className='cx-header-trace-icon-wrap'>
                  <TraceAnalyticsIcon className='cx-btn-icon' />
                  {traceIssueCount > 0 && <span className='cx-header-trace-issue-dot' aria-hidden='true' />}
                </span>
              </Button>
            )}
            {!readOnly && linkedChannelTasks.length > 0 && openTaskInRightDock && (
              <CoordinatorTasksHeaderPopover
                t={t}
                tasks={linkedChannelTasks}
                org={org}
                runtimeTargets={channelTasks?.runtimeTargets}
                onOpenTaskInRightDock={openTaskInRightDock}
                onOpenTaskInMain={channelTasks?.onOpenInMain
                  ? ref => void channelTasks.onOpenInMain?.(ref)
                  : undefined}
              />
            )}
            {!readOnly && effectiveToggleRightDock && !effectiveRightDockOpen && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn cx-header-dock-btn'
                data-header-action='right-dock'
                aria-label={t('right.dock.toggle.open')}
                title={t('right.dock.toggle.open')}
                aria-pressed={false}
                onClick={effectiveToggleRightDock}
              >
                <span className='cx-header-trace-icon-wrap'>
                  <RightDockToggleIcon className='cx-btn-icon' />
                  {effectiveRightDockHasTabs && <span className='cx-header-dock-indicator' aria-hidden='true' />}
                </span>
              </Button>
            )}
            {readOnly && onOpenInteractiveChat && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn'
                data-header-action='open-interactive-chat'
                aria-label={t('guest.open.chat')}
                title={t('guest.open.chat.tooltip')}
                onClick={onOpenInteractiveChat}
              >
                <Icon name='host:open' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            )}
            {!readOnly && splitPaneActions?.isMultiPane && <SplitPaneHeaderActions t={t} actions={splitPaneActions} />}
            {chat && !readOnly && (
              <SessionHeaderMenu
                t={t}
                chat={chat}
                capabilities={sessionControlCaps}
                localArchiveAction={localArchiveAction}
                customTitle={customTitle}
                groups={org?.groups ?? []}
                currentGroupId={targetOrg?.groupId ?? null}
                hasActiveNativeBucket={hasActiveNativeBucket}
                isPinned={isPinned}
                isHiddenInSection={isHiddenInSection}
                tags={targetOrg?.tags ?? []}
                allTags={allTags}
                busy={busy}
                resolveSessionLink={resolveSessionLink}
                onOpenInRightDock={openTaskInRightDock ? () => openTaskInRightDock(chat) : undefined}
                onTogglePin={onTogglePin ? () => onTogglePin(chat.ref) : undefined}
                onHideSession={onHideSession ? () => onHideSession(chat.ref) : undefined}
                onUnhideSession={onUnhideSession ? () => onUnhideSession(chat.ref) : undefined}
                onSetCustomTitle={onSetCustomTitle
                  ? next => onSetCustomTitle(chat.ref, next)
                  : undefined}
                onSetGroup={onSetSessionGroup ? groupId => onSetSessionGroup(chat.ref, groupId) : undefined}
                onCreateGroupAndMove={onCreateGroupAndMove
                  ? name => onCreateGroupAndMove(name, chat.ref)
                  : undefined}
                onSetTags={onSetSessionTags ? nextTags => onSetSessionTags(chat.ref, nextTags) : undefined}
                onRenameNative={nextTitle => work(() => runRenameNative(nextTitle))}
                onFork={() => work(runFork)}
                onArchive={() => work(runArchive)}
                onRestore={() => work(runRestore)}
                onDelete={() => work(runDelete)}
                onFeedback={onFeedback}
                onError={err => onError(diagnostic(err, t))}
              />
            )}
          </div>
        )}
      </header>
      {feedback && (
        <div className='cx-floating-feedback-toast' role='status' aria-live='polite'>
          {feedback}
        </div>
      )}
    </div>
  )
}
