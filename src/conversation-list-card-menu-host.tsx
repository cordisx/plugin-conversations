import type { CordisXSessionSummary } from 'cordisx/contracts'
import { type CardMenuAnchor, ConversationCardMenu } from './conversation-card-menu.js'
import { resolveSessionArchiveSupport } from './local-archive.js'
import type { Copy } from './locales.js'
import type { MeshNodeCatalog } from './mesh-peer-meta.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { doesSectionRuleMatchSession } from './organization-hidden-rules.js'
import { type GroupMode, hasNativeBucketMetadata, isSessionPinned, type OrganizationState } from './organization.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { resolveSessionControlCapabilities } from './session-menu-actions.js'
import { key, type Ref } from './session.js'

export type OpenCardMenu = {
  readonly session: CordisXSessionSummary
  readonly sectionId: string
  readonly isHiddenInSection?: boolean
  readonly orderedSectionKeys: readonly string[]
  readonly anchor: CardMenuAnchor
  readonly initialMode?: 'menu' | 'tags'
}

export function ConversationListCardMenuHost({
  t,
  openCardMenu,
  org,
  allTags,
  selectedKey,
  canTaskControl,
  busy,
  runtimeTargets,
  meshCatalog,
  nestedChannelTaskParentKeys,
  resolveSessionLink,
  onClose,
  onOpenInRightDock,
  onOpenInSplit,
  onTogglePin,
  onHideSession,
  onUnhideSession,
  onSetSessionCustomTitle,
  onSetSessionGroup,
  onCreateGroupAndMove,
  onGroupModeChange,
  onSetSessionTags,
  onMoveSessionByDelta,
  onRenameSessionNative,
  onForkSession,
  onArchiveOrRestore,
  onRequestDelete,
  onCopySessionMarkdown,
  onMenuFeedback,
  onMenuError,
}: {
  readonly t: Copy
  readonly openCardMenu: OpenCardMenu
  readonly org: OrganizationState
  readonly allTags: readonly string[]
  readonly selectedKey?: string
  readonly canTaskControl: boolean
  readonly busy: boolean
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog: MeshNodeCatalog
  readonly nestedChannelTaskParentKeys: ReadonlyMap<string, string>
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onClose: (restoreFocus: boolean) => void
  readonly onOpenInRightDock?: (session: CordisXSessionSummary) => void
  readonly onOpenInSplit?: (session: CordisXSessionSummary, zone: 'left' | 'right' | 'top' | 'bottom') => void
  readonly onTogglePin: (ref: Ref, nativePinned: boolean) => void
  readonly onHideSession?: (ref: Ref) => void
  readonly onUnhideSession?: (ref: Ref, sectionId: string, matchedByRule: boolean) => void
  readonly onSetSessionCustomTitle?: (ref: Ref, title: string) => void
  readonly onSetSessionGroup: (ref: Ref, groupId: string | null, hasNativeBucket: boolean) => void
  readonly onCreateGroupAndMove: (name: string, ref: Ref) => void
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
  readonly onRequestDelete?: (session: CordisXSessionSummary) => void
  readonly onCopySessionMarkdown?: (session: CordisXSessionSummary) => Promise<void> | void
  readonly onMenuFeedback?: (message: string) => void
  readonly onMenuError?: (error: unknown) => void
}) {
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
      isHiddenInSection={Boolean(openCardMenu.isHiddenInSection)}
      isNestedChannelTask={nestedChannelTaskParentKeys.has(canonical)}
      tags={meta?.tags ?? []}
      allTags={allTags}
      canMoveUp={idx > 0}
      canMoveDown={idx >= 0 && idx < openCardMenu.orderedSectionKeys.length - 1}
      capabilities={menuControlCaps}
      localArchiveAction={localArchiveAction}
      busy={busy}
      initialMode={openCardMenu.initialMode}
      resolveSessionLink={resolveSessionLink}
      onClose={onClose}
      onOpenInRightDock={onOpenInRightDock ? () => onOpenInRightDock(openCardMenu.session) : undefined}
      onOpenInSplit={onOpenInSplit && selectedKey !== canonical
        ? zone => onOpenInSplit(openCardMenu.session, zone)
        : undefined}
      onTogglePin={() => onTogglePin(openCardMenu.session.ref, nativePinned)}
      onHideSession={onHideSession ? () => onHideSession(openCardMenu.session.ref) : undefined}
      onUnhideSession={onUnhideSession
        ? () => {
          const matched = doesSectionRuleMatchSession({
            org,
            sectionId: openCardMenu.sectionId,
            session: openCardMenu.session,
            runtimeTargets,
            meshCatalog,
          })
          onUnhideSession(openCardMenu.session.ref, openCardMenu.sectionId, matched)
        }
        : undefined}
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
      onRequestDelete={onRequestDelete ? () => onRequestDelete(openCardMenu.session) : undefined}
      onCopyMarkdown={onCopySessionMarkdown
        ? async () => {
          await onCopySessionMarkdown(openCardMenu.session)
          onMenuFeedback?.(t('session.copied.markdown'))
        }
        : undefined}
      onFeedback={onMenuFeedback}
      onError={onMenuError}
    />
  )
}
