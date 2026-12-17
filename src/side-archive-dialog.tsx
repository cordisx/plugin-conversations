import { type ComponentType, type ReactNode, useEffect, useState } from 'cordisx/react'
import type { CordisXSessionSummary } from 'cordisx/contracts'
import * as cordisxUi from 'cordisx/ui'
import {
  channelTaskStatusLabel,
  channelTaskStatusTone,
  isChannelTaskActiveStatus,
  isChannelTaskChildSession,
  readChannelTaskProjection,
} from './channel-task.js'
import { CoordinatorBranchIcon } from './channel-task-ui.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { key } from './session.js'

const { Button, Icon } = cordisxUi

type HostDialogComponent = ComponentType<{
  readonly open: boolean
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly tone?: 'neutral' | 'danger'
  readonly width?: 'small' | 'medium'
  readonly children?: ReactNode
  readonly actions?: ReactNode
  readonly onClose: (reason: string) => void
}>

function resolveHostDialog(): HostDialogComponent | undefined {
  const candidate = Reflect.get(cordisxUi, 'Dialog')
  return typeof candidate === 'function' ? candidate as HostDialogComponent : undefined
}

function SideBranchIcon() {
  return (
    <svg className='cx-side-archive-row-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4 3.25V8.5C4 9.6 4.9 10.5 6 10.5H12M9.5 8L12 10.5L9.5 13'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export type PendingSideArchiveState = {
  readonly action: 'archive' | 'restore'
  readonly parent: CordisXSessionSummary
  readonly linkedSessions: readonly CordisXSessionSummary[]
}

type Props = {
  readonly t: Copy
  readonly pending: PendingSideArchiveState | null
  readonly org: OrganizationState
  readonly busy: boolean
  readonly onClose: () => void
  readonly onConfirmAll: (state: PendingSideArchiveState) => Promise<void>
  readonly onConfirmMainOnly: (state: PendingSideArchiveState) => Promise<void>
}

/**
 * Unified archive / restore confirmation dialog shown when archiving or restoring a parent
 * conversation that has one or more linked side conversations.
 */
export function SideArchiveDialog({
  t,
  pending,
  org,
  busy,
  onClose,
  onConfirmAll,
  onConfirmMainOnly,
}: Props) {
  const [submitting, setSubmitting] = useState(false)
  const HostDialog = resolveHostDialog()
  const disabled = busy || submitting

  useEffect(() => {
    if (!pending || HostDialog || typeof window === 'undefined') return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || disabled) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [pending, HostDialog, disabled, onClose])

  if (!pending) return null

  const isArchive = pending.action === 'archive'
  const actionIcon = isArchive ? 'host:archive' : 'host:restore'
  const hasChannelTasks = pending.linkedSessions.some(isChannelTaskChildSession)
  const hasSideChats = pending.linkedSessions.some(session => !isChannelTaskChildSession(session))
  const activeTaskCount = isArchive
    ? pending.linkedSessions.filter(session => {
      const task = readChannelTaskProjection(session)
      return task?.role === 'task' && isChannelTaskActiveStatus(task.status)
    }).length
    : 0
  const linkedCount = pending.linkedSessions.length

  const titleText = !hasChannelTasks
    ? (isArchive ? t('side.archive.title') : t('side.restore.title'))
    : hasSideChats
    ? (isArchive ? t('channel.task.archive.title.mixed') : t('channel.task.restore.title.mixed'))
    : (isArchive ? t('channel.task.archive.title.tasks') : t('channel.task.restore.title.tasks'))
  const description = !hasChannelTasks
    ? (isArchive ? t('side.archive.description') : t('side.restore.description'))
    : hasSideChats
    ? (isArchive ? t('channel.task.archive.desc.mixed') : t('channel.task.restore.desc.mixed'))
    : (isArchive ? t('channel.task.archive.desc.tasks') : t('channel.task.restore.desc.tasks'))
  const taskUnit = hasSideChats
    ? t('channel.task.archive.confirm.all.mixed')
    : linkedCount === 1
    ? t('channel.task.archive.confirm.all.tasks.one')
    : t('channel.task.archive.confirm.all.tasks')
  const primaryLabel = !hasChannelTasks
    ? (isArchive ? t('side.archive.confirm.all') : t('side.restore.confirm.all'))
    : `${
      isArchive ? t('channel.task.archive.confirm.all.prefix') : t('channel.task.restore.confirm.all.prefix')
    } ${linkedCount} ${taskUnit}`
  const mainOnlyLabel = !hasChannelTasks
    ? (isArchive ? t('side.archive.confirm.main') : t('side.restore.confirm.main'))
    : (isArchive ? t('channel.task.archive.confirm.main') : t('channel.task.restore.confirm.main'))
  const parentRoleLabel = hasChannelTasks ? t('channel.task.archive.role.coordinator') : t('side.archive.role.main')

  const titleNode = (
    <span className='cx-side-archive-title'>
      <span className='cx-side-archive-title-icon' aria-hidden='true'>
        <Icon name={actionIcon} className='cx-side-archive-title-svg' />
      </span>
      <span className='cx-side-archive-title-text'>{titleText}</span>
    </span>
  )

  const runAction = async (fn: (state: PendingSideArchiveState) => Promise<void>) => {
    if (disabled) return
    setSubmitting(true)
    try {
      await fn(pending)
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  const actions = (
    <>
      <Button variant='ghost' disabled={disabled} data-side-archive-action='cancel' onClick={onClose}>
        {t('cancel')}
      </Button>
      <Button
        variant='secondary'
        disabled={disabled}
        data-side-archive-action='main-only'
        onClick={() => void runAction(onConfirmMainOnly)}
      >
        {mainOnlyLabel}
      </Button>
      <Button
        variant='primary'
        disabled={disabled}
        data-side-archive-action='all'
        onClick={() => void runAction(onConfirmAll)}
      >
        <span className='cx-side-archive-btn-content'>
          <Icon name={actionIcon} className='cx-side-archive-btn-icon' aria-hidden='true' />
          <span>{primaryLabel}</span>
        </span>
      </Button>
    </>
  )

  const resolveTitle = (session: CordisXSessionSummary) => {
    const custom = org.sessions[key(session.ref)]?.customTitle?.trim()
    return custom || resolveSessionDisplayTitle(session) || session.ref.remoteSessionId
  }

  const body = (
    <div className='cx-side-archive-body' data-side-archive-dialog={pending.action}>
      {activeTaskCount > 0 && (
        <p className='cx-side-archive-active-warning' role='status' data-side-archive-active-warning='true'>
          {t('channel.task.archive.active.warning.prefix')}
          {activeTaskCount}
          {activeTaskCount === 1
            ? t('channel.task.archive.active.warning.suffix.one')
            : t('channel.task.archive.active.warning.suffix')}
        </p>
      )}
      <div className='cx-side-archive-card' role='list'>
        <div className='cx-side-archive-row' data-role='parent' role='listitem'>
          <span className='cx-side-archive-row-icon-wrap' aria-hidden='true'>
            <Icon name='host:chat' className='cx-side-archive-row-icon' />
          </span>
          <span className='cx-side-archive-row-title'>{resolveTitle(pending.parent)}</span>
          <span className='cx-side-archive-role-tag'>{parentRoleLabel}</span>
        </div>
        {pending.linkedSessions.map(session => {
          const isTask = isChannelTaskChildSession(session)
          const taskStatus = isTask ? readChannelTaskProjection(session)?.status : undefined
          const showActiveStatus = isArchive && isChannelTaskActiveStatus(taskStatus)
          const activeStatusLabel = showActiveStatus ? channelTaskStatusLabel(taskStatus, t) : undefined
          return (
            <div
              key={key(session.ref)}
              className='cx-side-archive-row'
              data-role={isTask ? 'task' : 'side'}
              role='listitem'
            >
              <span className='cx-side-archive-row-icon-wrap' aria-hidden='true'>
                {isTask
                  ? <CoordinatorBranchIcon className='cx-side-archive-row-icon' />
                  : <SideBranchIcon />}
              </span>
              <span className='cx-side-archive-row-title'>{resolveTitle(session)}</span>
              {hasChannelTasks && (
                <span className='cx-side-archive-row-badges'>
                  {activeStatusLabel && (
                    <span
                      className='cx-side-archive-status-pill'
                      data-status-tone={channelTaskStatusTone(taskStatus)}
                      data-side-archive-active-status={taskStatus}
                    >
                      {activeStatusLabel}
                    </span>
                  )}
                  <span className='cx-side-archive-role-tag'>
                    {isTask ? t('channel.task.archive.role.task') : t('channel.task.archive.role.side')}
                  </span>
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )

  if (HostDialog) {
    return (
      <HostDialog
        open
        tone='neutral'
        width='medium'
        title={titleNode}
        description={description}
        actions={actions}
        onClose={() => {
          if (!disabled) onClose()
        }}
      >
        {body}
      </HostDialog>
    )
  }

  return (
    <div
      className='cx-fallback-dialog-backdrop'
      role='dialog'
      aria-modal='true'
      aria-label={titleText}
    >
      <div className='cx-fallback-dialog cx-side-archive-fallback'>
        <div className='cx-side-archive-fallback-header'>
          <h2 className='cx-side-archive-fallback-title'>{titleNode}</h2>
          <p className='cx-side-archive-fallback-desc'>{description}</p>
        </div>
        <div className='cx-side-archive-fallback-body'>{body}</div>
        <div className='cx-side-archive-fallback-actions'>{actions}</div>
      </div>
    </div>
  )
}
