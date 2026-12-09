import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { type NativeProjectDescriptor, readNativeSessionMetadata } from './native-session-metadata.js'
import {
  findTargetForModel,
  pairedSshWorkspace,
  resolveSessionRuntime,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'

export type ComposerWorkspaceKind = 'cloud' | 'remote' | 'local' | 'none'

export type ResolvedComposerWorkspace =
  | {
    readonly kind: 'cloud'
    readonly name: string
    readonly environment?: string
    readonly path?: string
    readonly copyValue?: string
    readonly disconnected: boolean
  }
  | {
    readonly kind: 'remote'
    readonly name: string
    readonly host?: string
    readonly path?: string
    readonly copyValue?: string
    readonly disconnected: boolean
  }
  | {
    readonly kind: 'local'
    readonly name: string
    readonly path?: string
    readonly copyValue?: string
  }
  | {
    readonly kind: 'none'
  }

export type ResolveComposerWorkspaceInput = {
  readonly session?: CordisXSessionSummary | CordisXSessionProjection
  readonly fallbackSummary?: CordisXSessionSummary
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly nativeProjects?: readonly NativeProjectDescriptor[]
}

const DISCONNECTED_STATES = new Set(['disconnected', 'offline', 'unreachable'])

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function readString(obj: unknown, keys: readonly string[], maxLen = 1024): string | undefined {
  const rec = asRecord(obj)
  if (!rec) return undefined
  for (const key of keys) {
    const raw = rec[key]
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      if (trimmed.length > 0) return trimmed.slice(0, maxLen)
    }
  }
  return undefined
}

function readFirstString(
  sources: readonly (Record<string, unknown> | undefined)[],
  keys: readonly string[],
  maxLen = 1024,
): string | undefined {
  for (const src of sources) {
    const hit = readString(src, keys, maxLen)
    if (hit !== undefined) return hit
  }
  return undefined
}

function readFirstField(
  sources: readonly (Record<string, unknown> | undefined)[],
  key: string,
): unknown {
  for (const src of sources) {
    if (src && Object.hasOwn(src, key) && src[key] !== undefined) return src[key]
  }
  return undefined
}

function normalizePathKey(value: string): string {
  const trimmed = value.trim().replace(/[\\/]+$/u, '')
  return trimmed || value.trim()
}

function matchNativeProject(
  nativeProjects: readonly NativeProjectDescriptor[],
  projectId: string | undefined,
  cwd: string | undefined,
): NativeProjectDescriptor | undefined {
  if (nativeProjects.length === 0) return undefined
  if (projectId) {
    const byId = nativeProjects.find(project => project.id === projectId)
    if (byId) return byId
  }
  if (cwd?.trim()) {
    const targetPath = normalizePathKey(cwd)
    const byPath = nativeProjects.find(project =>
      project.rootPath ? normalizePathKey(project.rootPath) === targetPath : false
    )
    if (byPath) return byPath
  }
  return undefined
}

function findMatchingTarget(
  targets: readonly RuntimeTarget[],
  session: CordisXSessionSummary,
): RuntimeTarget | undefined {
  if (targets.length === 0) return undefined
  const exact = findTargetForModel(targets, session.model, session.hostId)
  if (exact) return exact
  if (!session.hostId) return undefined
  const byHost = targets.filter(t => t.model.hostId === session.hostId)
  if (byHost.length === 0) return undefined
  const withWorkspace = byHost.find(t => Object.hasOwn(t, 'workspace') && t.workspace !== undefined)
  return withWorkspace ?? byHost[0]
}

function deriveHostLabelFromTarget(target: RuntimeTarget | undefined): string | undefined {
  const label = target?.serviceLabel?.trim()
  if (!label) return undefined
  const parts = label.split(/\s+·\s+/u).map(part => part.trim()).filter(Boolean)
  if (parts.length >= 2) return parts.slice(1).join(' · ')
  return label
}

function isDisconnectedStatus(value: string | undefined): boolean {
  return value !== undefined && DISCONNECTED_STATES.has(value.toLowerCase())
}

function isCloudKind(kind: string): boolean {
  return kind === 'cloud'
    || kind === 'codex-cloud'
    || kind.startsWith('cloud-')
    || kind.startsWith('cloud:')
    || kind.startsWith('cloud/')
}

function isRemoteKind(kind: string): boolean {
  return kind === 'ssh'
    || kind === 'remote'
    || kind === 'paired-ssh'
    || kind.startsWith('ssh-')
    || kind.startsWith('remote-')
}

/**
 * Resolve the current session's workspace/project indicator state (`cloud` | `remote` | `local` | `none`)
 * from Host session projections, catalog summaries, native project descriptors, and paired `runtimeTargets`.
 */
export function resolveComposerWorkspace(input: ResolveComposerWorkspaceInput): ResolvedComposerWorkspace {
  const { session, fallbackSummary, runtimeTargets = [], nativeProjects = [] } = input
  const primary = session ?? fallbackSummary
  if (!primary) return { kind: 'none' }

  const primaryRec = primary as unknown as Record<string, unknown>
  const fallbackRec = fallbackSummary && fallbackSummary !== primary
    ? (fallbackSummary as unknown as Record<string, unknown>)
    : undefined
  const sources = fallbackRec ? [primaryRec, fallbackRec] : [primaryRec]

  const primaryNative = readNativeSessionMetadata(primary)
  const fallbackNative = fallbackSummary && fallbackSummary !== primary
    ? readNativeSessionMetadata(fallbackSummary)
    : undefined
  const projectId = primaryNative.projectId ?? fallbackNative?.projectId
  const rawCwd = readFirstString(sources, ['cwd'])
  const matchedProject = matchNativeProject(nativeProjects, projectId, rawCwd)
  const projectName = primaryNative.projectName ?? fallbackNative?.projectName ?? matchedProject?.name

  const runtimeId = resolveSessionRuntime(runtimeTargets, primary)?.runtimeId
    ?? primaryNative.runtimeId
    ?? fallbackNative?.runtimeId

  const workspaceObj = asRecord(readFirstField(sources, 'workspace'))
  const remoteWorkspaceRaw = readFirstField(sources, 'remoteWorkspace')
  const remoteWorkspaceObj = asRecord(remoteWorkspaceRaw)
  const cloudRaw = readFirstField(sources, 'cloud')
  const cloudObj = asRecord(cloudRaw)
  const envRaw = readFirstField(sources, 'environment')
  const envObj = asRecord(envRaw)

  const matchedTarget = findMatchingTarget(runtimeTargets, primary)
  const targetSsh = matchedTarget ? pairedSshWorkspace(matchedTarget) : undefined
  const targetWorkspaceObj = matchedTarget ? asRecord(matchedTarget.workspace) : undefined

  const rawKinds = [
    readFirstString(sources, ['workspaceKind', 'workspaceType']),
    readString(workspaceObj, ['kind', 'type']),
    readString(remoteWorkspaceObj, ['kind', 'type']),
    readString(targetWorkspaceObj, ['kind', 'type']),
    readString(envObj, ['kind', 'type']),
    typeof envRaw === 'string' && envRaw.trim() ? envRaw.trim() : undefined,
  ].filter((value): value is string => value !== undefined).map(value => value.toLowerCase())

  const cloudDisabledOnly = cloudObj !== undefined
    && cloudObj.enabled === false
    && !readString(cloudObj, ['name', 'label', 'environment', 'env', 'cwd', 'path', 'workspace', 'projectName'])

  const isCloud = rawKinds.some(isCloudKind)
    || cloudRaw === true
    || (typeof cloudRaw === 'string' && cloudRaw.trim().length > 0)
    || (cloudObj !== undefined && !cloudDisabledOnly)
    || readFirstString(sources, ['cloudEnvironment', 'cloudWorkspace', 'cloudProject']) !== undefined
    || envObj?.cloud === true
    || runtimeId === 'codex-cloud'
    || runtimeId === 'cloud'

  const explicitRemoteHost = readFirstString(sources, ['sshHost', 'remoteHost'])
    ?? readString(remoteWorkspaceObj, ['hostLabel', 'host', 'sshHost', 'remoteHost'])
    ?? readString(workspaceObj, ['hostLabel', 'host', 'sshHost', 'remoteHost'])
  const explicitHostLabel = readFirstString(sources, ['hostLabel'])
  const remoteWorkspaceStr = typeof remoteWorkspaceRaw === 'string' && remoteWorkspaceRaw.trim()
    ? remoteWorkspaceRaw.trim()
    : undefined
  const remoteCwd = readFirstString(sources, ['remoteCwd'])
    ?? readString(remoteWorkspaceObj, ['cwd', 'path'])
    ?? (remoteWorkspaceStr?.startsWith('/') ? remoteWorkspaceStr : undefined)

  const hostHasRemoteTarget = Boolean(
    primary.hostId
      && runtimeTargets.some(t =>
        t.model.hostId === primary.hostId
        && (pairedSshWorkspace(t) !== undefined || asRecord(t.workspace) !== undefined)
      ),
  )

  const isRemote = !isCloud && (
    targetSsh !== undefined
    || rawKinds.some(isRemoteKind)
    || remoteWorkspaceObj !== undefined
    || remoteWorkspaceStr !== undefined
    || explicitRemoteHost !== undefined
    || remoteCwd !== undefined
    || runtimeId === 'codex-ssh'
    || hostHasRemoteTarget
  )

  const explicitDisconnected = workspaceObj?.connected === false
    || remoteWorkspaceObj?.connected === false
    || cloudObj?.connected === false
    || envObj?.connected === false
    || isDisconnectedStatus(readFirstString(sources, ['connectionState']))
    || isDisconnectedStatus(readString(workspaceObj, ['connectionState', 'status', 'state']))
    || isDisconnectedStatus(readString(remoteWorkspaceObj, ['connectionState', 'status', 'state']))
    || isDisconnectedStatus(readString(cloudObj, ['connectionState', 'status', 'state']))
    || isDisconnectedStatus(readString(envObj, ['connectionState', 'status', 'state']))

  if (isCloud) {
    const path = readString(cloudObj, ['cwd', 'path'])
      ?? readString(workspaceObj, ['cwd', 'path'])
      ?? remoteCwd
      ?? readString(envObj, ['cwd', 'path'])
      ?? rawCwd
    const envFromString = typeof envRaw === 'string' && envRaw.trim() && envRaw.trim().toLowerCase() !== 'cloud'
      ? envRaw.trim()
      : undefined
    const cloudFromString = typeof cloudRaw === 'string' && cloudRaw.trim() && cloudRaw.trim().toLowerCase() !== 'cloud'
      ? cloudRaw.trim()
      : undefined
    const environment = readFirstString(sources, ['cloudEnvironment'])
      ?? readString(cloudObj, ['environment', 'env', 'name', 'label'])
      ?? cloudFromString
      ?? readString(workspaceObj, ['environment', 'hostLabel', 'host'])
      ?? readString(envObj, ['name', 'label'])
      ?? envFromString
      ?? explicitHostLabel
    const name = projectName
      ?? readString(cloudObj, ['projectName', 'workspace', 'repo', 'label', 'name'])
      ?? readString(workspaceObj, ['projectName', 'name', 'label'])
      ?? readFirstString(sources, ['cloudWorkspace', 'cloudProject'])
      ?? (path ? workspaceDisplayName(path) : undefined)
      ?? environment
      ?? ''
    const copyValue = path
      ?? (environment && name && environment !== name ? `${environment}:${name}` : environment)
    return {
      kind: 'cloud',
      name,
      ...(environment ? { environment } : {}),
      ...(path ? { path } : {}),
      ...(copyValue ? { copyValue } : {}),
      disconnected: explicitDisconnected,
    }
  }

  if (isRemote) {
    const path = targetSsh?.cwd
      ?? remoteCwd
      ?? readString(workspaceObj, ['cwd', 'path'])
      ?? rawCwd
    const host = explicitRemoteHost
      ?? explicitHostLabel
      ?? deriveHostLabelFromTarget(matchedTarget)
      ?? (remoteWorkspaceStr && !remoteWorkspaceStr.startsWith('/') ? remoteWorkspaceStr : undefined)
    const name = projectName
      ?? readString(remoteWorkspaceObj, ['projectName', 'name', 'label'])
      ?? readString(workspaceObj, ['projectName', 'name', 'label'])
      ?? (path ? workspaceDisplayName(path) : undefined)
      ?? host
      ?? ''
    const isPairedSshSession = runtimeId === 'codex-ssh'
      || rawKinds.includes('ssh')
      || rawKinds.includes('paired-ssh')
      || readFirstString(sources, ['sshHost']) !== undefined
    const catalogMissingHost = runtimeTargets.length > 0
      && Boolean(primary.hostId)
      && isPairedSshSession
      && !matchedTarget
      && !hostHasRemoteTarget
    const malformedTargetWorkspace = matchedTarget !== undefined
      && targetWorkspaceObj !== undefined
      && targetWorkspaceObj.kind === 'ssh'
      && targetSsh === undefined
    const disconnected = explicitDisconnected || catalogMissingHost || malformedTargetWorkspace
    const copyValue = host && path ? `${host}:${path}` : (path ?? host)
    return {
      kind: 'remote',
      name,
      ...(host ? { host } : {}),
      ...(path ? { path } : {}),
      ...(copyValue ? { copyValue } : {}),
      disconnected,
    }
  }

  const localPath = readString(workspaceObj, ['cwd', 'path']) ?? rawCwd ?? matchedProject?.rootPath
  const localName = projectName
    ?? readString(workspaceObj, ['projectName', 'name', 'label'])
    ?? (localPath ? workspaceDisplayName(localPath) : undefined)
  if (!localName && !localPath) return { kind: 'none' }

  return {
    kind: 'local',
    name: localName || workspaceDisplayName(localPath!),
    ...(localPath ? { path: localPath, copyValue: localPath } : {}),
  }
}

export function buildWorkspaceBadgeTooltip(
  workspace: ResolvedComposerWorkspace,
  t: Copy,
  copied = false,
): string {
  if (workspace.kind === 'none') return t('workspace.badge.none.tooltip')
  const parts: string[] = []
  if (workspace.kind === 'cloud') {
    const header = workspace.environment
      ? `${t('workspace.badge.cloud.tag')} · ${workspace.environment}`
      : t('workspace.badge.cloud.fallback')
    parts.push(
      `${header} (${t(workspace.disconnected ? 'workspace.badge.disconnected' : 'workspace.badge.connected')})`,
    )
    if (workspace.path) parts.push(workspace.path)
    else if (workspace.name && workspace.name !== workspace.environment) parts.push(workspace.name)
  } else if (workspace.kind === 'remote') {
    const target = workspace.host && workspace.path
      ? `${workspace.host}:${workspace.path}`
      : (workspace.path ?? workspace.host ?? workspace.name)
    parts.push(
      `${t('workspace.badge.remote.tag')} (${
        t(workspace.disconnected ? 'workspace.badge.disconnected' : 'workspace.badge.connected')
      })`,
    )
    if (target) parts.push(target)
  } else {
    parts.push(workspace.path ?? `${t('workspace.badge.local.label')}: ${workspace.name}`)
  }
  if (workspace.copyValue) {
    parts.push(t(copied ? 'workspace.badge.copied' : 'workspace.badge.copy.hint'))
  }
  return parts.join('\n')
}
