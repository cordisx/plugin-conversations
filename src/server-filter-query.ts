import type { ExtendedTasksListInput } from './native-session-metadata.js'

export type NormalizedServerFilterQuery = {
  readonly nodeIds: readonly string[]
  readonly providerIds: readonly string[]
  readonly sig: string
  readonly hasFilter: boolean
  readonly listPatch: Partial<ExtendedTasksListInput>
}

function normalizeIdList(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
    .map(id => id.trim())
    .sort((a, b) => a.localeCompare(b))
}

/**
 * Normalize orthogonal server-backed sidebar filter keys (`nodeIds` and/or legacy `providerIds`)
 * into a deterministic cache/cancellation signature and `tasks.list` patch.
 */
export function normalizeServerFilterQuery(
  query: Partial<ExtendedTasksListInput> | undefined,
): NormalizedServerFilterQuery {
  const nodeIds = normalizeIdList(query?.nodeIds)
  const providerIds = normalizeIdList(query?.providerIds)
  const hasFilter = nodeIds.length > 0 || providerIds.length > 0
  const sig = hasFilter ? `n:${nodeIds.join('\0')}|p:${providerIds.join('\0')}` : ''
  const listPatch: Partial<ExtendedTasksListInput> = {
    ...(nodeIds.length > 0 ? { nodeIds } : {}),
    ...(providerIds.length > 0 ? { providerIds } : {}),
  }
  return { nodeIds, providerIds, sig, hasFilter, listPatch }
}
