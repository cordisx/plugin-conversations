import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { ModelGlyph, RuntimeGlyph, SectionChevron } from './brand-icons.js'
import type { Copy } from './locales.js'
import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import { MeshGroupRemoteCornerBadge } from './mesh-peer-ui.js'
import type { ConversationSection, GroupMode, NativeSectionFilter } from './organization.js'
import {
  computeExpandGroupAction,
  DEFAULT_GROUP_VISIBLE_LIMIT,
  type GroupVisibleLimits,
  shouldAutoFillSectionOnExpand,
} from './sidebar-group-pagination.js'
import {
  type CreateChatIntent,
  resolveGroupNewChatIntent,
  resolveGroupNewChatLabel,
  shouldShowGroupHeaderActions,
} from './sidebar-group-actions.js'

export function summarizeSidebarSections(
  sections: readonly ConversationSection[],
  nativeProjects: readonly { readonly sessionCount?: number; readonly totalSessionCount?: number }[],
) {
  const totalVisibleSessions = sections.reduce(
    (sum, s) =>
      sum + s.items.length + (s.hiddenItems?.length ?? 0)
      + (s.children?.reduce((childSum, c) => childSum + c.items.length + (c.hiddenItems?.length ?? 0), 0) ?? 0),
    0,
  )
  const hasMetadataBackedSections = sections.some(
    s => (s.expectedCount ?? 0) > 0 || Boolean(s.children?.some(c => (c.expectedCount ?? 0) > 0)),
  )
  const hasCompleteProjectMeta = nativeProjects.some(
    p => p.sessionCount !== undefined || p.totalSessionCount !== undefined,
  )
  const sectionIds = sections.flatMap(s => [s.id, ...(s.children?.map(c => c.id) ?? [])])
  return { totalVisibleSessions, hasMetadataBackedSections, hasCompleteProjectMeta, sectionIds }
}

export function renderSectionIcon(section: ConversationSection): ReactNode {
  if (section.kind === 'pinned') return <Icon name='host:pinned' className='cx-group-icon' aria-hidden='true' />
  if (section.kind === 'project-root') return <Icon name='host:layers' className='cx-group-icon' aria-hidden='true' />
  if (section.kind === 'custom' || section.kind === 'native-group' || section.kind === 'project') {
    return (
      <Icon
        name={section.collapsed ? 'host:folder' : 'host:folder-open'}
        className='cx-group-icon'
        aria-hidden='true'
      />
    )
  }
  if (section.kind === 'ungrouped') return <Icon name='host:clock' className='cx-group-icon' aria-hidden='true' />
  if (section.kind === 'runtime') return <RuntimeGlyph runtimeId={section.runtimeId} size={16} />
  if (section.kind === 'model') {
    return section.modelIdentity
      ? <ModelGlyph providerId={section.modelIdentity.providerId} modelId={section.modelIdentity.modelId} size={16} />
      : <Icon name='host:chat' className='cx-group-icon' aria-hidden='true' />
  }
  return <Icon name='host:tags' className='cx-group-icon' aria-hidden='true' />
}

export type GroupMoreMenuTrigger = {
  readonly section: ConversationSection
  readonly x: number
  readonly y: number
  readonly align?: 'start' | 'end'
  readonly triggerEl?: HTMLElement | null
  readonly restoreFocus?: () => void
}

type Props = {
  readonly t: Copy
  readonly section: ConversationSection
  readonly icon: ReactNode
  readonly remoteOnlyPeers?: readonly MeshPeerDescriptor[]
  readonly canCreate: boolean
  readonly busy: boolean
  readonly isMenuOpen: boolean
  readonly isRenaming?: boolean
  readonly renameDraft?: string
  readonly renameInputRef?: RefObject<HTMLInputElement | null>
  readonly draggable?: boolean
  readonly onDragPointerDown?: (
    section: ConversationSection,
    event: {
      readonly pointerId: number
      readonly button: number
      readonly clientY: number
      readonly target: EventTarget | null
    },
  ) => void
  readonly shouldSuppressClick?: () => boolean
  readonly onRenameDraftChange?: (next: string) => void
  readonly onSubmitRename?: (groupId: string) => void
  readonly onCancelRename?: () => void
  readonly onToggleSection: (section: ConversationSection) => void
  readonly onOpenCreate: (intent?: CreateChatIntent) => void
  readonly onOpenContextMenu: (trigger: GroupMoreMenuTrigger) => void
  readonly onToggleMoreMenu: (trigger: GroupMoreMenuTrigger) => void
}

export function useSidebarSectionPagination(input: {
  readonly sections: readonly ConversationSection[]
  readonly groupMode: GroupMode
  readonly archivedOpen: boolean
  readonly catalogLoaded: boolean
  readonly unavailable: boolean
  readonly searchActive: boolean
  readonly filterSignature?: string
  readonly hasMore: boolean
  readonly loadingMore: boolean
  readonly hasCompleteProjectMeta: boolean
  readonly loadingSections?: ReadonlySet<string>
  readonly exhaustedSections?: ReadonlySet<string>
  readonly onLoadMore: () => void
  readonly onLoadSection?: (sectionId: string, filter: NativeSectionFilter) => void
  readonly onClearLoadMoreFailure?: () => void
  readonly onToggleSectionCollapsed: (sectionId: string) => void
}) {
  const {
    sections,
    groupMode,
    archivedOpen,
    catalogLoaded,
    unavailable,
    searchActive,
    filterSignature = '',
    hasMore,
    loadingMore,
    hasCompleteProjectMeta,
    loadingSections,
    exhaustedSections,
    onLoadMore,
    onLoadSection,
    onClearLoadMoreFailure,
    onToggleSectionCollapsed,
  } = input
  const [expandedLimits, setExpandedLimits] = useState<GroupVisibleLimits>({})
  const [loadingExpandTarget, setLoadingExpandTarget] = useState<string | null>(null)
  const autoFilledRecentRef = useRef(false)

  useEffect(() => {
    if (!loadingMore) setLoadingExpandTarget(null)
  }, [loadingMore])

  useEffect(() => {
    setExpandedLimits({})
    setLoadingExpandTarget(null)
    autoFilledRecentRef.current = false
  }, [groupMode, filterSignature])

  const recentSection = sections.find(section => section.kind === 'ungrouped')
  const recentItemCount = recentSection?.items.length ?? 0
  const recentNeedsAutoFill = Boolean(
    recentSection
      && !recentSection.collapsed
      && !archivedOpen
      && catalogLoaded
      && !unavailable
      && shouldAutoFillSectionOnExpand({
        section: recentSection,
        searchActive,
        hasMore,
        hasLoader: Boolean(onLoadSection),
        isLoading: Boolean(loadingSections?.has(recentSection.id)),
        isExhausted: Boolean(exhaustedSections?.has(recentSection.id)),
      }),
  )
  useEffect(() => {
    if (recentItemCount >= DEFAULT_GROUP_VISIBLE_LIMIT) {
      autoFilledRecentRef.current = false
      return
    }
    if (!recentNeedsAutoFill || !recentSection?.nativeFilter || !onLoadSection || autoFilledRecentRef.current) return
    autoFilledRecentRef.current = true
    onLoadSection(recentSection.id, recentSection.nativeFilter)
  }, [recentNeedsAutoFill, recentItemCount, recentSection?.id])

  const isTargetLoading = (targetId: string) =>
    Boolean(loadingSections?.has(targetId))
    || (loadingMore && (loadingExpandTarget === targetId || loadingExpandTarget === null))

  const handleToggleSection = (section: ConversationSection) => {
    onToggleSectionCollapsed(section.id)
    if (
      section.collapsed
      && shouldAutoFillSectionOnExpand({
        section,
        searchActive,
        hasMore,
        hasLoader: Boolean(onLoadSection),
        isLoading: Boolean(loadingSections?.has(section.id)),
        isExhausted: Boolean(exhaustedSections?.has(section.id)),
      })
    ) {
      onLoadSection!(section.id, section.nativeFilter!)
    }
  }

  const handleExpandGroup = (section: ConversationSection, totalLoaded: number) => {
    const dedicated = Boolean(section.nativeFilter && onLoadSection)
    const outcome = computeExpandGroupAction({
      sectionId: section.id,
      sectionKind: section.kind,
      totalLoaded,
      expandedLimits,
      hasMore,
      loadingMore: isTargetLoading(section.id),
      expectedTotal: section.expectedCount,
      serverExhausted: exhaustedSections?.has(section.id),
      hasDedicatedLoader: dedicated,
      completeMetadata: section.kind === 'project-root' && hasCompleteProjectMeta,
    })
    setExpandedLimits(outcome.nextLimits)
    if (outcome.shouldLoadMore) {
      if (section.nativeFilter && onLoadSection) {
        onLoadSection(section.id, section.nativeFilter)
      } else {
        setLoadingExpandTarget(section.id)
        onClearLoadMoreFailure?.()
        onLoadMore()
      }
    }
  }

  return {
    expandedLimits,
    isTargetLoading,
    handleToggleSection,
    handleExpandGroup,
  }
}

export function SidebarGroupHeader({
  t,
  section,
  icon,
  remoteOnlyPeers,
  canCreate,
  busy,
  isMenuOpen,
  isRenaming = false,
  renameDraft = '',
  renameInputRef,
  draggable = false,
  onDragPointerDown,
  shouldSuppressClick,
  onRenameDraftChange,
  onSubmitRename,
  onCancelRename,
  onToggleSection,
  onOpenCreate,
  onOpenContextMenu,
  onToggleMoreMenu,
}: Props) {
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const showActions = !isRenaming && shouldShowGroupHeaderActions(section)
  const newChatIntent = showActions && canCreate ? resolveGroupNewChatIntent(section) : undefined
  const showNewChat = newChatIntent !== undefined
  const actionCount = showActions ? (showNewChat ? 2 : 1) : 0
  const newChatLabel = showNewChat ? resolveGroupNewChatLabel(section, t) : ''
  const hasRemoteOnlyBadge = Boolean(remoteOnlyPeers && remoteOnlyPeers.length > 0)
  const remoteTooltip = hasRemoteOnlyBadge
    ? t('mesh.group.tooltip.remote', { nodes: remoteOnlyPeers!.map(peer => peer.displayName).join(', ') })
    : undefined
  const toggleTitle = [section.label, remoteTooltip, section.projectPath].filter(Boolean).join(' · ')

  return (
    <div
      className='cx-group-header'
      data-has-actions={showActions ? 'true' : undefined}
      data-action-count={actionCount > 0 ? actionCount : undefined}
      data-menu-open={isMenuOpen ? 'true' : undefined}
      data-section-draggable={draggable ? 'true' : undefined}
      onPointerDown={event => {
        if (draggable) onDragPointerDown?.(section, event)
      }}
      onContextMenu={event => {
        if (event.shiftKey) return
        if (event.target instanceof Element && event.target.closest('input, textarea')) return
        event.preventDefault()
        event.stopPropagation()
        onOpenContextMenu({
          section,
          x: event.clientX,
          y: event.clientY,
          align: 'start',
        })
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
              onChange={e => onRenameDraftChange?.(e.currentTarget.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  onSubmitRename?.(section.groupId!)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  onCancelRename?.()
                }
              }}
            />
            <Button
              variant='secondary'
              disabled={!renameDraft.trim()}
              onClick={() => onSubmitRename?.(section.groupId!)}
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
              aria-label={section.label}
              title={toggleTitle}
              data-remote-only={hasRemoteOnlyBadge ? 'true' : undefined}
              data-remote-nodes={hasRemoteOnlyBadge ? remoteOnlyPeers!.map(peer => peer.nodeId).join(',') : undefined}
              onClick={() => {
                if (shouldSuppressClick?.()) return
                onToggleSection(section)
              }}
            >
              <span className='cx-group-icon-slot' aria-hidden='true'>
                {icon}
                {hasRemoteOnlyBadge && <MeshGroupRemoteCornerBadge peers={remoteOnlyPeers!} />}
              </span>
              <span className='cx-group-heading'>
                <span className='cx-group-title'>{section.label}</span>
                <SectionChevron collapsed={section.collapsed} />
              </span>
            </button>
            {showActions && (
              <div
                className='cx-group-header-actions'
                role='group'
                aria-label={t('group.actions')}
                data-open={isMenuOpen ? 'true' : undefined}
              >
                {showNewChat && (
                  <button
                    type='button'
                    className='cx-group-action-btn cx-group-action-new-chat'
                    data-group-action='new-chat'
                    disabled={busy}
                    aria-label={newChatLabel}
                    title={newChatLabel}
                    onPointerDown={event => event.stopPropagation()}
                    onClick={event => {
                      event.stopPropagation()
                      onOpenCreate(newChatIntent)
                    }}
                  >
                    <Icon name='host:new' className='cx-row-action-icon' aria-hidden='true' />
                  </button>
                )}
                <button
                  ref={moreBtnRef}
                  type='button'
                  className='cx-group-action-btn cx-group-action-more'
                  data-group-action='more'
                  aria-label={`${t('group.actions')}: ${section.label}`}
                  title={t('group.actions')}
                  aria-haspopup='menu'
                  aria-expanded={isMenuOpen}
                  onPointerDown={event => event.stopPropagation()}
                  onClick={event => {
                    event.stopPropagation()
                    const rect = event.currentTarget.getBoundingClientRect()
                    onToggleMoreMenu({
                      section,
                      x: rect.right,
                      y: rect.bottom + 4,
                      align: 'end',
                      triggerEl: event.currentTarget,
                      restoreFocus: () => moreBtnRef.current?.focus(),
                    })
                  }}
                >
                  <Icon name='host:more' className='cx-row-action-icon' aria-hidden='true' />
                </button>
              </div>
            )}
          </>
        )}
    </div>
  )
}
