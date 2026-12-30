import type { ComposerStatusLayoutState } from './composer-status-layout.js'
import {
  DEFAULT_QUEUE_SHORTCUT,
  DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  DEFAULT_STEER_SHORTCUT,
  type RunningSubmitBehavior,
} from './composer-submit-preferences.js'
import {
  CONVERSATIONS_GROUP_MODE_OPTIONS,
  type ConversationsSettingsLockedMap,
} from './conversations-settings-legacy.js'
import type { SchemaFormFieldGroupV1, SchemaFormFieldV1 } from './host-schema-form.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import { DEFAULT_CLONE_DIR } from './workspace-git-client.js'

function withLockedCue(description: string, locked: boolean, t: Copy): string {
  return locked ? `${description} · ${t('settings.layered.locked.badge')}` : description
}

export function buildConversationsSettingsFields(
  t: Copy,
  orgDisabled: boolean,
  locked?: ConversationsSettingsLockedMap,
): readonly SchemaFormFieldV1[] {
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
  const submitGroup: SchemaFormFieldGroupV1 = {
    id: 'composer-submit',
    title: t('settings.submit.title'),
    description: t('settings.submit.description'),
    icon: 'host:key',
  }
  const topLocked = locked?.defaultTopCollapsed === true
  const bottomLocked = locked?.defaultBottomCollapsed === true
  const groupLocked = locked?.groupMode === true
  const collapsedLocked = locked?.defaultCollapsed === true
  const listLocked = locked?.listCollapsed === true
  const autoCollapseOfflineLocked = locked?.autoCollapseOffline === true
  const timelineLocked = locked?.showSessionTimeline === true
  const hideBtnLocked = locked?.showRightDockHideButton === true
  const cloneDirLocked = locked?.defaultCloneDir === true
  const runningSubmitLocked = locked?.runningSubmitDefault === true
  const steerShortcutLocked = locked?.steerShortcut === true
  const queueShortcutLocked = locked?.queueShortcut === true

  return [
    {
      key: 'defaultTopCollapsed',
      type: 'boolean',
      label: t('settings.dock.default.top.collapsed'),
      description: withLockedCue(t('settings.dock.default.top.collapsed.desc'), topLocked, t),
      defaultValue: false,
      ...(topLocked ? { disabled: true } : {}),
      group: dockDefaultsGroup,
    },
    {
      key: 'defaultBottomCollapsed',
      type: 'boolean',
      label: t('settings.dock.default.bottom.collapsed'),
      description: withLockedCue(t('settings.dock.default.bottom.collapsed.desc'), bottomLocked, t),
      defaultValue: false,
      ...(bottomLocked ? { disabled: true } : {}),
      group: dockDefaultsGroup,
    },
    {
      key: 'groupMode',
      type: 'enum',
      label: t('settings.layout.group.mode'),
      description: withLockedCue(t('settings.layout.group.mode.desc'), groupLocked, t),
      defaultValue: 'custom',
      disabled: orgDisabled || groupLocked,
      options: CONVERSATIONS_GROUP_MODE_OPTIONS.map(option => ({
        value: option.mode,
        label: t(option.labelKey),
      })),
      group: layoutGroup,
    },
    {
      key: 'defaultCollapsed',
      type: 'boolean',
      label: t('settings.layout.groups.collapsed'),
      description: withLockedCue(t('settings.layout.groups.collapsed.desc'), collapsedLocked, t),
      defaultValue: false,
      disabled: orgDisabled || collapsedLocked,
      group: layoutGroup,
    },
    {
      key: 'autoCollapseOffline',
      type: 'boolean',
      label: t('settings.layout.offline.collapse'),
      description: withLockedCue(t('settings.layout.offline.collapse.desc'), autoCollapseOfflineLocked, t),
      defaultValue: true,
      ...(autoCollapseOfflineLocked ? { disabled: true } : {}),
      group: layoutGroup,
    },
    {
      key: 'listCollapsed',
      type: 'boolean',
      label: t('settings.layout.list.collapsed'),
      description: withLockedCue(t('settings.layout.list.collapsed.desc'), listLocked, t),
      defaultValue: false,
      disabled: orgDisabled || listLocked,
      group: layoutGroup,
    },
    {
      key: 'showSessionTimeline',
      type: 'boolean',
      label: t('settings.layout.timeline.show'),
      description: withLockedCue(t('settings.layout.timeline.show.desc'), timelineLocked, t),
      defaultValue: true,
      ...(timelineLocked ? { disabled: true } : {}),
      group: layoutGroup,
    },
    {
      key: 'showRightDockHideButton',
      type: 'boolean',
      label: t('settings.layout.right.dock.hide.btn'),
      description: withLockedCue(t('settings.layout.right.dock.hide.btn.desc'), hideBtnLocked, t),
      defaultValue: true,
      ...(hideBtnLocked ? { disabled: true } : {}),
      group: layoutGroup,
    },
    {
      key: 'defaultCloneDir',
      type: 'string',
      label: t('settings.workspace.default.clone.dir'),
      description: withLockedCue(t('settings.workspace.default.clone.dir.desc'), cloneDirLocked, t),
      placeholder: t('settings.workspace.default.clone.dir.placeholder'),
      defaultValue: DEFAULT_CLONE_DIR,
      ...(cloneDirLocked ? { disabled: true } : {}),
      group: layoutGroup,
    },
    {
      key: 'runningSubmitDefault',
      type: 'radio',
      label: t('settings.submit.default'),
      description: withLockedCue(t('settings.submit.default.desc'), runningSubmitLocked, t),
      defaultValue: DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
      ...(runningSubmitLocked ? { disabled: true } : {}),
      options: [
        { value: 'steer', label: t('settings.submit.default.steer') },
        { value: 'queue', label: t('settings.submit.default.queue') },
      ],
      group: submitGroup,
    },
    {
      key: 'steerShortcut',
      type: 'custom',
      label: t('settings.submit.shortcut.steer'),
      description: withLockedCue(t('settings.submit.shortcut.steer.desc'), steerShortcutLocked, t),
      defaultValue: DEFAULT_STEER_SHORTCUT,
      ...(steerShortcutLocked ? { disabled: true } : {}),
      group: submitGroup,
    },
    {
      key: 'queueShortcut',
      type: 'custom',
      label: t('settings.submit.shortcut.queue'),
      description: withLockedCue(t('settings.submit.shortcut.queue.desc'), queueShortcutLocked, t),
      defaultValue: DEFAULT_QUEUE_SHORTCUT,
      ...(queueShortcutLocked ? { disabled: true } : {}),
      group: submitGroup,
    },
  ]
}

export function buildConversationsSettingsValue(
  layout: ComposerStatusLayoutState,
  orgState: OrganizationState,
  showSessionTimeline: boolean,
  showRightDockHideButton = true,
  defaultCloneDir = DEFAULT_CLONE_DIR,
  runningSubmitDefault: RunningSubmitBehavior = DEFAULT_RUNNING_SUBMIT_BEHAVIOR,
  steerShortcut = DEFAULT_STEER_SHORTCUT,
  queueShortcut = DEFAULT_QUEUE_SHORTCUT,
  autoCollapseOffline = true,
): Readonly<Record<string, unknown>> {
  return {
    defaultTopCollapsed: Boolean(layout.defaultTopCollapsed),
    defaultBottomCollapsed: Boolean(layout.defaultBottomCollapsed),
    groupMode: orgState.groupMode,
    defaultCollapsed: orgState.defaultCollapsed === true,
    listCollapsed: orgState.listCollapsed,
    autoCollapseOffline,
    showSessionTimeline,
    showRightDockHideButton,
    defaultCloneDir,
    runningSubmitDefault,
    steerShortcut,
    queueShortcut,
  }
}
