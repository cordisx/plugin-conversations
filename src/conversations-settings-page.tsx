import type { Context } from '@deepseek-ai/cordis'
import { useCallback, useEffect, useMemo, useRef, useState } from 'cordisx/react'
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

export type ConversationsSettingsPageProps = {
  readonly t: Copy
  readonly documents?: Context['documents']
  readonly registry?: ConversationsComposerStatusBarService
}

export function ConversationsSettingsPage({
  t,
  documents,
  registry,
}: ConversationsSettingsPageProps) {
  const locale: ComposerStatusBarLocale = resolveStatusLocale(t)
  const registeredItems = useComposerStatusRegistry(registry)
  const uiPrefs = useConversationsUiPreferences()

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
        setOrgState(store.state)
        setOrgStatus(store.readOnly ? 'unavailable' : 'ready')
        unsubscribeRemote = store.subscribeRemote(next => {
          if (active) setOrgState(next)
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
    setOrgState(current => edit(current))
    void store.mutate(edit)
      .then(saved => {
        if (orgStoreRef.current === store) setOrgState(saved)
      })
      .catch(() => {
        if (orgStoreRef.current === store) setOrgState(store.state)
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

  return (
    <div className='cx-settings-page' data-testid='conversations-settings-page'>
      <section className='cx-settings-card' aria-labelledby='cx-settings-dock-defaults-heading'>
        <header className='cx-settings-card-header'>
          <div>
            <h2 id='cx-settings-dock-defaults-heading' className='cx-settings-card-title'>
              {t('settings.dock.defaults.title')}
            </h2>
            <p className='cx-settings-card-desc'>{t('settings.dock.defaults.description')}</p>
          </div>
        </header>

        <div className='cx-settings-rows'>
          <div className='cx-settings-row'>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.dock.default.top.collapsed')}</span>
              <span className='cx-settings-row-desc'>{t('settings.dock.default.top.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={Boolean(layout.defaultTopCollapsed)}
              label={t('settings.dock.default.top.collapsed')}
              testId='toggle-default-top-collapsed'
              onChange={next => updateLayout(cur => setDefaultTopBarCollapsed(cur, next))}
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
              onChange={next => updateLayout(cur => setDefaultBottomSubcardCollapsed(cur, next))}
            />
          </div>
        </div>
      </section>

      <section className='cx-settings-card' aria-labelledby='cx-settings-dock-items-heading'>
        <header className='cx-settings-card-header'>
          <div>
            <h2 id='cx-settings-dock-items-heading' className='cx-settings-card-title'>
              {t('settings.dock.items.title')}
            </h2>
            <p className='cx-settings-card-desc'>{t('settings.dock.items.description')}</p>
          </div>
          <button
            type='button'
            className='cx-settings-reset-btn'
            data-testid='reset-dock-layout-btn'
            onClick={() => updateLayout(() => resetStatusLayout())}
          >
            {t('settings.dock.items.reset')}
          </button>
        </header>

        {dockItems.length === 0
          ? <p className='cx-settings-empty'>{t('settings.dock.items.empty')}</p>
          : (
            <div className='cx-settings-rows' data-testid='dock-items-list'>
              {dockItems.map(item => {
                const activeZone = reconciled.zoneById.get(item.id) ?? item.defaultZone
                const visible = !reconciled.hiddenSet.has(item.id)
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
                          <span className='cx-settings-badge'>{t('settings.dock.items.extension.badge')}</span>
                        )}
                      </div>
                    </div>

                    <div className='cx-settings-row-controls'>
                      <div
                        className='cx-settings-zone-group'
                        role='group'
                        aria-label={`${item.label} · ${t('settings.dock.items.zone.label')}`}
                      >
                        {COMPOSER_STATUS_ZONES.map(zone => (
                          <button
                            key={zone}
                            type='button'
                            className='cx-settings-zone-btn'
                            aria-pressed={activeZone === zone}
                            data-zone-option={zone}
                            onClick={() => updateLayout(cur => moveStatusItem(descriptors, cur, item.id, zone))}
                          >
                            {zoneLabel(zone, t)}
                          </button>
                        ))}
                      </div>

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

      <section className='cx-settings-card' aria-labelledby='cx-settings-layout-heading'>
        <header className='cx-settings-card-header'>
          <div>
            <h2 id='cx-settings-layout-heading' className='cx-settings-card-title'>
              {t('settings.layout.title')}
            </h2>
            <p className='cx-settings-card-desc'>{t('settings.layout.description')}</p>
          </div>
        </header>

        <div className='cx-settings-rows'>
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
                  onClick={() => mutateOrg(cur => setGroupMode(cur, option.mode))}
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
              onChange={next => mutateOrg(cur => setAllSectionsCollapsed(cur, [], next))}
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
              onChange={next => mutateOrg(cur => setListCollapsed(cur, next))}
            />
          </div>

          <div className='cx-settings-row'>
            <div className='cx-settings-row-info'>
              <span className='cx-settings-row-title'>{t('settings.layout.timeline.show')}</span>
              <span className='cx-settings-row-desc'>{t('settings.layout.timeline.show.desc')}</span>
            </div>
            <ToggleSwitch
              checked={uiPrefs.showSessionTimeline}
              label={t('settings.layout.timeline.show')}
              testId='toggle-show-session-timeline'
              onChange={next => writeConversationsUiPreferences(setShowSessionTimeline(uiPrefs, next))}
            />
          </div>
        </div>

        {orgStatus === 'unavailable' && <p className='cx-settings-note'>{t('settings.layout.org.unavailable')}</p>}
      </section>
    </div>
  )
}
