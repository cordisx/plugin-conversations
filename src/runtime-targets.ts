import type { PlatformRuntimeModelsV1, PlatformRuntimeTargetV1 } from '@cordisx/protocol/platform-runtime-catalog/v1'
import type { CordisXModelDescriptor, CordisXPlatform } from 'cordisx/contracts'
import type { ModelPreferencesState } from './model-preferences.js'

function parseMeshProviderNodeId(providerId: string | undefined): string | undefined {
  if (typeof providerId !== 'string' || !providerId.startsWith('mesh:')) return undefined
  const rest = providerId.slice(5)
  const sep = rest.indexOf(':')
  if (sep <= 0 || sep >= rest.length - 1) return undefined
  const nodeId = rest.slice(0, sep)
  const remoteProviderId = rest.slice(sep + 1)
  if (nodeId.length > 128 || remoteProviderId.length > 256 || /\s/u.test(nodeId) || /\s/u.test(remoteProviderId)) {
    return undefined
  }
  return nodeId
}

function isMeshProviderId(providerId: string | undefined): boolean {
  return parseMeshProviderNodeId(providerId) !== undefined
}

const MODEL_PINNED_FEATURE = 'model-pinned/v1'
const MODEL_FAVORITE_FEATURE = 'model-favorite/v1'
const MODEL_PREFERENCES_STORAGE_KEY = 'cordisx.conversations.model-preferences.v1'

const RUNTIME_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  codex: 'Codex',
  'codex-ssh': 'Codex SSH',
  agy: 'Antigravity',
  antigravity: 'Antigravity',
  'claude-code': 'Claude Code',
  claude: 'Claude Code',
  aiden: 'Aiden',
  'aiden-local': 'Aiden',
  dsh: 'DSH',
}

export function canonicalRuntimeId(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined
  const clean = raw.trim().slice(0, 128).toLowerCase()
  if (!clean) return undefined
  if (clean === 'antigravity' || clean === 'agy-local') return 'agy'
  if (clean === 'claude' || clean === 'claude-code-local') return 'claude-code'
  if (clean === 'aiden-local' || clean === 'acp-aiden') return 'aiden'
  return clean
}

export function defaultRuntimeLabel(runtimeId?: string, explicitLabel?: string): string | undefined {
  const cleanExplicit = typeof explicitLabel === 'string' && explicitLabel.trim().length > 0
    ? explicitLabel.trim().slice(0, 128)
    : undefined
  const canonical = canonicalRuntimeId(runtimeId)
  const lowerExplicit = cleanExplicit?.toLowerCase()
  if (
    cleanExplicit
    && lowerExplicit !== runtimeId?.trim().toLowerCase()
    && lowerExplicit !== canonical
  ) {
    return cleanExplicit
  }
  if (canonical && RUNTIME_DISPLAY_LABELS[canonical]) return RUNTIME_DISPLAY_LABELS[canonical]
  return cleanExplicit ?? canonical
}

export type RuntimeTarget = PlatformRuntimeTargetV1<CordisXModelDescriptor> & {
  readonly canonicalServiceId?: string
  readonly nodeId?: string
}
export type PairedSshWorkspace = NonNullable<RuntimeTarget['workspace']>

const ACP_SERVICE_WRAPPER_PREFIXES = ['acp-agy-', 'acp-dsh-', 'acp-claude-code-'] as const

function normalizeCanonicalServiceToken(raw: string): string {
  let clean = raw.trim()
  for (const prefix of ACP_SERVICE_WRAPPER_PREFIXES) {
    if (clean.startsWith(prefix) && clean.length > prefix.length) {
      clean = clean.slice(prefix.length)
      break
    }
  }
  switch (clean) {
    case 'agy-local':
    case 'native:agy':
    case 'antigravity':
    case 'agy':
      return 'agy'
    case 'claude-code-local':
    case 'native:claude-code':
    case 'claude':
    case 'claude-code':
      return 'claude-code'
    case 'acp-aiden':
    case 'aiden-local':
    case 'aiden':
      return 'aiden'
    case 'codex':
    case 'openai':
      return 'openai'
    default:
      return clean
  }
}

/**
 * Resolve the cross-device, cross-runtime logical model service ID from a `RuntimeTarget`
 * or raw service/provider ID. Prefers the Host-issued `canonicalServiceId` when present.
 */
export function resolveCanonicalServiceId(
  targetOrId:
    | Pick<RuntimeTarget, 'serviceId' | 'canonicalServiceId'> & {
      readonly model?: { readonly ref?: { readonly providerId?: string } }
    }
    | string,
): string {
  if (typeof targetOrId === 'string') {
    const clean = targetOrId.trim()
    if (clean.startsWith('mesh:')) {
      const sep = clean.indexOf(':', 5)
      if (sep > 5 && sep + 1 < clean.length) return normalizeCanonicalServiceToken(clean.slice(sep + 1))
    }
    return normalizeCanonicalServiceToken(clean)
  }
  if (targetOrId.canonicalServiceId?.trim()) return targetOrId.canonicalServiceId.trim()
  const providerId = targetOrId.model?.ref?.providerId?.trim() ?? ''
  if (providerId.startsWith('mesh:')) {
    const sep = providerId.indexOf(':', 5)
    if (sep > 5 && sep + 1 < providerId.length) return normalizeCanonicalServiceToken(providerId.slice(sep + 1))
  }
  const serviceId = targetOrId.serviceId?.trim() ?? ''
  if (serviceId.startsWith('mesh:')) {
    const sep = serviceId.indexOf(':', 5)
    if (sep > 5 && sep + 1 < serviceId.length) return normalizeCanonicalServiceToken(serviceId.slice(sep + 1))
  }
  return normalizeCanonicalServiceToken(serviceId || providerId)
}

/**
 * Strip redundant `<peerDisplayName> · ` prefixes from remote Mesh service labels so
 * dropdowns display clean logical service names alongside canonical brand icons.
 */
export function cleanServiceDisplayLabel(
  serviceId: string,
  serviceLabel: string | undefined,
  canonicalId: string,
): string {
  const clean = serviceLabel?.trim() ?? ''
  if (serviceId.startsWith('mesh:') && clean.includes(' · ')) {
    const stripped = clean.slice(clean.indexOf(' · ') + 3).trim()
    if (stripped) return stripped
  }
  return clean || canonicalId
}

/**
 * Pick the best matching target from `pool` when switching across devices/workspaces,
 * matching by `canonicalServiceId` + `modelId` first, then `canonicalServiceId`, then `modelId`.
 */
export function pickMatchingTarget(
  pool: readonly RuntimeTarget[],
  current?: { readonly serviceId?: string; readonly canonicalServiceId?: string; readonly modelId?: string },
): RuntimeTarget | undefined {
  if (!pool.length) return undefined
  const desiredCanonical = current?.canonicalServiceId?.trim()
    || (current?.serviceId ? resolveCanonicalServiceId(current.serviceId) : undefined)
  if (desiredCanonical && current?.modelId) {
    const exact = pool.find(
      t => resolveCanonicalServiceId(t) === desiredCanonical && t.model.ref.modelId === current.modelId,
    )
    if (exact) return exact
  }
  if (desiredCanonical) {
    const sameService = pool.filter(t => resolveCanonicalServiceId(t) === desiredCanonical)
    if (sameService.length) return pickDefaultTarget(sameService)
  }
  if (current?.modelId) {
    const sameModel = pool.find(t => t.model.ref.modelId === current.modelId)
    if (sameModel) return sameModel
  }
  return pickDefaultTarget(pool)
}

export function deduplicateRuntimeServices(
  targets: readonly RuntimeTarget[],
): readonly { readonly id: string; readonly label: string }[] {
  const byId = new Map<string, string>()
  for (const rt of targets) {
    const canonicalId = resolveCanonicalServiceId(rt)
    if (!canonicalId || byId.has(canonicalId)) continue
    byId.set(canonicalId, cleanServiceDisplayLabel(rt.serviceId, rt.serviceLabel, canonicalId))
  }
  return [...byId.entries()].map(([id, label]) => ({ id, label }))
}

export type ResolvedCreateWorkspace =
  | {
    readonly kind: 'local'
    readonly cwd: string
    readonly editable: true
    readonly valid: boolean
  }
  | {
    readonly kind: 'mesh'
    readonly nodeId: string
    readonly cwd: string
    readonly editable: true
    readonly valid: boolean
  }
  | {
    readonly kind: 'ssh'
    readonly cwd: string
    readonly editable: false
    readonly valid: true
  }
  | {
    readonly kind: 'invalid-remote'
    readonly cwd: string
    readonly editable: false
    readonly valid: false
  }
  | {
    readonly kind: 'disconnected-remote'
    readonly cwd: string
    readonly editable: false
    readonly valid: false
  }

export function isAbsoluteCwd(value: string) {
  const trimmed = value.trim()
  return trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/u.test(trimmed)
}

function hasRawWorkspace(target: RuntimeTarget | undefined): boolean {
  return target !== undefined && Object.hasOwn(target, 'workspace') && target.workspace !== undefined
}

/** Validate only the Host-issued workspace field; never infer SSH paths from labels or IDs. */
export function pairedSshWorkspace(target: RuntimeTarget | undefined): PairedSshWorkspace | undefined {
  if (!target || typeof target.workspace !== 'object' || target.workspace === null) return undefined
  const candidate = target.workspace as Record<string, unknown>
  const keys = Object.keys(candidate)
  if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('cwd')) return undefined
  if (candidate.kind !== 'ssh' || typeof candidate.cwd !== 'string') return undefined
  const cwd = candidate.cwd
  if (!cwd.startsWith('/') || cwd.length > 4096 || cwd.trim().length === 0 || /[\r\n\0]/u.test(cwd)) {
    return undefined
  }
  return { kind: 'ssh', cwd }
}

/** Resolve the exact working directory for creation without overwriting the user's local draft. */
export function resolveCreateWorkspace(input: {
  readonly localCwd: string
  readonly meshCwd?: string
  readonly target?: RuntimeTarget
  readonly hasRuntimeCatalog: boolean
  readonly disconnectedRemoteCwd?: string
}): ResolvedCreateWorkspace {
  const { localCwd, meshCwd, target, disconnectedRemoteCwd } = input
  if (hasRawWorkspace(target)) {
    const ssh = pairedSshWorkspace(target)
    if (ssh !== undefined) {
      return { kind: 'ssh', cwd: ssh.cwd, editable: false, valid: true }
    }
    return { kind: 'invalid-remote', cwd: '', editable: false, valid: false }
  }
  const meshNodeId = parseMeshProviderNodeId(target?.model.ref.providerId)
  if (meshNodeId) {
    const resolvedMeshCwd = (meshCwd ?? '').trim()
    return {
      kind: 'mesh',
      nodeId: meshNodeId,
      cwd: resolvedMeshCwd,
      editable: true,
      valid: isAbsoluteCwd(resolvedMeshCwd),
    }
  }
  if (!target && disconnectedRemoteCwd?.trim()) {
    return {
      kind: 'disconnected-remote',
      cwd: disconnectedRemoteCwd.trim(),
      editable: false,
      valid: false,
    }
  }
  return {
    kind: 'local',
    cwd: localCwd.trim(),
    editable: true,
    valid: isAbsoluteCwd(localCwd),
  }
}

type WorkspaceSessionHint = {
  readonly hostId?: string
  readonly runtimeId?: string
  readonly cwd?: string
  readonly model: { readonly providerId: string; readonly modelId: string }
}

function isLocalSessionForCatalog(
  session: WorkspaceSessionHint,
  targets: readonly RuntimeTarget[],
  remoteHostIds: ReadonlySet<string>,
): boolean {
  if (!session.cwd || !isAbsoluteCwd(session.cwd)) return false
  if (isMeshProviderId(session.model.providerId)) return false
  if (targets.length > 0) {
    const matched = findTargetForModel(targets, session.model, session.hostId)
    if (matched) return isLocalRuntimeTarget(matched)
    if (session.hostId && remoteHostIds.has(session.hostId)) return false
  }
  if (session.runtimeId === 'codex-ssh') return false
  return true
}

/** Pick an initial local cwd from local sessions only, never inheriting a paired remote SSH cwd. */
export function pickInitialLocalCwd(
  sessions: readonly (WorkspaceSessionHint & {
    readonly ref: { readonly providerId: string; readonly remoteSessionId: string }
  })[],
  selectedRef: { readonly providerId: string; readonly remoteSessionId: string } | null | undefined,
  targets: readonly RuntimeTarget[],
): string {
  const remoteHostIds = new Set<string>()
  for (const target of targets) {
    if (hasRawWorkspace(target)) remoteHostIds.add(target.model.hostId)
  }
  const isLocalSession = (session: typeof sessions[number]): boolean =>
    isLocalSessionForCatalog(session, targets, remoteHostIds)
  if (selectedRef) {
    const chosen = sessions.find(
      s => s.ref.providerId === selectedRef.providerId && s.ref.remoteSessionId === selectedRef.remoteSessionId,
    )
    if (chosen && isLocalSession(chosen)) return chosen.cwd!.trim()
  }
  const firstLocal = sessions.find(isLocalSession)
  return firstLocal?.cwd?.trim() ?? ''
}

const AGY_WORKTREE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

export function workspaceDisplayName(cwd: string): string {
  const trimmed = cwd.trim()
  if (!trimmed) return ''
  const stripped = trimmed.replace(/[\\/]+$/u, '')
  if (!stripped) return trimmed.startsWith('/') ? '/' : trimmed
  if (/^[a-zA-Z]:$/u.test(stripped)) return `${stripped}\\`
  const segments = stripped.split(/[\\/]/u).filter(Boolean)
  if (
    segments.length >= 5
    && segments.at(-5) === '.gemini'
    && segments.at(-4) === 'antigravity'
    && segments.at(-3) === 'worktrees'
    && !AGY_WORKTREE_UUID_RE.test(segments.at(-2)!)
  ) {
    return segments.at(-2) ?? stripped
  }
  return segments.at(-1) ?? stripped
}

/** Collect unique local working directories already exposed through authorized session catalog reads. */
export function collectLocalWorkspaces(
  sessions: readonly WorkspaceSessionHint[],
  targets: readonly RuntimeTarget[],
): readonly string[] {
  const remoteHostIds = new Set<string>()
  for (const target of targets) {
    if (hasRawWorkspace(target)) remoteHostIds.add(target.model.hostId)
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const session of sessions) {
    if (!isLocalSessionForCatalog(session, targets, remoteHostIds)) continue
    const normalized = session.cwd!.trim()
    if (seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

type MeshWorkspaceSessionHint = {
  readonly ref?: { readonly providerId: string }
  readonly hostId?: string
  readonly model?: { readonly providerId: string }
  readonly cwd?: string
}

/** Collect unique remote working directories discovered from a specific Mesh peer's sessions. */
export function collectMeshPeerWorkspaces(
  sessions: readonly MeshWorkspaceSessionHint[],
  nodeId: string,
): readonly string[] {
  const cleanNodeId = nodeId.trim()
  if (!cleanNodeId) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const session of sessions) {
    if (!session.cwd || !isAbsoluteCwd(session.cwd)) continue
    const providerId = session.ref?.providerId || session.model?.providerId
    const parsedNodeId = parseMeshProviderNodeId(providerId)
    if (parsedNodeId !== cleanNodeId && (parsedNodeId !== undefined || session.hostId !== cleanNodeId)) continue
    const normalized = session.cwd.trim()
    if (seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

export function pickTargetForMeshPeer(
  targets: readonly RuntimeTarget[],
  nodeId: string,
  current?: { readonly serviceId?: string; readonly canonicalServiceId?: string; readonly modelId?: string },
): RuntimeTarget | undefined {
  const cleanNodeId = nodeId.trim()
  if (!cleanNodeId) return undefined
  const pool = targets.filter(target => parseMeshProviderNodeId(target.model.ref.providerId) === cleanNodeId)
  return pickMatchingTarget(pool, current)
}

export type PairedSshWorkspaceOption = {
  readonly id: string
  readonly hostId: string
  readonly cwd: string
  readonly name: string
  readonly runtimeId: string
  readonly runtimeLabel: string
  readonly serviceLabels: readonly string[]
  readonly targetCount: number
}

/** Collect real paired SSH workspaces advertised by Host `models.listRuntimeTargets()`. */
export function collectPairedSshWorkspaces(
  targets: readonly RuntimeTarget[],
): readonly PairedSshWorkspaceOption[] {
  const groups = new Map<
    string,
    {
      readonly id: string
      readonly hostId: string
      readonly cwd: string
      readonly name: string
      readonly runtimeId: string
      readonly runtimeLabel: string
      readonly serviceLabels: string[]
      targetCount: number
    }
  >()
  for (const target of targets) {
    const ssh = pairedSshWorkspace(target)
    if (!ssh) continue
    const id = JSON.stringify([target.model.hostId, ssh.cwd])
    const existing = groups.get(id)
    if (existing) {
      existing.targetCount += 1
      if (!existing.serviceLabels.includes(target.serviceLabel)) {
        existing.serviceLabels.push(target.serviceLabel)
      }
    } else {
      groups.set(id, {
        id,
        hostId: target.model.hostId,
        cwd: ssh.cwd,
        name: workspaceDisplayName(ssh.cwd),
        runtimeId: target.runtimeId,
        runtimeLabel: target.runtimeLabel,
        serviceLabels: [target.serviceLabel],
        targetCount: 1,
      })
    }
  }
  return [...groups.values()]
}

export function isLocalRuntimeTarget(target: RuntimeTarget): boolean {
  return !hasRawWorkspace(target) && !isMeshProviderId(target.model.ref.providerId)
}

export function scopeRuntimeTargetsToSession(
  targets: readonly RuntimeTarget[],
  sessionProviderId?: string,
): readonly RuntimeTarget[] {
  const nodeId = parseMeshProviderNodeId(sessionProviderId)
  const scoped = nodeId
    ? targets.filter(t => parseMeshProviderNodeId(t.model.ref.providerId) === nodeId)
    : targets.filter(t => !isMeshProviderId(t.model.ref.providerId))
  return scoped.length > 0 ? scoped : targets
}

export function collectRuntimeOptions(
  targets: readonly RuntimeTarget[],
): readonly { readonly id: string; readonly label: string }[] {
  const byId = new Map<string, { label: string; isLocal: boolean }>()
  for (const rt of targets) {
    const isMesh = isMeshProviderId(rt.model.ref.providerId)
    const isLocal = !isMesh
    const label = isMesh || rt.runtimeLabel.includes(' · ')
      ? (defaultRuntimeLabel(rt.runtimeId) ?? rt.runtimeId)
      : (defaultRuntimeLabel(rt.runtimeId, rt.runtimeLabel) ?? rt.runtimeLabel)
    const existing = byId.get(rt.runtimeId)
    if (!existing) {
      byId.set(rt.runtimeId, { label, isLocal })
    } else if (!existing.isLocal && isLocal) {
      byId.set(rt.runtimeId, { label, isLocal: true })
    }
  }
  return [...byId.entries()].map(([id, entry]) => ({ id, label: entry.label }))
}

export function pickTargetForPairedSshWorkspace(
  targets: readonly RuntimeTarget[],
  option: Pick<PairedSshWorkspaceOption, 'hostId' | 'cwd'>,
  current?: { readonly serviceId?: string; readonly canonicalServiceId?: string; readonly modelId?: string },
): RuntimeTarget | undefined {
  const pool = targets.filter(
    t => t.model.hostId === option.hostId && pairedSshWorkspace(t)?.cwd === option.cwd,
  )
  return pickMatchingTarget(pool, current)
}

export function pickTargetForLocalWorkspace(
  targets: readonly RuntimeTarget[],
  preferredKey?: string,
  current?: { readonly serviceId?: string; readonly canonicalServiceId?: string; readonly modelId?: string },
): RuntimeTarget | undefined {
  const localPool = targets.filter(isLocalRuntimeTarget)
  if (!localPool.length) return undefined
  if (preferredKey) {
    const preferred = localPool.find(
      t => JSON.stringify([t.model.hostId, t.model.ref.providerId, t.model.ref.modelId]) === preferredKey,
    )
    if (preferred) return preferred
  }
  return pickMatchingTarget(localPool, current)
}

type ModelsWithRuntimeTargets =
  & CordisXPlatform['models']
  & Partial<PlatformRuntimeModelsV1<CordisXModelDescriptor, unknown>>

export type RuntimeCatalogResult = {
  readonly targets: readonly RuntimeTarget[]
  readonly rawCatalog: unknown
}

export async function fetchRuntimeCatalog(
  platform: CordisXPlatform,
): Promise<RuntimeCatalogResult | undefined> {
  const modelsApi: ModelsWithRuntimeTargets = platform.models
  if (typeof modelsApi.listRuntimeTargets !== 'function') return undefined
  try {
    const result = await modelsApi.listRuntimeTargets()
    if (
      !result.ok || result.value.contract !== 'cordisx.platform-runtime-catalog/v1'
      || result.value.schemaVersion !== 1 || !Array.isArray(result.value.targets)
    ) {
      return undefined
    }
    return {
      targets: result.value.targets,
      rawCatalog: result.value,
    }
  } catch {
    return undefined
  }
}

export async function fetchRuntimeTargets(
  platform: CordisXPlatform,
): Promise<readonly RuntimeTarget[] | undefined> {
  const catalog = await fetchRuntimeCatalog(platform)
  return catalog?.targets
}

export function mergeRuntimeTargetModels(
  models: readonly CordisXModelDescriptor[],
  targets: readonly RuntimeTarget[],
): readonly CordisXModelDescriptor[] {
  if (!targets.length) return models
  const indexByKey = new Map<string, number>()
  const merged = [...models]
  models.forEach((m, index) => {
    indexByKey.set(JSON.stringify([m.hostId, m.ref.providerId, m.ref.modelId]), index)
  })
  for (const target of targets) {
    const k = JSON.stringify([target.model.hostId, target.model.ref.providerId, target.model.ref.modelId])
    const existingIndex = indexByKey.get(k)
    if (existingIndex === undefined) {
      indexByKey.set(k, merged.length)
      merged.push(target.model)
      continue
    }
    const existing = merged[existingIndex]!
    const targetFeatures = target.model.features
    if (targetFeatures?.length) {
      const existingFeatures = existing.features ?? []
      const extra = targetFeatures.filter(f => !existingFeatures.includes(f))
      if (extra.length > 0) {
        merged[existingIndex] = { ...existing, features: [...existingFeatures, ...extra] }
      }
    }
  }
  return merged
}

export function findTargetForModel(
  targets: readonly RuntimeTarget[],
  ref: { readonly providerId: string; readonly modelId: string },
  hostId?: string,
): RuntimeTarget | undefined {
  if (!hostId) return undefined
  const matches = targets.filter(
    t =>
      t.model.ref.providerId === ref.providerId
      && t.model.ref.modelId === ref.modelId
      && t.model.hostId === hostId,
  )
  return matches.length === 1 ? matches[0] : undefined
}

function readRuntimeTargetModelPrefs(): ModelPreferencesState | undefined {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return undefined
    const raw = globalThis.localStorage.getItem(MODEL_PREFERENCES_STORAGE_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<ModelPreferencesState>
    if (!parsed || typeof parsed !== 'object') return undefined
    return {
      pinned: parsed.pinned && typeof parsed.pinned === 'object' ? parsed.pinned : {},
      pinnedOrder: Array.isArray(parsed.pinnedOrder) ? parsed.pinnedOrder : [],
      hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [],
    }
  } catch {
    return undefined
  }
}

function isTargetModelPinned(
  model: Pick<CordisXModelDescriptor, 'ref' | 'features'>,
  prefs?: ModelPreferencesState,
): boolean {
  const k = JSON.stringify([model.ref.providerId.trim(), model.ref.modelId.trim()])
  const override = prefs?.pinned[k]
  if (override !== undefined) return override === true
  const features = model.features
  return Array.isArray(features)
    && (features.includes(MODEL_PINNED_FEATURE) || features.includes(MODEL_FAVORITE_FEATURE))
}

function isTargetModelHidden(
  model: Pick<CordisXModelDescriptor, 'ref'>,
  prefs?: ModelPreferencesState,
): boolean {
  if (!prefs?.hidden.length) return false
  return prefs.hidden.includes(JSON.stringify([model.ref.providerId.trim(), model.ref.modelId.trim()]))
}

export function pickDefaultTarget(
  targets: readonly RuntimeTarget[],
  prefs?: ModelPreferencesState,
): RuntimeTarget | undefined {
  if (targets.length === 0) return undefined
  const resolvedPrefs = prefs ?? readRuntimeTargetModelPrefs()
  const visible = targets.filter(t => !isTargetModelHidden(t.model, resolvedPrefs))
  const pool = visible.length > 0 ? visible : targets
  return (
    pool.find(t => t.model.isDefault && isTargetModelPinned(t.model, resolvedPrefs))
      ?? pool.find(t => t.model.isDefault)
      ?? pool.find(t => isTargetModelPinned(t.model, resolvedPrefs))
      ?? pool[0]
  )
}

function uniqueRuntime(
  matches: readonly RuntimeTarget[],
): { readonly runtimeId: string; readonly runtimeLabel: string } | undefined {
  if (matches.length === 0) return undefined
  const first = matches[0]!
  return matches.every(t => t.runtimeId === first.runtimeId)
    ? { runtimeId: first.runtimeId, runtimeLabel: first.runtimeLabel }
    : undefined
}

/** Prefer the session's own Host-issued identity, including when its service is unavailable. */
export function resolveSessionRuntime(
  targets: readonly RuntimeTarget[],
  session: {
    readonly hostId?: string
    readonly runtime?: string
    readonly runtimeId?: string
    readonly runtimeLabel?: string
    readonly model: { readonly providerId: string; readonly modelId: string }
  },
): { readonly runtimeId: string; readonly runtimeLabel: string } | undefined {
  const directRuntime = canonicalRuntimeId(session.runtimeId ?? session.runtime)
  if (directRuntime) {
    return {
      runtimeId: directRuntime,
      runtimeLabel: defaultRuntimeLabel(directRuntime, session.runtimeLabel) ?? directRuntime,
    }
  }
  if (targets.length && session.hostId) {
    const exact = findTargetForModel(targets, session.model, session.hostId)
    if (exact) return { runtimeId: exact.runtimeId, runtimeLabel: exact.runtimeLabel }

    const byHostAndProvider = targets.filter(
      t => t.model.hostId === session.hostId && t.model.ref.providerId === session.model.providerId,
    )
    const uniqueByProvider = uniqueRuntime(byHostAndProvider)
    if (uniqueByProvider) return uniqueByProvider

    const uniqueByHost = uniqueRuntime(targets.filter(t => t.model.hostId === session.hostId))
    if (uniqueByHost) return uniqueByHost
  }
  if (session.hostId === 'agy-local' || session.model.providerId === 'agy-local') {
    return { runtimeId: 'agy', runtimeLabel: 'Antigravity' }
  }
  if (session.model.providerId === 'claude-code-local') {
    return { runtimeId: 'claude-code', runtimeLabel: 'Claude Code' }
  }
  if (session.model.providerId === 'acp-aiden') {
    return { runtimeId: 'aiden', runtimeLabel: 'Aiden' }
  }
  return undefined
}
