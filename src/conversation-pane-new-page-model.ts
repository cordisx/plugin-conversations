import type { ReactNode } from 'cordisx/react'
import type {
  ConversationPaneLaunchTarget,
  ConversationPaneLaunchTargetGroup,
  ConversationPaneProvider,
} from './conversation-pane-contract.js'
import type { Copy } from './locales.js'

export const SIDE_CONVERSATION_TYPE = 'side-conversation'
export const BROWSER_CDP_TYPE = 'browser-cdp'
export const DESKTOP_CUA_TYPE = 'desktop-cua'
export const MOBILE_ADB_TYPE = 'mobile-adb'
export const CONVERSATION_GROUP_ID = 'group:conversation'
export const LINKED_TASKS_GROUP_ID = 'group:linked-tasks'
export const MANAGER_NODES_SETTINGS_PATH = '/manager/mesh/nodes'
export const INITIAL_VISIBLE_CARDS = 10
export const LAZY_LOAD_BATCH_SIZE = 10
const GROUP_PREFS_STORAGE_KEY = 'cordisx.conversations.rightDock.newPageGroups.v1'

export function resolveVisibleCardCount(totalCards: number, requestedVisible: number | undefined): number {
  if (totalCards <= 0) return 0
  const base = typeof requestedVisible === 'number' && Number.isFinite(requestedVisible)
    ? Math.max(INITIAL_VISIBLE_CARDS, Math.floor(requestedVisible))
    : INITIAL_VISIBLE_CARDS
  return Math.min(totalCards, base)
}

export function computeNextVisibleCardCount(totalCards: number, currentVisible: number | undefined): number {
  const visible = resolveVisibleCardCount(totalCards, currentVisible)
  return Math.min(totalCards, visible + LAZY_LOAD_BATCH_SIZE)
}

export function formatShowMoreCardsLabel(t: Copy, shown: number, total: number): string {
  return t('right.dock.new.show.more', { shown, total })
    .replace('{shown}', String(shown))
    .replace('{total}', String(total))
}

export function formatEmptySearchInTagLabel(t: Copy, tagTitle: string): string {
  return t('right.dock.new.empty.search.in.tag', { tag: tagTitle }).replace('{tag}', tagTitle)
}

export function toggleNewPageCategoryFilter(currentId: string | null, targetId: string): string | null {
  return currentId === targetId ? null : targetId
}

export function resolveSelectedNewPageSectionId(
  sections: readonly NewPageSection[],
  selectedSectionId: string | null,
): string | null {
  if (!selectedSectionId) return null
  return sections.some(section => section.id === selectedSectionId) ? selectedSectionId : null
}

export function filterNewPageSectionsByCategory(
  sections: readonly NewPageSection[],
  selectedSectionId: string | null,
): readonly NewPageSection[] {
  if (!selectedSectionId) return sections
  return sections.filter(section => section.id === selectedSectionId)
}

export function isNewPageSectionCollapsed(input: {
  readonly sectionId: string
  readonly normalizedQuery: string
  readonly selectedSectionId: string | null
  readonly collapsedMap: Readonly<Record<string, boolean>>
}): boolean {
  if (input.normalizedQuery || input.selectedSectionId === input.sectionId) return false
  return Boolean(input.collapsedMap[input.sectionId])
}

export type GroupLayoutPrefs = {
  readonly order: readonly string[]
  readonly collapsed: Readonly<Record<string, boolean>>
}

export type NewPageGroupAction = {
  readonly key: string
  readonly kind: 'create' | 'manage-devices'
  readonly label: string
  readonly providerType: string
  readonly navigatePath?: string
  readonly onClick: () => void
}

export type NewPageCard = {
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
  readonly dataNavigatePath?: string
  readonly dataProviderType?: string
  readonly dataQuickLaunch?: string
  readonly dataChannelTaskTarget?: string
  readonly dataChannelTaskStatus?: string
  readonly openInDockBadge?: string
  readonly onClick: () => void
}

export type NewPageSubgroup = {
  readonly id: string
  readonly storageKey: string
  readonly title: string
  readonly cards: readonly NewPageCard[]
}

export type NewPageDeviceGroup = {
  readonly id: string
  readonly storageKey: string
  readonly title: string
  readonly cards: readonly NewPageCard[]
  readonly subgroups: readonly NewPageSubgroup[]
}

export type NewPageSection = {
  readonly id: string
  readonly title: string
  readonly icon?: string
  readonly paneType?: string
  readonly liveCount: number
  readonly totalCardCount: number
  readonly headerActions: readonly NewPageGroupAction[]
  readonly cards: readonly NewPageCard[]
  readonly subgroups: readonly NewPageSubgroup[]
  readonly deviceGroups: readonly NewPageDeviceGroup[]
}

export function readGroupPrefs(): GroupLayoutPrefs {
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

export function writeGroupPrefs(prefs: GroupLayoutPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(GROUP_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch { /* Ignore storage quota errors. */ }
}

export function isSafeImageSrc(raw: string | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  if (!trimmed) return false
  return trimmed.startsWith('data:image/')
    || trimmed.startsWith('https://')
    || trimmed.startsWith('http://')
    || trimmed.startsWith('/')
}

export function isSafeInternalNavigatePath(raw: string | undefined): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  return trimmed.startsWith('/') && !trimmed.startsWith('//') && !/[\r\n]/u.test(trimmed)
}

export function navigateToManagerPath(rawPath: string): boolean {
  if (!isSafeInternalNavigatePath(rawPath)) return false
  if (typeof window === 'undefined') return false
  const target = rawPath.trim()
  try {
    if (window.history && typeof window.history.pushState === 'function') {
      const current = `${window.location?.pathname ?? ''}${window.location?.search ?? ''}`
      if (current !== target) {
        window.history.pushState(null, '', target)
      }
      if (typeof window.dispatchEvent === 'function') {
        const event = typeof PopStateEvent === 'function'
          ? new PopStateEvent('popstate')
          : typeof Event === 'function'
          ? new Event('popstate')
          : undefined
        if (event) {
          window.dispatchEvent(event)
          return true
        }
      }
    }
  } catch { /* Fallback to location.assign below. */ }
  try {
    window.location?.assign?.(target)
    return true
  } catch {
    return false
  }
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

export function resolveProviderEmptyCardCopy(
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

export function resolveProviderHeaderActionLabel(provider: ConversationPaneProvider, t: Copy): string {
  if (provider.type === BROWSER_CDP_TYPE) return t('right.dock.new.group.add.browser')
  if (provider.type === DESKTOP_CUA_TYPE) return t('right.dock.new.group.add.desktop')
  if (provider.type === MOBILE_ADB_TYPE) return t('right.dock.new.group.add.mobile')
  return t('right.dock.new.group.add.generic')
}

function buildLaunchTargetCard(input: {
  readonly item: ConversationPaneLaunchTarget
  readonly providerTitle: string
  readonly deviceTitle?: string
  readonly subgroupTitle?: string
  readonly onOpenLaunchTarget: (target: ConversationPaneLaunchTarget) => void
  readonly onNavigate: (path: string) => void
}): NewPageCard {
  const { item, providerTitle, deviceTitle, subgroupTitle, onOpenLaunchTarget, onNavigate } = input
  const navPath = isSafeInternalNavigatePath(item.navigatePath) ? item.navigatePath.trim() : undefined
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
    searchText: `${item.title} ${item.subtitle ?? ''} ${item.paneType} ${providerTitle} ${deviceTitle ?? ''} ${
      subgroupTitle ?? ''
    }`
      .toLowerCase(),
    dataLaunchTargetId: item.id,
    dataLaunchPaneType: item.paneType,
    ...(navPath ? { dataNavigatePath: navPath } : {}),
    onClick: navPath ? () => onNavigate(navPath) : () => onOpenLaunchTarget(item),
  }
}

function partitionCardsBySubgroup(input: {
  readonly items: readonly ConversationPaneLaunchTarget[]
  readonly storagePrefix: string
  readonly providerTitle: string
  readonly deviceTitle?: string
  readonly onOpenLaunchTarget: (target: ConversationPaneLaunchTarget) => void
  readonly onNavigate: (path: string) => void
}): { readonly cards: readonly NewPageCard[]; readonly subgroups: readonly NewPageSubgroup[] } {
  const { items, storagePrefix, providerTitle, deviceTitle, onOpenLaunchTarget, onNavigate } = input
  const distinctIds = new Set<string>()
  for (const item of items) {
    const sgId = item.subgroupId?.trim()
    if (sgId) distinctIds.add(sgId)
  }
  // Auto-flatten when <= 1 distinct subgroupId (zero redundant extra level).
  if (distinctIds.size <= 1) {
    return {
      cards: items.map(item =>
        buildLaunchTargetCard({
          item,
          providerTitle,
          deviceTitle,
          subgroupTitle: item.subgroupTitle?.trim(),
          onOpenLaunchTarget,
          onNavigate,
        })
      ),
      subgroups: [],
    }
  }
  const ungrouped: NewPageCard[] = []
  const bySubgroup = new Map<string, { readonly id: string; title: string; readonly cards: NewPageCard[] }>()
  for (const item of items) {
    const sgId = item.subgroupId?.trim()
    const sgTitle = item.subgroupTitle?.trim()
    const card = buildLaunchTargetCard({
      item,
      providerTitle,
      deviceTitle,
      subgroupTitle: sgTitle,
      onOpenLaunchTarget,
      onNavigate,
    })
    if (!sgId) {
      ungrouped.push(card)
      continue
    }
    let bucket = bySubgroup.get(sgId)
    if (!bucket) {
      bucket = { id: sgId, title: sgTitle || sgId, cards: [] }
      bySubgroup.set(sgId, bucket)
    }
    bucket.cards.push(card)
  }
  return {
    cards: ungrouped,
    subgroups: [...bySubgroup.values()].map(bucket => ({
      id: bucket.id,
      storageKey: `${storagePrefix}:sub:${bucket.id}`,
      title: bucket.title,
      cards: bucket.cards,
    })),
  }
}

export function buildProviderPluginSection(input: {
  readonly provider: ConversationPaneProvider
  readonly providerGroups: readonly ConversationPaneLaunchTargetGroup[]
  readonly t: Copy
  readonly onOpenProvider: (type: string) => void
  readonly onOpenLaunchTarget: (target: ConversationPaneLaunchTarget) => void
  readonly onNavigate: (path: string) => void
}): NewPageSection {
  const { provider, providerGroups, t, onOpenProvider, onOpenLaunchTarget, onNavigate } = input
  const normalizedGroups = mergeLaunchTargetGroups([providerGroups])
  const allItems = normalizedGroups.flatMap(group => group.items)
  const liveItems = allItems.filter(item => !isSafeInternalNavigatePath(item.navigatePath))
  const isPureSetupOnly = allItems.length > 0 && liveItems.length === 0

  const headerActions: NewPageGroupAction[] = []
  if (liveItems.length > 0) {
    headerActions.push({
      key: `provider:${provider.type}:add`,
      kind: 'create',
      label: resolveProviderHeaderActionLabel(provider, t),
      providerType: provider.type,
      onClick: () => onOpenProvider(provider.type),
    })
  }
  if (provider.supportsRemoteNode) {
    headerActions.push({
      key: `provider:${provider.type}:manage-devices`,
      kind: 'manage-devices',
      label: t('right.dock.new.group.manage.devices'),
      providerType: provider.type,
      navigatePath: MANAGER_NODES_SETTINGS_PATH,
      onClick: () => onNavigate(MANAGER_NODES_SETTINGS_PATH),
    })
  }

  // Case A: No launch targets returned (empty/headless state) -> single fallback provider card directly under Level 1.
  if (allItems.length === 0) {
    const copy = resolveProviderEmptyCardCopy(provider, t)
    return {
      id: `provider:${provider.type}`,
      title: provider.title,
      icon: provider.icon,
      paneType: provider.type,
      liveCount: 0,
      totalCardCount: 1,
      headerActions,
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
      subgroups: [],
      deviceGroups: [],
    }
  }

  // Case B: Pure setup-only state (only navigatePath setup cards, no live devices yet) -> directly under Level 1.
  if (isPureSetupOnly) {
    const setupCards = allItems.map(item =>
      buildLaunchTargetCard({
        item,
        providerTitle: provider.title,
        onOpenLaunchTarget,
        onNavigate,
      })
    )
    return {
      id: `provider:${provider.type}`,
      title: provider.title,
      icon: provider.icon,
      paneType: provider.type,
      liveCount: 0,
      totalCardCount: setupCards.length,
      headerActions,
      cards: setupCards,
      subgroups: [],
      deviceGroups: [],
    }
  }

  // Case C1: Single device group -> flatten cards directly beneath Level-1 plugin header (no redundant Level-2 wrapper).
  if (normalizedGroups.length === 1) {
    const onlyGroup = normalizedGroups[0]!
    const partitioned = partitionCardsBySubgroup({
      items: onlyGroup.items,
      storagePrefix: `device:${provider.type}:${onlyGroup.id}`,
      providerTitle: provider.title,
      deviceTitle: onlyGroup.title,
      onOpenLaunchTarget,
      onNavigate,
    })
    return {
      id: `provider:${provider.type}`,
      title: provider.title,
      icon: provider.icon,
      paneType: provider.type,
      liveCount: liveItems.length,
      totalCardCount: onlyGroup.items.length,
      headerActions,
      cards: partitioned.cards,
      subgroups: partitioned.subgroups,
      deviceGroups: [],
    }
  }

  // Case C2: Multiple device groups (>= 2) -> nested collapsible Level-2 device sub-sections.
  const deviceGroups: NewPageDeviceGroup[] = normalizedGroups.map(group => {
    const storageKey = `device:${provider.type}:${group.id}`
    const partitioned = partitionCardsBySubgroup({
      items: group.items,
      storagePrefix: storageKey,
      providerTitle: provider.title,
      deviceTitle: group.title,
      onOpenLaunchTarget,
      onNavigate,
    })
    return {
      id: group.id,
      storageKey,
      title: group.title,
      cards: partitioned.cards,
      subgroups: partitioned.subgroups,
    }
  })

  return {
    id: `provider:${provider.type}`,
    title: provider.title,
    icon: provider.icon,
    paneType: provider.type,
    liveCount: liveItems.length,
    totalCardCount: allItems.length,
    headerActions,
    cards: [],
    subgroups: [],
    deviceGroups,
  }
}

function filterSubgroups(
  subgroups: readonly NewPageSubgroup[],
  normalizedQuery: string,
): readonly NewPageSubgroup[] {
  const out: NewPageSubgroup[] = []
  for (const sg of subgroups) {
    const sgMatched = sg.title.toLowerCase().includes(normalizedQuery)
    const matchedCards = sgMatched ? sg.cards : sg.cards.filter(card => card.searchText.includes(normalizedQuery))
    if (matchedCards.length > 0) {
      out.push({ ...sg, cards: matchedCards })
    }
  }
  return out
}

export function filterNewPageSections(
  sections: readonly NewPageSection[],
  normalizedQuery: string,
): readonly NewPageSection[] {
  if (!normalizedQuery) return sections
  const out: NewPageSection[] = []
  for (const section of sections) {
    const pluginMatched = section.title.toLowerCase().includes(normalizedQuery)
    if (pluginMatched) {
      out.push(section)
      continue
    }
    const cards = section.cards.filter(card => card.searchText.includes(normalizedQuery))
    const subgroups = filterSubgroups(section.subgroups, normalizedQuery)
    const deviceGroups: NewPageDeviceGroup[] = []
    for (const device of section.deviceGroups) {
      const deviceMatched = device.title.toLowerCase().includes(normalizedQuery)
      if (deviceMatched) {
        deviceGroups.push(device)
        continue
      }
      const matchedCards = device.cards.filter(card => card.searchText.includes(normalizedQuery))
      const matchedSubgroups = filterSubgroups(device.subgroups, normalizedQuery)
      if (matchedCards.length > 0 || matchedSubgroups.length > 0) {
        deviceGroups.push({ ...device, cards: matchedCards, subgroups: matchedSubgroups })
      }
    }
    if (cards.length > 0 || subgroups.length > 0 || deviceGroups.length > 0) {
      out.push({ ...section, cards, subgroups, deviceGroups })
    }
  }
  return out
}
