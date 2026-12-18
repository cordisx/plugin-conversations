import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import type { SessionWithOptionalRuntime } from './archived-sessions.js'
import type { Copy } from './locales.js'
import { buildMeshNodeCatalog, parseMeshProviderId } from './mesh-peer-meta.js'
import { modelSelectionKey } from './model-display.js'
import {
  type ConversationSection,
  type OrganizationState,
  PROJECT_UNASSIGNED_SECTION_ID,
  setSessionGroup,
  toggleSessionPin,
} from './organization.js'
import {
  collectLocalWorkspaces,
  findTargetForModel,
  isAbsoluteCwd,
  isLocalRuntimeTarget,
  pairedSshWorkspace,
  pickTargetForLocalWorkspace,
  pickTargetForMeshPeer,
  pickTargetForPairedSshWorkspace,
  type RuntimeTarget,
} from './runtime-targets.js'
import { key, type Ref } from './session.js'
import { type WorkspaceGitMeta, workspaceGitMetaKey } from './workspace-git-client.js'
import { isCloudRuntimeTarget } from './workspace-picker-model.js'

export type CreateChatWorkspaceCandidate = {
  readonly cwd: string
  readonly hostId?: string
  readonly meshNodeId?: string
}

export type CreateChatIntent = {
  readonly pinOnCreate?: boolean
  readonly targetGroupId?: string
  readonly workspaceCwd?: string
  readonly workspaceHostId?: string
  readonly workspaceMeshNodeId?: string
  readonly workspaceCandidates?: readonly CreateChatWorkspaceCandidate[]
}

function normalizeWorkspaceCandidates(raw: unknown): readonly CreateChatWorkspaceCandidate[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const list: CreateChatWorkspaceCandidate[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const cwd = typeof record.cwd === 'string' && isAbsoluteCwd(record.cwd) ? record.cwd.trim() : undefined
    if (!cwd) continue
    const hostId = typeof record.hostId === 'string' && record.hostId.trim() ? record.hostId.trim() : undefined
    const meshNodeId = typeof record.meshNodeId === 'string' && record.meshNodeId.trim()
      ? record.meshNodeId.trim()
      : undefined
    const dedupeKey = `${meshNodeId ?? ''}\0${hostId ?? ''}\0${cwd}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    list.push({
      cwd,
      ...(hostId ? { hostId } : {}),
      ...(meshNodeId ? { meshNodeId } : {}),
    })
  }
  return list.length > 0 ? list : undefined
}

/** Normalize an optional creation intent, safely ignoring non-intent values such as DOM events. */
export function normalizeCreateChatIntent(raw: unknown): CreateChatIntent | undefined {
  if (!raw || typeof raw !== 'object' || 'nativeEvent' in raw) return undefined
  const candidate = raw as Record<string, unknown>
  const pinOnCreate = candidate.pinOnCreate === true ? true : undefined
  const targetGroupId = typeof candidate.targetGroupId === 'string' && candidate.targetGroupId.trim()
    ? candidate.targetGroupId.trim()
    : undefined
  const workspaceCwd = typeof candidate.workspaceCwd === 'string' && isAbsoluteCwd(candidate.workspaceCwd)
    ? candidate.workspaceCwd.trim()
    : undefined
  const workspaceHostId = typeof candidate.workspaceHostId === 'string' && candidate.workspaceHostId.trim()
    ? candidate.workspaceHostId.trim()
    : undefined
  const workspaceMeshNodeId = typeof candidate.workspaceMeshNodeId === 'string' && candidate.workspaceMeshNodeId.trim()
    ? candidate.workspaceMeshNodeId.trim()
    : undefined
  const workspaceCandidates = normalizeWorkspaceCandidates(candidate.workspaceCandidates)
  if (!pinOnCreate && !targetGroupId && !workspaceCwd && !workspaceCandidates) return undefined
  return {
    ...(pinOnCreate ? { pinOnCreate } : {}),
    ...(targetGroupId ? { targetGroupId } : {}),
    ...(workspaceCwd ? { workspaceCwd } : {}),
    ...(workspaceCwd && workspaceHostId ? { workspaceHostId } : {}),
    ...(workspaceCwd && workspaceMeshNodeId ? { workspaceMeshNodeId } : {}),
    ...(workspaceCandidates ? { workspaceCandidates } : {}),
  }
}

/** Whether a sidebar group header row displays hover/focus action buttons (`+` and/or `...`). */
export function shouldShowGroupHeaderActions(section: Pick<ConversationSection, 'kind'>): boolean {
  return section.kind !== 'project-root'
}

function itemMeshNodeId(item: CordisXSessionSummary): string | undefined {
  const providerId = item.ref.providerId || item.model?.providerId
  return parseMeshProviderId(providerId)?.nodeId
}

function isSshLikeSession(item: CordisXSessionSummary): boolean {
  const withRuntime = item as SessionWithOptionalRuntime
  return withRuntime.runtimeId === 'codex-ssh'
}

function resolveSectionWorkspaceHint(
  section: Pick<ConversationSection, 'projectPath' | 'items'>,
): Pick<CreateChatIntent, 'workspaceCwd' | 'workspaceHostId' | 'workspaceMeshNodeId' | 'workspaceCandidates'> {
  const directPath = section.projectPath?.trim()
  const directValid = Boolean(directPath && isAbsoluteCwd(directPath))

  const localCandidates: CreateChatWorkspaceCandidate[] = []
  const meshCandidates: CreateChatWorkspaceCandidate[] = []
  const sshCandidates: CreateChatWorkspaceCandidate[] = []
  const seen = new Set<string>()

  const pushCandidate = (
    bucket: CreateChatWorkspaceCandidate[],
    candidate: CreateChatWorkspaceCandidate,
  ) => {
    const dedupeKey = `${candidate.meshNodeId ?? ''}\0${candidate.hostId ?? ''}\0${candidate.cwd}`
    if (seen.has(dedupeKey)) return
    seen.add(dedupeKey)
    bucket.push(candidate)
  }

  for (const item of section.items) {
    if (!item.cwd || !isAbsoluteCwd(item.cwd)) continue
    const cwd = item.cwd.trim()
    const hostId = item.hostId?.trim() || undefined
    const meshNodeId = itemMeshNodeId(item)
    if (meshNodeId) {
      pushCandidate(meshCandidates, { cwd, ...(hostId ? { hostId } : {}), meshNodeId })
    } else if (isSshLikeSession(item)) {
      pushCandidate(sshCandidates, { cwd, ...(hostId ? { hostId } : {}) })
    } else {
      pushCandidate(localCandidates, { cwd, ...(hostId ? { hostId } : {}) })
    }
  }

  // 1. Local-first: if any local (non-Mesh, non-SSH) session exists in the group, prefer Local!
  if (localCandidates.length > 0) {
    const preferredLocal = (directValid ? localCandidates.find(c => c.cwd === directPath) : undefined)
      ?? localCandidates[0]!
    const allCandidates = [...localCandidates, ...meshCandidates, ...sshCandidates]
    return {
      workspaceCwd: preferredLocal.cwd,
      ...(preferredLocal.hostId ? { workspaceHostId: preferredLocal.hostId } : {}),
      ...(allCandidates.length > 1 ? { workspaceCandidates: allCandidates } : {}),
    }
  }

  // 2. Remote Mesh fallback when no local session exists in the group.
  if (meshCandidates.length > 0) {
    const preferredMesh = (directValid ? meshCandidates.find(c => c.cwd === directPath) : undefined)
      ?? meshCandidates[0]!
    const allCandidates = [...meshCandidates, ...sshCandidates]
    return {
      workspaceCwd: preferredMesh.cwd,
      ...(preferredMesh.hostId ? { workspaceHostId: preferredMesh.hostId } : {}),
      ...(preferredMesh.meshNodeId ? { workspaceMeshNodeId: preferredMesh.meshNodeId } : {}),
      ...(allCandidates.length > 1 ? { workspaceCandidates: allCandidates } : {}),
    }
  }

  // 3. Paired SSH fallback.
  if (sshCandidates.length > 0) {
    const preferredSsh = (directValid ? sshCandidates.find(c => c.cwd === directPath) : undefined)
      ?? sshCandidates[0]!
    return {
      workspaceCwd: preferredSsh.cwd,
      ...(preferredSsh.hostId ? { workspaceHostId: preferredSsh.hostId } : {}),
      ...(sshCandidates.length > 1 ? { workspaceCandidates: sshCandidates } : {}),
    }
  }

  if (directValid && directPath) {
    return { workspaceCwd: directPath }
  }

  return {}
}

/**
 * Resolve the group-scoped New Chat intent for a sidebar group header `+` button.
 * Returns `undefined` when the section should not display a `+` button.
 */
export function resolveGroupNewChatIntent(
  section: Pick<ConversationSection, 'id' | 'kind' | 'groupId' | 'projectPath' | 'items'>,
): CreateChatIntent | undefined {
  if (section.kind === 'pinned') return { pinOnCreate: true }
  if (section.kind === 'custom') {
    return section.groupId ? { targetGroupId: section.groupId } : undefined
  }
  if (section.kind === 'project') {
    if (section.id === PROJECT_UNASSIGNED_SECTION_ID) return {}
    return resolveSectionWorkspaceHint(section)
  }
  if (section.kind === 'native-group') {
    const hint = resolveSectionWorkspaceHint(section)
    return hint.workspaceCwd ? hint : undefined
  }
  if (section.kind === 'ungrouped') return {}
  return undefined
}

export function resolveGroupNewChatLabel(
  section: Pick<ConversationSection, 'kind' | 'label'>,
  t: Copy,
): string {
  if (section.kind === 'pinned') return t('group.new.chat.pinned')
  if (section.kind === 'project' || section.kind === 'native-group') {
    return `${t('group.new.chat.project')}: ${section.label}`
  }
  if (section.kind === 'custom') return `${t('group.new.chat')}: ${section.label}`
  return t('new.chat')
}

export type WorkspaceIntentSelection = {
  readonly cwd?: string
  readonly meshCwd?: string
  readonly meshNodeId?: string
  readonly chosen?: string
  readonly providerId?: string
}

function findMatchingLocalByGitOrigin(input: {
  readonly remoteCandidates: readonly CreateChatWorkspaceCandidate[]
  readonly localDirs: readonly string[]
  readonly gitMetaByKey?: ReadonlyMap<string, WorkspaceGitMeta>
}): string | undefined {
  const { remoteCandidates, localDirs, gitMetaByKey } = input
  if (!gitMetaByKey || gitMetaByKey.size === 0 || localDirs.length === 0) return undefined
  const localByOrigin = new Map<string, string>()
  for (const dir of localDirs) {
    const meta = gitMetaByKey.get(workspaceGitMetaKey(dir))
    const originKey = meta?.isGitRepo ? meta.gitOriginKey?.trim() : undefined
    if (originKey && !localByOrigin.has(originKey)) {
      localByOrigin.set(originKey, dir)
    }
  }
  if (localByOrigin.size === 0) return undefined
  for (const candidate of remoteCandidates) {
    const remoteMeta = gitMetaByKey.get(workspaceGitMetaKey(candidate.cwd, candidate.meshNodeId))
    const originKey = remoteMeta?.isGitRepo ? remoteMeta.gitOriginKey?.trim() : undefined
    if (originKey) {
      const matchedLocal = localByOrigin.get(originKey)
      if (matchedLocal) return matchedLocal
    }
  }
  return undefined
}

/**
 * Resolve workspace/runtime pre-selection when opening New Chat from a project
 * or native-group `+` button:
 * 1. Prefer Local if any local checkout/session (or git-origin match) exists.
 * 2. Else prefer an online remote Mesh peer (setting `meshNodeId` + `meshCwd` without clobbering local `cwd`).
 * 3. Else preserve paired SSH selection.
 */
export function resolveWorkspaceIntentSelection(input: {
  readonly intent?: CreateChatIntent
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly sessions?: readonly CordisXSessionSummary[]
  readonly chosen: string
  readonly gitMetaByKey?: ReadonlyMap<string, WorkspaceGitMeta>
}): WorkspaceIntentSelection {
  const candidates: readonly CreateChatWorkspaceCandidate[] = input.intent?.workspaceCandidates?.length
    ? input.intent.workspaceCandidates
    : (input.intent?.workspaceCwd && isAbsoluteCwd(input.intent.workspaceCwd)
      ? [{
        cwd: input.intent.workspaceCwd.trim(),
        ...(input.intent.workspaceHostId ? { hostId: input.intent.workspaceHostId } : {}),
        ...(input.intent.workspaceMeshNodeId ? { meshNodeId: input.intent.workspaceMeshNodeId } : {}),
      }]
      : [])
  if (candidates.length === 0) return {}

  const currentModel = input.models.find(m => modelSelectionKey(m) === input.chosen)
    ?? input.models.find(m => JSON.stringify(m.ref) === input.chosen)
  const currentTarget = currentModel
    ? findTargetForModel(input.runtimeTargets, currentModel.ref, currentModel.hostId)
    : undefined
  const currentPrefs = {
    serviceId: currentTarget?.serviceId,
    modelId: currentModel?.ref.modelId,
  }
  const localTargets = input.runtimeTargets.filter(
    target => isLocalRuntimeTarget(target) && !isCloudRuntimeTarget(target),
  )
  const isCurrentLocalNonCloud = Boolean(
    currentTarget && isLocalRuntimeTarget(currentTarget) && !isCloudRuntimeTarget(currentTarget),
  )

  const selectLocalWorkspace = (localCwd: string): WorkspaceIntentSelection => {
    if (input.runtimeTargets.length > 0 && !isCurrentLocalNonCloud) {
      const pickedLocal = pickTargetForLocalWorkspace(localTargets, undefined, currentPrefs)
      if (pickedLocal) {
        return {
          cwd: localCwd,
          chosen: modelSelectionKey(pickedLocal.model),
          providerId: pickedLocal.model.ref.providerId,
        }
      }
    }
    return { cwd: localCwd }
  }

  const isMatchedPairedSsh = (candidate: CreateChatWorkspaceCandidate): RuntimeTarget | undefined => {
    if (candidate.meshNodeId || input.runtimeTargets.length === 0) return undefined
    const sshMatches = input.runtimeTargets.filter(target => pairedSshWorkspace(target)?.cwd === candidate.cwd)
    if (sshMatches.length === 0) return undefined
    const exactHost = candidate.hostId
      ? sshMatches.find(target => target.model.hostId === candidate.hostId)
      : undefined
    const uniqueHosts = new Set(sshMatches.map(target => target.model.hostId))
    const resolvedHostId = exactHost?.model.hostId ?? (uniqueHosts.size === 1 ? [...uniqueHosts][0] : undefined)
    if (!resolvedHostId) return undefined
    return pickTargetForPairedSshWorkspace(
      input.runtimeTargets,
      { hostId: resolvedHostId, cwd: candidate.cwd },
      currentPrefs,
    )
  }

  // 1. Direct local candidate (non-Mesh, non-paired-SSH) always wins!
  const directLocal = candidates.find(candidate => !candidate.meshNodeId && !isMatchedPairedSsh(candidate))
  if (directLocal) {
    return selectLocalWorkspace(directLocal.cwd)
  }

  // 2. Mesh remote candidates: first check git-origin match against known local workspaces!
  const meshCandidates = candidates.filter(candidate => Boolean(candidate.meshNodeId))
  if (meshCandidates.length > 0) {
    const knownLocalDirs = input.sessions
      ? collectLocalWorkspaces(input.sessions, input.runtimeTargets)
      : []
    const matchedLocalCwd = findMatchingLocalByGitOrigin({
      remoteCandidates: meshCandidates,
      localDirs: knownLocalDirs,
      gitMetaByKey: input.gitMetaByKey,
    })
    if (matchedLocalCwd && (input.runtimeTargets.length === 0 || localTargets.length > 0)) {
      return selectLocalWorkspace(matchedLocalCwd)
    }

    const meshCatalog = buildMeshNodeCatalog({
      targets: input.runtimeTargets,
      models: input.models,
      sessions: input.sessions,
    })
    const pickMeshCandidate = (requireOnline: boolean): WorkspaceIntentSelection | undefined => {
      for (const candidate of meshCandidates) {
        const nodeId = candidate.meshNodeId!
        const peer = meshCatalog.byNodeId.get(nodeId)
        if (requireOnline && peer && !peer.available) continue
        if (input.runtimeTargets.length > 0) {
          const pickedMesh = pickTargetForMeshPeer(input.runtimeTargets, nodeId, currentPrefs)
          if (pickedMesh) {
            return {
              meshNodeId: nodeId,
              meshCwd: candidate.cwd,
              chosen: modelSelectionKey(pickedMesh.model),
              providerId: pickedMesh.model.ref.providerId,
            }
          }
        } else {
          const pickedModel = input.models.find(m => parseMeshProviderId(m.ref.providerId)?.nodeId === nodeId)
          if (pickedModel) {
            return {
              meshNodeId: nodeId,
              meshCwd: candidate.cwd,
              chosen: modelSelectionKey(pickedModel),
              providerId: pickedModel.ref.providerId,
            }
          }
        }
      }
      return undefined
    }

    const onlineMesh = pickMeshCandidate(true)
    if (onlineMesh) return onlineMesh
    const anyMesh = pickMeshCandidate(false)
    if (anyMesh) return anyMesh
  }

  // 3. Paired SSH selection preserved cleanly.
  for (const candidate of candidates) {
    const pickedRemote = isMatchedPairedSsh(candidate)
    if (pickedRemote) {
      return {
        chosen: modelSelectionKey(pickedRemote.model),
        providerId: pickedRemote.model.ref.providerId,
      }
    }
  }

  return selectLocalWorkspace(candidates[0]!.cwd)
}

/**
 * Apply post-creation organization intent (`pinOnCreate`, `targetGroupId`) to
 * the newly created session in `OrganizationState`.
 */
export function applyCreateIntentToOrg(
  state: OrganizationState,
  ref: Ref,
  intent?: CreateChatIntent,
): OrganizationState {
  if (!intent) return state
  let next = state
  if (intent.pinOnCreate) {
    const existingPin = next.sessions[key(ref)]?.pinned
    if (existingPin !== true) {
      next = toggleSessionPin(next, ref, false)
    }
  }
  if (intent.targetGroupId) {
    next = setSessionGroup(next, ref, intent.targetGroupId, false)
  }
  return next
}

/** Best-effort native pin dispatch only when Host explicitly advertises `'pin'` in `supportedControlActions`. */
export async function maybePinSessionNatively(
  platform: Pick<CordisXPlatform, 'tasks'>,
  supportedCapabilities: readonly string[],
  session: CordisXSessionSummary,
): Promise<void> {
  if (!supportedCapabilities.includes('tasks.control')) return
  const actions: readonly string[] | undefined = (session as SessionWithOptionalRuntime).supportedControlActions
  if (!Array.isArray(actions) || !actions.includes('pin')) return
  const control = platform.tasks.control as unknown as (
    input: { readonly action: 'pin'; readonly session: CordisXSessionSummary['ref'] },
  ) => Promise<unknown>
  try {
    await control({ action: 'pin', session: session.ref })
  } catch {
    /* Plugin-local pin in org state already guarantees the session is pinned. */
  }
}
