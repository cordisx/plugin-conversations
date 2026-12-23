import type { CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { parseCodexStructuredUserMessage, stripInlineCodexImageTags } from './codex-structured-comments.js'
import { parseHistoryActivity, parseUserAttachmentSummary } from './history-activity.js'
import { formatEnvelopeOriginSummary, isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import type { Ref } from './session.js'

const MAX_QUOTE_CHARS = 4_000
const MAX_DRAFT_CHARS = 24_000
const MAX_NOTE_CHARS = 4_000
const MAX_EXCERPT_CHARS = 800
const MAX_TIMELINE_SNIPPET = 120
const MAX_TIMELINE_REPLY = 240

export type MessageCommentTarget = {
  readonly sessionRef: Ref
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly excerpt: string
  readonly originSummary?: string
  readonly startOffset?: number
  readonly endOffset?: number
  readonly occurrenceIndex?: number
  readonly occurrenceCount?: number
  readonly occurrenceContext?: string
}

export type SelectionRangeContext = {
  readonly beforeText: string
  readonly afterText: string
}

export type ResolvedSelectionAnchor = {
  readonly startOffset?: number
  readonly endOffset?: number
  readonly occurrenceIndex?: number
  readonly occurrenceCount?: number
  readonly occurrenceContext?: string
}

export type SessionTimelineEntry = {
  readonly turnId: string
  readonly index: number
  readonly totalTurns?: number
  readonly loaded?: boolean
  readonly timestamp?: string
  readonly cursor?: string
  readonly state: CordisXTurnProjection['state']
  readonly labelKind: 'user' | 'assistant' | 'tool' | 'compaction' | 'error' | 'unknown'
  readonly snippet: string
  readonly replySnippet?: string
  readonly imageCount?: number
  readonly hasToolActivity: boolean
  readonly hasUnknownActivity: boolean
}

export function extractMessageCopyBody(rawText: string | undefined): {
  readonly body: string
  readonly literal: boolean
  readonly originSummary?: string
} {
  const parsed = parseMessageEnvelope(rawText ?? '')
  if (parsed.version === 'plain') {
    const literal = parsed.malformed === true
    return {
      body: parsed.raw.replace(/\r\n/gu, '\n'),
      literal,
    }
  }
  const originSummary = formatEnvelopeOriginSummary(parsed)
  if (isSystemNoticeEnvelope(parsed)) {
    return {
      body: '',
      literal: false,
      ...(originSummary ? { originSummary } : {}),
    }
  }
  return {
    body: parsed.body.replace(/\r\n/gu, '\n'),
    literal: false,
    ...(originSummary ? { originSummary } : {}),
  }
}

/** Extract fenced code block contents directly from Markdown source without piercing Host DOM. */
export function extractFencedCodeBlocks(source: string): readonly string[] {
  if (!source) return []
  const lines = source.replace(/\r\n/gu, '\n').split('\n')
  const blocks: string[] = []
  let openChar: '`' | '~' | null = null
  let openLen = 0
  let buffer: string[] = []

  for (const line of lines) {
    const trimmed = line.replace(/^[ ]{0,3}/u, '')
    if (openChar === null) {
      const openMatch = /^(`{3,}|~{3,})([^\n]*)$/u.exec(trimmed)
      if (openMatch) {
        const marker = openMatch[1]!
        const info = openMatch[2] ?? ''
        if (marker[0] === '~' || !info.includes('`')) {
          openChar = marker[0] as '`' | '~'
          openLen = marker.length
          buffer = []
        }
      }
    } else {
      const closeRe = openChar === '`'
        ? new RegExp(`^\`{${openLen},}[ \\t]*$`, 'u')
        : new RegExp(`^~{${openLen},}[ \\t]*$`, 'u')
      if (closeRe.test(trimmed)) {
        const code = buffer.join('\n')
        if (code.trim().length > 0) blocks.push(code)
        openChar = null
        openLen = 0
        buffer = []
      } else {
        buffer.push(line)
      }
    }
  }
  return blocks
}

export function formatQuotedExcerpt(
  excerpt: string,
  options?: { readonly speakerLabel?: string; readonly originSummary?: string },
): string {
  const normalized = excerpt.replace(/\r\n/gu, '\n').trim()
  if (!normalized) return ''
  const bounded = normalized.length > MAX_QUOTE_CHARS
    ? `${normalized.slice(0, MAX_QUOTE_CHARS - 1)}…`
    : normalized
  const headerParts = [options?.speakerLabel, options?.originSummary].filter(Boolean)
  const quotedBody = bounded.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n')
  return headerParts.length > 0 ? `> [${headerParts.join(' · ')}]\n${quotedBody}` : quotedBody
}

/** Append a quoted excerpt to the composer draft without overwriting existing unsent user text. */
export function appendQuoteToDraft(currentText: string, quoted: string): string {
  if (!quoted.trim()) return currentText
  const next = currentText.trim().length === 0
    ? `${quoted}\n\n`
    : `${currentText.replace(/\s+$/u, '')}\n\n${quoted}\n\n`
  return next.length <= MAX_DRAFT_CHARS ? next : next.slice(0, MAX_DRAFT_CHARS)
}

function findAllMatchIndices(haystack: string, needle: string): number[] {
  const matches: number[] = []
  let from = 0
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from)
    if (idx < 0) break
    matches.push(idx)
    from = idx + 1
  }
  return matches
}

function commonSuffixLength(a: string, b: string, cap: number): number {
  const max = Math.min(a.length, b.length, cap)
  let len = 0
  while (len < max && a.charCodeAt(a.length - 1 - len) === b.charCodeAt(b.length - 1 - len)) {
    len += 1
  }
  return len
}

function commonPrefixLength(a: string, b: string, cap: number): number {
  const max = Math.min(a.length, b.length, cap)
  let len = 0
  while (len < max && a.charCodeAt(len) === b.charCodeAt(len)) {
    len += 1
  }
  return len
}

function countNonWhitespace(value: string): number {
  let count = 0
  for (let i = 0; i < value.length; i += 1) {
    if (!/\s/u.test(value[i]!)) count += 1
  }
  return count
}

function sliceHeadWellFormed(value: string, maxUnits: number): string {
  let end = Math.min(value.length, maxUnits)
  while (end > 0) {
    const code = value.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) {
      end -= 1
      continue
    }
    break
  }
  return value.slice(0, end)
}

function sliceTailWellFormed(value: string, maxUnits: number): string {
  let start = Math.max(0, value.length - maxUnits)
  while (start < value.length) {
    const code = value.charCodeAt(start)
    if (code >= 0xdc00 && code <= 0xdfff) {
      start += 1
      continue
    }
    break
  }
  return value.slice(start)
}

function buildOccurrenceContext(beforeText: string, afterText: string): string | undefined {
  const beforeFlat = beforeText.replace(/\s+/gu, ' ')
  const afterFlat = afterText.replace(/\s+/gu, ' ')
  const beforeTrimmed = beforeFlat.trimStart()
  const afterTrimmed = afterFlat.trimEnd()
  if (!beforeTrimmed && !afterTrimmed) return undefined
  const beforeSlice = beforeTrimmed.length > 24
    ? `…${sliceTailWellFormed(beforeTrimmed, 24).trimStart()}`
    : beforeTrimmed
  const afterSlice = afterTrimmed.length > 24
    ? `${sliceHeadWellFormed(afterTrimmed, 24).trimEnd()}…`
    : afterTrimmed
  return `${beforeSlice}[…]${afterSlice}`.trim()
}

/**
 * Resolve a selection back to canonical message source offsets when provable from surrounding DOM Range context.
 * When rendered Markdown prevents unambiguous source mapping, returns an honest occurrence clue without fabricating
 * source coordinates from rendered offsets.
 */
export function resolveSelectionAnchor(
  body: string,
  excerpt: string,
  context?: SelectionRangeContext,
): ResolvedSelectionAnchor | undefined {
  const normalizedBody = body.replace(/\r\n/gu, '\n')
  const normalizedExcerpt = excerpt.replace(/\r\n/gu, '\n').trim()
  if (!normalizedExcerpt) return undefined

  const sourceMatches = findAllMatchIndices(normalizedBody, normalizedExcerpt)
  let occurrenceIndex: number | undefined
  let occurrenceCount: number | undefined
  let occurrenceContext: string | undefined
  let normBefore = ''
  let normAfter = ''
  let renderedFull = ''

  if (context !== undefined) {
    normBefore = context.beforeText.replace(/\r\n/gu, '\n')
    normAfter = context.afterText.replace(/\r\n/gu, '\n')
    renderedFull = normBefore + normalizedExcerpt + normAfter
    const renderedMatches = findAllMatchIndices(renderedFull, normalizedExcerpt)
    const renderedOrdinal = renderedMatches.indexOf(normBefore.length)
    if (renderedOrdinal >= 0) {
      occurrenceIndex = renderedOrdinal + 1
      occurrenceCount = renderedMatches.length
    }
    occurrenceContext = buildOccurrenceContext(normBefore, normAfter)
  }

  const repeatedMeta = occurrenceIndex !== undefined && occurrenceCount !== undefined && occurrenceCount > 1
    ? { occurrenceIndex, occurrenceCount }
    : undefined

  if (sourceMatches.length === 1) {
    if (occurrenceCount === undefined || occurrenceCount === 1) {
      return { startOffset: sourceMatches[0]!, endOffset: sourceMatches[0]! + normalizedExcerpt.length }
    }
    return {
      ...repeatedMeta,
      ...(occurrenceContext ? { occurrenceContext } : {}),
    }
  }

  if (context === undefined) return undefined

  if (sourceMatches.length > 1) {
    if (renderedFull === normalizedBody && sourceMatches.includes(normBefore.length)) {
      return {
        startOffset: normBefore.length,
        endOffset: normBefore.length + normalizedExcerpt.length,
        ...repeatedMeta,
      }
    }

    const bTrimCtx = normBefore.trimEnd()
    const aTrimCtx = normAfter.trimStart()
    const ranked = sourceMatches.map((pos, sourceIndex) => {
      const bTrimSrc = normalizedBody.slice(0, pos).trimEnd()
      const aTrimSrc = normalizedBody.slice(pos + normalizedExcerpt.length).trimStart()
      const bMatch = commonSuffixLength(bTrimSrc, bTrimCtx, 128)
      const aMatch = commonPrefixLength(aTrimSrc, aTrimCtx, 128)
      const bNonWs = countNonWhitespace(bTrimCtx.slice(bTrimCtx.length - bMatch))
      const aNonWs = countNonWhitespace(aTrimCtx.slice(0, aMatch))
      const bExactStart = bTrimCtx.length === 0 && bTrimSrc.length === 0
      const aExactEnd = aTrimCtx.length === 0 && aTrimSrc.length === 0
      const score = bNonWs + aNonWs + (bExactStart ? 4 : 0) + (aExactEnd ? 4 : 0)
      const hasMeaningfulEvidence = bNonWs >= 2 || aNonWs >= 2 || bExactStart || aExactEnd
        || (bMatch > 0 && bMatch === bTrimCtx.length && bTrimCtx.length > 0)
        || (aMatch > 0 && aMatch === aTrimCtx.length && aTrimCtx.length > 0)
      return { pos, sourceIndex, bNonWs, aNonWs, bExactStart, aExactEnd, score, hasMeaningfulEvidence }
    }).sort((left, right) => right.score - left.score)

    const best = ranked[0]!
    const runnerUp = ranked[1]!
    const sameCardinality = occurrenceCount !== undefined && sourceMatches.length === occurrenceCount
    const provenByContext = best.hasMeaningfulEvidence && best.score > runnerUp.score && (
      sameCardinality && occurrenceIndex !== undefined
        ? best.sourceIndex + 1 === occurrenceIndex
        : (best.bNonWs >= 1 || best.bExactStart)
          && (best.aNonWs >= 1 || best.aExactEnd)
          && best.bNonWs + best.aNonWs >= 2
          && best.bNonWs >= runnerUp.bNonWs
          && best.aNonWs >= runnerUp.aNonWs
    )

    if (provenByContext) {
      return {
        startOffset: best.pos,
        endOffset: best.pos + normalizedExcerpt.length,
        ...repeatedMeta,
      }
    }
  }

  if (repeatedMeta || occurrenceContext) {
    return {
      ...repeatedMeta,
      ...(occurrenceContext ? { occurrenceContext } : {}),
    }
  }
  return undefined
}

/** Locate exact selection offsets within canonical message text when unambiguously provable. */
export function locateSelectionOffsets(
  body: string,
  excerpt: string,
  context?: SelectionRangeContext,
): { readonly startOffset: number; readonly endOffset: number } | undefined {
  const resolved = resolveSelectionAnchor(body, excerpt, context)
  if (resolved?.startOffset === undefined || resolved.endOffset === undefined) return undefined
  return { startOffset: resolved.startOffset, endOffset: resolved.endOffset }
}

/**
 * Format a verifiable selection-anchored comment into `draft.note` text while keeping
 * session identity, message identity, provenance (display only), exact excerpt, and comment bounded.
 */
export function buildCommentNoteText(
  target: MessageCommentTarget,
  comment: string,
  labels: {
    readonly sessionLabel: string
    readonly messageLabel: string
    readonly originLabel: string
    readonly excerptLabel: string
    readonly roleLabel: string
  },
): string {
  const cleanExcerpt = target.excerpt.replace(/\r\n/gu, '\n').trim()
  const boundedExcerpt = cleanExcerpt.length > MAX_EXCERPT_CHARS
    ? `${sliceHeadWellFormed(cleanExcerpt, MAX_EXCERPT_CHARS - 1).trimEnd()}…`
    : cleanExcerpt
  const locationParts: string[] = []
  if (target.startOffset !== undefined && target.endOffset !== undefined) {
    locationParts.push(`[${target.startOffset}..${target.endOffset}]`)
  } else {
    if (target.occurrenceIndex !== undefined && target.occurrenceCount !== undefined) {
      locationParts.push(`#${target.occurrenceIndex}/${target.occurrenceCount}`)
    }
    if (target.occurrenceContext) locationParts.push(target.occurrenceContext)
  }
  const rangeText = locationParts.length > 0 ? ` ${locationParts.join(' · ')}` : ''
  const lines = [
    `${labels.sessionLabel}: ${target.sessionRef.providerId} / ${target.sessionRef.remoteSessionId}`,
    `${labels.messageLabel}: ${labels.roleLabel} (${target.turnId} / ${target.itemId}${rangeText})`,
    ...(target.originSummary ? [`${labels.originLabel}: ${target.originSummary}`] : []),
    `${labels.excerptLabel}:`,
    ...boundedExcerpt.split('\n').map(line => (line ? `> ${line}` : '>')),
  ]
  const cleanComment = comment.replace(/\r\n/gu, '\n').trim()
  const full = cleanComment ? `${lines.join('\n')}\n\n${cleanComment}` : lines.join('\n')
  return full.length <= MAX_NOTE_CHARS ? full : sliceHeadWellFormed(full, MAX_NOTE_CHARS)
}

function summarizeSnippet(raw: string, max = MAX_TIMELINE_SNIPPET): string {
  const singleLine = raw.replace(/\s+/gu, ' ').trim()
  if (!singleLine) return ''
  return singleLine.length > max ? `${sliceHeadWellFormed(singleLine, max - 1).trimEnd()}…` : singleLine
}

/** Build meaningful navigable timeline milestones for the active session (omits empty/noise turns). */
export function buildSessionTimeline(chat: CordisXSessionProjection | undefined): readonly SessionTimelineEntry[] {
  if (!chat || chat.turns.length === 0) return []
  const entries: SessionTimelineEntry[] = []
  chat.turns.forEach((turn, idx) => {
    const userItem = turn.items.find(
      item =>
        item.kind === 'user-message'
        && !isSystemNoticeEnvelope(parseMessageEnvelope(item.text ?? ''))
        && (Boolean(extractMessageCopyBody(item.text).body.trim()) || parseUserAttachmentSummary(item) !== undefined),
    )
    const assistantItem = turn.items.findLast(
      item => item.kind === 'assistant-message' && Boolean(extractMessageCopyBody(item.text).body.trim()),
    )
    const replySnippet = assistantItem
      ? summarizeSnippet(extractMessageCopyBody(assistantItem.text).body, MAX_TIMELINE_REPLY)
      : ''
    const parsedActivities = turn.items.map(item => ({ item, activity: parseHistoryActivity(item) }))
    const hasToolActivity = parsedActivities.some(
      ({ item, activity }) => activity?.kind === 'tool' || (!activity && item.kind === 'tool'),
    )
    const hasStructuredNonTool = parsedActivities.some(
      ({ activity }) => activity?.kind === 'compaction' || activity?.kind === 'error',
    )
    const hasUnknownActivity = parsedActivities.some(
      ({ item, activity }) => activity?.state === 'unknown' || (!activity && item.kind === 'unknown'),
    )
    if (
      !userItem && !assistantItem && !hasToolActivity && !hasStructuredNonTool && !hasUnknownActivity
      && turn.state === 'completed'
    ) {
      return
    }
    if (userItem) {
      const { body: rawUserBody, literal } = extractMessageCopyBody(userItem.text)
      const strippedUser = !literal ? stripInlineCodexImageTags(rawUserBody) : { text: rawUserBody, imageCount: 0 }
      const body = strippedUser.text
      const structured = !literal ? parseCodexStructuredUserMessage(rawUserBody) : undefined
      const snippetSource = structured
        ? (structured.requestText || structured.comments.map(comment => comment.text).join(' · ') || body)
        : body
      const mergedImages = Math.max(parseUserAttachmentSummary(userItem)?.images ?? 0, strippedUser.imageCount)
      const imageCount = mergedImages > 0 ? mergedImages : undefined
      entries.push({
        turnId: turn.id,
        index: idx + 1,
        state: turn.state,
        labelKind: 'user',
        snippet: summarizeSnippet(snippetSource),
        ...(replySnippet ? { replySnippet } : {}),
        ...(imageCount ? { imageCount } : {}),
        hasToolActivity,
        hasUnknownActivity,
      })
      return
    }
    if (assistantItem) {
      const { body } = extractMessageCopyBody(assistantItem.text)
      entries.push({
        turnId: turn.id,
        index: idx + 1,
        state: turn.state,
        labelKind: 'assistant',
        snippet: summarizeSnippet(body),
        ...(replySnippet ? { replySnippet } : {}),
        hasToolActivity,
        hasUnknownActivity,
      })
      return
    }
    const primaryActivity = parsedActivities.find(({ activity }) => activity !== undefined)
    if (primaryActivity?.activity) {
      const snippetSource = primaryActivity.activity.name ?? primaryActivity.item.text ?? ''
      entries.push({
        turnId: turn.id,
        index: idx + 1,
        state: turn.state,
        labelKind: primaryActivity.activity.kind,
        snippet: summarizeSnippet(snippetSource),
        hasToolActivity,
        hasUnknownActivity,
      })
      return
    }
    const toolItem = turn.items.find(item => item.kind === 'tool')
    entries.push({
      turnId: turn.id,
      index: idx + 1,
      state: turn.state,
      labelKind: toolItem ? 'tool' : 'unknown',
      snippet: toolItem?.text ? summarizeSnippet(toolItem.text) : '',
      hasToolActivity,
      hasUnknownActivity,
    })
  })
  return entries
}

/** Extract chronological non-empty user message bodies for composer ArrowUp recall. */
export function extractUserMessageHistory(chat: CordisXSessionProjection | undefined): readonly string[] {
  if (!chat) return []
  const history: string[] = []
  for (const turn of chat.turns) {
    for (const item of turn.items) {
      if (item.kind !== 'user-message' || !item.text) continue
      const { body } = extractMessageCopyBody(item.text)
      if (body.trim().length > 0) history.push(body)
    }
  }
  return history
}
