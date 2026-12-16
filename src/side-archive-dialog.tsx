import { type ComponentType, type ReactNode, useState } from 'cordisx/react'
import type { CordisXSessionSummary } from 'cordisx/contracts'
import * as cordisxUi from 'cordisx/ui'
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
  if (!pending) return null

  const disabled = busy || submitting
  const isArchive = pending.action === 'archive'
  const actionIcon = isArchive ? 'host:archive' : 'host:restore'

  const titleText = isArchive ? t('side.archive.title') : t('side.restore.title')
  const description = isArchive ? t('side.archive.description') : t('side.restore.description')
  const primaryLabel = isArchive ? t('side.archive.confirm.all') : t('side.restore.confirm.all')
  const mainOnlyLabel = isArchive ? t('side.archive.confirm.main') : t('side.restore.confirm.main')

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
      <div className='cx-side-archive-card' role='list'>
        <div className='cx-side-archive-row' data-role='parent' role='listitem'>
          <span className='cx-side-archive-row-icon-wrap' aria-hidden='true'>
            <Icon name='host:chat' className='cx-side-archive-row-icon' />
          </span>
          <span className='cx-side-archive-row-title'>{resolveTitle(pending.parent)}</span>
          <span className='cx-side-archive-role-tag'>{t('side.archive.role.main')}</span>
        </div>
        {pending.linkedSessions.map(session => (
          <div key={key(session.ref)} className='cx-side-archive-row' data-role='side' role='listitem'>
            <span className='cx-side-archive-row-icon-wrap' aria-hidden='true'>
              <SideBranchIcon />
            </span>
            <span className='cx-side-archive-row-title'>{resolveTitle(session)}</span>
          </div>
        ))}
      </div>
    </div>
  )

  const HostDialog = resolveHostDialog()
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
