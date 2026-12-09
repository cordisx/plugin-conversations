import { useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import type { Copy } from './locales.js'
import {
  createRuleId,
  type DisplayRuleAction,
  type DisplayRuleMatch,
  type DisplayRuleTarget,
  MAX_DISPLAY_RULE_PATTERN_LENGTH,
  MAX_DISPLAY_RULES,
  type SidebarDisplayRule,
  validateDisplayRulePattern,
} from './sidebar-display-rules.js'
import './display-rules.css'

const TARGET_OPTIONS: readonly { readonly value: DisplayRuleTarget; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'group', labelKey: 'rules.target.group' },
  { value: 'title', labelKey: 'rules.target.title' },
  { value: 'cwd', labelKey: 'rules.target.cwd' },
  { value: 'runtime', labelKey: 'rules.target.runtime' },
  { value: 'provider', labelKey: 'rules.target.provider' },
]

const ACTION_OPTIONS: readonly { readonly value: DisplayRuleAction; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'hide', labelKey: 'rules.action.hide' },
  { value: 'only', labelKey: 'rules.action.only' },
]

const MATCH_OPTIONS: readonly { readonly value: DisplayRuleMatch; readonly labelKey: Parameters<Copy>[0] }[] = [
  { value: 'contains', labelKey: 'rules.match.contains' },
  { value: 'prefix', labelKey: 'rules.match.prefix' },
  { value: 'exact', labelKey: 'rules.match.exact' },
  { value: 'regex', labelKey: 'rules.match.regex' },
]

export function DisplayRulesActiveBar({
  t,
  totalHiddenCount,
  activeRuleCount,
  bypass,
  onToggleBypass,
  onOpenManage,
}: {
  readonly t: Copy
  readonly totalHiddenCount: number
  readonly activeRuleCount: number
  readonly bypass: boolean
  readonly onToggleBypass: () => void
  readonly onOpenManage: () => void
}) {
  if (activeRuleCount === 0 || (!bypass && totalHiddenCount === 0)) return null

  return (
    <div className='cx-rules-active-bar' role='status' data-rules-bar='true' data-bypass={bypass ? 'true' : undefined}>
      <span className='cx-rules-active-summary'>
        {bypass
          ? t('rules.banner.bypassed')
          : `${t('rules.banner.hidden.prefix')} ${totalHiddenCount} ${t('rules.banner.hidden.suffix')}`}
      </span>
      <span className='cx-rules-active-actions'>
        <button
          type='button'
          className='cx-rules-chip-btn'
          data-rules-action='manage'
          onClick={onOpenManage}
        >
          {t('rules.banner.manage')}
        </button>
        <button
          type='button'
          className='cx-rules-chip-btn'
          data-rules-action='toggle-bypass'
          onClick={onToggleBypass}
        >
          {bypass ? t('rules.banner.restore') : t('rules.banner.show.all')}
        </button>
      </span>
    </div>
  )
}

export function DisplayRulesDialog({
  t,
  open,
  rules,
  onChangeRules,
  onClose,
}: {
  readonly t: Copy
  readonly open: boolean
  readonly rules: readonly SidebarDisplayRule[]
  readonly onChangeRules: (next: readonly SidebarDisplayRule[]) => void
  readonly onClose: () => void
}) {
  const [target, setTarget] = useState<DisplayRuleTarget>('group')
  const [action, setAction] = useState<DisplayRuleAction>('hide')
  const [match, setMatch] = useState<DisplayRuleMatch>('contains')
  const [pattern, setPattern] = useState('')
  const [draftError, setDraftError] = useState<string | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setDraftError(undefined)
    requestAnimationFrame(() => inputRef.current?.focus())
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  if (!open) return null

  const validation = validateDisplayRulePattern(match, pattern)
  const addNewRule = () => {
    const check = validateDisplayRulePattern(match, pattern)
    if (!check.valid) {
      setDraftError(
        check.reason === 'invalid-regex'
          ? t('rules.pattern.invalid')
          : check.reason === 'too-long'
          ? t('rules.pattern.too.long')
          : t('rules.pattern.empty'),
      )
      return
    }
    if (rules.length >= MAX_DISPLAY_RULES) return
    const nextRule: SidebarDisplayRule = {
      id: createRuleId(),
      enabled: true,
      target,
      action,
      match,
      pattern: pattern.trim(),
    }
    onChangeRules([...rules, nextRule])
    setPattern('')
    setDraftError(undefined)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const updateRule = (id: string, patch: Partial<SidebarDisplayRule>) => {
    onChangeRules(rules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)))
  }

  const removeRule = (id: string) => {
    onChangeRules(rules.filter(rule => rule.id !== id))
  }

  return (
    <div
      className='cx-rules-dialog-backdrop'
      role='presentation'
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className='cx-rules-dialog'
        role='dialog'
        aria-modal='true'
        aria-label={t('rules.title')}
        data-display-rules-dialog='true'
      >
        <div className='cx-rules-dialog-head'>
          <div className='cx-rules-dialog-title-wrap'>
            <h3 className='cx-rules-dialog-title'>{t('rules.title')}</h3>
            <p className='cx-rules-dialog-desc'>{t('rules.desc')}</p>
          </div>
          <button
            type='button'
            className='cx-rules-close-btn'
            aria-label={t('cancel')}
            title={t('cancel')}
            onClick={onClose}
          >
            <Icon name='host:close' className='cx-menu-icon' aria-hidden='true' />
          </button>
        </div>

        <form
          className='cx-rules-add-form'
          onSubmit={event => {
            event.preventDefault()
            addNewRule()
          }}
        >
          <div className='cx-rules-add-selects'>
            <select
              className='cx-rules-select'
              aria-label={t('rules.target.group')}
              value={target}
              onChange={e => setTarget(e.currentTarget.value as DisplayRuleTarget)}
            >
              {TARGET_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>)}
            </select>
            <select
              className='cx-rules-select'
              aria-label={t('rules.action.hide')}
              value={action}
              onChange={e => setAction(e.currentTarget.value as DisplayRuleAction)}
            >
              {ACTION_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>)}
            </select>
            <select
              className='cx-rules-select'
              aria-label={t('rules.match.contains')}
              value={match}
              onChange={e => {
                setMatch(e.currentTarget.value as DisplayRuleMatch)
                setDraftError(undefined)
              }}
            >
              {MATCH_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>)}
            </select>
          </div>
          <div className='cx-rules-add-input-row'>
            <input
              ref={inputRef}
              type='text'
              className='cx-inline-text-input cx-rules-pattern-input'
              maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
              placeholder={t('rules.pattern.placeholder')}
              aria-label={t('rules.pattern.placeholder')}
              value={pattern}
              onChange={e => {
                setPattern(e.currentTarget.value)
                setDraftError(undefined)
              }}
            />
            <Button
              type='submit'
              variant='primary'
              disabled={!validation.valid || rules.length >= MAX_DISPLAY_RULES}
            >
              {t('rules.add')}
            </Button>
          </div>
          {draftError && <p className='cx-rules-error' role='alert'>{draftError}</p>}
        </form>

        <div className='cx-rules-list' role='list' aria-label={t('rules.title')}>
          {rules.length === 0
            ? <p className='cx-rules-empty'>{t('rules.empty')}</p>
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
                  <input
                    type='checkbox'
                    className='cx-checkbox cx-rules-toggle'
                    aria-label={t('rules.enable')}
                    checked={rule.enabled}
                    onChange={e => updateRule(rule.id, { enabled: e.currentTarget.checked })}
                  />
                  <select
                    className='cx-rules-select cx-rules-select-compact'
                    aria-label={t('rules.target.group')}
                    value={rule.target}
                    onChange={e => updateRule(rule.id, { target: e.currentTarget.value as DisplayRuleTarget })}
                  >
                    {TARGET_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>)}
                  </select>
                  <select
                    className='cx-rules-select cx-rules-select-compact'
                    aria-label={t('rules.action.hide')}
                    value={rule.action}
                    onChange={e => updateRule(rule.id, { action: e.currentTarget.value as DisplayRuleAction })}
                  >
                    {ACTION_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>)}
                  </select>
                  <select
                    className='cx-rules-select cx-rules-select-compact'
                    aria-label={t('rules.match.contains')}
                    value={rule.match}
                    onChange={e => updateRule(rule.id, { match: e.currentTarget.value as DisplayRuleMatch })}
                  >
                    {MATCH_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>)}
                  </select>
                  <input
                    type='text'
                    className='cx-inline-text-input cx-rules-item-input'
                    maxLength={MAX_DISPLAY_RULE_PATTERN_LENGTH}
                    aria-label={t('rules.pattern.placeholder')}
                    aria-invalid={!ruleCheck.valid}
                    value={rule.pattern}
                    onChange={e => updateRule(rule.id, { pattern: e.currentTarget.value })}
                  />
                  <button
                    type='button'
                    className='cx-rules-delete-btn'
                    aria-label={t('rules.delete')}
                    title={t('rules.delete')}
                    onClick={() => removeRule(rule.id)}
                  >
                    <Icon name='host:delete' className='cx-menu-icon' aria-hidden='true' />
                  </button>
                </div>
              )
            })}
        </div>

        <div className='cx-rules-dialog-foot'>
          {rules.length > 0 && (
            <Button variant='ghost' onClick={() => onChangeRules([])}>
              {t('rules.clear.all')}
            </Button>
          )}
          <Button variant='secondary' onClick={onClose}>
            {t('rules.done')}
          </Button>
        </div>
      </div>
    </div>
  )
}
