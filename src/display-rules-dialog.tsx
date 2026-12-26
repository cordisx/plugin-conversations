import { useEffect, useMemo, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type { SelectOption } from 'cordisx/ui'
import { DisplayRulesActiveBar } from './display-rules-active-bar.js'
import {
  ACTIVITY_MATCHES,
  ActivityDayChips,
  ALL_MATCH_LABELS,
  DEVICE_MATCHES,
  FOLDING_FIELD_KEYS,
  GLOBAL_TARGETS,
  legacyConfigToState,
  resolveHostDialog,
  RuleDaysInput,
  RuleDeleteButton,
  RuleEnableToggle,
  RulePatternInput,
  RulesSectionHeader,
  SCOPED_TARGETS,
  SIDEBAR_TARGET_ICON,
  SidebarRulePresetsMenu,
  SidebarRulePresetsTrigger,
  stateToLegacyConfig,
  TEXT_MATCHES,
} from './display-rules-controls.js'
import type { Copy } from './locales.js'
import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import {
  createSidebarRuleId,
  GLOBAL_RULES_SCOPE,
  isActivityRuleMatch,
  isDevicePresenceMatch,
  isHiddenSubgroupSectionId,
  MAX_SIDEBAR_RULE_PATTERN_LENGTH,
  MAX_SIDEBAR_RULES,
  parseActivityRuleDays,
  type SidebarRule,
  type SidebarRuleAction,
  type SidebarRuleMatch,
  type SidebarRuleMode,
  type SidebarRulesState,
  type SidebarRuleTarget,
  validateSidebarRule,
} from './organization-hidden-rules.js'
import {
  createRuleId,
  MAX_DISPLAY_RULE_PATTERN_LENGTH,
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

const { Button, Icon, Select, StatusBadge, Text } = cordisxUi
export { DisplayRulesActiveBar }

export function DisplayRulesDialog({
  t,
  open,
  rulesState,
  onChangeRulesState,
  config,
  onChangeConfig,
  sections = [],
  initialScope = GLOBAL_RULES_SCOPE,
  remotePeers = [],
  initialTab = 'sidebar',
  onClose,
}: {
  readonly t: Copy
  readonly open: boolean
  readonly rulesState?: SidebarRulesState
  readonly onChangeRulesState?: (next: SidebarRulesState) => void
  readonly config?: SidebarDisplayRulesConfig
  readonly onChangeConfig?: (next: SidebarDisplayRulesConfig) => void
  readonly sections?: readonly { readonly id: string; readonly label: string }[]
  readonly initialScope?: string
  readonly remotePeers?: readonly MeshPeerDescriptor[]
  readonly initialTab?: 'sidebar' | 'folding'
  readonly onClose: () => void
}) {
  const hasUnified = Boolean(rulesState && onChangeRulesState)
  const hasSidebarTab = hasUnified || Boolean(config && onChangeConfig)
  const HostDialog = resolveHostDialog()

  const [activeTab, setActiveTab] = useState<'sidebar' | 'folding'>(hasSidebarTab ? initialTab : 'folding')
  const [selectedScope, setSelectedScope] = useState<string>(initialScope || GLOBAL_RULES_SCOPE)
  const [target, setTarget] = useState<SidebarRuleTarget>(initialScope === GLOBAL_RULES_SCOPE ? 'group' : 'device')
  const [match, setMatch] = useState<SidebarRuleMatch>(initialScope === GLOBAL_RULES_SCOPE ? 'contains' : 'remote')
  const [action, setAction] = useState<SidebarRuleAction>(initialScope === GLOBAL_RULES_SCOPE ? 'hide' : 'subgroup')
  const [pattern, setPattern] = useState('')
  const [draftError, setDraftError] = useState<string | undefined>(undefined)
  const [sidebarPanel, setSidebarPanel] = useState<'none' | 'presets' | 'composer'>('none')

  const [foldingRules, setFoldingRules] = useState<readonly TurnFoldingRule[]>(() => readTurnFoldingRules())
  const [foldingField, setFoldingField] = useState<TurnFoldingRuleField>('toolName')
  const [foldingMatch, setFoldingMatch] = useState<TurnFoldingRuleMatch>('contains')
  const [foldingPattern, setFoldingPattern] = useState('')
  const [foldingError, setFoldingError] = useState<string | undefined>(undefined)
  const [foldingComposerOpen, setFoldingComposerOpen] = useState(false)

  useEffect(() => subscribeTurnFoldingRules(() => setFoldingRules(readTurnFoldingRules())), [])

  useEffect(() => {
    if (!open) return
    const nextScope = initialScope || GLOBAL_RULES_SCOPE
    setActiveTab(hasSidebarTab ? initialTab : 'folding')
    setSelectedScope(nextScope)
    setTarget(nextScope === GLOBAL_RULES_SCOPE ? 'group' : 'device')
    setMatch(nextScope === GLOBAL_RULES_SCOPE ? 'contains' : 'remote')
    setAction(nextScope === GLOBAL_RULES_SCOPE ? 'hide' : 'subgroup')
    setPattern('')
    setDraftError(undefined)
    setSidebarPanel('none')
    setFoldingError(undefined)
    setFoldingComposerOpen(false)
    setFoldingRules(readTurnFoldingRules())
  }, [open, hasSidebarTab, initialTab, initialScope])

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

  const effectiveState: SidebarRulesState = rulesState
    ?? (config ? legacyConfigToState(config) : { mode: 'blacklist', rules: [] })
  const commitState = (next: SidebarRulesState) => {
    if (onChangeRulesState) onChangeRulesState(next)
    else if (onChangeConfig) onChangeConfig(stateToLegacyConfig(next))
  }

  const isGlobal = selectedScope === GLOBAL_RULES_SCOPE
  const mode = effectiveState.mode
  const scopedRules = effectiveState.rules.filter(r => r.scope === selectedScope)

  const scopeOptions = useMemo(() => {
    const countFor = (id: string) => effectiveState.rules.filter(r => r.scope === id).length
    const globalCount = countFor(GLOBAL_RULES_SCOPE)
    const items: SelectOption[] = [{
      value: GLOBAL_RULES_SCOPE,
      label: globalCount > 0 ? `${t('rules.scope.global')} (${globalCount})` : t('rules.scope.global'),
      prefixIcon: <Icon name='host:layers' className='cx-rules-btn-icon' aria-hidden='true' />,
    } as SelectOption]
    const seen = new Set<string>([GLOBAL_RULES_SCOPE])
    for (const sec of sections) {
      if (!sec.id || seen.has(sec.id) || isHiddenSubgroupSectionId(sec.id)) continue
      seen.add(sec.id)
      const c = countFor(sec.id)
      items.push({
        value: sec.id,
        label: c > 0 ? `${sec.label} (${c})` : sec.label,
        prefixIcon: <Icon name='host:folder' className='cx-rules-btn-icon' aria-hidden='true' />,
      } as SelectOption)
    }
    if (!seen.has(selectedScope)) {
      const c = countFor(selectedScope)
      items.push({
        value: selectedScope,
        label: c > 0 ? `${selectedScope} (${c})` : selectedScope,
      })
    }
    return items
  }, [effectiveState.rules, sections, selectedScope, t])

  const targetList = isGlobal ? GLOBAL_TARGETS : SCOPED_TARGETS
  const targetOptions = useMemo(
    () =>
      targetList.map(opt => ({
        value: opt.value,
        label: t(opt.labelKey),
        prefixIcon: <Icon name={SIDEBAR_TARGET_ICON[opt.value]} className='cx-rules-btn-icon' aria-hidden='true' />,
      })) as readonly SelectOption[],
    [targetList, t],
  )
  const matchOptions = useMemo(
    () =>
      (target === 'activity' ? ACTIVITY_MATCHES : target === 'device' ? DEVICE_MATCHES : TEXT_MATCHES).map(opt => ({
        value: opt.value,
        label: t(opt.labelKey),
      })),
    [target, t],
  )
  const textMatchOptions = useMemo(
    () => TEXT_MATCHES.map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
    [t],
  )
  const actionOptions = useMemo(
    () => [
      { value: 'subgroup', label: t('rules.action.subgroup') },
      { value: 'hide', label: t('rules.action.hide') },
      { value: 'only', label: t('rules.action.only') },
    ],
    [t],
  )
  const foldingFieldOptions = useMemo(
    () => FOLDING_FIELD_KEYS.map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
    [t],
  )
  const modeOptions = useMemo<
    readonly {
      readonly value: SidebarRuleMode
      readonly label: string
      readonly fullLabel: string
      readonly description: string
    }[]
  >(
    () => [
      {
        value: 'blacklist',
        label: t('rules.mode.blacklist.short'),
        fullLabel: t('rules.mode.blacklist'),
        description: t('rules.mode.blacklist.desc'),
      },
      {
        value: 'whitelist',
        label: t('rules.mode.whitelist.short'),
        fullLabel: t('rules.mode.whitelist'),
        description: t('rules.mode.whitelist.desc'),
      },
    ],
    [t],
  )
  const peerById = useMemo(
    () => new Map(remotePeers.map(peer => [peer.nodeId, peer] as const)),
    [remotePeers],
  )

  if (!open) return null

  const effectiveDraftAction: SidebarRuleAction = target === 'group'
    ? (isGlobal && mode === 'whitelist' ? 'only' : 'hide')
    : target === 'activity'
    ? action
    : isGlobal && mode === 'whitelist'
    ? 'only'
    : action
  const needsPattern = !isDevicePresenceMatch(match)
  const isActivityDraft = target === 'activity'
  const sidebarValidation = validateSidebarRule({
    scope: selectedScope,
    target,
    match,
    pattern: needsPattern ? pattern : '',
    action: effectiveDraftAction,
  })
  const foldingValidation = validateDisplayRulePattern(foldingMatch, foldingPattern)

  const formatValidationError = (reason?: string, ruleTarget: SidebarRuleTarget = target) =>
    reason === 'invalid-regex'
      ? t('rules.pattern.invalid')
      : reason === 'too-long'
      ? t('rules.pattern.too.long')
      : reason === 'protected-group'
      ? t('rules.pattern.protected.group')
      : reason === 'invalid-days' || ruleTarget === 'activity'
      ? t('rules.pattern.invalid.days')
      : t('rules.pattern.empty')

  const liveValidationError = draftError
    ?? (needsPattern && pattern.trim().length > 0 && !sidebarValidation.valid
      ? formatValidationError(sidebarValidation.reason, target)
      : undefined)

  const handleModeChange = (nextMode: SidebarRuleMode) => {
    if (nextMode === mode) return
    const nextFilterAction: SidebarRuleAction = nextMode === 'whitelist' ? 'only' : 'hide'
    commitState({
      mode: nextMode,
      rules: effectiveState.rules.map(rule =>
        rule.scope === GLOBAL_RULES_SCOPE
          && rule.target !== 'activity'
          && (rule.action === 'hide' || rule.action === 'only')
          ? { ...rule, action: nextFilterAction }
          : rule
      ),
    })
  }

  const addSidebarRule = (
    nextTarget: SidebarRuleTarget,
    nextMatch: SidebarRuleMatch,
    nextPattern: string,
    nextAction: SidebarRuleAction,
  ) => {
    if (effectiveState.rules.length >= MAX_SIDEBAR_RULES) return
    const cleanPattern = isDevicePresenceMatch(nextMatch) ? '' : nextPattern.trim()
    const check = validateSidebarRule({
      scope: selectedScope,
      target: nextTarget,
      match: nextMatch,
      pattern: cleanPattern,
      action: nextAction,
    })
    if (!check.valid) {
      setDraftError(formatValidationError(check.reason, nextTarget))
      return
    }
    const duplicate = effectiveState.rules.find(
      r =>
        r.scope === selectedScope
        && r.target === nextTarget
        && r.match === nextMatch
        && r.action === nextAction
        && r.pattern.toLowerCase() === cleanPattern.toLowerCase(),
    )
    if (duplicate) {
      commitState({
        mode,
        rules: effectiveState.rules.map(r => (r.id === duplicate.id ? { ...r, enabled: true } : r)),
      })
      setPattern('')
      setDraftError(undefined)
      return
    }
    const nextRule: SidebarRule = {
      id: createSidebarRuleId(),
      enabled: true,
      scope: selectedScope,
      target: nextTarget,
      match: nextMatch,
      pattern: cleanPattern,
      action: nextAction,
    }
    commitState({ mode, rules: [...effectiveState.rules, nextRule] })
    setPattern('')
    setDraftError(undefined)
    setSidebarPanel(current => (current === 'composer' ? 'none' : current))
  }

  const updateSidebarRule = (id: string, patch: Partial<SidebarRule>) => {
    commitState({
      mode,
      rules: effectiveState.rules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)),
    })
  }

  const removeSidebarRule = (id: string) => {
    commitState({ mode, rules: effectiveState.rules.filter(rule => rule.id !== id) })
  }

  const clearCurrentScope = () => {
    commitState({ mode, rules: effectiveState.rules.filter(rule => rule.scope !== selectedScope) })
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
    persistFoldingRules([...foldingRules, {
      id: createRuleId(),
      enabled: true,
      label: clean,
      field: foldingField,
      match: foldingMatch,
      pattern: clean,
    }])
    setFoldingPattern('')
    setFoldingError(undefined)
    setFoldingComposerOpen(false)
  }

  const targetLabel = (value: SidebarRuleTarget) => {
    const found = GLOBAL_TARGETS.find(o => o.value === value)
    return found ? t(found.labelKey) : value
  }
  const matchLabel = (value: SidebarRuleMatch) => {
    const found = ALL_MATCH_LABELS.find(o => o.value === value)
    return found ? t(found.labelKey) : value
  }
  const actionLabel = (value: SidebarRuleAction) =>
    value === 'subgroup'
      ? t('rules.action.subgroup')
      : value === 'only'
      ? t('rules.action.only')
      : t('rules.action.hide')
  const fieldLabel = (value: TurnFoldingRuleField) => {
    const found = FOLDING_FIELD_KEYS.find(o => o.value === value)
    return found ? t(found.labelKey) : value
  }

  const showActionSelect = hasUnified && target !== 'group'
    && (target === 'activity' || !(isGlobal && mode === 'whitelist'))
  const isFoldingTab = activeTab === 'folding' || !hasSidebarTab

  const targetSelectNode = (
    <Select
      aria-label={t('rules.target.group')}
      density='compact'
      value={target}
      options={targetOptions}
      {...({
        prefixIcon: <Icon name={SIDEBAR_TARGET_ICON[target]} className='cx-rules-btn-icon' aria-hidden='true' />,
      } as Record<string, unknown>)}
      onChange={next => {
        const nextTarget = next as SidebarRuleTarget
        setTarget(nextTarget)
        if (nextTarget === 'activity') {
          if (!isActivityRuleMatch(match)) setMatch('older_than_days')
          if (!parseActivityRuleDays(pattern.trim())) setPattern('7')
        } else if (nextTarget === 'device') {
          if (isActivityRuleMatch(match)) {
            setMatch('remote')
            setPattern('')
          }
        } else {
          if (isDevicePresenceMatch(match) || isActivityRuleMatch(match)) {
            setMatch('contains')
            setPattern('')
          }
        }
        if (nextTarget === 'group') setAction(isGlobal && mode === 'whitelist' ? 'only' : 'hide')
        setDraftError(undefined)
      }}
    />
  )
  const matchSelectNode = (
    <Select
      aria-label={t('rules.match.contains')}
      density='compact'
      value={match}
      options={matchOptions}
      onChange={next => {
        setMatch(next as SidebarRuleMatch)
        setDraftError(undefined)
      }}
    />
  )
  const addBtnNode = (
    <Button
      type='submit'
      variant='primary'
      className='cx-rules-add-btn'
      disabled={!sidebarValidation.valid || effectiveState.rules.length >= MAX_SIDEBAR_RULES}
    >
      <span className='cx-rules-btn-content'>
        <Icon name='host:new' className='cx-rules-btn-icon' aria-hidden='true' />
        <span>{t('rules.composer.submit')}</span>
      </span>
    </Button>
  )

  const body = (
    <div
      className='cx-rules-dialog-body'
      data-display-rules-dialog='true'
      data-rules-tab={isFoldingTab ? 'folding' : 'sidebar'}
      data-rules-mode={mode}
      data-rules-scope={selectedScope}
    >
      {hasSidebarTab && (
        <div className='cx-rules-tabs' role='tablist' aria-label={t('rules.title')} data-rules-tablist='true'>
          <button
            type='button'
            role='tab'
            className='cx-rules-tab'
            aria-selected={!isFoldingTab}
            data-active={!isFoldingTab ? 'true' : undefined}
            data-rules-tab-trigger='sidebar'
            onClick={() => {
              setActiveTab('sidebar')
              setSidebarPanel('none')
            }}
          >
            <Icon name='host:filter' className='cx-rules-tab-icon' aria-hidden='true' />
            <span className='cx-rules-tab-label'>{t('rules.tab.sidebar')}</span>
          </button>
          <button
            type='button'
            role='tab'
            className='cx-rules-tab'
            aria-selected={isFoldingTab}
            data-active={isFoldingTab ? 'true' : undefined}
            data-rules-tab-trigger='folding'
            onClick={() => {
              setActiveTab('folding')
              setFoldingComposerOpen(false)
            }}
          >
            <Icon name='host:layers' className='cx-rules-tab-icon' aria-hidden='true' />
            <span className='cx-rules-tab-label'>{t('rules.tab.folding')}</span>
          </button>
        </div>
      )}

      {!isFoldingTab
        ? (
          <div className='cx-rules-panel' role='tabpanel' aria-label={t('rules.tab.sidebar')}>
            {(hasUnified || isGlobal) && (
              <div className='cx-rules-toolbar-row'>
                {hasUnified && (
                  <div className='cx-rules-scope-field'>
                    <Select
                      aria-label={t('rules.scope.label')}
                      density='compact'
                      value={selectedScope}
                      options={scopeOptions}
                      {...({
                        prefixIcon: (
                          <Icon
                            name={isGlobal ? 'host:layers' : 'host:folder'}
                            className='cx-rules-btn-icon'
                            aria-hidden='true'
                          />
                        ),
                      } as Record<string, unknown>)}
                      onChange={next => {
                        const nextScope = String(next)
                        setSelectedScope(nextScope)
                        if (nextScope !== GLOBAL_RULES_SCOPE && target === 'group') setTarget('device')
                        if (nextScope !== GLOBAL_RULES_SCOPE) setAction('subgroup')
                        setDraftError(undefined)
                        setSidebarPanel('none')
                      }}
                    />
                  </div>
                )}

                {isGlobal && (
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
                          aria-label={`${opt.fullLabel}: ${opt.description}`}
                          title={opt.description}
                          className='cx-rules-mode-btn'
                          data-active={selected ? 'true' : undefined}
                          data-rules-mode-option={opt.value}
                          onClick={() => handleModeChange(opt.value)}
                        >
                          <Icon
                            name={opt.value === 'whitelist' ? 'success' : 'host:eye-off'}
                            className='cx-rules-btn-icon'
                            aria-hidden='true'
                          />
                          <span className='cx-rules-mode-btn-label'>{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <RulesSectionHeader
              t={t}
              composerOpen={sidebarPanel === 'composer'}
              onToggleComposer={() => {
                setSidebarPanel(current => (current === 'composer' ? 'none' : 'composer'))
                setDraftError(undefined)
              }}
              presets={hasUnified
                ? (
                  <SidebarRulePresetsTrigger
                    t={t}
                    open={sidebarPanel === 'presets'}
                    disabled={effectiveState.rules.length >= MAX_SIDEBAR_RULES}
                    onToggle={() => setSidebarPanel(current => (current === 'presets' ? 'none' : 'presets'))}
                  />
                )
                : undefined}
            />

            {hasUnified && sidebarPanel === 'presets' && (
              <SidebarRulePresetsMenu
                t={t}
                scopedRules={scopedRules}
                remotePeers={remotePeers}
                disabled={effectiveState.rules.length >= MAX_SIDEBAR_RULES}
                onSelectPreset={addSidebarRule}
              />
            )}

            {sidebarPanel === 'composer' && (
              <form
                className='cx-rules-add-form cx-rules-composer-panel'
                data-rules-composer='sidebar'
                onSubmit={event => {
                  event.preventDefault()
                  addSidebarRule(target, match, pattern, effectiveDraftAction)
                }}
              >
                {isActivityDraft
                  ? (
                    <>
                      <div className='cx-rules-add-selects-3'>
                        {targetSelectNode}
                        {matchSelectNode}
                        {showActionSelect && (
                          <Select
                            aria-label={t('rules.action.subgroup')}
                            density='compact'
                            value={action}
                            options={actionOptions}
                            onChange={next => setAction(next as SidebarRuleAction)}
                          />
                        )}
                      </div>
                      <div className='cx-rules-activity-row'>
                        <RuleDaysInput
                          t={t}
                          value={pattern}
                          ariaLabel={t('rules.activity.days.label')}
                          invalid={Boolean(liveValidationError)}
                          onChange={next => {
                            setPattern(next)
                            setDraftError(undefined)
                          }}
                        />
                        <ActivityDayChips
                          t={t}
                          value={pattern}
                          onSelect={days => {
                            setPattern(days)
                            setDraftError(undefined)
                          }}
                        />
                        {addBtnNode}
                      </div>
                    </>
                  )
                  : needsPattern
                  ? (
                    <>
                      <div className={showActionSelect ? 'cx-rules-add-selects-3' : 'cx-rules-add-selects'}>
                        {targetSelectNode}
                        {matchSelectNode}
                        {showActionSelect && (
                          <Select
                            aria-label={t('rules.action.subgroup')}
                            density='compact'
                            value={action}
                            options={actionOptions}
                            onChange={next => setAction(next as SidebarRuleAction)}
                          />
                        )}
                      </div>
                      <div className='cx-rules-add-input-row'>
                        <div className='cx-rules-pattern-field'>
                          <RulePatternInput
                            t={t}
                            value={pattern}
                            ariaLabel={t('rules.pattern.placeholder')}
                            placeholder={t('rules.pattern.placeholder')}
                            maxLength={MAX_SIDEBAR_RULE_PATTERN_LENGTH}
                            onChange={next => {
                              setPattern(next)
                              setDraftError(undefined)
                            }}
                          />
                        </div>
                        {addBtnNode}
                      </div>
                    </>
                  )
                  : (
                    <div className={showActionSelect ? 'cx-rules-add-inline-row-4' : 'cx-rules-add-inline-row'}>
                      {targetSelectNode}
                      {matchSelectNode}
                      {showActionSelect && (
                        <Select
                          aria-label={t('rules.action.subgroup')}
                          density='compact'
                          value={action}
                          options={actionOptions}
                          onChange={next => setAction(next as SidebarRuleAction)}
                        />
                      )}
                      {addBtnNode}
                    </div>
                  )}
                {liveValidationError && (
                  <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{liveValidationError}</Text>
                )}
              </form>
            )}

            {scopedRules.length === 0
              ? (
                <div className='cx-rules-empty' data-rules-empty='sidebar'>
                  <span className='cx-rules-empty-icon-wrap' aria-hidden='true'>
                    <Icon name='host:filter' className='cx-rules-empty-icon' aria-hidden='true' />
                  </span>
                  <p className='cx-rules-empty-desc'>{t('rules.empty')}</p>
                </div>
              )
              : (
                <div className='cx-rules-list-card' role='list' aria-label={t('rules.title')}>
                  {scopedRules.map(rule => {
                    const ruleCheck = validateSidebarRule(rule)
                    const staticRule = isDevicePresenceMatch(rule.match)
                    const matchedPeer = rule.target === 'device' && rule.match === 'exact'
                      ? peerById.get(rule.pattern)
                      : undefined
                    return (
                      <div
                        key={rule.id}
                        className='cx-rules-item'
                        role='listitem'
                        data-rule-id={rule.id}
                        data-rule-enabled={rule.enabled ? 'true' : 'false'}
                        data-rule-invalid={!ruleCheck.valid ? 'true' : undefined}
                      >
                        <RuleEnableToggle
                          t={t}
                          checked={rule.enabled}
                          onChange={checked => updateSidebarRule(rule.id, { enabled: checked })}
                        />
                        <Icon
                          name={SIDEBAR_TARGET_ICON[rule.target]}
                          className='cx-rules-target-icon'
                          aria-hidden='true'
                        />
                        <div className='cx-rules-item-badges'>
                          <StatusBadge tone={rule.action === 'only' ? 'info' : 'neutral'}>
                            {targetLabel(rule.target)}
                          </StatusBadge>
                          <StatusBadge tone={staticRule ? 'info' : 'neutral'}>{matchLabel(rule.match)}</StatusBadge>
                          {hasUnified
                            && (rule.action === 'subgroup' || rule.action === 'only' || rule.target === 'activity') && (
                            <StatusBadge tone={rule.action === 'only' ? 'info' : 'neutral'}>
                              {actionLabel(rule.action)}
                            </StatusBadge>
                          )}
                        </div>
                        <div
                          className={rule.target === 'activity'
                            ? 'cx-rules-item-pattern cx-rules-item-pattern-days'
                            : 'cx-rules-item-pattern'}
                        >
                          {staticRule
                            ? null
                            : matchedPeer
                            ? (
                              <span className='cx-rules-peer-pill' title={rule.pattern}>
                                {matchedPeer.displayName}
                              </span>
                            )
                            : rule.target === 'activity'
                            ? (
                              <RuleDaysInput
                                t={t}
                                value={rule.pattern}
                                ariaLabel={t('rules.activity.days.label')}
                                invalid={!ruleCheck.valid}
                                commitOnValidOnly
                                onChange={next => updateSidebarRule(rule.id, { pattern: next })}
                              />
                            )
                            : (
                              <RulePatternInput
                                t={t}
                                value={rule.pattern}
                                ariaLabel={t('rules.pattern.placeholder')}
                                maxLength={MAX_SIDEBAR_RULE_PATTERN_LENGTH}
                                invalid={!ruleCheck.valid}
                                onChange={next => updateSidebarRule(rule.id, { pattern: next })}
                              />
                            )}
                        </div>
                        <RuleDeleteButton t={t} onClick={() => removeSidebarRule(rule.id)} />
                      </div>
                    )
                  })}
                </div>
              )}
          </div>
        )
        : (
          <div className='cx-rules-panel' role='tabpanel' aria-label={t('rules.tab.folding')}>
            <RulesSectionHeader
              t={t}
              composerOpen={foldingComposerOpen}
              onToggleComposer={() => {
                setFoldingComposerOpen(v => !v)
                setFoldingError(undefined)
              }}
            />

            {foldingComposerOpen && (
              <form
                className='cx-rules-add-form cx-rules-composer-panel'
                data-rules-composer='folding'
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
                    options={textMatchOptions}
                    onChange={next => {
                      setFoldingMatch(next as TurnFoldingRuleMatch)
                      setFoldingError(undefined)
                    }}
                  />
                </div>
                <div className='cx-rules-add-input-row'>
                  <div className='cx-rules-pattern-field'>
                    <RulePatternInput
                      t={t}
                      value={foldingPattern}
                      ariaLabel={t('rules.folding.pattern.placeholder')}
                      placeholder={t('rules.folding.pattern.placeholder')}
                      maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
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
                      <Icon name='host:new' className='cx-rules-btn-icon' aria-hidden='true' />
                      <span>{t('rules.composer.submit')}</span>
                    </span>
                  </Button>
                </div>
                {foldingError && (
                  <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{foldingError}</Text>
                )}
              </form>
            )}

            {foldingRules.length === 0
              ? (
                <div className='cx-rules-empty' data-rules-empty='folding'>
                  <span className='cx-rules-empty-icon-wrap' aria-hidden='true'>
                    <Icon name='host:layers' className='cx-rules-empty-icon' aria-hidden='true' />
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
                        <RuleEnableToggle
                          t={t}
                          checked={rule.enabled}
                          onChange={checked =>
                            persistFoldingRules(
                              foldingRules.map(r => (r.id === rule.id ? { ...r, enabled: checked } : r)),
                            )}
                        />
                        <div className='cx-rules-item-badges'>
                          {rule.builtIn && <StatusBadge tone='info'>{t('rules.folding.builtin')}</StatusBadge>}
                          <StatusBadge tone='neutral'>{fieldLabel(rule.field)}</StatusBadge>
                          <StatusBadge tone='neutral'>{matchLabel(rule.match)}</StatusBadge>
                        </div>
                        <div className='cx-rules-item-pattern'>
                          <RulePatternInput
                            t={t}
                            value={rule.pattern}
                            ariaLabel={t('rules.folding.pattern.placeholder')}
                            maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
                            invalid={!ruleCheck.valid}
                            onChange={next =>
                              persistFoldingRules(
                                foldingRules.map(r => (r.id === rule.id ? { ...r, pattern: next } : r)),
                              )}
                          />
                        </div>
                        <RuleDeleteButton
                          t={t}
                          onClick={() => persistFoldingRules(foldingRules.filter(r => r.id !== rule.id))}
                        />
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
        : scopedRules.length > 0 && (
          <Button variant='ghost' onClick={clearCurrentScope}>
            {t('rules.clear.all')}
          </Button>
        )}
      <Button variant='primary' onClick={onClose}>
        <span className='cx-rules-btn-content'>
          <Icon name='success' className='cx-rules-btn-icon' aria-hidden='true' />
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
        <Icon name='host:settings' className='cx-rules-dialog-title-svg' aria-hidden='true' />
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
    <div className='cx-fallback-dialog-backdrop' role='dialog' aria-modal='true' aria-label={dialogTitle}>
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
