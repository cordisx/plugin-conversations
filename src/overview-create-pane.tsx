import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import * as cordisxUi from 'cordisx/ui'
import type { ProviderIconMap } from './brand-icons.js'
import { CreateComposer } from './create-composer.js'
import type { Choices } from './create-settings.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { Copy } from './locales.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Draft } from './session.js'
import type { ComposerFilesController } from './use-composer-files.js'

const { Button, Icon } = cordisxUi

type Props = {
  readonly t: Copy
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
  readonly filesController: ComposerFilesController
  readonly busy: boolean
  readonly pending: boolean
  readonly canCreateAndSend: boolean
  readonly onExpandList: () => void
  readonly onReturnToList: () => void
  readonly onCancel: () => void
  readonly onSend: () => void
}

export function OverviewCreatePane({
  t,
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
  filesController,
  busy,
  pending,
  canCreateAndSend,
  onExpandList,
  onReturnToList,
  onCancel,
  onSend,
}: Props) {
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
        filesController={filesController}
        busy={busy}
        pending={pending}
        canCreateAndSend={canCreateAndSend}
        onSend={onSend}
      />
    </section>
  )
}
