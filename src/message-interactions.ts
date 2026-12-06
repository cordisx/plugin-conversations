import type { CordisXSessionProjection, CordisXTurnProjection } from 'cordisx/contracts'
import { parseHistoryActivity, parseUserAttachmentSummary } from './history-activity.js'
import { caption, type Field, parseMessage } from './prefix.js'
import type { Ref } from './session.js'

const ORIGIN_FIELDS: Field[] = ['source', 'sender', 'chat']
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
}

export type SessionTimelineEntry = {
  readonly turnId: string
  readonly index: number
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
  const parsed = parseMessage(rawText ?? '')
  const metadata = parsed.metadata
  const literal = !metadata && parsed.raw.startsWith('@cordisx/message/')
  const body = (literal ? parsed.raw : parsed.body).replace(/\r\n/gu, '\n')
  const originSummary = metadata ? caption(metadata, ORIGIN_FIELDS) || undefined : undefined
  return {
    body,
    literal,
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

/** Locate exact selection offsets within canonical message text when unambiguously matchable. */
export function locateSelectionOffsets(
  body: string,
  excerpt: string,
): { readonly startOffset: number; readonly endOffset: number } | undefined {
  const normalizedBody = body.replace(/\r\n/gu, '\n')
  const normalizedExcerpt = excerpt.replace(/\r\n/gu, '\n').trim()
  if (!normalizedExcerpt) return undefined
  const first = normalizedBody.indexOf(normalizedExcerpt)
  if (first < 0) return undefined
  const second = normalizedBody.indexOf(normalizedExcerpt, first + 1)
  if (second >= 0) return undefined
  return { startOffset: first, endOffset: first + normalizedExcerpt.length }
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
    ? `${cleanExcerpt.slice(0, MAX_EXCERPT_CHARS - 1)}…`
    : cleanExcerpt
  const rangeText = target.startOffset !== undefined && target.endOffset !== undefined
    ? ` [${target.startOffset}..${target.endOffset}]`
    : ''
  const lines = [
    `${labels.sessionLabel}: ${target.sessionRef.providerId} / ${target.sessionRef.remoteSessionId}`,
    `${labels.messageLabel}: ${labels.roleLabel} (${target.turnId} / ${target.itemId}${rangeText})`,
    ...(target.originSummary ? [`${labels.originLabel}: ${target.originSummary}`] : []),
    `${labels.excerptLabel}:`,
    ...boundedExcerpt.split('\n').map(line => (line ? `> ${line}` : '>')),
  ]
  const cleanComment = comment.replace(/\r\n/gu, '\n').trim()
  const full = cleanComment ? `${lines.join('\n')}\n\n${cleanComment}` : lines.join('\n')
  return full.length <= MAX_NOTE_CHARS ? full : full.slice(0, MAX_NOTE_CHARS)
}

function summarizeSnippet(raw: string, max = MAX_TIMELINE_SNIPPET): string {
  const singleLine = raw.replace(/\s+/gu, ' ').trim()
  if (!singleLine) return ''
  return singleLine.length > max ? `${singleLine.slice(0, max - 1)}…` : singleLine
}

/** Build meaningful navigable timeline milestones for the active session (omits empty/noise turns). */
export function buildSessionTimeline(chat: CordisXSessionProjection | undefined): readonly SessionTimelineEntry[] {
  if (!chat || chat.turns.length === 0) return []
  const entries: SessionTimelineEntry[] = []
  chat.turns.forEach((turn, idx) => {
    const userItem = turn.items.find(
      item =>
        item.kind === 'user-message' && (Boolean(item.text?.trim()) || parseUserAttachmentSummary(item) !== undefined),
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
      const { body } = extractMessageCopyBody(userItem.text)
      const imageCount = parseUserAttachmentSummary(userItem)?.images
      entries.push({
        turnId: turn.id,
        index: idx + 1,
        state: turn.state,
        labelKind: 'user',
        snippet: summarizeSnippet(body),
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
