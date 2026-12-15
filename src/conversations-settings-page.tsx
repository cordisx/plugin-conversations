import type { Context } from '@deepseek-ai/cordis'
import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { ButtonProps, EmptyStateProps, SelectOption, SelectProps, StatusBadgeProps } from 'cordisx/ui'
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
  setShowSessionTimeline,
  useConversationsUiPreferences,
  writeConversationsUiPreferences,
} from './conversations-ui-preferences.js'
import {
  type DeclarativeSchemaFormComponent,
  resolveDeclarativeSchemaForm,
  resolveSettingsHostUiComponent,
  type SchemaFormFieldGroupV1,
  type SchemaFormFieldV1,
  type SchemaFormSnapshotV1,
  type SettingsHostUiPrimitives,
} from './host-schema-form.js'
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

const GROUP_MODE_OPTIONS: readonly {
  readonly mode: GroupMode
  readonly labelKey:
    | 'group.mode.custom'
    | 'group.mode.project'
    | 'group.mode.model'
    | 'group.mode.runtime'
    | 'group.mode.tag'
}[] = [
  { mode: 'custom', labelKey: 'group.mode.custom' },
  { mode: 'project', labelKey: 'group.mode.project' },
  { mode: 'model', labelKey: 'group.mode.model' },
  { mode: 'runtime', labelKey: 'group.mode.runtime' },
  { mode: 'tag', labelKey: 'group.mode.tag' },
]

const VALID_GROUP_MODES = new Set<string>(GROUP_MODE_OPTIONS.map(option => option.mode))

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

export function buildConversationsSettingsFields(t: Copy, orgDisabled: boolean): readonly SchemaFormFieldV1[] {
  const dockDefaultsGroup: SchemaFormFieldGroupV1 = {
    id: 'dock-defaults',
    title: t('settings.dock.defaults.title'),
    description: t('settings.dock.defaults.description'),
    icon: 'host:settings',
  }
  const layoutGroup: SchemaFormFieldGroupV1 = {
    id: 'conversation-layout',
    title: t('settings.layout.title'),
    description: t('settings.layout.description'),
    icon: 'host:palette',
  }

  return [
    {
      key: 'defaultTopCollapsed',
      type: 'boolean',
      label: t('settings.dock.default.top.collapsed'),
      description: t('settings.dock.default.top.collapsed.desc'),
      defaultValue: false,
      group: dockDefaultsGroup,
    },
    {
      key: 'defaultBottomCollapsed',
      type: 'boolean',
      label: t('settings.dock.default.bottom.collapsed'),
      description: t('settings.dock.default.bottom.collapsed.desc'),
      defaultValue: false,
      group: dockDefaultsGroup,
    },
    {
      key: 'groupMode',
      type: 'enum',
      label: t('settings.layout.group.mode'),
      description: t('settings.layout.group.mode.desc'),
      defaultValue: 'custom',
      disabled: orgDisabled,
      options: GROUP_MODE_OPTIONS.map(option => ({
        value: option.mode,
        label: t(option.labelKey),
      })),
      group: layoutGroup,
    },
    {
      key: 'defaultCollapsed',
      type: 'boolean',
      label: t('settings.layout.groups.collapsed'),
      description: t('settings.layout.groups.collapsed.desc'),
      defaultValue: false,
      disabled: orgDisabled,
      group: layoutGroup,
    },
    {
      key: 'listCollapsed',
      type: 'boolean',
      label: t('settings.layout.list.collapsed'),
      description: t('settings.layout.list.collapsed.desc'),
      defaultValue: false,
      disabled: orgDisabled,
      group: layoutGroup,
    },
    {
      key: 'showSessionTimeline',
      type: 'boolean',
      label: t('settings.layout.timeline.show'),
      description: t('settings.layout.timeline.show.desc'),
      defaultValue: true,
      group: layoutGroup,
    },
  ]
}

export function buildConversationsSettingsValue(
  layout: ComposerStatusLayoutState,
  orgState: OrganizationState,
  showSessionTimeline: boolean,
): Readonly<Record<string, unknown>> {
  return {
    defaultTopCollapsed: Boolean(layout.defaultTopCollapsed),
    defaultBottomCollapsed: Boolean(layout.defaultBottomCollapsed),
    groupMode: orgState.groupMode,
    defaultCollapsed: orgState.defaultCollapsed === true,
    listCollapsed: orgState.listCollapsed,
    showSessionTimeline,
  }
}

function ToggleSwitch({
  checked,
  disabled = false,
  label,
  testId,
  onChange,
}: {
  readonly checked: boolean
  readonly disabled?: boolean
  readonly label: string
  readonly testId?: string
  readonly onChange: (next: boolean) => void
}) {
  return (
    <button
      type='button'
      role='switch'
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      className='cx-settings-switch'
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className='cx-settings-switch-thumb' aria-hidden='true' />
    </button>
  )
}

function LegacyConversationsSettingsForm({
  t,
  layout,
  orgState,
  orgDisabled,
  showSessionTimeline,
  onToggleDefaultTop,
  onToggleDefaultBottom,
  onSelectGroupMode,
  onToggleDefaultGroupsCollapsed,
  onToggleListCollapsed,
  onToggleTimeline,
}: {
  readonly t: Copy
  readonly layout: ComposerStatusLayoutState
  readonly orgState: OrganizationState
  readonly orgDisabled: boolean
  readonly showSessionTimeline: boolean
  readonly onToggleDefaultTop: (next: boolean) => void
  readonly onToggleDefaultBottom: (next: boolean) => void
  readonly onSelectGroupMode: (mode: GroupMode) => void
  readonly onToggleDefaultGroupsCollapsed: (next: boolean) => void
  readonly onToggleListCollapsed: (next: boolean) => void
  readonly onToggleTimeline: (next: boolean) => void
}) {
  return (
    <>
      <section className='cx-settings-section' aria-labelledby='cx-settings-dock-defaults-heading'>
        <header className='cx-settings-section-heading'>
          <div>
            <h3 id='cx-settings-dock-defaults-heading' className='cx-settings-section-title'>
              {t('settings.dock.defaults.title')}
            </h3>
            <p className='cx-settings-section-desc'>{t('settings.dock.defaults.description')}</p>
          </div>
        </header>

        <div className='cx-settings-grid'>
          <div className='cx-settings-row'>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.dock.default.top.collapsed')}</span>
              <span className='cx-settings-row-desc'>{t('settings.dock.default.top.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={Boolean(layout.defaultTopCollapsed)}
              label={t('settings.dock.default.top.collapsed')}
              testId='toggle-default-top-collapsed'
              onChange={onToggleDefaultTop}
            />
          </div>

          <div className='cx-settings-row'>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.dock.default.bottom.collapsed')}</span>
              <span className='cx-settings-row-desc'>{t('settings.dock.default.bottom.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={Boolean(layout.defaultBottomCollapsed)}
              label={t('settings.dock.default.bottom.collapsed')}
              testId='toggle-default-bottom-collapsed'
              onChange={onToggleDefaultBottom}
            />
          </div>
        </div>
      </section>

      <section className='cx-settings-section' aria-labelledby='cx-settings-layout-heading'>
        <header className='cx-settings-section-heading'>
          <div>
            <h3 id='cx-settings-layout-heading' className='cx-settings-section-title'>
              {t('settings.layout.title')}
            </h3>
            <p className='cx-settings-section-desc'>{t('settings.layout.description')}</p>
          </div>
        </header>

        <div className='cx-settings-grid'>
          <div className='cx-settings-row' data-disabled={orgDisabled ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.layout.group.mode')}</span>
              <span className='cx-settings-row-desc'>{t('settings.layout.group.mode.desc')}</span>
            </div>
            <div
              className='cx-settings-segmented'
              role='group'
              aria-label={t('settings.layout.group.mode')}
            >
              {GROUP_MODE_OPTIONS.map(option => (
                <button
                  key={option.mode}
                  type='button'
                  className='cx-settings-seg-btn'
                  disabled={orgDisabled}
                  aria-pressed={orgState.groupMode === option.mode}
                  data-group-mode={option.mode}
                  onClick={() => onSelectGroupMode(option.mode)}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className='cx-settings-row' data-disabled={orgDisabled ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.layout.groups.collapsed')}</span>
              <span className='cx-settings-row-desc'>{t('settings.layout.groups.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={orgState.defaultCollapsed === true}
              disabled={orgDisabled}
              label={t('settings.layout.groups.collapsed')}
              testId='toggle-default-groups-collapsed'
              onChange={onToggleDefaultGroupsCollapsed}
            />
          </div>

          <div className='cx-settings-row' data-disabled={orgDisabled ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.layout.list.collapsed')}</span>
              <span className='cx-settings-row-desc'>{t('settings.layout.list.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={orgState.listCollapsed}
              disabled={orgDisabled}
              label={t('settings.layout.list.collapsed')}
              testId='toggle-list-collapsed'
              onChange={onToggleListCollapsed}
            />
          </div>

          <div className='cx-settings-row'>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.layout.timeline.show')}</span>
              <span className='cx-settings-row-desc'>{t('settings.layout.timeline.show.desc')}</span>
            </div>
            <ToggleSwitch
              checked={showSessionTimeline}
              label={t('settings.layout.timeline.show')}
              testId='toggle-show-session-timeline'
              onChange={onToggleTimeline}
            />
          </div>
        </div>
      </section>
    </>
  )
}

export type { SettingsHostUiPrimitives }

export type ConversationsSettingsPageProps = {
  readonly t: Copy
  readonly documents?: Context['documents']
  readonly registry?: ConversationsComposerStatusBarService
  /** Optional override for unit tests; defaults to Host `cordisx/ui` declarative `SchemaForm`. */
  readonly schemaFormComponent?: DeclarativeSchemaFormComponent | null
  /** Optional override for unit tests; defaults to Host `cordisx/ui` primitives. */
  readonly uiPrimitives?: SettingsHostUiPrimitives
}

export function ConversationsSettingsPage({
  t,
  documents,
  registry,
  schemaFormComponent,
  uiPrimitives,
}: ConversationsSettingsPageProps) {
  const locale: ComposerStatusBarLocale = resolveStatusLocale(t)
  const registeredItems = useComposerStatusRegistry(registry)
  const uiPrefs = useConversationsUiPreferences()
  const uiPrefsRef = useRef(uiPrefs)
  uiPrefsRef.current = uiPrefs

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

  const updateLayout = useCallback((updater: (current: ComposerStatusLayoutState) => ComposerStatusLayoutState) => {
    const next = updater(layoutRef.current)
    layoutRef.current = next
    setLayout(next)
    writePersistedStatusLayout(next)
    broadcastComposerStatusLayout(next)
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
        orgStateRef.current = store.state
        setOrgState(store.state)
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

  const mutateOrg = useCallback((edit: (current: OrganizationState) => OrganizationState) => {
    const store = orgStoreRef.current
    if (!store || store.readOnly) return
    setOrgState(current => {
      const next = edit(current)
      orgStateRef.current = next
      return next
    })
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

  const orgDisabled = orgStatus !== 'ready'

  const DeclarativeSchemaForm = useMemo<DeclarativeSchemaFormComponent | undefined>(() => {
    if (schemaFormComponent === null) return undefined
    if (schemaFormComponent !== undefined) {
      return schemaFormComponent.supportsDeclarativeFields === true ? schemaFormComponent : undefined
    }
    return resolveDeclarativeSchemaForm()
  }, [schemaFormComponent])

  const schemaFields = useMemo(
    () => buildConversationsSettingsFields(t, orgDisabled),
    [t, orgDisabled],
  )

  const schemaValue = useMemo(
    () => buildConversationsSettingsValue(layout, orgState, uiPrefs.showSessionTimeline),
    [layout, orgState, uiPrefs.showSessionTimeline],
  )

  const handleSchemaFormChange = useCallback((snapshot: SchemaFormSnapshotV1) => {
    const next = snapshot.value
    const nextTopCollapsed = typeof next.defaultTopCollapsed === 'boolean'
      ? next.defaultTopCollapsed
      : Boolean(layoutRef.current.defaultTopCollapsed)
    const nextBottomCollapsed = typeof next.defaultBottomCollapsed === 'boolean'
      ? next.defaultBottomCollapsed
      : Boolean(layoutRef.current.defaultBottomCollapsed)

    if (
      nextTopCollapsed !== Boolean(layoutRef.current.defaultTopCollapsed)
      || nextBottomCollapsed !== Boolean(layoutRef.current.defaultBottomCollapsed)
    ) {
      updateLayout(cur => {
        let updated = cur
        if (nextTopCollapsed !== Boolean(updated.defaultTopCollapsed)) {
          updated = setDefaultTopBarCollapsed(updated, nextTopCollapsed)
        }
        if (nextBottomCollapsed !== Boolean(updated.defaultBottomCollapsed)) {
          updated = setDefaultBottomSubcardCollapsed(updated, nextBottomCollapsed)
        }
        return updated
      })
    }

    if (!orgDisabled) {
      const nextGroupMode = isGroupMode(next.groupMode) ? next.groupMode : orgStateRef.current.groupMode
      const nextDefaultCollapsed = typeof next.defaultCollapsed === 'boolean'
        ? next.defaultCollapsed
        : orgStateRef.current.defaultCollapsed === true
      const nextListCollapsed = typeof next.listCollapsed === 'boolean'
        ? next.listCollapsed
        : orgStateRef.current.listCollapsed

      if (
        nextGroupMode !== orgStateRef.current.groupMode
        || nextDefaultCollapsed !== (orgStateRef.current.defaultCollapsed === true)
        || nextListCollapsed !== orgStateRef.current.listCollapsed
      ) {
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
        })
      }
    }

    const nextShowTimeline = typeof next.showSessionTimeline === 'boolean'
      ? next.showSessionTimeline
      : uiPrefsRef.current.showSessionTimeline
    if (nextShowTimeline !== uiPrefsRef.current.showSessionTimeline) {
      writeConversationsUiPreferences(setShowSessionTimeline(uiPrefsRef.current, nextShowTimeline))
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

  return (
    <div
      className='cx-settings-page cxr-settings-column'
      data-testid='conversations-settings-page'
      data-schema-form-mode={schemaMode}
    >
      {DeclarativeSchemaForm
        ? (
          <DeclarativeSchemaForm
            identity='conversations-settings'
            fields={schemaFields}
            value={schemaValue}
            locale={locale}
            hideFooter
            onChange={handleSchemaFormChange}
          />
        )
        : (
          <LegacyConversationsSettingsForm
            t={t}
            layout={layout}
            orgState={orgState}
            orgDisabled={orgDisabled}
            showSessionTimeline={uiPrefs.showSessionTimeline}
            onToggleDefaultTop={next => updateLayout(cur => setDefaultTopBarCollapsed(cur, next))}
            onToggleDefaultBottom={next => updateLayout(cur => setDefaultBottomSubcardCollapsed(cur, next))}
            onSelectGroupMode={mode => mutateOrg(cur => setGroupMode(cur, mode))}
            onToggleDefaultGroupsCollapsed={next => mutateOrg(cur => setAllSectionsCollapsed(cur, [], next))}
            onToggleListCollapsed={next => mutateOrg(cur => setListCollapsed(cur, next))}
            onToggleTimeline={next => writeConversationsUiPreferences(setShowSessionTimeline(uiPrefsRef.current, next))}
          />
        )}

      {orgStatus === 'unavailable' && (
        <p className='cx-settings-note' role='note' data-testid='conversations-org-unavailable-note'>
          {t('settings.layout.org.unavailable')}
        </p>
      )}

      <section className='cx-settings-section' aria-labelledby='cx-settings-dock-items-heading'>
        <header className='cx-settings-section-heading'>
          <div>
            <h3 id='cx-settings-dock-items-heading' className='cx-settings-section-title'>
              {t('settings.dock.items.title')}
            </h3>
            <p className='cx-settings-section-desc'>{t('settings.dock.items.description')}</p>
          </div>
          {HostButton
            ? (
              <HostButton
                variant='secondary'
                data-testid='reset-dock-layout-btn'
                onClick={() => updateLayout(() => resetStatusLayout())}
              >
                {t('settings.dock.items.reset')}
              </HostButton>
            )
            : (
              <button
                type='button'
                className='cx-settings-reset-btn'
                data-testid='reset-dock-layout-btn'
                onClick={() => updateLayout(() => resetStatusLayout())}
              >
                {t('settings.dock.items.reset')}
              </button>
            )}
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
                  const normalized = normalizeStatusZone(next)
                  if (normalized) {
                    updateLayout(cur => moveStatusItem(descriptors, cur, item.id, normalized))
                  }
                }
                return (
                  <div
                    key={item.id}
                    className='cx-settings-row'
                    data-status-setting-id={item.id}
                    data-status-setting-zone={activeZone}
                    data-status-setting-visible={visible ? 'true' : 'false'}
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
                        label={`${t('settings.dock.items.visible.label')}: ${item.label}`}
                        testId={`toggle-dock-item-${item.id}`}
                        onChange={next => updateLayout(cur => toggleStatusItemVisibility(cur, item.id, next))}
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
