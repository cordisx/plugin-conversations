import type {
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
  CordisXTurnProjection,
} from 'cordisx/contracts'
import { Button, Icon } from 'cordisx/ui'
import { type Copy, diagnostic, stateLabel } from './locales.js'
import { collectAllTags, type OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { SessionHeaderMenu } from './session-header-menu.js'
import {
  deleteNativeSession,
  forkNativeSession,
  renameNativeSession,
  resolveSessionControlCapabilities,
} from './session-menu-actions.js'
import { key, type Ref, same } from './session.js'

type Props = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly target: Ref
  readonly chat?: CordisXSessionProjection
  readonly run?: CordisXTurnProjection
  readonly supportedCapabilities: readonly string[]
  readonly creationUnverified: boolean
  readonly hasOutstanding: boolean
  readonly busy: boolean
  readonly error: string
  readonly feedback: string
  readonly unsupportedQuestion: boolean
  readonly hasTimeline: boolean
  readonly timelineOpen: boolean
  readonly onToggleTimeline: () => void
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
}

export function ChatHeader({
  t,
  platform,
  target,
  chat,
  run,
  supportedCapabilities,
  creationUnverified,
  hasOutstanding,
  busy,
  error,
  feedback,
  unsupportedQuestion,
  hasTimeline,
  timelineOpen,
  onToggleTimeline,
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
}: Props) {
  const targetOrg = org?.sessions[key(target)]
  const customTitle = targetOrg?.customTitle
  const titleText = customTitle || (chat ? displayTitle(chat.title, chat.ref.remoteSessionId) : '')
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

  const hasNotices = !!(
    error || feedback || creationUnverified || chat?.hostId === 'agy-local' || unsupportedQuestion
  )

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
            <h2 className='cx-pane-title' title={titleText || undefined}>
              {titleText || t('sessions')}
            </h2>
            {chat && (chat.state !== 'active' || run) && (
              <div className='cx-header-status'>
                {chat.state !== 'active' && (
                  <span className='cx-badge' data-state={chat.state}>{stateLabel(chat.state, t)}</span>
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
            {hasTimeline && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-timeline-toggle-btn'
                aria-label={t('timeline.toggle')}
                title={t('timeline.toggle')}
                aria-expanded={timelineOpen}
                onClick={onToggleTimeline}
              >
                <Icon name='session' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            )}
            {sessionControlCaps.canRestore && (
              <Button
                variant='ghost'
                presentation='icon'
                disabled={busy}
                aria-label={t('restore')}
                title={t('restore')}
                onClick={() => void work(runRestore)}
              >
                <Icon name='reset' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            )}
            <SessionHeaderMenu
              t={t}
              chat={chat}
              capabilities={sessionControlCaps}
              customTitle={customTitle}
              groups={org?.groups ?? []}
              currentGroupId={targetOrg?.groupId ?? null}
              isPinned={targetOrg?.pinned === true}
              tags={targetOrg?.tags ?? []}
              allTags={allTags}
              busy={busy}
              resolveSessionLink={resolveSessionLink}
              onTogglePin={onTogglePin ? () => onTogglePin(chat.ref) : undefined}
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
      {hasNotices && (
        <div className='cx-chat-notices'>
          {error && <p className='cx-notice cx-notice-danger' role='alert'>{error}</p>}
          {feedback && <p className='cx-notice cx-notice-subtle' role='status'>{feedback}</p>}
          {creationUnverified && <p className='cx-notice cx-notice-warn' role='status'>{t('unverified.session')}</p>}
          {chat?.hostId === 'agy-local' && <p className='cx-notice cx-notice-subtle'>{t('agy.tools')}</p>}
          {unsupportedQuestion && <p className='cx-notice cx-notice-warn' role='status'>{t('question.native')}</p>}
        </div>
      )}
    </div>
  )
}
