import { lazy, Suspense } from 'cordisx/react'
import type { CordisXSessionSummary } from 'cordisx/contracts'
import type { OpenCardMenu } from './conversation-list-card-menu-host.js'
import { SidebarListDialogs } from './display-rules-active-bar.js'
import type { Copy } from './locales.js'
import type { MeshNodeCatalog } from './mesh-peer-meta.js'
import { GLOBAL_RULES_SCOPE, isGroupWhitelistedInOrg, type SidebarRulesState } from './organization-hidden-rules.js'
import { type ConversationSection, type GroupMode, isProjectPinned, type OrganizationState } from './organization.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'
import type { SidebarContextMenuState } from './sidebar-context-menu.js'
import type { CreateChatIntent } from './sidebar-group-actions.js'
import type { BatchGroupMoveItem } from './sidebar-multiselect.js'

const LazyCardMenuHost = lazy(async () => ({
  default: (await import('./conversation-list-card-menu-host.js')).ConversationListCardMenuHost,
}))
const LazySidebarContextMenu = lazy(async () => ({
  default: (await import('./sidebar-context-menu.js')).SidebarContextMenu,
}))
const LazySidebarBatchBar = lazy(async () => ({
  default: (await import('./sidebar-batch-bar.js')).SidebarBatchBar,
}))

export type ConversationListOverlaysProps = {
  readonly t: Copy
  readonly org: OrganizationState
  readonly rawSections: readonly ConversationSection[]
  readonly sectionIds: readonly string[]
  readonly allTags: readonly string[]
  readonly selectedKey?: string
  readonly archivedOpen: boolean
  readonly canCreate: boolean
  readonly canTaskControl: boolean
  readonly busy: boolean
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog: MeshNodeCatalog
  readonly nestedChannelTaskParentKeys: ReadonlyMap<string, string>
  readonly openCardMenu: OpenCardMenu | null
  readonly sidebarContextMenu: SidebarContextMenuState | null
  readonly sidebarRulesState: SidebarRulesState
  readonly rulesDialogScope: string | null
  readonly pendingDeleteSession: CordisXSessionSummary | null
  readonly selectedMultiSessions: readonly CordisXSessionSummary[]
  readonly onClearMultiSelect: () => void
  readonly onCloseCardMenu: () => void
  readonly onCloseContextMenu: () => void
  readonly onOpenRulesDialog: (scope: string) => void
  readonly onCloseRulesDialog: () => void
  readonly onRequestDeleteSession: (session: CordisXSessionSummary) => void
  readonly onCloseDeleteDialog: () => void
  readonly onStartRenameGroup: (groupId: string, label: string) => void
  readonly onUpdateSidebarRules: (next: SidebarRulesState) => void
  readonly onHideGroup: (groupLabel: string) => void
  readonly onUnhideAllInSection?: (section: ConversationSection) => void
  readonly onQuickAddActivityRule?: (
    sec: ConversationSection,
    match: 'within_days' | 'older_than_days',
    days: number,
    action: 'only' | 'subgroup',
  ) => void
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onOpenCreate: (intent?: CreateChatIntent) => void
  readonly onOpenInRightDock?: (session: CordisXSessionSummary) => void
  readonly onOpenInSplit?: (session: CordisXSessionSummary, zone: 'left' | 'right' | 'top' | 'bottom') => void
  readonly onTogglePin: (ref: Ref, nativePinned: boolean) => void
  readonly onHideSession?: (ref: Ref) => void
  readonly onUnhideSession?: (ref: Ref, sectionId: string, matchedByRule: boolean) => void
  readonly onSetSessionCustomTitle?: (ref: Ref, title: string) => void
  readonly onSetSessionGroup: (ref: Ref, groupId: string | null, hasNativeBucket: boolean) => void
  readonly onCreateGroup?: (name: string) => void
  readonly onCreateGroupAndMove: (name: string, ref: Ref) => void
  readonly onRenameGroup: (groupId: string, name: string) => void
  readonly onDeleteGroup: (groupId: string) => void
  readonly onToggleProjectPin?: (sectionId: string) => void
  readonly onToggleSectionCollapsed: (sectionId: string) => void
  readonly onSetAllSectionsCollapsed?: (sectionIds: readonly string[], collapsed: boolean) => void
  readonly onGroupModeChange: (mode: GroupMode) => void
  readonly onSetSessionTags: (ref: Ref, tags: readonly string[]) => void
  readonly onMoveSessionByDelta: (input: {
    readonly ref: Ref
    readonly sectionId: string
    readonly orderedSectionKeys: readonly string[]
    readonly delta: -1 | 1
  }) => void
  readonly onRenameSessionNative?: (session: CordisXSessionSummary, title: string) => void
  readonly onForkSession?: (session: CordisXSessionSummary) => void
  readonly onArchiveOrRestore: (session: CordisXSessionSummary) => void
  readonly onDeleteSession?: (session: CordisXSessionSummary) => Promise<void>
  readonly onCopySessionMarkdown?: (session: CordisXSessionSummary) => Promise<void> | void
  readonly onMenuFeedback?: (message: string) => void
  readonly onMenuError?: (error: unknown) => void
  readonly onRefreshList?: () => void
  readonly onBatchHideSessions?: (refs: readonly Ref[]) => void
  readonly onBatchSetSessionGroup?: (items: readonly BatchGroupMoveItem[], groupId: string | null) => void
  readonly onBatchCreateGroupAndMove?: (name: string, items: readonly BatchGroupMoveItem[]) => void
  readonly onBatchAddSessionTag?: (refs: readonly Ref[], tag: string) => void
  readonly onBatchArchiveSessions?: (sessions: readonly CordisXSessionSummary[]) => void
}

export function ConversationListOverlays({
  t,
  org,
  rawSections,
  sectionIds,
  allTags,
  selectedKey,
  archivedOpen,
  canCreate,
  canTaskControl,
  busy,
  runtimeTargets,
  meshCatalog,
  nestedChannelTaskParentKeys,
  openCardMenu,
  sidebarContextMenu,
  sidebarRulesState,
  rulesDialogScope,
  pendingDeleteSession,
  selectedMultiSessions,
  onClearMultiSelect,
  onCloseCardMenu,
  onCloseContextMenu,
  onOpenRulesDialog,
  onCloseRulesDialog,
  onRequestDeleteSession,
  onCloseDeleteDialog,
  onStartRenameGroup,
  onUpdateSidebarRules,
  onHideGroup,
  onUnhideAllInSection,
  onQuickAddActivityRule,
  resolveSessionLink,
  onOpenCreate,
  onOpenInRightDock,
  onOpenInSplit,
  onTogglePin,
  onHideSession,
  onUnhideSession,
  onSetSessionCustomTitle,
  onSetSessionGroup,
  onCreateGroup,
  onCreateGroupAndMove,
  onDeleteGroup,
  onToggleProjectPin,
  onToggleSectionCollapsed,
  onSetAllSectionsCollapsed,
  onGroupModeChange,
  onSetSessionTags,
  onMoveSessionByDelta,
  onRenameSessionNative,
  onForkSession,
  onArchiveOrRestore,
  onDeleteSession,
  onCopySessionMarkdown,
  onMenuFeedback,
  onMenuError,
  onRefreshList,
  onBatchHideSessions,
  onBatchSetSessionGroup,
  onBatchCreateGroupAndMove,
  onBatchAddSessionTag,
  onBatchArchiveSessions,
}: ConversationListOverlaysProps) {
  return (
    <>
      {openCardMenu && (
        <Suspense fallback={null}>
          <LazyCardMenuHost
            t={t}
            openCardMenu={openCardMenu}
            org={org}
            allTags={allTags}
            selectedKey={selectedKey}
            canTaskControl={canTaskControl}
            busy={busy}
            runtimeTargets={runtimeTargets}
            meshCatalog={meshCatalog}
            nestedChannelTaskParentKeys={nestedChannelTaskParentKeys}
            resolveSessionLink={resolveSessionLink}
            onClose={restoreFocus => {
              const restore = openCardMenu.anchor.restoreFocus
              onCloseCardMenu()
              if (restoreFocus) requestAnimationFrame(() => restore?.())
            }}
            onOpenInRightDock={onOpenInRightDock}
            onOpenInSplit={onOpenInSplit}
            onTogglePin={onTogglePin}
            onHideSession={onHideSession}
            onUnhideSession={onUnhideSession}
            onSetSessionCustomTitle={onSetSessionCustomTitle}
            onSetSessionGroup={onSetSessionGroup}
            onCreateGroupAndMove={onCreateGroupAndMove}
            onGroupModeChange={onGroupModeChange}
            onSetSessionTags={onSetSessionTags}
            onMoveSessionByDelta={onMoveSessionByDelta}
            onRenameSessionNative={onRenameSessionNative}
            onForkSession={onForkSession}
            onArchiveOrRestore={onArchiveOrRestore}
            onRequestDelete={onDeleteSession ? onRequestDeleteSession : undefined}
            onCopySessionMarkdown={onCopySessionMarkdown}
            onMenuFeedback={onMenuFeedback}
            onMenuError={onMenuError}
          />
        </Suspense>
      )}

      {sidebarContextMenu && (
        <Suspense fallback={null}>
          <LazySidebarContextMenu
            t={t}
            state={sidebarContextMenu}
            canCreate={canCreate}
            busy={busy}
            onClose={restoreFocus => {
              const restore = sidebarContextMenu.kind === 'group' ? sidebarContextMenu.restoreFocus : undefined
              onCloseContextMenu()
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
            onStartRenameGroup={onStartRenameGroup}
            onDeleteGroup={onDeleteGroup}
            isProjectPinned={sectionId => isProjectPinned(org, sectionId)}
            onToggleProjectPin={onToggleProjectPin}
            onHideGroup={onHideGroup}
            onUnhideAllInSection={onUnhideAllInSection}
            rulesMode={sidebarRulesState.mode}
            isGroupWhitelisted={label => isGroupWhitelistedInOrg(org, label)}
            sidebarRules={sidebarRulesState.rules}
            onQuickAddActivityRule={onQuickAddActivityRule}
            onExpandAllSections={onSetAllSectionsCollapsed
              ? () => onSetAllSectionsCollapsed(sectionIds, false)
              : undefined}
            onCollapseAllSections={onSetAllSectionsCollapsed
              ? () => onSetAllSectionsCollapsed(sectionIds, true)
              : undefined}
            onOpenDisplayRules={scope => onOpenRulesDialog(scope ?? GLOBAL_RULES_SCOPE)}
            onRefreshList={onRefreshList}
          />
        </Suspense>
      )}

      {selectedMultiSessions.length > 0 && !archivedOpen && (
        <Suspense fallback={null}>
          <LazySidebarBatchBar
            t={t}
            selectedSessions={selectedMultiSessions}
            org={org}
            allTags={allTags}
            canTaskControl={canTaskControl}
            busy={busy}
            onClear={onClearMultiSelect}
            onBatchHideSessions={onBatchHideSessions}
            onBatchSetSessionGroup={onBatchSetSessionGroup}
            onBatchCreateGroupAndMove={onBatchCreateGroupAndMove}
            onBatchAddSessionTag={onBatchAddSessionTag}
            onBatchArchiveSessions={onBatchArchiveSessions}
          />
        </Suspense>
      )}

      <SidebarListDialogs
        t={t}
        org={org}
        rawSections={rawSections}
        sidebarRulesState={sidebarRulesState}
        rulesDialogScope={rulesDialogScope}
        remotePeers={meshCatalog.peers}
        pendingDeleteSession={pendingDeleteSession}
        busy={busy}
        onChangeRulesState={onUpdateSidebarRules}
        onCloseRulesDialog={onCloseRulesDialog}
        onCloseDeleteDialog={onCloseDeleteDialog}
        onDeleteSession={onDeleteSession}
      />
    </>
  )
}
