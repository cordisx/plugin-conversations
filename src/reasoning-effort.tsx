import type { PlatformFastModeChangeV1 } from '@cordisx/protocol/platform-fast-mode/v1'
import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { Icon } from 'cordisx/ui'
import { ComposerReasoningSlider, type HostReasoningSliderOption } from './host-reasoning-slider.js'
import type { Copy, CopyKey } from './locales.js'

const EFFORT_PREFIX = 'reasoning-effort/'
const DEFAULT_EFFORT_PREFIX = 'default-reasoning-effort/'

const KNOWN_EFFORT_KEYS: Readonly<Record<string, CopyKey>> = {
  none: 'effort.none',
  minimal: 'effort.minimal',
  low: 'effort.low',
  medium: 'effort.medium',
  high: 'effort.high',
  xhigh: 'effort.xhigh',
  max: 'effort.max',
  ultra: 'effort.ultra',
}

export type ChatEffortPolicy = {
  readonly mode: 'in-place' | 'continuation'
  readonly efforts: readonly string[]
  readonly canConfigure: boolean
  readonly reasonKey?:
    | 'effort.read.only'
    | 'effort.continuation.unavailable'
    | 'effort.none.advertised'
}

export type FastModeStatus = 'writable' | 'busy' | 'switching' | 'continuation' | 'unsupported'

export type FastModePolicy = {
  readonly status: FastModeStatus
  readonly supported: boolean
  readonly writable: boolean
  readonly disabled: boolean
}

export type FastToggleState = 'on' | 'off' | 'unknown'

export type FastToggleControl = {
  readonly supported: boolean
  readonly writable: boolean
  readonly state: FastToggleState
  readonly disabled?: boolean
  readonly pending?: boolean
  readonly onChange: (enabled: boolean) => void
}

export type FastModeControlPlatform = {
  readonly tasks: {
    control(
      req: PlatformFastModeChangeV1,
    ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: { readonly code: string } }>
  }
}

export type ConfigureFastModeResult =
  | { readonly status: 'applied'; readonly fastMode: boolean }
  | { readonly status: 'unconfirmed'; readonly observed: boolean | undefined }
  | { readonly status: 'cancelled' }

/** Stable key identifying a target model across host, provider, and modelId. */
export function modelTargetKey(target: {
  readonly hostId?: string
  readonly providerId: string
  readonly modelId: string
}): string {
  return JSON.stringify([target.hostId ?? '', target.providerId, target.modelId])
}

/** Return only the reasoning effort levels explicitly advertised by the Host model descriptor. */
export function advertisedEfforts(model: Pick<CordisXModelDescriptor, 'features'> | undefined): readonly string[] {
  const features = model?.features
  if (!features?.length) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const feature of features) {
    if (!feature.startsWith(EFFORT_PREFIX)) continue
    const level = feature.slice(EFFORT_PREFIX.length)
    if (level && !seen.has(level)) {
      seen.add(level)
      result.push(level)
    }
  }
  return result
}

/** Return reasoning effort levels supported for creating a new or continued session on this target model. */
export function creationEfforts(model: Pick<CordisXModelDescriptor, 'features'> | undefined): readonly string[] {
  if (!model?.features?.includes('creation-settings/v1')) return []
  return advertisedEfforts(model)
}

/**
 * Read the Host-advertised default reasoning effort from `default-reasoning-effort/<level>`,
 * validated against the model's supported effort levels.
 */
export function advertisedDefaultEffort(
  model: Pick<CordisXModelDescriptor, 'features'> | undefined,
  allowedEfforts?: readonly string[],
): string | undefined {
  const features = model?.features
  if (!features?.length) return undefined
  const supported = allowedEfforts ?? advertisedEfforts(model)
  if (supported.length === 0) return undefined
  for (const feature of features) {
    if (!feature.startsWith(DEFAULT_EFFORT_PREFIX)) continue
    const level = feature.slice(DEFAULT_EFFORT_PREFIX.length).trim()
    if (level && supported.includes(level)) return level
  }
  return undefined
}

/**
 * Resolve the effective effort level displayed by the slider thumb and header label:
 * - Explicit user/session effort always wins.
 * - When unset, display the model's advertised default effort if supported.
 * - Otherwise fall back to `'medium'` if supported, else the first advertised effort.
 */
export function resolveDisplayedReasoningEffort(input: {
  readonly value?: string
  readonly efforts: readonly string[]
  readonly defaultEffort?: string
}): string | undefined {
  const explicit = input.value?.trim()
  if (explicit) return explicit
  if (input.efforts.length === 0) return undefined
  if (input.defaultEffort && input.efforts.includes(input.defaultEffort)) return input.defaultEffort
  if (input.efforts.includes('medium')) return 'medium'
  return input.efforts[0]
}

/** Read optional Host-projected fastMode boolean without fabricating missing values. */
export function readNativeFastMode(chat: unknown): boolean | undefined {
  if (!chat || typeof chat !== 'object') return undefined
  const value = Reflect.get(chat, 'fastMode')
  return typeof value === 'boolean' ? value : undefined
}

/** Fast mode in new chat creation requires explicit Host advertisement of both creation-settings/v1 and fast-mode/v1. */
export function resolveCreateFastPolicy(model: Pick<CordisXModelDescriptor, 'features'> | undefined): FastModePolicy {
  const features = model?.features ?? []
  const writable = features.includes('creation-settings/v1') && features.includes('fast-mode/v1')
  return { status: writable ? 'writable' : 'unsupported', supported: writable, writable, disabled: !writable }
}

/**
 * Fast mode in an existing chat is writable only on the same connection and the session's active model when the model
 * advertises `fast-mode/v1` and the plugin holds `tasks.control`. Switching to another model on the same connection
 * separates `'switching'` from `'writable'`; cross-runtime continuation omits Fast mode (`'continuation'`).
 */
export function resolveChatFastPolicy(input: {
  readonly chat?: Pick<CordisXSessionProjection, 'ref' | 'hostId' | 'state' | 'model'>
  readonly model?: Pick<CordisXModelDescriptor, 'ref' | 'hostId' | 'features'>
  readonly canControl: boolean
  readonly running: boolean
}): FastModePolicy {
  const { chat, model, canControl, running } = input
  if (!chat || !model) return { status: 'unsupported', supported: false, writable: false, disabled: true }
  const sameConnection = model.ref.providerId === chat.ref.providerId && model.hostId === chat.hostId
  if (!sameConnection) return { status: 'continuation', supported: false, writable: false, disabled: true }
  const advertised = model.features?.includes('fast-mode/v1') ?? false
  if (!advertised) return { status: 'unsupported', supported: false, writable: false, disabled: true }
  if (!canControl) return { status: 'unsupported', supported: true, writable: false, disabled: true }
  if (chat.model.modelId !== model.ref.modelId) {
    return { status: 'switching', supported: true, writable: false, disabled: true }
  }
  if (running || chat.state !== 'active') {
    return { status: 'busy', supported: true, writable: true, disabled: true }
  }
  return { status: 'writable', supported: true, writable: true, disabled: false }
}

/**
 * Configure Fast mode on an idle existing session and verify via a real session readback before confirming.
 * Never fabricates `fastMode` when the subsequent readback omits or disagrees with the requested value.
 */
export async function configureSessionFastMode(input: {
  readonly platform: FastModeControlPlatform
  readonly expectedModelId: string
  readonly fastMode: boolean
  readonly read: () => Promise<CordisXSessionProjection>
  readonly isAlive?: () => boolean
}): Promise<ConfigureFastModeResult> {
  const latest = await input.read()
  if (input.isAlive && !input.isAlive()) return { status: 'cancelled' }
  if (latest.state !== 'active' || latest.model.modelId !== input.expectedModelId) {
    throw Error('chat.changed')
  }
  const result = await input.platform.tasks.control({
    action: 'configure-fast-mode-v1',
    session: latest.ref,
    expectedModelId: latest.model.modelId,
    fastMode: input.fastMode,
  })
  if (!result.ok) throw Error(result.error.code)
  const refreshed = await input.read()
  if (input.isAlive && !input.isAlive()) return { status: 'cancelled' }
  const observed = readNativeFastMode(refreshed)
  if (refreshed.model.modelId !== latest.model.modelId || observed !== input.fastMode) {
    return { status: 'unconfirmed', observed }
  }
  return { status: 'applied', fastMode: input.fastMode }
}

/**
 * Determine reasoning effort configurability for an existing chat:
 * - Same provider + host: gated on `configure-idle-model/v1` + `reasoning-effort/*` and `tasks.control`.
 * - Different service/runtime (next send creates a linked continuation): independently gated on target
 *   `creation-settings/v1` + `reasoning-effort/*`.
 * - Adjusting effort while a turn is running is allowed: it updates the pending selection immediately
 *   and applies cleanly before the next turn submission without mutating mid-turn.
 */
export function resolveChatEffortPolicy(input: {
  readonly chat?: Pick<CordisXSessionProjection, 'ref' | 'hostId' | 'state'>
  readonly model?: Pick<CordisXModelDescriptor, 'ref' | 'hostId' | 'features'>
  readonly canControl: boolean
  readonly running?: boolean
}): ChatEffortPolicy {
  const { chat, model, canControl } = input
  if (!chat || !model) {
    return { mode: 'in-place', efforts: [], canConfigure: false }
  }
  const sameConnection = model.ref.providerId === chat.ref.providerId && model.hostId === chat.hostId
  const advertised = advertisedEfforts(model)
  if (sameConnection) {
    if (advertised.length === 0) {
      return { mode: 'in-place', efforts: [], canConfigure: false, reasonKey: 'effort.none.advertised' }
    }
    const supportsIdle = model.features?.includes('configure-idle-model/v1') ?? false
    if (chat.state !== 'active' || !canControl || !supportsIdle) {
      return { mode: 'in-place', efforts: advertised, canConfigure: false, reasonKey: 'effort.read.only' }
    }
    return { mode: 'in-place', efforts: advertised, canConfigure: true }
  }

  const supportedForCreation = creationEfforts(model)
  if (supportedForCreation.length === 0) {
    return {
      mode: 'continuation',
      efforts: [],
      canConfigure: false,
      reasonKey: 'effort.continuation.unavailable',
    }
  }
  if (chat.state !== 'active') {
    return {
      mode: 'continuation',
      efforts: supportedForCreation,
      canConfigure: false,
      reasonKey: 'effort.continuation.unavailable',
    }
  }
  return { mode: 'continuation', efforts: supportedForCreation, canConfigure: true }
}

/** Restore a remembered effort for a target only if it remains advertised in the allowed list. */
export function restoreRememberedEffort(input: {
  readonly targetEfforts?: Readonly<Record<string, string>>
  readonly model?: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>
  readonly allowedEfforts: readonly string[]
}): string | undefined {
  const { targetEfforts, model, allowedEfforts } = input
  if (!targetEfforts || !model || allowedEfforts.length === 0) return undefined
  const remembered = targetEfforts[
    modelTargetKey({
      hostId: model.hostId,
      providerId: model.ref.providerId,
      modelId: model.ref.modelId,
    })
  ]
  return remembered && allowedEfforts.includes(remembered) ? remembered : undefined
}

export function effortDisplayLabel(level: string, t: Copy): string {
  const key = KNOWN_EFFORT_KEYS[level.trim().toLowerCase()]
  return key ? t(key) : level
}

export function modelTriggerDisplay(label: string, effort: string | undefined, t: Copy): string {
  return effort ? `${label} · ${effortDisplayLabel(effort, t)}` : label
}

export function preserveCompatibleEffort(
  model: Pick<CordisXModelDescriptor, 'features'> | undefined,
  currentEffort: string | undefined,
): string | undefined {
  if (!currentEffort) return undefined
  return advertisedEfforts(model).includes(currentEffort) ? currentEffort : undefined
}

/** Build ordered slider stops strictly from Host-advertised effort levels. */
export function buildReasoningSliderOptions(
  efforts: readonly string[],
  t: Copy,
): readonly HostReasoningSliderOption[] {
  if (efforts.length === 0) return []
  return efforts.map(level => ({ value: level, label: effortDisplayLabel(level, t) }))
}

export function ReasoningEffortSection({
  t,
  efforts,
  defaultEffort,
  value,
  disabled = false,
  pending = false,
  fast,
  fastNote,
  note,
  onChange,
}: {
  readonly t: Copy
  readonly efforts: readonly string[]
  readonly defaultEffort?: string
  readonly value: string
  readonly disabled?: boolean
  readonly pending?: boolean
  readonly fast?: FastToggleControl
  readonly fastNote?: string
  readonly note?: string
  readonly onChange: (nextEffort: string) => void
}) {
  const showFast = Boolean(fast?.supported && fast.writable)
  const sliderOptions = buildReasoningSliderOptions(efforts, t)
  const displayedValue = resolveDisplayedReasoningEffort({ value, efforts, defaultEffort })
  if (sliderOptions.length === 0 && !showFast && !note && !fastNote && !displayedValue) return null

  const currentLabel = displayedValue ? effortDisplayLabel(displayedValue, t) : undefined
  const fastState: FastToggleState = fast?.state ?? 'unknown'
  const fastEnabled = showFast && fastState === 'on'
  const fastPending = showFast && fast?.pending === true
  const fastDisabled = !showFast || disabled || fast?.disabled === true || fastPending
  const fastLabel = fastPending
    ? t('fast.pending')
    : fastEnabled
    ? t('fast.disable')
    : fastState === 'unknown'
    ? t('fast.enable.unknown')
    : t('fast.enable')

  return (
    <div className='cx-model-effort-section'>
      {(sliderOptions.length > 0 || displayedValue) && (
        <div className='cx-model-effort-header'>
          <span className='cx-model-effort-title'>{t('effort')}</span>
          {currentLabel && <span className='cx-model-effort-current'>{currentLabel}</span>}
        </div>
      )}
      {(sliderOptions.length > 0 || showFast) && (
        <div className='cx-model-effort-controls' data-has-fast={showFast ? 'true' : undefined}>
          {showFast && fast && (
            <button
              type='button'
              className='cx-fast-toggle'
              aria-label={fastLabel}
              title={fastLabel}
              aria-pressed={fastEnabled}
              aria-busy={fastPending}
              data-fast-state={fastState}
              disabled={fastDisabled}
              onClick={() => fast.onChange(!fastEnabled)}
            >
              <Icon name='host:bolt' className='cx-fast-toggle-icon' aria-hidden='true' />
            </button>
          )}
          {sliderOptions.length > 0 && (
            <ComposerReasoningSlider
              className='cx-model-effort-slider'
              aria-label={t('effort')}
              options={sliderOptions}
              value={displayedValue ?? ''}
              disabled={disabled}
              pending={pending}
              fast={fastEnabled}
              onChange={onChange}
            />
          )}
        </div>
      )}
      {fastNote && <p className='cx-model-effort-note' role='status'>{fastNote}</p>}
      {note && <p className='cx-model-effort-note'>{note}</p>}
    </div>
  )
}
