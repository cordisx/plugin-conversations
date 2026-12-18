import { SelectedCheck } from './brand-icons.js'
import type { Copy } from './locales.js'
import { formatMeshPeerTooltip, type MeshPeerDescriptor } from './mesh-peer-meta.js'
import {
  type PairedSshWorkspaceOption,
  type ResolvedCreateWorkspace,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'
import { normalizeWorkspacePathKey } from './workspace-git-client.js'
import {
  CloudWorkspaceIcon,
  LocalFolderIcon,
  NoWorkspaceIcon,
  SshWorkspaceIcon,
  SwitchLocalGlyph,
  UsePathIcon,
  VariantLocationsGlyph,
} from './workspace-picker-icons.js'
import {
  type CloudWorkspaceOption,
  type CustomLocalPathCandidate,
  formatSshOptionMeta,
  type MergedWorkspaceGroup,
  type MeshDeviceCloudGroup,
} from './workspace-picker-model.js'

export function MergedWorkspaceGroupRow({
  t,
  group,
  mode,
  listboxId,
  optionIndex,
  isActive,
  activeLocation,
  canUseLocalWorkspace,
  isFlyoutOpen,
  onHoverIndex,
  onSelectLocalDirectory,
  onSelectMeshWorkspace,
  onToggleFlyout,
  onSwitchRemoteToLocal,
}: {
  readonly t: Copy
  readonly group: MergedWorkspaceGroup
  readonly mode: { readonly kind: 'local' } | { readonly kind: 'mesh'; readonly peer: MeshPeerDescriptor }
  readonly listboxId: string
  readonly optionIndex: number
  readonly isActive: boolean
  readonly activeLocation?: {
    readonly kind: 'local' | 'mesh'
    readonly nodeId?: string
    readonly cwd: string
  }
  readonly canUseLocalWorkspace: boolean
  readonly isFlyoutOpen: boolean
  readonly onHoverIndex: (index: number) => void
  readonly onSelectLocalDirectory: (path: string) => void
  readonly onSelectMeshWorkspace?: (peer: MeshPeerDescriptor, cwd: string) => void
  readonly onToggleFlyout: (groupId: string, anchorRow: HTMLElement) => void
  readonly onSwitchRemoteToLocal?: (group: MergedWorkspaceGroup) => void
}) {
  const activeNormalizedCwd = activeLocation?.cwd ? normalizeWorkspacePathKey(activeLocation.cwd) : ''
  const isSelected = Boolean(
    activeLocation
      && group.tabVariants.some(v =>
        activeLocation.kind === v.locationKind
        && (v.locationKind === 'local' || activeLocation.nodeId === v.nodeId)
        && normalizeWorkspacePathKey(v.path) === activeNormalizedCwd
      ),
  )
  const isPeerOffline = mode.kind === 'mesh' && !mode.peer.available
  const branch = group.primary.gitMeta?.branch
  const hasVariants = group.allVariants.length >= 2
  const showSwitchLocalBtn = !hasVariants && group.isRemoteOnly && canUseLocalWorkspace
    && Boolean(onSwitchRemoteToLocal)
  const hasActionBtn = hasVariants || showSwitchLocalBtn
  const subText = branch ? `${branch} · ${group.primary.path}` : group.primary.path
  const titleText = branch ? `${group.displayName} (${branch}) — ${group.primary.path}` : group.primary.path

  const optionButton = (
    <button
      id={optionIndex >= 0 ? `${listboxId}-opt-${optionIndex}` : undefined}
      type='button'
      role='option'
      aria-selected={isSelected}
      disabled={isPeerOffline}
      className={hasActionBtn ? 'cx-workspace-option cx-workspace-option-has-action' : 'cx-workspace-option'}
      data-option-id={group.id}
      data-option-index={optionIndex}
      data-selected={isSelected ? 'true' : undefined}
      data-active={isActive ? 'true' : undefined}
      data-git-origin={group.gitOriginKey}
      data-variant-count={hasVariants ? String(group.allVariants.length) : undefined}
      title={titleText}
      onMouseEnter={() => onHoverIndex(optionIndex)}
      onClick={() => {
        if (mode.kind === 'local') {
          onSelectLocalDirectory(group.primary.path)
        } else if (mode.peer.available) {
          onSelectMeshWorkspace?.(mode.peer, group.primary.path)
        }
      }}
    >
      <span className='cx-workspace-option-leading' aria-hidden='true'>
        <LocalFolderIcon />
      </span>
      <span className='cx-workspace-option-name' data-has-sub='true'>
        {group.displayName}
      </span>
      <span className='cx-workspace-option-sub'>{subText}</span>
      {isSelected && (
        <span className='cx-workspace-option-trailing'>
          <SelectedCheck />
        </span>
      )}
    </button>
  )

  if (!hasActionBtn) return optionButton

  return (
    <div
      className='cx-workspace-option-row'
      data-selected={isSelected ? 'true' : undefined}
      data-flyout-open={isFlyoutOpen ? 'true' : undefined}
      data-git-origin={group.gitOriginKey}
    >
      {optionButton}
      <div className='cx-workspace-option-actions'>
        {hasVariants
          ? (
            <button
              type='button'
              className='cx-workspace-action-btn cx-workspace-action-expand'
              data-workspace-action='variants'
              data-active={isFlyoutOpen ? 'true' : undefined}
              aria-label={`${t('workspace.picker.variants.expand')}: ${group.displayName}`}
              aria-haspopup='menu'
              aria-expanded={isFlyoutOpen}
              title={t('workspace.picker.variants.expand')}
              onClick={event => {
                event.stopPropagation()
                const rowEl = event.currentTarget.closest<HTMLElement>('.cx-workspace-option-row')
                  ?? event.currentTarget
                onToggleFlyout(group.id, rowEl)
              }}
            >
              <VariantLocationsGlyph />
            </button>
          )
          : (
            <button
              type='button'
              className='cx-workspace-action-btn cx-workspace-action-switch-local'
              data-workspace-action='switch-to-local'
              aria-label={`${t('workspace.picker.switch.local')}: ${group.displayName}`}
              title={t('workspace.picker.switch.local')}
              onClick={event => {
                event.stopPropagation()
                onSwitchRemoteToLocal?.(group)
              }}
            >
              <SwitchLocalGlyph />
            </button>
          )}
      </div>
    </div>
  )
}

export function CustomWorkspacePathRow({
  t,
  listboxId,
  actionId,
  optionIndex,
  isActive,
  candidate,
  onHoverIndex,
  onSelect,
}: {
  readonly t: Copy
  readonly listboxId: string
  readonly actionId: string
  readonly optionIndex: number
  readonly isActive: boolean
  readonly candidate: CustomLocalPathCandidate
  readonly onHoverIndex: (index: number) => void
  readonly onSelect: (resolvedPath: string) => void
}) {
  const usePathLabel = `${t('workspace.picker.use.path')}: ${candidate.displayPath}`
  return (
    <button
      id={optionIndex >= 0 ? `${listboxId}-opt-${optionIndex}` : undefined}
      type='button'
      role='option'
      aria-selected={false}
      aria-label={`${t('workspace.custom.input')}: ${candidate.displayPath}`}
      className='cx-workspace-option cx-workspace-custom-option'
      data-option-id={actionId}
      data-option-index={optionIndex}
      data-custom-path='true'
      data-active={isActive ? 'true' : undefined}
      title={candidate.resolvedPath}
      onMouseEnter={() => onHoverIndex(optionIndex)}
      onClick={() => onSelect(candidate.resolvedPath)}
    >
      <span className='cx-workspace-option-leading' aria-hidden='true'>
        <UsePathIcon />
      </span>
      <span
        className='cx-workspace-option-name'
        data-has-sub={candidate.resolvedPath !== candidate.displayPath ? 'true' : undefined}
      >
        {usePathLabel}
      </span>
      {candidate.resolvedPath !== candidate.displayPath && (
        <span className='cx-workspace-option-sub'>{candidate.resolvedPath}</span>
      )}
    </button>
  )
}

export function SshWorkspaceTabContent({
  t,
  listboxId,
  workspace,
  matchedTarget,
  sshOptions,
  showDisconnectedSshRow,
  showNone,
  hasQuery,
  activeIndex,
  indexByActionId,
  onHoverIndex,
  onSelectPairedSshOption,
}: {
  readonly t: Copy
  readonly listboxId: string
  readonly workspace: ResolvedCreateWorkspace
  readonly matchedTarget?: RuntimeTarget
  readonly sshOptions: readonly PairedSshWorkspaceOption[]
  readonly showDisconnectedSshRow: boolean
  readonly showNone: boolean
  readonly hasQuery: boolean
  readonly activeIndex: number
  readonly indexByActionId: ReadonlyMap<string, number>
  readonly onHoverIndex: (index: number) => void
  readonly onSelectPairedSshOption: (option: PairedSshWorkspaceOption) => void
}) {
  return (
    <>
      {showDisconnectedSshRow && (
        <div
          className='cx-workspace-option'
          data-selected='true'
          role='status'
          title={t('workspace.ssh.disconnected')}
        >
          <span className='cx-workspace-option-leading' aria-hidden='true'>
            <SshWorkspaceIcon />
          </span>
          <span className='cx-workspace-option-name' data-has-sub='true'>
            {workspaceDisplayName(workspace.cwd) || t('workspace.ssh.disconnected.badge')}
          </span>
          <span className='cx-workspace-option-sub'>{workspace.cwd}</span>
          <span className='cx-workspace-option-trailing'>
            <span className='cx-workspace-status-dot' data-status='disconnected' />
            <span className='cx-workspace-status-tag'>{t('workspace.picker.status.disconnected')}</span>
          </span>
        </div>
      )}

      {sshOptions.map(option => {
        const idx = indexByActionId.get(option.id) ?? -1
        const isSelected = workspace.kind === 'ssh'
          && matchedTarget?.model.hostId === option.hostId
          && workspace.cwd === option.cwd
        const isActive = idx >= 0 && idx === activeIndex
        const metaLabel = formatSshOptionMeta(option)
        const sshSubLabel = metaLabel ? `${metaLabel} · ${option.cwd}` : option.cwd
        return (
          <button
            key={option.id}
            id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
            type='button'
            role='option'
            aria-selected={isSelected}
            className='cx-workspace-option'
            data-option-id={option.id}
            data-option-index={idx}
            data-selected={isSelected ? 'true' : undefined}
            data-active={isActive ? 'true' : undefined}
            title={`${option.runtimeLabel}${metaLabel ? ` · ${metaLabel}` : ''} — ${option.cwd}`}
            onMouseEnter={() => onHoverIndex(idx)}
            onClick={() => onSelectPairedSshOption(option)}
          >
            <span className='cx-workspace-option-leading' aria-hidden='true'>
              <SshWorkspaceIcon />
            </span>
            <span className='cx-workspace-option-name' data-has-sub='true'>
              {option.name}
            </span>
            <span className='cx-workspace-option-sub'>{sshSubLabel}</span>
            <span className='cx-workspace-option-trailing'>
              <span
                className='cx-workspace-status-dot'
                data-status='connected'
                title={t('workspace.picker.status.connected')}
              />
              {isSelected && <SelectedCheck />}
            </span>
          </button>
        )
      })}

      {sshOptions.length === 0 && !showDisconnectedSshRow && (!hasQuery
        ? <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.ssh.empty')}</p>
        : !showNone && <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.search.empty')}</p>)}
    </>
  )
}

export function CloudWorkspaceTabContent({
  t,
  listboxId,
  workspace,
  meshDeviceGroups = [],
  cloudOptions,
  activeCloudOption,
  activeLocation,
  canUseLocalWorkspace,
  openFlyoutGroupId,
  showNone,
  hasQuery,
  activeIndex,
  indexByActionId,
  onHoverIndex,
  onSelectCloudOption,
  onSelectLocalDirectory,
  onSelectMeshWorkspace,
  onToggleFlyout,
  onSwitchRemoteToLocal,
}: {
  readonly t: Copy
  readonly listboxId: string
  readonly workspace: ResolvedCreateWorkspace
  readonly meshDeviceGroups?: readonly MeshDeviceCloudGroup[]
  readonly cloudOptions: readonly CloudWorkspaceOption[]
  readonly activeCloudOption?: CloudWorkspaceOption
  readonly activeLocation?: {
    readonly kind: 'local' | 'mesh'
    readonly nodeId?: string
    readonly cwd: string
  }
  readonly canUseLocalWorkspace: boolean
  readonly openFlyoutGroupId?: string
  readonly showNone: boolean
  readonly hasQuery: boolean
  readonly activeIndex: number
  readonly indexByActionId: ReadonlyMap<string, number>
  readonly onHoverIndex: (index: number) => void
  readonly onSelectCloudOption?: (option: CloudWorkspaceOption) => void
  readonly onSelectLocalDirectory: (path: string) => void
  readonly onSelectMeshWorkspace?: (peer: MeshPeerDescriptor, cwd: string) => void
  readonly onToggleFlyout: (groupId: string, anchorRow: HTMLElement) => void
  readonly onSwitchRemoteToLocal?: (group: MergedWorkspaceGroup) => void
}) {
  const hasMeshDevices = meshDeviceGroups.length > 0
  const hasCloudOptions = cloudOptions.length > 0

  const renderCloudOptionRow = (option: CloudWorkspaceOption) => {
    const idx = indexByActionId.get(option.id) ?? -1
    const isSelected = activeCloudOption?.id === option.id
    const isActive = idx >= 0 && idx === activeIndex
    const subLabel = option.environment && option.cwd
      ? `${option.environment} · ${option.cwd}`
      : (option.cwd ?? option.environment ?? option.serviceLabels.join(' · '))
    return (
      <button
        key={option.id}
        id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
        type='button'
        role='option'
        aria-selected={isSelected}
        className='cx-workspace-option'
        data-option-id={option.id}
        data-option-index={idx}
        data-selected={isSelected ? 'true' : undefined}
        data-active={isActive ? 'true' : undefined}
        title={`${option.name}${subLabel ? ` — ${subLabel}` : ''}`}
        onMouseEnter={() => onHoverIndex(idx)}
        onClick={() => onSelectCloudOption?.(option)}
      >
        <span className='cx-workspace-option-leading' aria-hidden='true'>
          <CloudWorkspaceIcon />
        </span>
        <span
          className='cx-workspace-option-name'
          data-has-sub={subLabel ? 'true' : undefined}
        >
          {option.name}
        </span>
        {subLabel && <span className='cx-workspace-option-sub'>{subLabel}</span>}
        <span className='cx-workspace-option-trailing'>
          <span
            className='cx-workspace-status-dot'
            data-status={option.connected ? 'connected' : 'disconnected'}
            title={t(
              option.connected
                ? 'workspace.picker.status.connected'
                : 'workspace.picker.status.disconnected',
            )}
          />
          {isSelected && <SelectedCheck />}
        </span>
      </button>
    )
  }

  return (
    <>
      {meshDeviceGroups.map(device => {
        const { peer, groups, showNoneAction, customPath } = device
        const noneActionId = `mesh-none:${peer.nodeId}`
        const noneIdx = indexByActionId.get(noneActionId) ?? -1
        const isNoneActive = noneIdx >= 0 && noneIdx === activeIndex
        const isNoneSelected = !activeCloudOption
          && workspace.kind === 'mesh'
          && workspace.nodeId === peer.nodeId
          && !workspace.cwd.trim()
        const showHeaderNoneAction = showNoneAction && groups.length > 0
        const showCompactNoneRow = showNoneAction && groups.length === 0
        const noneTooltip = peer.available
          ? `${peer.displayName} · ${t('workspace.picker.none.desc')}`
          : t('workspace.picker.mesh.offline', { node: peer.displayName })
        const customActionId = customPath ? `custom-mesh:${peer.nodeId}:${customPath.resolvedPath}` : undefined
        const customIdx = customActionId ? (indexByActionId.get(customActionId) ?? -1) : -1

        return (
          <div
            key={peer.nodeId}
            className='cx-workspace-cloud-group'
            role='group'
            aria-label={peer.displayName}
            data-mesh-device-group={peer.nodeId}
            data-mesh-status={peer.status}
            data-mesh-offline={!peer.available ? 'true' : undefined}
          >
            <div className='cx-workspace-device-header' title={formatMeshPeerTooltip(peer, t)}>
              <span className='cx-workspace-device-identity'>
                <span
                  className='cx-workspace-device-dot'
                  data-status={peer.available ? 'online' : 'offline'}
                  aria-hidden='true'
                />
                <span className='cx-workspace-device-name'>{peer.displayName}</span>
                {!peer.available && (
                  <span className='cx-workspace-device-offline-tag'>
                    {t('mesh.node.status.offline')}
                  </span>
                )}
              </span>

              {showHeaderNoneAction && (
                <button
                  id={noneIdx >= 0 ? `${listboxId}-opt-${noneIdx}` : undefined}
                  type='button'
                  role='option'
                  aria-selected={isNoneSelected}
                  disabled={!peer.available}
                  className='cx-workspace-device-none-action'
                  data-option-id={noneActionId}
                  data-option-index={noneIdx}
                  data-mesh-none={peer.nodeId}
                  data-selected={isNoneSelected ? 'true' : undefined}
                  data-active={isNoneActive ? 'true' : undefined}
                  title={noneTooltip}
                  onMouseEnter={() => {
                    if (noneIdx >= 0) onHoverIndex(noneIdx)
                  }}
                  onClick={() => {
                    if (peer.available) onSelectMeshWorkspace?.(peer, '')
                  }}
                >
                  <span>{t('workspace.picker.none')}</span>
                  {isNoneSelected && <SelectedCheck />}
                </button>
              )}
            </div>

            {groups.map(group => {
              const idx = indexByActionId.get(group.id) ?? -1
              return (
                <MergedWorkspaceGroupRow
                  key={group.id}
                  t={t}
                  group={group}
                  mode={{ kind: 'mesh', peer }}
                  listboxId={listboxId}
                  optionIndex={idx}
                  isActive={idx >= 0 && idx === activeIndex}
                  activeLocation={activeLocation}
                  canUseLocalWorkspace={canUseLocalWorkspace}
                  isFlyoutOpen={openFlyoutGroupId === group.id}
                  onHoverIndex={onHoverIndex}
                  onSelectLocalDirectory={onSelectLocalDirectory}
                  onSelectMeshWorkspace={onSelectMeshWorkspace}
                  onToggleFlyout={onToggleFlyout}
                  onSwitchRemoteToLocal={onSwitchRemoteToLocal}
                />
              )
            })}

            {showCompactNoneRow && (
              <button
                id={noneIdx >= 0 ? `${listboxId}-opt-${noneIdx}` : undefined}
                type='button'
                role='option'
                aria-selected={isNoneSelected}
                disabled={!peer.available}
                className='cx-workspace-option cx-workspace-none-option cx-workspace-device-none-row'
                data-option-id={noneActionId}
                data-option-index={noneIdx}
                data-mesh-none={peer.nodeId}
                data-selected={isNoneSelected ? 'true' : undefined}
                data-active={isNoneActive ? 'true' : undefined}
                title={noneTooltip}
                onMouseEnter={() => {
                  if (noneIdx >= 0) onHoverIndex(noneIdx)
                }}
                onClick={() => {
                  if (peer.available) onSelectMeshWorkspace?.(peer, '')
                }}
              >
                <span className='cx-workspace-option-leading' aria-hidden='true'>
                  <NoWorkspaceIcon />
                </span>
                <span className='cx-workspace-option-name'>{t('workspace.picker.none')}</span>
                {isNoneSelected && (
                  <span className='cx-workspace-option-trailing'>
                    <SelectedCheck />
                  </span>
                )}
              </button>
            )}

            {customPath && customActionId && peer.available && (
              <CustomWorkspacePathRow
                t={t}
                listboxId={listboxId}
                actionId={customActionId}
                optionIndex={customIdx}
                isActive={customIdx >= 0 && customIdx === activeIndex}
                candidate={customPath}
                onHoverIndex={onHoverIndex}
                onSelect={resolved => onSelectMeshWorkspace?.(peer, resolved)}
              />
            )}
          </div>
        )
      })}

      {hasCloudOptions && (hasMeshDevices
        ? (
          <div
            className='cx-workspace-cloud-group'
            role='group'
            aria-label={t('workspace.picker.cloud.section')}
            data-cloud-section='managed'
          >
            <div className='cx-workspace-device-header'>
              <span className='cx-workspace-device-identity'>
                <CloudWorkspaceIcon className='cx-workspace-device-section-icon' />
                <span className='cx-workspace-device-name'>{t('workspace.picker.cloud.section')}</span>
              </span>
            </div>
            {cloudOptions.map(renderCloudOptionRow)}
          </div>
        )
        : cloudOptions.map(renderCloudOptionRow))}

      {!hasMeshDevices && !hasCloudOptions && (!hasQuery
        ? <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.cloud.empty')}</p>
        : !showNone && <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.search.empty')}</p>)}
    </>
  )
}
