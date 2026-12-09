import type { ComponentType } from 'cordisx/react'
import * as HostUI from 'cordisx/ui'
import type { ObservedExecutionPolicy } from './execution-permission-menu.js'
import type { RuntimeDefaultExecutionPolicy, SessionExecutionPresetId } from './execution-policy-preference.js'
import type { ExecutionPolicyRecoveryState } from './execution-policy-recovery.js'
import type { Ref } from './session.js'

export type HostSessionExecutionPolicyObservationRecovery = {
  readonly state?: ExecutionPolicyRecoveryState
  readonly message?: string
  readonly disabled?: boolean
  readonly hostManaged?: true
  readonly onRecovered?: () => void | Promise<void>
  readonly onRequest?: () => void | Promise<void>
}

export type HostSessionExecutionPolicyControlProps = {
  readonly className?: string
  readonly session?: Readonly<Ref>
  readonly policy?: ObservedExecutionPolicy
  readonly runtimeId?: string
  readonly defaultPolicy?: RuntimeDefaultExecutionPolicy
  readonly selectedPreset?: SessionExecutionPresetId
  readonly onPresetChange?: (preset: SessionExecutionPresetId, policy: RuntimeDefaultExecutionPolicy) => void
  readonly readOnly?: boolean
  readonly locale?: string
  readonly disabled?: boolean
  readonly 'aria-label'?: string
  readonly observationRecovery?: HostSessionExecutionPolicyObservationRecovery
  readonly onPolicyUpdated?: () => void | Promise<void>
}

const EXECUTION_POLICY_CONTROL_KEY = ['SessionExecution', 'PolicyControl'].join('')

/**
 * Resolve the public Host-owned `SessionExecutionPolicyControl` from `cordisx/ui` when published.
 * Never imports Host signing or registration APIs; returns `undefined` on older Hosts.
 */
export function resolveSessionExecutionPolicyControl():
  | ComponentType<HostSessionExecutionPolicyControlProps>
  | undefined
{
  const candidate = Reflect.get(HostUI, EXECUTION_POLICY_CONTROL_KEY)
  return typeof candidate === 'function'
    ? (candidate as ComponentType<HostSessionExecutionPolicyControlProps>)
    : undefined
}

export function HostSessionExecutionPolicyControl(props: HostSessionExecutionPolicyControlProps) {
  const Control = resolveSessionExecutionPolicyControl()
  if (!Control) return null
  return <Control {...props} />
}
