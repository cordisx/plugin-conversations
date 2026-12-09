import {
  type PairedSshWorkspaceOption,
  pickDefaultTarget,
  type RuntimeTarget,
  workspaceDisplayName,
} from './runtime-targets.js'

export type WorkspaceCategoryTab = 'all' | 'cloud' | 'ssh' | 'local'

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

export type WorkspacePickerActionItem =
  | { readonly kind: 'none'; readonly id: 'workspace:none' }
  | { readonly kind: 'cloud'; readonly id: string; readonly option: CloudWorkspaceOption }
  | { readonly kind: 'ssh'; readonly id: string; readonly option: PairedSshWorkspaceOption }
  | { readonly kind: 'local'; readonly id: string; readonly path: string; readonly name: string }

export type FilteredWorkspacePicker = {
  readonly showNone: boolean
  readonly cloud: readonly CloudWorkspaceOption[]
  readonly ssh: readonly PairedSshWorkspaceOption[]
  readonly local: readonly LocalWorkspaceItem[]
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
}): FilteredWorkspacePicker {
  const tokens = tokenizeWorkspaceQuery(input.query)
  const hasQuery = tokens.length > 0

  const showNone = input.category === 'all' && matchesWorkspaceTokens(tokens, NONE_SEARCH_FIELDS)

  const cloud = input.category === 'all' || input.category === 'cloud'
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

  const ssh = input.category === 'all' || input.category === 'ssh'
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

  const local: LocalWorkspaceItem[] = input.canUseLocalWorkspace
      && (input.category === 'all' || input.category === 'local')
    ? input.localDirectories
      .map(path => ({
        id: `local:${path}`,
        path,
        name: workspaceDisplayName(path),
      }))
      .filter(item => matchesWorkspaceTokens(tokens, [item.name, item.path, '本地', 'local']))
    : []

  const flatNavigable: WorkspacePickerActionItem[] = []
  if (showNone) flatNavigable.push({ kind: 'none', id: 'workspace:none' })
  for (const option of cloud) flatNavigable.push({ kind: 'cloud', id: option.id, option })
  for (const option of ssh) flatNavigable.push({ kind: 'ssh', id: option.id, option })
  for (const item of local) {
    flatNavigable.push({ kind: 'local', id: item.id, path: item.path, name: item.name })
  }

  return {
    showNone,
    cloud,
    ssh,
    local,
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
