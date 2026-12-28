import { serializeInlineDraftWithQuotes } from './inline-quote-tokens.js'
import { formatQuotedExcerpt } from './message-interactions.js'
import type { Draft } from './session.js'

function isWellFormedUtf16(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0
      if (next < 0xdc00 || next > 0xdfff) return false
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

function sliceWellFormedUtf16(value: string, maxUnits: number): string {
  let end = Math.min(value.length, Math.max(0, maxUnits))
  while (end > 0) {
    const last = value.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) {
      end -= 1
      continue
    }
    break
  }
  return value.slice(0, end)
}

export const MAX_QUOTE_CHIPS = 12
export const MAX_QUOTE_FULL_TEXT_CHARS = 4_000
export const MAX_QUOTE_SNIPPET_CHARS = 96
export const MAX_QUOTE_ROLE_LABEL_CHARS = 80
export const MAX_QUOTE_ORIGIN_CHARS = 256
export const MAX_QUOTE_TURN_ID_CHARS = 256
const MAX_OUTGOING_TEXT_CHARS = 24_000

export type QuoteChip = {
  readonly id: string
  readonly roleLabel: string
  readonly snippet: string
  readonly fullText: string
  readonly turnId?: string
  readonly messageId?: string
  readonly originSummary?: string
}

export type QuoteChipInput = {
  readonly excerpt: string
  readonly roleLabel: string
  readonly originSummary?: string
  readonly turnId?: string
  readonly messageId?: string
  readonly id?: string
}

export type AddQuoteChipResult =
  | {
    readonly ok: true
    readonly quotes: readonly QuoteChip[]
    readonly chip: QuoteChip
    readonly deduplicated: boolean
  }
  | { readonly ok: false; readonly reason: 'empty' | 'limit-count' }

export type OutgoingQuoteComposition =
  | { readonly ok: true; readonly source: Draft }
  | { readonly ok: false; readonly reason: 'too-long' }

export type ParsedSentQuote = {
  readonly roleLabel?: string
  readonly fullText: string
  readonly snippet: string
}

export type SentQuoteSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'quote'; readonly quote: ParsedSentQuote }

export type ParsedSentQuoteEnvelope = {
  readonly quotes: readonly ParsedSentQuote[]
  readonly bodyText: string
}

export type ParsedSentQuoteMessage = {
  readonly quotes: readonly ParsedSentQuote[]
  readonly bodyText: string
  readonly segments: readonly SentQuoteSegment[]
}

export type SentQuoteRenderBlock =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'quotes'; readonly quotes: readonly ParsedSentQuote[] }

function nonEmptyBoundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && isWellFormedUtf16(value)
}

/** Validate a persisted immutable QuoteChip stored inside a session Notebook. */
export function quoteChipIs(value: unknown): value is QuoteChip {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const candidate = value as Partial<QuoteChip>
  return nonEmptyBoundedText(candidate.id, 128)
    && nonEmptyBoundedText(candidate.roleLabel, MAX_QUOTE_ROLE_LABEL_CHARS)
    && nonEmptyBoundedText(candidate.snippet, MAX_QUOTE_SNIPPET_CHARS + 4)
    && nonEmptyBoundedText(candidate.fullText, MAX_QUOTE_FULL_TEXT_CHARS)
    && (candidate.turnId === undefined || nonEmptyBoundedText(candidate.turnId, MAX_QUOTE_TURN_ID_CHARS))
    && (candidate.messageId === undefined || nonEmptyBoundedText(candidate.messageId, MAX_QUOTE_TURN_ID_CHARS))
    && (candidate.originSummary === undefined
      || nonEmptyBoundedText(candidate.originSummary, MAX_QUOTE_ORIGIN_CHARS))
}

/** Collapse multi-line quoted content into a crisp single-line preview snippet for the collapsed chip. */
export function buildQuoteSnippet(fullText: string, maxChars = MAX_QUOTE_SNIPPET_CHARS): string {
  const collapsed = fullText.replace(/\s+/gu, ' ').trim()
  if (!collapsed) return ''
  if (collapsed.length <= maxChars) return collapsed
  return `${sliceWellFormedUtf16(collapsed, Math.max(1, maxChars - 1)).trimEnd()}…`
}

/** Resolve a human-readable source role label from a message/activity role or explicit label. */
export function resolveQuoteRoleLabel(
  input: { readonly role?: string; readonly roleLabel?: string },
  labels: {
    readonly user: string
    readonly assistant: string
    readonly tool: string
    readonly reasoning: string
  },
): string {
  const explicit = input.roleLabel?.replace(/\s+/gu, ' ').trim()
  if (explicit) return sliceWellFormedUtf16(explicit, MAX_QUOTE_ROLE_LABEL_CHARS).trim()
  if (input.role === 'user-message') return labels.user
  if (input.role === 'assistant-message') return labels.assistant
  if (input.role === 'tool') return labels.tool
  if (input.role === 'reasoning') return labels.reasoning
  const fallback = input.role?.replace(/\s+/gu, ' ').trim()
  if (fallback) return sliceWellFormedUtf16(fallback, MAX_QUOTE_ROLE_LABEL_CHARS).trim()
  return labels.assistant
}

/** Normalize and construct an immutable QuoteChip, or undefined if the excerpt is blank. */
export function createQuoteChip(input: QuoteChipInput): QuoteChip | undefined {
  const normalizedExcerpt = input.excerpt.replace(/\r\n/gu, '\n').trim()
  if (!normalizedExcerpt) return undefined
  const fullText = normalizedExcerpt.length > MAX_QUOTE_FULL_TEXT_CHARS
    ? `${sliceWellFormedUtf16(normalizedExcerpt, MAX_QUOTE_FULL_TEXT_CHARS - 1).trimEnd()}…`
    : normalizedExcerpt
  const normalizedRole = input.roleLabel.replace(/\s+/gu, ' ').trim()
  const roleLabel = normalizedRole
    ? sliceWellFormedUtf16(normalizedRole, MAX_QUOTE_ROLE_LABEL_CHARS).trim()
    : 'Quote'
  const normalizedOrigin = input.originSummary?.replace(/\s+/gu, ' ').trim()
  const originSummary = normalizedOrigin
    ? sliceWellFormedUtf16(normalizedOrigin, MAX_QUOTE_ORIGIN_CHARS).trim()
    : undefined
  const normalizedTurnId = input.turnId?.trim()
  const turnId = normalizedTurnId ? sliceWellFormedUtf16(normalizedTurnId, MAX_QUOTE_TURN_ID_CHARS) : undefined
  const normalizedMessageId = input.messageId?.trim()
  const messageId = normalizedMessageId
    ? sliceWellFormedUtf16(normalizedMessageId, MAX_QUOTE_TURN_ID_CHARS)
    : undefined
  const snippet = buildQuoteSnippet(fullText)
  if (!snippet) return undefined
  return {
    id: input.id?.trim() || crypto.randomUUID(),
    roleLabel,
    snippet,
    fullText,
    ...(turnId ? { turnId } : {}),
    ...(messageId ? { messageId } : {}),
    ...(originSummary ? { originSummary } : {}),
  }
}

export function quoteChipIdentityKey(
  chip: Pick<QuoteChip, 'roleLabel' | 'fullText' | 'turnId' | 'messageId' | 'originSummary'>,
): string {
  return JSON.stringify([
    chip.roleLabel,
    chip.originSummary ?? '',
    chip.turnId ?? '',
    chip.messageId ?? '',
    chip.fullText,
  ])
}

export function sameQuoteChip(a: QuoteChip, b: QuoteChip): boolean {
  return a.id === b.id
    && a.roleLabel === b.roleLabel
    && a.snippet === b.snippet
    && a.fullText === b.fullText
    && a.turnId === b.turnId
    && a.messageId === b.messageId
    && a.originSummary === b.originSummary
}

export function sameQuoteChips(a: readonly QuoteChip[], b: readonly QuoteChip[]): boolean {
  return a.length === b.length && a.every((item, idx) => sameQuoteChip(item, b[idx]!))
}

/** Append an immutable quote chip with safe content+source deduplication and bounded count. */
export function addQuoteChip(quotes: readonly QuoteChip[], input: QuoteChipInput): AddQuoteChipResult {
  const chip = createQuoteChip(input)
  if (!chip) return { ok: false, reason: 'empty' }
  const identity = quoteChipIdentityKey(chip)
  const existing = quotes.find(item => quoteChipIdentityKey(item) === identity)
  if (existing) {
    return { ok: true, quotes, chip: existing, deduplicated: true }
  }
  if (quotes.length >= MAX_QUOTE_CHIPS) {
    return { ok: false, reason: 'limit-count' }
  }
  return { ok: true, quotes: [...quotes, chip], chip, deduplicated: false }
}

export function removeQuoteChip(quotes: readonly QuoteChip[], id: string): readonly QuoteChip[] {
  return quotes.filter(item => item.id !== id)
}

export function removeLastQuoteChip(quotes: readonly QuoteChip[]): readonly QuoteChip[] {
  return quotes.length > 0 ? quotes.slice(0, -1) : quotes
}

/**
 * Replace (or clear when `input` is undefined/empty) an immutable context chip keyed by `originSummary`
 * — used by SEP-1865 `ui/update-model-context` so an MCP App updates its single pending context chip cleanly.
 */
export function replaceQuoteChipByOrigin(
  quotes: readonly QuoteChip[],
  originSummary: string,
  input?: Omit<QuoteChipInput, 'originSummary'>,
): AddQuoteChipResult | { readonly ok: true; readonly quotes: readonly QuoteChip[]; readonly cleared: true } {
  const normalizedOrigin = originSummary.replace(/\s+/gu, ' ').trim()
  const withoutExisting = normalizedOrigin
    ? quotes.filter(item => item.originSummary !== normalizedOrigin)
    : quotes
  if (!input || !input.excerpt.trim()) {
    return { ok: true, quotes: withoutExisting, cleared: true }
  }
  return addQuoteChip(withoutExisting, {
    ...input,
    ...(normalizedOrigin ? { originSummary: normalizedOrigin } : {}),
  })
}

/**
 * Determine whether Backspace in the composer input should remove the last collapsed quote chip:
 * only when the input is empty, the caret is at offset 0 with no selection, no modifiers are held,
 * IME composition is inactive, and at least one quote chip is attached.
 */
export function shouldRemoveLastQuoteOnBackspace(input: {
  readonly key: string
  readonly draftText: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly quoteCount: number
  readonly altKey?: boolean
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly shiftKey?: boolean
  readonly isComposing?: boolean
}): boolean {
  if (input.key !== 'Backspace') return false
  if (input.altKey || input.ctrlKey || input.metaKey || input.shiftKey || input.isComposing) return false
  if (input.quoteCount <= 0) return false
  if (input.draftText.length !== 0) return false
  return input.selectionStart === 0 && input.selectionEnd === 0
}

/** Serialize one immutable quote chip into clean Markdown blockquote syntax at submit time. */
export function formatQuoteChipForSend(chip: QuoteChip): string {
  return formatQuotedExcerpt(chip.fullText, {
    speakerLabel: chip.roleLabel,
    originSummary: chip.originSummary,
  })
}

export function serializeQuoteChips(quotes: readonly QuoteChip[]): string {
  return quotes.map(formatQuoteChipForSend).filter(Boolean).join('\n\n')
}

/**
 * Compose an outgoing submit/steer draft by serializing inline quote tokens at their exact
 * before/after document positions (and prepending any untokenized context chips) without mutating
 * the composer editor's draft object.
 */
export function composeOutgoingDraftWithQuotes(input: {
  readonly draft: Draft
  readonly quotes: readonly QuoteChip[]
}): OutgoingQuoteComposition {
  const { draft, quotes } = input
  if (quotes.length === 0) return { ok: true, source: draft }
  const combined = serializeInlineDraftWithQuotes(draft.text, quotes)
  if (combined.length > MAX_OUTGOING_TEXT_CHARS) {
    return { ok: false, reason: 'too-long' }
  }
  return {
    ok: true,
    source: {
      ...draft,
      text: combined,
    },
  }
}

function trimEdgeBlankLines(lines: readonly string[]): string {
  let start = 0
  let end = lines.length
  while (start < end && lines[start]!.trim() === '') start += 1
  while (end > start && lines[end - 1]!.trim() === '') end -= 1
  return lines.slice(start, end).join('\n')
}

/**
 * Parse serialized `> [Label]\n> ...` quote blocks anywhere inside a sent user message
 * (leading, inline between text before/after, or trailing), preserving exact user text order
 * while ignoring fenced code blocks and standard non-labeled Markdown blockquotes.
 */
export function parseSentQuoteMessage(rawText: string): ParsedSentQuoteMessage {
  const normalized = rawText.replace(/\r\n/gu, '\n')
  const lines = normalized.split('\n')
  const quotes: ParsedSentQuote[] = []
  const segments: SentQuoteSegment[] = []
  const textParts: string[] = []
  let textBuffer: string[] = []
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  let cursor = 0

  const flushText = () => {
    const trimmed = trimEdgeBlankLines(textBuffer)
    textBuffer = []
    if (trimmed) {
      textParts.push(trimmed)
      segments.push({ kind: 'text', text: trimmed })
    }
  }

  while (cursor < lines.length) {
    const line = lines[cursor]!
    const trimmed = line.replace(/^[ ]{0,3}/u, '')
    if (fenceChar !== null) {
      textBuffer.push(line)
      const closeRe = fenceChar === '`'
        ? new RegExp(`^\`{${fenceLen},}[ \\t]*$`, 'u')
        : new RegExp(`^~{${fenceLen},}[ \\t]*$`, 'u')
      if (closeRe.test(trimmed)) {
        fenceChar = null
        fenceLen = 0
      }
      cursor += 1
      continue
    }

    const fenceOpen = /^(`{3,}|~{3,})([^\n]*)$/u.exec(trimmed)
    if (fenceOpen) {
      const marker = fenceOpen[1]!
      const info = fenceOpen[2] ?? ''
      if (marker[0] === '~' || !info.includes('`')) {
        fenceChar = marker[0] as '`' | '~'
        fenceLen = marker.length
        textBuffer.push(line)
        cursor += 1
        continue
      }
    }

    const headerMatch = /^>\s*\[([^\]]+)\]\s*$/u.exec(line)
    if (headerMatch) {
      const roleLabel = headerMatch[1]!.trim()
      let next = cursor + 1
      const bodyLines: string[] = []
      while (next < lines.length && lines[next]!.startsWith('>')) {
        const bodyLine = lines[next]!
        bodyLines.push(bodyLine.startsWith('> ') ? bodyLine.slice(2) : bodyLine.slice(1))
        next += 1
      }
      const fullText = bodyLines.join('\n').trim()
      if (roleLabel && fullText) {
        flushText()
        const quote: ParsedSentQuote = {
          roleLabel,
          fullText,
          snippet: buildQuoteSnippet(fullText),
        }
        quotes.push(quote)
        segments.push({ kind: 'quote', quote })
        cursor = next
        continue
      }
    }

    textBuffer.push(line)
    cursor += 1
  }

  if (quotes.length === 0) {
    return {
      quotes: [],
      bodyText: normalized,
      segments: normalized ? [{ kind: 'text', text: normalized }] : [],
    }
  }
  flushText()
  return {
    quotes,
    bodyText: textParts.join('\n\n'),
    segments,
  }
}

/**
 * Parse serialized `> [Label]\n> ...` quote envelopes produced by `serializeQuoteChips` or
 * `serializeInlineDraftWithQuotes` from a sent user message.
 */
export function parseSentQuoteEnvelope(rawText: string): ParsedSentQuoteEnvelope {
  const parsed = parseSentQuoteMessage(rawText)
  return {
    quotes: parsed.quotes,
    bodyText: parsed.bodyText,
  }
}

/**
 * Coalesce adjacent `quote` segments from `parseSentQuoteMessage` into shared quote-chip groups
 * while preserving exact interleaved ordering between text and quote blocks.
 */
export function groupSentQuoteSegments(segments: readonly SentQuoteSegment[]): readonly SentQuoteRenderBlock[] {
  const blocks: SentQuoteRenderBlock[] = []
  let pendingQuotes: ParsedSentQuote[] = []

  const flushQuotes = () => {
    if (pendingQuotes.length === 0) return
    blocks.push({ kind: 'quotes', quotes: pendingQuotes })
    pendingQuotes = []
  }

  for (const segment of segments) {
    if (segment.kind === 'quote') {
      pendingQuotes.push(segment.quote)
    } else {
      flushQuotes()
      blocks.push(segment)
    }
  }
  flushQuotes()
  return blocks
}
