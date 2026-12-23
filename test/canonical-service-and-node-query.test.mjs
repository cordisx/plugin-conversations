import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const {
  cleanServiceDisplayLabel,
  deduplicateRuntimeServices,
  pickTargetForLocalWorkspace,
  pickTargetForMeshPeer,
  resolveCanonicalServiceId,
} = await import('../src/runtime-targets.ts')
const { createFallbackMeshDeviceFilterContribution } = await import('../src/mesh-sidebar-filter-fallback.ts')
const { buildMeshNodeCatalog } = await import('../src/mesh-peer-meta.ts')
const { normalizeServerFilterQuery } = await import('../src/server-filter-query.ts')
const { resolveSidebarCatalogMeta } = await import('../src/use-sidebar-filters.ts')

function makeTarget(opts) {
  return {
    runtimeId: opts.runtimeId ?? 'codex',
    runtimeLabel: opts.runtimeLabel ?? 'Codex',
    serviceId: opts.serviceId,
    serviceLabel: opts.serviceLabel,
    ...(opts.canonicalServiceId ? { canonicalServiceId: opts.canonicalServiceId } : {}),
    ...(opts.nodeId ? { nodeId: opts.nodeId } : {}),
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      ref: { providerId: opts.providerId ?? opts.serviceId, modelId: opts.modelId },
      hostId: opts.hostId ?? 'local',
      label: opts.modelId,
      isDefault: opts.isDefault === true,
    },
  }
}

test('resolveCanonicalServiceId normalizes local, ACP-wrapped, and mesh targets cleanly', () => {
  assert.equal(resolveCanonicalServiceId('agent-plan'), 'agent-plan')
  assert.equal(resolveCanonicalServiceId('acp-agy-agent-plan'), 'agent-plan')
  assert.equal(resolveCanonicalServiceId('mesh:node_sanjie:agent-plan'), 'agent-plan')
  assert.equal(resolveCanonicalServiceId('mesh:node_sanjie:acp-dsh-fm-aiden'), 'fm-aiden')
  assert.equal(resolveCanonicalServiceId('agy-local'), 'agy')
  assert.equal(resolveCanonicalServiceId('claude-code-local'), 'claude-code')
  assert.equal(resolveCanonicalServiceId('acp-aiden'), 'aiden')

  const remoteTarget = makeTarget({
    serviceId: 'mesh:node_sanjie:agent-plan',
    serviceLabel: '三介 · agent-plan',
    canonicalServiceId: 'agent-plan',
    modelId: 'seed-2',
  })
  assert.equal(resolveCanonicalServiceId(remoteTarget), 'agent-plan')
  assert.equal(cleanServiceDisplayLabel(remoteTarget.serviceId, remoteTarget.serviceLabel, 'agent-plan'), 'agent-plan')
})

test('deduplicateRuntimeServices collapses duplicate mesh/local service entries by canonicalServiceId', () => {
  const targets = [
    makeTarget({ serviceId: 'agent-plan', serviceLabel: 'Agent Plan', modelId: 'seed-1' }),
    makeTarget({
      serviceId: 'mesh:node_peer1:agent-plan',
      serviceLabel: 'Peer1 · agent-plan',
      modelId: 'seed-1',
      hostId: 'node_peer1',
    }),
    makeTarget({
      serviceId: 'mesh:node_peer1:fm-aiden',
      serviceLabel: 'Peer1 · fm-aiden',
      modelId: 'aiden-1',
      hostId: 'node_peer1',
    }),
  ]
  const services = deduplicateRuntimeServices(targets)
  assert.deepEqual(services, [
    { id: 'agent-plan', label: 'Agent Plan' },
    { id: 'fm-aiden', label: 'fm-aiden' },
  ])
})

test('cross-device switching matches local <-> mesh peer target by canonicalServiceId + modelId', () => {
  const targets = [
    makeTarget({ serviceId: 'openai', serviceLabel: 'OpenAI', modelId: 'gpt-5', isDefault: true }),
    makeTarget({ serviceId: 'agent-plan', serviceLabel: 'Agent Plan', modelId: 'seed-1' }),
    makeTarget({
      serviceId: 'mesh:node_sanjie:openai',
      serviceLabel: '三介 · openai',
      modelId: 'gpt-5',
      hostId: 'node_sanjie',
      isDefault: true,
    }),
    makeTarget({
      serviceId: 'mesh:node_sanjie:agent-plan',
      serviceLabel: '三介 · agent-plan',
      modelId: 'seed-1',
      hostId: 'node_sanjie',
    }),
  ]
  const toRemote = pickTargetForMeshPeer(targets, 'node_sanjie', { serviceId: 'agent-plan', modelId: 'seed-1' })
  assert.equal(toRemote?.serviceId, 'mesh:node_sanjie:agent-plan')
  assert.equal(toRemote?.model.ref.modelId, 'seed-1')

  const backLocal = pickTargetForLocalWorkspace(targets, undefined, {
    serviceId: 'mesh:node_sanjie:agent-plan',
    modelId: 'seed-1',
  })
  assert.equal(backLocal?.serviceId, 'agent-plan')
  assert.equal(backLocal?.model.ref.modelId, 'seed-1')
})

test('fallback mesh:device emits orthogonal nodeIds and resolveSidebarCatalogMeta preserves server metadata for nodeIds', () => {
  const models = [
    makeTarget({ serviceId: 'openai', serviceLabel: 'OpenAI', modelId: 'gpt-5' }).model,
    makeTarget({
      serviceId: 'mesh:node_peer1:openai',
      serviceLabel: 'Peer1 · openai',
      modelId: 'gpt-5',
      hostId: 'node_peer1',
    }).model,
  ]
  const catalog = buildMeshNodeCatalog({ targets: [], models, sessions: [] })
  const contrib = createFallbackMeshDeviceFilterContribution(catalog)
  const ctx = { locale: 'zh-CN', sessions: [], models, runtimeTargets: [], searchTerm: '' }
  assert.deepEqual(contrib.toServerQuery(['local'], ctx), { nodeIds: ['local'] })
  assert.deepEqual(contrib.toServerQuery(['node:node_peer1'], ctx), { nodeIds: ['node_peer1'] })

  const norm = normalizeServerFilterQuery({ nodeIds: ['local'] })
  assert.equal(norm.hasFilter, true)
  assert.deepEqual(norm.listPatch, { nodeIds: ['local'] })

  const meta = resolveSidebarCatalogMeta({
    sidebarFiltersActive: true,
    serverQueryNodeIds: ['local'],
    allActiveFiltersServerBacked: true,
    nativeGroups: [],
    nativeProjects: [],
    serverFilterMeta: {
      nativeGroups: [{ id: 'ng:h', name: '历史', sessionCount: 2 }],
      nativeProjects: [],
      ungroupedCount: 5,
    },
  })
  assert.equal(meta.nativeGroups.length, 1)
  assert.equal(meta.nativeGroups[0].name, '历史')
})
