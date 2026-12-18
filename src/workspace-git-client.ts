import { useEffect, useMemo, useState } from 'cordisx/react'
import { workspaceDisplayName } from './runtime-targets.js'

export const DEFAULT_CLONE_DIR = '~/Projects'
const MAX_CLONE_DIR_LEN = 512
const MAX_GIT_META_BATCH = 64

export type WorkspaceGitMeta = {
  readonly cwd: string
  readonly isGitRepo: boolean
  readonly repoRoot?: string
  readonly originUrl?: string
  readonly gitOriginKey?: string
  readonly branch?: string
  readonly exists: boolean
}

export type WorkspaceGitMetaResult = {
  readonly ok: boolean
  readonly items: readonly WorkspaceGitMeta[]
  readonly error?: string
}

export type WorkspaceGitCloneInput = {
  readonly originUrl: string
  readonly targetDir?: string
  readonly repoName?: string
}

export type WorkspaceGitCloneResult = {
  readonly ok: boolean
  readonly path?: string
  readonly alreadyExisted?: boolean
  readonly code?: string
  readonly error?: string
}

export type WorkspaceGitMetaBridgeFn = (input: {
  readonly paths: readonly string[]
  readonly nodeId?: string
}) => Promise<WorkspaceGitMetaResult>

export type WorkspaceGitCloneBridgeFn = (input: WorkspaceGitCloneInput) => Promise<WorkspaceGitCloneResult>

type WorkspaceGitWindow = Window & {
  readonly __cordisxPlatformWorkspaceGitMetaV1?: WorkspaceGitMetaBridgeFn
  readonly __cordisxPlatformWorkspaceGitCloneV1?: WorkspaceGitCloneBridgeFn
}

function resolveWindow(win?: Window | null): WorkspaceGitWindow | undefined {
  if (win !== undefined) return (win ?? undefined) as WorkspaceGitWindow | undefined
  return typeof window !== 'undefined' ? (window as WorkspaceGitWindow) : undefined
}

export function normalizeWorkspacePathKey(cwd: string): string {
  const trimmed = cwd.trim()
  if (trimmed.length > 1 && !/^[a-zA-Z]:[\\/]$/u.test(trimmed)) {
    return trimmed.replace(/[\\/]+$/u, '')
  }
  return trimmed
}

export function workspaceGitMetaKey(cwd: string, nodeId?: string): string {
  const scope = nodeId?.trim() || 'local'
  return `${scope}\0${normalizeWorkspacePathKey(cwd)}`
}

export function normalizeDefaultCloneDir(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_CLONE_DIR
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_CLONE_DIR_LEN || /[\r\n\0]/u.test(trimmed)) {
    return DEFAULT_CLONE_DIR
  }
  return trimmed
}

export function isValidCloneDirInput(raw: string): boolean {
  const trimmed = raw.trim()
  return trimmed.length > 0 && trimmed.length <= MAX_CLONE_DIR_LEN && !/[\r\n\0]/u.test(trimmed)
}

export function deriveRepoNameFromOrigin(originUrl?: string, fallbackCwd?: string): string {
  if (typeof originUrl === 'string' && originUrl.trim()) {
    const cleaned = originUrl.trim().replace(/[?#].*$/u, '').replace(/\/+$/u, '')
    const lastSeg = cleaned.split(/[/:]/u).filter(Boolean).at(-1)
    if (lastSeg) {
      const withoutGit = lastSeg.replace(/\.git$/iu, '').trim()
      if (withoutGit && !withoutGit.includes('..') && !/[\\/\r\n\0]/u.test(withoutGit)) {
        return withoutGit
      }
    }
  }
  const fromCwd = fallbackCwd ? workspaceDisplayName(fallbackCwd) : ''
  return fromCwd && !fromCwd.includes('..') ? fromCwd : 'repo'
}

export function formatCloneDestinationPreview(targetDir: string, repoName: string): string {
  const cleanBase = normalizeDefaultCloneDir(targetDir).replace(/[\\/]+$/u, '')
  const cleanName = repoName.trim().replace(/^[\\/]+/u, '') || 'repo'
  return `${cleanBase}/${cleanName}`
}

export function hasWorkspaceGitMetaBridge(win?: Window | null): boolean {
  const target = resolveWindow(win)
  return typeof target?.__cordisxPlatformWorkspaceGitMetaV1 === 'function'
}

export function hasWorkspaceGitCloneBridge(win?: Window | null): boolean {
  const target = resolveWindow(win)
  return typeof target?.__cordisxPlatformWorkspaceGitCloneV1 === 'function'
}

let gitMetaCache = new Map<string, WorkspaceGitMeta>()
const inFlightRequests = new Map<string, Promise<void>>()
const subscribers = new Set<() => void>()

function notifySubscribers(): void {
  for (const listener of [...subscribers]) {
    try {
      listener()
    } catch {
      /* Isolate subscriber errors. */
    }
  }
}

export function getWorkspaceGitMetaSnapshot(): ReadonlyMap<string, WorkspaceGitMeta> {
  return gitMetaCache
}

export function getCachedWorkspaceGitMeta(cwd: string, nodeId?: string): WorkspaceGitMeta | undefined {
  return gitMetaCache.get(workspaceGitMetaKey(cwd, nodeId))
}

export function seedWorkspaceGitMetaCache(items: readonly WorkspaceGitMeta[], nodeId?: string): void {
  if (items.length === 0) return
  let changed = false
  const next = new Map(gitMetaCache)
  for (const item of items) {
    if (!item || typeof item.cwd !== 'string' || !item.cwd.trim()) continue
    const k = workspaceGitMetaKey(item.cwd, nodeId)
    next.set(k, item)
    changed = true
  }
  if (changed) {
    gitMetaCache = next
    notifySubscribers()
  }
}

export function invalidateWorkspaceGitMeta(cwd: string, nodeId?: string): void {
  const k = workspaceGitMetaKey(cwd, nodeId)
  if (!gitMetaCache.has(k)) return
  const next = new Map(gitMetaCache)
  next.delete(k)
  gitMetaCache = next
  notifySubscribers()
}

export function subscribeWorkspaceGitMeta(listener: () => void): () => void {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

export function resetWorkspaceGitMetaCacheForTests(): void {
  gitMetaCache = new Map()
  inFlightRequests.clear()
}

/**
 * Lazily fetch and cache git metadata for a batch of workspace paths on either local host or a Mesh peer.
 * Degrades cleanly (no throw, no cache pollution) when the bridge is absent on older Hosts.
 */
export async function fetchWorkspaceGitMeta(
  paths: readonly string[],
  nodeId?: string,
  options?: { readonly win?: Window | null; readonly force?: boolean },
): Promise<readonly WorkspaceGitMeta[]> {
  const target = resolveWindow(options?.win)
  const bridge = target?.__cordisxPlatformWorkspaceGitMetaV1
  if (typeof bridge !== 'function') return []

  const uniquePaths: string[] = []
  const seen = new Set<string>()
  for (const raw of paths) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const normalized = normalizeWorkspacePathKey(trimmed)
    if (seen.has(normalized)) continue
    seen.add(normalized)
    if (!options?.force && gitMetaCache.has(workspaceGitMetaKey(normalized, nodeId))) continue
    uniquePaths.push(trimmed)
    if (uniquePaths.length >= MAX_GIT_META_BATCH) break
  }

  if (uniquePaths.length === 0) {
    return paths
      .map(p => gitMetaCache.get(workspaceGitMetaKey(p, nodeId)))
      .filter((item): item is WorkspaceGitMeta => item !== undefined)
  }

  const requestKey = `${nodeId?.trim() || 'local'}\0${uniquePaths.join('\0')}`
  let pending = inFlightRequests.get(requestKey)
  if (!pending) {
    pending = (async () => {
      try {
        const res = await bridge({
          paths: uniquePaths,
          ...(nodeId?.trim() ? { nodeId: nodeId.trim() } : {}),
        })
        if (res && res.ok && Array.isArray(res.items) && res.items.length > 0) {
          seedWorkspaceGitMetaCache(res.items, nodeId)
        }
      } catch {
        /* Degrade silently on offline peers or transient bridge failures. */
      } finally {
        inFlightRequests.delete(requestKey)
      }
    })()
    inFlightRequests.set(requestKey, pending)
  }

  await pending
  return paths
    .map(p => gitMetaCache.get(workspaceGitMetaKey(p, nodeId)))
    .filter((item): item is WorkspaceGitMeta => item !== undefined)
}

/** Invoke the Host owner-only git clone bridge to clone a remote-only repo locally. */
export async function cloneWorkspaceToLocal(
  input: WorkspaceGitCloneInput,
  win?: Window | null,
): Promise<WorkspaceGitCloneResult> {
  const target = resolveWindow(win)
  const bridge = target?.__cordisxPlatformWorkspaceGitCloneV1
  if (typeof bridge !== 'function') {
    return { ok: false, code: 'unavailable', error: 'Workspace clone bridge unavailable' }
  }
  try {
    const result = await bridge(input)
    if (result?.ok && result.path) {
      invalidateWorkspaceGitMeta(result.path)
      void fetchWorkspaceGitMeta([result.path], undefined, { win, force: true })
    }
    return result
  } catch (err) {
    return {
      ok: false,
      code: 'clone-failed',
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export type WorkspaceGitMetaBatchRequest = {
  readonly nodeId?: string
  readonly paths: readonly string[]
}

/** React hook lazily loading git metadata for visible workspace paths when `enabled` is true. */
export function useWorkspaceGitMeta(
  requests: readonly WorkspaceGitMetaBatchRequest[],
  enabled: boolean,
): ReadonlyMap<string, WorkspaceGitMeta> {
  const [snapshot, setSnapshot] = useState<ReadonlyMap<string, WorkspaceGitMeta>>(getWorkspaceGitMetaSnapshot)

  useEffect(() => {
    setSnapshot(getWorkspaceGitMetaSnapshot())
    return subscribeWorkspaceGitMeta(() => {
      setSnapshot(getWorkspaceGitMetaSnapshot())
    })
  }, [])

  const requestKey = useMemo(
    () =>
      requests
        .filter(req => req.paths.length > 0)
        .map(req => `${req.nodeId ?? 'local'}:${req.paths.join('\u0001')}`)
        .join('\u0002'),
    [requests],
  )

  useEffect(() => {
    if (!enabled || !requestKey) return
    for (const req of requests) {
      if (req.paths.length === 0) continue
      void fetchWorkspaceGitMeta(req.paths, req.nodeId)
    }
  }, [enabled, requestKey])

  return snapshot
}
