import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import {
  isAbsoluteCwd,
  type PairedSshWorkspaceOption,
  pickDefaultTarget,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'
import {
  deriveRepoNameFromOrigin,
  normalizeWorkspacePathKey,
  type WorkspaceGitMeta,
  workspaceGitMetaKey,
} from './workspace-git-client.js'

export type MeshWorkspaceCategoryTab = `mesh:${string}`
export type WorkspaceCategoryTab = 'local' | 'ssh' | 'cloud' | MeshWorkspaceCategoryTab

export const WORKSPACE_CATEGORY_TABS: readonly ('local' | 'ssh' | 'cloud')[] = ['local', 'ssh', 'cloud']

export function meshCategoryTabId(nodeId: string): MeshWorkspaceCategoryTab {
  return `mesh:${nodeId}`
}

export function isMeshCategoryTab(tab: WorkspaceCategoryTab): tab is MeshWorkspaceCategoryTab {
  return tab.startsWith('mesh:') && tab.length > 5
}

export function meshCategoryNodeId(tab: WorkspaceCategoryTab): string | undefined {
  return isMeshCategoryTab(tab) ? tab.slice(5) : undefined
}

export type CloudWorkspaceOption = {
  readonly id: string
  readonly hostId: string
  readonly name: string
  readonly environment?: string
  readonly cwd?: string
  readonly runtimeId: string
  readonly runtimeLabel: string
  readonly serviceLabels: readonly string[]
  readonly connected: boolean
}

export type LocalWorkspaceItem = {
  readonly id: string
  readonly path: string
  readonly name: string
}

export type MeshWorkspaceItem = {
  readonly id: string
  readonly nodeId: string
  readonly path: string
  readonly name: string
}

export type WorkspaceCheckoutVariant = {
  readonly id: string
  readonly locationKind: 'local' | 'mesh'
  readonly nodeId?: string
  readonly nodeLabel: string
  readonly nodeAvailable: boolean
  readonly path: string
  readonly name: string
  readonly gitMeta?: WorkspaceGitMeta
}

export type MergedWorkspaceGroup = {
  readonly id: string
  readonly gitOriginKey?: string
  readonly originUrl?: string
  readonly isGitRepo: boolean
  readonly displayName: string
  readonly primary: WorkspaceCheckoutVariant
  readonly tabVariants: readonly WorkspaceCheckoutVariant[]
  readonly allVariants: readonly WorkspaceCheckoutVariant[]
  readonly hasLocalCheckout: boolean
  readonly isRemoteOnly: boolean
}

export type CustomLocalPathCandidate = {
  readonly displayPath: string
  readonly resolvedPath: string
}

export type WorkspacePickerActionItem =
  | { readonly kind: 'none'; readonly id: 'workspace:none' }
  | { readonly kind: 'local'; readonly id: string; readonly path: string; readonly name: string }
  | {
    readonly kind: 'custom-local'
    readonly id: string
    readonly displayPath: string
    readonly resolvedPath: string
  }
  | {
    readonly kind: 'mesh'
    readonly id: string
    readonly nodeId: string
    readonly path: string
    readonly name: string
  }
  | {
    readonly kind: 'custom-mesh'
    readonly id: string
    readonly nodeId: string
    readonly displayPath: string
    readonly resolvedPath: string
  }
  | { readonly kind: 'ssh'; readonly id: string; readonly option: PairedSshWorkspaceOption }
  | { readonly kind: 'cloud'; readonly id: string; readonly option: CloudWorkspaceOption }

export type FilteredWorkspacePicker = {
  readonly showNone: boolean
  readonly local: readonly LocalWorkspaceItem[]
  readonly localGroups: readonly MergedWorkspaceGroup[]
  readonly customLocalPath?: CustomLocalPathCandidate
  readonly mesh: readonly MeshWorkspaceItem[]
  readonly meshGroups: readonly MergedWorkspaceGroup[]
  readonly customMeshPath?: CustomLocalPathCandidate
  readonly ssh: readonly PairedSshWorkspaceOption[]
  readonly cloud: readonly CloudWorkspaceOption[]
  readonly flatNavigable: readonly WorkspacePickerActionItem[]
  readonly totalMatches: number
  readonly hasQuery: boolean
}

const DISCONNECTED_STATUSES = new Set(['disconnected', 'offline', 'unreachable'])

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function readTrimmedString(obj: Record<string, unknown> | undefined, keys: readonly string[]): string | undefined {
  if (!obj) return undefined
  for (const key of keys) {
    const raw = obj[key]
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      if (trimmed.length > 0) return trimmed
    }
  }
  return undefined
}

function isCloudKindValue(value: string | undefined): boolean {
  if (!value) return false
  const lower = value.trim().toLowerCase()
  return lower === 'cloud'
    || lower === 'codex-cloud'
    || lower.startsWith('cloud-')
    || lower.startsWith('cloud:')
    || lower.startsWith('cloud/')
}

export function isCloudRuntimeTarget(target: RuntimeTarget): boolean {
  if (isCloudKindValue(target.runtimeId)) return true
  const ws = asRecord(target.workspace)
  return isCloudKindValue(readTrimmedString(ws, ['kind', 'type']))
}

/** Collect cloud workspaces or environments advertised via Host `runtimeTargets`. */
export function collectCloudWorkspaces(targets: readonly RuntimeTarget[]): readonly CloudWorkspaceOption[] {
  const groups = new Map<
    string,
    {
      readonly id: string
      readonly hostId: string
      readonly name: string
      readonly environment?: string
      readonly cwd?: string
      readonly runtimeId: string
      readonly runtimeLabel: string
      readonly serviceLabels: string[]
      connected: boolean
    }
  >()

  for (const target of targets) {
    if (!isCloudRuntimeTarget(target)) continue
    const ws = asRecord(target.workspace)
    const cwd = readTrimmedString(ws, ['cwd', 'path'])
    const environment = readTrimmedString(ws, ['environment', 'env', 'region', 'label'])
    const explicitName = readTrimmedString(ws, ['projectName', 'name', 'workspace', 'repo'])
    const name = explicitName
      ?? (cwd ? workspaceDisplayName(cwd) : undefined)
      ?? environment
      ?? target.serviceLabel
      ?? target.runtimeLabel
    const statusStr = readTrimmedString(ws, ['connectionState', 'status', 'state'])?.toLowerCase()
    const connected = ws?.connected !== false && !(statusStr && DISCONNECTED_STATUSES.has(statusStr))
    const id = JSON.stringify(['cloud', target.model.hostId, cwd ?? environment ?? name])
    const existing = groups.get(id)
    if (existing) {
      if (!existing.serviceLabels.includes(target.serviceLabel)) {
        existing.serviceLabels.push(target.serviceLabel)
      }
      if (connected) existing.connected = true
    } else {
      groups.set(id, {
        id,
        hostId: target.model.hostId,
        name,
        ...(environment && environment !== name ? { environment } : {}),
        ...(cwd ? { cwd } : {}),
        runtimeId: target.runtimeId,
        runtimeLabel: target.runtimeLabel,
        serviceLabels: [target.serviceLabel],
        connected,
      })
    }
  }

  return [...groups.values()]
}

export function pickTargetForCloudWorkspace(
  targets: readonly RuntimeTarget[],
  option: Pick<CloudWorkspaceOption, 'hostId' | 'cwd'>,
  current?: { readonly serviceId?: string; readonly modelId?: string },
): RuntimeTarget | undefined {
  const pool = targets.filter(target => {
    if (!isCloudRuntimeTarget(target) || target.model.hostId !== option.hostId) return false
    if (!option.cwd) return true
    const ws = asRecord(target.workspace)
    return readTrimmedString(ws, ['cwd', 'path']) === option.cwd
  })
  if (!pool.length) return undefined
  if (current?.serviceId && current.modelId) {
    const exact = pool.find(t => t.serviceId === current.serviceId && t.model.ref.modelId === current.modelId)
    if (exact) return exact
  }
  if (current?.serviceId) {
    const sameService = pool.filter(t => t.serviceId === current.serviceId)
    if (sameService.length) return pickDefaultTarget(sameService)
  }
  if (current?.modelId) {
    const sameModel = pool.find(t => t.model.ref.modelId === current.modelId)
    if (sameModel) return sameModel
  }
  return pickDefaultTarget(pool)
}

export function tokenizeWorkspaceQuery(query: string): readonly string[] {
  return query.trim().toLowerCase().split(/\s+/u).filter(Boolean)
}

export function matchesWorkspaceTokens(tokens: readonly string[], fields: readonly (string | undefined)[]): boolean {
  if (tokens.length === 0) return true
  const haystack = fields.filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ')
    .toLowerCase()
  return tokens.every(token => haystack.includes(token))
}

function normalizePathForCompare(path: string): string {
  return normalizeWorkspacePathKey(path)
}

function inferHomeDirectory(paths: readonly string[]): string | undefined {
  for (const path of paths) {
    const match = /^(\/(?:Users|home)\/[^/]+)(?:\/|$)/u.exec(path.trim())
    if (match?.[1]) return match[1]
  }
  return undefined
}

/**
 * Resolve a typed path in the bottom search bar on Local or Mesh peer tabs.
 * Supports absolute paths (`/Users/...`, `/home/...`, `C:\...`) and tilde-home paths (`~/...`)
 * while omitting paths that are already present in the known directory list.
 */
export function resolveCustomLocalPath(
  query: string,
  knownPaths: readonly string[],
  hintPaths: readonly string[] = knownPaths,
): CustomLocalPathCandidate | undefined {
  const trimmed = query.trim()
  if (!trimmed || trimmed.length > 4096 || /[\r\n\0]/u.test(trimmed)) return undefined

  const normalizedKnown = new Set(knownPaths.map(normalizePathForCompare))
  if (isAbsoluteCwd(trimmed)) {
    const normalized = normalizePathForCompare(trimmed)
    if (normalizedKnown.has(normalized)) return undefined
    return { displayPath: trimmed, resolvedPath: normalized }
  }

  if (trimmed.startsWith('~/') && trimmed.length > 2) {
    const homeDir = inferHomeDirectory(hintPaths)
    const expanded = homeDir ? normalizePathForCompare(`${homeDir}${trimmed.slice(1)}`) : trimmed
    if (normalizedKnown.has(normalizePathForCompare(expanded))) return undefined
    return { displayPath: trimmed, resolvedPath: expanded }
  }

  return undefined
}

/**
 * Build git-origin merged workspace groups for either the Local tab or a specific Mesh peer tab,
 * linking every matching checkout across local + all Mesh peers sharing the same `gitOriginKey`.
 */
export function buildMergedWorkspaceGroups(input: {
  readonly scope: { readonly kind: 'local' } | { readonly kind: 'mesh'; readonly nodeId: string }
  readonly localDirectories: readonly string[]
  readonly localLabel: string
  readonly meshPeers?: readonly MeshPeerDescriptor[]
  readonly meshWorkspacesByNode?: Readonly<Record<string, readonly string[]>>
  readonly gitMetaByKey?: ReadonlyMap<string, WorkspaceGitMeta>
  readonly activeLocation?: {
    readonly kind: 'local' | 'mesh'
    readonly nodeId?: string
    readonly cwd: string
  }
}): readonly MergedWorkspaceGroup[] {
  const {
    scope,
    localDirectories,
    localLabel,
    meshPeers = [],
    meshWorkspacesByNode = {},
    gitMetaByKey,
    activeLocation,
  } = input

  const peerById = new Map(meshPeers.map(peer => [peer.nodeId, peer] as const))

  const allVariants: WorkspaceCheckoutVariant[] = []
  const seenVariantKeys = new Set<string>()

  const pushVariant = (variant: WorkspaceCheckoutVariant) => {
    const dedupeKey = `${variant.locationKind}\0${variant.nodeId ?? 'local'}\0${normalizePathForCompare(variant.path)}`
    if (seenVariantKeys.has(dedupeKey)) return
    seenVariantKeys.add(dedupeKey)
    allVariants.push(variant)
  }

  for (const path of localDirectories) {
    const trimmed = path.trim()
    if (!trimmed) continue
    const gitMeta = gitMetaByKey?.get(workspaceGitMetaKey(trimmed))
    pushVariant({
      id: `local:${trimmed}`,
      locationKind: 'local',
      nodeLabel: localLabel,
      nodeAvailable: true,
      path: trimmed,
      name: workspaceDisplayName(trimmed),
      ...(gitMeta ? { gitMeta } : {}),
    })
  }

  const orderedPeerIds: string[] = []
  const seenPeerIds = new Set<string>()
  for (const peer of meshPeers) {
    if (!seenPeerIds.has(peer.nodeId)) {
      seenPeerIds.add(peer.nodeId)
      orderedPeerIds.push(peer.nodeId)
    }
  }
  for (const nodeId of Object.keys(meshWorkspacesByNode)) {
    if (!seenPeerIds.has(nodeId)) {
      seenPeerIds.add(nodeId)
      orderedPeerIds.push(nodeId)
    }
  }

  for (const nodeId of orderedPeerIds) {
    const paths = meshWorkspacesByNode[nodeId] ?? []
    const peer = peerById.get(nodeId)
    const nodeLabel = peer?.displayName ?? nodeId
    const nodeAvailable = peer ? peer.available : true
    for (const path of paths) {
      const trimmed = path.trim()
      if (!trimmed) continue
      const gitMeta = gitMetaByKey?.get(workspaceGitMetaKey(trimmed, nodeId))
      pushVariant({
        id: `mesh:${nodeId}:${trimmed}`,
        locationKind: 'mesh',
        nodeId,
        nodeLabel,
        nodeAvailable,
        path: trimmed,
        name: workspaceDisplayName(trimmed),
        ...(gitMeta ? { gitMeta } : {}),
      })
    }
  }

  // Group all variants that have a normalized gitOriginKey across local + mesh peers.
  const variantsByOrigin = new Map<string, WorkspaceCheckoutVariant[]>()
  for (const variant of allVariants) {
    const originKey = variant.gitMeta?.isGitRepo ? variant.gitMeta.gitOriginKey?.trim() : undefined
    if (!originKey) continue
    const list = variantsByOrigin.get(originKey)
    if (list) list.push(variant)
    else variantsByOrigin.set(originKey, [variant])
  }

  const scopedVariants = scope.kind === 'local'
    ? allVariants.filter(v => v.locationKind === 'local')
    : allVariants.filter(v => v.locationKind === 'mesh' && v.nodeId === scope.nodeId)

  const groups: MergedWorkspaceGroup[] = []
  const seenOriginInTab = new Set<string>()
  const activeNormalizedCwd = activeLocation?.cwd ? normalizePathForCompare(activeLocation.cwd) : ''

  for (const variant of scopedVariants) {
    const originKey = variant.gitMeta?.isGitRepo ? variant.gitMeta.gitOriginKey?.trim() : undefined
    if (originKey) {
      if (seenOriginInTab.has(originKey)) continue
      seenOriginInTab.add(originKey)
      const tabVariants = scopedVariants.filter(
        v => v.gitMeta?.isGitRepo && v.gitMeta.gitOriginKey?.trim() === originKey,
      )
      const crossVariants = variantsByOrigin.get(originKey) ?? tabVariants
      const selectedInTab = tabVariants.find(v =>
        activeLocation
        && activeLocation.kind === v.locationKind
        && (v.locationKind === 'local' || activeLocation.nodeId === v.nodeId)
        && normalizePathForCompare(v.path) === activeNormalizedCwd
      )
      const primary = selectedInTab ?? tabVariants[0] ?? variant
      const originUrl = crossVariants.find(v => v.gitMeta?.originUrl)?.gitMeta?.originUrl
      const hasLocalCheckout = crossVariants.some(v => v.locationKind === 'local')
      const displayName = deriveRepoNameFromOrigin(originUrl, primary.path)
      groups.push({
        id: primary.id,
        gitOriginKey: originKey,
        ...(originUrl ? { originUrl } : {}),
        isGitRepo: true,
        displayName,
        primary,
        tabVariants,
        allVariants: crossVariants,
        hasLocalCheckout,
        isRemoteOnly: scope.kind === 'mesh' && !hasLocalCheckout,
      })
      continue
    }

    groups.push({
      id: variant.id,
      ...(variant.gitMeta?.originUrl ? { originUrl: variant.gitMeta.originUrl } : {}),
      isGitRepo: Boolean(variant.gitMeta?.isGitRepo),
      displayName: variant.name,
      primary: variant,
      tabVariants: [variant],
      allVariants: [variant],
      hasLocalCheckout: scope.kind === 'local',
      isRemoteOnly: scope.kind === 'mesh',
    })
  }

  return groups
}

const NONE_SEARCH_FIELDS = [
  '无工作项目',
  '不选择工作目录',
  '无目录',
  '清除工作目录',
  'no workspace',
  'no directory',
  'none',
  'clear',
]

export function filterWorkspacePickerItems(input: {
  readonly query: string
  readonly category: WorkspaceCategoryTab
  readonly cloudOptions: readonly CloudWorkspaceOption[]
  readonly sshOptions: readonly PairedSshWorkspaceOption[]
  readonly localDirectories: readonly string[]
  readonly canUseLocalWorkspace: boolean
  readonly currentCwd?: string
  readonly meshPeers?: readonly MeshPeerDescriptor[]
  readonly meshWorkspacesByNode?: Readonly<Record<string, readonly string[]>>
  readonly gitMetaByKey?: ReadonlyMap<string, WorkspaceGitMeta>
  readonly localLabel?: string
  readonly activeLocation?: {
    readonly kind: 'local' | 'mesh'
    readonly nodeId?: string
    readonly cwd: string
  }
}): FilteredWorkspacePicker {
  const tokens = tokenizeWorkspaceQuery(input.query)
  const hasQuery = tokens.length > 0

  const showNone = !hasQuery || matchesWorkspaceTokens(tokens, NONE_SEARCH_FIELDS)

  const localGroupsAll = input.canUseLocalWorkspace && input.category === 'local'
    ? buildMergedWorkspaceGroups({
      scope: { kind: 'local' },
      localDirectories: input.localDirectories,
      localLabel: input.localLabel ?? '本地',
      meshPeers: input.meshPeers,
      meshWorkspacesByNode: input.meshWorkspacesByNode,
      gitMetaByKey: input.gitMetaByKey,
      activeLocation: input.activeLocation,
    })
    : []

  const localGroups = localGroupsAll.filter(group =>
    matchesWorkspaceTokens(tokens, [
      group.displayName,
      group.gitOriginKey,
      ...group.allVariants.flatMap(v => [v.name, v.path, v.nodeLabel, v.gitMeta?.branch]),
      '本地',
      'local',
    ])
  )

  const local: LocalWorkspaceItem[] = localGroups.map(group => ({
    id: group.id,
    path: group.primary.path,
    name: group.displayName,
  }))

  const hintPaths = input.currentCwd ? [input.currentCwd, ...input.localDirectories] : input.localDirectories
  const customLocalPath = input.canUseLocalWorkspace && input.category === 'local'
    ? resolveCustomLocalPath(input.query, input.localDirectories, hintPaths)
    : undefined

  const activeMeshNodeId = meshCategoryNodeId(input.category)
  const activeMeshPeer = activeMeshNodeId
    ? input.meshPeers?.find(p => p.nodeId === activeMeshNodeId)
    : undefined
  const activeMeshDirs = activeMeshNodeId ? (input.meshWorkspacesByNode?.[activeMeshNodeId] ?? []) : []

  const meshGroupsAll = activeMeshNodeId
    ? buildMergedWorkspaceGroups({
      scope: { kind: 'mesh', nodeId: activeMeshNodeId },
      localDirectories: input.localDirectories,
      localLabel: input.localLabel ?? '本地',
      meshPeers: input.meshPeers,
      meshWorkspacesByNode: input.meshWorkspacesByNode,
      gitMetaByKey: input.gitMetaByKey,
      activeLocation: input.activeLocation,
    })
    : []

  const meshGroups = meshGroupsAll.filter(group =>
    matchesWorkspaceTokens(tokens, [
      group.displayName,
      group.gitOriginKey,
      activeMeshPeer?.displayName,
      activeMeshNodeId,
      ...group.allVariants.flatMap(v => [v.name, v.path, v.nodeLabel, v.gitMeta?.branch]),
      'mesh',
      '远端',
      'remote',
    ])
  )

  const mesh: MeshWorkspaceItem[] = activeMeshNodeId
    ? meshGroups.map(group => ({
      id: group.id,
      nodeId: activeMeshNodeId,
      path: group.primary.path,
      name: group.displayName,
    }))
    : []

  const meshHintPaths = input.activeLocation?.kind === 'mesh' && input.activeLocation.nodeId === activeMeshNodeId
      && input.activeLocation.cwd
    ? [input.activeLocation.cwd, ...activeMeshDirs]
    : activeMeshDirs
  const customMeshPath = activeMeshNodeId && (!activeMeshPeer || activeMeshPeer.available)
    ? resolveCustomLocalPath(input.query, activeMeshDirs, meshHintPaths)
    : undefined

  const ssh = input.category === 'ssh'
    ? input.sshOptions.filter(option =>
      matchesWorkspaceTokens(tokens, [
        option.name,
        option.cwd,
        option.hostId,
        option.runtimeLabel,
        ...option.serviceLabels,
        'ssh',
        '远端',
        'remote',
      ])
    )
    : []

  const cloud = input.category === 'cloud'
    ? input.cloudOptions.filter(option =>
      matchesWorkspaceTokens(tokens, [
        option.name,
        option.environment,
        option.cwd,
        option.hostId,
        option.runtimeLabel,
        ...option.serviceLabels,
        '云端',
        'cloud',
      ])
    )
    : []

  const flatNavigable: WorkspacePickerActionItem[] = []
  if (showNone && (!activeMeshPeer || activeMeshPeer.available)) {
    flatNavigable.push({ kind: 'none', id: 'workspace:none' })
  }
  for (const item of local) {
    flatNavigable.push({ kind: 'local', id: item.id, path: item.path, name: item.name })
  }
  if (customLocalPath) {
    flatNavigable.push({
      kind: 'custom-local',
      id: `custom-local:${customLocalPath.resolvedPath}`,
      displayPath: customLocalPath.displayPath,
      resolvedPath: customLocalPath.resolvedPath,
    })
  }
  if (activeMeshNodeId && (!activeMeshPeer || activeMeshPeer.available)) {
    for (const item of mesh) {
      flatNavigable.push({
        kind: 'mesh',
        id: item.id,
        nodeId: item.nodeId,
        path: item.path,
        name: item.name,
      })
    }
    if (customMeshPath) {
      flatNavigable.push({
        kind: 'custom-mesh',
        id: `custom-mesh:${activeMeshNodeId}:${customMeshPath.resolvedPath}`,
        nodeId: activeMeshNodeId,
        displayPath: customMeshPath.displayPath,
        resolvedPath: customMeshPath.resolvedPath,
      })
    }
  }
  for (const option of ssh) flatNavigable.push({ kind: 'ssh', id: option.id, option })
  for (const option of cloud) flatNavigable.push({ kind: 'cloud', id: option.id, option })

  return {
    showNone,
    local,
    localGroups,
    ...(customLocalPath ? { customLocalPath } : {}),
    mesh,
    meshGroups,
    ...(customMeshPath ? { customMeshPath } : {}),
    ssh,
    cloud,
    flatNavigable,
    totalMatches: flatNavigable.length,
    hasQuery,
  }
}

/** Format concise host/service label for a paired SSH option. */
export function formatSshOptionMeta(option: PairedSshWorkspaceOption): string {
  const unique = option.serviceLabels.filter(Boolean)
  return unique.join(' · ')
}
