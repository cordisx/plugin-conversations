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

const { Button, Card, EmptyState, Icon, SearchField, Select, SelectionRail, Stack, StatusBadge, Text } = cordisxUi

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
  const tabOptions = useMemo(
    () => [
      { value: 'sidebar', label: t('rules.tab.sidebar') },
      { value: 'folding', label: t('rules.tab.folding') },
    ],
    [t],
  )
  const modeOptions = useMemo(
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

  const handleModeChange = (nextValue: string) => {
    if (!onChangeConfig) return
    const nextMode: DisplayRulesMode = nextValue === 'whitelist' ? 'whitelist' : 'blacklist'
    if (nextMode === mode) return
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
      <Stack direction='column' gap='medium'>
        {hasSidebarTab && (
          <SelectionRail
            aria-label={t('rules.title')}
            layout='horizontal'
            value={activeTab}
            options={tabOptions}
            onChange={next => setActiveTab(next === 'folding' ? 'folding' : 'sidebar')}
          />
        )}

        {!isFoldingTab
          ? (
            <>
              <div className='cx-rules-mode-section'>
                <SelectionRail
                  aria-label={t('rules.mode.label')}
                  layout='horizontal'
                  value={mode}
                  options={modeOptions}
                  onChange={handleModeChange}
                />
              </div>

              <Card as='section' className='cx-rules-composer-card'>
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
                      density='compact'
                      value={target}
                      options={targetOptions}
                      onChange={next => setTarget(next as DisplayRuleTarget)}
                    />
                    <Select
                      aria-label={t('rules.match.contains')}
                      density='compact'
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
                      disabled={!sidebarValidation.valid || rules.length >= MAX_DISPLAY_RULES}
                    >
                      {t('rules.add')}
                    </Button>
                  </div>
                  {draftError && <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{draftError}</Text>}
                </form>
              </Card>

              <div className='cx-rules-list' role='list' aria-label={t('rules.title')}>
                {rules.length === 0
                  ? (
                    <EmptyState
                      className='cx-rules-empty-state'
                      title={mode === 'whitelist' ? t('rules.mode.whitelist') : t('rules.mode.blacklist')}
                      description={t('rules.empty')}
                    />
                  )
                  : rules.map(rule => {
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
                            className='cx-menu-icon'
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
                          <Icon name='host:delete' className='cx-menu-icon' aria-hidden='true' />
                        </Button>
                      </div>
                    )
                  })}
              </div>
            </>
          )
          : (
            <>
              <Text as='p' tone='muted' className='cx-rules-error'>{t('rules.folding.desc')}</Text>
              <Card as='section' className='cx-rules-composer-card'>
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
                      density='compact'
                      value={foldingField}
                      options={foldingFieldOptions}
                      onChange={next => setFoldingField(next as TurnFoldingRuleField)}
                    />
                    <Select
                      aria-label={t('rules.match.contains')}
                      density='compact'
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
                      disabled={!foldingValidation.valid || foldingRules.length >= MAX_TURN_FOLDING_RULES}
                    >
                      {t('rules.add')}
                    </Button>
                  </div>
                  {foldingError && (
                    <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{foldingError}</Text>
                  )}
                </form>
              </Card>

              <div className='cx-rules-list' role='list' aria-label={t('rules.tab.folding')}>
                {foldingRules.length === 0
                  ? (
                    <EmptyState
                      className='cx-rules-empty-state'
                      title={t('rules.tab.folding')}
                      description={t('rules.folding.empty')}
                    />
                  )
                  : foldingRules.map(rule => {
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
                            className='cx-menu-icon'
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
                          <Icon name='host:delete' className='cx-menu-icon' aria-hidden='true' />
                        </Button>
                      </div>
                    )
                  })}
              </div>
            </>
          )}
      </Stack>
    </div>
  )

  const actions = (
    <>
      {isFoldingTab
        ? (
          <Button variant='ghost' onClick={() => setFoldingRules(resetTurnFoldingRules())}>
            {t('rules.folding.reset')}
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
      <Button variant='secondary' onClick={onClose}>
        {t('rules.done')}
      </Button>
    </>
  )

  const dialogTitle = isFoldingTab ? t('rules.tab.folding') : t('rules.title')
  const dialogDesc = isFoldingTab ? t('rules.folding.desc') : t('rules.desc')

  const HostDialog = resolveHostDialog()
  if (HostDialog) {
    return (
      <HostDialog
        open={open}
        width='medium'
        title={dialogTitle}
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
        <h3 className='cx-pane-title'>{dialogTitle}</h3>
        <Text as='p' tone='muted'>{dialogDesc}</Text>
        {body}
        <div className='cx-queued-actions'>{actions}</div>
      </div>
    </div>
  )
}
