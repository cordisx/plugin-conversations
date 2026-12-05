import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import {
  ModelGlyph,
  PlusGlyph,
  ProviderGlyph,
  type ProviderIconMap,
  SelectedCheck,
  TriggerCaret,
} from './brand-icons.js'
import { ComposerPopover, hasHostPopover } from './host-popover.js'
import { findTargetForModel, pickDefaultTarget, type RuntimeTarget } from './runtime-targets.js'
import {
  modelTriggerDisplay,
  preserveCompatibleEffort,
  ReasoningEffortSection,
  resolveChatEffortPolicy,
  resolveChatFastPolicy,
  restoreRememberedEffort,
} from './reasoning-effort.js'
import type { Copy } from './locales.js'
import type { Notebook } from './session.js'
import type { TargetSelection } from './target-selection.js'

function handleListboxKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'),
  )
  if (!options.length) return
  event.preventDefault()
  const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement)
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
    ? options.length - 1
    : event.key === 'ArrowDown'
    ? (currentIndex + 1) % options.length
    : (currentIndex - 1 + options.length) % options.length
  options[nextIndex]?.focus()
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
  const activeRuntimeId = matchedTarget?.runtimeId
  const runtimeScopedTargets = activeRuntimeId
    ? runtimeTargets.filter(rt => rt.runtimeId === activeRuntimeId)
    : runtimeTargets
  const services = hasRuntimeCatalog
    ? [...new Map(runtimeScopedTargets.map(rt => [rt.serviceId, rt.serviceLabel])).entries()].map(([id, label]) => ({
      id,
      label,
    }))
    : []
  const activeServiceId = matchedTarget?.serviceId
  const currentProvider = selection?.providerId ?? ''
  const providers = [...new Set([...(currentProvider ? [currentProvider] : []), ...models.map(m => m.ref.providerId)])]
  const activeProviderKey = hasRuntimeCatalog ? (matchedTarget?.serviceId ?? '') : currentProvider
  const currentProviderModels = hasRuntimeCatalog
    ? (activeRuntimeId && activeServiceId
      ? runtimeTargets
        .filter(rt => rt.runtimeId === activeRuntimeId && rt.serviceId === activeServiceId)
        .map(rt => rt.model)
      : [])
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
                {canAttachFiles && onAttachFiles
                  ? (
                    <button
                      type='button'
                      role='menuitem'
                      className='cx-composer-menu-item cx-composer-menu-item-stacked'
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
                hasRuntimeCatalog ? (matchedTarget?.serviceLabel ?? t('choose')) : (currentProvider || t('choose'))
              }`}
              title={`${t('provider')}: ${
                hasRuntimeCatalog ? (matchedTarget?.serviceLabel ?? t('choose')) : (currentProvider || t('choose'))
              }`}
              aria-haspopup='listbox'
              aria-expanded={openMenu === 'provider'}
              disabled={busy || !chat || (hasRuntimeCatalog ? services.length === 0 : providers.length === 0)}
              onClick={() => setOpenMenu(current => current === 'provider' ? null : 'provider')}
            >
              <ProviderGlyph
                providerId={activeProviderKey}
                icon={providerIcons?.get(activeProviderKey)?.icon}
              />
              <span className='cx-model-trigger-label'>
                {hasRuntimeCatalog ? (matchedTarget?.serviceLabel ?? t('choose')) : (currentProvider || t('choose'))}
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
                            onSelectionChange(buildTargetSelection(nextTarget.model, false))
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
                : providers.map(id => {
                  const isSelected = id === currentProvider
                  return (
                    <button
                      key={id}
                      type='button'
                      role='option'
                      aria-selected={isSelected}
                      className='cx-model-option'
                      data-selected={isSelected ? 'true' : undefined}
                      onClick={() => {
                        if (id !== currentProvider) onSelectionChange({ providerId: id, modelId: '' })
                        closeMenu(true)
                      }}
                    >
                      <span className='cx-option-identity'>
                        <ProviderGlyph providerId={id} icon={providerIcons?.get(id)?.icon} size={16} />
                        <span className='cx-model-option-name'>{id}</span>
                      </span>
                      {isSelected && <SelectedCheck />}
                    </button>
                  )
                })}
            </div>
          }
        />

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
              title={selection?.modelId ? `${modelLabel} (${currentProvider} / ${selection.modelId})` : t('choose')}
              aria-haspopup='dialog'
              aria-expanded={openMenu === 'model'}
              disabled={busy || !chat || (!currentProviderModels.length && !book.data.modelChange)}
              onClick={() => setOpenMenu(current => current === 'model' ? null : 'model')}
            >
              {selection?.modelId && (
                <ModelGlyph providerId={currentProvider} modelId={selection.modelId} label={modelLabel} />
              )}
              <span className='cx-model-trigger-label'>{modelDisplay}</span>
              <TriggerCaret />
            </button>
          }
          content={book.data.modelChange
            ? (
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
            )
            : (
              <>
                {selectedModel && (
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
                )}
                <div
                  className='cx-model-list'
                  role='listbox'
                  aria-label={t('model')}
                  onKeyDown={handleListboxKeyDown}
                >
                  {currentProviderModels.map(m => {
                    const isSelected = selection?.providerId === m.ref.providerId
                      && selection.modelId === m.ref.modelId
                      && (!selection.hostId || selection.hostId === m.hostId)
                    const fullIdentity = `${m.label} (${m.ref.providerId} / ${m.ref.modelId})`
                    return (
                      <button
                        key={JSON.stringify([m.hostId, m.ref])}
                        type='button'
                        role='option'
                        aria-selected={isSelected}
                        aria-label={fullIdentity}
                        title={fullIdentity}
                        className='cx-model-option'
                        data-selected={isSelected ? 'true' : undefined}
                        onClick={() => {
                          onSelectionChange(buildTargetSelection(m, true))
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
            )}
        />
      </div>

      <div className='cx-composer-actions'>{children}</div>
    </div>
  )
}
