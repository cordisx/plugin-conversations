import type { Context } from '@deepseek-ai/cordis'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { ButtonProps, EmptyStateProps, SelectOption, SelectProps, StatusBadgeProps } from 'cordisx/ui'
import { ComposerShortcutRecorder } from './composer-shortcut-recorder.js'
import {
  type ComposerStatusBarLocale,
  type ConversationsComposerStatusBarService,
  resolveStatusBarItemLabel,
} from './composer-status-bar.js'
import { BUILTIN_COMPOSER_STATUS_ITEMS } from './composer-status-builtins.js'
import { resolveStatusLocale, useComposerStatusRegistry } from './composer-status-dock.js'
import {
  broadcastComposerStatusLayout,
  COMPOSER_STATUS_ZONES,
  type ComposerStatusItemDescriptor,
  type ComposerStatusLayoutState,
  type ComposerStatusZone,
  moveStatusItem,
  normalizeStatusZone,
  readPersistedStatusLayout,
  reconcileStatusLayout,
  resetStatusLayout,
  setDefaultBottomSubcardCollapsed,
  setDefaultTopBarCollapsed,
  subscribeComposerStatusLayout,
  toggleStatusItemVisibility,
  writePersistedStatusLayout,
} from './composer-status-layout.js'
import {
  DEFAULT_QUEUE_SHORTCUT,
  DEFAULT_STEER_SHORTCUT,
  hasSubmitShortcutConflict,
  normalizeRunningSubmitBehavior,
  normalizeShortcutBinding,
} from './composer-submit-preferences.js'
import {
  CONVERSATIONS_GROUP_MODE_OPTIONS,
  type ConversationsSettingsLockedMap,
  LegacyConversationsSettingsForm,
  ToggleSwitch,
} from './conversations-settings-legacy.js'
import { buildConversationsSettingsFields, buildConversationsSettingsValue } from './conversations-settings-schema.js'
import {
  setAutoCollapseOffline,
  setDefaultCloneDir,
  setQueueShortcut,
  setRunningSubmitDefault,
  setShowRightDockHideButton,
  setShowSessionTimeline,
  setSteerShortcut,
  useConversationsUiPreferences,
  writeConversationsUiPreferences,
} from './conversations-ui-preferences.js'
import {
  type DeclarativeSchemaFormComponent,
  resolveDeclarativeSchemaForm,
  resolveSettingsHostUiComponent,
  type SchemaFormCustomControlContextV1,
  type SchemaFormSnapshotV1,
  type SettingsHostUiPrimitives,
} from './host-schema-form.js'
import type { SettingsHeaderBridge } from './host-workspace.js'
import {
  type ConversationsLayeredValues,
  extractStatusDockLayoutPref,
  hasUserLayeredOverrides,
  resetAllLayeredConversationsOverrides,
  saveLayeredConversationsPrefs,
  useLayeredConversationsPrefs,
} from './layered-user-prefs.js'
import type { Copy } from './locales.js'
import {
  emptyOrganizationState,
  type GroupMode,
  type OrganizationState,
  setAllSectionsCollapsed,
  setGroupMode,
  setListCollapsed,
} from './organization.js'
import { OrganizationStore } from './organization-store.js'
import { isValidCloneDirInput } from './workspace-git-client.js'
import './conversations-settings.css'

const BUILTIN_REGISTERED_IDS = new Set(BUILTIN_COMPOSER_STATUS_ITEMS.map(item => item.id))

type BuiltinLocalDescriptor = {
  readonly id: string
  readonly labelKey: 'composer.status.item.workspace' | 'composer.status.item.runtime'
  readonly defaultZone: ComposerStatusZone
  readonly defaultOrder: number
}

const BUILTIN_LOCAL_ITEMS: readonly BuiltinLocalDescriptor[] = [
  { id: 'workspace', labelKey: 'composer.status.item.workspace', defaultZone: 'bottom-left', defaultOrder: 10 },
  { id: 'runtime', labelKey: 'composer.status.item.runtime', defaultZone: 'bottom-right', defaultOrder: 10 },
]

const VALID_GROUP_MODES = new Set<string>(CONVERSATIONS_GROUP_MODE_OPTIONS.map(option => option.mode))

function isGroupMode(value: unknown): value is GroupMode {
  return typeof value === 'string' && VALID_GROUP_MODES.has(value)
}

type SettingsDockItem = {
  readonly id: string
  readonly label: string
  readonly defaultZone: ComposerStatusZone
  readonly defaultOrder: number
  readonly isExtension: boolean
}

function zoneLabel(zone: ComposerStatusZone, t: Copy): string {
  switch (zone) {
    case 'top-left':
      return t('settings.dock.zone.top.left')
    case 'top-right':
      return t('settings.dock.zone.top.right')
    case 'bottom-left':
      return t('settings.dock.zone.bottom.left')
    case 'bottom-right':
      return t('settings.dock.zone.bottom.right')
  }
}

export type { ConversationsSettingsLockedMap }
export { buildConversationsSettingsFields, buildConversationsSettingsValue }

export type { SettingsHostUiPrimitives }

export type ConversationsSettingsPageProps = {
  readonly t: Copy
  readonly documents?: Context['documents']
  readonly registry?: ConversationsComposerStatusBarService
  /** True when Host renders page-level top-right headerActions for this settings page. */
  readonly hasHostHeaderActions?: boolean
  /** Command bridge wiring the Host top-right header reset action to this settings page. */
  readonly headerBridge?: SettingsHeaderBridge
  /** Optional override for unit tests; defaults to Host `cordisx/ui` declarative `SchemaForm`. */
  readonly schemaFormComponent?: DeclarativeSchemaFormComponent | null
  /** Optional override for unit tests; defaults to Host `cordisx/ui` primitives. */
  readonly uiPrimitives?: SettingsHostUiPrimitives
}

export function ConversationsSettingsPage({
  t,
  documents,
  registry,
  hasHostHeaderActions,
  headerBridge,
  schemaFormComponent,
  uiPrimitives,
}: ConversationsSettingsPageProps) {
  const locale: ComposerStatusBarLocale = resolveStatusLocale(t)
  const registeredItems = useComposerStatusRegistry(registry)
  const uiPrefs = useConversationsUiPreferences()
  const uiPrefsRef = useRef(uiPrefs)
  uiPrefsRef.current = uiPrefs

  const layered = useLayeredConversationsPrefs()
  const layeredRef = useRef(layered)
  layeredRef.current = layered
  const [resettingPlatform, setResettingPlatform] = useState(false)
  const resettingPlatformRef = useRef(false)
  const [steerShortcutConflict, setSteerShortcutConflict] = useState(false)
  const [queueShortcutConflict, setQueueShortcutConflict] = useState(false)

  const [layout, setLayout] = useState<ComposerStatusLayoutState>(() => readPersistedStatusLayout())
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  useEffect(() => {
    const unsubscribe = subscribeComposerStatusLayout(next => {
      layoutRef.current = next
      setLayout(next)
    })
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.includes('composer-status-layout')) {
        const latest = readPersistedStatusLayout()
        layoutRef.current = latest
        setLayout(latest)
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    }
  }, [])

  const updateLayout = useCallback((
    updater: (current: ComposerStatusLayoutState) => ComposerStatusLayoutState,
    layeredPatch?: Partial<ConversationsLayeredValues>,
  ) => {
    const next = updater(layoutRef.current)
    layoutRef.current = next
    setLayout(next)
    writePersistedStatusLayout(next)
    broadcastComposerStatusLayout(next)
    if (layeredRef.current.synced && layeredPatch) {
      void saveLayeredConversationsPrefs(layeredPatch)
    }
  }, [])

  const [orgState, setOrgState] = useState<OrganizationState>(() => emptyOrganizationState())
  const orgStateRef = useRef(orgState)
  orgStateRef.current = orgState
  const [orgStatus, setOrgStatus] = useState<'loading' | 'ready' | 'unavailable'>(() =>
    documents ? 'loading' : 'unavailable'
  )
  const orgStoreRef = useRef<OrganizationStore | undefined>(undefined)

  useEffect(() => {
    if (!documents) {
      setOrgStatus('unavailable')
      return
    }
    let active = true
    let unsubscribeRemote: (() => void) | undefined
    setOrgStatus('loading')
    void OrganizationStore.open(documents)
      .then(store => {
        if (!active) return
        orgStoreRef.current = store
        const hydrated = layeredRef.current.synced
          ? {
            ...store.state,
            groupMode: layeredRef.current.effective.groupMode,
            defaultCollapsed: layeredRef.current.effective.defaultCollapsed,
            listCollapsed: layeredRef.current.effective.listCollapsed,
          }
          : store.state
        orgStateRef.current = hydrated
        setOrgState(hydrated)
        setOrgStatus(store.readOnly ? 'unavailable' : 'ready')
        unsubscribeRemote = store.subscribeRemote(next => {
          if (active) {
            orgStateRef.current = next
            setOrgState(next)
          }
        })
      })
      .catch(() => {
        if (active) setOrgStatus('unavailable')
      })
    return () => {
      active = false
      unsubscribeRemote?.()
      orgStoreRef.current = undefined
    }
  }, [documents])

  useEffect(() => {
    if (!layered.synced) return
    setOrgState(current => {
      if (
        current.groupMode === layered.effective.groupMode
        && (current.defaultCollapsed === true) === layered.effective.defaultCollapsed
        && current.listCollapsed === layered.effective.listCollapsed
      ) {
        return current
      }
      const next: OrganizationState = {
        ...current,
        groupMode: layered.effective.groupMode,
        ...(layered.effective.defaultCollapsed ? { defaultCollapsed: true } : { defaultCollapsed: false }),
        listCollapsed: layered.effective.listCollapsed,
      }
      orgStateRef.current = next
      return next
    })
  }, [layered.effective.defaultCollapsed, layered.effective.groupMode, layered.effective.listCollapsed, layered.synced])

  const mutateOrg = useCallback((
    edit: (current: OrganizationState) => OrganizationState,
    layeredPatch?: Partial<ConversationsLayeredValues>,
  ) => {
    const store = orgStoreRef.current
    const canPersistOrg = Boolean(store && !store.readOnly)
    if (!canPersistOrg && !layeredRef.current.synced) return
    setOrgState(current => {
      const next = edit(current)
      orgStateRef.current = next
      return next
    })
    if (layeredRef.current.synced && layeredPatch) {
      void saveLayeredConversationsPrefs(layeredPatch)
    }
    if (canPersistOrg && store) {
      void store.mutate(edit)
        .then(saved => {
          if (orgStoreRef.current === store) {
            orgStateRef.current = saved
            setOrgState(saved)
          }
        })
        .catch(() => {
          if (orgStoreRef.current === store) {
            orgStateRef.current = store.state
            setOrgState(store.state)
          }
        })
    }
  }, [])

  const dockItems = useMemo<readonly SettingsDockItem[]>(() => {
    const list: SettingsDockItem[] = []
    const seen = new Set<string>()
    for (const item of registeredItems) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      list.push({
        id: item.id,
        label: resolveStatusBarItemLabel(item, locale),
        defaultZone: normalizeStatusZone(item.defaultZone) ?? 'top-left',
        defaultOrder: item.defaultOrder ?? 100,
        isExtension: !BUILTIN_REGISTERED_IDS.has(item.id),
      })
    }
    for (const local of BUILTIN_LOCAL_ITEMS) {
      if (seen.has(local.id)) continue
      seen.add(local.id)
      list.push({
        id: local.id,
        label: t(local.labelKey),
        defaultZone: local.defaultZone,
        defaultOrder: local.defaultOrder,
        isExtension: false,
      })
    }
    return list
  }, [registeredItems, locale, t])

  const descriptors = useMemo<readonly ComposerStatusItemDescriptor[]>(
    () =>
      dockItems.map(item => ({
        id: item.id,
        defaultZone: item.defaultZone,
        defaultOrder: item.defaultOrder,
      })),
    [dockItems],
  )

  const reconciled = useMemo(
    () => reconcileStatusLayout(descriptors, layout),
    [descriptors, layout],
  )

  const orgDisabled = orgStatus !== 'ready' && !layered.synced
  const activeLocked = layered.synced ? layered.locked : undefined
  const dockLayoutLocked = layered.synced && layered.locked.statusDockLayout
  const showResetPlatformDefaults = hasUserLayeredOverrides(layered)

  const DeclarativeSchemaForm = useMemo<DeclarativeSchemaFormComponent | undefined>(() => {
    if (schemaFormComponent === null) return undefined
    if (schemaFormComponent !== undefined) {
      return schemaFormComponent.supportsDeclarativeFields === true ? schemaFormComponent : undefined
    }
    return resolveDeclarativeSchemaForm()
  }, [schemaFormComponent])

  const schemaFields = useMemo(
    () => buildConversationsSettingsFields(t, orgDisabled, activeLocked),
    [t, orgDisabled, activeLocked],
  )

  const schemaValue = useMemo(
    () =>
      buildConversationsSettingsValue(
        layout,
        orgState,
        uiPrefs.showSessionTimeline,
        uiPrefs.showRightDockHideButton,
        uiPrefs.defaultCloneDir,
        uiPrefs.runningSubmitDefault,
        uiPrefs.steerShortcut,
        uiPrefs.queueShortcut,
        uiPrefs.autoCollapseOffline,
      ),
    [
      layout,
      orgState,
      uiPrefs.showSessionTimeline,
      uiPrefs.showRightDockHideButton,
      uiPrefs.defaultCloneDir,
      uiPrefs.runningSubmitDefault,
      uiPrefs.steerShortcut,
      uiPrefs.queueShortcut,
      uiPrefs.autoCollapseOffline,
    ],
  )

  const handleResetPlatformDefaults = useCallback(async () => {
    if (resettingPlatformRef.current) return
    resettingPlatformRef.current = true
    setResettingPlatform(true)
    try {
      const updated = await resetAllLayeredConversationsOverrides()
      const store = orgStoreRef.current
      if (updated.synced && store && !store.readOnly) {
        void store.mutate(cur => {
          let next = setGroupMode(cur, updated.effective.groupMode)
          next = setAllSectionsCollapsed(next, [], updated.effective.defaultCollapsed)
          next = setListCollapsed(next, updated.effective.listCollapsed)
          return next
        }).catch(() => {})
      }
    } finally {
      resettingPlatformRef.current = false
      setResettingPlatform(false)
    }
  }, [])

  useEffect(() => {
    if (!headerBridge) return
    return headerBridge.bind(handleResetPlatformDefaults)
  }, [headerBridge, handleResetPlatformDefaults])

  useEffect(() => {
    headerBridge?.setCanReset(showResetPlatformDefaults)
  }, [headerBridge, showResetPlatformDefaults])

  const handleSchemaFormChange = useCallback((snapshot: SchemaFormSnapshotV1) => {
    const next = snapshot.value
    const locked = layeredRef.current.synced ? layeredRef.current.locked : undefined
    const nextTopCollapsed = typeof next.defaultTopCollapsed === 'boolean' && !locked?.defaultTopCollapsed
      ? next.defaultTopCollapsed
      : Boolean(layoutRef.current.defaultTopCollapsed)
    const nextBottomCollapsed = typeof next.defaultBottomCollapsed === 'boolean' && !locked?.defaultBottomCollapsed
      ? next.defaultBottomCollapsed
      : Boolean(layoutRef.current.defaultBottomCollapsed)

    if (
      nextTopCollapsed !== Boolean(layoutRef.current.defaultTopCollapsed)
      || nextBottomCollapsed !== Boolean(layoutRef.current.defaultBottomCollapsed)
    ) {
      const dockPatch: Partial<ConversationsLayeredValues> = {
        ...(nextTopCollapsed !== Boolean(layoutRef.current.defaultTopCollapsed)
          ? { defaultTopCollapsed: nextTopCollapsed }
          : {}),
        ...(nextBottomCollapsed !== Boolean(layoutRef.current.defaultBottomCollapsed)
          ? { defaultBottomCollapsed: nextBottomCollapsed }
          : {}),
      }
      updateLayout(cur => {
        let updated = cur
        if (nextTopCollapsed !== Boolean(updated.defaultTopCollapsed)) {
          updated = setDefaultTopBarCollapsed(updated, nextTopCollapsed)
        }
        if (nextBottomCollapsed !== Boolean(updated.defaultBottomCollapsed)) {
          updated = setDefaultBottomSubcardCollapsed(updated, nextBottomCollapsed)
        }
        return updated
      }, dockPatch)
    }

    if (!orgDisabled) {
      const nextGroupMode = isGroupMode(next.groupMode) && !locked?.groupMode
        ? next.groupMode
        : orgStateRef.current.groupMode
      const nextDefaultCollapsed = typeof next.defaultCollapsed === 'boolean' && !locked?.defaultCollapsed
        ? next.defaultCollapsed
        : orgStateRef.current.defaultCollapsed === true
      const nextListCollapsed = typeof next.listCollapsed === 'boolean' && !locked?.listCollapsed
        ? next.listCollapsed
        : orgStateRef.current.listCollapsed

      if (
        nextGroupMode !== orgStateRef.current.groupMode
        || nextDefaultCollapsed !== (orgStateRef.current.defaultCollapsed === true)
        || nextListCollapsed !== orgStateRef.current.listCollapsed
      ) {
        const orgPatch: Partial<ConversationsLayeredValues> = {
          ...(nextGroupMode !== orgStateRef.current.groupMode ? { groupMode: nextGroupMode } : {}),
          ...(nextDefaultCollapsed !== (orgStateRef.current.defaultCollapsed === true)
            ? { defaultCollapsed: nextDefaultCollapsed }
            : {}),
          ...(nextListCollapsed !== orgStateRef.current.listCollapsed ? { listCollapsed: nextListCollapsed } : {}),
        }
        mutateOrg(cur => {
          let updated = cur
          if (nextGroupMode !== updated.groupMode) {
            updated = setGroupMode(updated, nextGroupMode)
          }
          if (nextDefaultCollapsed !== (updated.defaultCollapsed === true)) {
            updated = setAllSectionsCollapsed(updated, [], nextDefaultCollapsed)
          }
          if (nextListCollapsed !== updated.listCollapsed) {
            updated = setListCollapsed(updated, nextListCollapsed)
          }
          return updated
        }, orgPatch)
      }
    }

    const nextAutoCollapseOffline = typeof next.autoCollapseOffline === 'boolean' && !locked?.autoCollapseOffline
      ? next.autoCollapseOffline
      : uiPrefsRef.current.autoCollapseOffline
    const nextShowTimeline = typeof next.showSessionTimeline === 'boolean' && !locked?.showSessionTimeline
      ? next.showSessionTimeline
      : uiPrefsRef.current.showSessionTimeline
    const nextShowHideBtn = typeof next.showRightDockHideButton === 'boolean' && !locked?.showRightDockHideButton
      ? next.showRightDockHideButton
      : uiPrefsRef.current.showRightDockHideButton
    const rawCloneDir = typeof next.defaultCloneDir === 'string' && !locked?.defaultCloneDir
      ? next.defaultCloneDir.trim()
      : uiPrefsRef.current.defaultCloneDir
    const nextCloneDir = isValidCloneDirInput(rawCloneDir) ? rawCloneDir : uiPrefsRef.current.defaultCloneDir
    const nextRunningSubmitDefault = (next.runningSubmitDefault === 'steer' || next.runningSubmitDefault === 'queue')
        && !locked?.runningSubmitDefault
      ? normalizeRunningSubmitBehavior(next.runningSubmitDefault)
      : uiPrefsRef.current.runningSubmitDefault
    const candidateSteerShortcut = typeof next.steerShortcut === 'string' && !locked?.steerShortcut
      ? normalizeShortcutBinding(next.steerShortcut, uiPrefsRef.current.steerShortcut)
      : uiPrefsRef.current.steerShortcut
    const candidateQueueShortcut = typeof next.queueShortcut === 'string' && !locked?.queueShortcut
      ? normalizeShortcutBinding(next.queueShortcut, uiPrefsRef.current.queueShortcut)
      : uiPrefsRef.current.queueShortcut
    const shortcutConflict = hasSubmitShortcutConflict(candidateSteerShortcut, candidateQueueShortcut)
    const nextSteerShortcut = shortcutConflict ? uiPrefsRef.current.steerShortcut : candidateSteerShortcut
    const nextQueueShortcut = shortcutConflict ? uiPrefsRef.current.queueShortcut : candidateQueueShortcut

    let updatedUi = uiPrefsRef.current
    const autoCollapseOfflineChanged = nextAutoCollapseOffline !== updatedUi.autoCollapseOffline
    const timelineChanged = nextShowTimeline !== updatedUi.showSessionTimeline
    const hideBtnChanged = nextShowHideBtn !== updatedUi.showRightDockHideButton
    const cloneDirChanged = nextCloneDir !== updatedUi.defaultCloneDir
    const runningSubmitChanged = nextRunningSubmitDefault !== updatedUi.runningSubmitDefault
    const steerShortcutChanged = nextSteerShortcut !== updatedUi.steerShortcut
    const queueShortcutChanged = nextQueueShortcut !== updatedUi.queueShortcut
    if (autoCollapseOfflineChanged) {
      updatedUi = setAutoCollapseOffline(updatedUi, nextAutoCollapseOffline)
    }
    if (timelineChanged) {
      updatedUi = setShowSessionTimeline(updatedUi, nextShowTimeline)
    }
    if (hideBtnChanged) {
      updatedUi = setShowRightDockHideButton(updatedUi, nextShowHideBtn)
    }
    if (cloneDirChanged) {
      updatedUi = setDefaultCloneDir(updatedUi, nextCloneDir)
    }
    if (runningSubmitChanged) {
      updatedUi = setRunningSubmitDefault(updatedUi, nextRunningSubmitDefault)
    }
    if (steerShortcutChanged) {
      updatedUi = setSteerShortcut(updatedUi, nextSteerShortcut)
    }
    if (queueShortcutChanged) {
      updatedUi = setQueueShortcut(updatedUi, nextQueueShortcut)
    }
    if (updatedUi !== uiPrefsRef.current) {
      writeConversationsUiPreferences(updatedUi)
      if (
        layeredRef.current.synced
        && (autoCollapseOfflineChanged || timelineChanged || hideBtnChanged || cloneDirChanged || runningSubmitChanged
          || steerShortcutChanged || queueShortcutChanged)
      ) {
        const layeredUiPatch: Partial<ConversationsLayeredValues> = {
          ...(autoCollapseOfflineChanged ? { autoCollapseOffline: nextAutoCollapseOffline } : {}),
          ...(timelineChanged ? { showSessionTimeline: nextShowTimeline } : {}),
          ...(hideBtnChanged ? { showRightDockHideButton: nextShowHideBtn } : {}),
          ...(cloneDirChanged ? { defaultCloneDir: nextCloneDir } : {}),
          ...(runningSubmitChanged ? { runningSubmitDefault: nextRunningSubmitDefault } : {}),
          ...(steerShortcutChanged ? { steerShortcut: nextSteerShortcut } : {}),
          ...(queueShortcutChanged ? { queueShortcut: nextQueueShortcut } : {}),
        }
        void saveLayeredConversationsPrefs(layeredUiPatch)
      }
    }
  }, [mutateOrg, orgDisabled, updateLayout])

  const schemaMode = DeclarativeSchemaForm ? 'host' : 'fallback'
  const HostButton = resolveSettingsHostUiComponent<ButtonProps>(uiPrimitives?.Button, 'Button')
  const HostSelect = resolveSettingsHostUiComponent<SelectProps>(uiPrimitives?.Select, 'Select')
  const HostStatusBadge = resolveSettingsHostUiComponent<StatusBadgeProps>(uiPrimitives?.StatusBadge, 'StatusBadge')
  const HostEmptyState = resolveSettingsHostUiComponent<EmptyStateProps>(uiPrimitives?.EmptyState, 'EmptyState')

  const zoneSelectOptions = useMemo<readonly SelectOption[]>(
    () =>
      COMPOSER_STATUS_ZONES.map(zone => ({
        value: zone,
        label: zoneLabel(zone, t),
      })),
    [t],
  )

  const resetPlatformTooltip = t('settings.layered.reset.platform.tooltip')
  const resetPlatformAction = !hasHostHeaderActions && showResetPlatformDefaults
    ? HostButton
      ? (
        <HostButton
          variant='ghost'
          data-testid='reset-platform-defaults-btn'
          disabled={resettingPlatform}
          aria-label={resetPlatformTooltip}
          title={resetPlatformTooltip}
          onClick={() => void handleResetPlatformDefaults()}
        >
          {t('settings.layered.reset.platform')}
        </HostButton>
      )
      : (
        <button
          type='button'
          className='cx-settings-reset-btn'
          data-testid='reset-platform-defaults-btn'
          disabled={resettingPlatform}
          aria-label={resetPlatformTooltip}
          title={resetPlatformTooltip}
          onClick={() => void handleResetPlatformDefaults()}
        >
          {t('settings.layered.reset.platform')}
        </button>
      )
    : undefined

  const schemaFieldErrors = useMemo<Readonly<Record<string, string>> | undefined>(() => {
    const persistedConflict = hasSubmitShortcutConflict(uiPrefs.steerShortcut, uiPrefs.queueShortcut)
    const msg = t('settings.submit.shortcut.conflict')
    const errors: Record<string, string> = {}
    if (steerShortcutConflict || persistedConflict) errors.steerShortcut = msg
    if (queueShortcutConflict || persistedConflict) errors.queueShortcut = msg
    return Object.keys(errors).length > 0 ? errors : undefined
  }, [queueShortcutConflict, steerShortcutConflict, t, uiPrefs.queueShortcut, uiPrefs.steerShortcut])

  const schemaFieldControls = useMemo<
    Readonly<Record<string, (context: SchemaFormCustomControlContextV1) => ReactNode>>
  >(() => ({
    steerShortcut: ({ value, disabled, onChange }) => (
      <ComposerShortcutRecorder
        t={t}
        value={typeof value === 'string' ? value : uiPrefs.steerShortcut}
        defaultValue={DEFAULT_STEER_SHORTCUT}
        otherShortcut={uiPrefs.queueShortcut}
        disabled={disabled}
        label={t('settings.submit.shortcut.steer')}
        testId='shortcut-recorder-steer'
        ButtonComponent={HostButton}
        onChange={next => onChange(next)}
        onConflictChange={setSteerShortcutConflict}
      />
    ),
    queueShortcut: ({ value, disabled, onChange }) => (
      <ComposerShortcutRecorder
        t={t}
        value={typeof value === 'string' ? value : uiPrefs.queueShortcut}
        defaultValue={DEFAULT_QUEUE_SHORTCUT}
        otherShortcut={uiPrefs.steerShortcut}
        disabled={disabled}
        label={t('settings.submit.shortcut.queue')}
        testId='shortcut-recorder-queue'
        ButtonComponent={HostButton}
        onChange={next => onChange(next)}
        onConflictChange={setQueueShortcutConflict}
      />
    ),
  }), [HostButton, t, uiPrefs.queueShortcut, uiPrefs.steerShortcut])

  return (
    <div
      className='cx-settings-page cxr-settings-column'
      data-testid='conversations-settings-page'
      data-schema-form-mode={schemaMode}
      data-layered-synced={layered.synced ? 'true' : 'false'}
    >
      {DeclarativeSchemaForm
        ? (
          <DeclarativeSchemaForm
            identity='conversations-settings'
            fields={schemaFields}
            value={schemaValue}
            locale={locale}
            hideFooter
            {...(resetPlatformAction ? { renderGroupHeaderActions: { 'dock-defaults': resetPlatformAction } } : {})}
            {...(schemaFieldErrors ? { fieldErrors: schemaFieldErrors } : {})}
            renderFieldControls={schemaFieldControls}
            onChange={handleSchemaFormChange}
          />
        )
        : (
          <LegacyConversationsSettingsForm
            t={t}
            layout={layout}
            orgState={orgState}
            orgDisabled={orgDisabled}
            locked={activeLocked}
            showSessionTimeline={uiPrefs.showSessionTimeline}
            showRightDockHideButton={uiPrefs.showRightDockHideButton}
            autoCollapseOffline={uiPrefs.autoCollapseOffline}
            defaultCloneDir={uiPrefs.defaultCloneDir}
            runningSubmitDefault={uiPrefs.runningSubmitDefault}
            steerShortcut={uiPrefs.steerShortcut}
            queueShortcut={uiPrefs.queueShortcut}
            topHeaderAction={resetPlatformAction}
            onToggleDefaultTop={next => {
              if (activeLocked?.defaultTopCollapsed) return
              updateLayout(cur => setDefaultTopBarCollapsed(cur, next), { defaultTopCollapsed: next })
            }}
            onToggleDefaultBottom={next => {
              if (activeLocked?.defaultBottomCollapsed) return
              updateLayout(cur => setDefaultBottomSubcardCollapsed(cur, next), { defaultBottomCollapsed: next })
            }}
            onSelectGroupMode={mode => {
              if (activeLocked?.groupMode) return
              mutateOrg(cur => setGroupMode(cur, mode), { groupMode: mode })
            }}
            onToggleDefaultGroupsCollapsed={next => {
              if (activeLocked?.defaultCollapsed) return
              mutateOrg(cur => setAllSectionsCollapsed(cur, [], next), { defaultCollapsed: next })
            }}
            onToggleListCollapsed={next => {
              if (activeLocked?.listCollapsed) return
              mutateOrg(cur => setListCollapsed(cur, next), { listCollapsed: next })
            }}
            onToggleAutoCollapseOffline={next => {
              if (activeLocked?.autoCollapseOffline) return
              writeConversationsUiPreferences(setAutoCollapseOffline(uiPrefsRef.current, next))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ autoCollapseOffline: next })
              }
            }}
            onToggleTimeline={next => {
              if (activeLocked?.showSessionTimeline) return
              writeConversationsUiPreferences(setShowSessionTimeline(uiPrefsRef.current, next))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ showSessionTimeline: next })
              }
            }}
            onToggleRightDockHideButton={next => {
              if (activeLocked?.showRightDockHideButton) return
              writeConversationsUiPreferences(setShowRightDockHideButton(uiPrefsRef.current, next))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ showRightDockHideButton: next })
              }
            }}
            onChangeDefaultCloneDir={next => {
              if (activeLocked?.defaultCloneDir || !isValidCloneDirInput(next)) return
              const trimmed = next.trim()
              writeConversationsUiPreferences(setDefaultCloneDir(uiPrefsRef.current, trimmed))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ defaultCloneDir: trimmed })
              }
            }}
            onChangeRunningSubmitDefault={next => {
              if (activeLocked?.runningSubmitDefault) return
              writeConversationsUiPreferences(setRunningSubmitDefault(uiPrefsRef.current, next))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ runningSubmitDefault: next })
              }
            }}
            onChangeSteerShortcut={next => {
              if (activeLocked?.steerShortcut) return
              const normalized = normalizeShortcutBinding(next, uiPrefsRef.current.steerShortcut)
              if (hasSubmitShortcutConflict(normalized, uiPrefsRef.current.queueShortcut)) return
              writeConversationsUiPreferences(setSteerShortcut(uiPrefsRef.current, normalized))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ steerShortcut: normalized })
              }
            }}
            onChangeQueueShortcut={next => {
              if (activeLocked?.queueShortcut) return
              const normalized = normalizeShortcutBinding(next, uiPrefsRef.current.queueShortcut)
              if (hasSubmitShortcutConflict(uiPrefsRef.current.steerShortcut, normalized)) return
              writeConversationsUiPreferences(setQueueShortcut(uiPrefsRef.current, normalized))
              if (layeredRef.current.synced) {
                void saveLayeredConversationsPrefs({ queueShortcut: normalized })
              }
            }}
          />
        )}

      {orgStatus === 'unavailable' && !layered.synced && (
        <p className='cx-settings-note' role='note' data-testid='conversations-org-unavailable-note'>
          {t('settings.layout.org.unavailable')}
        </p>
      )}

      <section
        className='cx-settings-section'
        aria-labelledby='cx-settings-dock-items-heading'
        data-dock-layout-locked={dockLayoutLocked ? 'true' : undefined}
      >
        <header className='cx-settings-section-heading'>
          <div>
            <div className='cx-settings-row-title-line'>
              <h3 id='cx-settings-dock-items-heading' className='cx-settings-section-title'>
                {t('settings.dock.items.title')}
              </h3>
              {dockLayoutLocked && (
                HostStatusBadge
                  ? (
                    <HostStatusBadge tone='warning' data-locked-badge='true'>
                      {t('settings.layered.locked.badge')}
                    </HostStatusBadge>
                  )
                  : (
                    <span className='cx-settings-badge cx-settings-badge--locked' data-locked-badge='true'>
                      {t('settings.layered.locked.badge')}
                    </span>
                  )
              )}
            </div>
            <p className='cx-settings-section-desc'>{t('settings.dock.items.description')}</p>
          </div>
          {(() => {
            const onResetDock = () => {
              if (dockLayoutLocked) return
              const next = resetStatusLayout()
              updateLayout(() => next, {
                statusDockLayout: extractStatusDockLayoutPref(next),
                ...(!activeLocked?.defaultTopCollapsed ? { defaultTopCollapsed: false } : {}),
                ...(!activeLocked?.defaultBottomCollapsed ? { defaultBottomCollapsed: false } : {}),
              })
            }
            return HostButton
              ? (
                <HostButton
                  variant='secondary'
                  data-testid='reset-dock-layout-btn'
                  disabled={dockLayoutLocked}
                  onClick={onResetDock}
                >
                  {t('settings.dock.items.reset')}
                </HostButton>
              )
              : (
                <button
                  type='button'
                  className='cx-settings-reset-btn'
                  data-testid='reset-dock-layout-btn'
                  disabled={dockLayoutLocked}
                  onClick={onResetDock}
                >
                  {t('settings.dock.items.reset')}
                </button>
              )
          })()}
        </header>

        {dockItems.length === 0
          ? HostEmptyState
            ? <HostEmptyState title={t('settings.dock.items.empty')} />
            : <p className='cx-settings-note'>{t('settings.dock.items.empty')}</p>
          : (
            <div className='cx-settings-grid' data-testid='dock-items-list'>
              {dockItems.map(item => {
                const activeZone = reconciled.zoneById.get(item.id) ?? item.defaultZone
                const visible = !reconciled.hiddenSet.has(item.id)
                const zoneAriaLabel = `${item.label} · ${t('settings.dock.items.zone.label')}`
                const handleZoneChange = (next: string) => {
                  if (dockLayoutLocked) return
                  const normalized = normalizeStatusZone(next)
                  if (normalized) {
                    const updated = moveStatusItem(descriptors, layoutRef.current, item.id, normalized)
                    updateLayout(() => updated, {
                      statusDockLayout: extractStatusDockLayoutPref(updated),
                    })
                  }
                }
                return (
                  <div
                    key={item.id}
                    className='cx-settings-row'
                    data-status-setting-id={item.id}
                    data-status-setting-zone={activeZone}
                    data-status-setting-visible={visible ? 'true' : 'false'}
                    data-disabled={dockLayoutLocked ? 'true' : undefined}
                  >
                    <div className='cx-settings-row-info'>
                      <div className='cx-settings-row-title-line'>
                        <span className='cx-settings-row-title'>{item.label}</span>
                        {item.isExtension && (
                          HostStatusBadge
                            ? (
                              <HostStatusBadge tone='info'>
                                {t('settings.dock.items.extension.badge')}
                              </HostStatusBadge>
                            )
                            : (
                              <span className='cx-settings-badge'>
                                {t('settings.dock.items.extension.badge')}
                              </span>
                            )
                        )}
                      </div>
                    </div>

                    <div className='cx-settings-row-controls'>
                      {HostSelect
                        ? (
                          <HostSelect
                            className='cx-settings-zone-select'
                            density='compact'
                            disabled={dockLayoutLocked}
                            aria-label={zoneAriaLabel}
                            value={activeZone}
                            options={zoneSelectOptions}
                            onChange={handleZoneChange}
                          />
                        )
                        : (
                          <div
                            className='cx-settings-zone-group'
                            role='group'
                            aria-label={zoneAriaLabel}
                          >
                            {COMPOSER_STATUS_ZONES.map(zone => (
                              <button
                                key={zone}
                                type='button'
                                className='cx-settings-zone-btn'
                                disabled={dockLayoutLocked}
                                aria-pressed={activeZone === zone}
                                data-zone-option={zone}
                                onClick={() => handleZoneChange(zone)}
                              >
                                {zoneLabel(zone, t)}
                              </button>
                            ))}
                          </div>
                        )}

                      <ToggleSwitch
                        checked={visible}
                        disabled={dockLayoutLocked}
                        label={`${t('settings.dock.items.visible.label')}: ${item.label}`}
                        testId={`toggle-dock-item-${item.id}`}
                        onChange={next => {
                          if (dockLayoutLocked) return
                          const updated = toggleStatusItemVisibility(layoutRef.current, item.id, next)
                          updateLayout(() => updated, {
                            statusDockLayout: extractStatusDockLayoutPref(updated),
                          })
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
      </section>
    </div>
  )
}
