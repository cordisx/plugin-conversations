import {
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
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
import {
  type CloudWorkspaceOption,
  filterWorkspacePickerItems,
  formatSshOptionMeta,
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
      <circle cx='7.25' cy='7.25' r='4.75' stroke='currentColor' strokeWidth='1.4' />
      <path d='M10.75 10.75L14 14' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round' />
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
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function SshWorkspaceIcon({ className = 'cx-workspace-option-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2' y='2.75' width='12' height='10.5' rx='2' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M5 6.25L7.25 8L5 9.75M8.5 9.75H11'
        stroke='currentColor'
        strokeWidth='1.35'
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
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
    </svg>
  )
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
  readonly customPathDraft: string
  readonly onCustomPathDraftChange: (value: string) => void
  readonly workspaceBtnRef: RefObject<HTMLButtonElement | null>
  readonly customPathInputRef: RefObject<HTMLInputElement | null>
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
  customPathDraft,
  onCustomPathDraftChange,
  workspaceBtnRef,
  customPathInputRef,
  onOpenWorkspacePicker,
  onClose,
  onClearWorkspace,
  onSelectCloudOption,
  onSelectLocalDirectory,
  onSelectPairedSshOption,
}: WorkspacePickerProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<WorkspaceCategoryTab>('all')
  const [activeIndex, setActiveIndex] = useState<number>(-1)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  const activeCloudOption = useMemo(
    () => cloudOptions.find(opt => matchedTarget && opt.hostId === matchedTarget.model.hostId),
    [cloudOptions, matchedTarget],
  )
  const isNoWorkspace = !activeCloudOption && workspace.kind === 'local' && !cwd.trim()

  useEffect(() => {
    if (!open) {
      setSearchQuery('')
      setActiveCategory('all')
      setActiveIndex(-1)
      return
    }
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus()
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
      }),
    [searchQuery, activeCategory, cloudOptions, pairedSshOptions, localDirectoryOptions, canUseLocalWorkspace],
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
    ? t('workspace.picker.cloud.section')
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
    ? `${t('directory')}: ${t('workspace.picker.cloud.section')} · ${activeCloudOption.name}`
    : workspace.kind === 'ssh'
    ? `${t('workspace.ssh.directory')}: ${workspace.cwd}`
    : workspace.kind === 'disconnected-remote'
    ? `${t('workspace.ssh.disconnected')}: ${workspace.cwd}`
    : workspace.kind === 'invalid-remote'
    ? t('workspace.ssh.invalid')
    : workspaceTriggerPath
    ? `${t('directory')}: ${workspaceTriggerPath}`
    : `${t('directory')}: ${t('workspace.picker.none')}`

  const showCloudSection = activeCategory === 'cloud'
    || (activeCategory === 'all' && (!filtered.hasQuery || filtered.cloud.length > 0))
  const showDisconnectedSshRow = workspace.kind === 'disconnected-remote'
    && (activeCategory === 'all' || activeCategory === 'ssh')
    && (!filtered.hasQuery || workspace.cwd.toLowerCase().includes(searchQuery.trim().toLowerCase()))
  const showSshSection = activeCategory === 'ssh'
    || (activeCategory === 'all' && (!filtered.hasQuery || filtered.ssh.length > 0 || showDisconnectedSshRow))
  const showLocalSection = activeCategory === 'local'
    || (activeCategory === 'all' && (!filtered.hasQuery || filtered.local.length > 0))
  const showGlobalNoMatches = filtered.hasQuery
    && filtered.totalMatches === 0
    && !showDisconnectedSshRow
    && activeCategory === 'all'

  const tabs: readonly {
    readonly id: WorkspaceCategoryTab
    readonly label: string
    readonly count?: number
  }[] = [
    { id: 'all', label: t('workspace.picker.tab.all') },
    { id: 'cloud', label: t('workspace.picker.tab.cloud'), count: cloudOptions.length },
    { id: 'ssh', label: t('workspace.picker.tab.ssh'), count: pairedSshOptions.length },
    {
      id: 'local',
      label: t('workspace.picker.tab.local'),
      count: canUseLocalWorkspace ? localDirectoryOptions.length : 0,
    },
  ]

  const activeItem = activeIndex >= 0 ? filtered.flatNavigable[activeIndex] : undefined
  const activeDescendantId = activeItem ? `${listboxId}-opt-${activeIndex}` : undefined

  const handlePickerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const isCustomPathInput = target === customPathInputRef.current
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (target === searchInputRef.current && searchQuery.length > 0) {
        setSearchQuery('')
        return
      }
      onClose(true)
      return
    }
    if (isCustomPathInput) return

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
    if (event.key === 'Home' && target !== searchInputRef.current) {
      event.preventDefault()
      moveActive(0)
      return
    }
    if (event.key === 'End' && target !== searchInputRef.current) {
      event.preventDefault()
      moveActive(filtered.flatNavigable.length - 1)
      return
    }
    if (event.key === 'Enter' && target === searchInputRef.current && !event.nativeEvent.isComposing) {
      if (activeItem) {
        event.preventDefault()
        activateItem(activeItem)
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
            <div className='cx-workspace-header'>
              <div
                className='cx-workspace-search-field'
                onClick={event => {
                  if (!(event.target as HTMLElement).closest('button,input')) {
                    searchInputRef.current?.focus()
                  }
                }}
              >
                <SearchGlyph />
                <input
                  ref={searchInputRef}
                  type='text'
                  inputMode='search'
                  autoComplete='off'
                  spellCheck={false}
                  role='combobox'
                  aria-expanded={open}
                  aria-controls={listboxId}
                  aria-activedescendant={activeDescendantId}
                  aria-label={t('workspace.picker.search')}
                  className='cx-workspace-search-input'
                  placeholder={t('workspace.picker.search')}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.currentTarget.value)}
                />
                {searchQuery.length > 0 && (
                  <button
                    type='button'
                    className='cx-workspace-search-clear'
                    aria-label={t('search.clear')}
                    title={t('search.clear')}
                    onClick={() => {
                      setSearchQuery('')
                      searchInputRef.current?.focus()
                    }}
                  >
                    <ClearGlyph />
                  </button>
                )}
              </div>

              <div
                className='cx-workspace-tabs'
                role='tablist'
                aria-label={t('workspace.picker.categories')}
              >
                {tabs.map(tab => {
                  const selected = activeCategory === tab.id
                  return (
                    <button
                      key={tab.id}
                      type='button'
                      role='tab'
                      aria-selected={selected}
                      className='cx-workspace-tab'
                      data-category={tab.id}
                      onClick={() => {
                        setActiveCategory(tab.id)
                        searchInputRef.current?.focus()
                      }}
                    >
                      <span>{tab.label}</span>
                      {tab.count !== undefined && tab.count > 0 && (
                        <span className='cx-workspace-tab-count'>{tab.count}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            <div
              ref={scrollRef}
              id={listboxId}
              className='cx-workspace-scroll'
              role='listbox'
              aria-label={t('workspace.choose')}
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
                    className='cx-model-option cx-workspace-option cx-workspace-none-option'
                    data-option-id='workspace:none'
                    data-option-index={idx}
                    data-selected={isNoWorkspace ? 'true' : undefined}
                    data-active={isActive ? 'true' : undefined}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => onClearWorkspace?.()}
                  >
                    <span className='cx-workspace-option-body'>
                      <NoWorkspaceIcon />
                      <span className='cx-workspace-option-text'>
                        <span className='cx-workspace-option-name'>{t('workspace.picker.none')}</span>
                        <span className='cx-workspace-option-sub'>{t('workspace.picker.none.desc')}</span>
                      </span>
                    </span>
                    {isNoWorkspace && <SelectedCheck />}
                  </button>
                )
              })()}

              {filtered.showNone && (showCloudSection || showSshSection || showLocalSection) && (
                <div className='cx-workspace-divider' role='separator' />
              )}

              {showGlobalNoMatches && (
                <p className='cx-workspace-no-matches' role='status'>{t('workspace.picker.search.empty')}</p>
              )}

              {showCloudSection && (
                <div className='cx-workspace-section' data-section='cloud'>
                  <div className='cx-workspace-section-header'>
                    <span className='cx-workspace-section-heading'>
                      <CloudWorkspaceIcon className='cx-workspace-section-icon' />
                      <span>{t('workspace.picker.cloud.section')}</span>
                    </span>
                    {filtered.cloud.length > 0 && (
                      <span className='cx-workspace-section-count'>{filtered.cloud.length}</span>
                    )}
                  </div>
                  {filtered.cloud.length > 0
                    ? (
                      <div className='cx-workspace-section-items'>
                        {filtered.cloud.map(option => {
                          const idx = indexByActionId.get(option.id) ?? -1
                          const isSelected = activeCloudOption?.id === option.id
                          const isActive = idx >= 0 && idx === activeIndex
                          const subLabel = option.cwd ?? option.environment ?? option.serviceLabels.join(' · ')
                          return (
                            <button
                              key={option.id}
                              id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                              type='button'
                              role='option'
                              aria-selected={isSelected}
                              className='cx-model-option cx-workspace-option'
                              data-option-id={option.id}
                              data-option-index={idx}
                              data-selected={isSelected ? 'true' : undefined}
                              data-active={isActive ? 'true' : undefined}
                              title={`${option.name}${subLabel ? ` — ${subLabel}` : ''}`}
                              onMouseEnter={() => setActiveIndex(idx)}
                              onClick={() => onSelectCloudOption?.(option)}
                            >
                              <span className='cx-workspace-option-body'>
                                <CloudWorkspaceIcon />
                                <span className='cx-workspace-option-text'>
                                  <span className='cx-workspace-option-name'>
                                    {option.name}
                                    {option.environment && (
                                      <span className='cx-workspace-option-meta'>· {option.environment}</span>
                                    )}
                                  </span>
                                  {subLabel && <span className='cx-workspace-option-path'>{subLabel}</span>}
                                </span>
                              </span>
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
                      </div>
                    )
                    : (
                      <p className='cx-workspace-section-empty'>
                        {filtered.hasQuery ? t('workspace.picker.search.empty') : t('workspace.picker.cloud.empty')}
                      </p>
                    )}
                </div>
              )}

              {showCloudSection && (showSshSection || showLocalSection) && (
                <div className='cx-workspace-divider' role='separator' />
              )}

              {showSshSection && (
                <div className='cx-workspace-section' data-section='ssh'>
                  <div className='cx-workspace-section-header'>
                    <span className='cx-workspace-section-heading'>
                      <SshWorkspaceIcon className='cx-workspace-section-icon' />
                      <span>{t('workspace.picker.ssh.section')}</span>
                    </span>
                    {filtered.ssh.length > 0 && (
                      <span className='cx-workspace-section-count'>{filtered.ssh.length}</span>
                    )}
                  </div>
                  {showDisconnectedSshRow && (
                    <div
                      className='cx-model-option cx-workspace-option'
                      data-selected='true'
                      role='status'
                      title={t('workspace.ssh.disconnected')}
                    >
                      <span className='cx-workspace-option-body'>
                        <SshWorkspaceIcon />
                        <span className='cx-workspace-option-text'>
                          <span className='cx-workspace-option-name'>
                            {workspaceDisplayName(workspace.cwd) || t('workspace.ssh.disconnected.badge')}
                          </span>
                          <span className='cx-workspace-option-path'>{workspace.cwd}</span>
                        </span>
                      </span>
                      <span className='cx-workspace-option-trailing'>
                        <span className='cx-workspace-status-dot' data-status='disconnected' />
                        <span className='cx-workspace-status-tag'>{t('workspace.picker.status.disconnected')}</span>
                      </span>
                    </div>
                  )}
                  {filtered.ssh.length > 0
                    ? (
                      <div className='cx-workspace-section-items'>
                        {filtered.ssh.map(option => {
                          const idx = indexByActionId.get(option.id) ?? -1
                          const isSelected = workspace.kind === 'ssh'
                            && matchedTarget?.model.hostId === option.hostId
                            && workspace.cwd === option.cwd
                          const isActive = idx >= 0 && idx === activeIndex
                          const metaLabel = formatSshOptionMeta(option)
                          return (
                            <button
                              key={option.id}
                              id={idx >= 0 ? `${listboxId}-opt-${idx}` : undefined}
                              type='button'
                              role='option'
                              aria-selected={isSelected}
                              className='cx-model-option cx-workspace-option'
                              data-option-id={option.id}
                              data-option-index={idx}
                              data-selected={isSelected ? 'true' : undefined}
                              data-active={isActive ? 'true' : undefined}
                              title={`${option.runtimeLabel}${metaLabel ? ` · ${metaLabel}` : ''} — ${option.cwd}`}
                              onMouseEnter={() => setActiveIndex(idx)}
                              onClick={() => onSelectPairedSshOption(option)}
                            >
                              <span className='cx-workspace-option-body'>
                                <SshWorkspaceIcon />
                                <span className='cx-workspace-option-text'>
                                  <span className='cx-workspace-option-name'>
                                    {option.name}
                                    {metaLabel && <span className='cx-workspace-option-meta'>· {metaLabel}</span>}
                                  </span>
                                  <span className='cx-workspace-option-path'>{option.cwd}</span>
                                </span>
                              </span>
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
                      </div>
                    )
                    : !showDisconnectedSshRow && (
                      <p className='cx-workspace-section-empty'>
                        {filtered.hasQuery ? t('workspace.picker.search.empty') : t('workspace.picker.ssh.empty')}
                      </p>
                    )}
                </div>
              )}

              {showSshSection && showLocalSection && <div className='cx-workspace-divider' role='separator' />}

              {showLocalSection && (
                <div className='cx-workspace-section' data-section='local'>
                  <div className='cx-workspace-section-header'>
                    <span className='cx-workspace-section-heading'>
                      <LocalFolderIcon className='cx-workspace-section-icon' />
                      <span>{t('workspace.picker.local.section')}</span>
                    </span>
                    {filtered.local.length > 0 && (
                      <span className='cx-workspace-section-count'>{filtered.local.length}</span>
                    )}
                  </div>
                  {canUseLocalWorkspace
                    ? (
                      <>
                        {filtered.local.length > 0
                          ? (
                            <div className='cx-workspace-section-items'>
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
                                    className='cx-model-option cx-workspace-option'
                                    data-option-id={item.id}
                                    data-option-index={idx}
                                    data-selected={isSelected ? 'true' : undefined}
                                    data-active={isActive ? 'true' : undefined}
                                    title={item.path}
                                    onMouseEnter={() => setActiveIndex(idx)}
                                    onClick={() => onSelectLocalDirectory(item.path)}
                                  >
                                    <span className='cx-workspace-option-body'>
                                      <LocalFolderIcon />
                                      <span className='cx-workspace-option-text'>
                                        <span className='cx-workspace-option-name'>{item.name}</span>
                                        <span className='cx-workspace-option-path'>{item.path}</span>
                                      </span>
                                    </span>
                                    {isSelected && <SelectedCheck />}
                                  </button>
                                )
                              })}
                            </div>
                          )
                          : (
                            <p className='cx-workspace-section-empty'>
                              {filtered.hasQuery
                                ? t('workspace.picker.search.empty')
                                : t('workspace.local.empty')}
                            </p>
                          )}

                        {(!filtered.hasQuery || activeCategory === 'local') && (
                          <>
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
                          </>
                        )}
                      </>
                    )
                    : <p className='cx-workspace-section-empty' role='status'>{t('workspace.none')}</p>}
                </div>
              )}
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
