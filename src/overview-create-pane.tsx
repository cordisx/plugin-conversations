import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import * as cordisxUi from 'cordisx/ui'
import type { ProviderIconMap } from './brand-icons.js'
import { CreateComposer } from './create-composer.js'
import type { Choices } from './create-settings.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { Copy } from './locales.js'
import { OptimisticCreateChatPane, type OptimisticCreateSession } from './optimistic-create.js'
import type { QuoteChip } from './quote-attachment.js'
import { pickDefaultTarget, pickInitialLocalCwd, type RuntimeTarget } from './runtime-targets.js'
import type { Draft, Ref } from './session.js'
import type { ComposerFilesController } from './use-composer-files.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import { modelSelectionKey } from './create-composer.js'

const { Button, Icon } = cordisxUi

/** Resolve default local cwd & model selection when entering New Chat creation mode. */
export function resolveCreateHydrationDefaults(input: {
  readonly cwd: string
  readonly chosen: string
  readonly sessions: readonly CordisXSessionSummary[]
  readonly selected?: Ref
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
}): { readonly cwd?: string; readonly providerId?: string; readonly chosen?: string } {
  const nextCwd = !input.cwd.trim()
    ? pickInitialLocalCwd(input.sessions, input.selected, input.runtimeTargets)
    : undefined
  const matchesTarget = input.runtimeTargets.length === 0
    || input.runtimeTargets.some(rt => modelSelectionKey(rt.model) === input.chosen)
  if (!input.chosen || !matchesTarget) {
    const advertisedDefault = pickDefaultTarget(input.runtimeTargets)?.model
      ?? input.models.find(m => m.isDefault)
      ?? input.models[0]
    if (advertisedDefault) {
      return {
        ...(nextCwd ? { cwd: nextCwd } : {}),
        providerId: advertisedDefault.ref.providerId,
        chosen: modelSelectionKey(advertisedDefault),
      }
    }
  }
  return nextCwd ? { cwd: nextCwd } : {}
}

type Props = {
  readonly t: Copy
  readonly platform?: CordisXPlatform
  readonly showExpandListButton: boolean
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
  readonly draft: Draft
  readonly onDraftChange: (next: Draft) => void
  readonly quotes?: readonly QuoteChip[]
  readonly onQuotesChange?: (next: readonly QuoteChip[]) => void
  readonly onRemoveQuote?: (id: string) => void
  readonly fileReferences?: readonly WorkspaceFileReference[]
  readonly onFileReferencesChange?: (next: readonly WorkspaceFileReference[]) => void
  readonly filesController: ComposerFilesController
  readonly busy: boolean
  readonly pending: boolean
  readonly canCreateAndSend: boolean
  readonly optimisticSession?: OptimisticCreateSession
  readonly onExpandList: () => void
  readonly onReturnToList: () => void
  readonly onCancel: () => void
  readonly onSend: () => void
}

export function OverviewCreatePane({
  t,
  platform,
  showExpandListButton,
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
  draft,
  onDraftChange,
  quotes,
  onQuotesChange,
  onRemoveQuote,
  fileReferences,
  onFileReferencesChange,
  filesController,
  busy,
  pending,
  canCreateAndSend,
  optimisticSession,
  onExpandList,
  onReturnToList,
  onCancel,
  onSend,
}: Props) {
  if (optimisticSession) {
    return (
      <OptimisticCreateChatPane
        t={t}
        optimistic={optimisticSession}
        runtimeTargets={runtimeTargets}
        providerIcons={providerIcons}
        showExpandListButton={showExpandListButton}
        onExpandList={onExpandList}
        onReturnToList={onReturnToList}
      />
    )
  }
  return (
    <section className='cx-create-pane'>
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
          <h2 className='cx-pane-title' title={t('new.chat')}>{t('new.chat')}</h2>
        </div>
        <div className='cx-header-actions'>
          <Button
            variant='ghost'
            presentation='icon'
            disabled={busy}
            aria-label={t('cancel.create')}
            title={t('cancel.create')}
            onClick={onCancel}
          >
            <Icon name='host:close' className='cx-btn-icon' aria-hidden='true' />
          </Button>
        </div>
      </header>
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
        draft={draft}
        onDraftChange={onDraftChange}
        quotes={quotes}
        onQuotesChange={onQuotesChange}
        onRemoveQuote={onRemoveQuote}
        fileReferences={fileReferences}
        onFileReferencesChange={onFileReferencesChange}
        filesController={filesController}
        busy={busy}
        pending={pending}
        canCreateAndSend={canCreateAndSend}
        onSend={onSend}
      />
    </section>
  )
}
