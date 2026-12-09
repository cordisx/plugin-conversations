import type {
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTurnProjection,
} from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { isLocalArchivedRecord } from './archived-sessions.js'
import { SelectedCheck } from './brand-icons.js'
import { resolveSessionArchiveSupport } from './local-archive.js'
import { type Copy, diagnostic, stateLabel } from './locales.js'
import { ExternalTabIcon, TraceAnalyticsIcon } from './message-action-icons.js'
import { collectAllTags, isSessionPinned, type OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { SessionHeaderMenu } from './session-header-menu.js'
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
import { dismissToast, pushToast } from './toast-notifications.js'

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly chat?: CordisXSessionProjection
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly run?: CordisXTurnProjection
  readonly supportedCapabilities: readonly string[]
  readonly creationUnverified: boolean
  readonly hasOutstanding: boolean
  readonly busy: boolean
  readonly error: string
  readonly feedback: string
  readonly unsupportedQuestion: boolean
  readonly onExpandList?: () => void
  readonly onBack?: () => void
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly org?: OrganizationState
  readonly onTogglePin?: (ref: Ref) => void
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
}

export function ChatHeader({
  t,
  platform,
  target,
  chat,
  runtime,
  run,
  supportedCapabilities,
  creationUnverified,
  hasOutstanding,
  busy,
  error,
  feedback,
  unsupportedQuestion,
  onExpandList,
  onBack,
  resolveSessionLink,
  org,
  onTogglePin,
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
}: Props) {
  const [safeSessionUrl, setSafeSessionUrl] = useState<string | undefined>(undefined)
  const [linkCopied, setLinkCopied] = useState(false)
  const linkCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const errorToastIdRef = useRef<string | undefined>(undefined)
  const lastErrorKeyRef = useRef<string>('')
  const unverifiedToastIdRef = useRef<string | undefined>(undefined)
  const lastUnverifiedKeyRef = useRef<string>('')
  const unsupportedQuestionToastIdRef = useRef<string | undefined>(undefined)
  const lastUnsupportedQuestionKeyRef = useRef<string>('')
  const targetKey = key(target)
  const targetOrg = org?.sessions[targetKey]
  const customTitle = targetOrg?.customTitle
  const titleText = customTitle || (chat ? displayTitle(chat.title, chat.ref.remoteSessionId) : '')
  const isPinned = chat && org ? isSessionPinned(org, chat) : false

  useEffect(() => () => {
    if (linkCopiedTimerRef.current !== undefined) clearTimeout(linkCopiedTimerRef.current)
    if (errorToastIdRef.current) dismissToast(errorToastIdRef.current)
    if (unverifiedToastIdRef.current) dismissToast(unverifiedToastIdRef.current)
    if (unsupportedQuestionToastIdRef.current) dismissToast(unsupportedQuestionToastIdRef.current)
  }, [])

  useEffect(() => {
    const trimmed = error.trim()
    if (!trimmed) {
      if (errorToastIdRef.current) {
        dismissToast(errorToastIdRef.current)
        errorToastIdRef.current = undefined
      }
      lastErrorKeyRef.current = ''
      return
    }
    const nextKey = `${targetKey}:${trimmed}`
    if (lastErrorKeyRef.current === nextKey) return
    if (errorToastIdRef.current) dismissToast(errorToastIdRef.current)
    lastErrorKeyRef.current = nextKey
    errorToastIdRef.current = pushToast({
      tone: 'error',
      message: trimmed,
      dedupeKey: `chat-header:error:${nextKey}`,
    })
  }, [error, targetKey])

  useEffect(() => {
    if (!creationUnverified) {
      if (unverifiedToastIdRef.current) {
        dismissToast(unverifiedToastIdRef.current)
        unverifiedToastIdRef.current = undefined
      }
      lastUnverifiedKeyRef.current = ''
      return
    }
    if (lastUnverifiedKeyRef.current === targetKey) return
    if (unverifiedToastIdRef.current) dismissToast(unverifiedToastIdRef.current)
    lastUnverifiedKeyRef.current = targetKey
    unverifiedToastIdRef.current = pushToast({
      tone: 'warning',
      message: t('unverified.session'),
      dedupeKey: `chat-header:unverified:${targetKey}`,
      durationMs: 6500,
    })
  }, [creationUnverified, targetKey, t])

  useEffect(() => {
    if (!unsupportedQuestion) {
      if (unsupportedQuestionToastIdRef.current) {
        dismissToast(unsupportedQuestionToastIdRef.current)
        unsupportedQuestionToastIdRef.current = undefined
      }
      lastUnsupportedQuestionKeyRef.current = ''
      return
    }
    if (lastUnsupportedQuestionKeyRef.current === targetKey) return
    if (unsupportedQuestionToastIdRef.current) dismissToast(unsupportedQuestionToastIdRef.current)
    lastUnsupportedQuestionKeyRef.current = targetKey
    unsupportedQuestionToastIdRef.current = pushToast({
      tone: 'warning',
      message: t('question.native'),
      dedupeKey: `chat-header:question-native:${targetKey}`,
      durationMs: 6500,
    })
  }, [unsupportedQuestion, targetKey, t])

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

  const handleCopySessionLink = async () => {
    if (!chat || !resolveSessionLink) return
    try {
      const resolvedUrl = safeSessionUrl ?? validateSameOriginSessionUrl(await resolveSessionLink(chat.ref))
      if (!resolvedUrl) {
        onError(diagnostic(Error('session.link.unavailable'), t))
        return
      }
      await writeTextToClipboard(resolvedUrl)
      if (!live()) return
      setLinkCopied(true)
      if (linkCopiedTimerRef.current !== undefined) clearTimeout(linkCopiedTimerRef.current)
      linkCopiedTimerRef.current = setTimeout(() => {
        linkCopiedTimerRef.current = undefined
        if (live()) setLinkCopied(false)
      }, 1800)
      onFeedback(t('session.copied.link'))
    } catch (err) {
      if (live()) onError(diagnostic(err, t))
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
      <header className='cx-pane-header'>
        <div className='cx-header-main'>
          {onExpandList && (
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
          {onBack && (
            <span className='cx-back-wrap'>
              <Button
                variant='ghost'
                presentation='icon'
                aria-label={t('back.sessions')}
                title={t('back.sessions')}
                onClick={onBack}
              >
                <Icon name='host:back' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            </span>
          )}
          <div className='cx-header-identity'>
            {chat && (
              <SessionRuntimeStatusIcon
                t={t}
                session={chat}
                projection={chat}
                runtime={runtime}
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
              : (
                <h2 className='cx-pane-title' title={titleText || undefined}>
                  {titleText || t('sessions')}
                </h2>
              )}
            {chat && (chat.state !== 'active' || isLocallyArchived || run) && (
              <div className='cx-header-status'>
                {(chat.state !== 'active' || isLocallyArchived) && (
                  <span className='cx-badge' data-state={isLocallyArchived ? 'archived' : chat.state}>
                    {stateLabel(isLocallyArchived ? 'archived' : chat.state, t)}
                  </span>
                )}
                {run && (
                  <span className='cx-badge cx-badge-live' data-state='in-progress'>
                    {stateLabel(run.state, t)}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        {chat && (
          <div className='cx-header-actions'>
            {archiveSupport.canRestore && (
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
            {onTogglePin && (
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
            {resolveSessionLink && (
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
            )}
            {safeSessionUrl && (
              <a
                className='cx-header-quick-link'
                data-header-action='open-new-tab'
                href={safeSessionUrl}
                target='_blank'
                rel='noopener noreferrer'
                aria-label={t('session.open.new.tab')}
                title={t('session.open.new.tab')}
              >
                <ExternalTabIcon className='cx-btn-icon' />
              </a>
            )}
            {onToggleTrace && (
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
            <SessionHeaderMenu
              t={t}
              chat={chat}
              capabilities={sessionControlCaps}
              localArchiveAction={localArchiveAction}
              customTitle={customTitle}
              groups={org?.groups ?? []}
              currentGroupId={targetOrg?.groupId ?? null}
              tags={targetOrg?.tags ?? []}
              allTags={allTags}
              busy={busy}
              onSetCustomTitle={onSetCustomTitle ? next => onSetCustomTitle(chat.ref, next) : undefined}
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
