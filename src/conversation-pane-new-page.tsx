import type { CordisXSessionSummary } from 'cordisx/contracts'
import { type ComponentProps, type ReactNode, useCallback, useEffect, useMemo, useState } from 'cordisx/react'
import { SearchField } from 'cordisx/ui'
import { channelTaskStatusLabel, formatChannelTaskSenderChip } from './channel-task.js'
import type {
  ConversationPaneLaunchTarget,
  ConversationPaneLaunchTargetGroup,
  ConversationPaneProvider,
} from './conversation-pane-contract.js'
import { PaneProviderIcon, RightDockChevronIcon, RightDockPlusIcon } from './conversation-pane-icons.js'
import type { Copy } from './locales.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'
import { key } from './session.js'
import './conversation-pane-new-page.css'

type GroupDragEvent = Parameters<NonNullable<ComponentProps<'section'>['onDragStart']>>[0]

const SIDE_CONVERSATION_TYPE = 'side-conversation'
const BROWSER_CDP_TYPE = 'browser-cdp'
const DESKTOP_CUA_TYPE = 'desktop-cua'
const MOBILE_ADB_TYPE = 'mobile-adb'
const CONVERSATION_GROUP_ID = 'group:conversation'
const LINKED_TASKS_GROUP_ID = 'group:linked-tasks'
const GROUP_PREFS_STORAGE_KEY = 'cordisx.conversations.rightDock.newPageGroups.v1'

type GroupLayoutPrefs = {
  readonly order: readonly string[]
  readonly collapsed: Readonly<Record<string, boolean>>
}

type NewPageGroupAction = {
  readonly key: string
  readonly label: string
  readonly providerType: string
  readonly onClick: () => void
}

type NewPageCard = {
  readonly key: string
  readonly title: string
  readonly subtitle?: string
  readonly paneType: string
  readonly icon?: string
  readonly customThumb?: ReactNode
  readonly thumbnailDataUrl?: string
  readonly faviconUrl?: string
  readonly accountAvatarUrl?: string
  readonly accountInitials?: string
  readonly searchText: string
  readonly dataLaunchTargetId?: string
  readonly dataLaunchPaneType?: string
  readonly dataProviderType?: string
  readonly dataQuickLaunch?: string
  readonly dataChannelTaskTarget?: string
  readonly dataChannelTaskStatus?: string
  readonly openInDockBadge?: string
  readonly onClick: () => void
}

type NewPageSection = {
  readonly id: string
  readonly title: string
  readonly headerActions: readonly NewPageGroupAction[]
  readonly cards: readonly NewPageCard[]
}

let cachedLaunchTargetGroups: readonly ConversationPaneLaunchTargetGroup[] = []

function readGroupPrefs(): GroupLayoutPrefs {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { order: [], collapsed: {} }
  }
  try {
    const raw = window.localStorage.getItem(GROUP_PREFS_STORAGE_KEY)
    if (!raw) return { order: [], collapsed: {} }
    const parsed = JSON.parse(raw) as Partial<GroupLayoutPrefs>
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : []
    const collapsed: Record<string, boolean> = {}
    if (parsed.collapsed && typeof parsed.collapsed === 'object' && !Array.isArray(parsed.collapsed)) {
      for (const [k, v] of Object.entries(parsed.collapsed)) {
        if (typeof v === 'boolean') collapsed[k] = v
      }
    }
    return { order, collapsed }
  } catch {
    return { order: [], collapsed: {} }
  }
}

function writeGroupPrefs(prefs: GroupLayoutPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(GROUP_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch { /* Ignore storage quota errors. */ }
}

function isSafeImageSrc(raw: string | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  if (!trimmed) return false
  return trimmed.startsWith('data:image/')
    || trimmed.startsWith('https://')
    || trimmed.startsWith('http://')
    || trimmed.startsWith('/')
}

export function normalizeDirectUrlInput(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed || /\s/u.test(trimmed)) return undefined
  if (/^https?:\/\/.+/iu.test(trimmed)) return trimmed
  if (/^localhost(?::\d+)?(?:\/.*)?$/iu.test(trimmed)) return `http://${trimmed}`
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/.*)?$/u.test(trimmed)) return `http://${trimmed}`
  if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z]{2,})+(?::\d+)?(?:\/.*)?$/iu.test(trimmed)) {
    return `https://${trimmed}`
  }
  return undefined
}

export function mergeLaunchTargetGroups(
  groupLists: readonly (readonly ConversationPaneLaunchTargetGroup[])[],
): readonly ConversationPaneLaunchTargetGroup[] {
  const byId = new Map<
    string,
    {
      id: string
      title: string
      icon?: string
      order: number
      sequence: number
      items: ConversationPaneLaunchTarget[]
      seenItemIds: Set<string>
    }
  >()
  let sequence = 0

  for (const list of groupLists) {
    for (const group of list) {
      const id = group.id?.trim()
      if (!id || !Array.isArray(group.items) || group.items.length === 0) continue
      let existing = byId.get(id)
      if (!existing) {
        existing = {
          id,
          title: group.title?.trim() || id,
          ...(group.icon ? { icon: group.icon } : {}),
          order: typeof group.order === 'number' && Number.isFinite(group.order) ? group.order : 100,
          sequence: sequence++,
          items: [],
          seenItemIds: new Set<string>(),
        }
        byId.set(id, existing)
      } else {
        if (typeof group.order === 'number' && Number.isFinite(group.order) && group.order < existing.order) {
          existing.order = group.order
        }
        if (!existing.icon && group.icon) existing.icon = group.icon
      }
      for (const item of group.items) {
        const dedupeKey = `${item.paneType}:${item.id}`
        if (existing.seenItemIds.has(dedupeKey)) continue
        existing.seenItemIds.add(dedupeKey)
        existing.items.push(item)
      }
    }
  }

  return [...byId.values()]
    .sort((a, b) => (a.order !== b.order ? a.order - b.order : a.sequence - b.sequence))
    .map(({ id, title, icon, order, items }) => ({
      id,
      title,
      ...(icon ? { icon } : {}),
      order,
      items,
    }))
}

export function clearLaunchTargetCacheForTest(): void {
  cachedLaunchTargetGroups = []
}

function resolveProviderEmptyCardCopy(
  provider: ConversationPaneProvider,
  t: Copy,
): { readonly title: string; readonly subtitle: string } {
  if (provider.type === BROWSER_CDP_TYPE) {
    return {
      title: t('right.dock.new.card.browser.title'),
      subtitle: t('right.dock.new.card.browser.sub'),
    }
  }
  if (provider.type === DESKTOP_CUA_TYPE) {
    return {
      title: t('right.dock.new.card.desktop.title'),
      subtitle: t('right.dock.new.card.desktop.sub'),
    }
  }
  if (provider.type === MOBILE_ADB_TYPE) {
    return {
      title: t('right.dock.new.card.mobile.title'),
      subtitle: t('right.dock.new.card.mobile.sub'),
    }
  }
  return {
    title: provider.title,
    subtitle: provider.description?.trim() || t('right.dock.new.card.generic.sub'),
  }
}

function resolveProviderHeaderActionLabel(provider: ConversationPaneProvider, t: Copy): string {
  if (provider.type === BROWSER_CDP_TYPE) return t('right.dock.new.group.add.browser')
  if (provider.type === DESKTOP_CUA_TYPE) return t('right.dock.new.group.add.desktop')
  if (provider.type === MOBILE_ADB_TYPE) return t('right.dock.new.group.add.mobile')
  return t('right.dock.new.group.add.generic')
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
  readonly onOpenLinkedTask?: (session: CordisXSessionSummary) => void
  readonly onOpenUrl?: (url: string) => void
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
  onOpenLinkedTask,
  onOpenUrl,
}: Props) {
  const [query, setQuery] = useState('')
  const [groups, setGroups] = useState<readonly ConversationPaneLaunchTargetGroup[]>(() => cachedLaunchTargetGroups)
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
  const providerByType = useMemo(
    () => new Map(otherProviders.map(provider => [provider.type, provider])),
    [otherProviders],
  )

  useEffect(() => {
    if (!active) return
    if (targetProviders.length === 0) {
      cachedLaunchTargetGroups = []
      setGroups([])
      return
    }
    let cancelled = false
    void Promise.allSettled(
      targetProviders.map(async provider => {
        try {
          const result = await provider.listLaunchTargets!({ ...(locale ? { locale } : {}) })
          return Array.isArray(result) ? result : []
        } catch {
          return []
        }
      }),
    ).then(results => {
      if (cancelled) return
      const lists = results.map(res => (res.status === 'fulfilled' ? res.value : []))
      const merged = mergeLaunchTargetGroups(lists)
      cachedLaunchTargetGroups = merged
      setGroups(merged)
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
      out.push({
        id: LINKED_TASKS_GROUP_ID,
        title: t('channel.task.group.title'),
        headerActions: [],
        cards: linkedChannelTasks.map(task => {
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
        }),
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
      })
    }

    const livePaneTypes = new Set<string>()
    for (const group of groups) {
      const groupProviderTypes: string[] = []
      const seenGroupTypes = new Set<string>()
      const cards: NewPageCard[] = group.items.map(item => {
        livePaneTypes.add(item.paneType)
        if (!seenGroupTypes.has(item.paneType) && providerByType.has(item.paneType)) {
          seenGroupTypes.add(item.paneType)
          groupProviderTypes.push(item.paneType)
        }
        const providerTitle = providerByType.get(item.paneType)?.title ?? ''
        return {
          key: `${item.paneType}:${item.id}`,
          title: item.title,
          ...(item.subtitle ? { subtitle: item.subtitle } : {}),
          paneType: item.paneType,
          ...(item.icon ? { icon: item.icon } : {}),
          ...(item.thumbnailDataUrl ? { thumbnailDataUrl: item.thumbnailDataUrl } : {}),
          ...(item.faviconUrl ? { faviconUrl: item.faviconUrl } : {}),
          ...(item.accountAvatarUrl ? { accountAvatarUrl: item.accountAvatarUrl } : {}),
          ...(item.accountInitials ? { accountInitials: item.accountInitials } : {}),
          searchText: `${item.title} ${item.subtitle ?? ''} ${item.paneType} ${providerTitle}`.toLowerCase(),
          dataLaunchTargetId: item.id,
          dataLaunchPaneType: item.paneType,
          onClick: () => onOpenLaunchTarget(item),
        }
      })

      const headerActions: NewPageGroupAction[] = groupProviderTypes.map(type => {
        const provider = providerByType.get(type)!
        return {
          key: `${group.id}:add:${type}`,
          label: resolveProviderHeaderActionLabel(provider, t),
          providerType: type,
          onClick: () => onOpenProvider(type),
        }
      })

      out.push({
        id: group.id,
        title: group.title,
        headerActions,
        cards,
      })
    }

    for (const provider of otherProviders) {
      if (livePaneTypes.has(provider.type)) continue
      const copy = resolveProviderEmptyCardCopy(provider, t)
      out.push({
        id: `provider:${provider.type}`,
        title: provider.title,
        headerActions: [],
        cards: [
          {
            key: `provider-card:${provider.type}`,
            title: copy.title,
            subtitle: copy.subtitle,
            paneType: provider.type,
            icon: provider.icon,
            searchText: `${provider.title} ${copy.title} ${copy.subtitle} ${provider.type}`.toLowerCase(),
            dataProviderType: provider.type,
            onClick: () => onOpenProvider(provider.type),
          },
        ],
      })
    }

    return out
  }, [
    linkedChannelTasks,
    openSideSessionKeys,
    onOpenLinkedTask,
    org,
    runtimeTargets,
    hasSideProvider,
    groups,
    otherProviders,
    providerByType,
    onOpenProvider,
    onOpenSideBrowse,
    onOpenLaunchTarget,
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

  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return orderedSections
    const out: NewPageSection[] = []
    for (const section of orderedSections) {
      const groupMatched = section.title.toLowerCase().includes(normalizedQuery)
      const cards = groupMatched
        ? section.cards
        : section.cards.filter(card => card.searchText.includes(normalizedQuery))
      if (cards.length > 0) {
        out.push({ ...section, cards })
      }
    }
    return out
  }, [orderedSections, normalizedQuery])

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
        </div>
      </div>

      <div className='cx-right-dock-new-scroll'>
        <div className='cx-right-dock-new-inner'>
          {filteredSections.length > 0 && (
            <div className='cx-right-dock-target-groups' data-right-dock-target-groups='true'>
              {filteredSections.map(section => {
                const isCollapsed = !normalizedQuery && Boolean(groupPrefs.collapsed[section.id])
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
                        <span className='cx-right-dock-target-group-title'>{section.title}</span>
                      </button>
                      {section.headerActions.length > 0 && (
                        <div className='cx-right-dock-target-group-actions'>
                          {section.headerActions.map(action => (
                            <button
                              key={action.key}
                              type='button'
                              className='cx-right-dock-group-action'
                              data-provider-type={action.providerType}
                              data-launcher-type={action.providerType}
                              onClick={action.onClick}
                            >
                              <RightDockPlusIcon className='cx-right-dock-group-action-icon' />
                              <span>{action.label}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {!isCollapsed && (
                      <div className='cx-right-dock-target-grid'>
                        {section.cards.map(card => {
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
                              data-provider-type={card.dataProviderType}
                              data-launcher-type={card.dataProviderType}
                              data-quick-launch={card.dataQuickLaunch}
                              data-channel-task-target={card.dataChannelTaskTarget}
                              data-channel-task-status={card.dataChannelTaskStatus}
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
                                {card.subtitle && (
                                  <span className='cx-right-dock-target-subtitle'>{card.subtitle}</span>
                                )}
                              </span>
                              {card.openInDockBadge && (
                                <span className='cx-right-dock-target-open-badge' data-channel-task-open='true'>
                                  {card.openInDockBadge}
                                </span>
                              )}
                              {showAvatar && (
                                <span className='cx-right-dock-target-avatar' aria-hidden='true'>
                                  {hasAvatarImg
                                    ? (
                                      <img
                                        src={card.accountAvatarUrl}
                                        alt=''
                                        className='cx-right-dock-target-avatar-img'
                                      />
                                    )
                                    : <span className='cx-right-dock-target-avatar-initials'>{initials}</span>}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          )}

          {normalizedQuery && filteredSections.length === 0 && (
            <div className='cx-right-dock-new-empty'>{t('right.dock.new.empty.search')}</div>
          )}
        </div>
      </div>
    </div>
  )
}
