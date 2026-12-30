import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import type { ArchivedMutationTracker, ReconcileSnapshotToken } from './archived-sessions.js'
import type { ProviderIconMap } from './brand-icons.js'
import type { LinkedContinuationEdge } from './continuation-chain.js'
import type { StagedTurnFile } from './composer-attachments.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { PendingFileHandoffBatch, PendingFileHandoffCallbacks } from './file-handoff-store.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { WorkbenchDragHandleProps } from './conversations-workbench-model.js'
import type { Draft, Ref } from './session.js'
import type { ReviewCommentBridgeRef } from './use-chat-review-bridge.js'
import type { ChatPaneUiReviewCommentsBinding } from './use-ui-review-comments.js'

export type ChatPaneSplitActions = {
  readonly isMultiPane: boolean
  readonly isFocused: boolean
  readonly isMaximized: boolean
  readonly canSplit: boolean
  readonly onSplitRight: () => void
  readonly onSplitDown: () => void
  readonly onToggleMaximize: () => void
  readonly onClosePane: () => void
  readonly dragHandleProps: WorkbenchDragHandleProps
}

export type ChatPaneRightDockBinding = {
  readonly rightDockOpen: boolean
  readonly rightDockHasTabs: boolean
  readonly onToggleRightDock: () => void
  readonly onOpenSessionInRightDock?: (session: CordisXSessionSummary) => void
  readonly reviewCommentBridgeRef: ReviewCommentBridgeRef
}

export type InitialLiveTurnHandoff = {
  readonly targetKey: string
  readonly turnId?: string
  readonly draft?: Draft
  readonly baselineTurnCount: number
  readonly createdAt: number
  readonly initialProjection?: CordisXSessionProjection
}

export function buildLiveTurnHandoff(
  targetKey: string,
  opts: {
    readonly turnId?: string
    readonly draft?: Draft
    readonly baselineTurnCount: number
    readonly initialProjection?: CordisXSessionProjection
  },
): InitialLiveTurnHandoff {
  return { targetKey, ...opts, createdAt: Date.now() }
}

export type ChatPaneProps = {
  t: Copy
  platform: CordisXPlatform
  documents: Context['documents']
  models: readonly CordisXModelDescriptor[]
  catalogSessions?: readonly CordisXSessionSummary[]
  runtimeTargets?: readonly RuntimeTarget[]
  runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  providerIcons?: ProviderIconMap
  target: Ref
  narrow?: boolean
  updateSummary: (chat: CordisXSessionProjection, token?: ReconcileSnapshotToken) => void
  onLiveProjectionChange?: (ref: Ref, chat: CordisXSessionProjection | undefined) => void
  archiveGuard?: ArchivedMutationTracker
  initialDraft?: Draft
  initialNotice?: string
  initialLiveTurn?: InitialLiveTurnHandoff
  initialMemoryFiles?: readonly StagedTurnFile[]
  pendingFileBatches?: readonly PendingFileHandoffBatch[]
  fileHandoffCallbacks?: PendingFileHandoffCallbacks
  externalSyncSeq?: number
  onBack?: () => void
  onExpandList?: () => void
  listOpen?: boolean
  resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  org?: OrganizationState
  onTogglePin?: (ref: Ref) => void
  onHideSession?: (ref: Ref) => void
  onUnhideSession?: (ref: Ref) => void
  onSetCustomTitle?: (ref: Ref, title: string) => void
  onSetSessionGroup?: (ref: Ref, groupId: string | null) => void
  onCreateGroupAndMove?: (name: string, ref: Ref) => void
  onSetSessionTags?: (ref: Ref, tags: readonly string[]) => void
  onArchiveSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  onRestoreSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  onForkedSession?: (forked: CordisXSessionSummary) => void
  onDeletedSession?: (ref: Ref) => void
  onContinuedSession?: (destination: CordisXSessionProjection, notice?: string) => void
  onOpenLinkedSession?: (peerRef: Ref) => Promise<void> | void
  onObserveContinuationLinks?: (edges: readonly LinkedContinuationEdge[]) => void
  onStartNewChatWithQuotes?: (quotes: readonly QuoteChip[]) => void
  knownContinuationLinks?: readonly LinkedContinuationEdge[]
  rightDock?: ChatPaneRightDockBinding
  splitPaneActions?: ChatPaneSplitActions
  uiReviewComments?: ChatPaneUiReviewCommentsBinding
  /** Omit outer ChatHeader and avoid hijacking the primary review-comment bridge when mounted in a Right Dock tab. */
  embeddedInRightDock?: boolean
}
