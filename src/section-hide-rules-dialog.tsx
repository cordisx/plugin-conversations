import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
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
import './display-rules.css'
import './sidebar-hidden.css'

function EyeOffIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 2.25L13.75 13.75M6.6 6.62A2 2 0 0 0 9.38 9.4M4.1 4.48C2.8 5.45 1.88 6.72 1.5 8c1.1 3.1 3.74 5 6.5 5 1.2 0 2.34-.36 3.36-.98M6.5 3.18C7 3.06 7.5 3 8 3c2.76 0 5.4 1.9 6.5 5-.34.96-.9 1.88-1.64 2.66'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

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
  const HostDialog = resolveHostDialog()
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

  useEffect(() => {
    if (!open || HostDialog || typeof window === 'undefined') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, HostDialog, onClose])

  const targetOptions = useMemo(
    () => TARGET_OPTIONS.map(opt => ({ value: opt.value, label: t(opt.labelKey) })),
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
      const updated = rules.map(r =>
        r.target === nextTarget && r.match === nextMatch && r.pattern.toLowerCase() === cleanPattern.toLowerCase()
          ? { ...r, enabled: true }
          : r
      )
      onChangeRules(section.id, updated)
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

  const body = (
    <div
      className='cx-rules-dialog-body'
      data-section-hide-rules-dialog='true'
      data-section-id={section.id}
    >
      <div className='cx-section-hide-presets' role='group' aria-label={t('group.hide.rules.title')}>
        {!hasRemotePreset && (
          <Button
            variant='secondary'
            className='cx-section-hide-preset-btn'
            data-hide-preset='remote'
            onClick={() => addRule('device', 'remote', '')}
          >
            {t('group.hide.rules.preset.remote')}
          </Button>
        )}
        {remotePeers.slice(0, 6).map(peer => {
          const already = rules.some(
            r => r.enabled && r.target === 'device' && r.match === 'exact' && r.pattern === peer.nodeId,
          )
          if (already) return null
          return (
            <Button
              key={peer.nodeId}
              variant='secondary'
              className='cx-section-hide-preset-btn'
              data-hide-preset={`device:${peer.nodeId}`}
              onClick={() => addRule('device', 'exact', peer.nodeId)}
            >
              {t('group.hide.rules.preset.device', { device: peer.displayName })}
            </Button>
          )
        })}
      </div>

      <form
        className='cx-rules-add-form'
        onSubmit={event => {
          event.preventDefault()
          addRule(target, match, pattern)
        }}
      >
        <div className='cx-rules-add-selects'>
          <Select
            aria-label={t('rules.target.device')}
            value={target}
            options={targetOptions}
            onChange={next => {
              const nextTarget = next as SectionHideRuleTarget
              setTarget(nextTarget)
              if (nextTarget !== 'device' && isDevicePresenceMatch(match)) setMatch('contains')
              setDraftError(undefined)
            }}
          />
          <Select
            aria-label={t('rules.match.contains')}
            value={match}
            options={matchOptions}
            onChange={next => {
              setMatch(next as SectionHideRuleMatch)
              setDraftError(undefined)
            }}
          />
        </div>
        <div className='cx-rules-add-input-row'>
          {needsPattern
            ? (
              <div className='cx-rules-pattern-field'>
                <SearchField
                  aria-label={t('rules.pattern.placeholder')}
                  placeholder={t('rules.pattern.placeholder')}
                  maxLength={MAX_SECTION_HIDE_RULE_PATTERN_LENGTH}
                  value={pattern}
                  clearable
                  clearLabel={t('search.clear')}
                  onChange={next => {
                    setPattern(next)
                    setDraftError(undefined)
                  }}
                />
              </div>
            )
            : <span className='cx-section-hide-static-match'>{matchLabel(match)}</span>}
          <Button
            type='submit'
            variant='primary'
            className='cx-rules-add-btn'
            disabled={!validation.valid || rules.length >= MAX_SECTION_HIDE_RULES}
          >
            {t('rules.add')}
          </Button>
        </div>
        {draftError && <Text as='p' tone='danger' role='alert' className='cx-rules-error'>{draftError}</Text>}
      </form>

      {rules.length === 0
        ? (
          <div className='cx-rules-empty' data-section-hide-rules-empty='true'>
            <span className='cx-rules-empty-icon-wrap' aria-hidden='true'>
              <EyeOffIcon className='cx-rules-empty-icon' />
            </span>
            <p className='cx-rules-empty-desc'>{t('group.hide.rules.empty')}</p>
          </div>
        )
        : (
          <div className='cx-rules-list-card' role='list' aria-label={t('group.hide.rules.title')}>
            {rules.map(rule => {
              const check = validateSectionHideRule(rule)
              const staticRule = isDevicePresenceMatch(rule.match)
              return (
                <div
                  key={rule.id}
                  className='cx-rules-item'
                  role='listitem'
                  data-hide-rule-id={rule.id}
                  data-rule-enabled={rule.enabled ? 'true' : 'false'}
                  data-rule-invalid={!check.valid ? 'true' : undefined}
                >
                  <Button
                    variant={rule.enabled ? 'secondary' : 'ghost'}
                    presentation='icon'
                    className='cx-rules-toggle-btn'
                    aria-label={t('rules.enable')}
                    aria-pressed={rule.enabled}
                    title={t('rules.enable')}
                    onClick={() => updateRule(rule.id, { enabled: !rule.enabled })}
                  >
                    <Icon
                      name={rule.enabled ? 'success' : 'host:close'}
                      className='cx-rules-btn-icon'
                      aria-hidden='true'
                    />
                  </Button>
                  <div className='cx-rules-item-badges'>
                    <StatusBadge tone='neutral'>{targetLabel(rule.target)}</StatusBadge>
                    <StatusBadge tone={staticRule ? 'info' : 'neutral'}>{matchLabel(rule.match)}</StatusBadge>
                  </div>
                  {staticRule
                    ? <span className='cx-rules-item-pattern-static'>{t('group.hidden.subgroup')}</span>
                    : (
                      <div className='cx-rules-item-pattern'>
                        <SearchField
                          aria-label={t('rules.pattern.placeholder')}
                          aria-invalid={!check.valid}
                          maxLength={MAX_SECTION_HIDE_RULE_PATTERN_LENGTH}
                          value={rule.pattern}
                          onChange={next => updateRule(rule.id, { pattern: next })}
                        />
                      </div>
                    )}
                  <Button
                    variant='ghost'
                    presentation='icon'
                    className='cx-rules-delete-btn'
                    aria-label={t('rules.delete')}
                    title={t('rules.delete')}
                    onClick={() => removeRule(rule.id)}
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

  const actions = (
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
  )

  const titleNode = (
    <span className='cx-rules-dialog-title'>
      <span className='cx-rules-dialog-title-icon' aria-hidden='true'>
        <EyeOffIcon className='cx-rules-dialog-title-svg' />
      </span>
      <span className='cx-rules-dialog-title-text'>{t('group.hide.rules.title')}</span>
    </span>
  )
  const desc = t('group.hide.rules.desc', { group: section.label })

  if (HostDialog) {
    return (
      <HostDialog
        open={open}
        tone='neutral'
        width='medium'
        title={titleNode}
        description={desc}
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
      aria-label={t('group.hide.rules.title')}
    >
      <div className='cx-fallback-dialog-panel'>
        <h2>{titleNode}</h2>
        <p>{desc}</p>
        {body}
        <div className='cx-fallback-dialog-actions'>{actions}</div>
      </div>
    </div>
  )
}
