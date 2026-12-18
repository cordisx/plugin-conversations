import { type ComponentType, type ReactNode, useEffect, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { Copy } from './locales.js'
import {
  cloneWorkspaceToLocal,
  deriveRepoNameFromOrigin,
  formatCloneDestinationPreview,
  isValidCloneDirInput,
  normalizeDefaultCloneDir,
  type WorkspaceGitCloneResult,
} from './workspace-git-client.js'
import './workspace-variant-flyout.css'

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

export type PendingWorkspaceCloneRequest = {
  readonly originUrl: string
  readonly repoName: string
  readonly remoteNodeLabel: string
  readonly remoteCwd: string
}

export function formatCloneErrorMessage(result: WorkspaceGitCloneResult, t: Copy): string {
  switch (result.code) {
    case 'target-exists':
      return t('workspace.clone.error.target.exists')
    case 'forbidden':
      return t('workspace.clone.error.forbidden')
    case 'invalid-origin':
      return t('workspace.clone.error.invalid.origin')
    case 'invalid-target':
      return t('workspace.clone.error.invalid.target')
    case 'unavailable':
      return t('workspace.clone.error.unavailable')
    default:
      return t('workspace.clone.error.failed', { error: result.error || 'unknown error' })
  }
}

export type WorkspaceCloneDialogProps = {
  readonly t: Copy
  readonly request: PendingWorkspaceCloneRequest | null
  readonly defaultCloneDir: string
  readonly onClose: () => void
  readonly onCloned: (result: { readonly path: string; readonly alreadyExisted: boolean }) => void
}

export function WorkspaceCloneDialog({
  t,
  request,
  defaultCloneDir,
  onClose,
  onCloned,
}: WorkspaceCloneDialogProps) {
  const normalizedDefault = normalizeDefaultCloneDir(defaultCloneDir)
  const [targetDir, setTargetDir] = useState(normalizedDefault)
  const [cloning, setCloning] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (!request) return
    setTargetDir(normalizeDefaultCloneDir(defaultCloneDir))
    setCloning(false)
    setErrorMessage('')
  }, [request, defaultCloneDir])

  if (!request) return null

  const repoName = deriveRepoNameFromOrigin(request.originUrl, request.remoteCwd)
  const effectiveTargetDir = targetDir.trim()
  const targetValid = isValidCloneDirInput(effectiveTargetDir)
  const destPreview = formatCloneDestinationPreview(
    targetValid ? effectiveTargetDir : normalizedDefault,
    repoName,
  )
  const description = t('workspace.clone.dialog.description', { dest: destPreview })

  const handleConfirm = async () => {
    if (cloning || !targetValid) return
    setCloning(true)
    setErrorMessage('')
    try {
      const result = await cloneWorkspaceToLocal({
        originUrl: request.originUrl,
        targetDir: effectiveTargetDir,
        repoName,
      })
      if (result.ok && result.path) {
        onCloned({ path: result.path, alreadyExisted: result.alreadyExisted === true })
        onClose()
        return
      }
      setErrorMessage(formatCloneErrorMessage(result, t))
    } finally {
      setCloning(false)
    }
  }

  const actions = (
    <>
      <Button variant='secondary' disabled={cloning} onClick={onClose}>
        {t('cancel')}
      </Button>
      <Button
        variant='primary'
        data-testid='workspace-clone-confirm-btn'
        disabled={cloning || !targetValid}
        onClick={() => void handleConfirm()}
      >
        {cloning ? t('workspace.clone.dialog.cloning') : t('workspace.clone.dialog.confirm')}
      </Button>
    </>
  )

  const body = (
    <div className='cx-workspace-clone-body' data-testid='workspace-clone-dialog-body'>
      <label className='cx-workspace-clone-field'>
        <span className='cx-workspace-clone-label'>{t('workspace.clone.dialog.target.label')}</span>
        <input
          type='text'
          className='cx-workspace-clone-input'
          data-testid='workspace-clone-target-input'
          value={targetDir}
          disabled={cloning}
          maxLength={512}
          placeholder={normalizedDefault}
          onChange={e => {
            setTargetDir(e.currentTarget.value)
            if (errorMessage) setErrorMessage('')
          }}
        />
      </label>
      <div className='cx-workspace-clone-meta'>
        <span className='cx-workspace-clone-meta-label'>{t('workspace.clone.dialog.dest.label')}</span>
        <code className='cx-workspace-clone-code' data-testid='workspace-clone-dest-preview'>{destPreview}</code>
      </div>
      <div className='cx-workspace-clone-meta'>
        <span className='cx-workspace-clone-meta-label'>{t('workspace.clone.dialog.origin.label')}</span>
        <code className='cx-workspace-clone-code'>{request.originUrl}</code>
      </div>
      {errorMessage && (
        <p className='cx-workspace-clone-error' role='alert' data-testid='workspace-clone-error'>
          {errorMessage}
        </p>
      )}
    </div>
  )

  const HostDialog = resolveHostDialog()
  if (HostDialog) {
    return (
      <HostDialog
        open
        tone='neutral'
        width='small'
        title={t('workspace.clone.dialog.title')}
        description={description}
        actions={actions}
        onClose={() => {
          if (!cloning) onClose()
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
      aria-label={t('workspace.clone.dialog.title')}
    >
      <div className='cx-fallback-dialog'>
        <h3 className='cx-pane-title'>{t('workspace.clone.dialog.title')}</h3>
        <p className='cx-menu-section-hint'>{description}</p>
        {body}
        <div className='cx-queued-actions'>{actions}</div>
      </div>
    </div>
  )
}
