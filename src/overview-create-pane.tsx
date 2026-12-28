import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import * as cordisxUi from 'cordisx/ui'
import type { ProviderIconMap } from './brand-icons.js'
import { type ChatHistoryNoticeEntry, ChatHistoryNoticeList, type HistoryNoticeAction } from './chat-history-error.js'
import type { ChatPaneRightDockBinding } from './chat-pane-types.js'
import { RightDockToggleIcon } from './conversation-pane-runtime-context.js'
import { CreateComposer, modelSelectionKey } from './create-composer.js'
export { resolveCreateHydrationDefaults } from './create-hydration.js'
import type { Choices } from './create-settings.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { Copy } from './locales.js'
import { MessageContent } from './message-content.js'
import {
  type FailedCreateAttempt,
  OptimisticCreateChatPane,
  type OptimisticCreateSession,
} from './optimistic-create.js'
import type { QuoteChip } from './quote-attachment.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { type Draft, key, type PendingCreateFileMigrationRecord, type Ref } from './session.js'
import type { ComposerFilesController } from './use-composer-files.js'
import type { ChatPaneUiReviewCommentsBinding } from './use-ui-review-comments.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import './chat-header.css'

const { Button, Icon } = cordisxUi

type Props = {
  readonly t: Copy
  readonly platform?: CordisXPlatform
  readonly showExpandListButton: boolean
  readonly listOpen?: boolean
  readonly models: readonly CordisXModelDescriptor[]
  readonly sessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  readonly providerIcons?: ProviderIconMap
  readonly providerFilter: string
  readonly setProviderFilter: (providerId: string) => void
  readonly chosen: string
  readonly setChosen: (refKey: string) => void
  readonly selectedModel?: CordisXModelDescriptor
  readonly choices: Choices
  readonly setChoices: (next: Choices) => void
  readonly cwd: string
  readonly setCwd: (next: string) => void
  readonly meshCwdByNode?: Readonly<Record<string, string>>
  readonly onMeshCwdChange?: (nodeId: string, nextCwd: string) => void
  readonly draft: Draft
  readonly onDraftChange: (next: Draft) => void
  readonly quotes?: readonly QuoteChip[]
  readonly onQuotesChange?: (next: readonly QuoteChip[]) => void
  readonly onRemoveQuote?: (id: string) => void
  readonly fileReferences?: readonly WorkspaceFileReference[]
  readonly onFileReferencesChange?: (next: readonly WorkspaceFileReference[]) => void
  readonly pendingReviewCommentCount?: number
  readonly uiReviewComments?: ChatPaneUiReviewCommentsBinding
  readonly filesController: ComposerFilesController
  readonly busy: boolean
  readonly pending: boolean
  readonly canCreateAndSend: boolean
  readonly optimisticSession?: OptimisticCreateSession
  readonly createError?: string
  readonly failedAttempt?: FailedCreateAttempt
  readonly pendingDraft?: Draft
  readonly pendingCreateMigrations?: readonly PendingCreateFileMigrationRecord[]
  readonly onDismissCreateError?: () => void
  readonly onRefreshPendingCreation?: () => void
  readonly onAckPendingCreation?: () => void
  readonly onOpenPendingMigration?: (migration: PendingCreateFileMigrationRecord) => void
  readonly onExpandList: () => void
  readonly onReturnToList: () => void
  readonly onSend: () => void
  readonly rightDock?: ChatPaneRightDockBinding
  /** Omit outer pane header when mounted inside a Right Dock tab so the tab bar serves as the header. */
  readonly embeddedInRightDock?: boolean
}

function buildCreateHistoryNotices(input: {
  readonly t: Copy
  readonly createError: string
  readonly pending: boolean
  readonly pendingCreateMigrations: readonly PendingCreateFileMigrationRecord[]
  readonly busy: boolean
  readonly onDismissCreateError?: () => void
  readonly onRefreshPendingCreation?: () => void
  readonly onAckPendingCreation?: () => void
  readonly onOpenPendingMigration?: (migration: PendingCreateFileMigrationRecord) => void
}): readonly ChatHistoryNoticeEntry[] {
  const {
    t,
    createError,
    pending,
    pendingCreateMigrations,
    busy,
    onDismissCreateError,
    onRefreshPendingCreation,
    onAckPendingCreation,
    onOpenPendingMigration,
  } = input
  const entries: ChatHistoryNoticeEntry[] = []

  if (pending) {
    const actions: HistoryNoticeAction[] = []
    if (onRefreshPendingCreation) {
      actions.push({
        label: t('history.error.refresh'),
        disabled: busy,
        variant: 'secondary',
        onClick: onRefreshPendingCreation,
      })
    }
    if (onAckPendingCreation) {
      actions.push({
        label: t('ack.creation'),
        disabled: busy,
        variant: 'primary',
        onClick: onAckPendingCreation,
      })
    }
    entries.push({
      id: 'create-pending',
      tone: 'warning',
      message: t('check.creation'),
      ...(actions.length > 0 ? { actions } : {}),
    })
  }

  for (const [idx, migration] of pendingCreateMigrations.entries()) {
    const migrationKey = migration.operationId ?? `${key(migration.destination)}:${idx}`
    entries.push({
      id: `create-migration:${migrationKey}`,
      tone: 'warning',
      message: t('attach.accepted.reconcile'),
      ...(onOpenPendingMigration
        ? {
          actions: [
            {
              label: t('continuation.open-destination'),
              disabled: busy,
              variant: 'primary',
              onClick: () => onOpenPendingMigration(migration),
            },
          ],
        }
        : {}),
    })
  }

  const trimmedError = createError.trim()
  if (trimmedError && !(pending && trimmedError === t('create.pending'))) {
    entries.push({
      id: `create-error:${trimmedError}`,
      tone: 'error',
      message: trimmedError,
      ...(onDismissCreateError
        ? { onDismiss: onDismissCreateError, dismissLabel: t('history.error.dismiss') }
        : {}),
    })
  }

  return entries
}

export function OverviewCreatePane({
  t,
  platform,
  showExpandListButton,
  listOpen = false,
  models,
  sessions,
  runtimeTargets,
  runtimeDefaultPolicies,
  providerIcons,
  providerFilter,
  setProviderFilter,
  chosen,
  setChosen,
  selectedModel,
  choices,
  setChoices,
  cwd,
  setCwd,
  meshCwdByNode,
  onMeshCwdChange,
  draft,
  onDraftChange,
  quotes,
  onQuotesChange,
  onRemoveQuote,
  fileReferences,
  onFileReferencesChange,
  pendingReviewCommentCount = 0,
  uiReviewComments,
  filesController,
  busy,
  pending,
  canCreateAndSend,
  optimisticSession,
  createError = '',
  failedAttempt,
  pendingDraft,
  pendingCreateMigrations = [],
  onDismissCreateError,
  onRefreshPendingCreation,
  onAckPendingCreation,
  onOpenPendingMigration,
  onExpandList,
  onReturnToList,
  onSend,
  rightDock,
  embeddedInRightDock = false,
}: Props) {
  if (optimisticSession) {
    return (
      <OptimisticCreateChatPane
        t={t}
        optimistic={optimisticSession}
        runtimeTargets={runtimeTargets}
        providerIcons={providerIcons}
        showExpandListButton={showExpandListButton}
        listOpen={listOpen}
        onExpandList={onExpandList}
        onReturnToList={onReturnToList}
        rightDock={rightDock}
      />
    )
  }

  const historyNotices = buildCreateHistoryNotices({
    t,
    createError,
    pending,
    pendingCreateMigrations,
    busy,
    onDismissCreateError,
    onRefreshPendingCreation,
    onAckPendingCreation,
    onOpenPendingMigration,
  })
  const attemptedMessage: FailedCreateAttempt | undefined = failedAttempt
    ?? (pending && pendingDraft && (pendingDraft.text.trim() || pendingDraft.note.trim())
      ? { messageText: pendingDraft.text, note: pendingDraft.note, attachmentNames: [] }
      : undefined)
  const attemptedBody = attemptedMessage
    ? [attemptedMessage.messageText.trim(), attemptedMessage.note.trim()].filter(Boolean).join('\n\n')
    : ''
  const hasAttemptBubble = Boolean(attemptedBody || (attemptedMessage && attemptedMessage.attachmentNames.length > 0))
  const showHistoryCanvas = historyNotices.length > 0

  return (
    <section
      className='cx-create-pane'
      data-embedded-right-dock={embeddedInRightDock ? 'true' : undefined}
    >
      {!embeddedInRightDock && (
        <header className='cx-pane-header'>
          <div className='cx-header-main'>
            {showExpandListButton && (
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-expand-list-btn'
                aria-label={t('expand.list')}
                title={t('expand.list')}
                aria-expanded={false}
                onClick={onExpandList}
              >
                <Icon name='host:sidebar-expand' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            )}
            <span className='cx-back-wrap'>
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn cx-back-btn'
                aria-label={t('expand.list')}
                title={t('expand.list')}
                aria-expanded={listOpen}
                onClick={onReturnToList}
              >
                <Icon name='host:sidebar-expand' className='cx-btn-icon' aria-hidden='true' />
              </Button>
            </span>
            <div className='cx-header-identity'>
              <span className='cx-header-title-icon' aria-hidden='true'>
                <Icon name='create' className='cx-btn-icon' aria-hidden='true' />
              </span>
              <h2 className='cx-pane-title' title={t('new.chat')}>{t('new.chat')}</h2>
            </div>
          </div>
          {rightDock && !rightDock.rightDockOpen && (
            <div className='cx-header-actions'>
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn cx-header-dock-btn'
                data-header-action='right-dock'
                aria-label={t('right.dock.toggle.open')}
                title={t('right.dock.toggle.open')}
                aria-pressed={false}
                onClick={rightDock.onToggleRightDock}
              >
                <span className='cx-header-trace-icon-wrap'>
                  <RightDockToggleIcon className='cx-btn-icon' />
                  {rightDock.rightDockHasTabs && <span className='cx-header-dock-indicator' aria-hidden='true' />}
                </span>
              </Button>
            </div>
          )}
        </header>
      )}
      {showHistoryCanvas && (
        <div className='cx-chat-stage'>
          <div className='cx-chat-log' role='log' aria-live='polite'>
            <div className='cx-log-inner'>
              {hasAttemptBubble && attemptedMessage && (
                <section className='cx-turn' data-create-attempt='true'>
                  <article className='cx-chat-message' data-role='user-message' aria-label={t('user')}>
                    {attemptedBody && (
                      <div className='cx-message-selectable'>
                        <MessageContent text={attemptedBody} literal parseSentQuotes t={t} />
                      </div>
                    )}
                    {attemptedMessage.attachmentNames.length > 0 && (
                      <div className='cx-user-attachment-summary'>
                        <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
                        <span>{attemptedMessage.attachmentNames.join(', ')}</span>
                      </div>
                    )}
                  </article>
                </section>
              )}
              <ChatHistoryNoticeList entries={historyNotices} />
            </div>
          </div>
        </div>
      )}
      <CreateComposer
        t={t}
        platform={platform}
        models={models}
        sessions={sessions}
        runtimeTargets={runtimeTargets}
        runtimeDefaultPolicies={runtimeDefaultPolicies}
        providerIcons={providerIcons}
        providerFilter={providerFilter}
        setProviderFilter={setProviderFilter}
        chosen={chosen}
        setChosen={setChosen}
        selectedModel={selectedModel}
        choices={choices}
        setChoices={setChoices}
        cwd={cwd}
        setCwd={setCwd}
        meshCwdByNode={meshCwdByNode}
        onMeshCwdChange={onMeshCwdChange}
        draft={draft}
        onDraftChange={onDraftChange}
        quotes={quotes}
        onQuotesChange={onQuotesChange}
        onRemoveQuote={onRemoveQuote}
        fileReferences={fileReferences}
        onFileReferencesChange={onFileReferencesChange}
        pendingReviewCommentCount={pendingReviewCommentCount}
        uiReviewComments={uiReviewComments}
        filesController={filesController}
        busy={busy}
        pending={pending}
        canCreateAndSend={canCreateAndSend}
        docked={showHistoryCanvas}
        onSend={onSend}
      />
    </section>
  )
}
