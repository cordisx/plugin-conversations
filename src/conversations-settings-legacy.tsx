import { type ReactNode, useEffect, useState } from 'cordisx/react'
import { ComposerShortcutRecorder } from './composer-shortcut-recorder.js'
import type { ComposerStatusLayoutState } from './composer-status-layout.js'
import {
  DEFAULT_QUEUE_SHORTCUT,
  DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  DEFAULT_STEER_SHORTCUT,
  type RunningSubmitBehavior,
} from './composer-submit-preferences.js'
import type { ConversationsLayeredPrefKey } from './layered-user-prefs.js'
import type { Copy } from './locales.js'
import type { GroupMode, OrganizationState } from './organization.js'
import { DEFAULT_CLONE_DIR, isValidCloneDirInput } from './workspace-git-client.js'

export type ConversationsSettingsLockedMap = Partial<Readonly<Record<ConversationsLayeredPrefKey, boolean>>>

export const CONVERSATIONS_GROUP_MODE_OPTIONS: readonly {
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

export function ToggleSwitch({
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

export function LegacyConversationsSettingsForm({
  t,
  layout,
  orgState,
  orgDisabled,
  locked,
  showSessionTimeline,
  showRightDockHideButton = true,
  autoCollapseOffline = true,
  defaultCloneDir = DEFAULT_CLONE_DIR,
  runningSubmitDefault = DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  steerShortcut = DEFAULT_STEER_SHORTCUT,
  queueShortcut = DEFAULT_QUEUE_SHORTCUT,
  topHeaderAction,
  onToggleDefaultTop,
  onToggleDefaultBottom,
  onSelectGroupMode,
  onToggleDefaultGroupsCollapsed,
  onToggleListCollapsed,
  onToggleAutoCollapseOffline,
  onToggleTimeline,
  onToggleRightDockHideButton,
  onChangeDefaultCloneDir,
  onChangeRunningSubmitDefault,
  onChangeSteerShortcut,
  onChangeQueueShortcut,
}: {
  readonly t: Copy
  readonly layout: ComposerStatusLayoutState
  readonly orgState: OrganizationState
  readonly orgDisabled: boolean
  readonly locked?: ConversationsSettingsLockedMap
  readonly showSessionTimeline: boolean
  readonly showRightDockHideButton?: boolean
  readonly autoCollapseOffline?: boolean
  readonly defaultCloneDir?: string
  readonly runningSubmitDefault?: RunningSubmitBehavior
  readonly steerShortcut?: string
  readonly queueShortcut?: string
  readonly topHeaderAction?: ReactNode
  readonly onToggleDefaultTop: (next: boolean) => void
  readonly onToggleDefaultBottom: (next: boolean) => void
  readonly onSelectGroupMode: (mode: GroupMode) => void
  readonly onToggleDefaultGroupsCollapsed: (next: boolean) => void
  readonly onToggleListCollapsed: (next: boolean) => void
  readonly onToggleAutoCollapseOffline?: (next: boolean) => void
  readonly onToggleTimeline: (next: boolean) => void
  readonly onToggleRightDockHideButton?: (next: boolean) => void
  readonly onChangeDefaultCloneDir?: (next: string) => void
  readonly onChangeRunningSubmitDefault?: (next: RunningSubmitBehavior) => void
  readonly onChangeSteerShortcut?: (next: string) => void
  readonly onChangeQueueShortcut?: (next: string) => void
}) {
  const [cloneDirDraft, setCloneDirDraft] = useState(defaultCloneDir)
  useEffect(() => {
    setCloneDirDraft(defaultCloneDir)
  }, [defaultCloneDir])
  const lockedBadge = (isLocked?: boolean) =>
    isLocked
      ? (
        <span className='cx-settings-badge cx-settings-badge--locked' data-locked-badge='true'>
          {t('settings.layered.locked.badge')}
        </span>
      )
      : null
  const topLocked = locked?.defaultTopCollapsed === true
  const bottomLocked = locked?.defaultBottomCollapsed === true
  const groupLocked = locked?.groupMode === true
  const groupsCollapsedLocked = locked?.defaultCollapsed === true
  const listLocked = locked?.listCollapsed === true
  const autoCollapseOfflineLocked = locked?.autoCollapseOffline === true
  const timelineLocked = locked?.showSessionTimeline === true
  const hideBtnLocked = locked?.showRightDockHideButton === true
  const cloneDirLocked = locked?.defaultCloneDir === true
  const runningSubmitLocked = locked?.runningSubmitDefault === true
  const steerShortcutLocked = locked?.steerShortcut === true
  const queueShortcutLocked = locked?.queueShortcut === true
  const commitCloneDir = () => {
    if (cloneDirLocked) return
    const trimmed = cloneDirDraft.trim()
    if (!isValidCloneDirInput(trimmed)) {
      setCloneDirDraft(defaultCloneDir)
      return
    }
    if (trimmed !== defaultCloneDir) onChangeDefaultCloneDir?.(trimmed)
  }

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
          {topHeaderAction}
        </header>

        <div className='cx-settings-grid'>
          <div className='cx-settings-row' data-disabled={topLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.dock.default.top.collapsed')}</span>
                {lockedBadge(topLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.dock.default.top.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={Boolean(layout.defaultTopCollapsed)}
              disabled={topLocked}
              label={t('settings.dock.default.top.collapsed')}
              testId='toggle-default-top-collapsed'
              onChange={onToggleDefaultTop}
            />
          </div>

          <div className='cx-settings-row' data-disabled={bottomLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.dock.default.bottom.collapsed')}</span>
                {lockedBadge(bottomLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.dock.default.bottom.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={Boolean(layout.defaultBottomCollapsed)}
              disabled={bottomLocked}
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
          <div className='cx-settings-row' data-disabled={orgDisabled || groupLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.layout.group.mode')}</span>
                {lockedBadge(groupLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.layout.group.mode.desc')}</span>
            </div>
            <div
              className='cx-settings-segmented'
              role='group'
              aria-label={t('settings.layout.group.mode')}
            >
              {CONVERSATIONS_GROUP_MODE_OPTIONS.map(option => (
                <button
                  key={option.mode}
                  type='button'
                  className='cx-settings-seg-btn'
                  disabled={orgDisabled || groupLocked}
                  aria-pressed={orgState.groupMode === option.mode}
                  data-group-mode={option.mode}
                  onClick={() => onSelectGroupMode(option.mode)}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className='cx-settings-row' data-disabled={orgDisabled || groupsCollapsedLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.layout.groups.collapsed')}</span>
                {lockedBadge(groupsCollapsedLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.layout.groups.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={orgState.defaultCollapsed === true}
              disabled={orgDisabled || groupsCollapsedLocked}
              label={t('settings.layout.groups.collapsed')}
              testId='toggle-default-groups-collapsed'
              onChange={onToggleDefaultGroupsCollapsed}
            />
          </div>

          <div className='cx-settings-row' data-disabled={autoCollapseOfflineLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.layout.offline.collapse')}</span>
                {lockedBadge(autoCollapseOfflineLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.layout.offline.collapse.desc')}</span>
            </div>
            <ToggleSwitch
              checked={autoCollapseOffline}
              disabled={autoCollapseOfflineLocked}
              label={t('settings.layout.offline.collapse')}
              testId='toggle-auto-collapse-offline'
              onChange={next => onToggleAutoCollapseOffline?.(next)}
            />
          </div>

          <div className='cx-settings-row' data-disabled={orgDisabled || listLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.layout.list.collapsed')}</span>
                {lockedBadge(listLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.layout.list.collapsed.desc')}</span>
            </div>
            <ToggleSwitch
              checked={orgState.listCollapsed}
              disabled={orgDisabled || listLocked}
              label={t('settings.layout.list.collapsed')}
              testId='toggle-list-collapsed'
              onChange={onToggleListCollapsed}
            />
          </div>

          <div className='cx-settings-row' data-disabled={timelineLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.layout.timeline.show')}</span>
                {lockedBadge(timelineLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.layout.timeline.show.desc')}</span>
            </div>
            <ToggleSwitch
              checked={showSessionTimeline}
              disabled={timelineLocked}
              label={t('settings.layout.timeline.show')}
              testId='toggle-show-session-timeline'
              onChange={onToggleTimeline}
            />
          </div>

          <div className='cx-settings-row' data-disabled={hideBtnLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.layout.right.dock.hide.btn')}</span>
                {lockedBadge(hideBtnLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.layout.right.dock.hide.btn.desc')}</span>
            </div>
            <ToggleSwitch
              checked={showRightDockHideButton}
              disabled={hideBtnLocked}
              label={t('settings.layout.right.dock.hide.btn')}
              testId='toggle-show-right-dock-hide-button'
              onChange={next => onToggleRightDockHideButton?.(next)}
            />
          </div>

          <div className='cx-settings-row' data-disabled={cloneDirLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.workspace.default.clone.dir')}</span>
                {lockedBadge(cloneDirLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.workspace.default.clone.dir.desc')}</span>
            </div>
            <input
              type='text'
              className='cx-settings-text-input'
              data-testid='input-default-clone-dir'
              aria-label={t('settings.workspace.default.clone.dir')}
              placeholder={t('settings.workspace.default.clone.dir.placeholder')}
              value={cloneDirDraft}
              disabled={cloneDirLocked}
              maxLength={512}
              onChange={e => setCloneDirDraft(e.currentTarget.value)}
              onBlur={commitCloneDir}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitCloneDir()
                }
              }}
            />
          </div>
        </div>
      </section>

      <section className='cx-settings-section' aria-labelledby='cx-settings-submit-heading'>
        <header className='cx-settings-section-heading'>
          <div>
            <h3 id='cx-settings-submit-heading' className='cx-settings-section-title'>
              {t('settings.submit.title')}
            </h3>
            <p className='cx-settings-section-desc'>{t('settings.submit.description')}</p>
          </div>
        </header>

        <div className='cx-settings-grid'>
          <div className='cx-settings-row' data-disabled={runningSubmitLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.submit.default')}</span>
                {lockedBadge(runningSubmitLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.submit.default.desc')}</span>
            </div>
            <div
              className='cx-settings-segmented'
              role='group'
              aria-label={t('settings.submit.default')}
            >
              {(
                [
                  { value: 'steer', labelKey: 'settings.submit.default.steer' },
                  { value: 'queue', labelKey: 'settings.submit.default.queue' },
                ] as const
              ).map(option => (
                <button
                  key={option.value}
                  type='button'
                  className='cx-settings-seg-btn'
                  disabled={runningSubmitLocked}
                  aria-pressed={runningSubmitDefault === option.value}
                  data-running-submit-default={option.value}
                  onClick={() => onChangeRunningSubmitDefault?.(option.value)}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </div>

          <div className='cx-settings-row' data-disabled={steerShortcutLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.submit.shortcut.steer')}</span>
                {lockedBadge(steerShortcutLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.submit.shortcut.steer.desc')}</span>
            </div>
            <ComposerShortcutRecorder
              t={t}
              value={steerShortcut}
              defaultValue={DEFAULT_STEER_SHORTCUT}
              otherShortcut={queueShortcut}
              disabled={steerShortcutLocked}
              label={t('settings.submit.shortcut.steer')}
              testId='shortcut-recorder-steer'
              showInlineConflictHint
              onChange={next => onChangeSteerShortcut?.(next)}
            />
          </div>

          <div className='cx-settings-row' data-disabled={queueShortcutLocked ? 'true' : undefined}>
            <div className='cx-settings-row-info'>
              <div className='cx-settings-row-title-line'>
                <span className='cx-settings-row-title'>{t('settings.submit.shortcut.queue')}</span>
                {lockedBadge(queueShortcutLocked)}
              </div>
              <span className='cx-settings-row-desc'>{t('settings.submit.shortcut.queue.desc')}</span>
            </div>
            <ComposerShortcutRecorder
              t={t}
              value={queueShortcut}
              defaultValue={DEFAULT_QUEUE_SHORTCUT}
              otherShortcut={steerShortcut}
              disabled={queueShortcutLocked}
              label={t('settings.submit.shortcut.queue')}
              testId='shortcut-recorder-queue'
              showInlineConflictHint
              onChange={next => onChangeQueueShortcut?.(next)}
            />
          </div>
        </div>
      </section>
    </>
  )
}
