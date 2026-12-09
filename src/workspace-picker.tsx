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
import { SelectedCheck, TriggerCaret } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  type PairedSshWorkspaceOption,
  type ResolvedCreateWorkspace,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'
import {
  type CloudWorkspaceOption,
  filterWorkspacePickerItems,
  formatSshOptionMeta,
  WORKSPACE_CATEGORY_TABS,
  type WorkspaceCategoryTab,
  type WorkspacePickerActionItem,
} from './workspace-picker-model.js'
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

function SearchGlyph() {
  return (
    <svg className='cx-workspace-search-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='7.25' cy='7.25' r='4.75' stroke='currentColor' strokeWidth='1.45' />
      <path d='M10.75 10.75L14 14' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
    </svg>
  )
}

function ClearGlyph({ className = 'cx-workspace-clear-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path d='M3 3L9 9M9 3L3 9' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
    </svg>
  )
}

function NoWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.75V11.75C2.25 12.3 2.7 12.75 3.25 12.75H11.25M4.5 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V10.5M2.25 2.25L13.75 13.75'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function CloudWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4.75 12.25H11.5C12.88 12.25 14 11.16 14 9.82C14 8.56 13.02 7.53 11.78 7.41C11.46 5.47 9.78 4 7.75 4C5.7 4 4.02 5.5 3.72 7.47C2.74 7.72 2 8.61 2 9.68C2 11.1 3.23 12.25 4.75 12.25Z'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function SshWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2' y='2.75' width='12' height='10.5' rx='2' stroke='currentColor' strokeWidth='1.4' />
      <path
        d='M5 6.25L7.25 8L5 9.75M8.5 9.75H11'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function LocalFolderIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function UsePathIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M8 6.75V10.75M6 8.75H10' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
    </svg>
  )
}

function resolveInitialCategory(
  workspace: ResolvedCreateWorkspace,
  activeCloudOption: CloudWorkspaceOption | undefined,
): WorkspaceCategoryTab {
  if (activeCloudOption) return 'cloud'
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
  workspaceBtnRef,
  onOpenWorkspacePicker,
  onClose,
  onClearWorkspace,
  onSelectCloudOption,
  onSelectLocalDirectory,
  onSelectPairedSshOption,
}: WorkspacePickerProps) {
  const activeCloudOption = useMemo(
    () => cloudOptions.find(opt => matchedTarget && opt.hostId === matchedTarget.model.hostId),
    [cloudOptions, matchedTarget],
  )
  const isNoWorkspace = !activeCloudOption && workspace.kind === 'local' && !cwd.trim()

  const initialCategory = resolveInitialCategory(workspace, activeCloudOption)
  const initialCategoryRef = useRef(initialCategory)
  initialCategoryRef.current = initialCategory

  const [searchQuery, setSearchQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<WorkspaceCategoryTab>(() => initialCategory)
  const [activeIndex, setActiveIndex] = useState<number>(-1)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  useEffect(() => {
    if (!open) {
      setSearchQuery('')
      setActiveCategory(initialCategoryRef.current)
      setActiveIndex(-1)
      return
    }
    setActiveCategory(initialCategoryRef.current)
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [open])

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
      }),
    [searchQuery, activeCategory, cloudOptions, pairedSshOptions, localDirectoryOptions, canUseLocalWorkspace, cwd],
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

  const activateItem = (item: WorkspacePickerActionItem) => {
    if (item.kind === 'none') {
      onClearWorkspace?.()
      return
    }
    if (item.kind === 'custom-local') {
      onSelectLocalDirectory(item.resolvedPath)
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

  const stepCategory = (delta: number, focusTabButton: boolean) => {
    const currentIdx = WORKSPACE_CATEGORY_TABS.indexOf(activeCategory)
    const nextIdx = (currentIdx + delta + WORKSPACE_CATEGORY_TABS.length) % WORKSPACE_CATEGORY_TABS.length
    const nextTab = WORKSPACE_CATEGORY_TABS[nextIdx] ?? 'local'
    setActiveCategory(nextTab)
    setActiveIndex(-1)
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
    : workspace.kind === 'ssh'
    ? workspaceDisplayName(workspace.cwd)
    : workspace.kind === 'disconnected-remote'
    ? (workspaceDisplayName(workspace.cwd) || t('workspace.ssh.disconnected.badge'))
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.badge')
    : (cwd.trim() ? workspaceDisplayName(cwd) : t('workspace.picker.none'))
  const workspaceTriggerPath = activeCloudOption
    ? (activeCloudOption.cwd ?? activeCloudOption.environment ?? activeCloudOption.name)
    : workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote'
    ? workspace.cwd
    : workspace.kind === 'local' && cwd.trim()
    ? cwd.trim()
    : ''
  const workspaceKindLabel = activeCloudOption
    ? t('workspace.picker.tab.cloud')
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
    : workspace.kind === 'ssh'
    ? `${t('workspace.ssh.directory')}: ${workspace.cwd}`
    : workspace.kind === 'disconnected-remote'
    ? `${t('workspace.ssh.disconnected')}: ${workspace.cwd}`
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.invalid')
    : workspaceTriggerPath
    ? `${t('directory')}: ${workspaceTriggerPath}`
    : `${t('directory')}: ${t('workspace.picker.none')}`

  const searchPlaceholder = activeCategory === 'ssh'
    ? t('workspace.picker.search.ssh')
    : activeCategory === 'cloud'
    ? t('workspace.picker.search.cloud')
    : t('workspace.picker.search.local')

  const showDisconnectedSshRow = activeCategory === 'ssh'
    && workspace.kind === 'disconnected-remote'
    && (!filtered.hasQuery || workspace.cwd.toLowerCase().includes(searchQuery.trim().toLowerCase()))

  const railTabs: readonly {
    readonly id: WorkspaceCategoryTab
    readonly label: string
    readonly icon: ReactElement
  }[] = [
    {
      id: 'local',
      label: t('workspace.picker.tab.local'),
      icon: <LocalFolderIcon className='cx-workspace-rail-icon' />,
    },
    {
      id: 'ssh',
      label: t('workspace.picker.tab.ssh'),
      icon: <SshWorkspaceIcon className='cx-workspace-rail-icon' />,
    },
    {
      id: 'cloud',
      label: t('workspace.picker.tab.cloud'),
      icon: <CloudWorkspaceIcon className='cx-workspace-rail-icon' />,
    },
  ]

  const activeItem = activeIndex >= 0 ? filtered.flatNavigable[activeIndex] : undefined
  const activeDescendantId = activeItem ? `${listboxId}-opt-${activeIndex}` : undefined
  const customActionId = filtered.customLocalPath
    ? `custom-local:${filtered.customLocalPath.resolvedPath}`
    : undefined

  const hasListContentBelowNone = activeCategory === 'local'
    ? (!canUseLocalWorkspace || filtered.local.length > 0 || Boolean(filtered.customLocalPath) || !filtered.hasQuery)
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

  return (
    <span className='cx-workspace-control' data-has-selection={!isNoWorkspace ? 'true' : undefined}>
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
            data-workspace-kind={activeCloudOption ? 'cloud' : workspace.kind}
            data-empty={isNoWorkspace ? 'true' : undefined}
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
                : isNoWorkspace
                ? <NoWorkspaceIcon className='cx-workspace-trigger-svg' />
                : (
                  <Icon
                    name={workspaceIconName}
                    className='cx-cwd-icon'
                    aria-hidden='true'
                  />
                )}
            </span>
            <span className='cx-workspace-name'>{workspaceTriggerName}</span>
            <TriggerCaret />
          </button>
        }
        content={
          <div className='cx-workspace-picker' onKeyDown={handlePickerKeyDown}>
            <div className='cx-workspace-main'>
              <div
                ref={railRef}
                className='cx-workspace-rail'
                role='tablist'
                aria-orientation='vertical'
                aria-label={t('workspace.picker.categories')}
              >
                {railTabs.map(tab => {
                  const selected = activeCategory === tab.id
                  return (
                    <button
                      key={tab.id}
                      type='button'
                      role='tab'
                      aria-selected={selected}
                      aria-label={tab.label}
                      title={tab.label}
                      className='cx-workspace-rail-tab'
                      data-category={tab.id}
                      onClick={() => {
                        setActiveCategory(tab.id)
                        setActiveIndex(-1)
                        if (scrollRef.current) scrollRef.current.scrollTop = 0
                        searchInputRef.current?.focus({ preventScroll: true })
                      }}
                    >
                      {tab.icon}
                    </button>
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
                {filtered.showNone && (() => {
                  const idx = indexByActionId.get('workspace:none') ?? -1
                  const isActive = idx >= 0 && idx === activeIndex
                  return (
                    <button
                      id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                      type='button'
                      role='option'
                      aria-selected={isNoWorkspace}
                      className='cx-workspace-option cx-workspace-none-option'
                      data-option-id='workspace:none'
                      data-option-index={idx}
                      data-selected={isNoWorkspace ? 'true' : undefined}
                      data-active={isActive ? 'true' : undefined}
                      title={t('workspace.picker.none.desc')}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => onClearWorkspace?.()}
                    >
                      <span className='cx-workspace-option-leading' aria-hidden='true'>
                        <NoWorkspaceIcon />
                      </span>
                      <span className='cx-workspace-option-name'>{t('workspace.picker.none')}</span>
                      {isNoWorkspace && (
                        <span className='cx-workspace-option-trailing'>
                          <SelectedCheck />
                        </span>
                      )}
                    </button>
                  )
                })()}

                {filtered.showNone && hasListContentBelowNone && (
                  <div className='cx-workspace-divider' role='separator' />
                )}

                {activeCategory === 'local' && (
                  canUseLocalWorkspace
                    ? (
                      <>
                        {filtered.local.map(item => {
                          const idx = indexByActionId.get(item.id) ?? -1
                          const isSelected = !activeCloudOption
                            && workspace.kind === 'local'
                            && cwd.trim() === item.path
                          const isActive = idx >= 0 && idx === activeIndex
                          return (
                            <button
                              key={item.id}
                              id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                              type='button'
                              role='option'
                              aria-selected={isSelected}
                              className='cx-workspace-option'
                              data-option-id={item.id}
                              data-option-index={idx}
                              data-selected={isSelected ? 'true' : undefined}
                              data-active={isActive ? 'true' : undefined}
                              title={item.path}
                              onMouseEnter={() => setActiveIndex(idx)}
                              onClick={() => onSelectLocalDirectory(item.path)}
                            >
                              <span className='cx-workspace-option-leading' aria-hidden='true'>
                                <LocalFolderIcon />
                              </span>
                              <span className='cx-workspace-option-name' data-has-sub='true'>
                                {item.name}
                              </span>
                              <span className='cx-workspace-option-sub'>{item.path}</span>
                              {isSelected && (
                                <span className='cx-workspace-option-trailing'>
                                  <SelectedCheck />
                                </span>
                              )}
                            </button>
                          )
                        })}

                        {filtered.customLocalPath && customActionId && (() => {
                          const candidate = filtered.customLocalPath
                          const idx = indexByActionId.get(customActionId) ?? -1
                          const isActive = idx >= 0 && idx === activeIndex
                          const usePathLabel = `${t('workspace.picker.use.path')}: ${candidate.displayPath}`
                          return (
                            <button
                              id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                              type='button'
                              role='option'
                              aria-selected={false}
                              aria-label={`${t('workspace.custom.input')}: ${candidate.displayPath}`}
                              className='cx-workspace-option cx-workspace-custom-option'
                              data-option-id={customActionId}
                              data-option-index={idx}
                              data-custom-path='true'
                              data-active={isActive ? 'true' : undefined}
                              title={candidate.resolvedPath}
                              onMouseEnter={() => setActiveIndex(idx)}
                              onClick={() => onSelectLocalDirectory(candidate.resolvedPath)}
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
                        })()}

                        {filtered.local.length === 0 && !filtered.customLocalPath && (!filtered.hasQuery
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

                {activeCategory === 'ssh' && (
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

                    {filtered.ssh.map(option => {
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
                          onMouseEnter={() => setActiveIndex(idx)}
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

                    {filtered.ssh.length === 0 && !showDisconnectedSshRow && (!filtered.hasQuery
                      ? <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.ssh.empty')}</p>
                      : !filtered.showNone && (
                        <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.search.empty')}</p>
                      ))}
                  </>
                )}

                {activeCategory === 'cloud' && (
                  <>
                    {filtered.cloud.map(option => {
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
                          onMouseEnter={() => setActiveIndex(idx)}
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
                    })}

                    {filtered.cloud.length === 0 && (!filtered.hasQuery
                      ? <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.cloud.empty')}</p>
                      : !filtered.showNone && (
                        <p className='cx-workspace-empty-state' role='status'>{t('workspace.picker.search.empty')}</p>
                      ))}
                  </>
                )}
              </div>
            </div>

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
          </div>
        }
      />
      {!isNoWorkspace && !busy && onClearWorkspace && (
        <button
          type='button'
          className='cx-workspace-clear-btn'
          aria-label={t('workspace.picker.clear')}
          title={t('workspace.picker.clear')}
          onClick={onClearWorkspace}
        >
          <ClearGlyph />
        </button>
      )}
    </span>
  )
}
