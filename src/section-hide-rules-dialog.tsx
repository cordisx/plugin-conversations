import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { IconName, SelectOption } from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import {
  createSectionHideRuleId,
  isDevicePresenceMatch,
  MAX_SECTION_HIDE_RULE_PATTERN_LENGTH,
  MAX_SECTION_HIDE_RULES,
  type SectionHideRule,
  type SectionHideRuleMatch,
  type SectionHideRuleTarget,
  validateSectionHideRule,
} from './organization-hidden-rules.js'
import './sidebar-hidden.css'

const { Button, Dialog, EmptyState, Icon, SearchField, Select, Stack, StatusBadge, Text } = cordisxUi

type HostInputComponent = ComponentType<{
  readonly size?: 'small' | 'medium'
  readonly value?: string
  readonly placeholder?: string
  readonly maxLength?: number
  readonly 'aria-label'?: string
  readonly 'aria-invalid'?: boolean
  readonly onChange?: (value: string) => void
}>

type HostSwitchComponent = ComponentType<{
  readonly checked: boolean
  readonly size?: 'small' | 'medium'
  readonly 'aria-label'?: string
  readonly title?: string
  readonly onChange: (checked: boolean) => void
}>

type HostIconButtonComponent = ComponentType<{
  readonly icon: ReactNode
  readonly label: string
  readonly tone?: 'default' | 'danger'
  readonly size?: 'small' | 'medium'
  readonly onClick?: () => void
}>

function resolveOptionalUi<T>(name: string): T | undefined {
  const candidate = Reflect.get(cordisxUi, name)
  return typeof candidate === 'function' ? (candidate as T) : undefined
}

const TARGET_ICON: Readonly<Record<SectionHideRuleTarget, IconName>> = {
  device: 'host:monitor',
  title: 'host:chat',
  cwd: 'host:folder',
  runtime: 'runtime',
  provider: 'host:model-services',
  model: 'host:bolt',
}

const TARGET_OPTIONS: readonly { readonly value: SectionHideRuleTarget; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'device', labelKey: 'rules.target.device' },
  { value: 'title', labelKey: 'rules.target.title' },
  { value: 'cwd', labelKey: 'rules.target.cwd' },
  { value: 'runtime', labelKey: 'rules.target.runtime' },
  { value: 'provider', labelKey: 'rules.target.provider' },
  { value: 'model', labelKey: 'rules.target.model' },
]

const TEXT_MATCH_OPTIONS: readonly { readonly value: SectionHideRuleMatch; readonly labelKey: Parameters<Copy>[0] }[] =
  [
    { value: 'contains', labelKey: 'rules.match.contains' },
    { value: 'prefix', labelKey: 'rules.match.prefix' },
    { value: 'exact', labelKey: 'rules.match.exact' },
    { value: 'regex', labelKey: 'rules.match.regex' },
  ]

const DEVICE_MATCH_OPTIONS: readonly {
  readonly value: SectionHideRuleMatch
  readonly labelKey: Parameters<Copy>[0]
}[] = [
  { value: 'remote', labelKey: 'rules.match.remote' },
  { value: 'local', labelKey: 'rules.match.local' },
  ...TEXT_MATCH_OPTIONS,
]

export function SectionHideRulesDialog({
  t,
  open,
  section,
  rules,
  remotePeers = [],
  onChangeRules,
  onClose,
}: {
  readonly t: Copy
  readonly open: boolean
  readonly section: { readonly id: string; readonly label: string } | null
  readonly rules: readonly SectionHideRule[]
  readonly remotePeers?: readonly MeshPeerDescriptor[]
  readonly onChangeRules: (sectionId: string, next: readonly SectionHideRule[]) => void
  readonly onClose: () => void
}) {
  const HostInput = resolveOptionalUi<HostInputComponent>('Input')
  const HostSwitch = resolveOptionalUi<HostSwitchComponent>('Switch')
  const HostIconButton = resolveOptionalUi<HostIconButtonComponent>('IconButton')

  const [target, setTarget] = useState<SectionHideRuleTarget>('device')
  const [match, setMatch] = useState<SectionHideRuleMatch>('remote')
  const [pattern, setPattern] = useState('')
  const [draftError, setDraftError] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (!open) return
    setTarget('device')
    setMatch('remote')
    setPattern('')
    setDraftError(undefined)
  }, [open, section?.id])

  const targetOptions = useMemo(
    () =>
      TARGET_OPTIONS.map(opt => ({
        value: opt.value,
        label: t(opt.labelKey),
        prefixIcon: <Icon name={TARGET_ICON[opt.value]} className='cx-section-hide-icon' aria-hidden='true' />,
      })) as readonly SelectOption[],
    [t],
  )
  const matchOptions = useMemo(
    () =>
      (target === 'device' ? DEVICE_MATCH_OPTIONS : TEXT_MATCH_OPTIONS)
        .map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
    [target, t],
  )

  if (!open || !section) return null

  const needsPattern = !isDevicePresenceMatch(match)
  const validation = validateSectionHideRule({ target, match, pattern })

  const formatError = (reason?: 'empty' | 'too-long' | 'invalid-regex' | 'invalid-match') =>
    reason === 'invalid-regex'
      ? t('rules.pattern.invalid')
      : reason === 'too-long'
      ? t('rules.pattern.too.long')
      : t('rules.pattern.empty')

  const addRule = (nextTarget: SectionHideRuleTarget, nextMatch: SectionHideRuleMatch, nextPattern: string) => {
    const check = validateSectionHideRule({ target: nextTarget, match: nextMatch, pattern: nextPattern })
    if (!check.valid) {
      setDraftError(formatError(check.reason))
      return
    }
    if (rules.length >= MAX_SECTION_HIDE_RULES) return
    const cleanPattern = isDevicePresenceMatch(nextMatch) ? '' : nextPattern.trim()
    const duplicate = rules.some(
      r =>
        r.target === nextTarget
        && r.match === nextMatch
        && r.pattern.toLowerCase() === cleanPattern.toLowerCase(),
    )
    if (duplicate) {
      onChangeRules(
        section.id,
        rules.map(r =>
          r.target === nextTarget && r.match === nextMatch && r.pattern.toLowerCase() === cleanPattern.toLowerCase()
            ? { ...r, enabled: true }
            : r
        ),
      )
      setDraftError(undefined)
      return
    }
    onChangeRules(section.id, [
      ...rules,
      {
        id: createSectionHideRuleId(),
        enabled: true,
        target: nextTarget,
        match: nextMatch,
        pattern: cleanPattern,
      },
    ])
    setPattern('')
    setDraftError(undefined)
  }

  const updateRule = (id: string, patch: Partial<SectionHideRule>) => {
    onChangeRules(section.id, rules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)))
  }

  const removeRule = (id: string) => {
    onChangeRules(section.id, rules.filter(rule => rule.id !== id))
  }

  const targetLabel = (value: SectionHideRuleTarget) => {
    const opt = TARGET_OPTIONS.find(o => o.value === value)
    return opt ? t(opt.labelKey) : value
  }
  const matchLabel = (value: SectionHideRuleMatch) => {
    const opt = DEVICE_MATCH_OPTIONS.find(o => o.value === value)
    return opt ? t(opt.labelKey) : value
  }

  const hasRemotePreset = rules.some(r => r.enabled && r.target === 'device' && r.match === 'remote')
  const availablePeerPresets = remotePeers.slice(0, 6).filter(
    peer => !rules.some(r => r.enabled && r.target === 'device' && r.match === 'exact' && r.pattern === peer.nodeId),
  )
  const hasPresets = !hasRemotePreset || availablePeerPresets.length > 0

  const renderPatternInput = (inputProps: {
    readonly value: string
    readonly ariaLabel: string
    readonly placeholder?: string
    readonly invalid?: boolean
    readonly onChange: (next: string) => void
  }) =>
    HostInput
      ? (
        <HostInput
          size='small'
          aria-label={inputProps.ariaLabel}
          aria-invalid={inputProps.invalid}
          placeholder={inputProps.placeholder}
          maxLength={MAX_SECTION_HIDE_RULE_PATTERN_LENGTH}
          value={inputProps.value}
          onChange={inputProps.onChange}
        />
      )
      : (
        <SearchField
          aria-label={inputProps.ariaLabel}
          aria-invalid={inputProps.invalid}
          placeholder={inputProps.placeholder}
          maxLength={MAX_SECTION_HIDE_RULE_PATTERN_LENGTH}
          value={inputProps.value}
          clearable
          clearLabel={t('search.clear')}
          onChange={inputProps.onChange}
        />
      )

  const targetSelect = (
    <Select
      aria-label={t('rules.target.device')}
      density='compact'
      value={target}
      options={targetOptions}
      {...({
        prefixIcon: <Icon name={TARGET_ICON[target]} className='cx-section-hide-icon' aria-hidden='true' />,
      } as Record<string, unknown>)}
      onChange={next => {
        const nextTarget = next as SectionHideRuleTarget
        setTarget(nextTarget)
        if (nextTarget !== 'device' && isDevicePresenceMatch(match)) setMatch('contains')
        setDraftError(undefined)
      }}
    />
  )

  const matchSelect = (
    <Select
      aria-label={t('rules.match.contains')}
      density='compact'
      value={match}
      options={matchOptions}
      onChange={next => {
        setMatch(next as SectionHideRuleMatch)
        setDraftError(undefined)
      }}
    />
  )

  const addButton = (
    <Button
      type='submit'
      variant='primary'
      disabled={!validation.valid || rules.length >= MAX_SECTION_HIDE_RULES}
    >
      <Icon name='host:new' className='cx-section-hide-btn-icon' aria-hidden='true' />
      <span>{t('rules.add')}</span>
    </Button>
  )

  return (
    <Dialog
      open={open}
      tone='neutral'
      width='medium'
      title={t('group.hide.rules.title')}
      description={t('group.hide.rules.desc', { group: section.label })}
      actions={
        <>
          {rules.length > 0 && (
            <Button variant='ghost' onClick={() => onChangeRules(section.id, [])}>
              {t('rules.clear.all')}
            </Button>
          )}
          <Button variant='primary' onClick={onClose}>
            {t('rules.done')}
          </Button>
        </>
      }
      onClose={() => onClose()}
    >
      <Stack
        direction='column'
        gap='medium'
        data-section-hide-rules-dialog='true'
        data-section-id={section.id}
      >
        {hasPresets && (
          <Stack direction='row' gap='small' wrap role='group' aria-label={t('group.hide.rules.title')}>
            {!hasRemotePreset && (
              <Button
                variant='secondary'
                data-hide-preset='remote'
                onClick={() => addRule('device', 'remote', '')}
              >
                <Icon name='host:nodes' className='cx-section-hide-btn-icon' aria-hidden='true' />
                <span>{t('group.hide.rules.preset.remote')}</span>
              </Button>
            )}
            {availablePeerPresets.map(peer => (
              <Button
                key={peer.nodeId}
                variant='secondary'
                data-hide-preset={`device:${peer.nodeId}`}
                onClick={() => addRule('device', 'exact', peer.nodeId)}
              >
                <Icon name='host:monitor' className='cx-section-hide-btn-icon' aria-hidden='true' />
                <span>{t('group.hide.rules.preset.device', { device: peer.displayName })}</span>
              </Button>
            ))}
          </Stack>
        )}

        <form
          className='cx-section-hide-form'
          onSubmit={event => {
            event.preventDefault()
            addRule(target, match, pattern)
          }}
        >
          {needsPattern
            ? (
              <>
                <div className='cx-section-hide-selects'>
                  {targetSelect}
                  {matchSelect}
                </div>
                <div className='cx-section-hide-input-row'>
                  <div className='cx-section-hide-pattern'>
                    {renderPatternInput({
                      value: pattern,
                      ariaLabel: t('rules.pattern.placeholder'),
                      placeholder: t('rules.pattern.placeholder'),
                      onChange: next => {
                        setPattern(next)
                        setDraftError(undefined)
                      },
                    })}
                  </div>
                  {addButton}
                </div>
              </>
            )
            : (
              <div className='cx-section-hide-inline-row'>
                {targetSelect}
                {matchSelect}
                {addButton}
              </div>
            )}
          {draftError && <Text as='p' tone='danger' role='alert' className='cx-section-hide-error'>{draftError}</Text>}
        </form>

        {rules.length === 0
          ? (
            <EmptyState
              data-section-hide-rules-empty='true'
              title={t('group.hide.rules.empty.title')}
              description={t('group.hide.rules.empty')}
            />
          )
          : (
            <div className='cx-section-hide-list' role='list' aria-label={t('group.hide.rules.title')}>
              {rules.map(rule => {
                const check = validateSectionHideRule(rule)
                const staticRule = isDevicePresenceMatch(rule.match)
                return (
                  <div
                    key={rule.id}
                    className='cx-section-hide-row'
                    role='listitem'
                    data-hide-rule-id={rule.id}
                    data-rule-enabled={rule.enabled ? 'true' : 'false'}
                    data-rule-invalid={!check.valid ? 'true' : undefined}
                  >
                    {HostSwitch
                      ? (
                        <HostSwitch
                          size='small'
                          checked={rule.enabled}
                          aria-label={t('rules.enable')}
                          title={t('rules.enable')}
                          onChange={checked => updateRule(rule.id, { enabled: checked })}
                        />
                      )
                      : (
                        <Button
                          variant={rule.enabled ? 'secondary' : 'ghost'}
                          presentation='icon'
                          aria-label={t('rules.enable')}
                          aria-pressed={rule.enabled}
                          title={t('rules.enable')}
                          onClick={() => updateRule(rule.id, { enabled: !rule.enabled })}
                        >
                          <Icon
                            name={rule.enabled ? 'success' : 'host:close'}
                            className='cx-section-hide-icon'
                            aria-hidden='true'
                          />
                        </Button>
                      )}
                    <Icon name={TARGET_ICON[rule.target]} className='cx-section-hide-row-icon' aria-hidden='true' />
                    <div className='cx-section-hide-badges'>
                      <StatusBadge tone='neutral'>{targetLabel(rule.target)}</StatusBadge>
                      <StatusBadge tone={staticRule ? 'info' : 'neutral'}>{matchLabel(rule.match)}</StatusBadge>
                    </div>
                    <div className='cx-section-hide-row-value'>
                      {staticRule
                        ? null
                        : renderPatternInput({
                          value: rule.pattern,
                          ariaLabel: t('rules.pattern.placeholder'),
                          invalid: !check.valid,
                          onChange: next => updateRule(rule.id, { pattern: next }),
                        })}
                    </div>
                    {HostIconButton
                      ? (
                        <HostIconButton
                          size='small'
                          tone='danger'
                          label={t('rules.delete')}
                          icon={<Icon name='host:delete' className='cx-section-hide-icon' aria-hidden='true' />}
                          onClick={() => removeRule(rule.id)}
                        />
                      )
                      : (
                        <Button
                          variant='ghost'
                          presentation='icon'
                          aria-label={t('rules.delete')}
                          title={t('rules.delete')}
                          onClick={() => removeRule(rule.id)}
                        >
                          <Icon name='host:delete' className='cx-section-hide-icon' aria-hidden='true' />
                        </Button>
                      )}
                  </div>
                )
              })}
            </div>
          )}
      </Stack>
    </Dialog>
  )
}
