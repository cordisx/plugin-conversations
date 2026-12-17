import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { Copy } from './locales.js'
import {
  createRuleId,
  type DisplayRuleMatch,
  type DisplayRulesMode,
  type DisplayRuleTarget,
  MAX_DISPLAY_RULE_PATTERN_LENGTH,
  MAX_DISPLAY_RULES,
  type SidebarDisplayRule,
  type SidebarDisplayRulesConfig,
  validateDisplayRulePattern,
} from './sidebar-display-rules.js'
import {
  MAX_TURN_FOLDING_RULES,
  readTurnFoldingRules,
  resetTurnFoldingRules,
  subscribeTurnFoldingRules,
  type TurnFoldingRule,
  type TurnFoldingRuleField,
  type TurnFoldingRuleMatch,
  writeTurnFoldingRules,
} from './turn-folding-rules.js'
import './display-rules.css'

const { Button, Icon, SearchField, Select, StatusBadge, Text } = cordisxUi

type HostDialogComponent = ComponentType<{
  readonly open: boolean
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly tone?: 'neutral' | 'danger'
  readonly width?: 'small' | 'medium'
  readonly children?: ReactNode
  readonly actions?: ReactNode
  readonly onClose: (reason: string) => void
}>

function resolveHostDialog(): HostDialogComponent | undefined {
  const candidate = Reflect.get(cordisxUi, 'Dialog')
  return typeof candidate === 'function' ? candidate as HostDialogComponent : undefined
}

function SlidersIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 4.25H13.5M2.5 8H13.5M2.5 11.75H13.5'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
      />
      <circle
        cx='5.5'
        cy='4.25'
        r='1.5'
        fill='var(--cx-surface-raised, Canvas)'
        stroke='currentColor'
        strokeWidth='1.35'
      />
      <circle
        cx='10.5'
        cy='8'
        r='1.5'
        fill='var(--cx-surface-raised, Canvas)'
        stroke='currentColor'
        strokeWidth='1.35'
      />
      <circle
        cx='6.5'
        cy='11.75'
        r='1.5'
        fill='var(--cx-surface-raised, Canvas)'
        stroke='currentColor'
        strokeWidth='1.35'
      />
    </svg>
  )
}

function SidebarFilterTabIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 3.5H13.5L9.5 8.2V12.25L6.5 13.5V8.2L2.5 3.5Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function FoldingTabIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3 5.25L8 2.75L13 5.25L8 7.75L3 5.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path
        d='M3 8.5L8 11L13 8.5M3 11.25L8 13.75L13 11.25'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function BlacklistModeIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.35' />
      <path d='M4.2 4.2L11.8 11.8' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
    </svg>
  )
}

function WhitelistModeIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M5.5 8.1L7.25 9.85L10.75 6.35'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function PlusIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M8 3.25V12.75M3.25 8H12.75' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
  )
}

function CheckIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.5 8.4L6.6 11.5L12.75 5.25'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

const TARGET_OPTION_KEYS: readonly { readonly value: DisplayRuleTarget; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'group', labelKey: 'rules.target.group' },
  { value: 'title', labelKey: 'rules.target.title' },
  { value: 'cwd', labelKey: 'rules.target.cwd' },
  { value: 'runtime', labelKey: 'rules.target.runtime' },
  { value: 'provider', labelKey: 'rules.target.provider' },
]

const MATCH_OPTION_KEYS: readonly { readonly value: DisplayRuleMatch; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'contains', labelKey: 'rules.match.contains' },
  { value: 'prefix', labelKey: 'rules.match.prefix' },
  { value: 'exact', labelKey: 'rules.match.exact' },
  { value: 'regex', labelKey: 'rules.match.regex' },
]

const FOLDING_FIELD_KEYS: readonly {
  readonly value: TurnFoldingRuleField
  readonly labelKey: Parameters<Copy>[0]
}[] = [
  { value: 'toolName', labelKey: 'rules.folding.field.tool-name' },
  { value: 'command', labelKey: 'rules.folding.field.command' },
  { value: 'summary', labelKey: 'rules.folding.field.summary' },
]

export function DisplayRulesActiveBar({
  t,
  mode = 'blacklist',
  totalHiddenCount,
  activeRuleCount,
  bypass,
  onToggleBypass,
  onOpenManage,
}: {
  readonly t: Copy
  readonly mode?: DisplayRulesMode
  readonly totalHiddenCount: number
  readonly activeRuleCount: number
  readonly bypass: boolean
  readonly onToggleBypass: () => void
  readonly onOpenManage: () => void
}) {
  if (activeRuleCount === 0 || (!bypass && totalHiddenCount === 0)) return null

  return (
    <div
      className='cx-rules-active-bar'
      role='status'
      data-rules-bar='true'
      data-rules-mode={mode}
      data-bypass={bypass ? 'true' : undefined}
    >
      <span className='cx-rules-active-summary'>
        {bypass
          ? t('rules.banner.bypassed')
          : `${t('rules.banner.hidden.prefix')} ${totalHiddenCount} ${t('rules.banner.hidden.suffix')}`}
      </span>
      <span className='cx-rules-active-actions'>
        <Button
          variant='ghost'
          className='cx-rules-chip-btn'
          data-rules-action='manage'
          onClick={onOpenManage}
        >
          {t('rules.banner.manage')}
        </Button>
        <Button
          variant='ghost'
          className='cx-rules-chip-btn'
          data-rules-action='toggle-bypass'
          onClick={onToggleBypass}
        >
          {bypass ? t('rules.banner.restore') : t('rules.banner.show.all')}
        </Button>
      </span>
    </div>
  )
}

export function DisplayRulesDialog({
  t,
  open,
  config,
  onChangeConfig,
  initialTab = 'sidebar',
  onClose,
}: {
  readonly t: Copy
  readonly open: boolean
  readonly config?: SidebarDisplayRulesConfig
  readonly onChangeConfig?: (next: SidebarDisplayRulesConfig) => void
  readonly initialTab?: 'sidebar' | 'folding'
  readonly onClose: () => void
}) {
  const hasSidebarTab = Boolean(config && onChangeConfig)
  const HostDialog = resolveHostDialog()
  const [activeTab, setActiveTab] = useState<'sidebar' | 'folding'>(hasSidebarTab ? initialTab : 'folding')
  const [target, setTarget] = useState<DisplayRuleTarget>('group')
  const [match, setMatch] = useState<DisplayRuleMatch>('contains')
  const [pattern, setPattern] = useState('')
  const [draftError, setDraftError] = useState<string | undefined>(undefined)

  const [foldingRules, setFoldingRules] = useState<readonly TurnFoldingRule[]>(() => readTurnFoldingRules())
  const [foldingField, setFoldingField] = useState<TurnFoldingRuleField>('toolName')
  const [foldingMatch, setFoldingMatch] = useState<TurnFoldingRuleMatch>('contains')
  const [foldingPattern, setFoldingPattern] = useState('')
  const [foldingError, setFoldingError] = useState<string | undefined>(undefined)

  useEffect(() => subscribeTurnFoldingRules(() => setFoldingRules(readTurnFoldingRules())), [])

  useEffect(() => {
    if (!open) return
    setActiveTab(hasSidebarTab ? initialTab : 'folding')
    setDraftError(undefined)
    setFoldingError(undefined)
    setFoldingRules(readTurnFoldingRules())
  }, [open, hasSidebarTab, initialTab])

  useEffect(() => {
    if (!open || HostDialog || typeof window === 'undefined') return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, HostDialog, onClose])

  const targetOptions = useMemo(
    () => TARGET_OPTION_KEYS.map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
    [t],
  )
  const matchOptions = useMemo(
    () => MATCH_OPTION_KEYS.map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
    [t],
  )
  const foldingFieldOptions = useMemo(
    () => FOLDING_FIELD_KEYS.map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
    [t],
  )
  const modeOptions = useMemo<
    readonly { readonly value: DisplayRulesMode; readonly label: string; readonly description: string }[]
  >(
    () => [
      { value: 'blacklist', label: t('rules.mode.blacklist'), description: t('rules.mode.blacklist.desc') },
      { value: 'whitelist', label: t('rules.mode.whitelist'), description: t('rules.mode.whitelist.desc') },
    ],
    [t],
  )

  if (!open) return null

  const mode = config?.mode ?? 'blacklist'
  const rules = config?.rules ?? []
  const sidebarValidation = validateDisplayRulePattern(match, pattern)
  const foldingValidation = validateDisplayRulePattern(foldingMatch, foldingPattern)

  const formatValidationError = (reason?: 'empty' | 'too-long' | 'invalid-regex') =>
    reason === 'invalid-regex'
      ? t('rules.pattern.invalid')
      : reason === 'too-long'
      ? t('rules.pattern.too.long')
      : t('rules.pattern.empty')

  const handleModeChange = (nextMode: DisplayRulesMode) => {
    if (!onChangeConfig || nextMode === mode) return
    const nextAction = nextMode === 'whitelist' ? 'only' : 'hide'
    onChangeConfig({ mode: nextMode, rules: rules.map(rule => ({ ...rule, action: nextAction })) })
  }

  const addNewSidebarRule = () => {
    if (!onChangeConfig) return
    const check = validateDisplayRulePattern(match, pattern)
    if (!check.valid) {
      setDraftError(formatValidationError(check.reason))
      return
    }
    if (rules.length >= MAX_DISPLAY_RULES) return
    const nextRule: SidebarDisplayRule = {
      id: createRuleId(),
      enabled: true,
      target,
      action: mode === 'whitelist' ? 'only' : 'hide',
      match,
      pattern: pattern.trim(),
    }
    onChangeConfig({ mode, rules: [...rules, nextRule] })
    setPattern('')
    setDraftError(undefined)
  }

  const updateSidebarRule = (id: string, patch: Partial<SidebarDisplayRule>) => {
    onChangeConfig?.({ mode, rules: rules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)) })
  }

  const removeSidebarRule = (id: string) => {
    onChangeConfig?.({ mode, rules: rules.filter(rule => rule.id !== id) })
  }

  const persistFoldingRules = (next: readonly TurnFoldingRule[]) => {
    setFoldingRules(next)
    writeTurnFoldingRules(next)
  }

  const addNewFoldingRule = () => {
    const check = validateDisplayRulePattern(foldingMatch, foldingPattern)
    if (!check.valid) {
      setFoldingError(formatValidationError(check.reason))
      return
    }
    if (foldingRules.length >= MAX_TURN_FOLDING_RULES) return
    const clean = foldingPattern.trim()
    const nextRule: TurnFoldingRule = {
      id: createRuleId(),
      enabled: true,
      label: clean,
      field: foldingField,
      match: foldingMatch,
      pattern: clean,
    }
    persistFoldingRules([...foldingRules, nextRule])
    setFoldingPattern('')
    setFoldingError(undefined)
  }

  const updateFoldingRule = (id: string, patch: Partial<TurnFoldingRule>) => {
    persistFoldingRules(foldingRules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)))
  }

  const removeFoldingRule = (id: string) => {
    persistFoldingRules(foldingRules.filter(rule => rule.id !== id))
  }

  const targetLabel = (value: DisplayRuleTarget) => {
    const found = TARGET_OPTION_KEYS.find(o => o.value === value)
    return found ? t(found.labelKey) : value
  }
  const matchLabel = (value: DisplayRuleMatch) => {
    const found = MATCH_OPTION_KEYS.find(o => o.value === value)
    return found ? t(found.labelKey) : value
  }
  const fieldLabel = (value: TurnFoldingRuleField) => {
    const found = FOLDING_FIELD_KEYS.find(o => o.value === value)
    return found ? t(found.labelKey) : value
  }

  const isFoldingTab = activeTab === 'folding' || !hasSidebarTab

  const body = (
    <div
      className='cx-rules-dialog-body'
      data-display-rules-dialog='true'
      data-rules-tab={isFoldingTab ? 'folding' : 'sidebar'}
      data-rules-mode={mode}
    >
      {hasSidebarTab && (
        <div
          className='cx-rules-tabs'
          role='tablist'
          aria-label={t('rules.title')}
          data-rules-tablist='true'
        >
          <button
            type='button'
            role='tab'
            className='cx-rules-tab'
            aria-selected={!isFoldingTab}
            data-active={!isFoldingTab ? 'true' : undefined}
            data-rules-tab-trigger='sidebar'
            onClick={() => setActiveTab('sidebar')}
          >
            <SidebarFilterTabIcon className='cx-rules-tab-icon' />
            <span className='cx-rules-tab-label'>{t('rules.tab.sidebar')}</span>
            {rules.length > 0 && <span className='cx-rules-tab-count'>{rules.length}</span>}
          </button>
          <button
            type='button'
            role='tab'
            className='cx-rules-tab'
            aria-selected={isFoldingTab}
            data-active={isFoldingTab ? 'true' : undefined}
            data-rules-tab-trigger='folding'
            onClick={() => setActiveTab('folding')}
          >
            <FoldingTabIcon className='cx-rules-tab-icon' />
            <span className='cx-rules-tab-label'>{t('rules.tab.folding')}</span>
            {foldingRules.length > 0 && <span className='cx-rules-tab-count'>{foldingRules.length}</span>}
          </button>
        </div>
      )}

      {!isFoldingTab
        ? (
          <div className='cx-rules-panel' role='tabpanel' aria-label={t('rules.tab.sidebar')}>
            <div
              className='cx-rules-mode-grid'
              role='radiogroup'
              aria-label={t('rules.mode.label')}
              data-rules-mode-grid='true'
            >
              {modeOptions.map(opt => {
                const selected = mode === opt.value
                return (
                  <button
                    key={opt.value}
                    type='button'
                    role='radio'
                    aria-checked={selected}
                    className='cx-rules-mode-card'
                    data-active={selected ? 'true' : undefined}
                    data-rules-mode-option={opt.value}
                    onClick={() => handleModeChange(opt.value)}
                  >
                    <span className='cx-rules-mode-card-head'>
                      <span className='cx-rules-mode-card-icon-wrap' aria-hidden='true'>
                        {opt.value === 'whitelist'
                          ? <WhitelistModeIcon className='cx-rules-mode-card-icon' />
                          : <BlacklistModeIcon className='cx-rules-mode-card-icon' />}
                      </span>
                      <span className='cx-rules-mode-card-title'>{opt.label}</span>
                      <span className='cx-rules-mode-indicator' aria-hidden='true' />
                    </span>
                    <span className='cx-rules-mode-card-desc'>{opt.description}</span>
                  </button>
                )
              })}
            </div>

            <form
              className='cx-rules-add-form'
              onSubmit={event => {
                event.preventDefault()
                addNewSidebarRule()
              }}
            >
              <div className='cx-rules-add-selects'>
                <Select
                  aria-label={t('rules.target.group')}
                  value={target}
                  options={targetOptions}
                  onChange={next => setTarget(next as DisplayRuleTarget)}
                />
                <Select
                  aria-label={t('rules.match.contains')}
                  value={match}
                  options={matchOptions}
                  onChange={next => {
                    setMatch(next as DisplayRuleMatch)
                    setDraftError(undefined)
                  }}
                />
              </div>
              <div className='cx-rules-add-input-row'>
                <div className='cx-rules-pattern-field'>
                  <SearchField
                    aria-label={t('rules.pattern.placeholder')}
                    placeholder={t('rules.pattern.placeholder')}
                    maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
                    value={pattern}
                    clearable
                    clearLabel={t('search.clear')}
                    onChange={next => {
                      setPattern(next)
                      setDraftError(undefined)
                    }}
                  />
                </div>
                <Button
                  type='submit'
                  variant='primary'
                  className='cx-rules-add-btn'
                  disabled={!sidebarValidation.valid || rules.length >= MAX_DISPLAY_RULES}
                >
                  <span className='cx-rules-btn-content'>
                    <PlusIcon className='cx-rules-btn-icon' />
                    <span>{t('rules.add')}</span>
                  </span>
                </Button>
              </div>
              {draftError && <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{draftError}</Text>}
            </form>

            {rules.length === 0
              ? (
                <div className='cx-rules-empty' data-rules-empty='sidebar'>
                  <span className='cx-rules-empty-icon-wrap' aria-hidden='true'>
                    <SidebarFilterTabIcon className='cx-rules-empty-icon' />
                  </span>
                  <p className='cx-rules-empty-desc'>{t('rules.empty')}</p>
                </div>
              )
              : (
                <div className='cx-rules-list-card' role='list' aria-label={t('rules.title')}>
                  {rules.map(rule => {
                    const ruleCheck = validateDisplayRulePattern(rule.match, rule.pattern)
                    return (
                      <div
                        key={rule.id}
                        className='cx-rules-item'
                        role='listitem'
                        data-rule-id={rule.id}
                        data-rule-enabled={rule.enabled ? 'true' : 'false'}
                        data-rule-invalid={!ruleCheck.valid ? 'true' : undefined}
                      >
                        <Button
                          variant={rule.enabled ? 'secondary' : 'ghost'}
                          presentation='icon'
                          className='cx-rules-toggle-btn'
                          aria-label={t('rules.enable')}
                          aria-pressed={rule.enabled}
                          title={t('rules.enable')}
                          onClick={() => updateSidebarRule(rule.id, { enabled: !rule.enabled })}
                        >
                          <Icon
                            name={rule.enabled ? 'success' : 'host:close'}
                            className='cx-rules-btn-icon'
                            aria-hidden='true'
                          />
                        </Button>
                        <div className='cx-rules-item-badges'>
                          <StatusBadge tone={mode === 'whitelist' ? 'info' : 'neutral'}>
                            {targetLabel(rule.target)}
                          </StatusBadge>
                          <StatusBadge tone='neutral'>{matchLabel(rule.match)}</StatusBadge>
                        </div>
                        <div className='cx-rules-item-pattern'>
                          <SearchField
                            aria-label={t('rules.pattern.placeholder')}
                            aria-invalid={!ruleCheck.valid}
                            maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
                            value={rule.pattern}
                            onChange={next => updateSidebarRule(rule.id, { pattern: next })}
                          />
                        </div>
                        <Button
                          variant='ghost'
                          presentation='icon'
                          className='cx-rules-delete-btn'
                          aria-label={t('rules.delete')}
                          title={t('rules.delete')}
                          onClick={() => removeSidebarRule(rule.id)}
                        >
                          <Icon name='host:delete' className='cx-rules-btn-icon' aria-hidden='true' />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
          </div>
        )
        : (
          <div className='cx-rules-panel' role='tabpanel' aria-label={t('rules.tab.folding')}>
            <form
              className='cx-rules-add-form'
              onSubmit={event => {
                event.preventDefault()
                addNewFoldingRule()
              }}
            >
              <div className='cx-rules-add-selects'>
                <Select
                  aria-label={t('rules.folding.field.tool-name')}
                  value={foldingField}
                  options={foldingFieldOptions}
                  onChange={next => setFoldingField(next as TurnFoldingRuleField)}
                />
                <Select
                  aria-label={t('rules.match.contains')}
                  value={foldingMatch}
                  options={matchOptions}
                  onChange={next => {
                    setFoldingMatch(next as TurnFoldingRuleMatch)
                    setFoldingError(undefined)
                  }}
                />
              </div>
              <div className='cx-rules-add-input-row'>
                <div className='cx-rules-pattern-field'>
                  <SearchField
                    aria-label={t('rules.folding.pattern.placeholder')}
                    placeholder={t('rules.folding.pattern.placeholder')}
                    maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
                    value={foldingPattern}
                    clearable
                    clearLabel={t('search.clear')}
                    onChange={next => {
                      setFoldingPattern(next)
                      setFoldingError(undefined)
                    }}
                  />
                </div>
                <Button
                  type='submit'
                  variant='primary'
                  className='cx-rules-add-btn'
                  disabled={!foldingValidation.valid || foldingRules.length >= MAX_TURN_FOLDING_RULES}
                >
                  <span className='cx-rules-btn-content'>
                    <PlusIcon className='cx-rules-btn-icon' />
                    <span>{t('rules.add')}</span>
                  </span>
                </Button>
              </div>
              {foldingError && <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{foldingError}</Text>}
            </form>

            {foldingRules.length === 0
              ? (
                <div className='cx-rules-empty' data-rules-empty='folding'>
                  <span className='cx-rules-empty-icon-wrap' aria-hidden='true'>
                    <FoldingTabIcon className='cx-rules-empty-icon' />
                  </span>
                  <p className='cx-rules-empty-desc'>{t('rules.folding.empty')}</p>
                </div>
              )
              : (
                <div className='cx-rules-list-card' role='list' aria-label={t('rules.tab.folding')}>
                  {foldingRules.map(rule => {
                    const ruleCheck = validateDisplayRulePattern(rule.match, rule.pattern)
                    return (
                      <div
                        key={rule.id}
                        className='cx-rules-item'
                        role='listitem'
                        data-folding-rule-id={rule.id}
                        data-rule-enabled={rule.enabled ? 'true' : 'false'}
                        data-rule-invalid={!ruleCheck.valid ? 'true' : undefined}
                      >
                        <Button
                          variant={rule.enabled ? 'secondary' : 'ghost'}
                          presentation='icon'
                          className='cx-rules-toggle-btn'
                          aria-label={t('rules.enable')}
                          aria-pressed={rule.enabled}
                          title={t('rules.enable')}
                          onClick={() => updateFoldingRule(rule.id, { enabled: !rule.enabled })}
                        >
                          <Icon
                            name={rule.enabled ? 'success' : 'host:close'}
                            className='cx-rules-btn-icon'
                            aria-hidden='true'
                          />
                        </Button>
                        <div className='cx-rules-item-badges'>
                          {rule.builtIn && <StatusBadge tone='info'>{t('rules.folding.builtin')}</StatusBadge>}
                          <StatusBadge tone='neutral'>{fieldLabel(rule.field)}</StatusBadge>
                          <StatusBadge tone='neutral'>{matchLabel(rule.match)}</StatusBadge>
                        </div>
                        <div className='cx-rules-item-pattern'>
                          <SearchField
                            aria-label={t('rules.folding.pattern.placeholder')}
                            aria-invalid={!ruleCheck.valid}
                            maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
                            value={rule.pattern}
                            onChange={next => updateFoldingRule(rule.id, { pattern: next })}
                          />
                        </div>
                        <Button
                          variant='ghost'
                          presentation='icon'
                          className='cx-rules-delete-btn'
                          aria-label={t('rules.delete')}
                          title={t('rules.delete')}
                          onClick={() => removeFoldingRule(rule.id)}
                        >
                          <Icon name='host:delete' className='cx-rules-btn-icon' aria-hidden='true' />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
          </div>
        )}
    </div>
  )

  const actions = (
    <>
      {isFoldingTab
        ? (
          <Button variant='ghost' onClick={() => setFoldingRules(resetTurnFoldingRules())}>
            <span className='cx-rules-btn-content'>
              <Icon name='reset' className='cx-rules-btn-icon' aria-hidden='true' />
              <span>{t('rules.folding.reset')}</span>
            </span>
          </Button>
        )
        : rules.length > 0 && onChangeConfig && (
          <Button
            variant='ghost'
            onClick={() => onChangeConfig({ mode, rules: [] })}
          >
            {t('rules.clear.all')}
          </Button>
        )}
      <Button variant='primary' onClick={onClose}>
        <span className='cx-rules-btn-content'>
          <CheckIcon className='cx-rules-btn-icon' />
          <span>{t('rules.done')}</span>
        </span>
      </Button>
    </>
  )

  const dialogTitle = isFoldingTab ? t('rules.tab.folding') : t('rules.title')
  const dialogDesc = isFoldingTab ? t('rules.folding.desc') : t('rules.desc')
  const titleNode = (
    <span className='cx-rules-dialog-title'>
      <span className='cx-rules-dialog-title-icon' aria-hidden='true'>
        <SlidersIcon className='cx-rules-dialog-title-svg' />
      </span>
      <span className='cx-rules-dialog-title-text'>{dialogTitle}</span>
    </span>
  )

  if (HostDialog) {
    return (
      <HostDialog
        open={open}
        tone='neutral'
        width='medium'
        title={titleNode}
        description={dialogDesc}
        actions={actions}
        onClose={() => onClose()}
      >
        {body}
      </HostDialog>
    )
  }

  return (
    <div
      className='cx-fallback-dialog-backdrop'
      role='dialog'
      aria-modal='true'
      aria-label={dialogTitle}
    >
      <div className='cx-fallback-dialog cx-rules-fallback-dialog'>
        <div className='cx-rules-fallback-header'>
          <h2 className='cx-rules-fallback-title'>{titleNode}</h2>
          <p className='cx-rules-fallback-desc'>{dialogDesc}</p>
        </div>
        <div className='cx-rules-fallback-body'>{body}</div>
        <div className='cx-rules-fallback-actions'>{actions}</div>
      </div>
    </div>
  )
}
