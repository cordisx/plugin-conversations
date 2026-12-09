import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import { Button, Icon } from 'cordisx/ui'
import { ModelGlyph, RuntimeGlyph, SectionChevron } from './brand-icons.js'
import { computeDropTarget, type DropCardMetric, type DropSectionMetric, type DropTarget } from './card-gestures.js'
import { attachListDragController } from './card-gesture-controller.js'
import { ArchivedList } from './archived-list.js'
import { ConversationCard } from './conversation-card.js'
import { type CardMenuAnchor, ConversationCardMenu } from './conversation-card-menu.js'
import { DeleteSessionDialog } from './delete-session-dialog.js'
import { DisplayRulesActiveBar, DisplayRulesDialog } from './display-rules-dialog.js'
import { ComposerPopover } from './host-popover.js'
import { ListToolbar } from './list-toolbar.js'
import type { Copy } from './locales.js'
import { SidebarContextMenu, type SidebarContextMenuState } from './sidebar-context-menu.js'
import {
  applyDisplayRulesToSections,
  isGroupInWhitelist,
  readSidebarDisplayRulesConfig,
  type SidebarDisplayRulesConfig,
  toggleGroupRuleForMode,
  writeSidebarDisplayRulesConfig,
} from './sidebar-display-rules.js'
import {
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
  isSessionPinned,
  type OrganizationState,
} from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { resolveSessionControlCapabilities } from './session-menu-actions.js'
import { key, type Ref } from './session.js'

type ActiveDrag = {
  readonly session: CordisXSessionSummary
  readonly sessionKey: string
  readonly sourceSectionId: string
  readonly pointerId: number
  readonly dropTarget: DropTarget | null
}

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
  readonly archivedCatalogSessions?: readonly CordisXSessionSummary[]
  readonly nativeGroups?: readonly NativeGroupDescriptor[]
  readonly nativeProjects?: readonly NativeProjectDescriptor[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly org: OrganizationState
  readonly selected?: Ref
  readonly creating: boolean
  readonly filter: string
  readonly busy: boolean
  readonly catalogLoaded?: boolean
  readonly loadingMore?: boolean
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
  readonly onClearLoadMoreFailure?: () => void
  readonly onRefreshList?: () => void
  readonly onOpenCreate: () => void
  readonly onSelectSession: (ref: Ref) => void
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
  archivedCatalogSessions = [],
  nativeGroups = [],
  nativeProjects = [],
  models,
  runtimeTargets,
  org,
  selected,
  creating,
  filter,
  busy,
  catalogLoaded = true,
  loadingMore = false,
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
  onClearLoadMoreFailure,
  onRefreshList,
  onOpenCreate,
  onSelectSession,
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
  const [openGroupMenuId, setOpenGroupMenuId] = useState<string | null>(null)
  const [swipedCardId, setSwipedCardId] = useState<string | null>(null)
  const [openCardMenu, setOpenCardMenu] = useState<OpenCardMenu | null>(null)
  const [sidebarContextMenu, setSidebarContextMenu] = useState<SidebarContextMenuState | null>(null)
  const [displayRulesConfig, setDisplayRulesConfig] = useState<SidebarDisplayRulesConfig>(
    () => readSidebarDisplayRulesConfig(),
  )
  const [rulesBypass, setRulesBypass] = useState(false)
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false)
  const [pendingDeleteSession, setPendingDeleteSession] = useState<CordisXSessionSummary | null>(null)
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null)

  const sidebarRef = useRef<HTMLElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const listScrollRef = useRef<HTMLDivElement>(null)
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null)
  const savedScrollTopRef = useRef(0)
  const activeDragRef = useRef<ActiveDrag | null>(null)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore
  activeDragRef.current = activeDrag

  const rawSections = buildConversationSections({
    sessions,
    org,
    models,
    runtimeTargets,
    nativeGroups,
    nativeProjects,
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

  // Infinite scroll cursor pagination via IntersectionObserver.
  useEffect(() => {
    if (archivedOpen || !hasMore || loadingMore) return
    const sentinel = loadMoreSentinelRef.current
    const root = listScrollRef.current
    const Observer = sentinel?.ownerDocument.defaultView?.IntersectionObserver
    if (!sentinel || !Observer) return
    const observer = new Observer(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          onLoadMoreRef.current()
        }
      },
      { root, rootMargin: '180px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [archivedOpen, hasMore, loadingMore, sessions.length, sections.length])

  const measureDropTarget = (clientY: number): DropTarget | null => {
    const container = listScrollRef.current
    if (!container) return null
    const sectionMetrics: DropSectionMetric[] = []
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('[data-drop-section]'))) {
      const sectionId = el.dataset.dropSection
      if (!sectionId) continue
      const rect = el.getBoundingClientRect()
      const itemCount = Number(el.dataset.sectionCount ?? '0')
      sectionMetrics.push({ sectionId, top: rect.top, bottom: rect.bottom, itemCount })
    }
    const cardMetrics: DropCardMetric[] = []
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('[data-drop-card="true"]'))) {
      const sectionId = el.dataset.sectionId
      const cardIndex = Number(el.dataset.cardIndex ?? '-1')
      if (!sectionId || !Number.isFinite(cardIndex) || cardIndex < 0) continue
      const rect = el.getBoundingClientRect()
      cardMetrics.push({ sectionId, cardIndex, top: rect.top, bottom: rect.bottom })
    }
    return computeDropTarget(clientY, sectionMetrics, cardMetrics)
  }

  useEffect(() => {
    const container = listScrollRef.current
    if (!container) return
    const onScrollTouchMove = (event: TouchEvent) => {
      if (activeDragRef.current && event.cancelable) event.preventDefault()
    }
    container.addEventListener('touchmove', onScrollTouchMove, { passive: false })
    return () => {
      container.removeEventListener('touchmove', onScrollTouchMove)
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
      activeDragRef.current = null
    }
  }, [archivedOpen])

  const finishDrag = (commit: boolean) => {
    dragCleanupRef.current?.()
    dragCleanupRef.current = null
    const current = activeDragRef.current
    if (!current) return
    activeDragRef.current = null
    setActiveDrag(null)
    if (!commit || !current.dropTarget) return
    const targetSection = sectionsRef.current.find(s => s.id === current.dropTarget!.sectionId)
      ?? sectionsRef.current.flatMap(s => s.children ?? []).find(s => s.id === current.dropTarget!.sectionId)
    if (!targetSection) return
    onMoveSession({
      ref: current.session.ref,
      sourceSectionId: current.sourceSectionId,
      targetSectionId: current.dropTarget.sectionId,
      targetIndex: current.dropTarget.index,
      visibleKeysInTarget: targetSection.items.map(item => key(item.ref)),
      nativePinned: readNativeSessionMetadata(current.session).pinned,
      hasNativeBucket: hasNativeBucketMetadata(current.session),
    })
  }

  const startCardDrag = (
    session: CordisXSessionSummary,
    canonical: string,
    sourceSectionId: string,
    pointerId: number,
    y: number,
  ) => {
    dragCleanupRef.current?.()
    setSwipedCardId(null)
    setOpenCardMenu(null)
    const nextDrag: ActiveDrag = {
      session,
      sessionKey: canonical,
      sourceSectionId,
      pointerId,
      dropTarget: measureDropTarget(y),
    }
    activeDragRef.current = nextDrag
    setActiveDrag(nextDrag)
    dragCleanupRef.current = attachListDragController({
      win: window,
      scrollContainer: listScrollRef.current,
      pointerId,
      onMove: clientY => {
        const container = listScrollRef.current
        if (container) {
          const rect = container.getBoundingClientRect()
          if (clientY < rect.top + 36) container.scrollTop -= 12
          else if (clientY > rect.bottom - 36) container.scrollTop += 12
        }
        const nextTarget = measureDropTarget(clientY)
        const current = activeDragRef.current
        if (!current) return
        const updated = { ...current, dropTarget: nextTarget }
        activeDragRef.current = updated
        setActiveDrag(updated)
      },
      onCommit: () => finishDrag(true),
      onCancel: () => finishDrag(false),
    })
  }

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
  const sectionIds = sections.flatMap(s => [s.id, ...(s.children?.map(c => c.id) ?? [])])
  const showInitialLoading = !unavailable && !catalogLoaded && sessions.length === 0

  const renderSectionItems = (section: ConversationSection, orderedKeys: readonly string[]) => (
    <div className='cx-group-items'>
      {section.items.length === 0
        ? (
          <p className='cx-group-empty-drop'>
            {t('group.empty')}
          </p>
        )
        : section.items.map((session, index) => {
          const canonical = key(session.ref)
          const cardInstanceId = `${section.id}::${canonical}`
          const meta = org.sessions[canonical]
          const nativePinned = readNativeSessionMetadata(session).pinned
          const pinned = isSessionPinned(org, session)
          const runtime = resolveSessionRuntime(runtimeTargets, session)
          const cardControlCaps = resolveSessionControlCapabilities({
            supportedCapabilities: canTaskControl ? ['tasks.control'] : [],
            session,
          })
          const canArchiveOrRestoreCard = cardControlCaps.canArchive || cardControlCaps.canRestore
          const dropIndicator = activeDrag?.dropTarget?.sectionId === section.id
            ? (activeDrag.dropTarget.index === index
              ? 'before'
              : index === section.items.length - 1
                  && activeDrag.dropTarget.index >= section.items.length
              ? 'after'
              : null)
            : null
          return (
            <ConversationCard
              key={cardInstanceId}
              t={t}
              session={session}
              customTitle={meta?.customTitle}
              sectionId={section.id}
              cardIndex={index}
              runtime={runtime}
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
              canMoveDown={index < section.items.length - 1}
              busy={busy}
              onSelect={() => {
                setSwipedCardId(null)
                onSelectSession(session.ref)
              }}
              onTogglePin={() => onTogglePin(session.ref, nativePinned)}
              onArchiveOrRestore={() => onArchiveOrRestore(session)}
              onSwipeOpenChange={open => setSwipedCardId(open ? cardInstanceId : null)}
              onOpenMenu={anchor =>
                setOpenCardMenu({
                  session,
                  sectionId: section.id,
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
        })}
    </div>
  )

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
            onClick={onOpenCreate}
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
              const el = event.currentTarget
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
              if (distanceFromBottom > 240) {
                onClearLoadMoreFailure?.()
              }
              if (hasMore && !loadingMore && distanceFromBottom <= 180) {
                onLoadMoreRef.current()
              }
            }}
            onClick={() => {
              if (swipedCardId) setSwipedCardId(null)
            }}
            onContextMenu={event => {
              if (event.shiftKey) return
              const target = event.target instanceof Element ? event.target : null
              if (target?.closest('.cx-conversation-item, .cx-group-header, input, textarea')) return
              event.preventDefault()
              setOpenCardMenu(null)
              setSidebarContextMenu({ kind: 'blank', x: event.clientX, y: event.clientY })
            }}
          >
            {showInitialLoading
              ? (
                <div className='cx-list-skeleton' role='status' aria-label={t('list.loading')}>
                  <span className='cx-list-skeleton-row' />
                  <span className='cx-list-skeleton-row' />
                  <span className='cx-list-skeleton-row' />
                  <span className='cx-list-skeleton-row' />
                </div>
              )
              : sections.length === 0 || (totalVisibleSessions === 0 && org.groups.length === 0)
              ? (
                <p className='cx-list-empty'>
                  {unavailable
                    ? t('no.connection')
                    : filter.trim()
                    ? t('list.empty.search')
                    : t('empty')}
                </p>
              )
              : sections.map(section => {
                const orderedKeys = section.items.map(item => key(item.ref))
                const isProjectRoot = section.kind === 'project-root' && Boolean(section.children?.length)
                const projectChildCount = section.children?.length ?? 0
                const projectSessionCount = section.children?.reduce((sum, child) => sum + child.items.length, 0) ?? 0
                const badgeCount = isProjectRoot ? projectChildCount : section.items.length
                const isDropSectionTarget = activeDrag?.dropTarget?.sectionId === section.id
                const isRenaming = section.groupId !== undefined && renamingGroupId === section.groupId
                return (
                  <section
                    key={section.id}
                    className='cx-group-section'
                    data-depth='1'
                    data-drop-section={isProjectRoot ? undefined : section.id}
                    data-section-kind={section.kind}
                    data-section-count={badgeCount}
                    data-drop-over={isDropSectionTarget && section.items.length === 0 ? 'true' : undefined}
                  >
                    <div
                      className='cx-group-header'
                      onContextMenu={event => {
                        if (event.shiftKey) return
                        if (event.target instanceof Element && event.target.closest('input, textarea')) return
                        event.preventDefault()
                        event.stopPropagation()
                        setOpenCardMenu(null)
                        setSidebarContextMenu({ kind: 'group', x: event.clientX, y: event.clientY, section })
                      }}
                    >
                      {isRenaming && section.groupId
                        ? (
                          <div className='cx-group-rename-row'>
                            <input
                              ref={renameInputRef}
                              className='cx-inline-text-input'
                              aria-label={t('group.rename')}
                              maxLength={48}
                              value={renameDraft}
                              onChange={e => setRenameDraft(e.currentTarget.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                  e.preventDefault()
                                  submitRename(section.groupId!)
                                } else if (e.key === 'Escape') {
                                  e.preventDefault()
                                  setRenamingGroupId(null)
                                }
                              }}
                            />
                            <Button
                              variant='secondary'
                              disabled={!renameDraft.trim()}
                              onClick={() => submitRename(section.groupId!)}
                            >
                              {t('group.save')}
                            </Button>
                          </div>
                        )
                        : (
                          <>
                            <button
                              type='button'
                              className='cx-group-toggle'
                              aria-expanded={!section.collapsed}
                              aria-label={isProjectRoot
                                ? `${section.label} (${projectChildCount} ${
                                  t('rules.projects.count')
                                } · ${projectSessionCount})`
                                : `${section.label} (${section.items.length})`}
                              title={isProjectRoot
                                ? `${section.label} · ${projectChildCount} ${
                                  t('rules.projects.count')
                                } (${projectSessionCount})`
                                : section.projectPath
                                ? `${section.label} · ${section.projectPath}`
                                : section.label}
                              onClick={() => onToggleSectionCollapsed(section.id)}
                            >
                              <span className='cx-group-icon-slot' aria-hidden='true'>
                                {renderSectionIcon(section)}
                              </span>
                              <span className='cx-group-heading'>
                                <span className='cx-group-title'>{section.label}</span>
                                <span className='cx-group-count'>{badgeCount}</span>
                                <SectionChevron collapsed={section.collapsed} />
                              </span>
                            </button>
                            {section.kind === 'custom' && section.groupId && (
                              <div className='cx-group-header-actions'>
                                <ComposerPopover
                                  open={openGroupMenuId === section.groupId}
                                  onOpenChange={open => setOpenGroupMenuId(open ? section.groupId! : null)}
                                  placement='bottom'
                                  align='end'
                                  role='menu'
                                  aria-label={t('group.actions')}
                                  className='cx-composer-menu cx-group-actions-menu'
                                  trigger={
                                    <button
                                      type='button'
                                      className='cx-group-action-btn'
                                      aria-label={t('group.actions')}
                                      title={t('group.actions')}
                                      aria-haspopup='menu'
                                      aria-expanded={openGroupMenuId === section.groupId}
                                      onClick={() =>
                                        setOpenGroupMenuId(cur => cur === section.groupId ? null : section.groupId!)}
                                    >
                                      <Icon name='host:more' className='cx-row-action-icon' aria-hidden='true' />
                                    </button>
                                  }
                                  content={
                                    <>
                                      <button
                                        type='button'
                                        role='menuitem'
                                        className='cx-composer-menu-item'
                                        onClick={() => {
                                          setOpenGroupMenuId(null)
                                          setRenamingGroupId(section.groupId!)
                                          setRenameDraft(section.label)
                                        }}
                                      >
                                        <span className='cx-btn-content'>
                                          <Icon name='host:edit' className='cx-menu-icon' aria-hidden='true' />
                                          <span>{t('group.rename')}</span>
                                        </span>
                                      </button>
                                      <button
                                        type='button'
                                        role='menuitem'
                                        className='cx-composer-menu-item cx-menu-item-danger'
                                        onClick={() => {
                                          setOpenGroupMenuId(null)
                                          onDeleteGroup(section.groupId!)
                                        }}
                                      >
                                        <span className='cx-btn-content'>
                                          <Icon name='host:delete' className='cx-menu-icon' aria-hidden='true' />
                                          <span>{t('group.delete')}</span>
                                        </span>
                                      </button>
                                    </>
                                  }
                                />
                              </div>
                            )}
                          </>
                        )}
                    </div>

                    {!section.collapsed && isProjectRoot && section.children && (
                      <div className='cx-project-tree-children'>
                        {section.children.map(child => {
                          const childOrderedKeys = child.items.map(item => key(item.ref))
                          const childDropTarget = activeDrag?.dropTarget?.sectionId === child.id
                          return (
                            <section
                              key={child.id}
                              className='cx-group-section'
                              data-depth='2'
                              data-drop-section={child.id}
                              data-section-kind={child.kind}
                              data-section-count={child.items.length}
                              data-drop-over={childDropTarget && child.items.length === 0 ? 'true' : undefined}
                            >
                              <div
                                className='cx-group-header'
                                onContextMenu={event => {
                                  if (event.shiftKey) return
                                  event.preventDefault()
                                  event.stopPropagation()
                                  setOpenCardMenu(null)
                                  setSidebarContextMenu({
                                    kind: 'group',
                                    x: event.clientX,
                                    y: event.clientY,
                                    section: child,
                                  })
                                }}
                              >
                                <button
                                  type='button'
                                  className='cx-group-toggle'
                                  aria-expanded={!child.collapsed}
                                  aria-label={`${child.label} (${child.items.length})`}
                                  title={child.projectPath ? `${child.label} · ${child.projectPath}` : child.label}
                                  onClick={() =>
                                    onToggleSectionCollapsed(child.id)}
                                >
                                  <span className='cx-group-icon-slot' aria-hidden='true'>
                                    {renderSectionIcon(child)}
                                  </span>
                                  <span className='cx-group-heading'>
                                    <span className='cx-group-title'>{child.label}</span>
                                    <span className='cx-group-count'>{child.items.length}</span>
                                    <SectionChevron collapsed={child.collapsed} />
                                  </span>
                                </button>
                              </div>
                              {!child.collapsed && renderSectionItems(child, childOrderedKeys)}
                            </section>
                          )
                        })}
                      </div>
                    )}

                    {!section.collapsed && !isProjectRoot && renderSectionItems(section, orderedKeys)}
                  </section>
                )
              })}

            {hasMore && (
              <div
                ref={loadMoreSentinelRef}
                className='cx-list-scroll-sentinel'
                data-loading={loadingMore ? 'true' : undefined}
                role={loadingMore ? 'status' : undefined}
                aria-label={loadingMore ? t('list.loading.more') : undefined}
                aria-hidden={!loadingMore || undefined}
              >
                {loadingMore && <span className='cx-list-loading-bar' />}
              </div>
            )}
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
            tags={meta?.tags ?? []}
            allTags={allTags}
            canMoveUp={idx > 0}
            canMoveDown={idx >= 0 && idx < openCardMenu.orderedSectionKeys.length - 1}
            capabilities={menuControlCaps}
            busy={busy}
            initialMode={openCardMenu.initialMode}
            resolveSessionLink={resolveSessionLink}
            onClose={restoreFocus => {
              const restore = openCardMenu.anchor.restoreFocus
              setOpenCardMenu(null)
              if (restoreFocus) requestAnimationFrame(() => restore?.())
            }}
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
          onClose={() => setSidebarContextMenu(null)}
          onOpenCreate={onOpenCreate}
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
