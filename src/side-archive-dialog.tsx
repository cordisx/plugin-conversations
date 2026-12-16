import { type ComponentType, type ReactNode, useState } from 'cordisx/react'
import type { CordisXSessionSummary } from 'cordisx/contracts'
import * as cordisxUi from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import { key } from './session.js'

const { Button } = cordisxUi

type HostDialogComponent = ComponentType<{
  readonly open: boolean
  readonly title: string
  readonly description?: string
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
  const count = pending.linkedSessions.length
  const isArchive = pending.action === 'archive'

  const title = isArchive ? t('side.archive.title') : t('side.restore.title')
  const description = isArchive ? t('side.archive.description') : t('side.restore.description')
  const primaryLabel = isArchive
    ? `${t('side.archive.confirm.all')}（主对话 + ${count} 个侧边对话）`
    : `${t('side.restore.confirm.all')}（主对话 + ${count} 个侧边对话）`
  const mainOnlyLabel = isArchive ? t('side.archive.confirm.main') : t('side.restore.confirm.main')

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
        {primaryLabel}
      </Button>
    </>
  )

  const resolveTitle = (session: CordisXSessionSummary) => {
    const custom = org.sessions[key(session.ref)]?.customTitle?.trim()
    return custom || resolveSessionDisplayTitle(session) || session.ref.remoteSessionId
  }

  const body = (
    <div className='cx-side-archive-body' data-side-archive-dialog={pending.action}>
      <p className='cx-delete-confirm-target'>
        <strong>{resolveTitle(pending.parent)}</strong>
      </p>
      <ul className='cx-side-archive-list'>
        {pending.linkedSessions.map(session => (
          <li key={key(session.ref)} className='cx-side-archive-item'>
            <span>{resolveTitle(session)}</span>
          </li>
        ))}
      </ul>
    </div>
  )

  const HostDialog = resolveHostDialog()
  if (HostDialog) {
    return (
      <HostDialog
        open
        tone='neutral'
        width='small'
        title={title}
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
      aria-label={title}
    >
      <div className='cx-fallback-dialog'>
        <h3 className='cx-pane-title'>{title}</h3>
        <p className='cx-menu-section-hint'>{description}</p>
        {body}
        <div className='cx-queued-actions'>{actions}</div>
      </div>
    </div>
  )
}
