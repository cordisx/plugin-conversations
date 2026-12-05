import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'

export const HISTORY_ACTIVITY_CONTRACT_V1 = 'cordisx.platform-history-activity/v1' as const
export const HISTORY_ACTIVITY_SCHEMA_VERSION_V1 = 1 as const

export type HistoryActivityKind = 'tool' | 'compaction' | 'error'
export type HistoryActivityState = 'in-progress' | 'completed' | 'failed' | 'declined' | 'unknown'

export type ParsedHistoryActivityV1 = {
  readonly contract: typeof HISTORY_ACTIVITY_CONTRACT_V1
  readonly schemaVersion: typeof HISTORY_ACTIVITY_SCHEMA_VERSION_V1
  readonly kind: HistoryActivityKind
  readonly state: HistoryActivityState
  readonly name?: string
  readonly exitCode?: number
}

/** Count-only summary of inline or local images on an already-authorized native user message. */
export type UserAttachmentSummary = {
  readonly images: number
}

export type ResolvedActivityDisplayKind = 'tool' | 'compaction' | 'error' | 'reasoning' | 'unknown'
export type ResolvedActivityDisplayState =
  | 'in-progress'
  | 'completed'
  | 'failed'
  | 'declined'
  | 'interrupted'
  | 'unknown'

export type ResolvedActivityProjection = {
  readonly source: 'contract-v1' | 'legacy'
  readonly kind: ResolvedActivityDisplayKind
  readonly state?: ResolvedActivityDisplayState
  readonly name?: string
  readonly exitCode?: number
}

const VALID_KINDS = new Set<string>(['tool', 'compaction', 'error'])
const VALID_STATES = new Set<string>(['in-progress', 'completed', 'failed', 'declined', 'unknown'])
const ALLOWED_ACTIVITY_KEYS = new Set<string>(['contract', 'schemaVersion', 'kind', 'state', 'name', 'exitCode'])
const MAX_ACTIVITY_NAME_LENGTH = 260
const VALID_ACTIVITY_NAME_RE = /^[A-Za-z0-9_.:-]{1,128}(?: \/ [A-Za-z0-9_.:-]{1,128})?$/u
const MIN_INT32 = -2_147_483_648
const MAX_INT32 = 2_147_483_647

/**
 * Strictly validate an optional Host-published `item.activity` (`cordisx.platform-history-activity/v1`).
 * Matches `platform-history-activity.v1.schema.json`:
 * - Fails closed (`undefined`) on missing, mismatched contract/version, unknown enums, or malformed optional fields.
 * - `compaction` and `error` disallow `name` and `exitCode`; `error` requires `state === 'failed'`.
 */
export function parseHistoryActivity(item: unknown): ParsedHistoryActivityV1 | undefined {
  if (!item || typeof item !== 'object') return undefined
  const raw = Reflect.get(item, 'activity')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (
    record.contract !== HISTORY_ACTIVITY_CONTRACT_V1
    || record.schemaVersion !== HISTORY_ACTIVITY_SCHEMA_VERSION_V1
  ) {
    return undefined
  }
  if (typeof record.kind !== 'string' || !VALID_KINDS.has(record.kind)) return undefined
  if (typeof record.state !== 'string' || !VALID_STATES.has(record.state)) return undefined
  if (!Object.keys(record).every(k => ALLOWED_ACTIVITY_KEYS.has(k))) return undefined

  if (
    (record.kind === 'compaction' || record.kind === 'error')
    && (record.name !== undefined || record.exitCode !== undefined)
  ) {
    return undefined
  }
  if (record.kind === 'error' && record.state !== 'failed') {
    return undefined
  }

  let name: string | undefined
  if (record.name !== undefined) {
    if (
      typeof record.name !== 'string'
      || record.name.length > MAX_ACTIVITY_NAME_LENGTH
      || !VALID_ACTIVITY_NAME_RE.test(record.name)
    ) {
      return undefined
    }
    name = record.name
  }

  let exitCode: number | undefined
  if (record.exitCode !== undefined) {
    if (
      typeof record.exitCode !== 'number'
      || !Number.isInteger(record.exitCode)
      || record.exitCode < MIN_INT32
      || record.exitCode > MAX_INT32
    ) {
      return undefined
    }
    exitCode = record.exitCode
  }

  return {
    contract: HISTORY_ACTIVITY_CONTRACT_V1,
    schemaVersion: HISTORY_ACTIVITY_SCHEMA_VERSION_V1,
    kind: record.kind as HistoryActivityKind,
    state: record.state as HistoryActivityState,
    ...(name ? { name } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
  }
}

/**
 * Strictly parse optional `item.attachmentSummary: { images: number }` on a `user-message` item.
 * Accepts ONLY positive safe integers (`>= 1`). Never infers attachment presence/absence when omitted
 * on legacy items, and never treats the summary as a path, URL, data URL, thumbnail, or original image.
 */
export function parseUserAttachmentSummary(item: unknown): UserAttachmentSummary | undefined {
  if (!item || typeof item !== 'object') return undefined
  if (Reflect.get(item, 'kind') !== 'user-message') return undefined
  const raw = Reflect.get(item, 'attachmentSummary')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const images = Reflect.get(raw, 'images')
  if (typeof images !== 'number' || !Number.isSafeInteger(images) || images < 1) return undefined
  return { images }
}

/**
 * Resolve how a non-message turn item should be projected:
 * - When a valid `cordisx.platform-history-activity/v1` payload is present, consume its exact kind/state/name/exitCode.
 * - Otherwise preserve legacy `item.kind` (`tool` / `reasoning` / `unknown`) and real `turn.state` honestly:
 *   never infer compaction or runtime switches from text, and never fabricate per-item `completed`.
 */
export function resolveActivityProjection(
  item: CordisXTaskContentItem,
  turnState: CordisXTurnProjection['state'],
  isLatestInActiveTurn = false,
): ResolvedActivityProjection {
  const parsed = parseHistoryActivity(item)
  if (parsed) {
    return {
      source: 'contract-v1',
      kind: parsed.kind,
      state: parsed.state,
      ...(parsed.name ? { name: parsed.name } : {}),
      ...(parsed.exitCode !== undefined ? { exitCode: parsed.exitCode } : {}),
    }
  }

  const kind: ResolvedActivityDisplayKind = item.kind === 'tool'
    ? 'tool'
    : item.kind === 'reasoning'
    ? 'reasoning'
    : 'unknown'

  const state: ResolvedActivityDisplayState | undefined = kind === 'unknown'
    ? 'unknown'
    : turnState === 'in-progress' && isLatestInActiveTurn
    ? 'in-progress'
    : turnState === 'failed' || turnState === 'interrupted' || turnState === 'unknown'
    ? turnState
    : undefined

  return {
    source: 'legacy',
    kind,
    ...(state ? { state } : {}),
  }
}
