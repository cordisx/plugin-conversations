import type { CordisXModelDescriptor } from 'cordisx/contracts'
import { useEffect, useState } from 'cordisx/react'
import { ModelGlyph, ProviderGlyph, type ProviderIconMap, resolveServiceDisplayLabel } from './brand-icons.js'
import type { Copy } from './locales.js'
import { buildProviderModelDisplayMap, formatDescriptorModelDisplay } from './model-display.js'
import {
  findCrossProviderModelSiblings,
  isModelHidden,
  isModelPinned,
  type ModelPreferencesState,
  readModelPreferences,
  type SiblingRuntimeTarget,
  sortAndPartitionModels,
  subscribeModelPreferences,
  toggleModelHidden,
  toggleModelPinned,
} from './model-preferences.js'
import type { SearchableMenuItem, SearchableMenuModelLabels } from './searchable-menu.js'

export function useModelPreferences(): ModelPreferencesState {
  const [prefs, setPrefs] = useState<ModelPreferencesState>(() => readModelPreferences())
  useEffect(() => {
    setPrefs(readModelPreferences())
    return subscribeModelPreferences(() => {
      setPrefs(readModelPreferences())
    })
  }, [])
  return prefs
}

export function buildModelPickerLabels(t: Copy): SearchableMenuModelLabels {
  return {
    pin: t('model.pin'),
    unpin: t('model.unpin'),
    hide: t('model.hide'),
    unhide: t('model.unhide'),
    hiddenToggle: t('model.hidden.toggle'),
    showHidden: t('model.hidden.show'),
    hideHidden: t('model.hidden.hide'),
    hiddenSection: t('model.hidden.section'),
    expandProviders: t('model.providers.expand'),
    providersMenu: t('model.providers.menu'),
  }
}

export function buildModelPickerMenuItems(input: {
  readonly models: readonly CordisXModelDescriptor[]
  readonly getId: (model: CordisXModelDescriptor) => string
  readonly isSelected: (model: CordisXModelDescriptor) => boolean
  readonly prefs: ModelPreferencesState
  readonly hasRuntimeCatalog: boolean
  readonly activeRuntimeId?: string
  readonly activeServiceId?: string
  readonly runtimeScopedTargets?: readonly SiblingRuntimeTarget[]
  readonly allRuntimeTargets?: readonly SiblingRuntimeTarget[]
  readonly allModels?: readonly CordisXModelDescriptor[]
  readonly providerIcons?: ProviderIconMap
  readonly onSelectCrossProviderModel: (model: CordisXModelDescriptor) => void
}): {
  readonly visibleItems: readonly SearchableMenuItem[]
  readonly hiddenItems: readonly SearchableMenuItem[]
  readonly selectedItem?: SearchableMenuItem
} {
  const {
    models,
    getId,
    isSelected,
    prefs,
    hasRuntimeCatalog,
    activeRuntimeId,
    activeServiceId,
    runtimeScopedTargets = [],
    allRuntimeTargets = [],
    allModels = models,
    providerIcons,
    onSelectCrossProviderModel,
  } = input

  const displayCatalog = buildProviderModelDisplayMap(models)
  const { visible, hidden } = sortAndPartitionModels(models, prefs)

  const toMenuItem = (model: CordisXModelDescriptor): SearchableMenuItem => {
    const formatted = displayCatalog.byKey.get(
      JSON.stringify([model.hostId ?? '', model.ref.providerId, model.ref.modelId]),
    ) ?? formatDescriptorModelDisplay(model)
    const pinned = isModelPinned(model, prefs)
    const hiddenFlag = isModelHidden(model, prefs)
    const siblings = findCrossProviderModelSiblings({
      model,
      hasRuntimeCatalog,
      activeRuntimeId,
      activeServiceId,
      runtimeScopedTargets,
      allRuntimeTargets,
      models: allModels,
      prefs,
    })

    const providerSiblings = siblings.map(sibling => {
      const displayLabel = resolveServiceDisplayLabel(sibling.serviceId, sibling.serviceLabel, providerIcons)
      const runtimeMeta = !sibling.sameRuntime
          && sibling.runtimeLabel
          && sibling.runtimeLabel.toLowerCase() !== displayLabel.toLowerCase()
        ? sibling.runtimeLabel
        : undefined
      return {
        id: sibling.id,
        serviceId: sibling.serviceId,
        label: displayLabel,
        ...(runtimeMeta ? { meta: runtimeMeta } : {}),
        current: sibling.current,
        leading: (
          <ProviderGlyph
            providerId={sibling.serviceId}
            icon={providerIcons?.get(sibling.serviceId)?.icon}
            size={16}
          />
        ),
        onSelect: () => onSelectCrossProviderModel(sibling.model),
      }
    })

    return {
      id: getId(model),
      label: formatted.modelName,
      ...(formatted.account ? { description: formatted.account } : {}),
      searchText: [...formatted.searchTerms, model.hostId],
      title: formatted.fullIdentity,
      'aria-label': formatted.fullIdentity,
      selected: isSelected(model),
      pinned,
      hidden: hiddenFlag,
      onTogglePin: () => {
        toggleModelPinned(model)
      },
      onToggleHide: () => {
        toggleModelHidden(model)
      },
      ...(providerSiblings.length >= 2 ? { providerSiblings } : {}),
      leading: (
        <ModelGlyph
          providerId={model.ref.providerId}
          modelId={model.ref.modelId}
          label={formatted.modelName}
          size={16}
        />
      ),
    }
  }

  const visibleItems = visible.map(toMenuItem)
  const hiddenItems = hidden.map(toMenuItem)
  const selectedItem = visibleItems.find(item => item.selected === true)
    ?? hiddenItems.find(item => item.selected === true)

  return { visibleItems, hiddenItems, selectedItem }
}
