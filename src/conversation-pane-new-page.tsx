import { type ComponentProps, useCallback, useEffect, useMemo, useState } from 'cordisx/react'
import { SearchField } from 'cordisx/ui'
import type {
  ConversationPaneLaunchTarget,
  ConversationPaneLaunchTargetGroup,
  ConversationPaneProvider,
} from './conversation-pane-contract.js'
import { PaneProviderIcon, RightDockChevronIcon } from './conversation-pane-icons.js'
import type { Copy } from './locales.js'
import './conversation-pane-new-page.css'

type GroupDragEvent = Parameters<NonNullable<ComponentProps<'section'>['onDragStart']>>[0]

const SIDE_CONVERSATION_TYPE = 'side-conversation'
const BROWSER_CDP_TYPE = 'browser-cdp'
const GROUP_PREFS_STORAGE_KEY = 'cordisx.conversations.rightDock.newPageGroups.v1'

type GroupLayoutPrefs = {
  readonly order: readonly string[]
  readonly collapsed: Readonly<Record<string, boolean>>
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

type Props = {
  readonly t: Copy
  readonly locale?: 'zh-CN' | 'en'
  readonly active: boolean
  readonly providers: readonly ConversationPaneProvider[]
  readonly onOpenProvider: (type: string) => void
  readonly onOpenSideBrowse: () => void
  readonly onOpenLaunchTarget: (target: ConversationPaneLaunchTarget) => void
  readonly onOpenUrl?: (url: string) => void
}

export function ConversationPaneNewPage({
  t,
  locale,
  active,
  providers,
  onOpenProvider,
  onOpenSideBrowse,
  onOpenLaunchTarget,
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

  const orderedGroups = useMemo(() => {
    if (groupPrefs.order.length === 0) return groups
    const rank = new Map(groupPrefs.order.map((id, idx) => [id, idx]))
    return [...groups].sort((a, b) => {
      const ra = rank.get(a.id)
      const rb = rank.get(b.id)
      if (ra !== undefined && rb !== undefined) return ra - rb
      if (ra !== undefined) return -1
      if (rb !== undefined) return 1
      return 0
    })
  }, [groups, groupPrefs.order])

  const normalizedQuery = query.trim().toLowerCase()

  const filteredQuickActions = useMemo(() => {
    const items: Array<{
      readonly key: string
      readonly label: string
      readonly icon: string
      readonly paneType: string
      readonly dataProviderType?: string
      readonly dataQuickLaunch?: string
      readonly onClick: () => void
    }> = []

    if (hasSideProvider) {
      items.push({
        key: 'side-new',
        label: t('right.dock.new.action.side'),
        icon: 'host:chat',
        paneType: SIDE_CONVERSATION_TYPE,
        dataProviderType: SIDE_CONVERSATION_TYPE,
        onClick: () => onOpenProvider(SIDE_CONVERSATION_TYPE),
      })
      items.push({
        key: 'side-existing',
        label: t('right.dock.new.action.existing'),
        icon: 'chat',
        paneType: 'side-conversation-browse',
        dataQuickLaunch: 'side-conversation-browse',
        onClick: onOpenSideBrowse,
      })
    }

    for (const provider of otherProviders) {
      items.push({
        key: `provider:${provider.type}`,
        label: provider.title,
        icon: provider.icon,
        paneType: provider.type,
        dataProviderType: provider.type,
        onClick: () => onOpenProvider(provider.type),
      })
    }

    if (!normalizedQuery) return items
    return items.filter(
      item =>
        item.label.toLowerCase().includes(normalizedQuery)
        || item.paneType.toLowerCase().includes(normalizedQuery),
    )
  }, [hasSideProvider, otherProviders, normalizedQuery, onOpenProvider, onOpenSideBrowse, t])

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return orderedGroups
    const out: ConversationPaneLaunchTargetGroup[] = []
    for (const group of orderedGroups) {
      const groupMatched = group.title.toLowerCase().includes(normalizedQuery)
      const items = groupMatched
        ? group.items
        : group.items.filter(item =>
          item.title.toLowerCase().includes(normalizedQuery)
          || (item.subtitle ?? '').toLowerCase().includes(normalizedQuery)
          || item.paneType.toLowerCase().includes(normalizedQuery)
        )
      if (items.length > 0) {
        out.push({ ...group, items })
      }
    }
    return out
  }, [orderedGroups, normalizedQuery])

  const directUrlCandidate = hasBrowserProvider && onOpenUrl ? normalizeDirectUrlInput(query) : undefined

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Enter') return
    if (directUrlCandidate && onOpenUrl) {
      event.preventDefault()
      onOpenUrl(directUrlCandidate)
      setQuery('')
    }
  }

  const orderedGroupIds = orderedGroups.map(g => g.id)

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
          {filteredQuickActions.length > 0 && (
            <div className='cx-right-dock-quick-row' data-right-dock-quick-actions='true'>
              {filteredQuickActions.map(action => (
                <button
                  key={action.key}
                  type='button'
                  className='cx-right-dock-quick-pill'
                  data-provider-type={action.dataProviderType}
                  data-launcher-type={action.dataProviderType}
                  data-quick-launch={action.dataQuickLaunch}
                  onClick={action.onClick}
                >
                  <span className='cx-right-dock-quick-icon' aria-hidden='true'>
                    <PaneProviderIcon
                      icon={action.icon}
                      paneType={action.paneType}
                      className='cx-right-dock-quick-svg'
                    />
                  </span>
                  <span className='cx-right-dock-quick-label'>{action.label}</span>
                </button>
              ))}
            </div>
          )}

          {filteredGroups.length > 0 && (
            <div className='cx-right-dock-target-groups' data-right-dock-target-groups='true'>
              {filteredGroups.map(group => {
                const isCollapsed = !normalizedQuery && Boolean(groupPrefs.collapsed[group.id])
                const onDragStart = (event: GroupDragEvent) => {
                  setDraggingGroupId(group.id)
                  try {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', group.id)
                  } catch {
                    /* Ignore synthetic DataTransfer restrictions. */
                  }
                }
                const onDragOver = (event: GroupDragEvent) => {
                  if (!draggingGroupId || draggingGroupId === group.id) {
                    return
                  }
                  event.preventDefault()
                  if (dragOverGroupId !== group.id) {
                    setDragOverGroupId(group.id)
                  }
                }
                const onDrop = (event: GroupDragEvent) => {
                  event.preventDefault()
                  const sourceId = draggingGroupId || event.dataTransfer?.getData('text/plain')
                  setDraggingGroupId(null)
                  setDragOverGroupId(null)
                  if (sourceId && sourceId !== group.id) {
                    reorderGroups(sourceId, group.id, orderedGroupIds)
                  }
                }
                const onDragEnd = () => {
                  setDraggingGroupId(null)
                  setDragOverGroupId(null)
                }

                return (
                  <section
                    key={group.id}
                    className='cx-right-dock-target-group'
                    data-target-group-id={group.id}
                    data-collapsed={isCollapsed ? 'true' : undefined}
                    data-drag-over={dragOverGroupId === group.id ? 'true' : undefined}
                    draggable
                    onDragStart={onDragStart}
                    onDragOver={onDragOver}
                    onDrop={onDrop}
                    onDragEnd={onDragEnd}
                  >
                    <button
                      type='button'
                      className='cx-right-dock-target-group-head'
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroupCollapsed(group.id)}
                    >
                      <RightDockChevronIcon
                        direction={isCollapsed ? 'right' : 'down'}
                        className='cx-right-dock-target-group-chevron'
                      />
                      <span className='cx-right-dock-target-group-title'>{group.title}</span>
                    </button>
                    {!isCollapsed && (
                      <div className='cx-right-dock-target-grid'>
                        {group.items.map(item => {
                          const hasThumb = isSafeImageSrc(item.thumbnailDataUrl)
                          const hasFavicon = isSafeImageSrc(item.faviconUrl)
                          const hasAvatarImg = isSafeImageSrc(item.accountAvatarUrl)
                          const initials = item.accountInitials?.trim().slice(0, 2).toUpperCase()
                          const showAvatar = hasAvatarImg || Boolean(initials)
                          return (
                            <button
                              key={`${item.paneType}:${item.id}`}
                              type='button'
                              className='cx-right-dock-target-card'
                              data-launch-target-id={item.id}
                              data-launch-pane-type={item.paneType}
                              onClick={() => onOpenLaunchTarget(item)}
                            >
                              <span className='cx-right-dock-target-thumb' aria-hidden='true'>
                                {hasThumb
                                  ? (
                                    <img
                                      src={item.thumbnailDataUrl}
                                      alt=''
                                      className='cx-right-dock-target-thumb-img'
                                      loading='lazy'
                                    />
                                  )
                                  : hasFavicon
                                  ? (
                                    <img
                                      src={item.faviconUrl}
                                      alt=''
                                      className='cx-right-dock-target-favicon'
                                      loading='lazy'
                                    />
                                  )
                                  : (
                                    <PaneProviderIcon
                                      icon={item.icon}
                                      paneType={item.paneType}
                                      className='cx-right-dock-target-fallback-icon'
                                    />
                                  )}
                              </span>
                              <span className='cx-right-dock-target-meta'>
                                <span className='cx-right-dock-target-title'>{item.title}</span>
                                {item.subtitle && (
                                  <span className='cx-right-dock-target-subtitle'>{item.subtitle}</span>
                                )}
                              </span>
                              {showAvatar && (
                                <span className='cx-right-dock-target-avatar' aria-hidden='true'>
                                  {hasAvatarImg
                                    ? (
                                      <img
                                        src={item.accountAvatarUrl}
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

          {normalizedQuery && filteredQuickActions.length === 0 && filteredGroups.length === 0 && (
            <div className='cx-right-dock-new-empty'>{t('right.dock.new.empty.search')}</div>
          )}
        </div>
      </div>
    </div>
  )
}
