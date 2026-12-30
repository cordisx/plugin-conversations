import type { ReactNode } from 'cordisx/react'
import type { CordisXModelDescriptor, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import type { ConversationsSidebarFilterRegistryService } from './conversation-sidebar-filter-contract.js'
import type { WorkbenchExternalDrag } from './conversations-workbench-model.js'
import type { Copy } from './locales.js'
import type { MeshNodeFilter } from './mesh-peer-meta.js'
import type {
  ExtendedTasksListInput,
  NativeGroupDescriptor,
  NativeProjectDescriptor,
} from './native-session-metadata.js'
import type { SidebarRulesState } from './organization-hidden-rules.js'
import type { GroupMode, NativeSectionFilter, OrganizationState } from './organization.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'
import type { CreateChatIntent } from './sidebar-group-actions.js'
import type { BatchGroupMoveItem } from './sidebar-multiselect.js'
import type { ServerFilteredCatalogMeta } from './use-sidebar-filters.js'

export type ConversationListProps = {
  readonly t: Copy
  readonly hostId?: string
  readonly notices?: ReactNode
  readonly sessions: readonly CordisXSessionSummary[]
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly archivedCatalogSessions?: readonly CordisXSessionSummary[]
  readonly nativeGroups?: readonly NativeGroupDescriptor[]
  readonly nativeProjects?: readonly NativeProjectDescriptor[]
  readonly ungroupedCount?: number
  readonly serverFilterMeta?: ServerFilteredCatalogMeta
  readonly ancestorsByHeadKey?: ReadonlyMap<string, readonly CordisXSessionSummary[]>
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly org: OrganizationState
  readonly selected?: Ref
  readonly openSessionKeys?: ReadonlySet<string>
  readonly creating: boolean
  readonly filter: string
  readonly meshNodeFilter?: MeshNodeFilter
  readonly onMeshNodeFilterChange?: (next: MeshNodeFilter) => void
  readonly sidebarFilterRegistry?: ConversationsSidebarFilterRegistryService
  readonly defaultFilterTrayOpen?: boolean
  readonly autoCollapseOffline?: boolean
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
  readonly focusViewToggleSeq?: number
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
  readonly onOpenInSplit?: (
    session: CordisXSessionSummary,
    zone?: 'left' | 'right' | 'top' | 'bottom',
  ) => void
  readonly onWorkbenchExternalDragMove?: (drag: WorkbenchExternalDrag | null) => void
  readonly onWorkbenchExternalDragCommit?: (input: {
    readonly session: CordisXSessionSummary
    readonly sessionKey: string
    readonly clientX: number
    readonly clientY: number
  }) => boolean
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onArchiveOrRestore: (session: CordisXSessionSummary) => void
  readonly onRenameSessionNative?: (session: CordisXSessionSummary, title: string) => void
  readonly onForkSession?: (session: CordisXSessionSummary) => void
  readonly onDeleteSession?: (session: CordisXSessionSummary) => Promise<void>
  readonly onCopySessionMarkdown?: (session: CordisXSessionSummary) => Promise<void> | void
  readonly onMenuFeedback?: (message: string) => void
  readonly onSetSessionCustomTitle?: (ref: Ref, title: string) => void
  readonly onMenuError?: (error: unknown) => void
  readonly onGroupModeChange: (mode: GroupMode) => void
  readonly onCreateGroup?: (name: string) => void
  readonly onCreateGroupAndMove: (name: string, ref: Ref) => void
  readonly onRenameGroup: (groupId: string, name: string) => void
  readonly onDeleteGroup: (groupId: string) => void
  readonly onToggleProjectPin?: (sectionId: string) => void
  readonly onToggleSectionCollapsed: (sectionId: string) => void
  readonly onReorderSections?: (input: {
    readonly mode: GroupMode
    readonly sectionId: string
    readonly targetIndex: number
    readonly visibleSectionIds: readonly string[]
  }) => void
  readonly onSetAllSectionsCollapsed?: (sectionIds: readonly string[], collapsed: boolean) => void
  readonly onTogglePin: (ref: Ref, nativePinned: boolean) => void
  readonly onHideSession?: (ref: Ref) => void
  readonly onUnhideSession?: (ref: Ref, sectionId: string, matchedByRule: boolean) => void
  readonly onUnhideAllInSection?: (
    sectionId: string,
    hiddenSessions: readonly CordisXSessionSummary[],
    ruleMatchedKeys: ReadonlySet<string>,
  ) => void
  readonly onSetSidebarRules?: (next: SidebarRulesState) => void
  readonly onBatchHideSessions?: (refs: readonly Ref[]) => void
  readonly onBatchSetSessionGroup?: (items: readonly BatchGroupMoveItem[], groupId: string | null) => void
  readonly onBatchCreateGroupAndMove?: (name: string, items: readonly BatchGroupMoveItem[]) => void
  readonly onBatchAddSessionTag?: (refs: readonly Ref[], tag: string) => void
  readonly onBatchArchiveSessions?: (sessions: readonly CordisXSessionSummary[]) => void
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
