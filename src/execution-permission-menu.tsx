import type { PlatformExecutionPolicyV1 } from '@cordisx/protocol/platform-execution-policy/v1'
import type { RefObject } from 'cordisx/react'
import { Icon, type IconProps } from 'cordisx/ui'
import { SelectedCheck, TriggerCaret } from './brand-icons.js'
import {
  CODEX_EXECUTION_PRESETS,
  resolveEffectiveExecutionPolicy,
  type RuntimeDefaultExecutionPolicy,
  type SessionExecutionPresetId,
  writeLastExecutionPreset,
} from './execution-policy-preference.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy, CopyKey } from './locales.js'

export type ObservedExecutionPolicy = PlatformExecutionPolicyV1
export type ObservedExecutionScope = PlatformExecutionPolicyV1['scope']
export type ObservedApprovalPolicy = PlatformExecutionPolicyV1['approval']
export type ObservedApprovalReviewer = NonNullable<PlatformExecutionPolicyV1['reviewer']>
export type ObservedProfileKind = NonNullable<PlatformExecutionPolicyV1['profileKind']>

export type ExecutionPermissionPreset =
  | 'read-only'
  | 'ask'
  | 'approve-for-me'
  | 'full-access'
  | 'custom'
  | 'unobserved'

const VALID_SCOPES = new Set<string>(['read-only', 'workspace-write', 'full-access', 'custom'])
const VALID_APPROVALS = new Set<string>(['untrusted', 'on-request', 'on-failure', 'never', 'custom'])
const VALID_REVIEWERS = new Set<string>(['user', 'auto-review', 'guardian'])
const VALID_PROFILE_KINDS = new Set<string>(['built-in', 'custom'])
const UUID_NONCE_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u

/** Validate an optional Host-observed execution policy; fail closed on missing or malformed shapes. */
export function readObservedExecutionPolicy(chat: unknown): ObservedExecutionPolicy | undefined {
  if (!chat || typeof chat !== 'object') return undefined
  const raw = Reflect.get(chat, 'executionPolicy')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (
    record.contract !== 'cordisx.platform-execution-policy/v1'
    || record.schemaVersion !== 1
    || record.access !== 'observed'
  ) return undefined
  if (typeof record.scope !== 'string' || !VALID_SCOPES.has(record.scope)) return undefined
  if (typeof record.approval !== 'string' || !VALID_APPROVALS.has(record.approval)) return undefined
  if (record.reviewer !== undefined && (typeof record.reviewer !== 'string' || !VALID_REVIEWERS.has(record.reviewer))) {
    return undefined
  }
  if (record.networkAccess !== undefined && typeof record.networkAccess !== 'boolean') return undefined
  if (record.namedProfile !== undefined && record.namedProfile !== true) return undefined
  if (
    record.profileKind !== undefined
    && (typeof record.profileKind !== 'string' || !VALID_PROFILE_KINDS.has(record.profileKind))
  ) {
    return undefined
  }
  let validReview: { readonly observationId: string } | undefined
  if (record.review !== undefined) {
    if (!record.review || typeof record.review !== 'object' || Array.isArray(record.review)) return undefined
    const observationId = Reflect.get(record.review, 'observationId')
    if (typeof observationId !== 'string' || !UUID_NONCE_RE.test(observationId)) return undefined
    validReview = { observationId }
  }
  return {
    contract: 'cordisx.platform-execution-policy/v1',
    schemaVersion: 1,
    access: 'observed',
    ...(validReview !== undefined ? { review: validReview } : {}),
    scope: record.scope as ObservedExecutionScope,
    approval: record.approval as ObservedApprovalPolicy,
    ...(record.reviewer !== undefined ? { reviewer: record.reviewer as ObservedApprovalReviewer } : {}),
    ...(record.networkAccess !== undefined ? { networkAccess: record.networkAccess } : {}),
    ...(record.namedProfile === true ? { namedProfile: true as const } : {}),
    ...(record.profileKind !== undefined ? { profileKind: record.profileKind as ObservedProfileKind } : {}),
  }
}

/** True ONLY when the Host explicitly observed full execution access (never inferred from `approval: 'never'`). */
export function isObservedFullAccess(policy: ObservedExecutionPolicy | undefined): boolean {
  return policy?.scope === 'full-access'
}

/**
 * Classify an observed Host policy into unified Codex categories without conflating approval and execution scope.
 * Distinguishes `profileKind: 'built-in'` vs `'custom'`, never classifies `approval === 'never'` with a restricted
 * scope as `'full-access'`, and never guesses defaults when no observation exists.
 */
export function classifyExecutionPolicy(policy: ObservedExecutionPolicy | undefined): ExecutionPermissionPreset {
  if (!policy) return 'unobserved'
  const isCustomProfile = policy.profileKind === 'custom'
    || (policy.namedProfile === true && policy.profileKind !== 'built-in')
  if (isCustomProfile || policy.scope === 'custom' || policy.approval === 'custom') return 'custom'
  if (policy.scope === 'full-access') {
    if (policy.approval === 'never' && policy.reviewer !== 'auto-review' && policy.reviewer !== 'guardian') {
      return 'full-access'
    }
    return 'custom'
  }
  if (policy.scope === 'read-only') {
    return policy.approval === 'never' ? 'custom' : 'read-only'
  }
  if (policy.scope === 'workspace-write') {
    if (policy.approval === 'never') return 'custom'
    if (policy.reviewer === 'auto-review' || policy.reviewer === 'guardian') return 'approve-for-me'
    if (policy.approval === 'on-request' || policy.approval === 'untrusted' || policy.approval === 'on-failure') {
      return 'ask'
    }
    return 'custom'
  }
  return 'custom'
}

const PRESET_LABEL_KEYS: Readonly<Record<SessionExecutionPresetId | 'custom', CopyKey>> = {
  'read-only': 'permission.mode.readonly',
  ask: 'permission.mode.ask',
  'approve-for-me': 'permission.mode.approve',
  'full-access': 'permission.mode.full',
  custom: 'permission.mode.custom',
}

const SCOPE_LABEL_KEYS: Readonly<Record<ObservedExecutionScope, CopyKey>> = {
  'read-only': 'permission.scope.read-only',
  'workspace-write': 'permission.scope.workspace-write',
  'full-access': 'permission.scope.full-access',
  custom: 'permission.scope.custom',
}

const APPROVAL_LABEL_KEYS: Readonly<Record<ObservedApprovalPolicy, CopyKey>> = {
  untrusted: 'permission.approval.untrusted',
  'on-request': 'permission.approval.on-request',
  'on-failure': 'permission.approval.on-failure',
  never: 'permission.approval.never',
  custom: 'permission.approval.custom',
}

const REVIEWER_LABEL_KEYS: Readonly<Record<ObservedApprovalReviewer, CopyKey>> = {
  user: 'permission.reviewer.user',
  'auto-review': 'permission.reviewer.auto-review',
  guardian: 'permission.reviewer.guardian',
}

const CODEX_MENU_PRESETS = [
  { id: 'read-only', labelKey: 'permission.mode.readonly', descKey: 'permission.mode.readonly.desc', icon: 'file' },
  { id: 'ask', labelKey: 'permission.mode.ask', descKey: 'permission.mode.ask.desc', icon: 'host:turns-control' },
  {
    id: 'approve-for-me',
    labelKey: 'permission.mode.approve',
    descKey: 'permission.mode.approve.desc',
    icon: 'readiness',
  },
  { id: 'full-access', labelKey: 'permission.mode.full', descKey: 'permission.mode.full.desc', icon: 'host:key' },
] as const satisfies readonly {
  readonly id: SessionExecutionPresetId
  readonly labelKey: CopyKey
  readonly descKey: CopyKey
  readonly icon: IconProps['name']
}[]

export function ExecutionPermissionMenu({
  t,
  policy,
  runtimeId,
  defaultPolicy,
  selectedPreset,
  onSelectPreset,
  readOnly = false,
  open,
  onOpenChange,
  triggerRef,
  busy = false,
  align = 'end',
}: {
  readonly t: Copy
  readonly policy: ObservedExecutionPolicy | undefined
  readonly runtimeId?: string
  readonly defaultPolicy?: RuntimeDefaultExecutionPolicy
  readonly selectedPreset?: SessionExecutionPresetId
  readonly onSelectPreset?: (preset: SessionExecutionPresetId, nextPolicy: RuntimeDefaultExecutionPolicy) => void
  readonly readOnly?: boolean
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  readonly busy?: boolean
  readonly align?: 'start' | 'end'
}) {
  const resolved = resolveEffectiveExecutionPolicy({
    observedPolicy: policy,
    selectedPreset,
    runtimeId,
    defaultPolicy,
  })
  const category = resolved.category
  const fullAccess = resolved.fullAccess
  const effectivePolicy = resolved.policy
  const selectable = !policy && !readOnly

  const triggerLabel = category === 'custom' && fullAccess
    ? t('permission.custom.full')
    : t(PRESET_LABEL_KEYS[category])
  const triggerIcon: IconProps['name'] = fullAccess
    ? 'host:key'
    : category === 'read-only'
    ? 'file'
    : category === 'approve-for-me'
    ? 'readiness'
    : category === 'custom'
    ? 'host:settings'
    : 'host:turns-control'
  const statusBadge = resolved.source === 'observed'
    ? t('permission.observed.badge')
    : resolved.source === 'last-selected'
    ? t('permission.source.last-selected')
    : resolved.source === 'runtime-default'
    ? t('permission.source.runtime-default')
    : t('permission.source.platform-default')

  const tooltip = `${t('permission.axis.scope')}: ${t(SCOPE_LABEL_KEYS[effectivePolicy.scope])} · ${
    t('permission.axis.approval')
  }: ${t(APPROVAL_LABEL_KEYS[effectivePolicy.approval])} (${statusBadge})`

  const handleChoosePreset = (presetId: SessionExecutionPresetId) => {
    if (!selectable || busy) return
    writeLastExecutionPreset(presetId, runtimeId)
    onSelectPreset?.(presetId, CODEX_EXECUTION_PRESETS[presetId])
    onOpenChange(false)
  }

  return (
    <ComposerPopover
      open={open}
      onOpenChange={onOpenChange}
      placement='top'
      align={align}
      role={selectable ? 'menu' : 'dialog'}
      aria-label={t('permission.menu')}
      className='cx-composer-menu cx-permission-menu'
      trigger={
        <button
          ref={triggerRef}
          type='button'
          className='cx-subcard-trigger cx-permission-trigger'
          data-permission-preset={category}
          data-permission-source={resolved.source}
          data-full-access={fullAccess ? 'true' : undefined}
          aria-label={tooltip}
          title={tooltip}
          aria-haspopup={selectable ? 'menu' : 'dialog'}
          aria-expanded={open}
          disabled={busy}
          onClick={() => onOpenChange(!open)}
        >
          <Icon name={triggerIcon} className='cx-subcard-icon' aria-hidden='true' />
          <span className='cx-subcard-trigger-label'>{triggerLabel}</span>
          <TriggerCaret />
        </button>
      }
      content={
        <div className='cx-permission-panel'>
          <div className='cx-permission-header'>
            <span className='cx-permission-title'>{t('permission.menu')}</span>
            <span className='cx-permission-badge' data-permission-source={resolved.source}>{statusBadge}</span>
          </div>

          <dl className='cx-permission-axes'>
            <div className='cx-permission-axis-row'>
              <dt>{t('permission.axis.scope')}</dt>
              <dd data-full-access={fullAccess ? 'true' : undefined}>{t(SCOPE_LABEL_KEYS[effectivePolicy.scope])}</dd>
            </div>
            <div className='cx-permission-axis-row'>
              <dt>{t('permission.axis.approval')}</dt>
              <dd>{t(APPROVAL_LABEL_KEYS[effectivePolicy.approval])}</dd>
            </div>
            {effectivePolicy.reviewer && (
              <div className='cx-permission-axis-row'>
                <dt>{t('permission.axis.reviewer')}</dt>
                <dd>{t(REVIEWER_LABEL_KEYS[effectivePolicy.reviewer])}</dd>
              </div>
            )}
            {effectivePolicy.networkAccess !== undefined && (
              <div className='cx-permission-axis-row'>
                <dt>{t('permission.axis.network')}</dt>
                <dd>{t(effectivePolicy.networkAccess ? 'permission.network.allow' : 'permission.network.deny')}</dd>
              </div>
            )}
            {policy && (policy.namedProfile === true || policy.profileKind !== undefined) && (
              <div className='cx-permission-axis-row'>
                <dt>{t('permission.axis.profile')}</dt>
                <dd>
                  {t(
                    policy.profileKind === 'custom'
                      ? 'permission.profile.custom'
                      : policy.profileKind === 'built-in'
                      ? 'permission.profile.builtin'
                      : 'permission.profile.named',
                  )}
                </dd>
              </div>
            )}
          </dl>

          <div
            className='cx-permission-list'
            role={selectable ? 'group' : 'list'}
            aria-label={t('permission.menu')}
          >
            {CODEX_MENU_PRESETS.map(item => {
              const isSelected = category === item.id
              const highlightFullAccess = item.id === 'full-access' && fullAccess
              if (selectable) {
                return (
                  <button
                    key={item.id}
                    type='button'
                    role='menuitemradio'
                    aria-checked={isSelected}
                    className='cx-permission-option cx-permission-option-selectable'
                    data-permission-mode={item.id}
                    data-selected={isSelected ? 'true' : undefined}
                    data-full-access={highlightFullAccess ? 'true' : undefined}
                    disabled={busy}
                    onClick={() => handleChoosePreset(item.id)}
                  >
                    <Icon name={item.icon} className='cx-permission-option-icon' aria-hidden='true' />
                    <span className='cx-permission-option-body'>
                      <span className='cx-permission-option-title'>{t(item.labelKey)}</span>
                      <span className='cx-permission-option-desc'>{t(item.descKey)}</span>
                    </span>
                    {isSelected && <SelectedCheck />}
                  </button>
                )
              }
              return (
                <div
                  key={item.id}
                  role='listitem'
                  className='cx-permission-option'
                  data-permission-mode={item.id}
                  data-selected={isSelected ? 'true' : undefined}
                  data-full-access={highlightFullAccess ? 'true' : undefined}
                  aria-current={isSelected ? 'true' : undefined}
                >
                  <Icon name={item.icon} className='cx-permission-option-icon' aria-hidden='true' />
                  <span className='cx-permission-option-body'>
                    <span className='cx-permission-option-title'>{t(item.labelKey)}</span>
                    <span className='cx-permission-option-desc'>{t(item.descKey)}</span>
                  </span>
                  {isSelected && <SelectedCheck />}
                </div>
              )
            })}
          </div>
        </div>
      }
    />
  )
}
