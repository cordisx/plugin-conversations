import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import type { CordisXModelDescriptor, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { Icon } from 'cordisx/ui'
import { ModelGlyph, RuntimeGlyph } from './brand-icons.js'
import { filterLocallyArchivedSessions } from './archived-sessions.js'
import { ArchivedList } from './archived-list.js'
import { buildChannelTaskHierarchy } from './channel-task.js'
import { CoordinatorCardShell, resolveCoordinatorCardProps } from './channel-task-ui.js'
import { ConversationCard } from './conversation-card.js'
import { type CardMenuAnchor, ConversationCardMenu } from './conversation-card-menu.js'
import { DeleteSessionDialog } from './delete-session-dialog.js'
import { DisplayRulesActiveBar, DisplayRulesDialog } from './display-rules-dialog.js'
import { HostLoadingState } from './host-loading-state.js'
import { ListToolbar } from './list-toolbar.js'
import { resolveSessionArchiveSupport } from './local-archive.js'
import type { Copy } from './locales.js'
import {
  buildMeshNodeCatalog,
  enrichMeshCatalogWithSidebarFilters,
  type MeshNodeFilter,
  resolveRemoteOnlySectionPeers,
  resolveSessionMeshPeer,
} from './mesh-peer-meta.js'
import type { ConversationsSidebarFilterRegistryService } from './conversation-sidebar-filter-contract.js'
import { SidebarContextMenu, type SidebarContextMenuState } from './sidebar-context-menu.js'
import { SidebarExpandMoreRow } from './sidebar-expand-more-row.js'
import type { CreateChatIntent } from './sidebar-group-actions.js'
import { type GroupMoreMenuTrigger, SidebarGroupHeader, useSidebarSectionPagination } from './sidebar-group-header.js'
import { resolveVisibleSlice } from './sidebar-group-pagination.js'
import {
  applyDisplayRulesToSections,
  isGroupInWhitelist,
  readSidebarDisplayRulesConfig,
  type SidebarDisplayRulesConfig,
  toggleGroupRuleForMode,
  writeSidebarDisplayRulesConfig,
} from './sidebar-display-rules.js'
import {
  type ExtendedTasksListInput,
  type NativeGroupDescriptor,
  type NativeProjectDescriptor,
  readNativeSessionMetadata,
} from './native-session-metadata.js'
import {
  buildConversationSections,
  collectAllTags,
  type ConversationSection,
  type GroupMode,
  hasNativeBucketMetadata,
  isProjectPinned,
  isSessionPinned,
  matchesSessionSearch,
  type NativeSectionFilter,
  type OrganizationState,
} from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { resolveSessionControlCapabilities } from './session-menu-actions.js'
import { key, type Ref } from './session.js'
import { useConversationListDrag } from './use-conversation-list-drag.js'
import { useSidebarFilters, useSidebarServerQuerySync } from './use-sidebar-filters.js'

type OpenCardMenu = {
  readonly session: CordisXSessionSummary
  readonly sectionId: string
  readonly orderedSectionKeys: readonly string[]
  readonly anchor: CardMenuAnchor
  readonly initialMode?: 'menu' | 'tags'
}

type Props = {
  readonly t: Copy
  readonly notices?: ReactNode
  readonly sessions: readonly CordisXSessionSummary[]
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly archivedCatalogSessions?: readonly CordisXSessionSummary[]
  readonly nativeGroups?: readonly NativeGroupDescriptor[]
  readonly nativeProjects?: readonly NativeProjectDescriptor[]
  readonly ungroupedCount?: number
  readonly ancestorsByHeadKey?: ReadonlyMap<string, readonly CordisXSessionSummary[]>
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly org: OrganizationState
  readonly selected?: Ref
  readonly creating: boolean
  readonly filter: string
  readonly meshNodeFilter?: MeshNodeFilter
  readonly onMeshNodeFilterChange?: (next: MeshNodeFilter) => void
  readonly sidebarFilterRegistry?: ConversationsSidebarFilterRegistryService
  readonly defaultFilterTrayOpen?: boolean
  readonly busy: boolean
  readonly catalogLoaded?: boolean
  readonly loadingMore?: boolean
  readonly loadingServerFilter?: boolean
  readonly loadingSections?: ReadonlySet<string>
  readonly exhaustedSections?: ReadonlySet<string>
  readonly unavailable: boolean
  readonly hasMore: boolean
  readonly canCreate: boolean
  readonly canTaskControl: boolean
  readonly archivedOpen: boolean
  readonly onArchivedOpenChange: (open: boolean) => void
  readonly headerActionsHosted?: boolean
  readonly moreMenuToggleSeq?: number
  readonly searchOpen?: boolean
  readonly onSearchOpenChange?: (open: boolean) => void
  readonly showInlineCollapse?: boolean
  readonly onCollapseList?: () => void
  readonly onFilterChange: (next: string) => void
  readonly onSearchSubmit: () => void
  readonly onLoadMore: () => void
  readonly onLoadSection?: (sectionId: string, filter: NativeSectionFilter) => void
  readonly onServerQueryChange?: (query: Partial<ExtendedTasksListInput>) => void
  readonly onClearLoadMoreFailure?: () => void
  readonly onRefreshList?: () => void
  readonly onOpenCreate: (intent?: CreateChatIntent) => void
  readonly onSelectSession: (ref: Ref) => void
  readonly onOpenInRightDock?: (session: CordisXSessionSummary) => void
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onArchiveOrRestore: (session: CordisXSessionSummary) => void
  readonly onRenameSessionNative?: (session: CordisXSessionSummary, title: string) => void
  readonly onForkSession?: (session: CordisXSessionSummary) => void
  readonly onDeleteSession?: (session: CordisXSessionSummary) => Promise<void>
  readonly onSetSessionCustomTitle?: (ref: Ref, title: string) => void
  readonly onMenuError?: (error: unknown) => void
  readonly onGroupModeChange: (mode: GroupMode) => void
  readonly onCreateGroup?: (name: string) => void
  readonly onCreateGroupAndMove: (name: string, ref: Ref) => void
  readonly onRenameGroup: (groupId: string, name: string) => void
  readonly onDeleteGroup: (groupId: string) => void
  readonly onToggleProjectPin?: (sectionId: string) => void
  readonly onToggleSectionCollapsed: (sectionId: string) => void
  readonly onSetAllSectionsCollapsed?: (sectionIds: readonly string[], collapsed: boolean) => void
  readonly onTogglePin: (ref: Ref, nativePinned: boolean) => void
  readonly onSetSessionGroup: (ref: Ref, groupId: string | null, hasNativeBucket: boolean) => void
  readonly onSetSessionTags: (ref: Ref, tags: readonly string[]) => void
  readonly onMoveSession: (input: {
    readonly ref: Ref
    readonly sourceSectionId: string
    readonly targetSectionId: string
    readonly targetIndex: number
    readonly visibleKeysInTarget: readonly string[]
    readonly nativePinned: boolean
    readonly hasNativeBucket: boolean
  }) => void
  readonly onMoveSessionByDelta: (input: {
    readonly ref: Ref
    readonly sectionId: string
    readonly orderedSectionKeys: readonly string[]
    readonly delta: -1 | 1
  }) => void
}

export function ConversationList({
  t,
  notices,
  sessions,
  activeSessionProjection,
  archivedCatalogSessions = [],
  nativeGroups = [],
  nativeProjects = [],
  ungroupedCount,
  ancestorsByHeadKey,
  models,
  runtimeTargets,
  org,
  selected,
  creating,
  filter,
  meshNodeFilter: controlledMeshNodeFilter,
  onMeshNodeFilterChange,
  sidebarFilterRegistry,
  defaultFilterTrayOpen = false,
  busy,
  catalogLoaded = true,
  loadingMore = false,
  loadingServerFilter = false,
  loadingSections,
  exhaustedSections,
  unavailable,
  hasMore,
  canCreate,
  canTaskControl,
  archivedOpen,
  onArchivedOpenChange,
  headerActionsHosted = false,
  moreMenuToggleSeq = 0,
  searchOpen: controlledSearchOpen,
  onSearchOpenChange,
  showInlineCollapse = false,
  onCollapseList,
  onFilterChange,
  onSearchSubmit,
  onLoadMore,
  onLoadSection,
  onServerQueryChange,
  onClearLoadMoreFailure,
  onRefreshList,
  onOpenCreate,
  onSelectSession,
  onOpenInRightDock,
  resolveSessionLink,
  onArchiveOrRestore,
  onRenameSessionNative,
  onForkSession,
  onDeleteSession,
  onSetSessionCustomTitle,
  onMenuError,
  onGroupModeChange,
  onCreateGroup,
  onCreateGroupAndMove,
  onRenameGroup,
  onDeleteGroup,
  onToggleProjectPin,
  onToggleSectionCollapsed,
  onSetAllSectionsCollapsed,
  onTogglePin,
  onSetSessionGroup,
  onSetSessionTags,
  onMoveSession,
  onMoveSessionByDelta,
}: Props) {
  const [uncontrolledSearchOpen, setUncontrolledSearchOpen] = useState(() => filter.trim().length > 0)
  const searchOpen = controlledSearchOpen ?? uncontrolledSearchOpen
  const setSearchOpen = (next: boolean) => {
    if (controlledSearchOpen === undefined) setUncontrolledSearchOpen(next)
    onSearchOpenChange?.(next)
  }
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [swipedCardId, setSwipedCardId] = useState<string | null>(null)
  const [openCardMenu, setOpenCardMenu] = useState<OpenCardMenu | null>(null)
  const [sidebarContextMenu, setSidebarContextMenu] = useState<SidebarContextMenuState | null>(null)
  const [displayRulesConfig, setDisplayRulesConfig] = useState<SidebarDisplayRulesConfig>(
    () => readSidebarDisplayRulesConfig(),
  )
  const [rulesBypass, setRulesBypass] = useState(false)
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false)
  const [pendingDeleteSession, setPendingDeleteSession] = useState<CordisXSessionSummary | null>(null)
  const [collapsedCoordinators, setCollapsedCoordinators] = useState<Readonly<Record<string, boolean>>>({})

  const [filterTrayOpen, setFilterTrayOpen] = useState(defaultFilterTrayOpen)
  const sidebarRef = useRef<HTMLElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const savedScrollTopRef = useRef(0)

  const baseMeshCatalog = buildMeshNodeCatalog({ targets: runtimeTargets, models, sessions })
  const sidebarFilters = useSidebarFilters({
    t,
    sessions,
    models,
    runtimeTargets,
    searchTerm: filter,
    meshCatalog: baseMeshCatalog,
    registry: sidebarFilterRegistry,
    controlledMeshNodeFilter,
    onMeshNodeFilterChange,
  })
  const meshCatalog = enrichMeshCatalogWithSidebarFilters({
    baseCatalog: baseMeshCatalog,
    targets: runtimeTargets,
    models,
    sessions,
    filterItems: sidebarFilters.visibleItems,
  })
  const sidebarFiltersActive = sidebarFilters.hasActiveFilters
  const activeFilteredSessions = sidebarFilters.filteredSessions
  useSidebarServerQuerySync(sidebarFilters.serverQuery, onServerQueryChange)
  const trimmedFilter = filter.trim()
  const channelTaskHierarchy = buildChannelTaskHierarchy({
    sessions: filterLocallyArchivedSessions(activeFilteredSessions, org.archivedSessions),
    searchTerm: trimmedFilter,
    matchesSession: trimmedFilter
      ? s =>
        matchesSessionSearch(s, trimmedFilter, org, runtimeTargets)
        || Boolean(
          ancestorsByHeadKey?.get(key(s.ref))?.some(a => matchesSessionSearch(a, trimmedFilter, org, runtimeTargets)),
        )
      : undefined,
  })

  const rawSections = buildConversationSections({
    sessions: activeFilteredSessions,
    org,
    models,
    runtimeTargets,
    nativeGroups: sidebarFiltersActive ? [] : nativeGroups,
    nativeProjects: sidebarFiltersActive ? [] : nativeProjects,
    ungroupedCount: sidebarFiltersActive ? undefined : ungroupedCount,
    ancestorsByHeadKey,
    t,
    searchTerm: filter,
  })
  const rulesResult = applyDisplayRulesToSections({
    sections: rawSections,
    rules: displayRulesConfig.rules,
    mode: displayRulesConfig.mode,
    bypass: rulesBypass,
    org,
    runtimeTargets,
  })
  const sections = rulesResult.sections
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections

  const updateDisplayRulesConfig = (next: SidebarDisplayRulesConfig) => {
    setDisplayRulesConfig(next)
    writeSidebarDisplayRulesConfig(next)
    if (next.rules.length === 0) setRulesBypass(false)
  }

  const handleHideGroup = (groupLabel: string) => {
    const next = toggleGroupRuleForMode(displayRulesConfig, groupLabel)
    updateDisplayRulesConfig(next)
    setRulesBypass(false)
  }

  const allTags = collectAllTags(org)
  const archivedRecords = Object.values(org.archivedSessions)
  const archivedKeys = new Set([
    ...archivedRecords.map(rec => key(rec.ref)),
    ...archivedCatalogSessions.map(s => key(s.ref)),
  ])
  const selectedKey = !creating && selected ? key(selected) : undefined

  useLayoutEffect(() => {
    if (archivedOpen) return
    const container = listScrollRef.current
    if (container && savedScrollTopRef.current > 0) {
      container.scrollTop = savedScrollTopRef.current
    }
  }, [archivedOpen])

  useEffect(() => {
    if (!renamingGroupId) return
    requestAnimationFrame(() => {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    })
  }, [renamingGroupId])

  const { activeDrag, startCardDrag } = useConversationListDrag({
    listScrollRef,
    sectionsRef,
    archivedOpen,
    onBeforeStartDrag: () => {
      setSwipedCardId(null)
      setOpenCardMenu(null)
    },
    onMoveSession,
  })

  const submitRename = (groupId: string) => {
    const clean = renameDraft.trim()
    if (clean) onRenameGroup(groupId, clean)
    setRenamingGroupId(null)
    setRenameDraft('')
  }

  const renderSectionIcon = (section: ConversationSection) => {
    if (section.kind === 'pinned') return <Icon name='host:pinned' className='cx-group-icon' aria-hidden='true' />
    if (section.kind === 'project-root') {
      return <Icon name='host:layers' className='cx-group-icon' aria-hidden='true' />
    }
    if (section.kind === 'custom' || section.kind === 'native-group' || section.kind === 'project') {
      return (
        <Icon
          name={section.collapsed ? 'host:folder' : 'host:folder-open'}
          className='cx-group-icon'
          aria-hidden='true'
        />
      )
    }
    if (section.kind === 'ungrouped') {
      return <Icon name='host:clock' className='cx-group-icon' aria-hidden='true' />
    }
    if (section.kind === 'runtime') return <RuntimeGlyph runtimeId={section.runtimeId} size={16} />
    if (section.kind === 'model') {
      return section.modelIdentity
        ? <ModelGlyph providerId={section.modelIdentity.providerId} modelId={section.modelIdentity.modelId} size={16} />
        : <Icon name='host:chat' className='cx-group-icon' aria-hidden='true' />
    }
    return <Icon name='host:tags' className='cx-group-icon' aria-hidden='true' />
  }

  const totalVisibleSessions = sections.reduce(
    (sum, s) => sum + s.items.length + (s.children?.reduce((childSum, c) => childSum + c.items.length, 0) ?? 0),
    0,
  )
  const hasMetadataBackedSections = sections.some(
    s => (s.expectedCount ?? 0) > 0 || Boolean(s.children?.some(c => (c.expectedCount ?? 0) > 0)),
  )
  const hasCompleteProjectMeta = nativeProjects.some(
    p => p.sessionCount !== undefined || p.totalSessionCount !== undefined,
  )
  const sectionIds = sections.flatMap(s => [s.id, ...(s.children?.map(c => c.id) ?? [])])
  const showInitialLoading = !unavailable && !catalogLoaded && sessions.length === 0
  const searchActive = filter.trim().length > 0
  const {
    expandedLimits,
    isTargetLoading,
    handleToggleSection,
    handleExpandGroup,
  } = useSidebarSectionPagination({
    sections,
    groupMode: org.groupMode,
    archivedOpen,
    catalogLoaded,
    unavailable,
    searchActive,
    filterSignature: sidebarFilters.filterSignature,
    hasMore,
    loadingMore,
    hasCompleteProjectMeta,
    loadingSections,
    exhaustedSections,
    onLoadMore,
    onLoadSection,
    onClearLoadMoreFailure,
    onToggleSectionCollapsed,
  })

  const openGroupContextMenu = (trigger: GroupMoreMenuTrigger) => {
    setOpenCardMenu(null)
    setSidebarContextMenu({ kind: 'group', ...trigger })
  }

  const toggleGroupMoreMenu = (trigger: GroupMoreMenuTrigger) => {
    setOpenCardMenu(null)
    setSidebarContextMenu(current =>
      current?.kind === 'group' && current.section.id === trigger.section.id
        ? null
        : { kind: 'group', ...trigger }
    )
  }

  const activeProjectionKey = activeSessionProjection ? key(activeSessionProjection.ref) : undefined
  const renderSectionItems = (
    section: ConversationSection,
    visibleItems: readonly CordisXSessionSummary[],
    orderedKeys: readonly string[],
    showExpandMore: boolean,
  ) => {
    const loadingThisSection = isTargetLoading(section.id)
    const showEmptyHint = visibleItems.length === 0 && !showExpandMore && !loadingThisSection
    return (
      <div className='cx-group-items'>
        {showEmptyHint
          ? (
            <p className='cx-group-empty-drop'>
              {t('group.empty')}
            </p>
          )
          : visibleItems.map((session, index) => {
            const canonical = key(session.ref)
            const cardInstanceId = `${section.id}::${canonical}`
            const meta = org.sessions[canonical]
            const nativePinned = readNativeSessionMetadata(session).pinned
            const pinned = isSessionPinned(org, session)
            const runtime = resolveSessionRuntime(runtimeTargets, session)
            const meshPeer = resolveSessionMeshPeer(session, meshCatalog)
            const cardControlCaps = resolveSessionControlCapabilities({
              supportedCapabilities: canTaskControl ? ['tasks.control'] : [],
              session,
            })
            const archiveSupport = resolveSessionArchiveSupport({
              session,
              controlCaps: cardControlCaps,
              archivedRecord: org.archivedSessions[canonical],
            })
            const canArchiveOrRestoreCard = archiveSupport.canArchive || archiveSupport.canRestore
            const dropIndicator = activeDrag?.dropTarget?.sectionId === section.id
              ? (activeDrag.dropTarget.index === index
                ? 'before'
                : index === visibleItems.length - 1
                    && activeDrag.dropTarget.index >= visibleItems.length
                ? 'after'
                : null)
              : null
            const coord = resolveCoordinatorCardProps({
              session,
              canonical,
              hierarchy: channelTaskHierarchy,
              collapsedMap: collapsedCoordinators,
              onToggle: k => setCollapsedCoordinators(prev => ({ ...prev, [k]: !prev[k] })),
            })
            const cardEl = (
              <ConversationCard
                t={t}
                session={session}
                sessionProjection={activeProjectionKey === canonical ? activeSessionProjection : undefined}
                customTitle={meta?.customTitle}
                sectionId={section.id}
                cardIndex={index}
                runtime={runtime}
                meshPeer={meshPeer}
                isSelected={selectedKey === canonical}
                isPinned={pinned}
                tags={meta?.tags ?? []}
                isSwipedOpen={swipedCardId === cardInstanceId}
                isMenuOpen={openCardMenu !== null && key(openCardMenu.session.ref) === canonical
                  && openCardMenu.sectionId === section.id}
                isDraggingSource={activeDrag?.sessionKey === canonical
                  && activeDrag.sourceSectionId === section.id}
                dropIndicator={dropIndicator}
                canTaskControl={canArchiveOrRestoreCard}
                canDrag={true}
                canMoveUp={index > 0}
                canMoveDown={index < visibleItems.length - 1}
                busy={busy}
                coordinatorTasks={coord.coordinatorTasks}
                onSelect={() => {
                  setSwipedCardId(null)
                  onSelectSession(session.ref)
                }}
                onTogglePin={() => onTogglePin(session.ref, nativePinned)}
                onArchiveOrRestore={() => onArchiveOrRestore(session)}
                onSwipeOpenChange={open => setSwipedCardId(open ? cardInstanceId : null)}
                onOpenMenu={anchor =>
                  setOpenCardMenu({ session, sectionId: section.id, orderedSectionKeys: orderedKeys, anchor })}
                onStartDrag={({ pointerId, y }) => startCardDrag(session, canonical, section.id, pointerId, y)}
                onMoveDelta={delta =>
                  onMoveSessionByDelta({
                    ref: session.ref,
                    sectionId: section.id,
                    orderedSectionKeys: orderedKeys,
                    delta,
                  })}
              />
            )
            return (
              <CoordinatorCardShell
                key={cardInstanceId}
                coordinatorKey={canonical}
                card={cardEl}
                treeProps={{
                  t,
                  childrenSessions: coord.children,
                  activeCount: coord.activeCount,
                  collapsed: coord.collapsed,
                  org,
                  runtimeTargets,
                  meshCatalog,
                  selectedKey,
                  activeProjectionKey,
                  activeSessionProjection,
                  openMenuSessionKey: openCardMenu?.sectionId === section.id
                    ? key(openCardMenu.session.ref)
                    : undefined,
                  onToggleCollapsed: coord.toggle,
                  onSelectSession: ref => {
                    setSwipedCardId(null)
                    onSelectSession(ref)
                  },
                  onOpenInRightDock,
                  onOpenMenu: (child, anchor) =>
                    setOpenCardMenu({ session: child, sectionId: section.id, orderedSectionKeys: orderedKeys, anchor }),
                }}
              />
            )
          })}
        {(showExpandMore || loadingThisSection) && (
          <SidebarExpandMoreRow
            t={t}
            kind='group'
            sectionId={section.id}
            loading={loadingThisSection}
            onClick={() => handleExpandGroup(section, section.items.length)}
          />
        )}
      </div>
    )
  }

  return (
    <aside ref={sidebarRef} className='cx-chat-list' aria-label={t('sessions')}>
      {notices}
      <ListToolbar
        t={t}
        groupMode={org.groupMode}
        onGroupModeChange={onGroupModeChange}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        filter={filter}
        onFilterChange={onFilterChange}
        onSearchSubmit={onSearchSubmit}
        archivedCount={archivedKeys.size}
        archivedOpen={archivedOpen}
        onArchivedOpenChange={onArchivedOpenChange}
        canTaskControl={canTaskControl}
        headerActionsHosted={headerActionsHosted}
        moreMenuToggleSeq={moreMenuToggleSeq}
        sidebarContainerRef={sidebarRef}
        showInlineCollapse={showInlineCollapse}
        onCollapseList={onCollapseList}
        onExpandAllSections={onSetAllSectionsCollapsed
          ? () => onSetAllSectionsCollapsed(sectionIds, false)
          : undefined}
        onCollapseAllSections={onSetAllSectionsCollapsed
          ? () => onSetAllSectionsCollapsed(sectionIds, true)
          : undefined}
        onOpenDisplayRules={() => setRulesDialogOpen(true)}
        onRefreshList={onRefreshList}
        sidebarFilters={sidebarFilters}
        filterTrayOpen={filterTrayOpen}
        onFilterTrayOpenChange={setFilterTrayOpen}
      />

      {!archivedOpen && (
        <DisplayRulesActiveBar
          t={t}
          mode={displayRulesConfig.mode}
          totalHiddenCount={rulesResult.totalHiddenCount}
          activeRuleCount={rulesResult.activeRuleCount}
          bypass={rulesBypass}
          onToggleBypass={() => setRulesBypass(current => !current)}
          onOpenManage={() => setRulesDialogOpen(true)}
        />
      )}

      {!archivedOpen && canCreate && (
        <div className='cx-new-chat-pinned-wrap'>
          <button
            type='button'
            className='cx-new-chat-row'
            disabled={busy}
            aria-label={t('new.chat')}
            aria-current={creating ? 'page' : undefined}
            aria-pressed={creating}
            onClick={() => onOpenCreate()}
          >
            <span className='cx-new-chat-row-icon'>
              <Icon name='create' className='cx-btn-icon' aria-hidden='true' />
            </span>
            <span className='cx-new-chat-row-label'>{t('new.chat')}</span>
          </button>
        </div>
      )}

      {archivedOpen
        ? (
          <ArchivedList
            t={t}
            records={archivedRecords}
            catalogArchivedSessions={archivedCatalogSessions}
            org={org}
            runtimeTargets={runtimeTargets}
            selectedKey={selectedKey}
            filter={filter}
            canTaskControl={canTaskControl}
            busy={busy}
            onSelectSession={onSelectSession}
            onRestore={onArchiveOrRestore}
            onRequestDelete={onDeleteSession ? session => setPendingDeleteSession(session) : undefined}
          />
        )
        : (
          <div
            ref={listScrollRef}
            className='cx-list-scroll'
            data-dragging={activeDrag ? 'true' : undefined}
            onScroll={event => {
              savedScrollTopRef.current = event.currentTarget.scrollTop
            }}
            onClick={() => {
              if (swipedCardId) setSwipedCardId(null)
            }}
            onContextMenu={event => {
              if (event.shiftKey) return
              const target = event.target instanceof Element ? event.target : null
              if (target?.closest('.cx-conversation-item, .cx-group-header, .cx-group-expand-more, input, textarea')) {
                return
              }
              event.preventDefault()
              setOpenCardMenu(null)
              setSidebarContextMenu({ kind: 'blank', x: event.clientX, y: event.clientY })
            }}
          >
            {showInitialLoading
                || ((sections.length === 0
                  || (totalVisibleSessions === 0 && org.groups.length === 0 && !hasMetadataBackedSections))
                  && loadingServerFilter && !unavailable)
              ? (
                <HostLoadingState
                  variant='panel'
                  size='sm'
                  label={t('list.loading')}
                  delayed={showInitialLoading}
                  fallback={
                    <div className='cx-list-skeleton' role='status' aria-label={t('list.loading')}>
                      {(showInitialLoading ? [0, 1, 2, 3] : [0, 1, 2]).map(i => (
                        <span key={i} className='cx-list-skeleton-row' />
                      ))}
                    </div>
                  }
                />
              )
              : sections.length === 0
                  || (totalVisibleSessions === 0 && org.groups.length === 0 && !hasMetadataBackedSections)
              ? (
                <p className='cx-list-empty'>
                  {unavailable
                    ? t('no.connection')
                    : filter.trim()
                    ? t('list.empty.search')
                    : sidebarFiltersActive
                    ? t('sidebar.filter.empty.results')
                    : t('empty')}
                </p>
              )
              : sections.map(section => {
                const orderedKeys = section.items.map(item => key(item.ref))
                const isProjectRoot = section.kind === 'project-root' && Boolean(section.children?.length)
                const isPinnedWithProjects = section.kind === 'pinned' && Boolean(section.children?.length)
                const hasNestedChildren = isProjectRoot || isPinnedWithProjects
                const projectRootSlice = isProjectRoot && section.children
                  ? resolveVisibleSlice({
                    sectionId: section.id,
                    sectionKind: section.kind,
                    items: section.children,
                    expandedLimits,
                    hasMore,
                    searchActive,
                    sidebarFiltersActive,
                    completeMetadata: hasCompleteProjectMeta,
                  })
                  : undefined
                const visibleChildren = isProjectRoot
                  ? (projectRootSlice?.visible ?? [])
                  : isPinnedWithProjects
                  ? (section.children ?? [])
                  : []
                const itemSlice = isProjectRoot
                  ? undefined
                  : resolveVisibleSlice({
                    sectionId: section.id,
                    sectionKind: section.kind,
                    items: section.items,
                    expandedLimits,
                    hasMore,
                    searchActive,
                    sidebarFiltersActive,
                    expectedTotal: section.expectedCount,
                    serverExhausted: exhaustedSections?.has(section.id),
                  })
                const dropSectionCount = isProjectRoot
                  ? visibleChildren.length
                  : (itemSlice?.visible.length ?? 0) + visibleChildren.length
                const isDropSectionTarget = activeDrag?.dropTarget?.sectionId === section.id
                const isRenaming = section.groupId !== undefined && renamingGroupId === section.groupId
                return (
                  <section
                    key={section.id}
                    className='cx-group-section'
                    data-depth='1'
                    data-drop-section={isProjectRoot ? undefined : section.id}
                    data-section-kind={section.kind}
                    data-section-count={dropSectionCount}
                    data-drop-over={isDropSectionTarget && section.items.length === 0 ? 'true' : undefined}
                  >
                    <SidebarGroupHeader
                      t={t}
                      section={section}
                      icon={renderSectionIcon(section)}
                      remoteOnlyPeers={resolveRemoteOnlySectionPeers(section, meshCatalog)}
                      canCreate={canCreate}
                      busy={busy}
                      isMenuOpen={sidebarContextMenu?.kind === 'group' && sidebarContextMenu.section.id === section.id}
                      isRenaming={isRenaming}
                      renameDraft={renameDraft}
                      renameInputRef={renameInputRef}
                      onRenameDraftChange={setRenameDraft}
                      onSubmitRename={submitRename}
                      onCancelRename={() => setRenamingGroupId(null)}
                      onToggleSection={handleToggleSection}
                      onOpenCreate={onOpenCreate}
                      onOpenContextMenu={openGroupContextMenu}
                      onToggleMoreMenu={toggleGroupMoreMenu}
                    />

                    {!section.collapsed && hasNestedChildren && visibleChildren.length > 0 && (
                      <div className='cx-project-tree-children'>
                        {visibleChildren.map(child => {
                          const childOrderedKeys = child.items.map(item => key(item.ref))
                          const childSlice = resolveVisibleSlice({
                            sectionId: child.id,
                            sectionKind: child.kind,
                            items: child.items,
                            expandedLimits,
                            hasMore,
                            searchActive,
                            sidebarFiltersActive,
                            expectedTotal: child.expectedCount,
                            serverExhausted: exhaustedSections?.has(child.id),
                          })
                          const childDropTarget = activeDrag?.dropTarget?.sectionId === child.id
                          return (
                            <section
                              key={child.id}
                              className='cx-group-section'
                              data-depth='2'
                              data-drop-section={child.id}
                              data-section-kind={child.kind}
                              data-section-count={childSlice.visible.length}
                              data-drop-over={childDropTarget && child.items.length === 0 ? 'true' : undefined}
                            >
                              <SidebarGroupHeader
                                t={t}
                                section={child}
                                icon={renderSectionIcon(child)}
                                remoteOnlyPeers={resolveRemoteOnlySectionPeers(child, meshCatalog)}
                                canCreate={canCreate}
                                busy={busy}
                                isMenuOpen={sidebarContextMenu?.kind === 'group'
                                  && sidebarContextMenu.section.id === child.id}
                                onToggleSection={handleToggleSection}
                                onOpenCreate={onOpenCreate}
                                onOpenContextMenu={openGroupContextMenu}
                                onToggleMoreMenu={toggleGroupMoreMenu}
                              />
                              {!child.collapsed
                                && renderSectionItems(
                                  child,
                                  childSlice.visible,
                                  childOrderedKeys,
                                  childSlice.showExpandMore,
                                )}
                            </section>
                          )
                        })}
                        {isProjectRoot && projectRootSlice?.showExpandMore && (
                          <SidebarExpandMoreRow
                            t={t}
                            kind='project-root'
                            sectionId={section.id}
                            loading={isTargetLoading(section.id)}
                            onClick={() => handleExpandGroup(section, section.children!.length)}
                          />
                        )}
                      </div>
                    )}

                    {!section.collapsed && !isProjectRoot && itemSlice
                      && (!isPinnedWithProjects || section.items.length > 0)
                      && renderSectionItems(section, itemSlice.visible, orderedKeys, itemSlice.showExpandMore)}
                  </section>
                )
              })}
          </div>
        )}

      {openCardMenu && (() => {
        const canonical = key(openCardMenu.session.ref)
        const meta = org.sessions[canonical]
        const nativePinned = readNativeSessionMetadata(openCardMenu.session).pinned
        const pinned = isSessionPinned(org, openCardMenu.session)
        const nativeBucket = hasNativeBucketMetadata(openCardMenu.session)
        const hasActiveNativeBucket = nativeBucket && !meta?.groupId && !meta?.unassignedGroup
        const idx = openCardMenu.orderedSectionKeys.indexOf(canonical)
        const menuControlCaps = resolveSessionControlCapabilities({
          supportedCapabilities: canTaskControl ? ['tasks.control'] : [],
          session: openCardMenu.session,
        })
        const menuArchiveSupport = resolveSessionArchiveSupport({
          session: openCardMenu.session,
          controlCaps: menuControlCaps,
          archivedRecord: org.archivedSessions[canonical],
        })
        const localArchiveAction = menuArchiveSupport.mode === 'local'
          ? (menuArchiveSupport.canRestore
            ? 'restore' as const
            : menuArchiveSupport.canArchive
            ? 'archive' as const
            : undefined)
          : undefined
        return (
          <ConversationCardMenu
            t={t}
            session={openCardMenu.session}
            anchor={openCardMenu.anchor}
            customTitle={meta?.customTitle}
            groups={org.groups}
            currentGroupId={meta?.groupId ?? null}
            hasActiveNativeBucket={hasActiveNativeBucket}
            isPinned={pinned}
            isNestedChannelTask={channelTaskHierarchy.parentKeyByChildKey.has(canonical)}
            tags={meta?.tags ?? []}
            allTags={allTags}
            canMoveUp={idx > 0}
            canMoveDown={idx >= 0 && idx < openCardMenu.orderedSectionKeys.length - 1}
            capabilities={menuControlCaps}
            localArchiveAction={localArchiveAction}
            busy={busy}
            initialMode={openCardMenu.initialMode}
            resolveSessionLink={resolveSessionLink}
            onClose={restoreFocus => {
              const restore = openCardMenu.anchor.restoreFocus
              setOpenCardMenu(null)
              if (restoreFocus) requestAnimationFrame(() => restore?.())
            }}
            onOpenInRightDock={onOpenInRightDock ? () => onOpenInRightDock(openCardMenu.session) : undefined}
            onTogglePin={() => onTogglePin(openCardMenu.session.ref, nativePinned)}
            onSetCustomTitle={onSetSessionCustomTitle
              ? title => onSetSessionCustomTitle(openCardMenu.session.ref, title)
              : undefined}
            onSetGroup={groupId => onSetSessionGroup(openCardMenu.session.ref, groupId, nativeBucket)}
            onCreateGroupAndMove={name => {
              onCreateGroupAndMove(name, openCardMenu.session.ref)
              if (org.groupMode !== 'custom') onGroupModeChange('custom')
            }}
            onSetTags={nextTags => onSetSessionTags(openCardMenu.session.ref, nextTags)}
            onMoveDelta={delta =>
              onMoveSessionByDelta({
                ref: openCardMenu.session.ref,
                sectionId: openCardMenu.sectionId,
                orderedSectionKeys: openCardMenu.orderedSectionKeys,
                delta,
              })}
            onRenameNative={onRenameSessionNative
              ? title => onRenameSessionNative(openCardMenu.session, title)
              : undefined}
            onFork={onForkSession ? () => onForkSession(openCardMenu.session) : undefined}
            onArchiveOrRestore={() => onArchiveOrRestore(openCardMenu.session)}
            onRequestDelete={onDeleteSession ? () => setPendingDeleteSession(openCardMenu.session) : undefined}
            onError={onMenuError}
          />
        )
      })()}

      {sidebarContextMenu && (
        <SidebarContextMenu
          t={t}
          state={sidebarContextMenu}
          canCreate={canCreate}
          busy={busy}
          onClose={restoreFocus => {
            const restore = sidebarContextMenu.kind === 'group' ? sidebarContextMenu.restoreFocus : undefined
            setSidebarContextMenu(null)
            if (restoreFocus) requestAnimationFrame(() => restore?.())
          }}
          onOpenCreate={() => onOpenCreate()}
          onCreateGroup={onCreateGroup
            ? name => {
              onCreateGroup(name)
              if (org.groupMode !== 'custom') onGroupModeChange('custom')
            }
            : undefined}
          onToggleSectionCollapsed={onToggleSectionCollapsed}
          onStartRenameGroup={(groupId, label) => {
            setRenamingGroupId(groupId)
            setRenameDraft(label)
          }}
          onDeleteGroup={onDeleteGroup}
          isProjectPinned={sectionId => isProjectPinned(org, sectionId)}
          onToggleProjectPin={onToggleProjectPin}
          onHideGroup={handleHideGroup}
          rulesMode={displayRulesConfig.mode}
          isGroupWhitelisted={label => isGroupInWhitelist(displayRulesConfig, label)}
          onExpandAllSections={onSetAllSectionsCollapsed
            ? () => onSetAllSectionsCollapsed(sectionIds, false)
            : undefined}
          onCollapseAllSections={onSetAllSectionsCollapsed
            ? () => onSetAllSectionsCollapsed(sectionIds, true)
            : undefined}
          onOpenDisplayRules={() => setRulesDialogOpen(true)}
          onRefreshList={onRefreshList}
        />
      )}

      <DisplayRulesDialog
        t={t}
        open={rulesDialogOpen}
        config={displayRulesConfig}
        onChangeConfig={updateDisplayRulesConfig}
        onClose={() => setRulesDialogOpen(false)}
      />

      {pendingDeleteSession && (
        <DeleteSessionDialog
          t={t}
          open={true}
          sessionRef={pendingDeleteSession.ref}
          displayName={org.sessions[key(pendingDeleteSession.ref)]?.customTitle
            || displayTitle(pendingDeleteSession.title, pendingDeleteSession.ref.remoteSessionId)}
          nativeTitle={displayTitle(pendingDeleteSession.title, pendingDeleteSession.ref.remoteSessionId)}
          busy={busy}
          onClose={() => setPendingDeleteSession(null)}
          onConfirm={async () => {
            if (onDeleteSession) await onDeleteSession(pendingDeleteSession)
          }}
        />
      )}
    </aside>
  )
}
