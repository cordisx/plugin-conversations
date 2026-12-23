import type { CordisXModelDescriptor } from 'cordisx/contracts'
import type { RefObject } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { ModelGlyph, ProviderGlyph, type ProviderIconMap, resolveServiceDisplayLabel } from './brand-icons.js'
import { type Choices, defaults } from './create-settings.js'
import type { Copy } from './locales.js'
import { buildProviderModelDisplayMap, formatDescriptorModelDisplay, formatModelTriggerLabel } from './model-display.js'
import { buildModelPickerLabels, buildModelPickerMenuItems, useModelPreferences } from './model-picker-items.js'
import { ModelQuotaFooter } from './model-quota-footer.js'
import {
  advertisedDefaultEffort,
  modelTriggerDisplay,
  ReasoningEffortSection,
  resolveCreateFastPolicy,
} from './reasoning-effort.js'
import {
  cleanServiceDisplayLabel,
  pickDefaultTarget,
  resolveCanonicalServiceId,
  type RuntimeTarget,
} from './runtime-targets.js'
import { SearchableMenu, type SearchableMenuItem } from './searchable-menu.js'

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
  readonly allRuntimeTargets?: readonly RuntimeTarget[]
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
  busy,
  hasRuntimeCatalog,
  runtimeScopedTargets,
  allRuntimeTargets,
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
  const modelPrefs = useModelPreferences()
  const modelDisplayCatalog = buildProviderModelDisplayMap(filteredModels)
  const selectedModelDisplay = selectedModel
    ? (modelDisplayCatalog.byKey.get(
      JSON.stringify([selectedModel.hostId ?? '', selectedModel.ref.providerId, selectedModel.ref.modelId]),
    ) ?? formatDescriptorModelDisplay(selectedModel))
    : undefined
  const modelButtonText = selectedModelDisplay
    ? modelTriggerDisplay(
      formatModelTriggerLabel(selectedModelDisplay, modelDisplayCatalog.ambiguousModelNames),
      choices.effort || undefined,
      t,
    )
    : t('choose')
  const modelAccessibleTitle = selectedModelDisplay
    ? modelTriggerDisplay(selectedModelDisplay.fullIdentity, choices.effort || undefined, t)
    : undefined
  const fastPolicy = resolveCreateFastPolicy(selectedModel)
  const activeServiceEntry = activeServiceId ? services.find(s => s.id === activeServiceId) : undefined
  const providerLabelText = hasRuntimeCatalog
    ? (activeServiceId
      ? resolveServiceDisplayLabel(
        activeServiceId,
        matchedTarget
          ? cleanServiceDisplayLabel(
            matchedTarget.serviceId,
            matchedTarget.serviceLabel,
            resolveCanonicalServiceId(matchedTarget),
          )
          : activeServiceEntry?.label,
        providerIcons,
      )
      : t('choose'))
    : (providerFilter ? resolveServiceDisplayLabel(providerFilter, undefined, providerIcons) : t('all.providers'))

  const providerMenuItems: readonly SearchableMenuItem[] = hasRuntimeCatalog
    ? services.map(svc => {
      const displayLabel = resolveServiceDisplayLabel(svc.id, svc.label, providerIcons)
      return {
        id: svc.id,
        label: displayLabel,
        searchText: [svc.id, svc.label, displayLabel],
        selected: svc.id === activeServiceId,
        leading: <ProviderGlyph providerId={svc.id} icon={providerIcons?.get(svc.id)?.icon} size={16} />,
      }
    })
    : [
      {
        id: '',
        label: t('all.providers'),
        searchText: [t('all.providers')],
        selected: providerFilter === '',
        leading: <ProviderGlyph providerId='' size={16} />,
      },
      ...providers.map(id => {
        const displayLabel = resolveServiceDisplayLabel(id, undefined, providerIcons)
        return {
          id,
          label: displayLabel,
          searchText: [id, displayLabel],
          selected: providerFilter === id,
          leading: <ProviderGlyph providerId={id} icon={providerIcons?.get(id)?.icon} size={16} />,
        }
      }),
    ]

  const modelByKey = new Map(filteredModels.map(m => [selectionKey(m), m] as const))
  const applySelectedModel = (m: CordisXModelDescriptor) => {
    setChosen(selectionKey(m))
    setProviderFilter(m.ref.providerId)
    const nextFast = resolveCreateFastPolicy(m).writable ? choices.fastMode : undefined
    setChoices({
      ...defaults,
      effort: resolveNextEffort(m, true),
      ...(nextFast !== undefined ? { fastMode: nextFast } : {}),
    })
  }
  const { visibleItems: modelMenuItems, hiddenItems: hiddenModelMenuItems } = buildModelPickerMenuItems({
    models: filteredModels,
    getId: selectionKey,
    isSelected: m => {
      const refKey = selectionKey(m)
      return refKey === chosen || JSON.stringify(m.ref) === chosen
    },
    prefs: modelPrefs,
    hasRuntimeCatalog,
    activeRuntimeId,
    activeServiceId,
    runtimeScopedTargets,
    allRuntimeTargets: allRuntimeTargets ?? runtimeScopedTargets,
    allModels: models,
    providerIcons,
    onSelectCrossProviderModel: applySelectedModel,
  })
  const modelPickerLabels = buildModelPickerLabels(t)

  return (
    <>
      <SearchableMenu
        open={openMenu === 'provider'}
        onOpenChange={next => setOpenMenu(next ? 'provider' : null)}
        aria-label={t('provider')}
        searchable='always'
        searchPlaceholder={t('provider.search')}
        clearSearchLabel={t('search.clear')}
        emptyLabel={t('provider.empty')}
        noMatchesLabel={t('provider.search.empty')}
        items={providerMenuItems}
        onSelect={selectedId => {
          if (hasRuntimeCatalog) {
            if (selectedId !== activeServiceId) {
              const nextTarget = pickDefaultTarget(
                runtimeScopedTargets.filter(item => resolveCanonicalServiceId(item) === selectedId),
              )
              if (nextTarget) {
                setChosen(selectionKey(nextTarget.model))
                setProviderFilter(nextTarget.model.ref.providerId)
                setChoices({ ...defaults, effort: resolveNextEffort(nextTarget.model, false) })
              }
            }
            return
          }
          setProviderFilter(selectedId)
          if (selectedId) {
            const nextPool = models.filter(m => m.ref.providerId === selectedId)
            if (!nextPool.some(m => selectionKey(m) === chosen || JSON.stringify(m.ref) === chosen)) {
              setChosen('')
              setChoices(defaults)
            }
          }
        }}
        trigger={
          <button
            ref={providerBtnRef}
            type='button'
            className='cx-model-trigger cx-trigger-icon-only'
            data-icon-only='true'
            aria-label={`${t('provider')}: ${providerLabelText}`}
            title={`${t('provider')}: ${providerLabelText}`}
            aria-haspopup='menu'
            aria-expanded={openMenu === 'provider'}
            disabled={busy
              || (hasRuntimeCatalog ? (!activeRuntimeId || services.length === 0) : providers.length === 0)}
            onClick={() => setOpenMenu(current => current === 'provider' ? null : 'provider')}
          >
            <ProviderGlyph
              providerId={activeProviderKey}
              icon={providerIcons?.get(activeProviderKey)?.icon}
              size={16}
            />
          </button>
        }
      />

      <SearchableMenu
        open={openMenu === 'model'}
        onOpenChange={next => setOpenMenu(next ? 'model' : null)}
        aria-label={t('model')}
        collapsible={Boolean(selectedModel)}
        modelPicker
        labels={modelPickerLabels}
        searchable='always'
        searchPlaceholder={t('model.search')}
        clearSearchLabel={t('search.clear')}
        emptyLabel={t('model.empty')}
        noMatchesLabel={t('model.search.empty')}
        items={modelMenuItems}
        hiddenItems={hiddenModelMenuItems}
        onSelect={selectedKey => {
          const m = modelByKey.get(selectedKey)
          if (!m) return
          setChosen(selectedKey)
          setProviderFilter(m.ref.providerId)
          const nextFast = resolveCreateFastPolicy(m).writable ? choices.fastMode : undefined
          setChoices({
            ...defaults,
            effort: resolveNextEffort(m, true),
            ...(nextFast !== undefined ? { fastMode: nextFast } : {}),
          })
        }}
        header={selectedModel
          ? (
            <ReasoningEffortSection
              t={t}
              efforts={efforts}
              defaultEffort={advertisedDefaultEffort(selectedModel, efforts)}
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
              onChange={onSelectEffort}
            />
          )
          : undefined}
        footer={
          <ModelQuotaFooter
            runtimeId={activeRuntimeId}
            serviceId={activeServiceId}
            providerId={selectedModel?.ref.providerId ?? providerFilter}
            serviceLabel={providerLabelText}
            zh={t('effort') === '推理强度'}
            open={openMenu === 'model'}
            onNavigate={targetPath => {
              setOpenMenu(null)
              if (typeof window !== 'undefined' && window.location?.assign) {
                window.location.assign(targetPath)
              }
            }}
          />
        }
        trigger={
          <button
            ref={modelBtnRef}
            type='button'
            className='cx-model-trigger'
            aria-label={modelAccessibleTitle
              ? `${t('model')}: ${modelAccessibleTitle}`
              : t('model')}
            title={modelAccessibleTitle ?? t('choose')}
            aria-haspopup='dialog'
            aria-expanded={openMenu === 'model'}
            disabled={busy || filteredModels.length === 0}
            onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
          >
            {selectedModel
              ? (
                <ModelGlyph
                  providerId={selectedModel.ref.providerId}
                  modelId={selectedModel.ref.modelId}
                  label={selectedModelDisplay?.modelName ?? selectedModel.label}
                  size={16}
                />
              )
              : <Icon name='host:chat' className='cx-brand-icon' aria-hidden='true' />}
            <span className='cx-model-trigger-label'>{modelButtonText}</span>
          </button>
        }
      />
    </>
  )
}
