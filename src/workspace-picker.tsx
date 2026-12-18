import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { formatMeshPeerTooltip, type MeshPeerDescriptor } from './mesh-peer-meta.js'
import {
  type PairedSshWorkspaceOption,
  type ResolvedCreateWorkspace,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'
import type { WorkspaceGitMeta } from './workspace-git-client.js'
import {
  ClearGlyph,
  CloudWorkspaceIcon,
  LocalFolderIcon,
  MeshNodeWorkspaceIcon,
  NoWorkspaceIcon,
  SearchGlyph,
  SshWorkspaceIcon,
} from './workspace-picker-icons.js'
import {
  type CloudWorkspaceOption,
  filterWorkspacePickerItems,
  type MergedWorkspaceGroup,
  meshCategoryNodeId,
  meshCategoryTabId,
  type WorkspaceCategoryTab,
  type WorkspaceCheckoutVariant,
  type WorkspacePickerActionItem,
} from './workspace-picker-model.js'
import {
  CloudWorkspaceTabContent,
  CustomWorkspacePathRow,
  MergedWorkspaceGroupRow,
  SshWorkspaceTabContent,
} from './workspace-picker-rows.js'
import { WorkspaceVariantFlyout } from './workspace-variant-flyout.js'
import './workspace-picker.css'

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

function resolveInitialCategory(
  workspace: ResolvedCreateWorkspace,
  activeCloudOption: CloudWorkspaceOption | undefined,
  meshPeers: readonly MeshPeerDescriptor[],
): WorkspaceCategoryTab {
  if (activeCloudOption) return 'cloud'
  if (workspace.kind === 'mesh') {
    const known = meshPeers.some(p => p.nodeId === workspace.nodeId)
    if (known) return meshCategoryTabId(workspace.nodeId)
  }
  if (workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote') return 'ssh'
  return 'local'
}

export type WorkspacePickerProps = {
  readonly t: Copy
  readonly open: boolean
  readonly busy: boolean
  readonly cwd: string
  readonly workspace: ResolvedCreateWorkspace
  readonly matchedTarget?: RuntimeTarget
  readonly canUseLocalWorkspace: boolean
  readonly cloudOptions?: readonly CloudWorkspaceOption[]
  readonly localDirectoryOptions: readonly string[]
  readonly pairedSshOptions: readonly PairedSshWorkspaceOption[]
  readonly meshPeers?: readonly MeshPeerDescriptor[]
  readonly activeMeshPeer?: MeshPeerDescriptor
  readonly meshWorkspacesByNode?: Readonly<Record<string, readonly string[]>>
  readonly gitMetaByKey?: ReadonlyMap<string, WorkspaceGitMeta>
  readonly inlineNotice?: string
  readonly onDismissInlineNotice?: () => void
  readonly customPathDraft?: string
  readonly onCustomPathDraftChange?: (value: string) => void
  readonly workspaceBtnRef: RefObject<HTMLButtonElement | null>
  readonly customPathInputRef?: RefObject<HTMLInputElement | null>
  readonly onOpenWorkspacePicker: () => void
  readonly onClose: (restoreFocus: boolean) => void
  readonly onClearWorkspace?: () => void
  readonly onSelectCloudOption?: (option: CloudWorkspaceOption) => void
  readonly onSelectLocalDirectory: (path: string) => void
  readonly onSelectPairedSshOption: (option: PairedSshWorkspaceOption) => void
  readonly onSelectMeshWorkspace?: (peer: MeshPeerDescriptor, cwd: string) => void
  readonly onSwitchRemoteToLocal?: (group: MergedWorkspaceGroup) => void
}

type OpenVariantFlyout = {
  readonly groupId: string
  readonly anchorRow: HTMLElement
}

export function WorkspacePicker({
  t,
  open,
  busy,
  cwd,
  workspace,
  matchedTarget,
  canUseLocalWorkspace,
  cloudOptions = [],
  localDirectoryOptions,
  pairedSshOptions,
  meshPeers = [],
  activeMeshPeer,
  meshWorkspacesByNode = {},
  gitMetaByKey,
  inlineNotice,
  onDismissInlineNotice,
  workspaceBtnRef,
  onOpenWorkspacePicker,
  onClose,
  onClearWorkspace,
  onSelectCloudOption,
  onSelectLocalDirectory,
  onSelectPairedSshOption,
  onSelectMeshWorkspace,
  onSwitchRemoteToLocal,
}: WorkspacePickerProps) {
  const activeCloudOption = useMemo(
    () => cloudOptions.find(opt => matchedTarget && opt.hostId === matchedTarget.model.hostId),
    [cloudOptions, matchedTarget],
  )
  const isMeshSelected = !activeCloudOption && workspace.kind === 'mesh'
  const activeMeshPeerDescriptor = isMeshSelected
    ? (activeMeshPeer ?? meshPeers.find(p => p.nodeId === workspace.nodeId))
    : undefined
  const isNoWorkspace = !activeCloudOption
    && ((workspace.kind === 'local' && !cwd.trim()) || (workspace.kind === 'mesh' && !workspace.cwd.trim()))

  const initialCategory = resolveInitialCategory(workspace, activeCloudOption, meshPeers)
  const initialCategoryRef = useRef(initialCategory)
  initialCategoryRef.current = initialCategory

  const [searchQuery, setSearchQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<WorkspaceCategoryTab>(() => initialCategory)
  const [activeIndex, setActiveIndex] = useState<number>(-1)
  const [openFlyout, setOpenFlyout] = useState<OpenVariantFlyout | null>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  useEffect(() => {
    if (!open) {
      setSearchQuery('')
      setActiveCategory(initialCategoryRef.current)
      setActiveIndex(-1)
      setOpenFlyout(null)
      return
    }
    setActiveCategory(initialCategoryRef.current)
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [open])

  useEffect(() => {
    setOpenFlyout(null)
  }, [activeCategory, searchQuery])

  const activeLocation = useMemo<
    { readonly kind: 'local' | 'mesh'; readonly nodeId?: string; readonly cwd: string } | undefined
  >(() => {
    if (activeCloudOption) return undefined
    if (workspace.kind === 'mesh') return { kind: 'mesh', nodeId: workspace.nodeId, cwd: workspace.cwd }
    if (workspace.kind === 'local') return { kind: 'local', cwd: cwd.trim() }
    return undefined
  }, [activeCloudOption, workspace, cwd])

  const filtered = useMemo(
    () =>
      filterWorkspacePickerItems({
        query: searchQuery,
        category: activeCategory,
        cloudOptions,
        sshOptions: pairedSshOptions,
        localDirectories: localDirectoryOptions,
        canUseLocalWorkspace,
        currentCwd: cwd,
        meshPeers,
        meshWorkspacesByNode,
        gitMetaByKey,
        localLabel: t('workspace.picker.tab.local'),
        activeLocation,
      }),
    [
      searchQuery,
      activeCategory,
      cloudOptions,
      pairedSshOptions,
      localDirectoryOptions,
      canUseLocalWorkspace,
      cwd,
      meshPeers,
      meshWorkspacesByNode,
      gitMetaByKey,
      t,
      activeLocation,
    ],
  )

  useEffect(() => {
    if (!open) return
    if (filtered.flatNavigable.length === 0) {
      setActiveIndex(-1)
      return
    }
    setActiveIndex(current => {
      if (filtered.hasQuery) return 0
      if (current >= 0 && current < filtered.flatNavigable.length) return current
      return -1
    })
  }, [open, filtered.flatNavigable.length, filtered.hasQuery])

  const indexByActionId = useMemo(() => {
    const map = new Map<string, number>()
    filtered.flatNavigable.forEach((item, index) => map.set(item.id, index))
    return map
  }, [filtered.flatNavigable])

  const activeMeshTabNodeId = meshCategoryNodeId(activeCategory)
  const activeMeshTabPeer = activeMeshTabNodeId
    ? meshPeers.find(peer => peer.nodeId === activeMeshTabNodeId)
    : undefined

  const handleSelectNoWorkspace = () => {
    setOpenFlyout(null)
    if (activeMeshTabPeer) {
      if (!activeMeshTabPeer.available) return
      onSelectMeshWorkspace?.(activeMeshTabPeer, '')
      return
    }
    onClearWorkspace?.()
  }

  const handleSelectVariant = (variant: WorkspaceCheckoutVariant) => {
    setOpenFlyout(null)
    if (variant.locationKind === 'local') {
      onSelectLocalDirectory(variant.path)
      return
    }
    if (variant.nodeId) {
      const peer = meshPeers.find(p => p.nodeId === variant.nodeId)
      if (peer && peer.available) onSelectMeshWorkspace?.(peer, variant.path)
    }
  }

  const activateItem = (item: WorkspacePickerActionItem) => {
    setOpenFlyout(null)
    if (item.kind === 'none') {
      handleSelectNoWorkspace()
      return
    }
    if (item.kind === 'custom-local') {
      onSelectLocalDirectory(item.resolvedPath)
      return
    }
    if (item.kind === 'mesh') {
      const peer = meshPeers.find(p => p.nodeId === item.nodeId)
      if (peer && peer.available) onSelectMeshWorkspace?.(peer, item.path)
      return
    }
    if (item.kind === 'custom-mesh') {
      const peer = meshPeers.find(p => p.nodeId === item.nodeId)
      if (peer && peer.available) onSelectMeshWorkspace?.(peer, item.resolvedPath)
      return
    }
    if (item.kind === 'cloud') {
      onSelectCloudOption?.(item.option)
      return
    }
    if (item.kind === 'ssh') {
      onSelectPairedSshOption(item.option)
      return
    }
    onSelectLocalDirectory(item.path)
  }

  const moveActive = (nextIndex: number) => {
    const count = filtered.flatNavigable.length
    if (count === 0) return
    const wrapped = ((nextIndex % count) + count) % count
    setActiveIndex(wrapped)
    requestAnimationFrame(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-option-index="${wrapped}"]`)
      el?.scrollIntoView({ block: 'nearest' })
    })
  }

  const railTabs: readonly {
    readonly id: WorkspaceCategoryTab
    readonly label: string
    readonly tooltip: string
    readonly icon: ReactElement
    readonly peer?: MeshPeerDescriptor
  }[] = [
    {
      id: 'local',
      label: t('workspace.picker.tab.local'),
      tooltip: t('workspace.picker.tab.local'),
      icon: <LocalFolderIcon className='cx-workspace-rail-icon' />,
    },
    {
      id: 'ssh',
      label: t('workspace.picker.tab.ssh'),
      tooltip: t('workspace.picker.tab.ssh'),
      icon: <SshWorkspaceIcon className='cx-workspace-rail-icon' />,
    },
    {
      id: 'cloud',
      label: t('workspace.picker.tab.cloud'),
      tooltip: t('workspace.picker.tab.cloud'),
      icon: <CloudWorkspaceIcon className='cx-workspace-rail-icon' />,
    },
    ...meshPeers.map(peer => ({
      id: meshCategoryTabId(peer.nodeId),
      label: peer.displayName,
      tooltip: formatMeshPeerTooltip(peer, t),
      icon: <MeshNodeWorkspaceIcon className='cx-workspace-rail-icon' />,
      peer,
    })),
  ]

  const stepCategory = (delta: number, focusTabButton: boolean) => {
    const tabIds = railTabs.map(tab => tab.id)
    const currentIdx = tabIds.indexOf(activeCategory)
    const nextIdx = (currentIdx + delta + tabIds.length) % tabIds.length
    const nextTab = tabIds[nextIdx] ?? 'local'
    setActiveCategory(nextTab)
    setActiveIndex(-1)
    setOpenFlyout(null)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
    if (focusTabButton) {
      requestAnimationFrame(() => {
        railRef.current?.querySelector<HTMLButtonElement>(`[data-category="${nextTab}"]`)?.focus({
          preventScroll: true,
        })
      })
    }
  }

  const workspaceTriggerName = activeCloudOption
    ? activeCloudOption.name
    : workspace.kind === 'mesh'
    ? (workspace.cwd ? workspaceDisplayName(workspace.cwd) : t('workspace.picker.none'))
    : workspace.kind === 'ssh'
    ? workspaceDisplayName(workspace.cwd)
    : workspace.kind === 'disconnected-remote'
    ? (workspaceDisplayName(workspace.cwd) || t('workspace.ssh.disconnected.badge'))
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.badge')
    : (cwd.trim() ? workspaceDisplayName(cwd) : t('workspace.picker.none'))

  const workspaceTriggerPath = activeCloudOption
    ? (activeCloudOption.cwd ?? activeCloudOption.environment ?? activeCloudOption.name)
    : workspace.kind === 'mesh'
    ? (workspace.cwd || (activeMeshPeerDescriptor?.displayName ?? workspace.nodeId))
    : workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote'
    ? workspace.cwd
    : workspace.kind === 'local' && cwd.trim()
    ? cwd.trim()
    : ''

  const workspaceKindLabel = activeCloudOption
    ? t('workspace.picker.tab.cloud')
    : workspace.kind === 'mesh'
    ? (activeMeshPeerDescriptor?.displayName ?? workspace.nodeId)
    : isNoWorkspace
    ? t('workspace.picker.none')
    : workspace.kind === 'ssh'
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

  const workspaceTriggerAria = activeCloudOption
    ? `${t('directory')}: ${t('workspace.picker.tab.cloud')} · ${activeCloudOption.name}`
    : workspace.kind === 'mesh'
    ? `${t('directory')}: ${activeMeshPeerDescriptor?.displayName ?? workspace.nodeId} · ${
      workspace.cwd || t('workspace.picker.none')
    }`
    : workspace.kind === 'ssh'
    ? `${t('workspace.ssh.directory')}: ${workspace.cwd}`
    : workspace.kind === 'disconnected-remote'
    ? `${t('workspace.ssh.disconnected')}: ${workspace.cwd}`
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.invalid')
    : workspaceTriggerPath
    ? `${t('directory')}: ${workspaceTriggerPath}`
    : `${t('directory')}: ${t('workspace.picker.none')}`

  const searchPlaceholder = activeMeshTabPeer
    ? t('workspace.picker.search.mesh', { node: activeMeshTabPeer.displayName })
    : activeCategory === 'ssh'
    ? t('workspace.picker.search.ssh')
    : activeCategory === 'cloud'
    ? t('workspace.picker.search.cloud')
    : t('workspace.picker.search.local')

  const showDisconnectedSshRow = activeCategory === 'ssh'
    && workspace.kind === 'disconnected-remote'
    && (!filtered.hasQuery || workspace.cwd.toLowerCase().includes(searchQuery.trim().toLowerCase()))

  const activeItem = activeIndex >= 0 ? filtered.flatNavigable[activeIndex] : undefined
  const activeDescendantId = activeItem ? `${listboxId}-opt-${activeIndex}` : undefined
  const customActionId = filtered.customLocalPath
    ? `custom-local:${filtered.customLocalPath.resolvedPath}`
    : undefined
  const customMeshActionId = activeMeshTabNodeId && filtered.customMeshPath
    ? `custom-mesh:${activeMeshTabNodeId}:${filtered.customMeshPath.resolvedPath}`
    : undefined

  const isNoneSelectedInActiveTab = activeMeshTabPeer
    ? (workspace.kind === 'mesh' && workspace.nodeId === activeMeshTabPeer.nodeId && !workspace.cwd.trim())
    : (activeCategory === 'local' ? isNoWorkspace : isNoWorkspace && workspace.kind === 'local')

  const hasListContentBelowNone = activeMeshTabPeer
    ? (!activeMeshTabPeer.available || filtered.meshGroups.length > 0 || Boolean(filtered.customMeshPath)
      || !filtered.hasQuery)
    : activeCategory === 'local'
    ? (!canUseLocalWorkspace || filtered.localGroups.length > 0 || Boolean(filtered.customLocalPath)
      || !filtered.hasQuery)
    : activeCategory === 'ssh'
    ? (showDisconnectedSshRow || filtered.ssh.length > 0 || !filtered.hasQuery)
    : (filtered.cloud.length > 0 || !filtered.hasQuery)

  const handlePickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const isSearchInput = target === searchInputRef.current
    const isRailTab = target.getAttribute('role') === 'tab'

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (openFlyout) {
        setOpenFlyout(null)
        return
      }
      if (isSearchInput && searchQuery.length > 0) {
        setSearchQuery('')
        return
      }
      onClose(true)
      return
    }

    if (isRailTab) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault()
        stepCategory(1, true)
        return
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault()
        stepCategory(-1, true)
        return
      }
    }

    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && (!isSearchInput || searchQuery.length === 0)) {
      event.preventDefault()
      stepCategory(event.key === 'ArrowRight' ? 1 : -1, false)
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveActive(activeIndex < 0 ? 0 : activeIndex + 1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(activeIndex <= 0 ? filtered.flatNavigable.length - 1 : activeIndex - 1)
      return
    }
    if (event.key === 'Home' && !isSearchInput) {
      event.preventDefault()
      moveActive(0)
      return
    }
    if (event.key === 'End' && !isSearchInput) {
      event.preventDefault()
      moveActive(filtered.flatNavigable.length - 1)
      return
    }
    if (event.key === 'Enter' && isSearchInput && !event.nativeEvent.isComposing) {
      const targetItem = activeItem ?? (filtered.hasQuery ? filtered.flatNavigable[0] : undefined)
      if (targetItem) {
        event.preventDefault()
        activateItem(targetItem)
      }
      return
    }
    if (target.tagName !== 'INPUT') {
      handleListboxKeyDown(event)
    }
  }

  const hasSelectionOnTrigger = !isNoWorkspace || isMeshSelected
  const showClearButton = hasSelectionOnTrigger && !busy && Boolean(onClearWorkspace)

  const openFlyoutGroup = useMemo(() => {
    if (!openFlyout) return undefined
    const pool = activeMeshTabPeer ? filtered.meshGroups : filtered.localGroups
    return pool.find(group => group.id === openFlyout.groupId)
  }, [openFlyout, activeMeshTabPeer, filtered.meshGroups, filtered.localGroups])

  const toggleFlyout = (groupId: string, anchorRow: HTMLElement) => {
    setOpenFlyout(cur => (cur?.groupId === groupId ? null : { groupId, anchorRow }))
  }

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
        <span
          className='cx-workspace-control'
          data-has-selection={hasSelectionOnTrigger ? 'true' : undefined}
          data-has-clear={showClearButton ? 'true' : undefined}
          data-expanded={open ? 'true' : undefined}
          data-disabled={busy ? 'true' : undefined}
        >
          <button
            ref={workspaceBtnRef}
            type='button'
            className='cx-workspace-trigger'
            data-workspace-kind={activeCloudOption ? 'cloud' : workspace.kind}
            data-mesh-node={workspace.kind === 'mesh' ? workspace.nodeId : undefined}
            data-empty={isNoWorkspace && !isMeshSelected ? 'true' : undefined}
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
              {activeCloudOption
                ? <CloudWorkspaceIcon className='cx-workspace-trigger-svg' />
                : isMeshSelected
                ? <MeshNodeWorkspaceIcon className='cx-workspace-trigger-svg' />
                : isNoWorkspace
                ? <NoWorkspaceIcon className='cx-workspace-trigger-svg' />
                : <Icon name={workspaceIconName} className='cx-cwd-icon' aria-hidden='true' />}
            </span>
            {isMeshSelected && (
              <span
                className='cx-workspace-peer-chip'
                data-mesh-status={activeMeshPeerDescriptor?.status ?? 'online'}
                data-mesh-offline={activeMeshPeerDescriptor && !activeMeshPeerDescriptor.available ? 'true' : undefined}
              >
                <span className='cx-workspace-peer-dot' aria-hidden='true' />
                <span className='cx-workspace-peer-name'>
                  {activeMeshPeerDescriptor?.displayName ?? workspace.nodeId}
                </span>
              </span>
            )}
            <span className='cx-workspace-name'>{workspaceTriggerName}</span>
          </button>
          {showClearButton && onClearWorkspace && (
            <button
              type='button'
              className='cx-workspace-clear-btn'
              aria-label={t('workspace.picker.clear')}
              title={t('workspace.picker.clear')}
              onClick={event => {
                event.stopPropagation()
                onClearWorkspace()
              }}
            >
              <ClearGlyph />
            </button>
          )}
        </span>
      }
      content={
        <div ref={pickerRef} className='cx-workspace-picker' onKeyDown={handlePickerKeyDown}>
          <div className='cx-workspace-main'>
            <div
              ref={railRef}
              className='cx-workspace-rail'
              role='tablist'
              aria-orientation='vertical'
              aria-label={t('workspace.picker.categories')}
            >
              {railTabs.map((tab, tabIndex) => {
                const selected = activeCategory === tab.id
                const showDividerBefore = Boolean(tab.peer) && !railTabs[tabIndex - 1]?.peer
                return (
                  <div key={tab.id} className='cx-workspace-rail-slot'>
                    {showDividerBefore && <div className='cx-workspace-rail-divider' role='separator' />}
                    <button
                      type='button'
                      role='tab'
                      aria-selected={selected}
                      aria-label={tab.label}
                      title={tab.tooltip}
                      className='cx-workspace-rail-tab'
                      data-category={tab.id}
                      data-mesh-peer={tab.peer ? tab.peer.nodeId : undefined}
                      data-mesh-status={tab.peer?.status}
                      onClick={() => {
                        setActiveCategory(tab.id)
                        setActiveIndex(-1)
                        setOpenFlyout(null)
                        if (scrollRef.current) scrollRef.current.scrollTop = 0
                        searchInputRef.current?.focus({ preventScroll: true })
                      }}
                    >
                      {tab.icon}
                      {tab.peer && (
                        <span
                          className='cx-workspace-rail-dot'
                          data-status={tab.peer.available ? 'online' : 'offline'}
                          aria-hidden='true'
                        />
                      )}
                    </button>
                  </div>
                )
              })}
            </div>

            <div
              ref={scrollRef}
              id={listboxId}
              className='cx-workspace-scroll'
              role='listbox'
              aria-label={t('workspace.choose')}
              data-active-category={activeCategory}
            >
              {filtered.showNone && (!activeMeshTabPeer || activeMeshTabPeer.available) && (() => {
                const idx = indexByActionId.get('workspace:none') ?? -1
                const isActive = idx >= 0 && idx === activeIndex
                return (
                  <button
                    id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                    type='button'
                    role='option'
                    aria-selected={isNoneSelectedInActiveTab}
                    className='cx-workspace-option cx-workspace-none-option'
                    data-option-id='workspace:none'
                    data-option-index={idx}
                    data-selected={isNoneSelectedInActiveTab ? 'true' : undefined}
                    data-active={isActive ? 'true' : undefined}
                    title={t('workspace.picker.none.desc')}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={handleSelectNoWorkspace}
                  >
                    <span className='cx-workspace-option-leading' aria-hidden='true'>
                      <NoWorkspaceIcon />
                    </span>
                    <span className='cx-workspace-option-name'>{t('workspace.picker.none')}</span>
                    {isNoneSelectedInActiveTab && (
                      <span className='cx-workspace-option-trailing'>
                        <SelectedCheck />
                      </span>
                    )}
                  </button>
                )
              })()}

              {filtered.showNone && (!activeMeshTabPeer || activeMeshTabPeer.available) && hasListContentBelowNone && (
                <div className='cx-workspace-divider' role='separator' />
              )}

              {activeCategory === 'local' && (
                canUseLocalWorkspace
                  ? (
                    <>
                      {filtered.localGroups.map(group => {
                        const idx = indexByActionId.get(group.id) ?? -1
                        return (
                          <MergedWorkspaceGroupRow
                            key={group.id}
                            t={t}
                            group={group}
                            mode={{ kind: 'local' }}
                            listboxId={listboxId}
                            optionIndex={idx}
                            isActive={idx >= 0 && idx === activeIndex}
                            activeLocation={activeLocation}
                            canUseLocalWorkspace={canUseLocalWorkspace}
                            isFlyoutOpen={openFlyout?.groupId === group.id}
                            onHoverIndex={setActiveIndex}
                            onSelectLocalDirectory={path => {
                              setOpenFlyout(null)
                              onSelectLocalDirectory(path)
                            }}
                            onToggleFlyout={toggleFlyout}
                            onSwitchRemoteToLocal={onSwitchRemoteToLocal}
                          />
                        )
                      })}

                      {filtered.customLocalPath && customActionId && (() => {
                        const idx = indexByActionId.get(customActionId) ?? -1
                        return (
                          <CustomWorkspacePathRow
                            t={t}
                            listboxId={listboxId}
                            actionId={customActionId}
                            optionIndex={idx}
                            isActive={idx >= 0 && idx === activeIndex}
                            candidate={filtered.customLocalPath}
                            onHoverIndex={setActiveIndex}
                            onSelect={onSelectLocalDirectory}
                          />
                        )
                      })()}

                      {filtered.localGroups.length === 0 && !filtered.customLocalPath && (!filtered.hasQuery
                        ? (
                          <p className='cx-workspace-empty-state' role='status'>
                            {t('workspace.picker.local.empty')}
                          </p>
                        )
                        : !filtered.showNone && (
                          <p className='cx-workspace-empty-state' role='status'>
                            {t('workspace.picker.search.empty')}
                          </p>
                        ))}
                    </>
                  )
                  : <p className='cx-workspace-empty-state' role='status'>{t('workspace.none')}</p>
              )}

              {activeMeshTabPeer && (
                <>
                  {!activeMeshTabPeer.available && (
                    <p className='cx-workspace-empty-state cx-workspace-mesh-offline-note' role='status'>
                      {t('workspace.picker.mesh.offline', { node: activeMeshTabPeer.displayName })}
                    </p>
                  )}

                  {filtered.meshGroups.map(group => {
                    const idx = indexByActionId.get(group.id) ?? -1
                    return (
                      <MergedWorkspaceGroupRow
                        key={group.id}
                        t={t}
                        group={group}
                        mode={{ kind: 'mesh', peer: activeMeshTabPeer }}
                        listboxId={listboxId}
                        optionIndex={idx}
                        isActive={idx >= 0 && idx === activeIndex}
                        activeLocation={activeLocation}
                        canUseLocalWorkspace={canUseLocalWorkspace}
                        isFlyoutOpen={openFlyout?.groupId === group.id}
                        onHoverIndex={setActiveIndex}
                        onSelectLocalDirectory={path => {
                          setOpenFlyout(null)
                          onSelectLocalDirectory(path)
                        }}
                        onSelectMeshWorkspace={(peer, nextPath) => {
                          setOpenFlyout(null)
                          onSelectMeshWorkspace?.(peer, nextPath)
                        }}
                        onToggleFlyout={toggleFlyout}
                        onSwitchRemoteToLocal={onSwitchRemoteToLocal}
                      />
                    )
                  })}

                  {filtered.customMeshPath && customMeshActionId && activeMeshTabPeer.available && (() => {
                    const idx = indexByActionId.get(customMeshActionId) ?? -1
                    return (
                      <CustomWorkspacePathRow
                        t={t}
                        listboxId={listboxId}
                        actionId={customMeshActionId}
                        optionIndex={idx}
                        isActive={idx >= 0 && idx === activeIndex}
                        candidate={filtered.customMeshPath}
                        onHoverIndex={setActiveIndex}
                        onSelect={resolved => onSelectMeshWorkspace?.(activeMeshTabPeer, resolved)}
                      />
                    )
                  })()}

                  {filtered.meshGroups.length === 0 && !filtered.customMeshPath && activeMeshTabPeer.available
                    && (!filtered.hasQuery
                      ? (
                        <p className='cx-workspace-empty-state' role='status'>
                          {t('workspace.picker.mesh.empty')}
                        </p>
                      )
                      : !filtered.showNone && (
                        <p className='cx-workspace-empty-state' role='status'>
                          {t('workspace.picker.search.empty')}
                        </p>
                      ))}
                </>
              )}

              {activeCategory === 'ssh' && (
                <SshWorkspaceTabContent
                  t={t}
                  listboxId={listboxId}
                  workspace={workspace}
                  matchedTarget={matchedTarget}
                  sshOptions={filtered.ssh}
                  showDisconnectedSshRow={showDisconnectedSshRow}
                  showNone={filtered.showNone}
                  hasQuery={filtered.hasQuery}
                  activeIndex={activeIndex}
                  indexByActionId={indexByActionId}
                  onHoverIndex={setActiveIndex}
                  onSelectPairedSshOption={onSelectPairedSshOption}
                />
              )}

              {activeCategory === 'cloud' && (
                <CloudWorkspaceTabContent
                  t={t}
                  listboxId={listboxId}
                  cloudOptions={filtered.cloud}
                  activeCloudOption={activeCloudOption}
                  showNone={filtered.showNone}
                  hasQuery={filtered.hasQuery}
                  activeIndex={activeIndex}
                  indexByActionId={indexByActionId}
                  onHoverIndex={setActiveIndex}
                  onSelectCloudOption={onSelectCloudOption}
                />
              )}
            </div>
          </div>

          {inlineNotice && (
            <div className='cx-workspace-inline-notice' role='status' data-testid='workspace-picker-inline-notice'>
              <span className='cx-workspace-inline-notice-text'>{inlineNotice}</span>
              {onDismissInlineNotice && (
                <button
                  type='button'
                  className='cx-workspace-inline-notice-close'
                  aria-label={t('cancel')}
                  onClick={onDismissInlineNotice}
                >
                  <ClearGlyph />
                </button>
              )}
            </div>
          )}

          <div
            className='cx-workspace-search'
            onClick={event => {
              if (!(event.target as HTMLElement).closest('button,input')) {
                searchInputRef.current?.focus({ preventScroll: true })
              }
            }}
          >
            <SearchGlyph />
            <input
              ref={searchInputRef}
              type='search'
              autoComplete='off'
              spellCheck={false}
              role='combobox'
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={activeDescendantId}
              aria-label={searchPlaceholder}
              className='cx-workspace-search-input'
              placeholder={searchPlaceholder}
              value={searchQuery}
              onChange={e => setSearchQuery(e.currentTarget.value)}
            />
            <button
              type='button'
              className='cx-workspace-search-clear'
              aria-label={t('search.clear')}
              title={t('search.clear')}
              disabled={searchQuery.length === 0}
              onClick={() => {
                setSearchQuery('')
                searchInputRef.current?.focus({ preventScroll: true })
              }}
            >
              <ClearGlyph />
            </button>
          </div>

          {openFlyout && openFlyoutGroup && (
            <WorkspaceVariantFlyout
              t={t}
              group={openFlyoutGroup}
              activeLocation={activeLocation}
              anchorRow={openFlyout.anchorRow}
              menuContainer={pickerRef.current}
              canUseLocalWorkspace={canUseLocalWorkspace}
              onSelectVariant={handleSelectVariant}
              onSwitchRemoteToLocal={group => {
                setOpenFlyout(null)
                onSwitchRemoteToLocal?.(group)
              }}
              onClose={restoreFocus => {
                const anchor = openFlyout.anchorRow
                setOpenFlyout(null)
                if (restoreFocus) {
                  requestAnimationFrame(() => {
                    anchor.querySelector<HTMLButtonElement>('.cx-workspace-action-expand')?.focus()
                  })
                }
              }}
            />
          )}
        </div>
      }
    />
  )
}
