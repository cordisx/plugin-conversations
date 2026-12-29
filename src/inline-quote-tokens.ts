import { formatQuotedExcerpt } from './message-interactions.js'
import type { QuoteChip } from './quote-attachment.js'

/** Exact shared public contract for Shikitor-backed inline replacements in `cordisx/ui` `MarkdownEditor`. */
export interface MarkdownEditorInlineReplacement {
  readonly id?: string
  readonly start: number
  readonly end: number
  readonly label: string
  readonly prefix?: string
  readonly title?: string
  readonly tone?: 'neutral' | 'accent' | 'quote'
  readonly interaction?: 'atomic' | 'mapped'
  readonly inlineSize?: string
  readonly blockSize?: string
  readonly removable?: boolean
}

export interface MarkdownEditorInlineReplacementRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface MarkdownEditorInlineReplacementProps {
  readonly inlineReplacements?: readonly MarkdownEditorInlineReplacement[]
  readonly onInlineReplacementHover?: (
    id: string | undefined,
    rect?: MarkdownEditorInlineReplacementRect,
  ) => void
  readonly onInlineReplacementClick?: (
    id: string,
    rect?: MarkdownEditorInlineReplacementRect,
  ) => void
  readonly onInlineReplacementRemove?: (id: string) => void
}

export const INLINE_QUOTE_LABEL_MAX_CHARS = 22
export const SENT_QUOTE_DISPLAY_MAX_COLUMNS = 34
export const MAX_INLINE_QUOTE_UNDO_CACHE = 32
const DEFAULT_MAX_INLINE_QUOTES = 12

const INLINE_QUOTE_TOKEN_RE = /\[\[quote:([A-Za-z0-9_.:-]{1,128})\]\]/gu
const MCP_APP_ORIGIN_PREFIX = 'mcp-app:'

export interface InlineQuoteTokenMatch {
  readonly id: string
  readonly start: number
  readonly end: number
  readonly token: string
  readonly chip: QuoteChip
}

export interface InlineQuoteInsertResult {
  readonly text: string
  readonly caret: number
}

export interface InlineQuoteRemoveResult {
  readonly text: string
  readonly caret: number
  readonly removed: boolean
}

export interface InlineQuoteSyncResult {
  readonly quotes: readonly QuoteChip[]
  readonly changed: boolean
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

function sameChip(a: QuoteChip, b: QuoteChip): boolean {
  return a.id === b.id
    && a.roleLabel === b.roleLabel
    && a.snippet === b.snippet
    && a.fullText === b.fullText
    && a.turnId === b.turnId
    && a.messageId === b.messageId
    && a.originSummary === b.originSummary
}

/** Identify SEP-1865 MCP App `ui/update-model-context` context chips, which remain separate from inline user quotes. */
export function isMcpAppContextChip(chip: Pick<QuoteChip, 'originSummary'>): boolean {
  return Boolean(chip.originSummary?.startsWith(MCP_APP_ORIGIN_PREFIX))
}

/** Format a compact, collision-free inline quote token for a given quote ID. */
export function formatInlineQuoteToken(id: string): string {
  return `[[quote:${id}]]`
}

const WIDE_CHAR_RE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/u

function charVisualColumns(char: string): number {
  const codePoint = char.codePointAt(0)
  if (codePoint !== undefined && codePoint > 0xffff) return 2
  return WIDE_CHAR_RE.test(char) ? 2 : 1
}

/** Build a concise single-line pill label from quoted text without splitting UTF-16 surrogate pairs. */
export function buildInlineQuoteLabel(
  fullText: string,
  maxChars = INLINE_QUOTE_LABEL_MAX_CHARS,
): string {
  const collapsed = fullText.replace(/\s+/gu, ' ').trim()
  if (!collapsed) return ''
  if (collapsed.length <= maxChars) return collapsed
  return `${sliceWellFormedUtf16(collapsed, Math.max(1, maxChars - 1)).trimEnd()}…`
}

/**
 * Truncate sent-quote pill text by visual columns (CJK / full-width / emoji = 2, ASCII = 1)
 * so wide Chinese labels end cleanly right after `…` with zero dead trailing gap inside hover highlights.
 */
export function buildSentQuoteDisplayLabel(
  fullText: string,
  maxVisualColumns = SENT_QUOTE_DISPLAY_MAX_COLUMNS,
): string {
  const collapsed = fullText.replace(/\s+/gu, ' ').trim()
  if (!collapsed) return ''
  const chars = [...collapsed]
  let totalColumns = 0
  for (const char of chars) totalColumns += charVisualColumns(char)
  if (totalColumns <= maxVisualColumns) return collapsed
  const budget = Math.max(2, maxVisualColumns - 2)
  let used = 0
  let out = ''
  for (const char of chars) {
    const width = charVisualColumns(char)
    if (used + width > budget) break
    out += char
    used += width
  }
  return `${out.trimEnd()}…`
}

/** Build an informative hover tooltip combining role, optional origin, and snippet. */
export function buildInlineQuoteTitle(chip: QuoteChip): string {
  const source = chip.originSummary ? `${chip.roleLabel} · ${chip.originSummary}` : chip.roleLabel
  return `${source}: ${chip.snippet}`
}

/** Collect all inline quote token IDs appearing in `text` (in left-to-right document order). */
export function extractInlineQuoteTokenIds(text: string): readonly string[] {
  if (!text || !text.includes('[[quote:')) return []
  const ids: string[] = []
  INLINE_QUOTE_TOKEN_RE.lastIndex = 0
  let match = INLINE_QUOTE_TOKEN_RE.exec(text)
  while (match) {
    const id = match[1]
    if (id) ids.push(id)
    match = INLINE_QUOTE_TOKEN_RE.exec(text)
  }
  return ids
}

/** Locate all live inline quote tokens in `text` that resolve to known `quotes`. */
export function findInlineQuoteTokens(
  text: string,
  quotes: readonly QuoteChip[],
): readonly InlineQuoteTokenMatch[] {
  if (!text || quotes.length === 0 || !text.includes('[[quote:')) return []
  const byId = new Map<string, QuoteChip>()
  for (const chip of quotes) byId.set(chip.id, chip)
  const matches: InlineQuoteTokenMatch[] = []
  INLINE_QUOTE_TOKEN_RE.lastIndex = 0
  let match = INLINE_QUOTE_TOKEN_RE.exec(text)
  while (match) {
    const id = match[1]
    const chip = id ? byId.get(id) : undefined
    if (id && chip) {
      matches.push({
        id,
        start: match.index,
        end: match.index + match[0].length,
        token: match[0],
        chip,
      })
    }
    match = INLINE_QUOTE_TOKEN_RE.exec(text)
  }
  return matches
}

/**
 * Compute Shikitor `MarkdownEditorInlineReplacement[]` directly from `(draftText, quotes)`.
 * Every live token becomes an atomic inline pill (`interaction: 'atomic'`, `tone: 'quote'`, `removable: false`
 * so users delete quotes cleanly in one Backspace/Delete keypress with zero inline `×` clutter).
 */
export function buildQuoteInlineReplacements(
  draftText: string,
  quotes: readonly QuoteChip[],
): readonly MarkdownEditorInlineReplacement[] {
  const matches = findInlineQuoteTokens(draftText, quotes)
  if (matches.length === 0) return []
  return matches.map(match => ({
    id: match.chip.id,
    start: match.start,
    end: match.end,
    prefix: '❝',
    label: buildInlineQuoteLabel(match.chip.fullText),
    title: buildInlineQuoteTitle(match.chip),
    tone: 'quote',
    interaction: 'atomic',
    removable: false,
  }))
}

/**
 * Insert one or more inline quote tokens at the current editor selection/caret with smart
 * single-space separation from adjacent non-whitespace text or pills, placing the caret
 * immediately AFTER the inserted token(s).
 */
export function insertInlineQuoteTokens(
  text: string,
  selection: { readonly start: number; readonly end: number },
  ids: readonly string[],
): InlineQuoteInsertResult {
  const validIds = ids.map(id => id.trim()).filter(Boolean)
  const clampedStart = Math.max(0, Math.min(text.length, Math.min(selection.start, selection.end)))
  const clampedEnd = Math.max(clampedStart, Math.min(text.length, Math.max(selection.start, selection.end)))
  if (validIds.length === 0) {
    return { text, caret: clampedEnd }
  }
  const before = text.slice(0, clampedStart)
  const after = text.slice(clampedEnd)
  const tokensBlock = validIds.map(formatInlineQuoteToken).join(' ')
  const needsLeadingSpace = before.length > 0 && !/\s$/u.test(before)
  const needsTrailingSpace = after.length > 0 && !/^\s/u.test(after)
  const lead = needsLeadingSpace ? ' ' : ''
  const trail = needsTrailingSpace ? ' ' : ''
  const nextText = `${before}${lead}${tokensBlock}${trail}${after}`
  const nextCaret = before.length + lead.length + tokensBlock.length
  return { text: nextText, caret: nextCaret }
}

function removeOneTokenRange(
  text: string,
  start: number,
  end: number,
): { readonly text: string; readonly caret: number } {
  const before = text.slice(0, start)
  const after = text.slice(end)
  if (before.endsWith(' ') && after.startsWith(' ')) {
    return {
      text: `${before.slice(0, -1)}${after}`,
      caret: start,
    }
  }
  if (before.endsWith(' ') && (after.length === 0 || after.startsWith('\n'))) {
    return {
      text: `${before.slice(0, -1)}${after}`,
      caret: Math.max(0, start - 1),
    }
  }
  if ((before.length === 0 || before.endsWith('\n')) && after.startsWith(' ')) {
    return {
      text: `${before}${after.slice(1)}`,
      caret: start,
    }
  }
  return {
    text: `${before}${after}`,
    caret: start,
  }
}

/**
 * Remove inline quote token(s) matching `id` from `text` and clean up adjacent horizontal spacing
 * without collapsing line breaks or corrupting surrounding text.
 */
export function removeInlineQuoteToken(text: string, id: string): InlineQuoteRemoveResult {
  const token = formatInlineQuoteToken(id)
  if (!text || !id || !text.includes(token)) {
    return { text, caret: text.length, removed: false }
  }
  let nextText = text
  let nextCaret = text.length
  let removed = false
  let index = nextText.indexOf(token)
  while (index !== -1) {
    const step = removeOneTokenRange(nextText, index, index + token.length)
    nextText = step.text
    nextCaret = step.caret
    removed = true
    index = nextText.indexOf(token)
  }
  return { text: nextText, caret: nextCaret, removed }
}

/**
 * Ensure any non-MCP-app quotes not yet represented by inline tokens in `draftText`
 * (e.g. pre-seeded New Chat quotes or legacy persisted Notebooks) receive inline tokens cleanly.
 */
export function hydrateInlineQuoteTokens(
  draftText: string,
  quotes: readonly QuoteChip[],
): { readonly text: string; readonly hydrated: boolean } {
  const liveIds = new Set(extractInlineQuoteTokenIds(draftText))
  const normalizedDraft = draftText.replace(/\r\n/gu, '\n')
  const missingIds = quotes
    .filter(chip => {
      if (isMcpAppContextChip(chip) || liveIds.has(chip.id)) return false
      // Guard against prepending duplicate inline tokens onto a draft that already holds the serialized blockquote.
      const serialized = formatQuotedExcerpt(chip.fullText, {
        speakerLabel: chip.roleLabel,
        originSummary: chip.originSummary,
      }).replace(/\r\n/gu, '\n')
      return !(serialized && normalizedDraft.includes(serialized))
    })
    .map(chip => chip.id)
  if (missingIds.length === 0) return { text: draftText, hydrated: false }
  const inserted = insertInlineQuoteTokens(draftText, { start: 0, end: 0 }, missingIds)
  return { text: inserted.text, hydrated: true }
}

/** Record a quote chip into a bounded in-memory undo cache so `Cmd+Z` restores deleted inline quote pills cleanly. */
export function rememberQuoteInUndoCache(
  undoCache: Map<string, QuoteChip>,
  chip: QuoteChip,
  maxEntries = MAX_INLINE_QUOTE_UNDO_CACHE,
): void {
  if (undoCache.has(chip.id)) undoCache.delete(chip.id)
  undoCache.set(chip.id, chip)
  while (undoCache.size > maxEntries) {
    const oldestKey = undoCache.keys().next().value
    if (oldestKey === undefined) break
    undoCache.delete(oldestKey)
  }
}

/**
 * Synchronize active `quotes` metadata against live inline tokens in `draftText`:
 * - Keeps MCP App context chips (`originSummary` starting with `mcp-app:`) untouched.
 * - Prunes inline quotes whose tokens were deleted (via Backspace / Delete / Cut / edit),
 *   saving them into `undoCache`.
 * - Restores previously pruned quotes from `undoCache` when `Cmd+Z` Undo brings their token back!
 */
export function syncQuotesWithDraftText(
  draftText: string,
  currentQuotes: readonly QuoteChip[],
  undoCache: Map<string, QuoteChip>,
  maxQuotes = DEFAULT_MAX_INLINE_QUOTES,
): InlineQuoteSyncResult {
  const tokenIds = extractInlineQuoteTokenIds(draftText)
  const liveIdSet = new Set(tokenIds)
  const currentById = new Map<string, QuoteChip>()
  const appChips: QuoteChip[] = []

  for (const chip of currentQuotes) {
    if (isMcpAppContextChip(chip)) {
      appChips.push(chip)
      continue
    }
    currentById.set(chip.id, chip)
    rememberQuoteInUndoCache(undoCache, chip)
  }

  const nextInline: QuoteChip[] = []
  const seenInlineIds = new Set<string>()
  for (const id of tokenIds) {
    if (seenInlineIds.has(id)) continue
    const existing = currentById.get(id)
    if (existing) {
      seenInlineIds.add(id)
      nextInline.push(existing)
      continue
    }
    const restored = undoCache.get(id)
    if (restored && !isMcpAppContextChip(restored) && appChips.length + nextInline.length < maxQuotes) {
      seenInlineIds.add(id)
      nextInline.push(restored)
    }
  }

  for (const [id, chip] of currentById) {
    if (!liveIdSet.has(id)) rememberQuoteInUndoCache(undoCache, chip)
  }

  const nextQuotes: readonly QuoteChip[] = [...appChips, ...nextInline]
  const unchanged = nextQuotes.length === currentQuotes.length
    && nextQuotes.every((chip, idx) => sameChip(chip, currentQuotes[idx]!))
  return unchanged ? { quotes: currentQuotes, changed: false } : { quotes: nextQuotes, changed: true }
}

/**
 * Serialize `draftText` together with `quotes` at send time:
 * - Each live inline `[[quote:<id>]]` token is replaced at its EXACT document position by its
 *   Markdown blockquote (`> [Role]\n> ...`), preserving BOTH text written before and text written
 *   after each quote in exact user order with zero raw token leakage.
 * - Any untokenized quotes (such as MCP App context chips or legacy persisted quotes) are cleanly
 *   prepended ahead of the body.
 */
export function serializeInlineDraftWithQuotes(
  draftText: string,
  quotes: readonly QuoteChip[],
): string {
  if (quotes.length === 0) return draftText

  const formatChip = (chip: QuoteChip) =>
    formatQuotedExcerpt(chip.fullText, {
      speakerLabel: chip.roleLabel,
      originSummary: chip.originSummary,
    })

  const matches = findInlineQuoteTokens(draftText, quotes)
  const referencedIds = new Set(matches.map(match => match.id))
  const untokenizedBlocks = quotes
    .filter(chip => !referencedIds.has(chip.id))
    .map(formatChip)
    .filter(Boolean)

  if (matches.length === 0) {
    const serialized = untokenizedBlocks.join('\n\n')
    if (!serialized) return draftText
    return draftText.trim().length > 0 ? `${serialized}\n\n${draftText}` : serialized
  }

  const blocks: string[] = [...untokenizedBlocks]
  let cursor = 0
  for (const match of matches) {
    const textSegment = draftText.slice(cursor, match.start).trim()
    if (textSegment) blocks.push(textSegment)
    const formattedQuote = formatChip(match.chip)
    if (formattedQuote) blocks.push(formattedQuote)
    cursor = match.end
  }
  const trailingSegment = draftText.slice(cursor).trim()
  if (trailingSegment) blocks.push(trailingSegment)

  return blocks.join('\n\n')
}
