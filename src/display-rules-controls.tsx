import { type ComponentType, type ReactNode, useEffect, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { IconName } from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import {
  GLOBAL_RULES_SCOPE,
  MAX_ACTIVITY_RULE_DAYS,
  parseActivityRuleDays,
  type SidebarRule,
  type SidebarRuleAction,
  type SidebarRuleMatch,
  type SidebarRulesState,
  type SidebarRuleTarget,
} from './organization-hidden-rules.js'
import type { SidebarDisplayRulesConfig } from './sidebar-display-rules.js'
import type { TurnFoldingRuleField } from './turn-folding-rules.js'

const { Button, Icon, SearchField } = cordisxUi

export type HostInputComponent = ComponentType<{
  readonly size?: 'small' | 'medium'
  readonly type?: string
  readonly inputMode?: 'text' | 'numeric'
  readonly min?: number
  readonly max?: number
  readonly value?: string
  readonly placeholder?: string
  readonly maxLength?: number
  readonly 'aria-label'?: string
  readonly 'aria-invalid'?: boolean
  readonly onChange?: (value: string) => void
}>

export type HostSwitchComponent = ComponentType<{
  readonly checked: boolean
  readonly size?: 'small' | 'medium'
  readonly 'aria-label'?: string
  readonly title?: string
  readonly onChange: (checked: boolean) => void
}>

export type HostIconButtonComponent = ComponentType<{
  readonly icon: ReactNode
  readonly label: string
  readonly tone?: 'default' | 'danger'
  readonly size?: 'small' | 'medium'
  readonly onClick?: () => void
}>

export type HostDialogComponent = ComponentType<{
  readonly open: boolean
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly tone?: 'neutral' | 'danger'
  readonly width?: 'small' | 'medium'
  readonly children?: ReactNode
  readonly actions?: ReactNode
  readonly onClose: (reason: string) => void
}>

export function resolveOptionalUi<T>(name: string): T | undefined {
  const candidate = Reflect.get(cordisxUi, name)
  return typeof candidate === 'function' ? (candidate as T) : undefined
}

export function resolveHostDialog(): HostDialogComponent | undefined {
  return resolveOptionalUi<HostDialogComponent>('Dialog')
}

export const GLOBAL_TARGETS: readonly { readonly value: SidebarRuleTarget; readonly labelKey: Parameters<Copy>[0] }[] =
  [
    { value: 'group', labelKey: 'rules.target.group' },
    { value: 'activity', labelKey: 'rules.target.activity' },
    { value: 'device', labelKey: 'rules.target.device' },
    { value: 'title', labelKey: 'rules.target.title' },
    { value: 'cwd', labelKey: 'rules.target.cwd' },
    { value: 'runtime', labelKey: 'rules.target.runtime' },
    { value: 'provider', labelKey: 'rules.target.provider' },
    { value: 'model', labelKey: 'rules.target.model' },
  ]

export const SCOPED_TARGETS = GLOBAL_TARGETS.filter(opt => opt.value !== 'group')

export const TEXT_MATCHES: readonly { readonly value: SidebarRuleMatch; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'contains', labelKey: 'rules.match.contains' },
  { value: 'prefix', labelKey: 'rules.match.prefix' },
  { value: 'exact', labelKey: 'rules.match.exact' },
  { value: 'regex', labelKey: 'rules.match.regex' },
]

export const DEVICE_MATCHES: readonly { readonly value: SidebarRuleMatch; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'remote', labelKey: 'rules.match.remote' },
  { value: 'local', labelKey: 'rules.match.local' },
  ...TEXT_MATCHES,
]

export const ACTIVITY_MATCHES: readonly { readonly value: SidebarRuleMatch; readonly labelKey: Parameters<Copy>[0] }[] =
  [
    { value: 'within_days', labelKey: 'rules.match.within_days' },
    { value: 'older_than_days', labelKey: 'rules.match.older_than_days' },
  ]

export const ALL_MATCH_LABELS = [...ACTIVITY_MATCHES, ...DEVICE_MATCHES]

export const FOLDING_FIELD_KEYS: readonly {
  readonly value: TurnFoldingRuleField
  readonly labelKey: Parameters<Copy>[0]
}[] = [
  { value: 'toolName', labelKey: 'rules.folding.field.tool-name' },
  { value: 'command', labelKey: 'rules.folding.field.command' },
  { value: 'summary', labelKey: 'rules.folding.field.summary' },
]

export function legacyConfigToState(config: SidebarDisplayRulesConfig): SidebarRulesState {
  return {
    mode: config.mode,
    rules: config.rules.map(rule => ({
      id: rule.id,
      enabled: rule.enabled,
      scope: GLOBAL_RULES_SCOPE,
      target: rule.target,
      match: rule.match,
      pattern: rule.pattern,
      action: config.mode === 'whitelist' ? 'only' : 'hide',
    })),
  }
}

export function stateToLegacyConfig(state: SidebarRulesState): SidebarDisplayRulesConfig {
  return {
    mode: state.mode,
    rules: state.rules
      .filter(r =>
        r.target !== 'device' && r.target !== 'model' && r.target !== 'activity'
        && (r.match === 'contains' || r.match === 'prefix' || r.match === 'exact' || r.match === 'regex')
      )
      .map(r => ({
        id: r.id,
        enabled: r.enabled,
        target: r.target as 'group' | 'title' | 'cwd' | 'runtime' | 'provider',
        action: state.mode === 'whitelist' ? 'only' : 'hide',
        match: r.match as 'contains' | 'prefix' | 'exact' | 'regex',
        pattern: r.pattern,
      })),
  }
}

export const SIDEBAR_TARGET_ICON: Readonly<Record<SidebarRuleTarget, IconName>> = {
  group: 'host:layers',
  device: 'host:monitor',
  activity: 'host:clock',
  title: 'host:chat',
  cwd: 'host:folder',
  runtime: 'runtime',
  provider: 'host:model-services',
  model: 'host:bolt',
}

export const ACTIVITY_DAY_PRESETS = [1, 3, 7, 14, 30] as const

export type QuickRulePreset = {
  readonly key: string
  readonly icon: IconName
  readonly labelKey: Parameters<Copy>[0]
  readonly target: SidebarRuleTarget
  readonly match: SidebarRuleMatch
  readonly pattern: string
  readonly action: SidebarRuleAction
}

export const QUICK_RULE_PRESETS: readonly QuickRulePreset[] = [
  {
    key: 'within-7',
    icon: 'host:clock',
    labelKey: 'rules.preset.within.7',
    target: 'activity',
    match: 'within_days',
    pattern: '7',
    action: 'only',
  },
  {
    key: 'within-3',
    icon: 'host:clock',
    labelKey: 'rules.preset.within.3',
    target: 'activity',
    match: 'within_days',
    pattern: '3',
    action: 'only',
  },
  {
    key: 'older-7',
    icon: 'host:history',
    labelKey: 'rules.preset.older.7',
    target: 'activity',
    match: 'older_than_days',
    pattern: '7',
    action: 'subgroup',
  },
  {
    key: 'older-14',
    icon: 'host:history',
    labelKey: 'rules.preset.older.14',
    target: 'activity',
    match: 'older_than_days',
    pattern: '14',
    action: 'subgroup',
  },
  {
    key: 'remote-subgroup',
    icon: 'host:nodes',
    labelKey: 'rules.preset.remote.subgroup',
    target: 'device',
    match: 'remote',
    pattern: '',
    action: 'subgroup',
  },
]

export function hasMatchingEnabledRule(
  scopedRules: readonly SidebarRule[],
  target: SidebarRuleTarget,
  match: SidebarRuleMatch,
  pattern: string,
  action: SidebarRuleAction,
): boolean {
  const clean = pattern.trim().toLowerCase()
  return scopedRules.some(
    r =>
      r.enabled
      && r.target === target
      && r.match === match
      && r.action === action
      && r.pattern.trim().toLowerCase() === clean,
  )
}

export function RuleDaysInput({
  t,
  value,
  ariaLabel,
  invalid,
  commitOnValidOnly = false,
  onChange,
}: {
  readonly t: Copy
  readonly value: string
  readonly ariaLabel: string
  readonly invalid?: boolean
  readonly commitOnValidOnly?: boolean
  readonly onChange: (next: string) => void
}) {
  const HostInput = resolveOptionalUi<HostInputComponent>('Input')
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  const shownValue = commitOnValidOnly ? draft : value
  const draftInvalid = commitOnValidOnly && parseActivityRuleDays(draft.trim()) === undefined
  const isInvalid = Boolean(invalid || draftInvalid)

  const handleChange = (next: string) => {
    if (!commitOnValidOnly) {
      onChange(next)
      return
    }
    setDraft(next)
    const parsed = parseActivityRuleDays(next.trim())
    if (parsed !== undefined) onChange(String(parsed))
  }

  const handleBlur = () => {
    if (!commitOnValidOnly) return
    if (parseActivityRuleDays(draft.trim()) === undefined) setDraft(value)
  }

  return (
    <span className='cx-rules-days-wrap' data-activity-days-input='true' onBlur={handleBlur}>
      {HostInput
        ? (
          <HostInput
            size='small'
            type='number'
            inputMode='numeric'
            min={1}
            max={MAX_ACTIVITY_RULE_DAYS}
            aria-label={ariaLabel}
            aria-invalid={isInvalid}
            placeholder={t('rules.activity.days.placeholder')}
            value={shownValue}
            onChange={handleChange}
          />
        )
        : (
          <SearchField
            aria-label={ariaLabel}
            aria-invalid={isInvalid}
            placeholder={t('rules.activity.days.placeholder')}
            maxLength={4}
            value={shownValue}
            clearable={false}
            clearLabel={t('search.clear')}
            onChange={handleChange}
          />
        )}
      <span className='cx-rules-days-unit' aria-hidden='true'>{t('rules.activity.days.unit')}</span>
    </span>
  )
}

export function ActivityDayChips({
  t,
  value,
  onSelect,
}: {
  readonly t: Copy
  readonly value: string
  readonly onSelect: (days: string) => void
}) {
  const current = value.trim()
  return (
    <div className='cx-rules-day-chips' role='group' aria-label={t('rules.activity.days.label')}>
      {ACTIVITY_DAY_PRESETS.map(days => {
        const text = String(days)
        const active = current === text
        return (
          <Button
            key={days}
            variant='secondary'
            className='cx-rules-day-chip'
            aria-pressed={active}
            data-active={active ? 'true' : undefined}
            data-activity-day-chip={text}
            onClick={() => onSelect(text)}
          >
            {t('rules.activity.days.chip', { days })}
          </Button>
        )
      })}
    </div>
  )
}

export function SidebarRulePresetsMenu({
  t,
  scopedRules,
  remotePeers,
  disabled,
  onSelectPreset,
}: {
  readonly t: Copy
  readonly scopedRules: readonly SidebarRule[]
  readonly remotePeers: readonly MeshPeerDescriptor[]
  readonly disabled: boolean
  readonly onSelectPreset: (
    target: SidebarRuleTarget,
    match: SidebarRuleMatch,
    pattern: string,
    action: SidebarRuleAction,
  ) => void
}) {
  const activityPresets = QUICK_RULE_PRESETS.filter(p => p.target === 'activity')
  const devicePresets = QUICK_RULE_PRESETS.filter(p => p.target === 'device')

  const renderPresetItem = (preset: QuickRulePreset) => {
    const applied = hasMatchingEnabledRule(
      scopedRules,
      preset.target,
      preset.match,
      preset.pattern,
      preset.action,
    )
    return (
      <button
        key={preset.key}
        type='button'
        role='menuitem'
        className='cx-rules-preset-menu-item'
        disabled={applied || disabled}
        data-hide-preset={preset.key === 'remote-subgroup' ? 'remote' : preset.key}
        data-preset-applied={applied ? 'true' : undefined}
        title={applied ? t('rules.presets.applied') : undefined}
        onClick={() => onSelectPreset(preset.target, preset.match, preset.pattern, preset.action)}
      >
        <Icon name={applied ? 'success' : preset.icon} className='cx-rules-btn-icon' aria-hidden='true' />
        <span className='cx-rules-preset-menu-label'>{t(preset.labelKey)}</span>
        {applied && <span className='cx-rules-preset-menu-state'>{t('rules.presets.applied')}</span>}
      </button>
    )
  }

  return (
    <div className='cx-rules-presets-panel' data-rules-presets='true'>
      <div className='cx-rules-presets-group'>
        <div className='cx-rules-presets-group-label'>{t('rules.presets.group.activity')}</div>
        <div className='cx-rules-presets-grid'>{activityPresets.map(renderPresetItem)}</div>
      </div>
      <div className='cx-rules-presets-group'>
        <div className='cx-rules-presets-group-label'>{t('rules.presets.group.device')}</div>
        <div className='cx-rules-presets-grid cx-rules-presets-group-scroll'>
          {devicePresets.map(renderPresetItem)}
          {remotePeers.map(peer => {
            const applied = hasMatchingEnabledRule(scopedRules, 'device', 'exact', peer.nodeId, 'subgroup')
            return (
              <button
                key={peer.nodeId}
                type='button'
                role='menuitem'
                className='cx-rules-preset-menu-item'
                disabled={applied || disabled}
                data-hide-preset={`device:${peer.nodeId}`}
                data-preset-applied={applied ? 'true' : undefined}
                title={applied ? t('rules.presets.applied') : undefined}
                onClick={() => onSelectPreset('device', 'exact', peer.nodeId, 'subgroup')}
              >
                <Icon name={applied ? 'success' : 'host:monitor'} className='cx-rules-btn-icon' aria-hidden='true' />
                <span className='cx-rules-preset-menu-label'>
                  {t('group.hide.rules.preset.device', { device: peer.displayName })}
                </span>
                {applied && <span className='cx-rules-preset-menu-state'>{t('rules.presets.applied')}</span>}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function SidebarRulePresetsTrigger({
  t,
  open,
  disabled,
  onToggle,
}: {
  readonly t: Copy
  readonly open: boolean
  readonly disabled: boolean
  readonly onToggle: () => void
}) {
  return (
    <Button
      variant='secondary'
      className='cx-rules-action-chip'
      disabled={disabled}
      aria-expanded={open}
      data-active={open ? 'true' : undefined}
      data-rules-presets-trigger='true'
      onClick={onToggle}
    >
      <span className='cx-rules-btn-content'>
        <Icon name='host:bolt' className='cx-rules-btn-icon' aria-hidden='true' />
        <span>{t('rules.presets.trigger')}</span>
        <svg className='cx-rules-chevron-icon' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
          <path
            d='M2.75 4.5L6 8L9.25 4.5'
            stroke='currentColor'
            strokeWidth='1.5'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      </span>
    </Button>
  )
}

export function RulesSectionHeader({
  t,
  composerOpen,
  onToggleComposer,
  presets,
}: {
  readonly t: Copy
  readonly composerOpen: boolean
  readonly onToggleComposer: () => void
  readonly presets?: ReactNode
}) {
  return (
    <div className='cx-rules-section-head'>
      <span className='cx-rules-section-heading'>{t('rules.list.heading')}</span>
      <div className='cx-rules-section-actions'>
        {presets}
        <Button
          variant='secondary'
          className='cx-rules-action-chip'
          aria-expanded={composerOpen}
          data-rules-add-toggle='true'
          onClick={onToggleComposer}
        >
          <span className='cx-rules-btn-content'>
            <Icon name={composerOpen ? 'host:close' : 'host:new'} className='cx-rules-btn-icon' aria-hidden='true' />
            <span>{composerOpen ? t('rules.composer.cancel') : t('rules.add')}</span>
          </span>
        </Button>
      </div>
    </div>
  )
}

export function RulePatternInput({
  t,
  value,
  ariaLabel,
  placeholder,
  maxLength,
  invalid,
  onChange,
}: {
  readonly t: Copy
  readonly value: string
  readonly ariaLabel: string
  readonly placeholder?: string
  readonly maxLength: number
  readonly invalid?: boolean
  readonly onChange: (next: string) => void
}) {
  const HostInput = resolveOptionalUi<HostInputComponent>('Input')
  if (HostInput) {
    return (
      <HostInput
        size='small'
        aria-label={ariaLabel}
        aria-invalid={invalid}
        placeholder={placeholder}
        maxLength={maxLength}
        value={value}
        onChange={onChange}
      />
    )
  }
  return (
    <SearchField
      aria-label={ariaLabel}
      aria-invalid={invalid}
      placeholder={placeholder}
      maxLength={maxLength}
      value={value}
      clearable={Boolean(placeholder)}
      clearLabel={t('search.clear')}
      onChange={onChange}
    />
  )
}

export function RuleEnableToggle({
  t,
  checked,
  onChange,
}: {
  readonly t: Copy
  readonly checked: boolean
  readonly onChange: (next: boolean) => void
}) {
  const HostSwitch = resolveOptionalUi<HostSwitchComponent>('Switch')
  if (HostSwitch) {
    return (
      <HostSwitch
        size='small'
        checked={checked}
        aria-label={t('rules.enable')}
        title={t('rules.enable')}
        onChange={onChange}
      />
    )
  }
  return (
    <Button
      variant={checked ? 'secondary' : 'ghost'}
      presentation='icon'
      className='cx-rules-toggle-btn'
      aria-label={t('rules.enable')}
      aria-pressed={checked}
      title={t('rules.enable')}
      onClick={() => onChange(!checked)}
    >
      <Icon name={checked ? 'success' : 'host:close'} className='cx-rules-btn-icon' aria-hidden='true' />
    </Button>
  )
}

export function RuleDeleteButton({
  t,
  onClick,
}: {
  readonly t: Copy
  readonly onClick: () => void
}) {
  const HostIconButton = resolveOptionalUi<HostIconButtonComponent>('IconButton')
  if (HostIconButton) {
    return (
      <HostIconButton
        size='small'
        tone='danger'
        label={t('rules.delete')}
        icon={<Icon name='host:delete' className='cx-rules-btn-icon' aria-hidden='true' />}
        onClick={onClick}
      />
    )
  }
  return (
    <Button
      variant='ghost'
      presentation='icon'
      className='cx-rules-delete-btn'
      aria-label={t('rules.delete')}
      title={t('rules.delete')}
      onClick={onClick}
    >
      <Icon name='host:delete' className='cx-rules-btn-icon' aria-hidden='true' />
    </Button>
  )
}
