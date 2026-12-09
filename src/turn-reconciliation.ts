import type { CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { parseUserAttachmentSummary } from './history-activity.js'
import { parseMessage } from './prefix.js'
import type { Draft, Receipt } from './session.js'

const TIMESTAMP_PROXIMITY_MS = 10 * 60_000
const CLOCK_SKEW_MS = 60_000

export type OptimisticPendingTurn = {
  readonly turnId?: string
  readonly inputId?: string
  readonly operationId?: string
  readonly draft: Draft
  readonly baselineTurnCount: number
  readonly createdAt?: number
}

function formatDraftTextSafe(draft: Draft): string {
  const text = draft.text
  if (!text.trim()) return ''
  return draft.note ? `${text}\n\n[${draft.noteLabel ?? '用户批注'}]\n${draft.note}` : text
}

/** Normalize prompt text for turn matching across prefix framing and CRLF/whitespace differences. */
export function normalizeTurnPromptText(raw: string | undefined): string {
  if (!raw) return ''
  const body = parseMessage(raw).body
  return body.replace(/\r\n/gu, '\n').trim()
}

function readItemInputId(item: unknown): string | undefined {
  if (!item || typeof item !== 'object') return undefined
  if (Reflect.get(item, 'kind') !== 'user-message') return undefined
  const raw = Reflect.get(item, 'inputAssociation')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (record.contract !== 'cordisx.platform-history-input-association/v1' || record.schemaVersion !== 1) {
    return undefined
  }
  if (typeof record.inputId !== 'string' || !record.inputId.trim() || record.inputId.length > 512) {
    return undefined
  }
  return record.inputId
}

function readTurnTimestampMs(turn: CordisXTurnProjection): number | undefined {
  const record = turn as unknown as Record<string, unknown>
  for (const field of ['createdAt', 'startedAt', 'updatedAt'] as const) {
    const raw = record[field]
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Date.parse(raw)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return undefined
}

function withinTimestampProximity(turn: CordisXTurnProjection, createdAt: number | undefined): boolean {
  if (createdAt === undefined || !Number.isFinite(createdAt)) return true
  const turnTs = readTurnTimestampMs(turn)
  if (turnTs === undefined) return true
  return turnTs >= createdAt - CLOCK_SKEW_MS && Math.abs(turnTs - createdAt) <= TIMESTAMP_PROXIMITY_MS
}

function extractTurnUserSignature(turn: CordisXTurnProjection): {
  readonly prompt: string
  readonly imageCount: number
} {
  const parts: string[] = []
  let imageCount = 0
  for (const item of turn.items) {
    if (item.kind !== 'user-message') continue
    const normalized = normalizeTurnPromptText(item.text)
    if (normalized) parts.push(normalized)
    imageCount += parseUserAttachmentSummary(item)?.images ?? 0
  }
  return { prompt: parts.join('\n'), imageCount }
}

function isUserOnlyTurn(turn: CordisXTurnProjection): boolean {
  return turn.items.length > 0 && turn.items.every(item => item.kind === 'user-message')
}

function hasNonUserContent(turn: CordisXTurnProjection): boolean {
  return turn.items.some(item => item.kind !== 'user-message')
}

function pendingQuestionTurnIds(pendingQuestions: readonly unknown[] | undefined): ReadonlySet<string> {
  if (!Array.isArray(pendingQuestions) || pendingQuestions.length === 0) return new Set()
  const ids = new Set<string>()
  for (const q of pendingQuestions) {
    if (q && typeof q === 'object') {
      const turnId = Reflect.get(q, 'turnId')
      if (typeof turnId === 'string' && turnId) ids.add(turnId)
    }
  }
  return ids
}

function preferRicherTurn(
  existing: CordisXTurnProjection,
  incoming: CordisXTurnProjection,
): CordisXTurnProjection {
  if (incoming.items.length > existing.items.length) return incoming
  if (existing.items.length > incoming.items.length) return existing
  if (existing.state === 'in-progress' && incoming.state !== 'in-progress') return incoming
  return incoming
}

/**
 * Deduplicate Host-returned turns by exact ID and collapse ghost user-only duplicate echoes
 * (e.g. a trailing `completed`/`unknown` user-only turn repeating the immediately preceding turn's
 * prompt with zero reply or activity), while strictly preserving real `in-progress`, `failed`,
 * `interrupted`, or question-bearing turns.
 */
export function reconcileHostTurns(
  turns: readonly CordisXTurnProjection[],
  pendingQuestions?: readonly unknown[],
): readonly CordisXTurnProjection[] {
  if (turns.length <= 1) return turns

  // Pass 1: deduplicate identical turn IDs while preserving chronological order.
  const idIndex = new Map<string, number>()
  const uniqueById: CordisXTurnProjection[] = []
  for (const turn of turns) {
    const existingIdx = idIndex.get(turn.id)
    if (existingIdx !== undefined) {
      uniqueById[existingIdx] = preferRicherTurn(uniqueById[existingIdx]!, turn)
    } else {
      idIndex.set(turn.id, uniqueById.length)
      uniqueById.push(turn)
    }
  }

  // Pass 2: collapse adjacent ghost user-only duplicate echoes.
  const questionTurns = pendingQuestionTurnIds(pendingQuestions)
  const result: CordisXTurnProjection[] = []
  for (const cur of uniqueById) {
    const prev = result.at(-1)
    if (prev) {
      const prevSig = extractTurnUserSignature(prev)
      const curSig = extractTurnUserSignature(cur)
      const sameUserPrompt = prevSig.prompt.length > 0
        && prevSig.prompt === curSig.prompt
        && prevSig.imageCount === curSig.imageCount

      if (sameUserPrompt) {
        // Trailing ghost user-only turn immediately following a turn that already has a reply or activity.
        if (
          hasNonUserContent(prev)
          && isUserOnlyTurn(cur)
          && (cur.state === 'completed' || cur.state === 'unknown')
          && !questionTurns.has(cur.id)
        ) {
          continue
        }
        // Leading ghost user-only stub immediately followed by the real turn with reply/activity.
        if (
          isUserOnlyTurn(prev)
          && (prev.state === 'completed' || prev.state === 'unknown')
          && !questionTurns.has(prev.id)
          && hasNonUserContent(cur)
        ) {
          result[result.length - 1] = cur
          continue
        }
      }
    }
    result.push(cur)
  }

  return result
}

/** Check whether an optimistic pending turn is already represented by a real Host-returned turn. */
export function isOptimisticTurnReconciled(
  turns: readonly CordisXTurnProjection[],
  pending: OptimisticPendingTurn,
): boolean {
  if (turns.length === 0) return false
  if (pending.turnId && turns.some(turn => turn.id === pending.turnId)) return true
  if (
    pending.inputId
    && turns.some(turn => turn.items.some(item => readItemInputId(item) === pending.inputId))
  ) {
    return true
  }
  if (
    pending.operationId
    && turns.some(turn => turn.id === pending.operationId)
  ) {
    return true
  }

  const expectedPrompt = normalizeTurnPromptText(formatDraftTextSafe(pending.draft))
  if (!expectedPrompt) return false
  const startIdx = Math.max(0, Math.min(pending.baselineTurnCount, turns.length))
  const candidates = startIdx < turns.length ? turns.slice(startIdx) : turns.slice(-1)
  return candidates.some(turn => {
    if (!withinTimestampProximity(turn, pending.createdAt)) return false
    const sig = extractTurnUserSignature(turn)
    return sig.prompt === expectedPrompt
  })
}

/** Build a display-only optimistic turn while awaiting initial Host readback of an accepted send. */
export function buildOptimisticPendingTurn(pending: OptimisticPendingTurn): CordisXTurnProjection {
  const text = formatDraftTextSafe(pending.draft)
  const turnId = pending.turnId || pending.operationId || 'pending-optimistic-turn'
  return {
    id: turnId,
    state: 'in-progress',
    items: text
      ? [{ id: `${turnId}:pending-user`, kind: 'user-message', text }]
      : [],
  }
}

/**
 * Project a display-only view combining real Host turns with an active optimistic pending turn.
 * Once the Host returns the real turn (matched by ID, inputId/operationId, or prompt + recency),
 * the optimistic turn is removed so it never renders as a duplicate ghost turn.
 */
export function applyOptimisticPendingTurn<T extends CordisXSessionProjection>(
  chat: T | undefined,
  pending: OptimisticPendingTurn | undefined,
  fallbackProjection?: T,
): T | undefined {
  const base = chat ?? fallbackProjection
  if (!base || !pending) return base
  const promptText = formatDraftTextSafe(pending.draft)
  if (!promptText) return base
  if (isOptimisticTurnReconciled(base.turns, pending)) return base
  return {
    ...base,
    turns: [...base.turns, buildOptimisticPendingTurn(pending)],
  }
}

/**
 * Locate the Host-returned turn matching a plain-text accepted `send` receipt.
 * Matches exact `receipt.turn` first; if a paginated raw-transcript projection assigns a
 * different synthetic turn ID, falls back to matching a newly appeared turn (not in
 * `receipt.previousTurns`, or the latest turn on `raw-transcript`) with identical prompt text.
 */
export function findReconciledPlainSendTurn(
  chat: CordisXSessionProjection,
  receipt: Receipt,
): CordisXTurnProjection | undefined {
  if (receipt.withFiles || receipt.action !== 'send' || receipt.state !== 'accepted' || !receipt.turn) {
    return undefined
  }
  const exact = chat.turns.find(t => t.id === receipt.turn)
  if (exact) return exact

  const expectedPrompt = normalizeTurnPromptText(formatDraftTextSafe(receipt.draft))
  if (!expectedPrompt) return undefined

  const prevIds = receipt.previousTurns ? new Set(receipt.previousTurns) : undefined
  if (prevIds) {
    return chat.turns.find(turn => {
      if (prevIds.has(turn.id)) return false
      return extractTurnUserSignature(turn).prompt === expectedPrompt
    })
  }

  const historySource = Reflect.get(chat, 'historySource')
  if (historySource === 'raw-transcript') {
    const latest = chat.turns.at(-1)
    if (latest && extractTurnUserSignature(latest).prompt === expectedPrompt) {
      return latest
    }
  }
  return undefined
}
