import * as cordisxUi from 'cordisx/ui'
import { type ReactNode, useEffect, useState } from 'cordisx/react'
import {
  ModelGlyph,
  PlusGlyph,
  ProviderGlyph,
  type ProviderIconMap,
  resolveServiceDisplayLabel,
  RuntimeGlyph,
  SendArrow,
} from './brand-icons.js'
import { type ChatHistoryNoticeEntry, ChatHistoryNoticeList, type HistoryNoticeAction } from './chat-history-error.js'
import type { ChatPaneRightDockBinding } from './chat-pane-types.js'
import { ComposerStatusDock } from './composer-status-dock.js'
import { ComposerSubcard, renderRuntimeDetailCard, renderWorkspaceDetailCard } from './composer-subcard.js'
import { ComposerWorkspaceBadge } from './composer-workspace-badge.js'
import { RightDockToggleIcon } from './conversation-pane-runtime-context.js'
import { useImeCompositionGuard } from './ime-composition.js'
import type { Copy } from './locales.js'
import { MessageContent } from './message-content.js'
import { formatDescriptorModelDisplay } from './model-display.js'
import { hasOptimisticVolatileFiles } from './optimistic-conversations-store.js'
import {
  buildCreatedSessionInitialProjection,
  buildOptimisticSessionSummary,
  buildSidebarOptimisticOverlay,
  createOptimisticSessionState,
  deriveOptimisticTitle,
  executeOptimisticCreate,
  type ExecuteOptimisticCreateInput,
  type FailedCreateAttempt,
  isOptimisticSessionRef,
  OPTIMISTIC_SESSION_PREFIX,
  type OptimisticCreateSession,
} from './optimistic-create-state.js'
import { modelTriggerDisplay } from './reasoning-effort.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'
import './optimistic-create.css'

const { Button, Icon } = cordisxUi

export {
  buildCreatedSessionInitialProjection,
  buildOptimisticSessionSummary,
  buildSidebarOptimisticOverlay,
  createOptimisticSessionState,
  deriveOptimisticTitle,
  executeOptimisticCreate,
  type ExecuteOptimisticCreateInput,
  type FailedCreateAttempt,
  isOptimisticSessionRef,
  OPTIMISTIC_SESSION_PREFIX,
  type OptimisticCreateSession,
}

export function optimisticThinkingLabel(t: Copy): string {
  return t('state.in.progress') === '进行中' ? '思考中' : 'Thinking…'
}

type OptimisticChatPaneProps = {
  readonly t: Copy
  readonly optimistic: OptimisticCreateSession
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly providerIcons?: ProviderIconMap
  readonly showExpandListButton: boolean
  readonly listOpen?: boolean
  readonly busy?: boolean
  readonly reconcileMessage?: string
  readonly onExpandList: () => void
  readonly onReturnToList: () => void
  readonly onRetry?: (id: string, editedText?: string) => void
  readonly onReconcile?: (id: string) => void
  readonly onOpenCreatedSession?: (id: string, ref: Ref) => void
  readonly onDiscard?: (id: string) => void
  readonly headerActionsSlot?: ReactNode
  readonly dragHandleProps?: Readonly<Record<string, unknown>>
  readonly rightDock?: ChatPaneRightDockBinding
}

/**
 * Optimistic chat stage rendered immediately when the user clicks Send in New Chat.
 * Supports creating pulse state, definite failure retry/delete, and uncertain network
 * reconciliation directly inside the standalone conversation instance without locking New Chat.
 */
export function OptimisticCreateChatPane({
  t,
  optimistic,
  runtimeTargets,
  providerIcons,
  showExpandListButton,
  listOpen = false,
  busy = false,
  reconcileMessage,
  onExpandList,
  onReturnToList,
  onRetry,
  onReconcile,
  onOpenCreatedSession,
  onDiscard,
  headerActionsSlot,
  dragHandleProps,
  rightDock,
}: OptimisticChatPaneProps) {
  const status = optimistic.status ?? 'creating'
  const isCreating = status === 'creating'
  const [editedText, setEditedText] = useState(optimistic.messageText)
  const retryIme = useImeCompositionGuard()
  useEffect(() => {
    setEditedText(optimistic.messageText)
  }, [optimistic.id, optimistic.messageText])

  const summary = buildOptimisticSessionSummary(optimistic)
  const runtime = optimistic.matchedTarget
    ? {
      runtimeId: optimistic.matchedTarget.runtimeId,
      runtimeLabel: optimistic.matchedTarget.runtimeLabel,
    }
    : undefined
  const serviceId = optimistic.matchedTarget?.serviceId ?? optimistic.model.ref.providerId
  const serviceLabel = resolveServiceDisplayLabel(
    serviceId,
    optimistic.matchedTarget?.serviceLabel,
    providerIcons,
  )
  const optimisticModelDisplay = formatDescriptorModelDisplay(optimistic.model)
  const modelDisplay = modelTriggerDisplay(optimisticModelDisplay.disambiguatedLabel, optimistic.effort, t)
  const thinkingText = optimisticThinkingLabel(t)
  const runtimeAccessibleLabel = runtime
    ? `${t('runtime.short')}: ${runtime.runtimeLabel}`
    : t('runtime.short')

  const historyNotices: ChatHistoryNoticeEntry[] = []
  if (!isCreating) {
    const baseMessage = reconcileMessage?.trim()
      || optimistic.errorMessage?.trim()
      || (status === 'failed' ? t('optimistic.status.failed') : t('optimistic.status.uncertain'))
    const volatileLost = optimistic.hadVolatileFiles && !hasOptimisticVolatileFiles(optimistic.id)
    const fullMessage = volatileLost ? `${baseMessage}\n${t('optimistic.volatile.files.lost')}` : baseMessage
    const actions: HistoryNoticeAction[] = []
    if (optimistic.createdSessionRef && onOpenCreatedSession) {
      actions.push({
        label: t('optimistic.action.open.created'),
        variant: 'primary',
        disabled: busy,
        onClick: () => onOpenCreatedSession(optimistic.id, optimistic.createdSessionRef!),
      })
    }
    if (onRetry) {
      actions.push({
        label: t('optimistic.action.retry'),
        variant: optimistic.createdSessionRef ? 'secondary' : 'primary',
        disabled: busy,
        onClick: () => onRetry(optimistic.id, editedText.trim() || undefined),
      })
    }
    if (status === 'pending-reconcile' && onReconcile) {
      actions.push({
        label: t('optimistic.action.reconcile'),
        variant: 'secondary',
        disabled: busy,
        onClick: () => onReconcile(optimistic.id),
      })
    }
    if (onDiscard) {
      actions.push({
        label: t('optimistic.action.discard'),
        variant: 'secondary',
        disabled: busy,
        onClick: () => onDiscard(optimistic.id),
      })
    }
    historyNotices.push({
      id: `optimistic-status:${optimistic.id}:${status}`,
      tone: status === 'failed' ? 'error' : 'warning',
      message: fullMessage,
      ...(actions.length > 0 ? { actions } : {}),
    })
  }

  const canRetrySend = !isCreating && Boolean(onRetry) && !busy
    && Boolean(editedText.trim() || optimistic.note.trim() || optimistic.attachmentNames.length > 0)

  const handleRetrySubmit = () => {
    if (!canRetrySend || !onRetry) return
    onRetry(optimistic.id, editedText.trim() || undefined)
  }

  return (
    <section
      className='cx-chat-pane'
      data-optimistic-create-pane='true'
      data-optimistic-status={status}
    >
      <div className='cx-chat-top'>
        <header className='cx-pane-header' {...(dragHandleProps ?? {})}>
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
              <SessionRuntimeStatusIcon
                t={t}
                session={summary}
                runtime={runtime}
                placement='below'
                size={16}
                className='cx-header-runtime-icon'
              />
              <h2 className='cx-pane-title' title={optimistic.title}>{optimistic.title}</h2>
            </div>
          </div>
          {((rightDock && !rightDock.rightDockOpen) || headerActionsSlot) && (
            <div className='cx-header-actions'>
              {headerActionsSlot}
              {rightDock && !rightDock.rightDockOpen && (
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
              )}
            </div>
          )}
        </header>
      </div>

      <div className='cx-chat-stage'>
        <div className='cx-chat-log' role='log' aria-live='polite'>
          <div className='cx-log-inner'>
            <section className='cx-turn' data-optimistic-turn='true'>
              <article className='cx-chat-message' data-role='user-message' aria-label={t('user')}>
                {optimistic.attachmentNames.length > 0 && (
                  <div className='cx-user-attachment-summary'>
                    <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
                    <span>{optimistic.attachmentNames.join(', ')}</span>
                  </div>
                )}
                {(optimistic.messageText.trim() || optimistic.note.trim()) && (
                  <div className='cx-message-selectable'>
                    <MessageContent
                      text={[optimistic.messageText.trim(), optimistic.note.trim()].filter(Boolean).join('\n\n')}
                      literal
                      parseSentQuotes
                      t={t}
                    />
                  </div>
                )}
              </article>
              {isCreating
                ? (
                  <div className='cx-optimistic-thinking' role='status' aria-live='polite'>
                    <span className='cx-optimistic-thinking-dots' aria-hidden='true'>
                      <span className='cx-optimistic-thinking-dot' />
                      <span className='cx-optimistic-thinking-dot' />
                      <span className='cx-optimistic-thinking-dot' />
                    </span>
                    <span className='cx-optimistic-thinking-label'>{thinkingText}</span>
                  </div>
                )
                : <ChatHistoryNoticeList entries={historyNotices} />}
            </section>
          </div>
        </div>
      </div>

      <div className='cx-composer-dock'>
        <div className='cx-composer-inner'>
          <div className='cx-composer-stack'>
            <div className='cx-composer-box'>
              <textarea
                className={isCreating
                  ? 'cx-composer-textarea cx-optimistic-composer-placeholder'
                  : 'cx-composer-textarea cx-optimistic-composer-retry'}
                aria-label={t('message')}
                placeholder={t('message.placeholder')}
                value={isCreating ? '' : editedText}
                readOnly={isCreating}
                disabled={isCreating || busy}
                onChange={event => {
                  if (!isCreating) setEditedText(event.target.value)
                }}
                {...retryIme.textareaProps}
                onKeyDown={event => {
                  if (retryIme.isComposingKeyDown(event)) return
                  if (!isCreating && event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    handleRetrySubmit()
                  }
                }}
              />
              <div className='cx-composer-bar'>
                <div className='cx-composer-left'>
                  <Button
                    variant='ghost'
                    presentation='icon'
                    className='cx-composer-plus'
                    disabled
                    aria-label={t('more.actions')}
                    title={t('more.actions')}
                  >
                    <PlusGlyph />
                  </Button>
                  <button
                    type='button'
                    className='cx-model-trigger cx-trigger-icon-only'
                    data-icon-only='true'
                    disabled
                    aria-label={`${t('provider')}: ${serviceLabel}`}
                    title={`${t('provider')}: ${serviceLabel}`}
                  >
                    <ProviderGlyph
                      providerId={serviceId}
                      icon={providerIcons?.get(serviceId)?.icon}
                      size={16}
                    />
                  </button>
                  <button
                    type='button'
                    className='cx-model-trigger'
                    data-optimistic-model={optimistic.model.ref.modelId}
                    disabled
                    aria-label={`${t('model')}: ${optimisticModelDisplay.fullIdentity}`}
                    title={optimisticModelDisplay.fullIdentity}
                  >
                    <ModelGlyph
                      providerId={optimistic.model.ref.providerId}
                      modelId={optimistic.model.ref.modelId}
                      label={optimisticModelDisplay.modelName}
                      size={16}
                    />
                    <span className='cx-model-trigger-label'>{modelDisplay}</span>
                  </button>
                </div>
                <div className='cx-composer-actions'>
                  <Button
                    variant='primary'
                    presentation='icon'
                    className='cx-composer-send'
                    disabled={isCreating ? true : !canRetrySend}
                    aria-label={isCreating ? t('create.send') : t('optimistic.action.retry')}
                    title={isCreating ? t('create.send') : t('optimistic.action.retry')}
                    onClick={handleRetrySubmit}
                  >
                    <SendArrow />
                  </Button>
                </div>
              </div>
            </div>
            <ComposerStatusDock
              t={t}
              hasTopBar={false}
              localItems={[
                {
                  id: 'workspace',
                  label: () => t('composer.status.item.workspace'),
                  defaultZone: 'bottom-left',
                  defaultOrder: 10,
                  interactive: true,
                  render: () => (
                    <ComposerWorkspaceBadge
                      t={t}
                      session={summary}
                      runtimeTargets={runtimeTargets}
                      suppressNativeTitle
                    />
                  ),
                  renderDetail: () =>
                    renderWorkspaceDetailCard({
                      t,
                      session: summary,
                      runtimeTargets,
                    }),
                },
                {
                  id: 'runtime',
                  label: () => t('composer.status.item.runtime'),
                  defaultZone: 'bottom-right',
                  defaultOrder: 10,
                  interactive: true,
                  render: () => (
                    <span className='cx-subcard-runtime-wrap'>
                      <button
                        type='button'
                        className='cx-subcard-runtime-btn'
                        data-icon-only='true'
                        disabled
                        aria-disabled='true'
                        aria-label={runtimeAccessibleLabel}
                      >
                        <RuntimeGlyph runtimeId={runtime?.runtimeId} size={16} />
                      </button>
                    </span>
                  ),
                  renderDetail: () =>
                    renderRuntimeDetailCard({
                      t,
                      runtimeId: runtime?.runtimeId,
                      runtimeLabel: runtime?.runtimeLabel,
                      providerLabel: serviceLabel,
                      modelId: optimistic.model.ref.modelId,
                      hasRuntimeCatalog: Boolean(runtime),
                    }),
                },
              ]}
            >
              <ComposerSubcard t={t} />
            </ComposerStatusDock>
          </div>
        </div>
      </div>
    </section>
  )
}
