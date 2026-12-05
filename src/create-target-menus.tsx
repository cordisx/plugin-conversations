import type { CordisXModelDescriptor } from 'cordisx/contracts'
import type { RefObject } from 'cordisx/react'
import { ModelGlyph, ProviderGlyph, type ProviderIconMap, SelectedCheck, TriggerCaret } from './brand-icons.js'
import { type Choices, defaults } from './create-settings.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { modelTriggerDisplay, ReasoningEffortSection, resolveCreateFastPolicy } from './reasoning-effort.js'
import { pickDefaultTarget, type RuntimeTarget } from './runtime-targets.js'
import { handleListboxKeyDown } from './workspace-picker.js'

export type CreateOpenMenu = 'plus' | 'runtime' | 'provider' | 'model' | 'workspace' | 'permission' | null

function selectionKey(model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>) {
  return JSON.stringify([model.hostId, model.ref.providerId, model.ref.modelId])
}

type Props = {
  readonly t: Copy
  readonly openMenu: CreateOpenMenu
  readonly setOpenMenu: (next: CreateOpenMenu | ((current: CreateOpenMenu) => CreateOpenMenu)) => void
  readonly closeMenu: (restoreFocus: boolean) => void
  readonly busy: boolean
  readonly hasRuntimeCatalog: boolean
  readonly runtimeScopedTargets: readonly RuntimeTarget[]
  readonly services: readonly { readonly id: string; readonly label: string }[]
  readonly providers: readonly string[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly filteredModels: readonly CordisXModelDescriptor[]
  readonly matchedTarget?: RuntimeTarget
  readonly activeRuntimeId?: string
  readonly activeServiceId?: string
  readonly activeProviderKey: string
  readonly providerFilter: string
  readonly setProviderFilter: (providerId: string) => void
  readonly chosen: string
  readonly setChosen: (refKey: string) => void
  readonly selectedModel?: CordisXModelDescriptor
  readonly choices: Choices
  readonly setChoices: (choices: Choices) => void
  readonly onSelectEffort: (nextEffort: string) => void
  readonly onSelectFastMode: (enabled: boolean) => void
  readonly resolveNextEffort: (nextModel: CordisXModelDescriptor, preserveCurrent: boolean) => string
  readonly efforts: readonly string[]
  readonly providerIcons?: ProviderIconMap
  readonly providerBtnRef: RefObject<HTMLButtonElement | null>
  readonly modelBtnRef: RefObject<HTMLButtonElement | null>
}

export function CreateTargetMenus({
  t,
  openMenu,
  setOpenMenu,
  closeMenu,
  busy,
  hasRuntimeCatalog,
  runtimeScopedTargets,
  services,
  providers,
  models,
  filteredModels,
  matchedTarget,
  activeRuntimeId,
  activeServiceId,
  activeProviderKey,
  providerFilter,
  setProviderFilter,
  chosen,
  setChosen,
  selectedModel,
  choices,
  setChoices,
  onSelectEffort,
  onSelectFastMode,
  resolveNextEffort,
  efforts,
  providerIcons,
  providerBtnRef,
  modelBtnRef,
}: Props) {
  const modelButtonText = selectedModel
    ? modelTriggerDisplay(selectedModel.label, choices.effort || undefined, t)
    : t('choose')
  const fastPolicy = resolveCreateFastPolicy(selectedModel)

  return (
    <>
      <ComposerPopover
        open={openMenu === 'provider'}
        onOpenChange={next => setOpenMenu(next ? 'provider' : null)}
        role='listbox'
        aria-label={t('provider')}
        className='cx-composer-menu cx-picker-menu'
        trigger={
          <button
            ref={providerBtnRef}
            type='button'
            className='cx-model-trigger'
            aria-label={`${t('provider')}: ${
              hasRuntimeCatalog
                ? (matchedTarget?.serviceLabel ?? t('choose'))
                : (providerFilter || t('all.providers'))
            }`}
            title={`${t('provider')}: ${
              hasRuntimeCatalog
                ? (matchedTarget?.serviceLabel ?? t('choose'))
                : (providerFilter || t('all.providers'))
            }`}
            aria-haspopup='listbox'
            aria-expanded={openMenu === 'provider'}
            disabled={busy
              || (hasRuntimeCatalog ? (!activeRuntimeId || services.length === 0) : providers.length === 0)}
            onClick={() => setOpenMenu(current => current === 'provider' ? null : 'provider')}
          >
            <ProviderGlyph
              providerId={activeProviderKey}
              icon={providerIcons?.get(activeProviderKey)?.icon}
            />
            <span className='cx-model-trigger-label'>
              {hasRuntimeCatalog
                ? (matchedTarget?.serviceLabel ?? t('choose'))
                : (providerFilter || t('all.providers'))}
            </span>
            <TriggerCaret />
          </button>
        }
        content={
          <div onKeyDown={handleListboxKeyDown}>
            {hasRuntimeCatalog
              ? services.map(svc => {
                const isSelected = svc.id === activeServiceId
                return (
                  <button
                    key={svc.id}
                    type='button'
                    role='option'
                    aria-selected={isSelected}
                    className='cx-model-option'
                    data-selected={isSelected ? 'true' : undefined}
                    onClick={() => {
                      if (svc.id !== activeServiceId) {
                        const nextTarget = pickDefaultTarget(
                          runtimeScopedTargets.filter(item => item.serviceId === svc.id),
                        )
                        if (nextTarget) {
                          setChosen(selectionKey(nextTarget.model))
                          setProviderFilter(nextTarget.model.ref.providerId)
                          setChoices({ ...defaults, effort: resolveNextEffort(nextTarget.model, false) })
                        }
                      }
                      closeMenu(true)
                    }}
                  >
                    <span className='cx-option-identity'>
                      <ProviderGlyph providerId={svc.id} icon={providerIcons?.get(svc.id)?.icon} size={16} />
                      <span className='cx-model-option-name'>{svc.label}</span>
                    </span>
                    {isSelected && <SelectedCheck />}
                  </button>
                )
              })
              : (
                <>
                  <button
                    type='button'
                    role='option'
                    aria-selected={providerFilter === ''}
                    className='cx-model-option'
                    data-selected={providerFilter === '' ? 'true' : undefined}
                    onClick={() => {
                      setProviderFilter('')
                      closeMenu(true)
                    }}
                  >
                    <span className='cx-option-identity'>
                      <ProviderGlyph providerId='' size={16} />
                      <span className='cx-model-option-name'>{t('all.providers')}</span>
                    </span>
                    {providerFilter === '' && <SelectedCheck />}
                  </button>
                  {providers.map(id => (
                    <button
                      key={id}
                      type='button'
                      role='option'
                      aria-selected={providerFilter === id}
                      className='cx-model-option'
                      data-selected={providerFilter === id ? 'true' : undefined}
                      onClick={() => {
                        setProviderFilter(id)
                        const nextPool = models.filter(m => m.ref.providerId === id)
                        if (
                          !nextPool.some(m => selectionKey(m) === chosen || JSON.stringify(m.ref) === chosen)
                        ) {
                          setChosen('')
                          setChoices(defaults)
                        }
                        closeMenu(true)
                      }}
                    >
                      <span className='cx-option-identity'>
                        <ProviderGlyph providerId={id} icon={providerIcons?.get(id)?.icon} size={16} />
                        <span className='cx-model-option-name'>{id}</span>
                      </span>
                      {providerFilter === id && <SelectedCheck />}
                    </button>
                  ))}
                </>
              )}
          </div>
        }
      />

      <ComposerPopover
        open={openMenu === 'model'}
        onOpenChange={next => setOpenMenu(next ? 'model' : null)}
        role='dialog'
        aria-label={t('model')}
        className='cx-model-menu'
        trigger={
          <button
            ref={modelBtnRef}
            type='button'
            className='cx-model-trigger'
            aria-label={selectedModel
              ? `${t('model')}: ${selectedModel.label} (${selectedModel.ref.providerId} / ${selectedModel.ref.modelId})`
              : t('model')}
            title={selectedModel
              ? `${selectedModel.label} (${selectedModel.ref.providerId} / ${selectedModel.ref.modelId})`
              : t('choose')}
            aria-haspopup='dialog'
            aria-expanded={openMenu === 'model'}
            disabled={busy || filteredModels.length === 0}
            onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
          >
            {selectedModel && (
              <ModelGlyph
                providerId={selectedModel.ref.providerId}
                modelId={selectedModel.ref.modelId}
                label={selectedModel.label}
              />
            )}
            <span className='cx-model-trigger-label'>{modelButtonText}</span>
            <TriggerCaret />
          </button>
        }
        content={
          <>
            {selectedModel && (
              <ReasoningEffortSection
                t={t}
                efforts={efforts}
                value={choices.effort}
                disabled={busy}
                fast={fastPolicy.supported && fastPolicy.writable
                  ? {
                    supported: true,
                    writable: true,
                    state: choices.fastMode === true ? 'on' : choices.fastMode === false ? 'off' : 'unknown',
                    disabled: busy,
                    onChange: onSelectFastMode,
                  }
                  : undefined}
                note={efforts.length === 0
                  ? t(selectedModel.hostId === 'agy-local' ? 'agy.tools' : 'defaults')
                  : undefined}
                onChange={onSelectEffort}
              />
            )}
            <div
              className='cx-model-list'
              role='listbox'
              aria-label={t('model')}
              onKeyDown={handleListboxKeyDown}
            >
              {filteredModels.map(m => {
                const refKey = selectionKey(m)
                const isSelected = refKey === chosen || JSON.stringify(m.ref) === chosen
                return (
                  <button
                    key={refKey}
                    type='button'
                    role='option'
                    aria-selected={isSelected}
                    aria-label={`${m.label} (${m.ref.providerId} / ${m.ref.modelId})`}
                    title={`${m.label} (${m.ref.providerId} / ${m.ref.modelId})`}
                    className='cx-model-option'
                    data-selected={isSelected ? 'true' : undefined}
                    onClick={() => {
                      setChosen(refKey)
                      if (!providerFilter) setProviderFilter(m.ref.providerId)
                      const nextFast = resolveCreateFastPolicy(m).writable ? choices.fastMode : undefined
                      setChoices({
                        ...defaults,
                        effort: resolveNextEffort(m, true),
                        ...(nextFast !== undefined ? { fastMode: nextFast } : {}),
                      })
                    }}
                  >
                    <span className='cx-option-identity'>
                      <ModelGlyph
                        providerId={m.ref.providerId}
                        modelId={m.ref.modelId}
                        label={m.label}
                        size={16}
                      />
                      <span className='cx-model-option-name'>{m.label}</span>
                    </span>
                    {isSelected && <SelectedCheck />}
                  </button>
                )
              })}
            </div>
          </>
        }
      />
    </>
  )
}
