import type { CordisXSessionSummary } from 'cordisx/contracts'
import { type ComponentProps, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { SearchField } from 'cordisx/ui'
import { channelTaskStatusLabel, formatChannelTaskSenderChip } from './channel-task.js'
import type {
  ConversationPaneLaunchTarget,
  ConversationPaneLaunchTargetGroup,
  ConversationPaneProvider,
} from './conversation-pane-contract.js'
import {
  PaneProviderIcon,
  RightDockChevronIcon,
  RightDockExternalLinkIcon,
  RightDockPlusIcon,
} from './conversation-pane-icons.js'
import {
  BROWSER_CDP_TYPE,
  buildProviderPluginSection,
  computeNextVisibleCardCount,
  CONVERSATION_GROUP_ID,
  filterNewPageSections,
  filterNewPageSectionsByCategory,
  formatEmptySearchInTagLabel,
  formatShowMoreCardsLabel,
  type GroupLayoutPrefs,
  INITIAL_VISIBLE_CARDS,
  isNewPageSectionCollapsed,
  isSafeImageSrc,
  isSafeInternalNavigatePath,
  LINKED_TASKS_GROUP_ID,
  mergeLaunchTargetGroups,
  navigateToManagerPath,
  type NewPageCard,
  type NewPageSection,
  type NewPageSubgroup,
  normalizeDirectUrlInput,
  readGroupPrefs,
  resolveSelectedNewPageSectionId,
  resolveVisibleCardCount,
  SIDE_CONVERSATION_TYPE,
  toggleNewPageCategoryFilter,
  writeGroupPrefs,
} from './conversation-pane-new-page-model.js'
import type { Copy } from './locales.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'
import { key } from './session.js'
import './conversation-pane-new-page.css'

export { isSafeInternalNavigatePath, mergeLaunchTargetGroups, navigateToManagerPath, normalizeDirectUrlInput }

type GroupDragEvent = Parameters<NonNullable<ComponentProps<'section'>['onDragStart']>>[0]

let cachedTargetsByProvider: ReadonlyMap<string, readonly ConversationPaneLaunchTargetGroup[]> = new Map()

export function clearLaunchTargetCacheForTest(): void {
  cachedTargetsByProvider = new Map()
}

type Props = {
  readonly t: Copy
  readonly locale?: 'zh-CN' | 'en'
  readonly active: boolean
  readonly providers: readonly ConversationPaneProvider[]
  readonly linkedChannelTasks?: readonly CordisXSessionSummary[]
  readonly openSideSessionKeys?: ReadonlySet<string>
  readonly org?: OrganizationState
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly onOpenProvider: (type: string) => void
  readonly onOpenSideBrowse: () => void
  readonly onOpenLaunchTarget: (target: ConversationPaneLaunchTarget) => void
  readonly onNavigatePath?: (path: string) => void
  readonly onOpenLinkedTask?: (session: CordisXSessionSummary) => void
  readonly onOpenUrl?: (url: string) => void
}

function renderNewPageCard(card: NewPageCard) {
  const hasThumb = isSafeImageSrc(card.thumbnailDataUrl)
  const hasFavicon = isSafeImageSrc(card.faviconUrl)
  const hasAvatarImg = isSafeImageSrc(card.accountAvatarUrl)
  const initials = card.accountInitials?.trim().slice(0, 2).toUpperCase()
  const showAvatar = hasAvatarImg || Boolean(initials)
  return (
    <button
      key={card.key}
      type='button'
      className='cx-right-dock-target-card'
      data-launch-target-id={card.dataLaunchTargetId}
      data-launch-pane-type={card.dataLaunchPaneType}
      data-navigate-path={card.dataNavigatePath}
      data-provider-type={card.dataProviderType}
      data-launcher-type={card.dataProviderType}
      data-quick-launch={card.dataQuickLaunch}
      data-channel-task-target={card.dataChannelTaskTarget}
      data-channel-task-status={card.dataChannelTaskStatus}
      title={card.dataNavigatePath ? (card.subtitle ? `${card.title} — ${card.subtitle}` : card.title) : undefined}
      onClick={card.onClick}
    >
      <span className='cx-right-dock-target-thumb' aria-hidden='true'>
        {card.customThumb
          ? card.customThumb
          : hasThumb
          ? (
            <img
              src={card.thumbnailDataUrl}
              alt=''
              className='cx-right-dock-target-thumb-img'
              loading='lazy'
            />
          )
          : hasFavicon
          ? (
            <img
              src={card.faviconUrl}
              alt=''
              className='cx-right-dock-target-favicon'
              loading='lazy'
            />
          )
          : (
            <PaneProviderIcon
              icon={card.icon}
              paneType={card.paneType}
              className='cx-right-dock-target-fallback-icon'
            />
          )}
      </span>
      <span className='cx-right-dock-target-meta'>
        <span className='cx-right-dock-target-title'>{card.title}</span>
        {card.subtitle && <span className='cx-right-dock-target-subtitle'>{card.subtitle}</span>}
      </span>
      {card.openInDockBadge && (
        <span className='cx-right-dock-target-open-badge' data-channel-task-open='true'>
          {card.openInDockBadge}
        </span>
      )}
      {card.dataNavigatePath && (
        <span className='cx-right-dock-target-nav-indicator' data-navigate-indicator='true' aria-hidden='true'>
          <RightDockExternalLinkIcon className='cx-right-dock-target-nav-icon' />
        </span>
      )}
      {showAvatar && (
        <span className='cx-right-dock-target-avatar' aria-hidden='true'>
          {hasAvatarImg
            ? <img src={card.accountAvatarUrl} alt='' className='cx-right-dock-target-avatar-img' />
            : <span className='cx-right-dock-target-avatar-initials'>{initials}</span>}
        </span>
      )}
    </button>
  )
}

type LazyCardGridProps = {
  readonly groupKey: string
  readonly cards: readonly NewPageCard[]
  readonly queryKey: string
  readonly t: Copy
}

function LazyCardGrid({ groupKey, cards, queryKey, t }: LazyCardGridProps) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_CARDS)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const lastAutoLoadCountRef = useRef<number>(0)

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_CARDS)
    lastAutoLoadCountRef.current = 0
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0
    }
  }, [queryKey])

  const shownCount = resolveVisibleCardCount(cards.length, visibleCount)
  const hasMore = shownCount < cards.length
  const visibleCards = hasMore ? cards.slice(0, shownCount) : cards

  useEffect(() => {
    lastAutoLoadCountRef.current = 0
  }, [shownCount])

  const loadMore = useCallback(() => {
    setVisibleCount(prev => computeNextVisibleCardCount(cards.length, prev))
  }, [cards.length])

  const triggerAutoLoad = useCallback(() => {
    if (lastAutoLoadCountRef.current === shownCount) return
    lastAutoLoadCountRef.current = shownCount
    setVisibleCount(prev => computeNextVisibleCardCount(cards.length, prev))
  }, [cards.length, shownCount])

  useEffect(() => {
    if (!hasMore) return
    const root = scrollRef.current
    const sentinel = sentinelRef.current
    if (!root || !sentinel || typeof IntersectionObserver !== 'function') return

    const observer = new IntersectionObserver(
      entries => {
        if (!entries.some(entry => entry.isIntersecting)) return
        // Avoid auto-expanding on initial mount before the user scrolls when real layout is active.
        if (root.clientHeight > 0 && root.scrollTop <= 0) return
        triggerAutoLoad()
      },
      { root, rootMargin: '80px', threshold: 0 },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMore, triggerAutoLoad, queryKey, shownCount])

  const handleScroll = useCallback(() => {
    if (!hasMore) return
    const root = scrollRef.current
    if (!root || root.scrollTop <= 0) return
    if (root.scrollTop + root.clientHeight >= root.scrollHeight - 80) {
      triggerAutoLoad()
    }
  }, [hasMore, triggerAutoLoad])

  return (
    <div
      ref={scrollRef}
      className='cx-right-dock-card-grid-scroll'
      data-card-grid-scroll={groupKey}
      data-visible-count={shownCount}
      data-total-count={cards.length}
      onScroll={handleScroll}
    >
      <div className='cx-right-dock-target-grid'>
        {visibleCards.map(renderNewPageCard)}
      </div>
      {hasMore && (
        <div
          ref={sentinelRef}
          className='cx-right-dock-lazy-footer'
          data-lazy-sentinel={groupKey}
        >
          <button
            type='button'
            className='cx-right-dock-lazy-more-btn'
            data-lazy-load-more={groupKey}
            onClick={loadMore}
          >
            {formatShowMoreCardsLabel(t, shownCount, cards.length)}
          </button>
        </div>
      )}
    </div>
  )
}

export function ConversationPaneNewPage({
  t,
  locale,
  active,
  providers,
  linkedChannelTasks = [],
  openSideSessionKeys,
  org,
  runtimeTargets = [],
  onOpenProvider,
  onOpenSideBrowse,
  onOpenLaunchTarget,
  onNavigatePath,
  onOpenLinkedTask,
  onOpenUrl,
}: Props) {
  const [query, setQuery] = useState('')
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null)
  const [targetsByProvider, setTargetsByProvider] = useState<
    ReadonlyMap<string, readonly ConversationPaneLaunchTargetGroup[]>
  >(() => cachedTargetsByProvider)
  const [groupPrefs, setGroupPrefs] = useState<GroupLayoutPrefs>(() => readGroupPrefs())
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null)
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null)

  const targetProviders = useMemo(
    () => providers.filter(provider => typeof provider.listLaunchTargets === 'function'),
    [providers],
  )
  const hasBrowserProvider = useMemo(
    () => providers.some(provider => provider.type === BROWSER_CDP_TYPE),
    [providers],
  )
  const hasSideProvider = useMemo(
    () => providers.some(provider => provider.type === SIDE_CONVERSATION_TYPE),
    [providers],
  )
  const otherProviders = useMemo(
    () => providers.filter(provider => provider.type !== SIDE_CONVERSATION_TYPE),
    [providers],
  )

  const handleNavigate = useCallback(
    (path: string) => {
      if (onNavigatePath) onNavigatePath(path)
      else navigateToManagerPath(path)
    },
    [onNavigatePath],
  )

  useEffect(() => {
    if (!active) return
    if (targetProviders.length === 0) {
      const empty = new Map<string, readonly ConversationPaneLaunchTargetGroup[]>()
      cachedTargetsByProvider = empty
      setTargetsByProvider(empty)
      return
    }
    let cancelled = false
    void Promise.allSettled(
      targetProviders.map(async provider => {
        try {
          const result = await provider.listLaunchTargets!({ ...(locale ? { locale } : {}) })
          return [provider.type, Array.isArray(result) ? result : []] as const
        } catch {
          return [provider.type, []] as const
        }
      }),
    ).then(results => {
      if (cancelled) return
      const next = new Map<string, readonly ConversationPaneLaunchTargetGroup[]>()
      for (const res of results) {
        if (res.status === 'fulfilled') {
          const [providerType, list] = res.value
          next.set(providerType, list)
        }
      }
      cachedTargetsByProvider = next
      setTargetsByProvider(next)
    })
    return () => {
      cancelled = true
    }
  }, [active, targetProviders, locale])

  const updateGroupPrefs = useCallback((updater: (prev: GroupLayoutPrefs) => GroupLayoutPrefs) => {
    setGroupPrefs(prev => {
      const next = updater(prev)
      writeGroupPrefs(next)
      return next
    })
  }, [])

  const toggleGroupCollapsed = useCallback(
    (groupId: string) => {
      updateGroupPrefs(prev => ({
        ...prev,
        collapsed: {
          ...prev.collapsed,
          [groupId]: !prev.collapsed[groupId],
        },
      }))
    },
    [updateGroupPrefs],
  )

  const reorderGroups = useCallback(
    (fromId: string, toId: string, currentIds: readonly string[]) => {
      if (!fromId || !toId || fromId === toId) return
      const nextOrder = [...currentIds]
      const fromIdx = nextOrder.indexOf(fromId)
      const toIdx = nextOrder.indexOf(toId)
      if (fromIdx < 0 || toIdx < 0) return
      const [moved] = nextOrder.splice(fromIdx, 1)
      nextOrder.splice(toIdx, 0, moved!)
      updateGroupPrefs(prev => ({ ...prev, order: nextOrder }))
    },
    [updateGroupPrefs],
  )

  const sections = useMemo<readonly NewPageSection[]>(() => {
    const out: NewPageSection[] = []

    if (linkedChannelTasks.length > 0 && onOpenLinkedTask) {
      const taskCards: NewPageCard[] = linkedChannelTasks.map(task => {
        const taskKey = key(task.ref)
        const native = readNativeSessionMetadata(task)
        const taskMeta = native.channelTask
        const customTitle = org?.sessions[taskKey]?.customTitle?.trim()
        const title = customTitle || displayTitle(task.title, task.ref.remoteSessionId)
        const runtime = resolveSessionRuntime(runtimeTargets, task)
        const statusText = channelTaskStatusLabel(taskMeta?.status, t)
        const senderText = formatChannelTaskSenderChip(taskMeta, t)
        const subtitle = [statusText, senderText, runtime?.runtimeLabel ?? native.runtimeLabel]
          .filter(Boolean)
          .join(' · ')
        const isAlreadyOpen = Boolean(openSideSessionKeys?.has(taskKey))
        return {
          key: `linked-task:${taskKey}`,
          title,
          ...(subtitle ? { subtitle } : {}),
          paneType: SIDE_CONVERSATION_TYPE,
          icon: 'host:chat',
          customThumb: (
            <span className='cx-right-dock-task-thumb'>
              <SessionRuntimeStatusIcon t={t} session={task} runtime={runtime} placement='right' size={20} />
            </span>
          ),
          searchText: `${title} ${subtitle} ${taskMeta?.taskId ?? ''} ${task.ref.remoteSessionId}`.toLowerCase(),
          dataChannelTaskTarget: taskKey,
          ...(taskMeta?.status ? { dataChannelTaskStatus: taskMeta.status } : {}),
          ...(isAlreadyOpen ? { openInDockBadge: t('channel.task.dock.open.badge') } : {}),
          onClick: () => onOpenLinkedTask(task),
        }
      })
      out.push({
        id: LINKED_TASKS_GROUP_ID,
        title: t('channel.task.group.title'),
        icon: 'host:chat',
        paneType: SIDE_CONVERSATION_TYPE,
        liveCount: taskCards.length,
        totalCardCount: taskCards.length,
        headerActions: [],
        cards: taskCards,
        subgroups: [],
        deviceGroups: [],
      })
    }

    if (hasSideProvider) {
      const sideTitle = t('right.dock.new.action.side')
      const sideSub = t('right.dock.new.action.side.sub')
      const existingTitle = t('right.dock.new.action.existing')
      const existingSub = t('right.dock.new.action.existing.sub')
      out.push({
        id: CONVERSATION_GROUP_ID,
        title: t('right.dock.new.group.conversation'),
        icon: 'host:chat',
        paneType: SIDE_CONVERSATION_TYPE,
        liveCount: 0,
        totalCardCount: 2,
        headerActions: [],
        cards: [
          {
            key: 'side-new',
            title: sideTitle,
            subtitle: sideSub,
            paneType: SIDE_CONVERSATION_TYPE,
            icon: 'host:chat',
            searchText: `${sideTitle} ${sideSub} ${SIDE_CONVERSATION_TYPE}`.toLowerCase(),
            dataProviderType: SIDE_CONVERSATION_TYPE,
            onClick: () => onOpenProvider(SIDE_CONVERSATION_TYPE),
          },
          {
            key: 'side-existing',
            title: existingTitle,
            subtitle: existingSub,
            paneType: 'side-conversation-browse',
            icon: 'chat',
            searchText: `${existingTitle} ${existingSub} side-conversation-browse`.toLowerCase(),
            dataQuickLaunch: 'side-conversation-browse',
            onClick: onOpenSideBrowse,
          },
        ],
        subgroups: [],
        deviceGroups: [],
      })
    }

    for (const provider of otherProviders) {
      out.push(
        buildProviderPluginSection({
          provider,
          providerGroups: targetsByProvider.get(provider.type) ?? [],
          t,
          onOpenProvider,
          onOpenLaunchTarget,
          onNavigate: handleNavigate,
        }),
      )
    }

    return out
  }, [
    linkedChannelTasks,
    openSideSessionKeys,
    onOpenLinkedTask,
    org,
    runtimeTargets,
    hasSideProvider,
    targetsByProvider,
    otherProviders,
    onOpenProvider,
    onOpenSideBrowse,
    onOpenLaunchTarget,
    handleNavigate,
    t,
  ])

  const orderedSections = useMemo(() => {
    if (groupPrefs.order.length === 0) return sections
    const rank = new Map(groupPrefs.order.map((id, idx) => [id, idx]))
    return [...sections].sort((a, b) => {
      const ra = rank.get(a.id)
      const rb = rank.get(b.id)
      if (ra !== undefined && rb !== undefined) return ra - rb
      if (ra !== undefined) return -1
      if (rb !== undefined) return 1
      return 0
    })
  }, [sections, groupPrefs.order])

  const normalizedQuery = query.trim().toLowerCase()

  const effectiveSelectedSectionId = useMemo(
    () => resolveSelectedNewPageSectionId(orderedSections, selectedSectionId),
    [orderedSections, selectedSectionId],
  )
  const selectedSection = useMemo(
    () => (effectiveSelectedSectionId ? orderedSections.find(s => s.id === effectiveSelectedSectionId) : undefined),
    [orderedSections, effectiveSelectedSectionId],
  )
  const showCategoryTags = orderedSections.length > 1

  const filteredSections = useMemo(
    () =>
      filterNewPageSections(
        filterNewPageSectionsByCategory(orderedSections, effectiveSelectedSectionId),
        normalizedQuery,
      ),
    [orderedSections, effectiveSelectedSectionId, normalizedQuery],
  )

  const directUrlCandidate = hasBrowserProvider && onOpenUrl ? normalizeDirectUrlInput(query) : undefined

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter') return
    if (directUrlCandidate && onOpenUrl) {
      event.preventDefault()
      onOpenUrl(directUrlCandidate)
      setQuery('')
    }
  }

  const orderedGroupIds = orderedSections.map(section => section.id)

  const renderSubgroups = (subgroups: readonly NewPageSubgroup[]) => (
    <div className='cx-right-dock-subgroups'>
      {subgroups.map(sg => {
        const sgCollapsed = !normalizedQuery && Boolean(groupPrefs.collapsed[sg.storageKey])
        return (
          <div
            key={sg.storageKey}
            className='cx-right-dock-subgroup'
            data-subgroup-id={sg.id}
            data-subgroup-key={sg.storageKey}
            data-collapsed={sgCollapsed ? 'true' : undefined}
          >
            <button
              type='button'
              className='cx-right-dock-device-group-head cx-right-dock-subgroup-head'
              aria-expanded={!sgCollapsed}
              onClick={() => toggleGroupCollapsed(sg.storageKey)}
            >
              <RightDockChevronIcon
                direction={sgCollapsed ? 'right' : 'down'}
                className='cx-right-dock-device-group-chevron'
              />
              <span className='cx-right-dock-device-group-title'>{sg.title}</span>
              {sg.cards.length > 0 && (
                <span className='cx-right-dock-target-group-count' data-subgroup-count={sg.cards.length}>
                  {sg.cards.length}
                </span>
              )}
            </button>
            {!sgCollapsed && (
              <LazyCardGrid
                groupKey={sg.storageKey}
                cards={sg.cards}
                queryKey={normalizedQuery}
                t={t}
              />
            )}
          </div>
        )
      })}
    </div>
  )

  return (
    <div className='cx-right-dock-new-page' data-right-dock-new-page='true'>
      <div className='cx-right-dock-new-sticky'>
        <div className='cx-right-dock-new-inner' onKeyDown={handleSearchKeyDown}>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('right.dock.new.search.placeholder')}
            aria-label={t('right.dock.new.search.placeholder')}
            className='cx-right-dock-new-search'
            data-right-dock-new-search='true'
          />
          {showCategoryTags && (
            <div
              className='cx-right-dock-filter-tags'
              role='group'
              aria-label={t('right.dock.new.filter.tags.label')}
              data-right-dock-filter-tags='true'
            >
              {orderedSections.map(section => {
                const isSelected = effectiveSelectedSectionId === section.id
                return (
                  <button
                    key={section.id}
                    type='button'
                    className='cx-right-dock-filter-tag'
                    aria-pressed={isSelected}
                    data-filter-tag-id={section.id}
                    data-filter-tag-type={section.paneType}
                    onClick={() => setSelectedSectionId(prev => toggleNewPageCategoryFilter(prev, section.id))}
                  >
                    {section.title}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <div className='cx-right-dock-new-scroll'>
        <div className='cx-right-dock-new-inner'>
          {filteredSections.length > 0 && (
            <div
              className='cx-right-dock-target-groups'
              data-right-dock-target-groups='true'
              data-filtered-single={effectiveSelectedSectionId ? 'true' : undefined}
            >
              {filteredSections.map(section => {
                const isCollapsed = isNewPageSectionCollapsed({
                  sectionId: section.id,
                  normalizedQuery,
                  selectedSectionId: effectiveSelectedSectionId,
                  collapsedMap: groupPrefs.collapsed,
                })
                const headerBadgeCount = section.liveCount > 0
                  ? section.liveCount
                  : (isCollapsed && section.totalCardCount > 0 ? section.totalCardCount : 0)
                const onDragStart = (event: GroupDragEvent) => {
                  setDraggingGroupId(section.id)
                  try {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', section.id)
                  } catch {
                    /* Ignore synthetic DataTransfer restrictions. */
                  }
                }
                const onDragOver = (event: GroupDragEvent) => {
                  if (!draggingGroupId || draggingGroupId === section.id) {
                    return
                  }
                  event.preventDefault()
                  if (dragOverGroupId !== section.id) {
                    setDragOverGroupId(section.id)
                  }
                }
                const onDrop = (event: GroupDragEvent) => {
                  event.preventDefault()
                  const sourceId = draggingGroupId || event.dataTransfer?.getData('text/plain')
                  setDraggingGroupId(null)
                  setDragOverGroupId(null)
                  if (sourceId && sourceId !== section.id) {
                    reorderGroups(sourceId, section.id, orderedGroupIds)
                  }
                }
                const onDragEnd = () => {
                  setDraggingGroupId(null)
                  setDragOverGroupId(null)
                }

                return (
                  <section
                    key={section.id}
                    className='cx-right-dock-target-group'
                    data-target-group-id={section.id}
                    data-plugin-section={section.paneType}
                    data-collapsed={isCollapsed ? 'true' : undefined}
                    data-drag-over={dragOverGroupId === section.id ? 'true' : undefined}
                    draggable
                    onDragStart={onDragStart}
                    onDragOver={onDragOver}
                    onDrop={onDrop}
                    onDragEnd={onDragEnd}
                  >
                    <div className='cx-right-dock-target-group-bar'>
                      <button
                        type='button'
                        className='cx-right-dock-target-group-head'
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroupCollapsed(section.id)}
                      >
                        <RightDockChevronIcon
                          direction={isCollapsed ? 'right' : 'down'}
                          className='cx-right-dock-target-group-chevron'
                        />
                        {(section.icon || section.paneType) && (
                          <PaneProviderIcon
                            icon={section.icon}
                            paneType={section.paneType}
                            className='cx-right-dock-target-group-icon'
                          />
                        )}
                        <span className='cx-right-dock-target-group-title'>{section.title}</span>
                        {headerBadgeCount > 0 && (
                          <span
                            className='cx-right-dock-target-group-count'
                            data-group-count={headerBadgeCount}
                          >
                            {headerBadgeCount}
                          </span>
                        )}
                      </button>
                      {section.headerActions.length > 0 && (
                        <div className='cx-right-dock-target-group-actions'>
                          {section.headerActions.map(action => (
                            <button
                              key={action.key}
                              type='button'
                              className='cx-right-dock-group-action'
                              data-group-action-kind={action.kind}
                              data-provider-type={action.kind === 'create' ? action.providerType : undefined}
                              data-launcher-type={action.kind === 'create' ? action.providerType : undefined}
                              data-manage-devices={action.kind === 'manage-devices' ? action.providerType : undefined}
                              data-navigate-path={action.navigatePath}
                              onClick={action.onClick}
                            >
                              {action.kind === 'manage-devices'
                                ? (
                                  <>
                                    <span>{action.label}</span>
                                    <RightDockExternalLinkIcon className='cx-right-dock-group-action-icon' />
                                  </>
                                )
                                : (
                                  <>
                                    <RightDockPlusIcon className='cx-right-dock-group-action-icon' />
                                    <span>{action.label}</span>
                                  </>
                                )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {!isCollapsed && (
                      <div className='cx-right-dock-target-group-body'>
                        {section.cards.length > 0 && (
                          <LazyCardGrid
                            groupKey={section.id}
                            cards={section.cards}
                            queryKey={normalizedQuery}
                            t={t}
                          />
                        )}
                        {section.subgroups.length > 0 && renderSubgroups(section.subgroups)}
                        {section.deviceGroups.length > 0 && (
                          <div className='cx-right-dock-device-groups'>
                            {section.deviceGroups.map(deviceGroup => {
                              const deviceCollapsed = !normalizedQuery
                                && Boolean(groupPrefs.collapsed[deviceGroup.storageKey])
                              const deviceCardTotal = deviceGroup.cards.length
                                + deviceGroup.subgroups.reduce((sum, sg) => sum + sg.cards.length, 0)
                              return (
                                <div
                                  key={deviceGroup.storageKey}
                                  className='cx-right-dock-device-group'
                                  data-device-group-id={deviceGroup.id}
                                  data-device-group-key={deviceGroup.storageKey}
                                  data-collapsed={deviceCollapsed ? 'true' : undefined}
                                >
                                  <button
                                    type='button'
                                    className='cx-right-dock-device-group-head'
                                    aria-expanded={!deviceCollapsed}
                                    onClick={() => toggleGroupCollapsed(deviceGroup.storageKey)}
                                  >
                                    <RightDockChevronIcon
                                      direction={deviceCollapsed ? 'right' : 'down'}
                                      className='cx-right-dock-device-group-chevron'
                                    />
                                    <span className='cx-right-dock-device-group-title'>{deviceGroup.title}</span>
                                    {deviceCollapsed && deviceCardTotal > 0 && (
                                      <span
                                        className='cx-right-dock-target-group-count'
                                        data-device-group-count={deviceCardTotal}
                                      >
                                        {deviceCardTotal}
                                      </span>
                                    )}
                                  </button>
                                  {!deviceCollapsed && (
                                    <div className='cx-right-dock-target-group-body'>
                                      {deviceGroup.cards.length > 0 && (
                                        <LazyCardGrid
                                          groupKey={deviceGroup.storageKey}
                                          cards={deviceGroup.cards}
                                          queryKey={normalizedQuery}
                                          t={t}
                                        />
                                      )}
                                      {deviceGroup.subgroups.length > 0 && renderSubgroups(deviceGroup.subgroups)}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          )}

          {normalizedQuery && filteredSections.length === 0 && (
            <div className='cx-right-dock-new-empty' data-right-dock-new-empty='true'>
              <p className='cx-right-dock-new-empty-text'>
                {selectedSection
                  ? formatEmptySearchInTagLabel(t, selectedSection.title)
                  : t('right.dock.new.empty.search')}
              </p>
              {selectedSection && (
                <div className='cx-right-dock-new-empty-actions'>
                  <button
                    type='button'
                    className='cx-right-dock-new-empty-btn'
                    data-clear-tag-filter='true'
                    onClick={() => setSelectedSectionId(null)}
                  >
                    {t('right.dock.new.filter.show.all')}
                  </button>
                  <button
                    type='button'
                    className='cx-right-dock-new-empty-btn'
                    data-clear-search='true'
                    onClick={() =>
                      setQuery('')}
                  >
                    {t('right.dock.new.filter.clear.search')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
