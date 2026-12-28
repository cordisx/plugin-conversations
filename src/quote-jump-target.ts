import type { CordisXTurnProjection } from 'cordisx/contracts'
import type { UnifiedTimelineEntry } from './continuation-history.js'
import {
  scopedSegmentItemKey,
  scopedSegmentTurnKey,
  type StitchedContinuationSegment,
} from './continuation-timeline.js'
import type { MarkdownEditorInlineReplacementRect } from './inline-quote-tokens.js'
import { type ParsedSentQuote, parseSentQuoteMessage, type QuoteChip } from './quote-attachment.js'

const JUMP_PULSE_CLASS = 'cx-quote-jump-target'
const JUMP_PULSE_DURATION_MS = 1650
const MIN_MATCH_NEEDLE_LEN = 2
const MIN_REVERSE_MATCH_LEN = 16
const MIN_TIMELINE_SNIPPET_LEN = 10

const pulseTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

export type QuoteJumpCandidate = {
  readonly turnId?: string
  readonly messageId?: string
  readonly roleLabel?: string
  readonly fullText: string
  readonly snippet?: string
}

export type QuoteJumpTarget = {
  readonly entryId: string
  readonly itemId?: string
}

export type QuoteJumpSearchContext = {
  readonly turns?: readonly CordisXTurnProjection[]
  readonly stitchedSegments?: readonly StitchedContinuationSegment[]
  readonly timelineEntries?: readonly UnifiedTimelineEntry[]
  readonly beforeTurnId?: string
}

type SearchableTurnItem = {
  readonly rawItemId: string
  readonly scopedItemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly rawText: string
}

type SearchableTurn = {
  readonly rawTurnId: string
  readonly entryId: string
  readonly items: readonly SearchableTurnItem[]
}

/** Normalize text for reliable quote-to-source matching across whitespace and Markdown syntax. */
export function normalizeQuoteMatchText(raw: string): string {
  if (!raw) return ''
  return raw
    .replace(/\r\n/gu, '\n')
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/gu, '$1')
    .replace(/^[ \t]*(?:(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+\.[ \t]+))+/gmu, '')
    .replace(/[`*_~]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
}

/** Infer expected message role from a quote's localized or English role label. */
export function inferQuotedRoleKind(
  roleLabel: string | undefined,
): 'user-message' | 'assistant-message' | undefined {
  if (!roleLabel) return undefined
  const head = roleLabel.split('·')[0]?.trim().toLowerCase() ?? ''
  if (!head) return undefined
  if (
    head === 'assistant'
    || head === '助手'
    || head === 'ai'
    || head === 'model'
    || head.startsWith('assistant ')
  ) {
    return 'assistant-message'
  }
  if (head === 'user' || head === '用户' || head === 'you' || head === '你') {
    return 'user-message'
  }
  return undefined
}

function collectSearchableTurns(context: QuoteJumpSearchContext): readonly SearchableTurn[] {
  const result: SearchableTurn[] = []
  if (context.stitchedSegments && context.stitchedSegments.length > 0) {
    for (const seg of context.stitchedSegments) {
      for (const turn of seg.chat.turns) {
        const entryId = scopedSegmentTurnKey(seg.chat.ref, turn.id, seg.isHead)
        const items: SearchableTurnItem[] = []
        for (const item of turn.items) {
          if ((item.kind === 'user-message' || item.kind === 'assistant-message') && item.text) {
            items.push({
              rawItemId: item.id,
              scopedItemId: scopedSegmentItemKey(seg.chat.ref, item.id, seg.isHead),
              role: item.kind,
              rawText: item.text,
            })
          }
        }
        result.push({ rawTurnId: turn.id, entryId, items })
      }
    }
    return result
  }
  for (const turn of context.turns ?? []) {
    const items: SearchableTurnItem[] = []
    for (const item of turn.items) {
      if ((item.kind === 'user-message' || item.kind === 'assistant-message') && item.text) {
        items.push({
          rawItemId: item.id,
          scopedItemId: item.id,
          role: item.kind,
          rawText: item.text,
        })
      }
    }
    result.push({ rawTurnId: turn.id, entryId: turn.id, items })
  }
  return result
}

function buildQuoteMatchNeedles(quote: QuoteJumpCandidate): readonly string[] {
  const candidates: string[] = []
  const pushUnique = (raw: string | undefined) => {
    if (!raw) return
    const norm = normalizeQuoteMatchText(raw.replace(/…$/u, ''))
    if (norm.length >= MIN_MATCH_NEEDLE_LEN && !candidates.includes(norm)) {
      candidates.push(norm)
    }
  }
  pushUnique(quote.fullText)
  pushUnique(quote.snippet)
  const firstLine = quote.fullText
    .replace(/\r\n/gu, '\n')
    .split('\n')
    .map(line => line.trim())
    .find(Boolean)
  pushUnique(firstLine)
  return candidates
}

function extractComparableBody(item: SearchableTurnItem): string {
  if (item.role === 'user-message') {
    const parsed = parseSentQuoteMessage(item.rawText)
    if (parsed.quotes.length > 0) return parsed.bodyText
  }
  return item.rawText
}

function textMatchesNeedle(normalizedBody: string, needle: string): boolean {
  if (!normalizedBody || !needle) return false
  if (normalizedBody.includes(needle)) return true
  if (normalizedBody.length >= MIN_REVERSE_MATCH_LEN && needle.includes(normalizedBody)) return true
  return false
}

function matchLoadedTurnsByContent(
  turns: readonly SearchableTurn[],
  maxExclusiveIndex: number,
  needles: readonly string[],
  expectedRole: 'user-message' | 'assistant-message' | undefined,
): QuoteJumpTarget | undefined {
  if (needles.length === 0) return undefined
  const passes: readonly (boolean)[] = expectedRole ? [true, false] : [false]
  for (const enforceRole of passes) {
    for (let i = maxExclusiveIndex - 1; i >= 0; i -= 1) {
      const turn = turns[i]!
      for (let j = turn.items.length - 1; j >= 0; j -= 1) {
        const item = turn.items[j]!
        if (enforceRole && expectedRole && item.role !== expectedRole) continue
        const normalizedBody = normalizeQuoteMatchText(extractComparableBody(item))
        if (!normalizedBody) continue
        for (const needle of needles) {
          if (textMatchesNeedle(normalizedBody, needle)) {
            return { entryId: turn.entryId, itemId: item.scopedItemId }
          }
        }
      }
    }
  }
  return undefined
}

function matchTimelineByContent(
  timelineEntries: readonly UnifiedTimelineEntry[],
  beforeTurnId: string | undefined,
  needles: readonly string[],
  expectedRole: 'user-message' | 'assistant-message' | undefined,
): QuoteJumpTarget | undefined {
  if (needles.length === 0 || timelineEntries.length === 0) return undefined
  const turnEntries = timelineEntries.filter(
    (entry): entry is Extract<UnifiedTimelineEntry, { readonly kind: 'turn' }> => entry.kind === 'turn',
  )
  const beforeIdx = beforeTurnId
    ? turnEntries.findIndex(entry => entry.entryId === beforeTurnId || entry.turnId === beforeTurnId)
    : -1
  const limit = beforeIdx >= 0 ? beforeIdx : turnEntries.length

  const checkEntry = (
    entry: Extract<UnifiedTimelineEntry, { readonly kind: 'turn' }>,
    enforceRole: boolean,
  ): boolean => {
    const snippets: string[] = []
    if (!enforceRole || !expectedRole || expectedRole === 'assistant-message') {
      if (entry.replySnippet) snippets.push(entry.replySnippet)
    }
    if (!enforceRole || !expectedRole || expectedRole === 'user-message') {
      if (entry.snippet) snippets.push(entry.snippet)
    }
    for (const rawSnippet of snippets) {
      const normSnippet = normalizeQuoteMatchText(rawSnippet.replace(/…$/u, ''))
      if (normSnippet.length < MIN_TIMELINE_SNIPPET_LEN) continue
      for (const needle of needles) {
        if (needle.includes(normSnippet) || normSnippet.includes(needle)) return true
      }
    }
    return false
  }

  const passes: readonly boolean[] = expectedRole ? [true, false] : [false]
  for (const enforceRole of passes) {
    for (let i = limit - 1; i >= 0; i -= 1) {
      const entry = turnEntries[i]!
      if (checkEntry(entry, enforceRole)) {
        return { entryId: entry.entryId }
      }
    }
  }
  return undefined
}

/**
 * Resolve the source conversation turn (and message item, when loaded) for a composer or sent quote.
 * Matches direct `turnId`/`messageId` metadata first, then searches earlier loaded turns by normalized
 * role + text content, and finally falls back to unloaded `timelineEntries` previews.
 */
export function findQuotedSourceTurnId(
  quote: QuoteJumpCandidate,
  context: QuoteJumpSearchContext,
): QuoteJumpTarget | undefined {
  const loadedTurns = collectSearchableTurns(context)
  const timelineEntries = context.timelineEntries ?? []

  // 1. Direct turnId / messageId metadata match (composer QuoteChip).
  if (quote.turnId) {
    const directTurn = loadedTurns.find(turn => turn.entryId === quote.turnId)
      ?? loadedTurns.find(turn => turn.rawTurnId === quote.turnId)
    if (directTurn) {
      const directItem = quote.messageId
        ? directTurn.items.find(item => item.scopedItemId === quote.messageId)
          ?? directTurn.items.find(item => item.rawItemId === quote.messageId)
        : undefined
      return {
        entryId: directTurn.entryId,
        ...(directItem ? { itemId: directItem.scopedItemId } : {}),
      }
    }
    const timelineDirect = timelineEntries.find(
      entry => entry.kind === 'turn' && entry.entryId === quote.turnId,
    ) ?? timelineEntries.find(
      entry => entry.kind === 'turn' && entry.turnId === quote.turnId,
    )
    if (timelineDirect) {
      return { entryId: timelineDirect.entryId }
    }
  }

  if (quote.messageId) {
    for (let i = loadedTurns.length - 1; i >= 0; i -= 1) {
      const turn = loadedTurns[i]!
      const matchedItem = turn.items.find(item => item.scopedItemId === quote.messageId)
        ?? turn.items.find(item => item.rawItemId === quote.messageId)
      if (matchedItem) {
        return { entryId: turn.entryId, itemId: matchedItem.scopedItemId }
      }
    }
  }

  // 2. Content + role match against earlier loaded turns (never matching the quoting turn itself).
  const expectedRole = inferQuotedRoleKind(quote.roleLabel)
  const needles = buildQuoteMatchNeedles(quote)
  const exactBeforeIdx = context.beforeTurnId
    ? loadedTurns.findIndex(turn => turn.entryId === context.beforeTurnId)
    : -1
  const beforeIdx = exactBeforeIdx >= 0
    ? exactBeforeIdx
    : (context.beforeTurnId
      ? loadedTurns.findIndex(turn => turn.rawTurnId === context.beforeTurnId)
      : -1)
  const loadedLimit = beforeIdx >= 0 ? beforeIdx : loadedTurns.length
  const loadedMatch = matchLoadedTurnsByContent(loadedTurns, loadedLimit, needles, expectedRole)
  if (loadedMatch) return loadedMatch

  // 3. Fallback to unloaded timeline entries (will be loaded on demand by jumpToEntry).
  return matchTimelineByContent(timelineEntries, context.beforeTurnId, needles, expectedRole)
}

/** Apply a brief accessible highlight pulse to the resolved message or turn DOM node. */
export function pulseQuoteJumpTarget(
  logEl: HTMLElement | null,
  target: QuoteJumpTarget,
): HTMLElement | undefined {
  if (!logEl) return undefined
  const itemEl = target.itemId
    ? Array.from(logEl.querySelectorAll<HTMLElement>('[data-item-id]')).find(
      el => el.dataset.itemId === target.itemId,
    )
    : undefined
  const turnEl = Array.from(logEl.querySelectorAll<HTMLElement>('[data-turn-id]')).find(
    el => el.dataset.turnId === target.entryId,
  )
  const pulseEl = itemEl ?? turnEl
  if (!pulseEl) return undefined

  const prevTimer = pulseTimers.get(pulseEl)
  if (prevTimer !== undefined) clearTimeout(prevTimer)
  pulseEl.classList.remove(JUMP_PULSE_CLASS)
  void pulseEl.offsetWidth
  pulseEl.classList.add(JUMP_PULSE_CLASS)
  const timer = setTimeout(() => {
    pulseTimers.delete(pulseEl)
    pulseEl.classList.remove(JUMP_PULSE_CLASS)
  }, JUMP_PULSE_DURATION_MS)
  pulseTimers.set(pulseEl, timer)
  return itemEl ?? turnEl
}

/**
 * Jump cleanly to a resolved quote source turn/message: delegates unloaded window loading and
 * timeline state updates to `jumpToEntry`, centers the exact quoted message item when already in DOM,
 * and triggers a brief visual highlight pulse.
 */
export function jumpToQuoteTarget(input: {
  readonly target: QuoteJumpTarget | undefined
  readonly logEl: HTMLElement | null
  readonly jumpToEntry?: (entryId: string) => void
}): boolean {
  const { target, logEl, jumpToEntry } = input
  if (!target) return false
  jumpToEntry?.(target.entryId)
  const targetEl = pulseQuoteJumpTarget(logEl, target)
  if (targetEl && target.itemId && targetEl.dataset.itemId === target.itemId) {
    const reduceMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    targetEl.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' })
  }
  return true
}

/**
 * Create click-to-jump handlers for both composer inline quote tags and sent user-message quote tags.
 * Falls back cleanly to pinning the preview popover when no matching source turn exists in the session.
 */
export function createQuoteJumpHandlers(input: {
  readonly turns?: readonly CordisXTurnProjection[]
  readonly stitchedSegments?: readonly StitchedContinuationSegment[]
  readonly timelineEntries?: readonly UnifiedTimelineEntry[]
  readonly logRef: { readonly current: HTMLDivElement | null }
  readonly jumpToEntryRef: { readonly current?: (entryId: string) => void }
  readonly quotes?: readonly QuoteChip[]
  readonly preview?: {
    readonly close: () => void
    readonly onInlineReplacementClick: (id: string, rect?: MarkdownEditorInlineReplacementRect) => void
  }
}) {
  const jumpToSentQuote = (quote: ParsedSentQuote, sourceTurnId?: string): boolean => {
    const target = findQuotedSourceTurnId(quote, {
      turns: input.turns,
      stitchedSegments: input.stitchedSegments,
      timelineEntries: input.timelineEntries,
      beforeTurnId: sourceTurnId,
    })
    return jumpToQuoteTarget({
      target,
      logEl: input.logRef.current,
      jumpToEntry: input.jumpToEntryRef.current,
    })
  }

  const handleInlineQuoteClick = (id: string, rect?: MarkdownEditorInlineReplacementRect): void => {
    const chip = input.quotes?.find(item => item.id === id)
    if (chip) {
      const target = findQuotedSourceTurnId(chip, {
        turns: input.turns,
        stitchedSegments: input.stitchedSegments,
        timelineEntries: input.timelineEntries,
      })
      if (
        jumpToQuoteTarget({
          target,
          logEl: input.logRef.current,
          jumpToEntry: input.jumpToEntryRef.current,
        })
      ) {
        input.preview?.close()
        return
      }
    }
    input.preview?.onInlineReplacementClick(id, rect)
  }

  return { jumpToSentQuote, handleInlineQuoteClick }
}
