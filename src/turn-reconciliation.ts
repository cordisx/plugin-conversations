import type { CordisXSessionProjection, CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import { stripInlineCodexImageTags } from './codex-structured-comments.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { isSystemNoticeEnvelope, parseMessageEnvelope, readSystemNoticeMatchKey } from './message-envelope.js'
import type { Draft, Receipt } from './session.js'

const TIMESTAMP_PROXIMITY_MS = 10 * 60_000
const CLOCK_SKEW_MS = 60_000
const DUPLICATE_TIMESTAMP_TOLERANCE_MS = 2_000
const STREAM_SYNTHETIC_TURN_PREFIX = 'stream-turn:'
const SYNTHETIC_TURN_ID_RE = /^(?:turn-\d+|stream-turn:|unknown-\d+|pending-optimistic-turn$)/u

/** Identify synthetic turn IDs minted by raw-transcript offset scanners, stream overlays, or fallbacks. */
export function isSyntheticTurnId(turnId: string): boolean {
  return SYNTHETIC_TURN_ID_RE.test(turnId)
}

function isStreamSyntheticTurnId(turnId: string): boolean {
  return turnId.startsWith(STREAM_SYNTHETIC_TURN_PREFIX)
}

export type OptimisticPendingTurn = {
  readonly turnId?: string
  readonly inputId?: string
  readonly operationId?: string
  readonly draft: Draft
  readonly baselineTurnCount: number
  readonly createdAt?: number
}

function formatDraftTextSafe(draft: Draft): string {
  const hasText = draft.text.trim().length > 0
  const hasNote = draft.note.trim().length > 0
  if (!hasText && !hasNote) return ''
  const noteSection = `[${draft.noteLabel ?? '用户批注'}]\n${draft.note}`
  if (hasText && hasNote) return `${draft.text}\n\n${noteSection}`
  return hasText ? draft.text : noteSection
}

/** Normalize prompt text for turn matching across envelope framing and CRLF/whitespace differences. */
export function normalizeTurnPromptText(raw: string | undefined): string {
  if (!raw) return ''
  const parsed = parseMessageEnvelope(raw)
  if (isSystemNoticeEnvelope(parsed)) return ''
  const body = parsed.version === 'plain' ? parsed.raw : parsed.body
  return stripInlineCodexImageTags(body.replace(/\r\n/gu, '\n')).text.trim()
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

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function readTurnTimestampMs(turn: CordisXTurnProjection): number | undefined {
  const record = turn as unknown as Record<string, unknown>
  for (const field of ['createdAt', 'startedAt', 'updatedAt'] as const) {
    const parsed = parseTimestampMs(record[field])
    if (parsed !== undefined) return parsed
  }
  return undefined
}

type TurnTimeRange = {
  readonly startMs?: number
  readonly endMs?: number
  readonly userStartMs?: number
  readonly assistantStartMs?: number
}

function readRecordTimestampRange(record: Record<string, unknown>): {
  readonly startMs?: number
  readonly endMs?: number
} {
  const startMs = parseTimestampMs(record.startedAt) ?? parseTimestampMs(record.createdAt)
  const endMs = parseTimestampMs(record.completedAt) ?? parseTimestampMs(record.updatedAt)
  return {
    ...(startMs !== undefined ? { startMs } : {}),
    ...(endMs !== undefined ? { endMs } : {}),
  }
}

function readTurnTimeRange(turn: CordisXTurnProjection): TurnTimeRange {
  const record = turn as unknown as Record<string, unknown>
  const explicit = readRecordTimestampRange(record)
  let minItemMs: number | undefined
  let maxItemMs: number | undefined
  let userStartMs: number | undefined
  let assistantStartMs: number | undefined

  for (const item of turn.items) {
    const itemRange = readRecordTimestampRange(item as unknown as Record<string, unknown>)
    const itemStart = itemRange.startMs ?? itemRange.endMs
    const itemEnd = itemRange.endMs ?? itemRange.startMs
    if (itemStart !== undefined) {
      if (minItemMs === undefined || itemStart < minItemMs) minItemMs = itemStart
      if (item.kind === 'user-message' && userStartMs === undefined) userStartMs = itemStart
      if (item.kind === 'assistant-message') assistantStartMs = itemStart
    }
    if (itemEnd !== undefined && (maxItemMs === undefined || itemEnd > maxItemMs)) {
      maxItemMs = itemEnd
    }
  }

  const startMs = explicit.startMs ?? minItemMs
  const endMs = explicit.endMs ?? maxItemMs ?? startMs
  return {
    ...(startMs !== undefined ? { startMs } : {}),
    ...(endMs !== undefined ? { endMs } : {}),
    ...(userStartMs !== undefined ? { userStartMs } : {}),
    ...(assistantStartMs !== undefined ? { assistantStartMs } : {}),
  }
}

function turnsOverlapInTime(a: TurnTimeRange, b: TurnTimeRange): 'overlap' | 'disjoint' | 'unknown' {
  if (
    a.userStartMs !== undefined
    && b.userStartMs !== undefined
    && Math.abs(a.userStartMs - b.userStartMs) <= DUPLICATE_TIMESTAMP_TOLERANCE_MS
  ) {
    return 'overlap'
  }
  if (
    a.assistantStartMs !== undefined
    && b.assistantStartMs !== undefined
    && Math.abs(a.assistantStartMs - b.assistantStartMs) <= DUPLICATE_TIMESTAMP_TOLERANCE_MS
  ) {
    return 'overlap'
  }
  if (a.startMs !== undefined && a.endMs !== undefined && b.startMs !== undefined && b.endMs !== undefined) {
    const overlaps = b.startMs <= a.endMs + DUPLICATE_TIMESTAMP_TOLERANCE_MS
      && a.startMs <= b.endMs + DUPLICATE_TIMESTAMP_TOLERANCE_MS
    return overlaps ? 'overlap' : 'disjoint'
  }
  return 'unknown'
}

function normalizeAssistantText(raw: string | undefined): string {
  if (!raw) return ''
  return raw.replace(/\r\n/gu, '\n').trim()
}

function extractTurnAssistantSignature(turn: CordisXTurnProjection): string {
  const parts: string[] = []
  for (const item of turn.items) {
    if (item.kind !== 'assistant-message') continue
    const normalized = normalizeAssistantText(item.text)
    if (normalized) parts.push(normalized)
  }
  return parts.join('\n')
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
    const itemText = item.text ?? ''
    const inlineImages = stripInlineCodexImageTags(itemText).imageCount
    const normalized = normalizeTurnPromptText(itemText)
    if (normalized) parts.push(normalized)
    imageCount += Math.max(parseUserAttachmentSummary(item)?.images ?? 0, inlineImages)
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

function turnRichnessScore(turn: CordisXTurnProjection): number {
  const record = turn as unknown as Record<string, unknown>
  let score = 0
  if (!isSyntheticTurnId(turn.id)) score += 100
  else if (!isStreamSyntheticTurnId(turn.id)) score += 10
  if (record.usage && typeof record.usage === 'object') score += 40
  if (hasNonUserContent(turn)) score += 20
  score += turn.items.length * 4
  if (turn.state !== 'unknown') score += 5
  return score
}

function preferRicherTurn(
  existing: CordisXTurnProjection,
  incoming: CordisXTurnProjection,
): CordisXTurnProjection {
  if (incoming.items.length > existing.items.length) return incoming
  if (existing.items.length > incoming.items.length) return existing
  const existingScore = turnRichnessScore(existing)
  const incomingScore = turnRichnessScore(incoming)
  if (existingScore > incomingScore) return existing
  if (incomingScore > existingScore) return incoming
  if (existing.state === 'in-progress' && incoming.state !== 'in-progress') return incoming
  return incoming
}

function mergeDuplicateTurns(
  first: CordisXTurnProjection,
  second: CordisXTurnProjection,
): CordisXTurnProjection {
  const firstScore = turnRichnessScore(first)
  const secondScore = turnRichnessScore(second)
  const winner = firstScore >= secondScore ? first : second
  const loser = winner === first ? second : first

  const winnerRec = winner as unknown as Record<string, unknown>
  const loserRec = loser as unknown as Record<string, unknown>
  const existingIds = new Set(winner.items.map(item => item.id))
  const existingUserTexts = new Set(
    winner.items
      .filter(item => item.kind === 'user-message')
      .map(item => normalizeTurnPromptText(item.text))
      .filter(Boolean),
  )
  const existingAssistantTexts = new Set(
    winner.items
      .filter(item => item.kind === 'assistant-message')
      .map(item => normalizeAssistantText(item.text))
      .filter(Boolean),
  )
  const existingActivityKeys = new Set(
    winner.items
      .filter(item => item.kind !== 'user-message' && item.kind !== 'assistant-message')
      .map(item => `${item.kind}:${normalizeAssistantText(item.text)}`),
  )

  const extraItems: CordisXTaskContentItem[] = []
  for (const item of loser.items) {
    if (existingIds.has(item.id)) continue
    if (item.kind === 'user-message') {
      const normalized = normalizeTurnPromptText(item.text)
      if (!normalized || existingUserTexts.has(normalized)) continue
      existingUserTexts.add(normalized)
      extraItems.push(item)
      continue
    }
    if (item.kind === 'assistant-message') {
      const normalized = normalizeAssistantText(item.text)
      if (!normalized || existingAssistantTexts.has(normalized)) continue
      const alreadySuperseded = [...existingAssistantTexts].some(
        existing => existing.startsWith(normalized) || existing.includes(normalized),
      )
      if (alreadySuperseded) continue
      existingAssistantTexts.add(normalized)
      extraItems.push(item)
      continue
    }
    const activityKey = `${item.kind}:${normalizeAssistantText(item.text)}`
    if (existingActivityKeys.has(activityKey)) continue
    existingActivityKeys.add(activityKey)
    extraItems.push(item)
  }

  const needsUsage = !winnerRec.usage && Boolean(loserRec.usage && typeof loserRec.usage === 'object')
  const winnerStart = parseTimestampMs(winnerRec.startedAt)
  const loserStart = parseTimestampMs(loserRec.startedAt)
  const winnerEnd = parseTimestampMs(winnerRec.completedAt)
  const loserEnd = parseTimestampMs(loserRec.completedAt)
  const needsEarlierStart = loserStart !== undefined && (winnerStart === undefined || loserStart < winnerStart)
  const needsLaterEnd = loserEnd !== undefined && (winnerEnd === undefined || loserEnd > winnerEnd)

  if (extraItems.length === 0 && !needsUsage && !needsEarlierStart && !needsLaterEnd) {
    return winner
  }

  const nextRec: Record<string, unknown> = {
    ...winnerRec,
    ...(extraItems.length > 0 ? { items: [...winner.items, ...extraItems] } : {}),
    ...(needsUsage ? { usage: loserRec.usage } : {}),
    ...(needsEarlierStart ? { startedAt: loserRec.startedAt } : {}),
    ...(needsLaterEnd ? { completedAt: loserRec.completedAt } : {}),
  }
  const mergedStart = parseTimestampMs(nextRec.startedAt)
  const mergedEnd = parseTimestampMs(nextRec.completedAt)
  if (mergedStart !== undefined && mergedEnd !== undefined && mergedEnd >= mergedStart) {
    const computedDuration = mergedEnd - mergedStart
    const existingDuration = typeof nextRec.durationMs === 'number' && Number.isFinite(nextRec.durationMs)
      ? nextRec.durationMs
      : undefined
    if (existingDuration === undefined || computedDuration > existingDuration) {
      nextRec.durationMs = computedDuration
    }
  }
  return nextRec as unknown as CordisXTurnProjection
}

function mergeImageAttachmentArrays(
  firstRaw: unknown,
  secondRaw: unknown,
): readonly Record<string, unknown>[] | undefined {
  const first = Array.isArray(firstRaw)
    ? firstRaw.filter(v => v && typeof v === 'object') as Record<string, unknown>[]
    : []
  const second = Array.isArray(secondRaw)
    ? secondRaw.filter(v => v && typeof v === 'object') as Record<string, unknown>[]
    : []
  if (first.length === 0 && second.length === 0) return undefined
  if (first.length === 0) return second
  if (second.length === 0) return first
  const merged = first.map(entry => ({ ...entry }))
  const byStaged = new Map<string, number>()
  const byId = new Map<string, number>()
  for (let i = 0; i < merged.length; i += 1) {
    const entry = merged[i]!
    if (typeof entry.id === 'string') byId.set(entry.id, i)
    if (typeof entry.stagedId === 'string') {
      byStaged.set(`${typeof entry.stagedProfileId === 'string' ? entry.stagedProfileId : ''}/${entry.stagedId}`, i)
    }
  }
  for (const inc of second) {
    const stagedKey = typeof inc.stagedId === 'string'
      ? `${typeof inc.stagedProfileId === 'string' ? inc.stagedProfileId : ''}/${inc.stagedId}`
      : undefined
    let matchIdx = (stagedKey ? byStaged.get(stagedKey) : undefined)
      ?? (typeof inc.id === 'string' ? byId.get(inc.id) : undefined)
    if (matchIdx === undefined) {
      const pairIdx = merged.findIndex(cur =>
        (Boolean(cur.stagedId) && !cur.rolloutImage && !inc.stagedId && Boolean(inc.rolloutImage))
        || (!cur.stagedId && Boolean(cur.rolloutImage) && Boolean(inc.stagedId) && !inc.rolloutImage)
      )
      if (pairIdx >= 0) matchIdx = pairIdx
    }
    if (matchIdx !== undefined) {
      const cur = merged[matchIdx]!
      const combined = {
        ...cur,
        ...(inc.stagedId && !cur.stagedId ? { stagedId: inc.stagedId, stagedProfileId: inc.stagedProfileId } : {}),
        ...(inc.rolloutImage && !cur.rolloutImage ? { rolloutImage: inc.rolloutImage } : {}),
        ...(inc.alt && !cur.alt ? { alt: inc.alt } : {}),
        ...(inc.mediaType && !cur.mediaType ? { mediaType: inc.mediaType } : {}),
        ...(inc.dataUrl && !cur.dataUrl ? { dataUrl: inc.dataUrl } : {}),
      }
      merged[matchIdx] = combined
      if (typeof combined.stagedId === 'string') {
        byStaged.set(
          `${typeof combined.stagedProfileId === 'string' ? combined.stagedProfileId : ''}/${combined.stagedId}`,
          matchIdx,
        )
      }
      continue
    }
    const idx = merged.length
    merged.push({ ...inc })
    if (typeof inc.id === 'string') byId.set(inc.id, idx)
    if (stagedKey) byStaged.set(stagedKey, idx)
  }
  return merged
}

const SYNTHETIC_USER_ITEM_ID_RE = /^(?:msg|user)-\d+$/u

function mergeUserMessageItems(
  first: CordisXTaskContentItem,
  second: CordisXTaskContentItem,
): CordisXTaskContentItem {
  const firstRec = first as unknown as Record<string, unknown>
  const secondRec = second as unknown as Record<string, unknown>
  const firstImgTags = stripInlineCodexImageTags(first.text ?? '').imageCount
  const secondImgTags = stripInlineCodexImageTags(second.text ?? '').imageCount
  const firstClean = firstImgTags === 0 && Boolean(first.text?.trim())
  const secondClean = secondImgTags === 0 && Boolean(second.text?.trim())
  const preferSecondText = !firstClean && secondClean
  const chosenId = SYNTHETIC_USER_ITEM_ID_RE.test(first.id) && !SYNTHETIC_USER_ITEM_ID_RE.test(second.id)
    ? second.id
    : first.id
  const chosenText = preferSecondText
    ? second.text
    : (first.text && first.text.trim() ? first.text : second.text)
  const mergedImageAttachments = mergeImageAttachmentArrays(firstRec.imageAttachments, secondRec.imageAttachments)
  const mergedImageCount = Math.max(
    parseUserAttachmentSummary(first)?.images ?? 0,
    parseUserAttachmentSummary(second)?.images ?? 0,
    firstImgTags,
    secondImgTags,
    mergedImageAttachments?.length ?? 0,
  )
  const next: Record<string, unknown> = {
    ...firstRec,
    id: chosenId,
    ...(chosenText !== undefined ? { text: chosenText } : {}),
    ...(firstRec.inputAssociation === undefined && secondRec.inputAssociation !== undefined
      ? { inputAssociation: secondRec.inputAssociation }
      : {}),
    ...(firstRec.startedAt === undefined && secondRec.startedAt !== undefined
      ? { startedAt: secondRec.startedAt }
      : {}),
    ...(mergedImageCount > 0 ? { attachmentSummary: { images: mergedImageCount } } : {}),
    ...(mergedImageAttachments && mergedImageAttachments.length > 0
      ? { imageAttachments: mergedImageAttachments }
      : {}),
  }
  return next as unknown as CordisXTaskContentItem
}

/**
 * Collapse adjacent duplicate `user-message` items within a single turn (e.g. legacy Codex rollout
 * projections that emitted both `response_item` with `<image ...>` and `item_completed.UserMessage`
 * with the same prompt text).
 */
export function dedupeIntraTurnUserMessages(turn: CordisXTurnProjection): CordisXTurnProjection {
  if (turn.items.length <= 1) return turn
  let changed = false
  const out: CordisXTaskContentItem[] = []
  for (const item of turn.items) {
    const prev = out.at(-1)
    if (prev && prev.kind === 'user-message' && item.kind === 'user-message') {
      const prevNorm = normalizeTurnPromptText(prev.text)
      const curNorm = normalizeTurnPromptText(item.text)
      if (prevNorm.length > 0 && prevNorm === curNorm) {
        out[out.length - 1] = mergeUserMessageItems(prev, item)
        changed = true
        continue
      }
      if (!prevNorm && !curNorm) {
        const prevImages = Math.max(
          parseUserAttachmentSummary(prev)?.images ?? 0,
          stripInlineCodexImageTags(prev.text ?? '').imageCount,
        )
        const curImages = Math.max(
          parseUserAttachmentSummary(item)?.images ?? 0,
          stripInlineCodexImageTags(item.text ?? '').imageCount,
        )
        if (prevImages > 0 && prevImages === curImages) {
          out[out.length - 1] = mergeUserMessageItems(prev, item)
          changed = true
          continue
        }
      }
    }
    out.push(item)
  }
  return changed ? { ...turn, items: out } : turn
}

function compatibleAssistantTexts(a: string, b: string): boolean {
  if (!a || !b) return true
  return a === b || a.startsWith(b) || b.startsWith(a)
}

/**
 * Deduplicate Host-returned turns by exact ID and collapse phantom duplicate echoes:
 * 1. Exact duplicate turn IDs (keeping the richer turn).
 * 2. Intra-turn duplicate `user-message` echoes (preserving clean text and image refs).
 * 3. Ghost user-only echoes repeating the immediately adjacent turn's prompt.
 * 4. Split/duplicate full turns produced by raw-transcript offset scanners (e.g. a real UUID turn
 *    followed by a synthetic `turn-<offset>` turn with identical prompt/reply and overlapping
 *    timestamps) or WebSocket `stream-turn:*` overlays colliding with canonical turns.
 * Legitimate repeated prompts at distinct times or with `in-progress`/`failed`/`interrupted`/question
 * state are strictly preserved.
 */
export function reconcileHostTurns(
  turns: readonly CordisXTurnProjection[],
  pendingQuestions?: readonly unknown[],
): readonly CordisXTurnProjection[] {
  if (turns.length === 0) return turns
  if (turns.length === 1) {
    const deduped = dedupeIntraTurnUserMessages(turns[0]!)
    return deduped === turns[0] ? turns : [deduped]
  }

  // Pass 1: deduplicate identical turn IDs while preserving chronological order, and collapse intra-turn echoes.
  const idIndex = new Map<string, number>()
  const uniqueById: CordisXTurnProjection[] = []
  let changed = false
  for (const rawTurn of turns) {
    const turn = dedupeIntraTurnUserMessages(rawTurn)
    if (turn !== rawTurn) changed = true
    const existingIdx = idIndex.get(turn.id)
    if (existingIdx !== undefined) {
      uniqueById[existingIdx] = dedupeIntraTurnUserMessages(preferRicherTurn(uniqueById[existingIdx]!, turn))
      changed = true
    } else {
      idIndex.set(turn.id, uniqueById.length)
      uniqueById.push(turn)
    }
  }

  // Pass 2: collapse adjacent ghost echoes and overlapping/synthetic duplicate turns.
  const questionTurns = pendingQuestionTurnIds(pendingQuestions)
  const result: CordisXTurnProjection[] = []
  for (const cur of uniqueById) {
    const prev = result.at(-1)
    if (prev) {
      const prevSig = extractTurnUserSignature(prev)
      const curSig = extractTurnUserSignature(cur)
      const sameUserPrompt = prevSig.prompt.length > 0
        && prevSig.prompt === curSig.prompt
        && (prevSig.imageCount === curSig.imageCount || prevSig.imageCount === 0 || curSig.imageCount === 0)
      const prevAsst = extractTurnAssistantSignature(prev)
      const curAsst = extractTurnAssistantSignature(cur)
      const sameAssistantReply = prevAsst.length > 0 && prevAsst === curAsst
      const timeRelation = turnsOverlapInTime(readTurnTimeRange(prev), readTurnTimeRange(cur))
      const oneSyntheticPair = isSyntheticTurnId(prev.id) !== isSyntheticTurnId(cur.id)
      const oneStreamSynthetic = isStreamSyntheticTurnId(prev.id) !== isStreamSyntheticTurnId(cur.id)
      const neitherHasQuestion = !questionTurns.has(prev.id) && !questionTurns.has(cur.id)

      if (sameUserPrompt) {
        // Trailing ghost user-only turn immediately following a turn that already has a reply or activity.
        if (
          hasNonUserContent(prev)
          && isUserOnlyTurn(cur)
          && (cur.state === 'completed' || cur.state === 'unknown')
          && !questionTurns.has(cur.id)
        ) {
          if (curSig.imageCount > prevSig.imageCount) {
            result[result.length - 1] = mergeDuplicateTurns(prev, cur)
          }
          changed = true
          continue
        }
        // Leading ghost user-only stub immediately followed by the real turn with reply/activity.
        if (
          isUserOnlyTurn(prev)
          && (prev.state === 'completed' || prev.state === 'unknown')
          && !questionTurns.has(prev.id)
          && hasNonUserContent(cur)
        ) {
          result[result.length - 1] = prevSig.imageCount > curSig.imageCount
            ? mergeDuplicateTurns(cur, prev)
            : cur
          changed = true
          continue
        }
        // Full-turn duplicate (same prompt + same reply) with overlapping timestamps or real+synthetic pair.
        if (
          sameAssistantReply
          && neitherHasQuestion
          && (timeRelation === 'overlap' || (timeRelation === 'unknown' && (oneSyntheticPair || oneStreamSynthetic)))
        ) {
          result[result.length - 1] = mergeDuplicateTurns(prev, cur)
          changed = true
          continue
        }
        // Split Codex raw-transcript turn (real UUID + synthetic `turn-<offset>`) overlapping in time
        // (including mid-run in-progress or tool-split turns whose assistant replies do not conflict).
        if (
          neitherHasQuestion
          && oneSyntheticPair
          && timeRelation === 'overlap'
          && compatibleAssistantTexts(prevAsst, curAsst)
        ) {
          result[result.length - 1] = mergeDuplicateTurns(prev, cur)
          changed = true
          continue
        }
      }

      // Assistant-only WebSocket `stream-turn:*` duplicate overlapping/matching an adjacent canonical turn.
      if (
        neitherHasQuestion
        && oneStreamSynthetic
        && timeRelation !== 'disjoint'
        && prevAsst.length > 0
        && curAsst.length > 0
        && compatibleAssistantTexts(prevAsst, curAsst)
      ) {
        const streamTurn = isStreamSyntheticTurnId(prev.id) ? prev : cur
        const streamUserPrompt = extractTurnUserSignature(streamTurn).prompt
        if (!streamUserPrompt) {
          result[result.length - 1] = mergeDuplicateTurns(prev, cur)
          changed = true
          continue
        }
      }
    }
    result.push(cur)
  }

  return changed ? result : turns
}

function turnMatchesSystemNotice(
  turn: CordisXTurnProjection,
  notice: { readonly code: string; readonly operationId?: string },
): boolean {
  return turn.items.some(item => {
    if (item.kind !== 'user-message') return false
    const itemNotice = readSystemNoticeMatchKey(item.text)
    if (!itemNotice || itemNotice.code !== notice.code) return false
    if (notice.operationId && itemNotice.operationId && itemNotice.operationId !== notice.operationId) return false
    return true
  })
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

  const rawDraft = formatDraftTextSafe(pending.draft)
  const expectedNotice = readSystemNoticeMatchKey(rawDraft)
  const startIdx = Math.max(0, Math.min(pending.baselineTurnCount, turns.length))
  const candidates = startIdx < turns.length ? turns.slice(startIdx) : turns.slice(-1)
  if (expectedNotice) {
    if (expectedNotice.operationId) {
      if (
        turns.some(turn =>
          turn.items.some(item => {
            if (item.kind !== 'user-message') return false
            const itemNotice = readSystemNoticeMatchKey(item.text)
            return itemNotice?.code === expectedNotice.code
              && itemNotice.operationId === expectedNotice.operationId
          })
        )
      ) return true
    }
    if (startIdx >= turns.length) return false
    return candidates.some(turn =>
      withinTimestampProximity(turn, pending.createdAt) && turnMatchesSystemNotice(turn, expectedNotice)
    )
  }

  const expectedPrompt = normalizeTurnPromptText(rawDraft)
  if (!expectedPrompt) return false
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

  if (receipt.inputId) {
    const byInputId = chat.turns.filter(turn => turn.items.some(item => readItemInputId(item) === receipt.inputId))
    if (byInputId.length === 1) return byInputId[0]
  }

  const rawDraft = formatDraftTextSafe(receipt.draft)
  const expectedNotice = readSystemNoticeMatchKey(rawDraft)
  const expectedPrompt = expectedNotice ? '' : normalizeTurnPromptText(rawDraft)
  if (!expectedNotice && !expectedPrompt) return undefined

  const matches = (turn: CordisXTurnProjection) =>
    expectedNotice
      ? turnMatchesSystemNotice(turn, expectedNotice)
      : extractTurnUserSignature(turn).prompt === expectedPrompt

  const prevIds = receipt.previousTurns ? new Set(receipt.previousTurns) : undefined
  if (prevIds) {
    return chat.turns.find(turn => !prevIds.has(turn.id) && matches(turn))
  }

  const historySource = Reflect.get(chat, 'historySource')
  if (historySource === 'raw-transcript') {
    const latest = chat.turns.at(-1)
    if (latest && matches(latest)) return latest
  }
  return undefined
}
