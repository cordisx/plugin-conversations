import { useAnchoredSideFlyout } from './anchored-side-flyout.js'
import { SelectedCheck } from './brand-icons.js'
import type { Copy } from './locales.js'
import { normalizeWorkspacePathKey } from './workspace-git-client.js'
import type { MergedWorkspaceGroup, WorkspaceCheckoutVariant } from './workspace-picker-model.js'
import './workspace-variant-flyout.css'

function FlyoutFolderIcon() {
  return (
    <svg className='cx-workspace-flyout-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function FlyoutNodeIcon() {
  return (
    <svg className='cx-workspace-flyout-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.5' width='11.5' height='4.5' rx='1.4' stroke='currentColor' strokeWidth='1.35' />
      <rect x='2.25' y='9' width='11.5' height='4.5' rx='1.4' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='4.75' cy='4.75' r='0.8' fill='currentColor' />
      <circle cx='4.75' cy='11.25' r='0.8' fill='currentColor' />
    </svg>
  )
}

function SwitchLocalIcon() {
  return (
    <svg className='cx-workspace-flyout-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.5V10.25M5.25 7.5L8 10.25L10.75 7.5M2.75 11.75V12.5C2.75 13.05 3.2 13.5 3.75 13.5H12.25C12.8 13.5 13.25 13.05 13.25 12.5V11.75'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function WorkspaceVariantFlyout({
  t,
  group,
  activeLocation,
  anchorRow,
  menuContainer,
  canUseLocalWorkspace,
  onSelectVariant,
  onSwitchRemoteToLocal,
  onClose,
}: {
  readonly t: Copy
  readonly group: MergedWorkspaceGroup
  readonly activeLocation?: {
    readonly kind: 'local' | 'mesh'
    readonly nodeId?: string
    readonly cwd: string
  }
  readonly anchorRow: HTMLElement | null
  readonly menuContainer: HTMLElement | null
  readonly canUseLocalWorkspace: boolean
  readonly onSelectVariant: (variant: WorkspaceCheckoutVariant) => void
  readonly onSwitchRemoteToLocal?: (group: MergedWorkspaceGroup) => void
  readonly onClose: (restoreFocus: boolean) => void
}) {
  const showSwitchToLocal = !group.hasLocalCheckout && canUseLocalWorkspace && Boolean(onSwitchRemoteToLocal)
  const { flyoutRef, pos, handleKeyDown } = useAnchoredSideFlyout({
    anchorEl: anchorRow,
    menuContainer,
    itemCount: group.allVariants.length + (showSwitchToLocal ? 1 : 0),
    ignorePointerSelector: '.cx-workspace-action-expand',
    alignVertical: 'top',
    orientation: 'vertical',
    focusOnOpen: true,
    onClose,
  })

  const activeNormalizedCwd = activeLocation?.cwd ? normalizeWorkspacePathKey(activeLocation.cwd) : ''

  return (
    <div
      ref={flyoutRef}
      className='cx-workspace-variant-flyout'
      role='menu'
      aria-label={`${t('workspace.picker.variants.menu')}: ${group.displayName}`}
      data-workspace-variant-flyout='true'
      data-flyout-side={pos.side}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        visibility: pos.ready ? 'visible' : 'hidden',
      }}
      onKeyDown={handleKeyDown}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()}
    >
      {group.allVariants.map(variant => {
        const isCurrent = Boolean(
          activeLocation
            && activeLocation.kind === variant.locationKind
            && (variant.locationKind === 'local' || activeLocation.nodeId === variant.nodeId)
            && normalizeWorkspacePathKey(variant.path) === activeNormalizedCwd,
        )
        const branch = variant.gitMeta?.branch
        const disabled = variant.locationKind === 'mesh' && !variant.nodeAvailable
        const titleParts = [
          variant.nodeLabel,
          ...(branch ? [branch] : []),
          variant.path,
        ]
        return (
          <button
            key={variant.id}
            type='button'
            role='menuitemradio'
            aria-checked={isCurrent}
            disabled={disabled}
            data-variant-id={variant.id}
            data-variant-kind={variant.locationKind}
            data-variant-node={variant.nodeId}
            data-selected={isCurrent ? 'true' : undefined}
            data-flyout-focusable='true'
            className='cx-workspace-variant-item'
            title={titleParts.join(' · ')}
            onClick={() => {
              if (disabled) return
              onSelectVariant(variant)
            }}
          >
            <span className='cx-workspace-variant-leading' aria-hidden='true'>
              {variant.locationKind === 'local'
                ? <FlyoutFolderIcon />
                : (
                  <span className='cx-workspace-variant-node-icon'>
                    <FlyoutNodeIcon />
                    <span
                      className='cx-workspace-variant-dot'
                      data-status={variant.nodeAvailable ? 'online' : 'offline'}
                    />
                  </span>
                )}
            </span>
            <span className='cx-workspace-variant-body'>
              <span className='cx-workspace-variant-head'>
                <span className='cx-workspace-variant-node'>{variant.nodeLabel}</span>
                {branch && <span className='cx-workspace-variant-branch'>{branch}</span>}
              </span>
              <span className='cx-workspace-variant-path'>{variant.path}</span>
            </span>
            {isCurrent && (
              <span className='cx-workspace-variant-check' aria-hidden='true'>
                <SelectedCheck />
              </span>
            )}
          </button>
        )
      })}

      {showSwitchToLocal && onSwitchRemoteToLocal && (
        <>
          <div className='cx-workspace-divider' role='separator' />
          <button
            type='button'
            role='menuitem'
            data-flyout-focusable='true'
            data-workspace-action='switch-to-local'
            className='cx-workspace-variant-item cx-workspace-variant-switch-local'
            title={t('workspace.picker.switch.local')}
            onClick={() => onSwitchRemoteToLocal(group)}
          >
            <span className='cx-workspace-variant-leading' aria-hidden='true'>
              <SwitchLocalIcon />
            </span>
            <span className='cx-workspace-variant-switch-label'>{t('workspace.picker.switch.local')}</span>
          </button>
        </>
      )}
    </div>
  )
}
