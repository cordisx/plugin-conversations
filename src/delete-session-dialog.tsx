import { type ComponentType, type ReactNode, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { Ref } from './session.js'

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

type Props = {
  readonly t: Copy
  readonly open: boolean
  readonly sessionRef: Ref
  readonly displayName: string
  readonly nativeTitle?: string
  readonly busy: boolean
  readonly onClose: () => void
  readonly onConfirm: () => Promise<void>
}

/** Shared async double-confirmation dialog for destructive native `tasks.control` delete. */
export function DeleteSessionDialog({
  t,
  open,
  sessionRef,
  displayName,
  nativeTitle,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const [submitting, setSubmitting] = useState(false)
  if (!open) return null

  const disabled = busy || submitting
  const handleConfirm = async () => {
    if (disabled) return
    setSubmitting(true)
    try {
      await onConfirm()
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  const actions = (
    <>
      <Button variant='secondary' disabled={disabled} onClick={onClose}>
        {t('cancel')}
      </Button>
      <Button variant='danger' disabled={disabled} onClick={() => void handleConfirm()}>
        {t('session.delete.confirm')}
      </Button>
    </>
  )

  const targetSummary = (
    <p className='cx-delete-confirm-target'>
      <strong>{displayName}</strong>
      {nativeTitle && nativeTitle !== displayName && <span className='cx-delete-confirm-scope'>{nativeTitle}</span>}
      <span className='cx-delete-confirm-scope'>{sessionRef.providerId} / {sessionRef.remoteSessionId}</span>
    </p>
  )

  const HostDialog = resolveHostDialog()
  if (HostDialog) {
    return (
      <HostDialog
        open={open}
        tone='danger'
        width='small'
        title={t('session.delete.title')}
        description={t('session.delete.description')}
        actions={actions}
        onClose={() => {
          if (!disabled) onClose()
        }}
      >
        {targetSummary}
      </HostDialog>
    )
  }

  return (
    <div
      className='cx-fallback-dialog-backdrop'
      role='dialog'
      aria-modal='true'
      aria-label={t('session.delete.title')}
    >
      <div className='cx-fallback-dialog'>
        <h3 className='cx-pane-title'>{t('session.delete.title')}</h3>
        <p className='cx-menu-section-hint'>{t('session.delete.description')}</p>
        {targetSummary}
        <div className='cx-queued-actions'>{actions}</div>
      </div>
    </div>
  )
}
