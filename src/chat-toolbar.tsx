import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { type ReactNode, useEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import {
  ModelGlyph,
  PlusGlyph,
  ProviderGlyph,
  type ProviderIconMap,
  resolveServiceDisplayLabel,
} from './brand-icons.js'
import { ComposerPopover, hasHostPopover } from './host-popover.js'
import { findTargetForModel, pickDefaultTarget, resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import {
  modelTriggerDisplay,
  preserveCompatibleEffort,
  ReasoningEffortSection,
  resolveChatEffortPolicy,
  resolveChatFastPolicy,
  restoreRememberedEffort,
} from './reasoning-effort.js'
import type { Copy } from './locales.js'
import { SearchableMenu, type SearchableMenuItem } from './searchable-menu.js'
import type { Notebook } from './session.js'
import type { TargetSelection } from './target-selection.js'
import { WorkspaceMentionMenuItem } from './workspace-mention-picker.js'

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
  const toolbarLeftRef = useRef<HTMLDivElement>(null)
  const plusWrapRef = useRef<HTMLDivElement>(null)
  const providerBtnRef = useRef<HTMLButtonElement>(null)
  const modelBtnRef = useRef<HTMLButtonElement>(null)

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

  const hasRuntimeCatalog = runtimeTargets.length > 0
  const matchedTarget = hasRuntimeCatalog && selection?.providerId && selection.modelId
    ? findTargetForModel(
      runtimeTargets,
      { providerId: selection.providerId, modelId: selection.modelId },
      selection.hostId,
    )
    : undefined
  const fallbackSessionRuntime = !matchedTarget && chat ? resolveSessionRuntime(runtimeTargets, chat) : undefined
  const activeRuntimeId = matchedTarget?.runtimeId
    ?? (fallbackSessionRuntime && runtimeTargets.some(rt => rt.runtimeId === fallbackSessionRuntime.runtimeId)
      ? fallbackSessionRuntime.runtimeId
      : pickDefaultTarget(runtimeTargets)?.runtimeId)
  const runtimeScopedTargets = activeRuntimeId
    ? runtimeTargets.filter(rt => rt.runtimeId === activeRuntimeId)
    : runtimeTargets
  const services = hasRuntimeCatalog
    ? [...new Map(runtimeScopedTargets.map(rt => [rt.serviceId, rt.serviceLabel])).entries()].map(([id, label]) => ({
      id,
      label,
    }))
    : []
  const fallbackServiceTarget = !matchedTarget && selection?.providerId
    ? runtimeScopedTargets.find(
      rt => rt.serviceId === selection.providerId || rt.model.ref.providerId === selection.providerId,
    )
    : undefined
  const activeServiceId = matchedTarget?.serviceId
    ?? fallbackServiceTarget?.serviceId
    ?? pickDefaultTarget(runtimeScopedTargets)?.serviceId
  const currentProvider = selection?.providerId ?? ''
  const baseProviders = [...new Set(models.map(m => m.ref.providerId))]
  const providers = currentProvider && !baseProviders.includes(currentProvider)
    ? [...baseProviders, currentProvider]
    : baseProviders
  const activeProviderKey = hasRuntimeCatalog ? (activeServiceId ?? currentProvider) : currentProvider
  const currentProviderModels = hasRuntimeCatalog
    ? (activeServiceId
      ? runtimeScopedTargets
        .filter(rt => rt.serviceId === activeServiceId)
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
  const modelLabel = selectedModel?.label ?? (selection?.modelId || t('choose'))
  const modelDisplay = modelTriggerDisplay(modelLabel, selection?.effort, t)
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
  const effortNote = effortPolicy.reasonKey
    ? t(effortPolicy.reasonKey)
    : effortPolicy.mode === 'continuation' && effortPolicy.canConfigure
    ? t('effort.continuation.note')
    : undefined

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
    : providers.map(id => {
      const displayLabel = resolveServiceDisplayLabel(id, undefined, providerIcons)
      return {
        id,
        label: displayLabel,
        searchText: [id, displayLabel],
        selected: id === currentProvider,
        leading: <ProviderGlyph providerId={id} icon={providerIcons?.get(id)?.icon} size={16} />,
      }
    })

  const modelChoiceByKey = new Map(
    currentProviderModels.map(m => [JSON.stringify([m.hostId, m.ref]), m] as const),
  )
  const modelMenuItems: readonly SearchableMenuItem[] = currentProviderModels.map(m => {
    const isSelected = selection?.providerId === m.ref.providerId
      && selection.modelId === m.ref.modelId
      && (!selection.hostId || selection.hostId === m.hostId)
    const fullIdentity = `${m.label} (${m.ref.providerId} / ${m.ref.modelId})`
    return {
      id: JSON.stringify([m.hostId, m.ref]),
      label: m.label,
      searchText: [m.ref.modelId, m.ref.providerId, m.hostId],
      title: fullIdentity,
      'aria-label': fullIdentity,
      selected: isSelected,
      leading: (
        <ModelGlyph
          providerId={m.ref.providerId}
          modelId={m.ref.modelId}
          label={m.label}
          size={16}
        />
      ),
    }
  })

  const activeServiceEntry = activeServiceId ? services.find(s => s.id === activeServiceId) : undefined
  const providerLabelText = hasRuntimeCatalog
    ? (matchedTarget
      ? resolveServiceDisplayLabel(matchedTarget.serviceId, matchedTarget.serviceLabel, providerIcons)
      : fallbackServiceTarget
      ? resolveServiceDisplayLabel(fallbackServiceTarget.serviceId, fallbackServiceTarget.serviceLabel, providerIcons)
      : currentProvider
      ? resolveServiceDisplayLabel(currentProvider, undefined, providerIcons)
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
                  onClick={() => {
                    setOpenMenu(null)
                    onToggleNote()
                  }}
                >
                  <span>{t('add.note')}</span>
                </button>
                {canRecallPrevious && onRecallPrevious && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-composer-menu-item'
                    disabled={busy}
                    onClick={() => {
                      setOpenMenu(null)
                      onRecallPrevious()
                    }}
                  >
                    <span>{t('composer.recall.previous')}</span>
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
                      className={attachHint
                        ? 'cx-composer-menu-item cx-composer-menu-item-stacked'
                        : 'cx-composer-menu-item'}
                      disabled={busy}
                      title={attachHint ?? t('attach.file')}
                      onClick={() => {
                        setOpenMenu(null)
                        onAttachFiles()
                      }}
                    >
                      <span className='cx-menu-item-title'>{t('attach.file')}</span>
                      {attachHint && <span className='cx-menu-item-note'>{attachHint}</span>}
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
                      <span className='cx-menu-item-title'>{t('attach.file')}</span>
                      <span className='cx-menu-item-note'>{attachDisabledReason ?? t('attach.unavailable')}</span>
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
                runtimeScopedTargets.filter(item => item.serviceId === selectedId),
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
              <ProviderGlyph
                providerId={activeProviderKey}
                icon={providerIcons?.get(activeProviderKey)?.icon}
                size={16}
              />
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
                  aria-label={selection?.modelId
                    ? `${t('model')}: ${modelLabel} (${currentProvider} / ${selection.modelId})`
                    : t('model')}
                  title={selection?.modelId
                    ? `${modelLabel} (${currentProvider} / ${selection.modelId})`
                    : t('choose')}
                  aria-haspopup='dialog'
                  aria-expanded={openMenu === 'model'}
                  disabled={busy || !chat}
                  onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
                >
                  {selection?.modelId && (
                    <ModelGlyph providerId={currentProvider} modelId={selection.modelId} label={modelLabel} size={16} />
                  )}
                  <span className='cx-model-trigger-label'>{modelDisplay}</span>
                </button>
              }
              content={
                <div className='cx-notice cx-notice-warn' role='status'>
                  <span className='cx-notice-text'>
                    {t('model.pending')} {book.data.modelChange.modelId}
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
              searchable='always'
              searchPlaceholder={t('model.search')}
              clearSearchLabel={t('search.clear')}
              emptyLabel={t('model.empty')}
              noMatchesLabel={t('model.search.empty')}
              items={modelMenuItems}
              onSelect={selectedKey => {
                const chosenModel = modelChoiceByKey.get(selectedKey)
                if (chosenModel) onSelectionChange(buildTargetSelection(chosenModel, true))
              }}
              header={selectedModel
                ? (
                  <ReasoningEffortSection
                    t={t}
                    efforts={effortPolicy.efforts}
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
              trigger={
                <button
                  ref={modelBtnRef}
                  type='button'
                  className='cx-model-trigger'
                  aria-label={selection?.modelId
                    ? `${t('model')}: ${modelLabel} (${currentProvider} / ${selection.modelId})`
                    : t('model')}
                  title={selection?.modelId
                    ? `${modelLabel} (${currentProvider} / ${selection.modelId})`
                    : t('choose')}
                  aria-haspopup='dialog'
                  aria-expanded={openMenu === 'model'}
                  disabled={busy || !chat || !currentProviderModels.length}
                  onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
                >
                  {selection?.modelId && (
                    <ModelGlyph providerId={currentProvider} modelId={selection.modelId} label={modelLabel} size={16} />
                  )}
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
