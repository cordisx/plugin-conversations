import type {
  ConversationSidebarFilterContribution,
  SidebarFilterCatalogContext,
  SidebarFilterOption,
} from './conversation-sidebar-filter-contract.js'
import {
  buildMeshNodeCatalog,
  DEFAULT_MESH_NODE_FILTER,
  type MeshNodeCatalog,
  type MeshNodeFilter,
  parseMeshProviderId,
  resolveSessionMeshPeer,
} from './mesh-peer-meta.js'

export const MESH_DEVICE_SIDEBAR_FILTER_ID = 'mesh:device' as const

export function meshNodeFilterToSidebarValues(filter: MeshNodeFilter): readonly string[] {
  if (filter.kind === 'local') return ['local']
  if (filter.kind === 'node') return [`node:${filter.nodeId}`]
  if (filter.kind === 'group') return [`group:${filter.group}`]
  return []
}

export function sidebarValuesToMeshNodeFilter(values: unknown): MeshNodeFilter {
  if (!Array.isArray(values) || values.length !== 1) return DEFAULT_MESH_NODE_FILTER
  const single = values[0]
  if (typeof single !== 'string') return DEFAULT_MESH_NODE_FILTER
  if (single === 'local') return { kind: 'local' }
  if (single.startsWith('node:') && single.length > 5) {
    return { kind: 'node', nodeId: single.slice(5) }
  }
  if (single.startsWith('group:') && single.length > 6) {
    return { kind: 'group', group: single.slice(6) }
  }
  return DEFAULT_MESH_NODE_FILTER
}

function resolveCatalog(ctx: SidebarFilterCatalogContext, precomputed?: MeshNodeCatalog): MeshNodeCatalog {
  return precomputed ?? buildMeshNodeCatalog({
    targets: ctx.runtimeTargets,
    models: ctx.models,
    sessions: ctx.sessions,
  })
}

function mapStatusTone(status: string): 'online' | 'offline' | 'degraded' {
  if (status === 'offline') return 'offline'
  if (status === 'degraded' || status === 'draining' || status === 'reconciling') return 'degraded'
  return 'online'
}

/**
 * Built-in fallback `mesh:device` filter contribution used ONLY when no external `mesh:device`
 * contribution has been registered by Host/Mesh yet while `meshCatalog.hasMeshPeers` is true.
 * Yields immediately whenever an external `mesh:device` contribution registers.
 */
export function createFallbackMeshDeviceFilterContribution(
  precomputedCatalog?: MeshNodeCatalog,
): ConversationSidebarFilterContribution<readonly string[]> {
  return {
    id: MESH_DEVICE_SIDEBAR_FILTER_ID,
    label: locale => (locale === 'zh-CN' ? '设备' : 'Device'),
    icon: 'host:network',
    order: 10,
    control: {
      kind: 'multi-select',
      placeholder: locale => (locale === 'zh-CN' ? '全部设备' : 'All devices'),
      allLabel: locale => (locale === 'zh-CN' ? '全部设备' : 'All devices'),
    },
    defaultValue: [],
    visible: ctx => resolveCatalog(ctx, precomputedCatalog).hasMeshPeers,
    getOptions: ctx => {
      const catalog = resolveCatalog(ctx, precomputedCatalog)
      if (!catalog.hasMeshPeers) return []
      const options: SidebarFilterOption[] = [
        {
          value: 'local',
          label: ctx.locale === 'zh-CN' ? '本机' : 'Local',
          statusTone: 'online',
        },
      ]
      const peerGroupHeading = ctx.locale === 'zh-CN' ? 'Mesh 节点' : 'Mesh peers'
      for (const peer of catalog.peers) {
        options.push({
          value: `node:${peer.nodeId}`,
          label: peer.displayName,
          group: peerGroupHeading,
          statusTone: mapStatusTone(peer.status),
          badge: peer.available
            ? (ctx.locale === 'zh-CN' ? '在线' : 'Online')
            : (ctx.locale === 'zh-CN' ? '离线' : 'Offline'),
        })
      }
      if (catalog.groups.length > 0) {
        const groupHeading = ctx.locale === 'zh-CN' ? '节点分组' : 'Node groups'
        for (const group of catalog.groups) {
          options.push({
            value: `group:${group}`,
            label: group,
            group: groupHeading,
            icon: 'host:tags',
          })
        }
      }
      return options
    },
    isActive: value => Array.isArray(value) && value.length > 0,
    formatActiveSummary: (value, ctx) => {
      if (!Array.isArray(value) || value.length === 0) return undefined
      const catalog = resolveCatalog(ctx, precomputedCatalog)
      const prefix = ctx.locale === 'zh-CN' ? '设备' : 'Device'
      if (value.length === 1) {
        const only = value[0]
        if (only === 'local') {
          return `${prefix}: ${ctx.locale === 'zh-CN' ? '本机' : 'Local'}`
        }
        if (only.startsWith('node:')) {
          const nodeId = only.slice(5)
          const peer = catalog.byNodeId.get(nodeId)
          return `${prefix}: ${peer?.displayName ?? nodeId}`
        }
        if (only.startsWith('group:')) {
          return `${prefix}: ${only.slice(6)}`
        }
      }
      return ctx.locale === 'zh-CN' ? `${prefix}: ${value.length} 台` : `${prefix}: ${value.length}`
    },
    matches: (session, value, ctx) => {
      if (!Array.isArray(value) || value.length === 0) return true
      const catalog = resolveCatalog(ctx, precomputedCatalog)
      const peer = resolveSessionMeshPeer(session, catalog)
      for (const selected of value) {
        if (selected === 'local' && !peer) return true
        if (peer && selected.startsWith('node:') && peer.nodeId === selected.slice(5)) return true
        if (peer && selected.startsWith('group:') && peer.groups.includes(selected.slice(6))) return true
      }
      return false
    },
    toServerQuery: (value, ctx) => {
      if (!Array.isArray(value) || value.length === 0) return {}
      const catalog = resolveCatalog(ctx, precomputedCatalog)
      const candidateProviderIds = new Set<string>()
      for (const target of ctx.runtimeTargets) {
        const pid = target.model.ref.providerId?.trim()
        if (pid) candidateProviderIds.add(pid)
      }
      for (const model of ctx.models) {
        const pid = model.ref.providerId?.trim()
        if (pid) candidateProviderIds.add(pid)
      }
      for (const session of ctx.sessions) {
        const pid = (session.ref.providerId || session.model?.providerId || '').trim()
        if (pid) candidateProviderIds.add(pid)
      }

      const selectedNodes = new Set<string>()
      const selectedGroups = new Set<string>()
      let includeLocal = false
      for (const selected of value) {
        if (selected === 'local') {
          includeLocal = true
        } else if (selected.startsWith('node:') && selected.length > 5) {
          selectedNodes.add(selected.slice(5))
        } else if (selected.startsWith('group:') && selected.length > 6) {
          selectedGroups.add(selected.slice(6))
        }
      }

      const matched: string[] = []
      for (const providerId of candidateProviderIds) {
        const parsed = parseMeshProviderId(providerId)
        if (!parsed) {
          if (includeLocal) matched.push(providerId)
          continue
        }
        if (selectedNodes.has(parsed.nodeId)) {
          matched.push(providerId)
          continue
        }
        if (selectedGroups.size > 0) {
          const peer = catalog.byNodeId.get(parsed.nodeId)
          if (peer && peer.groups.some(group => selectedGroups.has(group))) {
            matched.push(providerId)
          }
        }
      }

      if (matched.length === 0) return {}
      matched.sort((a, b) => a.localeCompare(b))
      return { providerIds: matched }
    },
  }
}
