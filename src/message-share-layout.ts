import type { MessageExportTheme, SelectableChatMessage } from './message-batch-export.js'

export type InlineSpanKind = 'plain' | 'bold' | 'code'

export type InlineSpan = {
  readonly kind: InlineSpanKind
  readonly text: string
}

export type CardMarkdownBlock =
  | { readonly kind: 'heading'; readonly level: number; readonly spans: readonly InlineSpan[] }
  | { readonly kind: 'paragraph'; readonly spans: readonly InlineSpan[] }
  | { readonly kind: 'list-item'; readonly marker: string; readonly spans: readonly InlineSpan[] }
  | { readonly kind: 'blockquote'; readonly spans: readonly InlineSpan[] }
  | { readonly kind: 'code'; readonly lang: string; readonly code: string }

export type ShareCardPalette = {
  readonly outerBgTop: string
  readonly outerBgBottom: string
  readonly containerBg: string
  readonly containerBorder: string
  readonly containerShadow: string
  readonly divider: string
  readonly text: string
  readonly muted: string
  readonly accent: string
  readonly accentSoft: string
  readonly userBg: string
  readonly userBorder: string
  readonly userPillBg: string
  readonly userPillText: string
  readonly assistantBg: string
  readonly assistantBorder: string
  readonly assistantPillBg: string
  readonly assistantPillText: string
  readonly systemBg: string
  readonly systemBorder: string
  readonly codeBg: string
  readonly codeHeaderBg: string
  readonly codeBorder: string
  readonly codeText: string
  readonly inlineCodeBg: string
  readonly inlineCodeText: string
  readonly quoteBar: string
  readonly badgeBg: string
  readonly badgeText: string
}

export type StyledToken = {
  readonly kind: InlineSpanKind
  readonly text: string
  readonly width: number
}

export type LaidOutInlineLine = {
  readonly tokens: readonly StyledToken[]
  readonly width: number
}

export type LaidOutBlock =
  | {
    readonly kind: 'heading' | 'paragraph' | 'blockquote'
    readonly lines: readonly LaidOutInlineLine[]
    readonly lineHeight: number
    readonly fontSize: number
    readonly isHeading: boolean
    readonly topGap: number
    readonly height: number
  }
  | {
    readonly kind: 'list-item'
    readonly marker: string
    readonly indent: number
    readonly lines: readonly LaidOutInlineLine[]
    readonly lineHeight: number
    readonly topGap: number
    readonly height: number
  }
  | {
    readonly kind: 'code'
    readonly lang: string
    readonly lines: readonly string[]
    readonly topGap: number
    readonly height: number
    readonly headerHeight: number
  }

export type LaidOutMessage = {
  readonly role: SelectableChatMessage['role']
  readonly roleLabel: string
  readonly delegatedBadge?: string
  readonly modelLabel?: string
  readonly timestamp?: string
  readonly blocks: readonly LaidOutBlock[]
  readonly bubbleWidth: number
  readonly bubbleHeight: number
  readonly contentWidth: number
}

export const CARD_PAD_X = 16
export const CARD_PAD_Y = 14
export const INLINE_CODE_PAD_X = 5

const SANS_FONT =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif'
const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "PingFang SC", monospace'

const CJK_OR_FULLWIDTH_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/u
const NO_LINE_START_PUNCT_RE = /^[，。！？；：、）》」』】.,!?;:\])}]$/u

const DARK_PALETTE: ShareCardPalette = {
  outerBgTop: '#0f1117',
  outerBgBottom: '#0b0e14',
  containerBg: '#181b24',
  containerBorder: '#283042',
  containerShadow: 'rgba(0, 0, 0, 0.36)',
  divider: '#262d3d',
  text: '#e6eaf2',
  muted: '#94a3b8',
  accent: '#60a5fa',
  accentSoft: 'rgba(96, 165, 250, 0.16)',
  userBg: '#1e3a5f',
  userBorder: '#2f568a',
  userPillBg: 'rgba(147, 197, 253, 0.2)',
  userPillText: '#bfdbfe',
  assistantBg: '#1d2230',
  assistantBorder: '#2c3447',
  assistantPillBg: 'rgba(148, 163, 184, 0.16)',
  assistantPillText: '#cbd5e1',
  systemBg: '#232033',
  systemBorder: '#3b3358',
  codeBg: '#0d1017',
  codeHeaderBg: '#131823',
  codeBorder: '#273044',
  codeText: '#dbeafe',
  inlineCodeBg: '#273046',
  inlineCodeText: '#93c5fd',
  quoteBar: '#60a5fa',
  badgeBg: 'rgba(96, 165, 250, 0.16)',
  badgeText: '#93c5fd',
}

const LIGHT_PALETTE: ShareCardPalette = {
  outerBgTop: '#f1f5f9',
  outerBgBottom: '#e9eff6',
  containerBg: '#ffffff',
  containerBorder: '#dbe3ee',
  containerShadow: 'rgba(15, 23, 42, 0.08)',
  divider: '#e2e8f0',
  text: '#0f172a',
  muted: '#64748b',
  accent: '#2563eb',
  accentSoft: 'rgba(37, 99, 235, 0.1)',
  userBg: '#eff6ff',
  userBorder: '#bfdbfe',
  userPillBg: '#dbeafe',
  userPillText: '#1d4ed8',
  assistantBg: '#f8fafc',
  assistantBorder: '#e2e8f0',
  assistantPillBg: '#e2e8f0',
  assistantPillText: '#334155',
  systemBg: '#f5f3ff',
  systemBorder: '#ddd6fe',
  codeBg: '#f1f5f9',
  codeHeaderBg: '#e8eef6',
  codeBorder: '#cbd5e1',
  codeText: '#0f172a',
  inlineCodeBg: '#e2e8f0',
  inlineCodeText: '#1e40af',
  quoteBar: '#3b82f6',
  badgeBg: '#dbeafe',
  badgeText: '#1d4ed8',
}

export function getShareCardPalette(theme: MessageExportTheme): ShareCardPalette {
  return theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE
}

export function fontSpec(size: number, weight: 400 | 500 | 600 | 700, mono = false): string {
  return `${weight} ${size}px ${mono ? MONO_FONT : SANS_FONT}`
}

export function splitGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    return Array.from(segmenter.segment(text), item => item.segment)
  }
  return Array.from(text)
}

/**
 * Tokenize mixed CJK + Latin text into wrap-friendly segments:
 * - CJK characters wrap individually (attaching trailing closing punctuation to avoid orphan starts)
 * - Latin/numeric words stay intact unless wider than the line
 * - Whitespace runs stay separate so leading spaces at wrap boundaries can be trimmed cleanly
 */
export function tokenizeWrapUnits(text: string): string[] {
  const graphemes = splitGraphemes(text)
  const units: string[] = []
  let buffer = ''
  let bufferKind: 'latin' | 'space' | null = null

  const flush = () => {
    if (buffer) {
      units.push(buffer)
      buffer = ''
      bufferKind = null
    }
  }

  for (const ch of graphemes) {
    if (ch === ' ' || ch === '\t') {
      if (bufferKind !== 'space') flush()
      buffer += ch === '\t' ? '  ' : ch
      bufferKind = 'space'
      continue
    }
    if (CJK_OR_FULLWIDTH_RE.test(ch)) {
      flush()
      if (NO_LINE_START_PUNCT_RE.test(ch) && units.length > 0 && !/^\s+$/u.test(units[units.length - 1]!)) {
        units[units.length - 1] += ch
      } else {
        units.push(ch)
      }
      continue
    }
    if (bufferKind !== 'latin') flush()
    buffer += ch
    bufferKind = 'latin'
  }
  flush()
  return units
}

export function breakOversizedUnit(
  unit: string,
  maxWidth: number,
  measureWidth: (sample: string) => number,
): string[] {
  const pieces: string[] = []
  let current = ''
  for (const grapheme of splitGraphemes(unit)) {
    const candidate = current + grapheme
    if (current && measureWidth(candidate) > maxWidth) {
      pieces.push(current)
      current = grapheme
    } else {
      current = candidate
    }
  }
  if (current) pieces.push(current)
  return pieces
}

/** Accurate CJK + Latin character-aware line wrapper driven by `measureWidth` (`ctx.measureText`). */
export function wrapCanvasTextLines(
  text: string,
  maxWidth: number,
  measureWidth: (sample: string) => number,
): readonly string[] {
  const safeMax = Math.max(24, maxWidth)
  const paragraphs = text.replace(/\r\n/gu, '\n').split('\n')
  const result: string[] = []

  for (const paragraph of paragraphs) {
    if (paragraph.length === 0) {
      result.push('')
      continue
    }
    const units = tokenizeWrapUnits(paragraph)
    let line = ''

    for (const unit of units) {
      if (!line && /^\s+$/u.test(unit)) continue
      const candidate = line + unit
      if (measureWidth(candidate) <= safeMax) {
        line = candidate
        continue
      }
      if (line) {
        result.push(line.replace(/[ \t]+$/u, ''))
        line = ''
        if (/^\s+$/u.test(unit)) continue
      }
      if (measureWidth(unit) <= safeMax) {
        line = unit
      } else {
        const broken = breakOversizedUnit(unit, safeMax, measureWidth)
        for (let i = 0; i < broken.length - 1; i += 1) result.push(broken[i]!)
        line = broken[broken.length - 1] ?? ''
      }
    }
    if (line || result.length === 0) result.push(line.replace(/[ \t]+$/u, ''))
  }

  return result
}

export function parseInlineSpans(text: string): readonly InlineSpan[] {
  const spans: InlineSpan[] = []
  const parts = text.split(/(`[^`\n]+`)/gu)
  for (const part of parts) {
    if (!part) continue
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      spans.push({ kind: 'code', text: part.slice(1, -1) })
      continue
    }
    const boldParts = part.split(/(\*\*[^*\n]+\*\*)/gu)
    for (const boldPart of boldParts) {
      if (!boldPart) continue
      if (boldPart.startsWith('**') && boldPart.endsWith('**') && boldPart.length >= 4) {
        spans.push({ kind: 'bold', text: boldPart.slice(2, -2) })
      } else {
        spans.push({ kind: 'plain', text: boldPart })
      }
    }
  }
  return spans.length > 0 ? spans : [{ kind: 'plain', text }]
}

export function parseMarkdownBlocksForCard(rawText: string): readonly CardMarkdownBlock[] {
  const lines = rawText.replace(/\r\n/gu, '\n').split('\n')
  const blocks: CardMarkdownBlock[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]!
    const trimmed = line.trim()
    if (!trimmed) {
      index += 1
      continue
    }

    const fenceMatch = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/u.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      const fenceChar = marker[0]!
      const fenceLen = marker.length
      const lang = ((fenceMatch[2] ?? '').trim().split(/\s+/u)[0] ?? '').slice(0, 24)
      const codeLines: string[] = []
      index += 1
      while (index < lines.length) {
        const nextLine = lines[index]!
        const closeRe = fenceChar === '`'
          ? new RegExp(`^[ ]{0,3}\`{${fenceLen},}[ \\t]*$`, 'u')
          : new RegExp(`^[ ]{0,3}~{${fenceLen},}[ \\t]*$`, 'u')
        if (closeRe.test(nextLine)) {
          index += 1
          break
        }
        codeLines.push(nextLine)
        index += 1
      }
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') })
      continue
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/u.exec(trimmed)
    if (headingMatch) {
      blocks.push({ kind: 'heading', level: headingMatch[1]!.length, spans: parseInlineSpans(headingMatch[2]!) })
      index += 1
      continue
    }

    const bulletMatch = /^\s*[-*+]\s+(.+)$/u.exec(line)
    if (bulletMatch) {
      blocks.push({ kind: 'list-item', marker: '•', spans: parseInlineSpans(bulletMatch[1]!) })
      index += 1
      continue
    }

    const orderedMatch = /^\s*(\d+\.)\s+(.+)$/u.exec(line)
    if (orderedMatch) {
      blocks.push({ kind: 'list-item', marker: orderedMatch[1]!, spans: parseInlineSpans(orderedMatch[2]!) })
      index += 1
      continue
    }

    if (/^\s*>\s?/u.test(line)) {
      const quoteLines: string[] = []
      while (index < lines.length && /^\s*>\s?/u.test(lines[index]!)) {
        quoteLines.push(lines[index]!.replace(/^\s*>\s?/u, ''))
        index += 1
      }
      blocks.push({ kind: 'blockquote', spans: parseInlineSpans(quoteLines.join(' ')) })
      continue
    }

    const paraLines: string[] = []
    while (
      index < lines.length
      && lines[index]!.trim().length > 0
      && !/^[ ]{0,3}(`{3,}|~{3,})/u.test(lines[index]!)
      && !/^(#{1,4})\s+/u.test(lines[index]!.trim())
      && !/^\s*[-*+]\s+/u.test(lines[index]!)
      && !/^\s*\d+\.\s+/u.test(lines[index]!)
      && !/^\s*>\s?/u.test(lines[index]!)
    ) {
      paraLines.push(lines[index]!)
      index += 1
    }
    for (const paraLine of paraLines) blocks.push({ kind: 'paragraph', spans: parseInlineSpans(paraLine) })
  }

  return blocks.length > 0 ? blocks : [{ kind: 'paragraph', spans: [{ kind: 'plain', text: '' }] }]
}

function measureSpanToken(
  ctx: CanvasRenderingContext2D,
  kind: InlineSpanKind,
  text: string,
  fontSize: number,
  isHeading: boolean,
): number {
  if (kind === 'code') {
    ctx.font = fontSpec(Math.max(11.5, fontSize - 1.5), 500, true)
    return ctx.measureText(text).width + INLINE_CODE_PAD_X * 2
  }
  ctx.font = fontSpec(fontSize, kind === 'bold' || isHeading ? 600 : 400, false)
  return ctx.measureText(text).width
}

function wrapInlineSpans(
  ctx: CanvasRenderingContext2D,
  spans: readonly InlineSpan[],
  maxWidth: number,
  fontSize: number,
  isHeading: boolean,
): readonly LaidOutInlineLine[] {
  const safeMax = Math.max(40, maxWidth)
  const lines: LaidOutInlineLine[] = []
  let currentTokens: StyledToken[] = []
  let currentWidth = 0

  const pushLine = () => {
    while (currentTokens.length > 0 && currentTokens[currentTokens.length - 1]!.kind !== 'code') {
      const last = currentTokens[currentTokens.length - 1]!
      if (!/^\s+$/u.test(last.text)) break
      currentWidth -= last.width
      currentTokens.pop()
    }
    lines.push({ tokens: currentTokens, width: currentWidth })
    currentTokens = []
    currentWidth = 0
  }

  const appendToken = (kind: InlineSpanKind, text: string) => {
    if (currentTokens.length === 0 && kind !== 'code' && /^\s+$/u.test(text)) return
    const width = measureSpanToken(ctx, kind, text, fontSize, isHeading)
    if (currentWidth + width <= safeMax || currentTokens.length === 0) {
      if (width <= safeMax) {
        currentTokens.push({ kind, text, width })
        currentWidth += width
        return
      }
    } else {
      pushLine()
      if (kind !== 'code' && /^\s+$/u.test(text)) return
    }

    if (width <= safeMax) {
      currentTokens.push({ kind, text, width })
      currentWidth += width
      return
    }

    const pieces = breakOversizedUnit(text, safeMax, s => measureSpanToken(ctx, kind, s, fontSize, isHeading))
    for (let i = 0; i < pieces.length; i += 1) {
      const piece = pieces[i]!
      const pieceW = measureSpanToken(ctx, kind, piece, fontSize, isHeading)
      if (currentTokens.length > 0 && currentWidth + pieceW > safeMax) pushLine()
      currentTokens.push({ kind, text: piece, width: pieceW })
      currentWidth += pieceW
      if (i < pieces.length - 1) pushLine()
    }
  }

  for (const span of spans) {
    if (span.kind === 'code') {
      appendToken('code', span.text)
      continue
    }
    for (const unit of tokenizeWrapUnits(span.text)) appendToken(span.kind, unit)
  }

  if (currentTokens.length > 0 || lines.length === 0) pushLine()
  return lines
}

export function layoutMessageCard(
  ctx: CanvasRenderingContext2D,
  input: {
    readonly role: SelectableChatMessage['role']
    readonly roleLabel: string
    readonly text: string
    readonly delegatedBadge?: string
    readonly modelLabel?: string
    readonly timestamp?: string
  },
  contentWidth: number,
): LaidOutMessage {
  const isUser = input.role === 'user'
  const maxBubbleWidth = isUser ? Math.round(contentWidth * 0.84) : contentWidth
  const innerMaxWidth = maxBubbleWidth - CARD_PAD_X * 2
  const rawBlocks = parseMarkdownBlocksForCard(input.text)
  const laidBlocks: LaidOutBlock[] = []

  let maxBlockWidth = 0
  let bodyHeight = 0

  for (let i = 0; i < rawBlocks.length; i += 1) {
    const block = rawBlocks[i]!
    const prev = i > 0 ? rawBlocks[i - 1]! : undefined
    const topGap = i === 0
      ? 0
      : block.kind === 'heading'
      ? 12
      : block.kind === 'code' || prev?.kind === 'code'
      ? 10
      : block.kind === 'list-item' && prev?.kind === 'list-item'
      ? 4
      : 7

    if (block.kind === 'code') {
      ctx.font = fontSpec(12.5, 400, true)
      const wrapped = wrapCanvasTextLines(block.code, innerMaxWidth - 24, s => ctx.measureText(s).width)
      const codeLines = wrapped.length > 0 ? wrapped : ['']
      const headerHeight = block.lang ? 26 : 0
      const height = headerHeight + 18 + codeLines.length * 19.5
      laidBlocks.push({ kind: 'code', lang: block.lang, lines: codeLines, topGap, height, headerHeight })
      maxBlockWidth = Math.max(maxBlockWidth, innerMaxWidth)
      bodyHeight += topGap + height
      continue
    }

    if (block.kind === 'list-item') {
      const indent = block.marker.length > 2 ? 26 : 18
      const lines = wrapInlineSpans(ctx, block.spans, innerMaxWidth - indent, 14, false)
      const height = lines.length * 22.5
      laidBlocks.push({ kind: 'list-item', marker: block.marker, indent, lines, lineHeight: 22.5, topGap, height })
      maxBlockWidth = Math.max(maxBlockWidth, lines.reduce((acc, l) => Math.max(acc, l.width + indent), 0))
      bodyHeight += topGap + height
      continue
    }

    if (block.kind === 'blockquote') {
      const lines = wrapInlineSpans(ctx, block.spans, innerMaxWidth - 14, 13.5, false)
      const height = lines.length * 21.5 + 4
      laidBlocks.push({
        kind: 'blockquote',
        lines,
        lineHeight: 21.5,
        fontSize: 13.5,
        isHeading: false,
        topGap,
        height,
      })
      maxBlockWidth = Math.max(maxBlockWidth, lines.reduce((acc, l) => Math.max(acc, l.width + 14), 0))
      bodyHeight += topGap + height
      continue
    }

    const isHeading = block.kind === 'heading'
    const fontSize = isHeading ? (block.level === 1 ? 16 : 15) : 14
    const lineHeight = isHeading ? 24 : 22.5
    const lines = wrapInlineSpans(ctx, block.spans, innerMaxWidth, fontSize, isHeading)
    const height = lines.length * lineHeight
    laidBlocks.push({
      kind: isHeading ? 'heading' : 'paragraph',
      lines,
      lineHeight,
      fontSize,
      isHeading,
      topGap,
      height,
    })
    maxBlockWidth = Math.max(maxBlockWidth, lines.reduce((acc, l) => Math.max(acc, l.width), 0))
    bodyHeight += topGap + height
  }

  const roleLabel = input.roleLabel
  ctx.font = fontSpec(11.5, 600)
  let headerWidth = ctx.measureText(roleLabel).width + 24
  if (input.delegatedBadge) headerWidth += ctx.measureText(input.delegatedBadge).width + 22
  if (input.timestamp?.trim()) headerWidth += ctx.measureText(input.timestamp.trim()).width + 16
  if (input.modelLabel?.trim()) headerWidth += ctx.measureText(input.modelLabel.trim()).width + 16

  const bubbleWidth = isUser
    ? Math.min(maxBubbleWidth, Math.max(210, Math.ceil(Math.max(maxBlockWidth, headerWidth)) + CARD_PAD_X * 2))
    : maxBubbleWidth

  return {
    role: input.role,
    roleLabel,
    ...(input.delegatedBadge ? { delegatedBadge: input.delegatedBadge } : {}),
    ...(input.modelLabel?.trim() ? { modelLabel: input.modelLabel.trim() } : {}),
    ...(input.timestamp?.trim() ? { timestamp: input.timestamp.trim() } : {}),
    blocks: laidBlocks,
    bubbleWidth,
    bubbleHeight: Math.ceil(CARD_PAD_Y * 2 + 26 + bodyHeight),
    contentWidth: bubbleWidth - CARD_PAD_X * 2,
  }
}
