import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { SelectedCheck, TriggerCaret } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  isAbsoluteCwd,
  type PairedSshWorkspaceOption,
  type ResolvedCreateWorkspace,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'

export function handleListboxKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'),
  )
  if (!options.length) return
  event.preventDefault()
  const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement)
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
    ? options.length - 1
    : event.key === 'ArrowDown'
    ? (currentIndex + 1) % options.length
    : (currentIndex - 1 + options.length) % options.length
  options[nextIndex]?.focus()
}

type Props = {
  readonly t: Copy
  readonly open: boolean
  readonly busy: boolean
  readonly cwd: string
  readonly workspace: ResolvedCreateWorkspace
  readonly matchedTarget?: RuntimeTarget
  readonly canUseLocalWorkspace: boolean
  readonly localDirectoryOptions: readonly string[]
  readonly pairedSshOptions: readonly PairedSshWorkspaceOption[]
  readonly customPathDraft: string
  readonly onCustomPathDraftChange: (value: string) => void
  readonly workspaceBtnRef: RefObject<HTMLButtonElement | null>
  readonly customPathInputRef: RefObject<HTMLInputElement | null>
  readonly onOpenWorkspacePicker: () => void
  readonly onClose: (restoreFocus: boolean) => void
  readonly onSelectLocalDirectory: (path: string) => void
  readonly onSelectPairedSshOption: (option: PairedSshWorkspaceOption) => void
}

export function WorkspacePicker({
  t,
  open,
  busy,
  cwd,
  workspace,
  matchedTarget,
  canUseLocalWorkspace,
  localDirectoryOptions,
  pairedSshOptions,
  customPathDraft,
  onCustomPathDraftChange,
  workspaceBtnRef,
  customPathInputRef,
  onOpenWorkspacePicker,
  onClose,
  onSelectLocalDirectory,
  onSelectPairedSshOption,
}: Props) {
  const workspaceTriggerName = workspace.kind === 'ssh'
    ? workspaceDisplayName(workspace.cwd)
    : workspace.kind === 'disconnected-remote'
    ? (workspaceDisplayName(workspace.cwd) || t('workspace.ssh.disconnected.badge'))
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.badge')
    : (cwd.trim() ? workspaceDisplayName(cwd) : t('workspace.choose'))
  const workspaceTriggerPath = workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote'
    ? workspace.cwd
    : workspace.kind === 'local' && cwd.trim()
    ? cwd.trim()
    : ''
  const workspaceKindLabel = workspace.kind === 'ssh'
    ? t('workspace.ssh.badge')
    : workspace.kind === 'disconnected-remote'
    ? t('workspace.ssh.disconnected.badge')
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.invalid')
    : t('workspace.local.badge')
  const workspaceIconName = workspace.kind === 'local'
    ? 'folder'
    : workspace.kind === 'ssh'
    ? 'host:link'
    : 'host:warning'
  const workspaceTriggerAria = workspace.kind === 'ssh'
    ? `${t('workspace.ssh.directory')}: ${workspace.cwd}`
    : workspace.kind === 'disconnected-remote'
    ? `${t('workspace.ssh.disconnected')}: ${workspace.cwd}`
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.invalid')
    : workspaceTriggerPath
    ? `${t('directory')}: ${workspaceTriggerPath}`
    : t('workspace.choose')

  return (
    <ComposerPopover
      open={open}
      onOpenChange={next => {
        if (next) onOpenWorkspacePicker()
        else onClose(false)
      }}
      placement='top'
      align='start'
      role='dialog'
      aria-label={t('workspace.choose')}
      className='cx-composer-menu cx-workspace-menu'
      trigger={
        <button
          ref={workspaceBtnRef}
          type='button'
          className='cx-workspace-trigger'
          data-workspace-kind={workspace.kind}
          data-empty={workspace.kind === 'local' && !cwd.trim() ? 'true' : undefined}
          aria-label={workspaceTriggerAria}
          title={workspaceTriggerPath || t('workspace.choose')}
          aria-haspopup='dialog'
          aria-expanded={open}
          disabled={busy}
          onClick={onOpenWorkspacePicker}
        >
          <span
            className='cx-cwd-icon-wrap'
            role='img'
            aria-label={workspaceKindLabel}
            title={workspaceKindLabel}
          >
            <Icon
              name={workspaceIconName}
              className='cx-cwd-icon'
              aria-hidden='true'
            />
          </span>
          <span className='cx-workspace-name'>{workspaceTriggerName}</span>
          <TriggerCaret />
        </button>
      }
      content={
        <div
          className='cx-workspace-picker'
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onClose(true)
              return
            }
            if ((event.target as HTMLElement).tagName !== 'INPUT') {
              handleListboxKeyDown(event)
            }
          }}
        >
          {canUseLocalWorkspace && (
            <div className='cx-workspace-section'>
              <div className='cx-workspace-section-title'>{t('workspace.local.section')}</div>
              {localDirectoryOptions.length > 0
                ? (
                  <div className='cx-workspace-list' role='listbox' aria-label={t('workspace.local.section')}>
                    {localDirectoryOptions.map(dir => {
                      const isSelected = workspace.kind === 'local' && cwd.trim() === dir
                      const name = workspaceDisplayName(dir)
                      return (
                        <button
                          key={dir}
                          type='button'
                          role='option'
                          aria-selected={isSelected}
                          className='cx-model-option cx-workspace-option'
                          data-selected={isSelected ? 'true' : undefined}
                          title={dir}
                          onClick={() => onSelectLocalDirectory(dir)}
                        >
                          <span className='cx-workspace-option-body'>
                            <Icon name='folder' className='cx-cwd-icon' aria-hidden='true' />
                            <span className='cx-workspace-option-text'>
                              <span className='cx-workspace-option-name'>{name}</span>
                              <span className='cx-workspace-option-path'>{dir}</span>
                            </span>
                          </span>
                          {isSelected && <SelectedCheck />}
                        </button>
                      )
                    })}
                  </div>
                )
                : <p className='cx-workspace-empty'>{t('workspace.local.empty')}</p>}
              <div className='cx-workspace-custom-row'>
                <input
                  ref={customPathInputRef}
                  className='cx-inline-text-input cx-workspace-custom-input'
                  aria-label={t('workspace.custom.input')}
                  placeholder='/absolute/path'
                  disabled={busy}
                  value={customPathDraft}
                  onChange={e => onCustomPathDraftChange(e.currentTarget.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      if (isAbsoluteCwd(customPathDraft)) onSelectLocalDirectory(customPathDraft)
                    }
                  }}
                />
                <Button
                  variant='secondary'
                  className='cx-workspace-apply-btn'
                  disabled={busy || !isAbsoluteCwd(customPathDraft)}
                  onClick={() => onSelectLocalDirectory(customPathDraft)}
                >
                  {t('workspace.apply')}
                </Button>
              </div>
              {customPathDraft.trim() && !isAbsoluteCwd(customPathDraft) && (
                <p className='cx-workspace-empty' role='status'>{t('cwd.required')}</p>
              )}
            </div>
          )}

          {pairedSshOptions.length > 0 && (
            <>
              {canUseLocalWorkspace && <div className='cx-card-menu-sep' role='separator' />}
              <div className='cx-workspace-section'>
                <div className='cx-workspace-section-title'>{t('workspace.ssh.section')}</div>
                <div className='cx-workspace-list' role='listbox' aria-label={t('workspace.ssh.section')}>
                  {pairedSshOptions.map(option => {
                    const isSelected = workspace.kind === 'ssh'
                      && matchedTarget?.model.hostId === option.hostId
                      && workspace.cwd === option.cwd
                    const metaLabel = option.serviceLabels.join(' · ')
                    return (
                      <button
                        key={option.id}
                        type='button'
                        role='option'
                        aria-selected={isSelected}
                        className='cx-model-option cx-workspace-option'
                        data-selected={isSelected ? 'true' : undefined}
                        title={`${option.runtimeLabel} · ${metaLabel} — ${option.cwd}`}
                        onClick={() => onSelectPairedSshOption(option)}
                      >
                        <span className='cx-workspace-option-body'>
                          <Icon name='host:link' className='cx-cwd-icon' aria-hidden='true' />
                          <span className='cx-workspace-option-text'>
                            <span className='cx-workspace-option-name'>
                              {option.name}
                              {metaLabel && <span className='cx-workspace-option-meta'>· {metaLabel}</span>}
                            </span>
                            <span className='cx-workspace-option-path'>{option.cwd}</span>
                          </span>
                        </span>
                        {isSelected && <SelectedCheck />}
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          )}

          {!canUseLocalWorkspace && pairedSshOptions.length === 0 && (
            <p className='cx-workspace-empty' role='status'>{t('workspace.none')}</p>
          )}
        </div>
      }
    />
  )
}
