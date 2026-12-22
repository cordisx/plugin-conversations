import type { CordisXModelDescriptor, CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'cordisx/react'
import { RuntimeGlyph, SelectedCheck } from './brand-icons.js'
import { type ComposerDockLocalItem, ComposerStatusDock, useComposerStatusDock } from './composer-status-dock.js'
import {
  broadcastComposerStatusLayout,
  readPersistedStatusLayout,
  resolveInitialComposerStatusLayout,
  setBottomSubcardCollapsed,
  subscribeComposerStatusLayout,
  writePersistedStatusLayout,
} from './composer-status-layout.js'
import { StatusDetailCard, StatusDetailCopyablePath, StatusDetailRow } from './composer-status-popover.js'
import { ComposerWorkspaceBadge, resolveComposerWorkspace } from './composer-workspace-badge.js'
import './composer.css'
import './composer-settings.css'
import './composer-top-status-bar.css'
import './model-picker-actions.css'
import { ExecutionPermissionMenu, readObservedExecutionPolicy } from './execution-permission-menu.js'
import {
  lookupRuntimeDefaultPolicy,
  readLastExecutionPreset,
  readSessionDefaultExecutionPolicy,
  type RuntimeDefaultPolicyMap,
  type SessionExecutionPresetId,
  writeLastExecutionPreset,
} from './execution-policy-preference.js'
import {
  HostSessionExecutionPolicyControl,
  type HostSessionExecutionPolicyObservationRecovery,
  resolveSessionExecutionPolicyControl,
} from './host-execution-policy.js'
import { ComposerPopover, hasHostPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  collectRuntimeOptions,
  defaultRuntimeLabel,
  findTargetForModel,
  pickDefaultTarget,
  resolveSessionRuntime,
  type RuntimeTarget,
  scopeRuntimeTargetsToSession,
} from './runtime-targets.js'
import { key, type Ref } from './session.js'
import type { TargetSelection } from './target-selection.js'
import { handleListboxKeyDown } from './workspace-picker.js'

const TOUCH_LONG_PRESS_MS = 420
const TOUCH_TOOLTIP_DISMISS_MS = 2200

export type RuntimeOption = {
  readonly id: string
  readonly label: string
}

export function RuntimeIconSwitcher({
  t,
  hasRuntimeCatalog,
  runtimes,
  activeRuntimeId,
  activeRuntimeLabel,
  open,
  onOpenChange,
  onSelectRuntime,
  triggerRef,
  disabled = false,
  suppressHoverTooltip = false,
}: {
  readonly t: Copy
  readonly hasRuntimeCatalog: boolean
  readonly runtimes: readonly RuntimeOption[]
  readonly activeRuntimeId?: string
  readonly activeRuntimeLabel?: string
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSelectRuntime: (runtimeId: string) => void
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  readonly disabled?: boolean
  readonly suppressHoverTooltip?: boolean
}) {
  const generatedTooltipId = useId()
  const tooltipId = suppressHoverTooltip ? undefined : generatedTooltipId
  const [touchTooltipVisible, setTouchTooltipVisible] = useState(false)
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hideTooltipTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const suppressClickRef = useRef(false)
  const pendingFocusRef = useRef<'first' | 'last' | undefined>(undefined)
  const listboxRef = useRef<HTMLDivElement>(null)

  const clearLongPress = () => {
    if (longPressTimerRef.current !== undefined) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = undefined
    }
  }

  const clearHideTimer = () => {
    if (hideTooltipTimerRef.current !== undefined) {
      clearTimeout(hideTooltipTimerRef.current)
      hideTooltipTimerRef.current = undefined
    }
  }

  useEffect(() => () => {
    clearLongPress()
    clearHideTimer()
  }, [])

  useEffect(() => {
    if (!open) return
    setTouchTooltipVisible(false)
    clearLongPress()
    clearHideTimer()
    const focusEdge = pendingFocusRef.current
    if (!focusEdge) return
    pendingFocusRef.current = undefined
    requestAnimationFrame(() => {
      const options = Array.from(
        listboxRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
      )
      if (!options.length) return
      const selected = options.find(el => el.getAttribute('aria-selected') === 'true')
      const target = focusEdge === 'last' ? options[options.length - 1] : (selected ?? options[0])
      target?.focus()
    })
  }, [open])

  const resolvedActiveRuntimeLabel = defaultRuntimeLabel(activeRuntimeId, activeRuntimeLabel) ?? activeRuntimeLabel
  const accessibleLabel = hasRuntimeCatalog
    ? `${t('runtime.short')}: ${resolvedActiveRuntimeLabel ?? t('runtime.short')}`
    : t('runtime.unavailable')

  const handlePointerDown: NonNullable<ComponentProps<'button'>['onPointerDown']> = event => {
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return
    clearLongPress()
    clearHideTimer()
    suppressClickRef.current = false
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = undefined
      suppressClickRef.current = true
      setTouchTooltipVisible(true)
      hideTooltipTimerRef.current = setTimeout(() => {
        hideTooltipTimerRef.current = undefined
        setTouchTooltipVisible(false)
      }, TOUCH_TOOLTIP_DISMISS_MS)
    }, TOUCH_LONG_PRESS_MS)
  }

  const handlePointerEnd = () => {
    clearLongPress()
  }

  if (!hasRuntimeCatalog) {
    return (
      <span className='cx-subcard-runtime-wrap'>
        <button
          ref={triggerRef}
          type='button'
          className='cx-subcard-runtime-btn'
          disabled
          aria-disabled='true'
          aria-label={accessibleLabel}
          aria-describedby={tooltipId}
        >
          <RuntimeGlyph size={16} />
        </button>
        {!suppressHoverTooltip && (
          <span id={tooltipId} role='tooltip' className='cx-subcard-tooltip'>{accessibleLabel}</span>
        )}
      </span>
    )
  }

  const isDisabled = disabled || runtimes.length === 0

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && touchTooltipVisible) {
      event.preventDefault()
      clearHideTimer()
      setTouchTooltipVisible(false)
      return
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open && !isDisabled) {
      event.preventDefault()
      pendingFocusRef.current = event.key === 'ArrowUp' ? 'last' : 'first'
      onOpenChange(true)
    }
  }

  return (
    <span
      className='cx-subcard-runtime-wrap'
      data-open={open ? 'true' : undefined}
      data-tooltip-visible={touchTooltipVisible ? 'true' : undefined}
    >
      <ComposerPopover
        open={open && !isDisabled}
        onOpenChange={next => {
          if (!isDisabled) onOpenChange(next)
        }}
        placement='top'
        align='end'
        role='listbox'
        aria-label={t('runtime.short')}
        className='cx-composer-menu cx-picker-menu'
        trigger={
          <button
            ref={triggerRef}
            type='button'
            className='cx-subcard-runtime-btn'
            data-icon-only='true'
            aria-label={accessibleLabel}
            aria-describedby={tooltipId}
            aria-haspopup='listbox'
            aria-expanded={open && !isDisabled}
            disabled={isDisabled}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onPointerLeave={handlePointerEnd}
            onContextMenu={event => {
              if (touchTooltipVisible || suppressClickRef.current) event.preventDefault()
            }}
            onKeyDown={handleTriggerKeyDown}
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false
                return
              }
              onOpenChange(!open)
            }}
          >
            <RuntimeGlyph runtimeId={activeRuntimeId} size={16} />
          </button>
        }
        content={
          <div ref={listboxRef} onKeyDown={handleListboxKeyDown}>
            {runtimes.map(rt => {
              const isSelected = rt.id === activeRuntimeId
              const optionLabel = defaultRuntimeLabel(rt.id, rt.label) ?? rt.label
              return (
                <button
                  key={rt.id}
                  type='button'
                  role='option'
                  aria-selected={isSelected}
                  className='cx-model-option'
                  data-selected={isSelected ? 'true' : undefined}
                  onClick={() => onSelectRuntime(rt.id)}
                >
                  <span className='cx-option-identity'>
                    <RuntimeGlyph runtimeId={rt.id} size={16} />
                    <span className='cx-model-option-name'>{optionLabel}</span>
                  </span>
                  {isSelected && <SelectedCheck />}
                </button>
              )
            })}
          </div>
        }
      />
      {!suppressHoverTooltip && (
        <span id={tooltipId} role='tooltip' className='cx-subcard-tooltip'>{accessibleLabel}</span>
      )}
    </span>
  )
}

function CollapseChevronUpIcon() {
  return (
    <svg className='cx-composer-collapse-icon' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M2.75 7.5L6 4.25L9.25 7.5'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function renderWorkspaceDetailCard(input: {
  readonly t: Copy
  readonly session?: CordisXSessionSummary | CordisXSessionProjection
  readonly fallbackSummary?: CordisXSessionSummary
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly explicitPath?: string
  readonly explicitKind?: 'local' | 'cloud' | 'remote' | 'none'
  readonly explicitHost?: string
  readonly explicitDisconnected?: boolean
}): ReactNode {
  const { t } = input
  const resolved = input.explicitPath !== undefined || input.explicitKind !== undefined
    ? undefined
    : resolveComposerWorkspace({
      session: input.session,
      fallbackSummary: input.fallbackSummary,
      runtimeTargets: input.runtimeTargets ?? [],
    })

  const kind = input.explicitKind ?? resolved?.kind ?? 'none'
  const pathText = input.explicitPath
    ?? (resolved && resolved.kind !== 'none' ? (resolved.copyValue ?? resolved.name) : undefined)
  const host = input.explicitHost ?? (resolved && resolved.kind === 'remote' ? resolved.host : undefined)
  const disconnected = input.explicitDisconnected
    ?? Boolean(resolved && (resolved.kind === 'cloud' || resolved.kind === 'remote') && resolved.disconnected)

  const badgeText = kind === 'cloud'
    ? t('workspace.badge.cloud.tag')
    : kind === 'remote'
    ? t('workspace.badge.remote.tag')
    : kind === 'local'
    ? (t('send') === '发送' ? '本地' : 'Local')
    : t('workspace.badge.none')

  return (
    <StatusDetailCard
      title={t('composer.status.item.workspace')}
      badge={badgeText}
      badgeTone={disconnected ? 'warning' : undefined}
    >
      {pathText && (
        <StatusDetailCopyablePath
          path={pathText}
          copyLabel={t('composer.status.workspace.copy')}
          copiedLabel={t('composer.status.workspace.copied')}
        />
      )}
      <dl className='cx-status-detail-rows'>
        {host && (
          <StatusDetailRow
            label={t('composer.status.workspace.host')}
            value={host}
          />
        )}
        {(kind === 'cloud' || kind === 'remote') && (
          <StatusDetailRow
            label={t('composer.status.workspace.status')}
            value={disconnected ? t('workspace.badge.disconnected') : t('composer.status.workspace.connected')}
          />
        )}
        {kind === 'none' && !pathText && (
          <StatusDetailRow
            label={t('composer.status.workspace.path')}
            value={t('workspace.badge.none')}
          />
        )}
      </dl>
    </StatusDetailCard>
  )
}

export function renderRuntimeDetailCard(input: {
  readonly t: Copy
  readonly runtimeLabel?: string
  readonly runtimeId?: string
  readonly providerLabel?: string
  readonly modelId?: string
  readonly hasRuntimeCatalog: boolean
}): ReactNode {
  const { t, runtimeLabel, runtimeId, providerLabel, modelId, hasRuntimeCatalog } = input
  const resolvedName = defaultRuntimeLabel(runtimeId, runtimeLabel) ?? runtimeLabel ?? t('runtime.short')
  const providerSummary = [providerLabel, modelId].filter(Boolean).join(' · ')
  return (
    <StatusDetailCard
      title={t('composer.status.item.runtime')}
      badge={hasRuntimeCatalog ? t('composer.status.runtime.ready') : t('composer.status.runtime.unavailable')}
      badgeTone={hasRuntimeCatalog ? 'live' : 'warning'}
    >
      <dl className='cx-status-detail-rows'>
        <StatusDetailRow
          label={t('composer.status.runtime.name')}
          value={resolvedName}
          emphasis
        />
        {providerSummary && (
          <StatusDetailRow
            label={t('composer.status.runtime.provider')}
            value={providerSummary}
          />
        )}
      </dl>
    </StatusDetailCard>
  )
}

export function ComposerSubcard({
  left,
  right,
  containerRef,
  t,
  collapsible = true,
}: {
  readonly left?: ReactNode
  readonly right?: ReactNode
  readonly containerRef?: RefObject<HTMLDivElement | null>
  readonly t?: Copy
  readonly collapsible?: boolean
}) {
  const dock = useComposerStatusDock()
  const [standaloneCollapsed, setStandaloneCollapsed] = useState<boolean>(() =>
    Boolean(resolveInitialComposerStatusLayout(readPersistedStatusLayout()).bottomCollapsed)
  )
  const [animating, setAnimating] = useState(false)
  const collapsibleInnerRef = useRef<HTMLDivElement>(null)
  const collapsed = dock ? Boolean(dock.layout.bottomCollapsed) : standaloneCollapsed
  const isCollapsed = collapsible && collapsed
  const prevCollapsedRef = useRef(isCollapsed)

  useEffect(() => {
    if (dock) return
    const unsubscribe = subscribeComposerStatusLayout(next => setStandaloneCollapsed(Boolean(next.bottomCollapsed)))
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.includes('composer-status-layout')) {
        setStandaloneCollapsed(Boolean(readPersistedStatusLayout().bottomCollapsed))
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    }
  }, [dock])

  useEffect(() => {
    const el = collapsibleInnerRef.current as (HTMLDivElement & { inert: boolean }) | null
    if (el) el.inert = isCollapsed
  }, [isCollapsed])

  useEffect(() => {
    if (prevCollapsedRef.current === isCollapsed) return
    prevCollapsedRef.current = isCollapsed
    setAnimating(true)
    const timer = setTimeout(() => setAnimating(false), 240)
    return () => clearTimeout(timer)
  }, [isCollapsed])

  const toggleCollapsed = (nextCollapsed: boolean) => {
    if (dock) {
      dock.setBottomCollapsed(nextCollapsed)
      return
    }
    setStandaloneCollapsed(nextCollapsed)
    const nextLayout = setBottomSubcardCollapsed(readPersistedStatusLayout(), nextCollapsed)
    writePersistedStatusLayout(nextLayout)
    broadcastComposerStatusLayout(nextLayout)
  }

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!dock) return
    event.preventDefault()
    event.stopPropagation()
    dock.openContextMenu({
      x: event.clientX,
      y: event.clientY,
      returnFocusEl: event.currentTarget,
    })
  }

  const collapseLabel = t ? t('composer.subcard.collapse') : '折叠工作区与运行时栏'
  const expandLabel = t ? t('composer.subcard.expand') : '展开工作区与运行时栏'

  const subcardContent = dock
    ? (
      <div
        className='cx-composer-subcard'
        role='region'
        aria-label={t ? t('composer.status.subcard.label') : 'Composer bottom bar'}
        onDragLeave={event => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
          dock.clearDropIndicator()
        }}
      >
        {dock.renderZone('bottom-left', { className: 'cx-composer-subcard-left' })}
        {dock.renderZone('bottom-right', { className: 'cx-composer-subcard-right' })}
      </div>
    )
    : (
      <div className='cx-composer-subcard'>
        <div className='cx-composer-subcard-left'>{left}</div>
        <div className='cx-composer-subcard-right'>{right}</div>
      </div>
    )

  if (!collapsible) {
    return (
      <div className='cx-composer-subcard' ref={containerRef} onContextMenu={handleContextMenu}>
        {dock
          ? (
            <>
              {dock.renderZone('bottom-left', { className: 'cx-composer-subcard-left' })}
              {dock.renderZone('bottom-right', { className: 'cx-composer-subcard-right' })}
            </>
          )
          : (
            <>
              <div className='cx-composer-subcard-left'>{left}</div>
              <div className='cx-composer-subcard-right'>{right}</div>
            </>
          )}
      </div>
    )
  }

  return (
    <div
      className='cx-composer-subcard-shell'
      data-composer-subcard-collapsed={isCollapsed ? 'true' : undefined}
      ref={containerRef}
      onContextMenu={handleContextMenu}
    >
      <div
        className='cx-composer-collapsible-track cx-composer-collapsible-track-bottom'
        data-collapsed={isCollapsed ? 'true' : 'false'}
        data-animating={animating ? 'true' : undefined}
        onTransitionEnd={event => {
          if (event.target === event.currentTarget && event.propertyName === 'grid-template-rows') {
            setAnimating(false)
          }
        }}
      >
        <div
          ref={collapsibleInnerRef}
          className='cx-composer-collapsible-inner cx-composer-collapsible-inner-subcard'
          aria-hidden={isCollapsed || undefined}
        >
          {subcardContent}
        </div>
      </div>
      <button
        type='button'
        className='cx-composer-collapse-btn cx-composer-collapse-btn-bottom'
        data-composer-bottom-toggle={!isCollapsed ? 'true' : undefined}
        aria-label={collapseLabel}
        aria-expanded={!isCollapsed}
        aria-hidden={isCollapsed || undefined}
        tabIndex={isCollapsed ? -1 : 0}
        title={collapseLabel}
        onClick={() => toggleCollapsed(true)}
      >
        <CollapseChevronUpIcon />
      </button>
      <div
        className='cx-composer-collapsed-slot cx-composer-collapsed-slot-bottom'
        data-visible={isCollapsed ? 'true' : 'false'}
        aria-hidden={!isCollapsed || undefined}
      >
        <button
          type='button'
          className='cx-composer-handle-btn'
          data-composer-bottom-toggle={isCollapsed ? 'true' : undefined}
          aria-label={expandLabel}
          aria-expanded={!isCollapsed}
          tabIndex={isCollapsed ? 0 : -1}
          title={expandLabel}
          onClick={() => toggleCollapsed(false)}
        >
          <span className='cx-composer-handle-line' aria-hidden='true' />
        </button>
      </div>
    </div>
  )
}

export function ChatPermissionControl({
  t,
  chat,
  runtimeTargets = [],
  runtimeDefaultPolicies,
  busy,
  policyRecovery,
  onPolicyUpdated,
}: {
  readonly t: Copy
  readonly chat?: CordisXSessionProjection
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  readonly busy: boolean
  readonly policyRecovery?: HostSessionExecutionPolicyObservationRecovery
  readonly onPolicyUpdated?: () => void | Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const permissionBtnRef = useRef<HTMLButtonElement>(null)

  const resolvedRuntime = chat ? resolveSessionRuntime(runtimeTargets, chat) : undefined
  const effectiveRuntimeId = resolvedRuntime?.runtimeId
  const [selectedPreset, setSelectedPreset] = useState<SessionExecutionPresetId | undefined>(() =>
    readLastExecutionPreset(effectiveRuntimeId)
  )

  useEffect(() => {
    setSelectedPreset(readLastExecutionPreset(effectiveRuntimeId))
  }, [effectiveRuntimeId, chat?.ref.providerId, chat?.ref.remoteSessionId])

  useEffect(() => {
    if (!open || hasHostPopover()) return
    const onPointerDown = (event: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        requestAnimationFrame(() => permissionBtnRef.current?.focus())
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const observedPolicy = readObservedExecutionPolicy(chat)
  const defaultPolicy = readSessionDefaultExecutionPolicy(chat)
    ?? lookupRuntimeDefaultPolicy(runtimeDefaultPolicies, effectiveRuntimeId)
  const useHostPolicyControl = Boolean(chat && resolveSessionExecutionPolicyControl())
  const inferredLocale = t('send') === '发送' ? 'zh-CN' : 'en'

  const handlePresetChange = (preset: SessionExecutionPresetId) => {
    writeLastExecutionPreset(preset, effectiveRuntimeId)
    setSelectedPreset(preset)
  }

  if (useHostPolicyControl && chat) {
    return (
      <HostSessionExecutionPolicyControl
        className='cx-permission-trigger-inline'
        session={chat.ref}
        policy={observedPolicy}
        runtimeId={effectiveRuntimeId}
        defaultPolicy={defaultPolicy}
        selectedPreset={selectedPreset}
        onPresetChange={handlePresetChange}
        locale={inferredLocale}
        disabled={busy}
        observationRecovery={policyRecovery}
        onPolicyUpdated={onPolicyUpdated}
      />
    )
  }

  return (
    <span ref={anchorRef} className='cx-permission-anchor'>
      <ExecutionPermissionMenu
        t={t}
        policy={observedPolicy}
        runtimeId={effectiveRuntimeId}
        defaultPolicy={defaultPolicy}
        selectedPreset={selectedPreset}
        onSelectPreset={handlePresetChange}
        open={open}
        onOpenChange={setOpen}
        triggerRef={permissionBtnRef}
        busy={busy}
        align='end'
      />
    </span>
  )
}

export type ChatComposerSubcardProps = {
  readonly t: Copy
  readonly chat?: CordisXSessionProjection
  readonly catalogSessions?: readonly CordisXSessionSummary[]
  readonly target?: Ref
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly selection?: TargetSelection
  readonly busy?: boolean
  readonly buildTargetSelection?: (nextModel: CordisXModelDescriptor, preserveCurrent: boolean) => TargetSelection
  readonly onSelectionChange?: (next: TargetSelection) => void
}

export function ChatComposerDock({
  t,
  chat,
  displayedChat,
  catalogSessions,
  target,
  runtimeTargets,
  selection,
  busy,
  buildTargetSelection,
  onSelectionChange,
  children,
}: {
  readonly t: Copy
  readonly chat?: CordisXSessionProjection
  readonly displayedChat?: CordisXSessionProjection
  readonly catalogSessions?: readonly CordisXSessionSummary[]
  readonly target?: Ref
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly selection?: TargetSelection
  readonly busy: boolean
  readonly buildTargetSelection: (nextModel: CordisXModelDescriptor, preserveCurrent: boolean) => TargetSelection
  readonly onSelectionChange: (next: TargetSelection) => void
  readonly children: ReactNode
}) {
  const [openMenu, setOpenMenu] = useState<'runtime' | null>(null)
  const runtimeBtnRef = useRef<HTMLButtonElement>(null)

  const closeMenu = (restoreFocus: boolean) => {
    const current = openMenu
    setOpenMenu(null)
    if (!restoreFocus || !current) return
    requestAnimationFrame(() => runtimeBtnRef.current?.focus())
  }

  useEffect(() => {
    if (!openMenu || hasHostPopover()) return
    const onPointerDown = (event: PointerEvent) => {
      if (
        runtimeBtnRef.current
        && runtimeBtnRef.current.closest('.cx-subcard-runtime-wrap')?.contains(event.target as Node)
      ) {
        return
      }
      setOpenMenu(null)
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
  const scopedRuntimeTargets = hasRuntimeCatalog
    ? scopeRuntimeTargetsToSession(runtimeTargets, selection?.providerId ?? chat?.model.providerId)
    : []
  const runtimes = hasRuntimeCatalog ? collectRuntimeOptions(scopedRuntimeTargets) : []
  const activeRuntimeId = matchedTarget?.runtimeId ?? fallbackSessionRuntime?.runtimeId
  const activeRuntimeLabel = runtimes.find(r => r.id === activeRuntimeId)?.label
    ?? (matchedTarget
      ? (defaultRuntimeLabel(matchedTarget.runtimeId) ?? matchedTarget.runtimeLabel)
      : fallbackSessionRuntime?.runtimeLabel)
  const fallbackSummary = target && catalogSessions
    ? catalogSessions.find(item => key(item.ref) === key(target))
    : undefined

  const localItems = useMemo<readonly ComposerDockLocalItem[]>(
    () => [
      {
        id: 'workspace',
        label: () => t('composer.status.item.workspace'),
        defaultZone: 'bottom-left',
        defaultOrder: 10,
        interactive: true,
        render: () => (
          <ComposerWorkspaceBadge
            t={t}
            session={chat}
            fallbackSummary={fallbackSummary}
            runtimeTargets={runtimeTargets}
            suppressNativeTitle
          />
        ),
        renderDetail: () =>
          renderWorkspaceDetailCard({
            t,
            session: chat,
            fallbackSummary,
            runtimeTargets,
          }),
      },
      {
        id: 'runtime',
        label: () => t('composer.status.item.runtime'),
        defaultZone: 'bottom-right',
        defaultOrder: 10,
        interactive: true,
        popoverOpen: openMenu === 'runtime',
        render: () => (
          <RuntimeIconSwitcher
            t={t}
            hasRuntimeCatalog={hasRuntimeCatalog}
            runtimes={runtimes}
            activeRuntimeId={activeRuntimeId}
            activeRuntimeLabel={activeRuntimeLabel}
            open={openMenu === 'runtime'}
            onOpenChange={next => setOpenMenu(next ? 'runtime' : null)}
            onSelectRuntime={runtimeId => {
              if (runtimeId !== activeRuntimeId || !matchedTarget) {
                const nextTarget = pickDefaultTarget(scopedRuntimeTargets.filter(item => item.runtimeId === runtimeId))
                if (nextTarget) onSelectionChange(buildTargetSelection(nextTarget.model, false))
              }
              closeMenu(true)
            }}
            triggerRef={runtimeBtnRef}
            disabled={busy || !chat}
            suppressHoverTooltip
          />
        ),
        renderDetail: () =>
          renderRuntimeDetailCard({
            t,
            runtimeId: activeRuntimeId,
            runtimeLabel: activeRuntimeLabel,
            providerLabel: matchedTarget?.serviceLabel ?? selection?.providerId ?? chat?.model.providerId,
            modelId: selection?.modelId ?? chat?.model.modelId,
            hasRuntimeCatalog,
          }),
      },
    ],
    [
      t,
      chat,
      fallbackSummary,
      runtimeTargets,
      hasRuntimeCatalog,
      runtimes,
      activeRuntimeId,
      activeRuntimeLabel,
      openMenu,
      matchedTarget,
      onSelectionChange,
      buildTargetSelection,
      busy,
      selection,
    ],
  )

  return (
    <ComposerStatusDock
      t={t}
      session={target}
      chat={displayedChat ?? chat}
      localItems={localItems}
    >
      {children}
    </ComposerStatusDock>
  )
}

export function ChatComposerSubcard({
  t,
  chat,
  catalogSessions,
  target,
  runtimeTargets = [],
  selection,
  busy = false,
  buildTargetSelection,
  onSelectionChange,
}: ChatComposerSubcardProps) {
  const dock = useComposerStatusDock()
  const [openMenu, setOpenMenu] = useState<'runtime' | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const runtimeBtnRef = useRef<HTMLButtonElement>(null)

  const closeMenu = (restoreFocus: boolean) => {
    const current = openMenu
    setOpenMenu(null)
    if (!restoreFocus || !current) return
    requestAnimationFrame(() => runtimeBtnRef.current?.focus())
  }

  useEffect(() => {
    if (dock || !openMenu || hasHostPopover()) return
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpenMenu(null)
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
  }, [dock, openMenu])

  if (dock) {
    return <ComposerSubcard t={t} containerRef={containerRef} />
  }

  const hasRuntimeCatalog = runtimeTargets.length > 0
  const matchedTarget = hasRuntimeCatalog && selection?.providerId && selection.modelId
    ? findTargetForModel(
      runtimeTargets,
      { providerId: selection.providerId, modelId: selection.modelId },
      selection.hostId,
    )
    : undefined
  const fallbackSessionRuntime = !matchedTarget && chat ? resolveSessionRuntime(runtimeTargets, chat) : undefined
  const scopedRuntimeTargets = hasRuntimeCatalog
    ? scopeRuntimeTargetsToSession(runtimeTargets, selection?.providerId ?? chat?.model.providerId)
    : []
  const runtimes = hasRuntimeCatalog ? collectRuntimeOptions(scopedRuntimeTargets) : []
  const activeRuntimeId = matchedTarget?.runtimeId ?? fallbackSessionRuntime?.runtimeId
  const activeRuntimeLabel = runtimes.find(r => r.id === activeRuntimeId)?.label
    ?? (matchedTarget
      ? (defaultRuntimeLabel(matchedTarget.runtimeId) ?? matchedTarget.runtimeLabel)
      : fallbackSessionRuntime?.runtimeLabel)
  const fallbackSummary = target && catalogSessions
    ? catalogSessions.find(item => key(item.ref) === key(target))
    : undefined

  return (
    <ComposerSubcard
      t={t}
      containerRef={containerRef}
      left={
        <ComposerWorkspaceBadge
          t={t}
          session={chat}
          fallbackSummary={fallbackSummary}
          runtimeTargets={runtimeTargets}
        />
      }
      right={
        <RuntimeIconSwitcher
          t={t}
          hasRuntimeCatalog={hasRuntimeCatalog}
          runtimes={runtimes}
          activeRuntimeId={activeRuntimeId}
          activeRuntimeLabel={activeRuntimeLabel}
          open={openMenu === 'runtime'}
          onOpenChange={next => setOpenMenu(next ? 'runtime' : null)}
          onSelectRuntime={runtimeId => {
            if (runtimeId !== activeRuntimeId || !matchedTarget) {
              const nextTarget = pickDefaultTarget(scopedRuntimeTargets.filter(item => item.runtimeId === runtimeId))
              if (nextTarget && buildTargetSelection && onSelectionChange) {
                onSelectionChange(buildTargetSelection(nextTarget.model, false))
              }
            }
            closeMenu(true)
          }}
          triggerRef={runtimeBtnRef}
          disabled={busy || !chat}
        />
      }
    />
  )
}
