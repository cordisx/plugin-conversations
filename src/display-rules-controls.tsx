import type { ComponentType, ReactNode } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { IconName } from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { SidebarRuleTarget } from './organization-hidden-rules.js'

const { Button, Icon, SearchField } = cordisxUi

export type HostInputComponent = ComponentType<{
  readonly size?: 'small' | 'medium'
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

export const SIDEBAR_TARGET_ICON: Readonly<Record<SidebarRuleTarget, IconName>> = {
  group: 'host:layers',
  device: 'host:monitor',
  title: 'host:chat',
  cwd: 'host:folder',
  runtime: 'runtime',
  provider: 'host:model-services',
  model: 'host:bolt',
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
