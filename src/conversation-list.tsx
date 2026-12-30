import { lazy, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import type { CordisXModelDescriptor, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { Icon } from 'cordisx/ui'
import { filterLocallyArchivedSessions } from './archived-sessions.js'
import { buildChannelTaskHierarchy } from './channel-task.js'
import { CoordinatorCardShell, resolveCoordinatorCardProps } from './channel-task-ui.js'
import { ConversationCard } from './conversation-card.js'
import type { OpenCardMenu } from './conversation-list-card-menu-host.js'
import {
  buildUnhideAllHandler,
  DisplayRulesActiveBar,
  FocusViewEmptyState,
  useFocusViewState,
} from './display-rules-active-bar.js'
import { ConversationListOverlays } from './conversation-list-overlays.js'
import { useSidebarMultiSelect } from './use-sidebar-multiselect.js'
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
import { useLiveMeshStatusPeers } from './mesh-live-peers.js'
import { useConversationsUiPreferences } from './conversations-ui-preferences.js'
import type { ConversationsSidebarFilterRegistryService } from './conversation-sidebar-filter-contract.js'
import type { SidebarContextMenuState } from './sidebar-context-menu.js'
import { SidebarExpandMoreRow } from './sidebar-expand-more-row.js'
import type { CreateChatIntent } from './sidebar-group-actions.js'
import {
  type GroupMoreMenuTrigger,
  renderSectionIcon,
  SidebarGroupHeader,
  summarizeSidebarSections,
  useSidebarSectionPagination,
} from './sidebar-group-header.js'
import { resolveVisibleSlice } from './sidebar-group-pagination.js'
import { clearSidebarDisplayRulesStorage, readSidebarDisplayRulesConfig } from './sidebar-display-rules.js'
import {
  type ExtendedTasksListInput,
  type NativeGroupDescriptor,
  type NativeProjectDescriptor,
  readNativeSessionMetadata,
} from './native-session-metadata.js'
import {
  addQuickActivityRuleToState,
  applyUnifiedSidebarRules,
  getSidebarRulesState,
  GLOBAL_RULES_SCOPE,
  hiddenSubgroupSectionId,
  migrateLegacyDisplayRules,
  type SidebarRulesState,
  toggleGroupRuleInOrg,
} from './organization-hidden-rules.js'
import {
  buildConversationSections,
  collectAllTags,
  type ConversationSection,
  isSectionCollapsed,
  isSessionPinned,
  matchesSessionSearch,
} from './organization.js'
const LazyArchivedList = lazy(async () => ({ default: (await import('./archived-list.js')).ArchivedList }))
import { SidebarHiddenSubgroup } from './sidebar-hidden-subgroup.js'
import { isOfflineSubgroupCollapsed, resolveSectionDisplaySlice } from './sidebar-offline-partition.js'
import { SidebarOfflineSubgroup } from './sidebar-offline-subgroup.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { resolveSessionControlCapabilities } from './session-menu-actions.js'
import { key, type Ref } from './session.js'
import type { ConversationListProps as Props } from './conversation-list-props.js'
import { useConversationListDrag } from './use-conversation-list-drag.js'
import { resolveSectionDragAttrs, useSidebarSectionDrag } from './use-sidebar-section-drag.js'
import {
  resolveSidebarCatalogMeta,
  type ServerFilteredCatalogMeta,
  useSidebarFilters,
  useSidebarServerQuerySync,
} from './use-sidebar-filters.js'

export function ConversationList({
  t,
  hostId,
  notices,
  sessions,
  activeSessionProjection,
  archivedCatalogSessions = [],
  nativeGroups = [],
  nativeProjects = [],
  ungroupedCount,
  serverFilterMeta,
  ancestorsByHeadKey,
  models,
  runtimeTargets,
  org,
  selected,
  openSessionKeys,
  creating,
  filter,
  meshNodeFilter: controlledMeshNodeFilter,
  onMeshNodeFilterChange,
  sidebarFilterRegistry,
  defaultFilterTrayOpen = false,
  autoCollapseOffline: controlledAutoCollapseOffline,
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
  focusViewToggleSeq = 0,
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
  onOpenInSplit,
  onWorkbenchExternalDragMove,
  onWorkbenchExternalDragCommit,
  resolveSessionLink,
  onArchiveOrRestore,
  onRenameSessionNative,
  onForkSession,
  onDeleteSession,
  onCopySessionMarkdown,
  onMenuFeedback,
  onSetSessionCustomTitle,
  onMenuError,
  onGroupModeChange,
  onCreateGroup,
  onCreateGroupAndMove,
  onRenameGroup,
  onDeleteGroup,
  onToggleProjectPin,
  onToggleSectionCollapsed,
  onReorderSections,
  onSetAllSectionsCollapsed,
  onTogglePin,
  onHideSession,
  onUnhideSession,
  onUnhideAllInSection,
  onSetSidebarRules,
  onBatchHideSessions,
  onBatchSetSessionGroup,
  onBatchCreateGroupAndMove,
  onBatchAddSessionTag,
  onBatchArchiveSessions,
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
  const [rulesBypass, setRulesBypass] = useState(false)
  const [rulesDialogScope, setRulesDialogScope] = useState<string | null>(null)
  const migratedLegacyRulesRef = useRef(false)
  const [pendingDeleteSession, setPendingDeleteSession] = useState<CordisXSessionSummary | null>(null)
  const [collapsedCoordinators, setCollapsedCoordinators] = useState<Readonly<Record<string, boolean>>>({})
  const [expandedOfflineSubgroups, setExpandedOfflineSubgroups] = useState<Readonly<Record<string, boolean>>>({})
  const uiPrefs = useConversationsUiPreferences()
  const effectiveAutoCollapseOffline = (controlledAutoCollapseOffline ?? uiPrefs.autoCollapseOffline) && catalogLoaded

  const [filterTrayOpen, setFilterTrayOpen] = useState(defaultFilterTrayOpen)
  const sidebarRef = useRef<HTMLElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const savedScrollTopRef = useRef(0)

  const baseMeshCatalog = buildMeshNodeCatalog({ targets: runtimeTargets, models, sessions })
  const liveMeshStatusPeers = useLiveMeshStatusPeers(baseMeshCatalog.hasMeshPeers)
  const sidebarFilters = useSidebarFilters({
    t,
    hostId,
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
    extraExternalPeers: liveMeshStatusPeers,
  })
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

  const catalogMeta = resolveSidebarCatalogMeta({
    sidebarFiltersActive: sidebarFilters.hasActiveFilters,
    serverQueryProviderIds: sidebarFilters.serverQuery.providerIds,
    serverQueryNodeIds: sidebarFilters.serverQuery.nodeIds,
    allActiveFiltersServerBacked: sidebarFilters.activeItems.every(i =>
      typeof i.contribution.toServerQuery === 'function'
    ),
    nativeGroups,
    nativeProjects,
    ungroupedCount,
    serverFilterMeta,
  })
  const rawSections = buildConversationSections({
    sessions: activeFilteredSessions,
    org,
    models,
    runtimeTargets,
    ...catalogMeta,
    ancestorsByHeadKey,
    t,
    searchTerm: filter,
  })
  useEffect(() => {
    if (migratedLegacyRulesRef.current || !onSetSidebarRules) return
    migratedLegacyRulesRef.current = true
    const legacy = readSidebarDisplayRulesConfig()
    if (legacy.rules.length === 0) return
    const { nextOrg, migrated } = migrateLegacyDisplayRules(org, legacy)
    if (migrated && nextOrg.sidebarRules) onSetSidebarRules(nextOrg.sidebarRules)
    clearSidebarDisplayRulesStorage()
  }, [onSetSidebarRules, org])

  const rulesResult = applyUnifiedSidebarRules({
    sections: rawSections,
    org,
    runtimeTargets,
    meshCatalog,
    bypass: rulesBypass,
  })
  const { focusView, toggleFocusView, applyFocusView } = useFocusViewState(hostId, focusViewToggleSeq)
  const sections = applyFocusView(rulesResult.sections, org, focusView && !archivedOpen)
  const sidebarRulesState = getSidebarRulesState(org)
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections

  const updateSidebarRules = (next: SidebarRulesState) => {
    onSetSidebarRules?.(next)
    if (next.rules.every(r => r.action === 'subgroup')) setRulesBypass(false)
  }

  const handleHideGroup = (groupLabel: string) => {
    const nextOrg = toggleGroupRuleInOrg(org, groupLabel)
    updateSidebarRules(getSidebarRulesState(nextOrg))
    setRulesBypass(false)
  }

  const handleQuickAddActivityRule = (
    sec: ConversationSection,
    match: 'within_days' | 'older_than_days',
    days: number,
    action: 'only' | 'subgroup',
  ) => {
    const next = onSetSidebarRules
      ? addQuickActivityRuleToState(getSidebarRulesState(org), sec, match, days, action)
      : undefined
    if (next) {
      updateSidebarRules(next)
      setRulesBypass(false)
    }
  }

  const allTags = collectAllTags(org)
  const archivedRecords = Object.values(org.archivedSessions)
  const archivedKeys = new Set([
    ...archivedRecords.map(r => key(r.ref)),
    ...archivedCatalogSessions.map(s => key(s.ref)),
  ])
  const selectedKey = !creating && selected ? key(selected) : undefined
  const multiSelect = useSidebarMultiSelect({ sections, archivedOpen, selectedKey })
  const handleUnhideAll = buildUnhideAllHandler({ org, runtimeTargets, meshCatalog, onUnhideAllInSection })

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
    onMoveSession,
    onBeforeStartDrag: () => {
      setSwipedCardId(null)
      setOpenCardMenu(null)
    },
    onExternalDragMove: onWorkbenchExternalDragMove,
    onExternalDragCommit: onWorkbenchExternalDragCommit,
  })
  const canReorderSections = !filter.trim() && !archivedOpen && !busy && !multiSelect.hasSelection
    && Boolean(onReorderSections) && !activeDrag
  const { activeSectionDrag, handleSectionPointerDown, shouldSuppressHeaderClick } = useSidebarSectionDrag({
    listScrollRef,
    groupMode: org.groupMode,
    enabled: canReorderSections,
    onReorderSections,
    onBeforeStartDrag: () => {
      setSwipedCardId(null)
      setOpenCardMenu(null)
      setSidebarContextMenu(null)
    },
  })

  const submitRename = (groupId: string) => {
    const clean = renameDraft.trim()
    if (clean) onRenameGroup(groupId, clean)
    setRenamingGroupId(null)
    setRenameDraft('')
  }

  const { totalVisibleSessions, hasMetadataBackedSections, hasCompleteProjectMeta, sectionIds } =
    summarizeSidebarSections(sections, catalogMeta.nativeProjects)
  const showInitialLoading = !unavailable && !catalogLoaded && sessions.length === 0
  const searchActive = filter.trim().length > 0
  const { expandedLimits, isTargetLoading, handleToggleSection, handleExpandGroup } = useSidebarSectionPagination({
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

  const toggleOfflineSubgroup = (offlineSectionId: string) => {
    setExpandedOfflineSubgroups(prev => ({ ...prev, [offlineSectionId]: !prev[offlineSectionId] }))
  }

  const activeProjectionKey = activeSessionProjection ? key(activeSessionProjection.ref) : undefined
  const renderSectionItems = (
    section: ConversationSection,
    visibleItems: readonly CordisXSessionSummary[],
    orderedKeys: readonly string[],
    showExpandMore: boolean,
    subgroupKind: 'none' | 'hidden' | 'offline' = 'none',
    offlineItems: readonly CordisXSessionSummary[] = [],
  ) => {
    const isSubgroup = subgroupKind !== 'none'
    const isHiddenList = subgroupKind === 'hidden'
    const loadingThisSection = !isSubgroup && isTargetLoading(section.id)
    const hiddenItems = !isSubgroup ? (section.hiddenItems ?? []) : []
    const showEmptyHint = !isSubgroup && visibleItems.length === 0 && offlineItems.length === 0
      && hiddenItems.length === 0 && !showExpandMore && !loadingThisSection
    const triggerUnhideAll = () => handleUnhideAll?.(section)
    const listClassName = isHiddenList
      ? 'cx-hidden-subgroup-list'
      : subgroupKind === 'offline'
      ? 'cx-offline-subgroup-list'
      : 'cx-group-items'
    const offlineState = !isSubgroup && offlineItems.length > 0
      ? isOfflineSubgroupCollapsed({
        sectionId: section.id,
        offlineItems,
        selectedKey,
        searchActive,
        expandedMap: expandedOfflineSubgroups,
        childrenByParentKey: channelTaskHierarchy.childrenByParentKey,
      })
      : undefined
    return (
      <div className={listClassName}>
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
            const dropIndicator = !isSubgroup && activeDrag?.dropTarget?.sectionId === section.id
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
                cardIndex={isSubgroup ? -1 : index}
                runtime={runtime}
                meshPeer={meshPeer}
                isSelected={selectedKey === canonical}
                isMultiSelected={!isSubgroup && multiSelect.isSelected(canonical)}
                isOpenInSplit={Boolean(openSessionKeys?.has(canonical))}
                isPinned={pinned}
                tags={meta?.tags ?? []}
                isSwipedOpen={swipedCardId === cardInstanceId}
                isMenuOpen={openCardMenu !== null && key(openCardMenu.session.ref) === canonical
                  && openCardMenu.sectionId === section.id}
                isDraggingSource={!isSubgroup && activeDrag?.sessionKey === canonical
                  && activeDrag.sourceSectionId === section.id}
                dropIndicator={dropIndicator}
                canTaskControl={canArchiveOrRestoreCard}
                canDrag={!isSubgroup}
                canMoveUp={index > 0}
                canMoveDown={index < visibleItems.length - 1}
                busy={busy}
                coordinatorTasks={coord.coordinatorTasks}
                onSelect={() => {
                  multiSelect.clear()
                  setSwipedCardId(null)
                  onSelectSession(session.ref)
                }}
                onMultiSelectClick={!isSubgroup ? mode => multiSelect.handleMultiSelect(canonical, mode) : undefined}
                onOpenInSplit={onOpenInSplit && selectedKey !== canonical
                  ? () => {
                    setSwipedCardId(null)
                    onOpenInSplit(session, 'right')
                  }
                  : undefined}
                onTogglePin={() => onTogglePin(session.ref, nativePinned)}
                onArchiveOrRestore={() => onArchiveOrRestore(session)}
                onSwipeOpenChange={open => setSwipedCardId(open ? cardInstanceId : null)}
                onOpenMenu={anchor =>
                  setOpenCardMenu({
                    session,
                    sectionId: section.id,
                    isHiddenInSection: isHiddenList,
                    orderedSectionKeys: orderedKeys,
                    anchor,
                  })}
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
                    setOpenCardMenu({
                      session: child,
                      sectionId: section.id,
                      isHiddenInSection: isHiddenList,
                      orderedSectionKeys: orderedKeys,
                      anchor,
                    }),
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
        {!isSubgroup && offlineState && offlineItems.length > 0 && (
          <SidebarOfflineSubgroup
            t={t}
            parentSectionId={section.id}
            collapsed={offlineState.collapsed}
            autoExpanded={offlineState.autoExpanded}
            offlineCount={offlineItems.length}
            onToggleCollapsed={toggleOfflineSubgroup}
          >
            {renderSectionItems(section, offlineItems, offlineItems.map(item => key(item.ref)), false, 'offline')}
          </SidebarOfflineSubgroup>
        )}
        {!isSubgroup && hiddenItems.length > 0 && (
          <SidebarHiddenSubgroup
            t={t}
            parentSectionId={section.id}
            collapsed={!searchActive && isSectionCollapsed(org, hiddenSubgroupSectionId(section.id))}
            hiddenCount={hiddenItems.length}
            onToggleCollapsed={onToggleSectionCollapsed}
            onOpenRules={() => setRulesDialogScope(section.id)}
            onUnhideAll={triggerUnhideAll}
          >
            {renderSectionItems(section, hiddenItems, hiddenItems.map(item => key(item.ref)), false, 'hidden')}
          </SidebarHiddenSubgroup>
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
        focusView={focusView}
        onToggleFocusView={toggleFocusView}
        sidebarContainerRef={sidebarRef}
        showInlineCollapse={showInlineCollapse}
        onCollapseList={onCollapseList}
        onExpandAllSections={onSetAllSectionsCollapsed
          ? () => onSetAllSectionsCollapsed(sectionIds, false)
          : undefined}
        onCollapseAllSections={onSetAllSectionsCollapsed
          ? () => onSetAllSectionsCollapsed(sectionIds, true)
          : undefined}
        onOpenDisplayRules={() => setRulesDialogScope(GLOBAL_RULES_SCOPE)}
        onRefreshList={onRefreshList}
        sidebarFilters={sidebarFilters}
        filterTrayOpen={filterTrayOpen}
        onFilterTrayOpenChange={setFilterTrayOpen}
      />

      {!archivedOpen && (
        <DisplayRulesActiveBar
          t={t}
          mode={sidebarRulesState.mode}
          totalHiddenCount={rulesResult.totalHiddenCount}
          activeRuleCount={rulesResult.activeFilterRuleCount}
          bypass={rulesBypass}
          onToggleBypass={() => setRulesBypass(current => !current)}
          onOpenManage={() => setRulesDialogScope(GLOBAL_RULES_SCOPE)}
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
          <Suspense fallback={null}>
            <LazyArchivedList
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
          </Suspense>
        )
        : (
          <div
            ref={listScrollRef}
            className='cx-list-scroll'
            data-dragging={activeDrag ? 'true' : undefined}
            data-section-dragging={activeSectionDrag ? 'true' : undefined}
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
                focusView && !unavailable && !filter.trim() && !sidebarFilters.hasActiveFilters
                  ? <FocusViewEmptyState t={t} onExit={toggleFocusView} />
                  : (
                    <p className='cx-list-empty'>
                      {unavailable
                        ? t('no.connection')
                        : filter.trim()
                        ? t('list.empty.search')
                        : sidebarFilters.hasActiveFilters
                        ? t('sidebar.filter.empty.results')
                        : t('empty')}
                    </p>
                  )
              )
              : sections.map(section => {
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
                    sidebarFiltersActive: sidebarFilters.hasActiveFilters,
                    completeMetadata: hasCompleteProjectMeta,
                  })
                  : undefined
                const visibleChildren = isProjectRoot
                  ? (projectRootSlice?.visible ?? [])
                  : isPinnedWithProjects
                  ? (section.children ?? [])
                  : []
                const sectionSlice = isProjectRoot
                  ? undefined
                  : resolveSectionDisplaySlice({
                    section,
                    meshCatalog,
                    autoCollapseOffline: effectiveAutoCollapseOffline,
                    expandedLimits,
                    hasMore,
                    searchActive,
                    sidebarFiltersActive: sidebarFilters.hasActiveFilters,
                    exhaustedSections,
                  })
                const dropSectionCount = isProjectRoot
                  ? visibleChildren.length
                  : (sectionSlice?.onlineSlice.visible.length ?? 0) + visibleChildren.length
                const sectionCollapsed = !searchActive && section.collapsed
                const displaySection = sectionCollapsed !== section.collapsed
                  ? { ...section, collapsed: sectionCollapsed }
                  : section
                const isDropSectionTarget = activeDrag?.dropTarget?.sectionId === section.id
                const isRenaming = section.groupId !== undefined && renamingGroupId === section.groupId
                const dragMeta = resolveSectionDragAttrs(activeSectionDrag, section, canReorderSections, isRenaming)
                return (
                  <section
                    key={section.id}
                    className='cx-group-section'
                    data-depth='1'
                    data-drop-section={isProjectRoot ? undefined : section.id}
                    data-section-kind={section.kind}
                    data-section-count={dropSectionCount}
                    data-drop-over={isDropSectionTarget && section.items.length === 0 ? 'true' : undefined}
                    {...dragMeta.attrs}
                  >
                    <SidebarGroupHeader
                      t={t}
                      section={displaySection}
                      icon={renderSectionIcon(displaySection)}
                      remoteOnlyPeers={resolveRemoteOnlySectionPeers(section, meshCatalog)}
                      canCreate={canCreate}
                      busy={busy}
                      isMenuOpen={sidebarContextMenu?.kind === 'group' && sidebarContextMenu.section.id === section.id}
                      isRenaming={isRenaming}
                      renameDraft={renameDraft}
                      renameInputRef={renameInputRef}
                      draggable={dragMeta.draggable}
                      onDragPointerDown={handleSectionPointerDown}
                      shouldSuppressClick={shouldSuppressHeaderClick}
                      onRenameDraftChange={setRenameDraft}
                      onSubmitRename={submitRename}
                      onCancelRename={() => setRenamingGroupId(null)}
                      onToggleSection={handleToggleSection}
                      onOpenCreate={onOpenCreate}
                      onOpenContextMenu={openGroupContextMenu}
                      onToggleMoreMenu={toggleGroupMoreMenu}
                    />

                    {!sectionCollapsed && hasNestedChildren && visibleChildren.length > 0 && (
                      <div className='cx-project-tree-children'>
                        {visibleChildren.map(child => {
                          const childCollapsed = !searchActive && child.collapsed
                          const displayChild = childCollapsed !== child.collapsed
                            ? { ...child, collapsed: childCollapsed }
                            : child
                          const childDisplay = resolveSectionDisplaySlice({
                            section: child,
                            meshCatalog,
                            autoCollapseOffline: effectiveAutoCollapseOffline,
                            expandedLimits,
                            hasMore,
                            searchActive,
                            sidebarFiltersActive: sidebarFilters.hasActiveFilters,
                            exhaustedSections,
                          })
                          const childDropTarget = activeDrag?.dropTarget?.sectionId === child.id
                          return (
                            <section
                              key={child.id}
                              className='cx-group-section'
                              data-depth='2'
                              data-drop-section={child.id}
                              data-section-kind={child.kind}
                              data-section-count={childDisplay.onlineSlice.visible.length}
                              data-drop-over={childDropTarget && child.items.length === 0 ? 'true' : undefined}
                            >
                              <SidebarGroupHeader
                                t={t}
                                section={displayChild}
                                icon={renderSectionIcon(displayChild)}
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
                              {!childCollapsed
                                && renderSectionItems(
                                  child,
                                  childDisplay.onlineSlice.visible,
                                  childDisplay.orderedKeys,
                                  childDisplay.onlineSlice.showExpandMore,
                                  'none',
                                  childDisplay.offlineItems,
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

                    {!sectionCollapsed && !isProjectRoot && sectionSlice
                      && (!isPinnedWithProjects || section.items.length > 0 || (section.hiddenItems?.length ?? 0) > 0)
                      && renderSectionItems(
                        section,
                        sectionSlice.onlineSlice.visible,
                        sectionSlice.orderedKeys,
                        sectionSlice.onlineSlice.showExpandMore,
                        'none',
                        sectionSlice.offlineItems,
                      )}
                  </section>
                )
              })}
          </div>
        )}

      <ConversationListOverlays
        t={t}
        org={org}
        rawSections={rawSections}
        sectionIds={sectionIds}
        allTags={allTags}
        selectedKey={selectedKey}
        archivedOpen={archivedOpen}
        canCreate={canCreate}
        canTaskControl={canTaskControl}
        busy={busy}
        runtimeTargets={runtimeTargets}
        meshCatalog={meshCatalog}
        nestedChannelTaskParentKeys={channelTaskHierarchy.parentKeyByChildKey}
        openCardMenu={openCardMenu}
        sidebarContextMenu={sidebarContextMenu}
        sidebarRulesState={sidebarRulesState}
        rulesDialogScope={rulesDialogScope}
        pendingDeleteSession={pendingDeleteSession}
        selectedMultiSessions={multiSelect.selectedSessions}
        onClearMultiSelect={multiSelect.clear}
        onCloseCardMenu={() => setOpenCardMenu(null)}
        onCloseContextMenu={() => setSidebarContextMenu(null)}
        onOpenRulesDialog={setRulesDialogScope}
        onCloseRulesDialog={() => setRulesDialogScope(null)}
        onRequestDeleteSession={setPendingDeleteSession}
        onCloseDeleteDialog={() => setPendingDeleteSession(null)}
        onStartRenameGroup={(groupId, label) => {
          setRenamingGroupId(groupId)
          setRenameDraft(label)
        }}
        onUpdateSidebarRules={updateSidebarRules}
        onHideGroup={handleHideGroup}
        onUnhideAllInSection={handleUnhideAll}
        onQuickAddActivityRule={onSetSidebarRules ? handleQuickAddActivityRule : undefined}
        resolveSessionLink={resolveSessionLink}
        onOpenCreate={onOpenCreate}
        onOpenInRightDock={onOpenInRightDock}
        onOpenInSplit={onOpenInSplit}
        onTogglePin={onTogglePin}
        onHideSession={onHideSession}
        onUnhideSession={onUnhideSession}
        onSetSessionCustomTitle={onSetSessionCustomTitle}
        onSetSessionGroup={onSetSessionGroup}
        onCreateGroup={onCreateGroup}
        onCreateGroupAndMove={onCreateGroupAndMove}
        onRenameGroup={onRenameGroup}
        onDeleteGroup={onDeleteGroup}
        onToggleProjectPin={onToggleProjectPin}
        onToggleSectionCollapsed={onToggleSectionCollapsed}
        onSetAllSectionsCollapsed={onSetAllSectionsCollapsed}
        onGroupModeChange={onGroupModeChange}
        onSetSessionTags={onSetSessionTags}
        onMoveSessionByDelta={onMoveSessionByDelta}
        onRenameSessionNative={onRenameSessionNative}
        onForkSession={onForkSession}
        onArchiveOrRestore={onArchiveOrRestore}
        onDeleteSession={onDeleteSession}
        onCopySessionMarkdown={onCopySessionMarkdown}
        onMenuFeedback={onMenuFeedback}
        onMenuError={onMenuError}
        onRefreshList={onRefreshList}
        onBatchHideSessions={onBatchHideSessions}
        onBatchSetSessionGroup={onBatchSetSessionGroup}
        onBatchCreateGroupAndMove={onBatchCreateGroupAndMove}
        onBatchAddSessionTag={onBatchAddSessionTag}
        onBatchArchiveSessions={onBatchArchiveSessions}
      />
    </aside>
  )
}
