import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { active, same } from './session.js'
import { planTarget, type TargetSelection } from './target-selection.js'

/** Select a destination only for this send; selectors themselves never create or mutate a task. */
export async function prepareSendTarget(input: {
  chat: CordisXSessionProjection
  selection: TargetSelection
  models: readonly CordisXModelDescriptor[]
  canControl: boolean
  appliedEffort?: string
  configure: (model: CordisXModelDescriptor, effort?: string) => Promise<CordisXSessionProjection>
}): Promise<CordisXSessionProjection> {
  const plan = planTarget(input.chat, input.selection, input.models, input.canControl, input.appliedEffort)
  if (plan.kind === 'unavailable') throw Error('target.unavailable')
  if (plan.kind === 'unchanged') return input.chat
  if (active(input.chat) || input.chat.turns.some(turn => turn.state === 'unknown')) throw Error('target.busy')
  if (plan.kind === 'configure') {
    const observed = await input.configure(plan.model, plan.effort)
    if (
      !same(observed.ref, input.chat.ref) || observed.hostId !== plan.model.hostId
      || observed.model.providerId !== plan.model.ref.providerId || observed.model.modelId !== plan.model.ref.modelId
    ) throw Error('wrong.model')
    return observed
  }
  // A fresh task with copied text is not a linked, authorized continuation.
  // Preserve the draft until the Host exposes the continuation contract here.
  throw Error('target.continuation-unavailable')
}
