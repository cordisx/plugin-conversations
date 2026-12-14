import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import { buildMeshNodeCatalog, resolveModelMeshPeer, resolveTargetMeshPeer } from './mesh-peer-meta.js'
import { modelSelectionKey } from './model-display.js'
import { pickDefaultTarget, pickInitialLocalCwd, type RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'

/** Resolve default local cwd & model selection when entering New Chat creation mode. */
export function resolveCreateHydrationDefaults(input: {
  readonly cwd: string
  readonly chosen: string
  readonly sessions: readonly CordisXSessionSummary[]
  readonly selected?: Ref
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
}): { readonly cwd?: string; readonly providerId?: string; readonly chosen?: string } {
  const nextCwd = !input.cwd.trim()
    ? pickInitialLocalCwd(input.sessions, input.selected, input.runtimeTargets)
    : undefined
  const matchesTarget = input.runtimeTargets.length === 0
    || input.runtimeTargets.some(rt => modelSelectionKey(rt.model) === input.chosen)
  if (!input.chosen || !matchesTarget) {
    const meshCatalog = buildMeshNodeCatalog({
      targets: input.runtimeTargets,
      models: input.models,
      sessions: input.sessions,
    })
    const onlineTargets = meshCatalog.hasMeshPeers
      ? input.runtimeTargets.filter(rt => resolveTargetMeshPeer(rt, meshCatalog)?.available !== false)
      : input.runtimeTargets
    const onlineModels = meshCatalog.hasMeshPeers
      ? input.models.filter(m => resolveModelMeshPeer(m, meshCatalog)?.available !== false)
      : input.models
    const advertisedDefault = pickDefaultTarget(onlineTargets.length > 0 ? onlineTargets : input.runtimeTargets)?.model
      ?? onlineModels.find(m => m.isDefault)
      ?? onlineModels[0]
      ?? input.models.find(m => m.isDefault)
      ?? input.models[0]
    if (advertisedDefault) {
      return {
        ...(nextCwd ? { cwd: nextCwd } : {}),
        providerId: advertisedDefault.ref.providerId,
        chosen: modelSelectionKey(advertisedDefault),
      }
    }
  }
  return nextCwd ? { cwd: nextCwd } : {}
}
