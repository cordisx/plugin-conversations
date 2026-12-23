import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { type ReactNode, useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import {
  ModelGlyph,
  PlusGlyph,
  ProviderGlyph,
  type ProviderIconMap,
  resolveServiceDisplayLabel,
} from './brand-icons.js'
import { ComposerPopover, hasHostPopover } from './host-popover.js'
import { parseMeshProviderId } from './mesh-peer-meta.js'
import {
  cleanServiceDisplayLabel,
  deduplicateRuntimeServices,
  findTargetForModel,
  pickDefaultTarget,
  resolveCanonicalServiceId,
  resolveSessionRuntime,
  type RuntimeTarget,
  scopeRuntimeTargetsToSession,
} from './runtime-targets.js'
import {
  advertisedDefaultEffort,
  modelTriggerDisplay,
  preserveCompatibleEffort,
  ReasoningEffortSection,
  resolveChatEffortPolicy,
  resolveChatFastPolicy,
  restoreRememberedEffort,
} from './reasoning-effort.js'
import type { Copy } from './locales.js'
import { buildProviderModelDisplayMap, formatModelDisplay, formatModelTriggerLabel } from './model-display.js'
import { buildModelPickerLabels, buildModelPickerMenuItems, useModelPreferences } from './model-picker-items.js'
import { ModelQuotaFooter } from './model-quota-footer.js'
import { SearchableMenu, type SearchableMenuItem } from './searchable-menu.js'
import type { Notebook } from './session.js'
import type { TargetSelection } from './target-selection.js'
import { dismissToast, getToastsSnapshot, pushToast } from './toast-notifications.js'
import { WorkspaceMentionMenuItem } from './workspace-mention-picker.js'

export function ComposerNoteMenuIcon({ className = 'cx-composer-menu-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.25 2.75H12.75C13.3 2.75 13.75 3.2 13.75 3.75V9.5L10 13.25H3.25C2.7 13.25 2.25 12.8 2.25 12.25V3.75C2.25 3.2 2.7 2.75 3.25 2.75Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path
        d='M10 13.25V10.25C10 9.84 10.34 9.5 10.75 9.5H13.75M5 5.75H11M5 8.5H8.25'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function ComposerRecallMenuIcon({ className = 'cx-composer-menu-icon' }: { readonly className?: string }) {
  return <Icon name='host:reset' className={className} aria-hidden='true' />
}

export function ComposerAttachMenuIcon({ className = 'cx-composer-menu-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M13.65 7.45L8.15 12.95A3.55 3.55 0 0 1 3.13 7.93L8.63 2.43A2.35 2.35 0 0 1 11.96 5.76L6.46 11.26A1.18 1.18 0 0 1 4.79 9.59L9.84 4.54'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function buildChatTargetSelection(input: {
  readonly nextModel: CordisXModelDescriptor
  readonly preserveCurrent: boolean
  readonly chat?: CordisXSessionProjection
  readonly selection?: TargetSelection
  readonly appliedEffort?: string
  readonly targetEfforts?: Readonly<Record<string, string>>
  readonly canControl: boolean
}): TargetSelection {
  const { nextModel, preserveCurrent, chat, selection, appliedEffort, targetEfforts, canControl } = input
  const nextPolicy = resolveChatEffortPolicy({ chat, model: nextModel, canControl, running: false })
  const allowedEfforts = nextPolicy.canConfigure ? nextPolicy.efforts : []
  const isCurrentSessionModel = !!chat
    && nextModel.ref.providerId === chat.model.providerId
    && nextModel.ref.modelId === chat.model.modelId
    && nextModel.hostId === chat.hostId
  const remembered = restoreRememberedEffort({
    targetEfforts,
    model: nextModel,
    allowedEfforts,
  })
  const fallback = preserveCurrent && allowedEfforts.length > 0
    ? preserveCompatibleEffort(nextModel, selection?.effort)
    : undefined
  const nextEffort = remembered
    ?? (isCurrentSessionModel ? appliedEffort : undefined)
    ?? (fallback && allowedEfforts.includes(fallback) ? fallback : undefined)
  return {
    providerId: nextModel.ref.providerId,
    modelId: nextModel.ref.modelId,
    hostId: nextModel.hostId,
    ...(nextEffort ? { effort: nextEffort } : {}),
  }
}

type Props = {
  t: Copy
  models: readonly CordisXModelDescriptor[]
  runtimeTargets?: readonly RuntimeTarget[]
  providerIcons?: ProviderIconMap
  chat?: CordisXSessionProjection
  book: Notebook
  selection?: TargetSelection
  appliedEffort?: string
  targetEfforts?: Readonly<Record<string, string>>
  fastMode?: boolean
  fastOpStatus?: 'pending' | 'unconfirmed' | 'failed'
  onToggleFastMode?: (enabled: boolean) => void
  onSelectionChange: (next: TargetSelection, effortEdited?: boolean) => void
  canControl?: boolean
  running?: boolean
  busy: boolean
  showNote: boolean
  onToggleNote: () => void
  canRecallPrevious?: boolean
  onRecallPrevious?: () => void
  canAttachFiles?: boolean
  attachHint?: string
  attachDisabledReason?: string
  onAttachFiles?: () => void
  canReferenceWorkspace?: boolean
  referenceWorkspaceDisabledReason?: string
  onOpenWorkspaceMentions?: () => void
  read: () => Promise<CordisXSessionProjection>
  work: (run: () => Promise<void>) => Promise<void>
  children: ReactNode
}

export function ChatToolbar({
  t,
  models,
  runtimeTargets = [],
  providerIcons,
  chat,
  book,
  selection,
  appliedEffort,
  targetEfforts,
  fastMode,
  fastOpStatus,
  onToggleFastMode,
  onSelectionChange,
  canControl = true,
  running = false,
  busy,
  showNote,
  onToggleNote,
  canRecallPrevious = false,
  onRecallPrevious,
  canAttachFiles = false,
  attachHint,
  attachDisabledReason,
  onAttachFiles,
  canReferenceWorkspace = false,
  referenceWorkspaceDisabledReason,
  onOpenWorkspaceMentions,
  read,
  work,
  children,
}: Props) {
  const [openMenu, setOpenMenu] = useState<'plus' | 'provider' | 'model' | null>(null)
  const modelPrefs = useModelPreferences()
  const toolbarLeftRef = useRef<HTMLDivElement>(null)
  const plusWrapRef = useRef<HTMLDivElement>(null)
  const providerBtnRef = useRef<HTMLButtonElement>(null)
  const modelBtnRef = useRef<HTMLButtonElement>(null)
  const modelPendingToastIdRef = useRef<string | undefined>(undefined)
  const lastModelPendingIdRef = useRef<string>('')
  const modelPendingActionsRef = useRef({ book, read, work })
  modelPendingActionsRef.current = { book, read, work }

  const pendingModelId = book.data.modelChange?.modelId ?? ''
  useEffect(() => {
    if (!pendingModelId) {
      if (modelPendingToastIdRef.current) {
        dismissToast(modelPendingToastIdRef.current)
        modelPendingToastIdRef.current = undefined
      }
      lastModelPendingIdRef.current = ''
      return
    }
    const stillVisible = modelPendingToastIdRef.current
      ? getToastsSnapshot().some(item => item.id === modelPendingToastIdRef.current)
      : false
    if (lastModelPendingIdRef.current === pendingModelId && !stillVisible) return
    lastModelPendingIdRef.current = pendingModelId
    const pendingModelDisplay = formatModelDisplay({
      modelId: pendingModelId,
      providerId: selection?.providerId,
    }).disambiguatedLabel
    modelPendingToastIdRef.current = pushToast({
      tone: 'warning',
      message: `${t('model.pending')} ${pendingModelDisplay}`,
      dedupeKey: `chat-toolbar:model-pending:${pendingModelId}`,
      durationMs: 8000,
      action: {
        label: t('ack.input'),
        disabled: busy,
        onClick: () => {
          const actions = modelPendingActionsRef.current
          void actions.work(async () => {
            await actions.read()
            await actions.book.change(d => {
              delete d.modelChange
            })
          })
        },
      },
    })
  }, [pendingModelId, busy, t])

  useEffect(() => () => {
    if (modelPendingToastIdRef.current) dismissToast(modelPendingToastIdRef.current)
  }, [])

  const closeMenu = (restoreFocus: boolean) => {
    const current = openMenu
    setOpenMenu(null)
    if (!restoreFocus || !current) return
    const target = current === 'plus'
      ? plusWrapRef.current?.querySelector<HTMLButtonElement>('button') ?? null
      : current === 'provider'
      ? providerBtnRef.current
      : modelBtnRef.current
    requestAnimationFrame(() => target?.focus())
  }

  useEffect(() => {
    if (!openMenu || hasHostPopover()) return
    const onPointerDown = (event: PointerEvent) => {
      if (toolbarLeftRef.current && !toolbarLeftRef.current.contains(event.target as Node)) setOpenMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu(true)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu])

  const scopedRuntimeTargets = scopeRuntimeTargetsToSession(runtimeTargets, chat?.ref.providerId)
  const hasRuntimeCatalog = scopedRuntimeTargets.length > 0
  const matchedTarget = hasRuntimeCatalog && selection?.providerId && selection.modelId
    ? findTargetForModel(
      scopedRuntimeTargets,
      { providerId: selection.providerId, modelId: selection.modelId },
      selection.hostId,
    )
    : undefined
  const fallbackSessionRuntime = !matchedTarget && chat ? resolveSessionRuntime(scopedRuntimeTargets, chat) : undefined
  const activeRuntimeId = matchedTarget?.runtimeId
    ?? (fallbackSessionRuntime && scopedRuntimeTargets.some(rt => rt.runtimeId === fallbackSessionRuntime.runtimeId)
      ? fallbackSessionRuntime.runtimeId
      : pickDefaultTarget(scopedRuntimeTargets)?.runtimeId)
  const runtimeScopedTargets = activeRuntimeId
    ? scopedRuntimeTargets.filter(rt => rt.runtimeId === activeRuntimeId)
    : scopedRuntimeTargets
  const services = hasRuntimeCatalog ? deduplicateRuntimeServices(runtimeScopedTargets) : []
  const fallbackServiceTarget = !matchedTarget && selection?.providerId
    ? runtimeScopedTargets.find(
      rt =>
        resolveCanonicalServiceId(rt) === resolveCanonicalServiceId(selection.providerId)
        || rt.serviceId === selection.providerId
        || rt.model.ref.providerId === selection.providerId,
    )
    : undefined
  const activeServiceId = matchedTarget
    ? resolveCanonicalServiceId(matchedTarget)
    : fallbackServiceTarget
    ? resolveCanonicalServiceId(fallbackServiceTarget)
    : (() => {
      const def = pickDefaultTarget(runtimeScopedTargets)
      return def ? resolveCanonicalServiceId(def) : undefined
    })()
  const currentProvider = selection?.providerId ?? ''
  const baseProviders = [...new Set(models.map(m => m.ref.providerId))]
  const providers = currentProvider && !baseProviders.includes(currentProvider)
    ? [...baseProviders, currentProvider]
    : baseProviders
  const activeProviderKey = hasRuntimeCatalog ? (activeServiceId ?? currentProvider) : currentProvider
  const currentProviderModels = hasRuntimeCatalog
    ? (activeServiceId
      ? runtimeScopedTargets
        .filter(rt => resolveCanonicalServiceId(rt) === activeServiceId)
        .map(rt => rt.model)
      : runtimeScopedTargets.map(rt => rt.model))
    : (currentProvider ? models.filter(m => m.ref.providerId === currentProvider) : models)
  const selectedModel = selection?.modelId
    ? (currentProviderModels.find(m =>
      m.ref.modelId === selection.modelId && (!selection.hostId || m.hostId === selection.hostId)
    ) ?? models.find(m =>
      m.ref.providerId === selection.providerId
      && m.ref.modelId === selection.modelId
      && (!selection.hostId || m.hostId === selection.hostId)
    ))
    : undefined
  const modelDisplayCatalog = buildProviderModelDisplayMap(currentProviderModels)
  const selectedModelDisplay = selectedModel
    ? (modelDisplayCatalog.byKey.get(
      JSON.stringify([selectedModel.hostId ?? '', selectedModel.ref.providerId, selectedModel.ref.modelId]),
    )
      ?? formatModelDisplay({
        modelId: selectedModel.ref.modelId,
        label: selectedModel.label,
        providerId: selectedModel.ref.providerId,
      }))
    : selection?.modelId
    ? formatModelDisplay({
      modelId: selection.modelId,
      providerId: currentProvider,
    })
    : undefined
  const modelLabel = selectedModelDisplay?.modelName ?? t('choose')
  const modelTriggerText = selectedModelDisplay
    ? formatModelTriggerLabel(selectedModelDisplay, modelDisplayCatalog.ambiguousModelNames)
    : t('choose')
  const modelDisplay = modelTriggerDisplay(modelTriggerText, selection?.effort, t)
  const selectedModelIdentity = selectedModelDisplay?.fullIdentity
  const modelAccessibleTitle = selectedModelIdentity
    ? modelTriggerDisplay(selectedModelIdentity, selection?.effort, t)
    : undefined
  const effortPolicy = resolveChatEffortPolicy({ chat, model: selectedModel, canControl, running })
  const fastPolicy = resolveChatFastPolicy({ chat, model: selectedModel, canControl, running })
  const fastState = fastMode === true ? 'on' : fastMode === false ? 'off' : 'unknown'
  const fastNote = fastPolicy.status === 'switching'
    ? t('fast.switching.note')
    : fastPolicy.writable
    ? (fastOpStatus === 'pending'
      ? t('fast.pending')
      : fastOpStatus === 'unconfirmed'
      ? t('fast.unconfirmed')
      : fastOpStatus === 'failed'
      ? t('fast.failed')
      : fastPolicy.status === 'busy'
      ? t('fast.busy')
      : undefined)
    : undefined
  const effortNote = effortPolicy.reasonKey ? t(effortPolicy.reasonKey) : undefined

  const buildTargetSelection = (nextModel: CordisXModelDescriptor, preserveCurrent: boolean): TargetSelection =>
    buildChatTargetSelection({
      nextModel,
      preserveCurrent,
      chat,
      selection,
      appliedEffort,
      targetEfforts,
      canControl,
    })

  const selectEffort = (nextEffort: string) => {
    if (!selection) return
    onSelectionChange({
      ...selection,
      effort: nextEffort || undefined,
    }, true)
  }

  const resolveProviderIcon = (svcId: string) => {
    const iconKey = parseMeshProviderId(svcId)?.remoteProviderId ?? svcId
    return {
      providerId: iconKey,
      icon: providerIcons?.get(svcId)?.icon ?? providerIcons?.get(iconKey)?.icon,
    }
  }
  const providerMenuItems: readonly SearchableMenuItem[] = hasRuntimeCatalog
    ? services.map(svc => {
      const displayLabel = resolveServiceDisplayLabel(svc.id, svc.label, providerIcons)
      const resolvedIcon = resolveProviderIcon(svc.id)
      return {
        id: svc.id,
        label: displayLabel,
        searchText: [svc.id, svc.label, displayLabel],
        selected: svc.id === activeServiceId,
        leading: <ProviderGlyph providerId={resolvedIcon.providerId} icon={resolvedIcon.icon} size={16} />,
      }
    })
    : providers.map(id => {
      const displayLabel = resolveServiceDisplayLabel(id, undefined, providerIcons)
      const resolvedIcon = resolveProviderIcon(id)
      return {
        id,
        label: displayLabel,
        searchText: [id, displayLabel],
        selected: id === currentProvider,
        leading: <ProviderGlyph providerId={resolvedIcon.providerId} icon={resolvedIcon.icon} size={16} />,
      }
    })

  const modelChoiceByKey = new Map(
    currentProviderModels.map(m => [JSON.stringify([m.hostId, m.ref]), m] as const),
  )
  const { visibleItems: modelMenuItems, hiddenItems: hiddenModelMenuItems } = buildModelPickerMenuItems({
    models: currentProviderModels,
    getId: m => JSON.stringify([m.hostId, m.ref]),
    isSelected: m =>
      selection?.providerId === m.ref.providerId
      && selection.modelId === m.ref.modelId
      && (!selection.hostId || selection.hostId === m.hostId),
    prefs: modelPrefs,
    hasRuntimeCatalog,
    activeRuntimeId,
    activeServiceId,
    runtimeScopedTargets,
    allRuntimeTargets: scopedRuntimeTargets,
    allModels: models,
    providerIcons,
    onSelectCrossProviderModel: nextModel => {
      onSelectionChange(buildTargetSelection(nextModel, true))
    },
  })
  const modelPickerLabels = buildModelPickerLabels(t)

  const activeServiceEntry = activeServiceId ? services.find(s => s.id === activeServiceId) : undefined
  const providerLabelText = hasRuntimeCatalog
    ? (matchedTarget
      ? resolveServiceDisplayLabel(
        resolveCanonicalServiceId(matchedTarget),
        cleanServiceDisplayLabel(
          matchedTarget.serviceId,
          matchedTarget.serviceLabel,
          resolveCanonicalServiceId(matchedTarget),
        ),
        providerIcons,
      )
      : fallbackServiceTarget
      ? resolveServiceDisplayLabel(
        resolveCanonicalServiceId(fallbackServiceTarget),
        cleanServiceDisplayLabel(
          fallbackServiceTarget.serviceId,
          fallbackServiceTarget.serviceLabel,
          resolveCanonicalServiceId(fallbackServiceTarget),
        ),
        providerIcons,
      )
      : currentProvider
      ? resolveServiceDisplayLabel(resolveCanonicalServiceId(currentProvider), undefined, providerIcons)
      : activeServiceEntry
      ? resolveServiceDisplayLabel(activeServiceEntry.id, activeServiceEntry.label, providerIcons)
      : t('choose'))
    : (currentProvider ? resolveServiceDisplayLabel(currentProvider, undefined, providerIcons) : t('choose'))

  return (
    <div className='cx-composer-bar'>
      <div className='cx-composer-left' ref={toolbarLeftRef}>
        <div ref={plusWrapRef}>
          <ComposerPopover
            open={openMenu === 'plus'}
            onOpenChange={next => setOpenMenu(next ? 'plus' : null)}
            role='menu'
            aria-label={t('more.actions')}
            className='cx-composer-menu'
            trigger={
              <Button
                variant='ghost'
                presentation='icon'
                className='cx-composer-plus'
                aria-label={t('more.actions')}
                title={t('more.actions')}
                aria-haspopup='menu'
                aria-expanded={openMenu === 'plus'}
                onClick={() => setOpenMenu(current => current === 'plus' ? null : 'plus')}
              >
                <PlusGlyph />
              </Button>
            }
            content={
              <>
                <button
                  type='button'
                  role='menuitem'
                  className='cx-composer-menu-item'
                  aria-pressed={showNote}
                  title={t('add.note')}
                  onClick={() => {
                    setOpenMenu(null)
                    onToggleNote()
                  }}
                >
                  <ComposerNoteMenuIcon />
                  <span className='cx-composer-menu-label'>{t('add.note')}</span>
                </button>
                {canRecallPrevious && onRecallPrevious && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-composer-menu-item'
                    disabled={busy}
                    title={t('composer.recall.previous')}
                    onClick={() => {
                      setOpenMenu(null)
                      onRecallPrevious()
                    }}
                  >
                    <ComposerRecallMenuIcon />
                    <span className='cx-composer-menu-label'>{t('composer.recall.previous')}</span>
                  </button>
                )}
                {onOpenWorkspaceMentions && (
                  <WorkspaceMentionMenuItem
                    t={t}
                    hasWorkspace={canReferenceWorkspace}
                    disabled={busy}
                    disabledReason={referenceWorkspaceDisabledReason}
                    onSelect={() => {
                      setOpenMenu(null)
                      onOpenWorkspaceMentions()
                    }}
                  />
                )}
                {canAttachFiles && onAttachFiles
                  ? (
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-composer-menu-item'
                      disabled={busy}
                      title={attachHint ?? t('attach.file')}
                      onClick={() => {
                        setOpenMenu(null)
                        onAttachFiles()
                      }}
                    >
                      <ComposerAttachMenuIcon />
                      <span className='cx-composer-menu-label'>{t('attach.file')}</span>
                    </button>
                  )
                  : (
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-composer-menu-item cx-composer-menu-item-disabled'
                      disabled
                      aria-disabled='true'
                      title={attachDisabledReason ?? t('attach.unavailable')}
                    >
                      <ComposerAttachMenuIcon />
                      <span className='cx-composer-menu-text'>
                        <span className='cx-menu-item-title'>{t('attach.file')}</span>
                        <span className='cx-menu-item-note'>{attachDisabledReason ?? t('attach.unavailable')}</span>
                      </span>
                    </button>
                  )}
              </>
            }
          />
        </div>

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
              const nextTarget = pickDefaultTarget(
                runtimeScopedTargets.filter(item => resolveCanonicalServiceId(item) === selectedId),
              )
              if (nextTarget && (selectedId !== activeServiceId || !matchedTarget)) {
                onSelectionChange(buildTargetSelection(nextTarget.model, false))
              }
            } else if (selectedId !== currentProvider) {
              onSelectionChange({ providerId: selectedId, modelId: '' })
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
              disabled={busy || !chat || (hasRuntimeCatalog ? services.length === 0 : providers.length === 0)}
              onClick={() => setOpenMenu(current => current === 'provider' ? null : 'provider')}
            >
              {(() => {
                const resolvedIcon = resolveProviderIcon(activeProviderKey)
                return <ProviderGlyph providerId={resolvedIcon.providerId} icon={resolvedIcon.icon} size={16} />
              })()}
            </button>
          }
        />

        {book.data.modelChange
          ? (
            <ComposerPopover
              open={openMenu === 'model' && !!chat}
              onOpenChange={next => setOpenMenu(next ? 'model' : null)}
              role='dialog'
              aria-label={t('model')}
              className='cx-model-menu'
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
                  disabled={busy || !chat}
                  onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
                >
                  {selection?.modelId
                    ? (
                      <ModelGlyph
                        providerId={currentProvider}
                        modelId={selection.modelId}
                        label={modelLabel}
                        size={16}
                      />
                    )
                    : <Icon name='host:chat' className='cx-brand-icon' aria-hidden='true' />}
                  <span className='cx-model-trigger-label'>{modelDisplay}</span>
                </button>
              }
              content={
                <div className='cx-model-pending-popover' role='status'>
                  <span className='cx-model-pending-text'>
                    {t('model.pending')} {formatModelDisplay({
                      modelId: book.data.modelChange.modelId,
                      providerId: currentProvider,
                    }).disambiguatedLabel}
                  </span>
                  <Button
                    variant='secondary'
                    disabled={busy}
                    onClick={() =>
                      void work(async () => {
                        await read()
                        await book.change(d => {
                          delete d.modelChange
                        })
                      })}
                  >
                    {t('ack.input')}
                  </Button>
                </div>
              }
            />
          )
          : (
            <SearchableMenu
              open={openMenu === 'model' && !!chat}
              onOpenChange={next => setOpenMenu(next ? 'model' : null)}
              aria-label={t('model')}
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
                const chosenModel = modelChoiceByKey.get(selectedKey)
                if (chosenModel) onSelectionChange(buildTargetSelection(chosenModel, true))
              }}
              header={selectedModel
                ? (
                  <ReasoningEffortSection
                    t={t}
                    efforts={effortPolicy.efforts}
                    defaultEffort={advertisedDefaultEffort(selectedModel, effortPolicy.efforts)}
                    value={selection?.effort ?? ''}
                    disabled={busy || !effortPolicy.canConfigure}
                    fast={fastPolicy.supported && fastPolicy.writable && onToggleFastMode
                      ? {
                        supported: true,
                        writable: true,
                        state: fastState,
                        disabled: fastPolicy.disabled || busy,
                        pending: fastOpStatus === 'pending',
                        onChange: onToggleFastMode,
                      }
                      : undefined}
                    fastNote={fastNote}
                    note={effortNote}
                    onChange={selectEffort}
                  />
                )
                : undefined}
              footer={
                <ModelQuotaFooter
                  runtimeId={activeRuntimeId}
                  serviceId={activeServiceId}
                  providerId={selectedModel?.ref.providerId ?? currentProvider}
                  serviceLabel={providerLabelText}
                  zh={t('effort') === '推理强度'}
                  open={openMenu === 'model' && !!chat}
                  onNavigate={targetPath => {
                    closeMenu(false)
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
                  disabled={busy || !chat || !currentProviderModels.length}
                  onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
                >
                  {selection?.modelId
                    ? (
                      <ModelGlyph
                        providerId={currentProvider}
                        modelId={selection.modelId}
                        label={modelLabel}
                        size={16}
                      />
                    )
                    : <Icon name='host:chat' className='cx-brand-icon' aria-hidden='true' />}
                  <span className='cx-model-trigger-label'>{modelDisplay}</span>
                </button>
              }
            />
          )}
      </div>

      <div className='cx-composer-actions'>{children}</div>
    </div>
  )
}
