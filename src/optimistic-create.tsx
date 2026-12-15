import * as cordisxUi from 'cordisx/ui'
import {
  ModelGlyph,
  PlusGlyph,
  ProviderGlyph,
  type ProviderIconMap,
  resolveServiceDisplayLabel,
  RuntimeGlyph,
  SendArrow,
} from './brand-icons.js'
import type { ChatPaneRightDockBinding } from './chat-pane-types.js'
import { ComposerStatusDock } from './composer-status-dock.js'
import { ComposerSubcard, renderRuntimeDetailCard, renderWorkspaceDetailCard } from './composer-subcard.js'
import { ComposerWorkspaceBadge } from './composer-workspace-badge.js'
import { RightDockToggleIcon } from './conversation-pane-runtime-context.js'
import type { Copy } from './locales.js'
import { MessageContent } from './message-content.js'
import { formatDescriptorModelDisplay } from './model-display.js'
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
  readonly onExpandList: () => void
  readonly onReturnToList: () => void
  readonly rightDock?: ChatPaneRightDockBinding
}

/**
 * Optimistic active chat stage rendered immediately when the user clicks Send in New Chat,
 * matching `ChatPane`'s exact header, user bubble, thinking pulse, and composer geometry.
 */
export function OptimisticCreateChatPane({
  t,
  optimistic,
  runtimeTargets,
  providerIcons,
  showExpandListButton,
  onExpandList,
  onReturnToList,
  rightDock,
}: OptimisticChatPaneProps) {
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

  return (
    <section className='cx-chat-pane' data-optimistic-create-pane='true'>
      <div className='cx-chat-top'>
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
                aria-label={t('back.sessions')}
                title={t('back.sessions')}
                onClick={onReturnToList}
              >
                <Icon name='host:back' className='cx-btn-icon' aria-hidden='true' />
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
          {rightDock && (
            <div className='cx-header-actions'>
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-header-quick-btn cx-header-dock-btn'
                data-header-action='right-dock'
                data-active={rightDock.rightDockOpen ? 'true' : undefined}
                aria-label={rightDock.rightDockOpen ? t('right.dock.toggle.close') : t('right.dock.toggle.open')}
                title={rightDock.rightDockOpen ? t('right.dock.toggle.close') : t('right.dock.toggle.open')}
                aria-pressed={rightDock.rightDockOpen}
                onClick={rightDock.onToggleRightDock}
              >
                <span className='cx-header-trace-icon-wrap'>
                  <RightDockToggleIcon className='cx-btn-icon' />
                  {!rightDock.rightDockOpen && rightDock.rightDockHasTabs && (
                    <span className='cx-header-dock-indicator' aria-hidden='true' />
                  )}
                </span>
              </Button>
            </div>
          )}
        </header>
      </div>

      <div className='cx-chat-stage'>
        <div className='cx-chat-log' role='log' aria-live='polite'>
          <div className='cx-log-inner'>
            <section className='cx-turn' data-optimistic-turn='true'>
              <article className='cx-chat-message' data-role='user-message' aria-label={t('user')}>
                {(optimistic.messageText.trim() || optimistic.note.trim()) && (
                  <div className='cx-message-selectable'>
                    <MessageContent
                      text={[optimistic.messageText.trim(), optimistic.note.trim()].filter(Boolean).join('\n\n')}
                      literal
                      t={t}
                    />
                  </div>
                )}
                {optimistic.attachmentNames.length > 0 && (
                  <div className='cx-user-attachment-summary'>
                    <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
                    <span>{optimistic.attachmentNames.join(', ')}</span>
                  </div>
                )}
              </article>
              <div className='cx-optimistic-thinking' role='status' aria-live='polite'>
                <span className='cx-optimistic-thinking-dots' aria-hidden='true'>
                  <span className='cx-optimistic-thinking-dot' />
                  <span className='cx-optimistic-thinking-dot' />
                  <span className='cx-optimistic-thinking-dot' />
                </span>
                <span className='cx-optimistic-thinking-label'>{thinkingText}</span>
              </div>
            </section>
          </div>
        </div>
      </div>

      <div className='cx-composer-dock'>
        <div className='cx-composer-inner'>
          <div className='cx-composer-stack'>
            <div className='cx-composer-box'>
              <textarea
                className='cx-composer-textarea cx-optimistic-composer-placeholder'
                aria-label={t('message')}
                placeholder={t('message.placeholder')}
                value=''
                readOnly
                disabled
              />
              <div className='cx-composer-bar'>
                <div className='cx-composer-left'>
                  <Button
                    variant='ghost'
                    presentation='icon'
                    className='cx-composer-plus'
                    disabled
                    aria-label={t('more.actions')}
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
                    disabled
                    aria-label={t('create.send')}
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
