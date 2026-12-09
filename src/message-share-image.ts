import {
  cleanDelegatedMessageText,
  formatExportTimestamp,
  type MessageBatchExportMeta,
  type MessageExportTheme,
  roleDisplayLabel,
  type SelectableChatMessage,
} from './message-batch-export.js'
import {
  CARD_PAD_X,
  CARD_PAD_Y,
  fontSpec,
  getShareCardPalette,
  INLINE_CODE_PAD_X,
  type LaidOutInlineLine,
  type LaidOutMessage,
  layoutMessageCard,
  type ShareCardPalette,
  splitGraphemes,
  wrapCanvasTextLines,
} from './message-share-layout.js'

export {
  type CardMarkdownBlock,
  type InlineSpan,
  type InlineSpanKind,
  parseInlineSpans,
  parseMarkdownBlocksForCard,
  wrapCanvasTextLines,
} from './message-share-layout.js'

export type ShareImageOptions = {
  readonly theme?: MessageExportTheme
  readonly scale?: number
  readonly maxWidth?: number
  readonly maxHeight?: number
  readonly now?: Date
}

export type RenderedShareImage = {
  readonly blob: Blob
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly truncatedCount: number
}

const DEFAULT_WIDTH = 760
const DEFAULT_MAX_HEIGHT = 14_000
const DEFAULT_SCALE = 2
const MAX_CANVAS_PHYSICAL_DIM = 28_000
const OUTER_PAD = 28
const CONTAINER_PAD_X = 28
const CONTAINER_PAD_TOP = 26
const CONTAINER_PAD_BOTTOM = 22
const CARD_GAP = 14

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

function drawCordisXBadge(ctx: CanvasRenderingContext2D, x: number, y: number, palette: ShareCardPalette): void {
  const size = 22
  drawRoundedRect(ctx, x, y, size, size, 6)
  ctx.fillStyle = palette.accentSoft
  ctx.fill()
  ctx.strokeStyle = palette.accent
  ctx.lineWidth = 1.25
  ctx.stroke()

  const cx = x + size / 2
  const cy = y + size / 2
  ctx.beginPath()
  ctx.moveTo(cx, cy - 5.5)
  ctx.lineTo(cx + 5.5, cy)
  ctx.lineTo(cx, cy + 5.5)
  ctx.lineTo(cx - 5.5, cy)
  ctx.closePath()
  ctx.strokeStyle = palette.accent
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(cx, cy, 1.8, 0, Math.PI * 2)
  ctx.fillStyle = palette.accent
  ctx.fill()
}

function drawInlineLine(
  ctx: CanvasRenderingContext2D,
  line: LaidOutInlineLine,
  startX: number,
  baselineY: number,
  fontSize: number,
  isHeading: boolean,
  palette: ShareCardPalette,
  textColor: string,
): void {
  let cursorX = startX
  for (const token of line.tokens) {
    if (token.kind === 'code') {
      const codeFontSize = Math.max(11.5, fontSize - 1.5)
      drawRoundedRect(ctx, cursorX, baselineY - fontSize + 1, token.width, fontSize + 4, 4)
      ctx.fillStyle = palette.inlineCodeBg
      ctx.fill()
      ctx.font = fontSpec(codeFontSize, 500, true)
      ctx.fillStyle = palette.inlineCodeText
      ctx.fillText(token.text, cursorX + INLINE_CODE_PAD_X, baselineY)
      cursorX += token.width
      continue
    }
    ctx.font = fontSpec(fontSize, token.kind === 'bold' || isHeading ? 600 : 400, false)
    ctx.fillStyle = textColor
    ctx.fillText(token.text, cursorX, baselineY)
    cursorX += token.width
  }
}

function drawMessageCard(
  ctx: CanvasRenderingContext2D,
  card: LaidOutMessage,
  contentX: number,
  contentWidth: number,
  y: number,
  palette: ShareCardPalette,
): void {
  const isUser = card.role === 'user'
  const cardX = isUser ? contentX + (contentWidth - card.bubbleWidth) : contentX

  drawRoundedRect(ctx, cardX, y, card.bubbleWidth, card.bubbleHeight, 14)
  ctx.fillStyle = isUser ? palette.userBg : card.role === 'system' ? palette.systemBg : palette.assistantBg
  ctx.fill()
  ctx.strokeStyle = isUser
    ? palette.userBorder
    : card.role === 'system'
    ? palette.systemBorder
    : palette.assistantBorder
  ctx.lineWidth = 1
  ctx.stroke()

  let pillX = cardX + CARD_PAD_X
  const pillY = y + CARD_PAD_Y
  ctx.font = fontSpec(11.5, 600)
  const roleW = Math.ceil(ctx.measureText(card.roleLabel).width) + 16
  drawRoundedRect(ctx, pillX, pillY, roleW, 20, 6)
  ctx.fillStyle = isUser ? palette.userPillBg : palette.assistantPillBg
  ctx.fill()
  ctx.fillStyle = isUser ? palette.userPillText : palette.assistantPillText
  ctx.fillText(card.roleLabel, pillX + 8, pillY + 14)
  pillX += roleW + 8

  if (card.delegatedBadge) {
    ctx.font = fontSpec(11, 600)
    const badgeW = Math.ceil(ctx.measureText(card.delegatedBadge).width) + 14
    drawRoundedRect(ctx, pillX, pillY + 0.5, badgeW, 19, 9.5)
    ctx.fillStyle = palette.badgeBg
    ctx.fill()
    ctx.fillStyle = palette.badgeText
    ctx.fillText(card.delegatedBadge, pillX + 7, pillY + 13.5)
    pillX += badgeW + 8
  }

  const metaChips = [card.modelLabel, card.timestamp].filter((v): v is string => Boolean(v))
  if (metaChips.length > 0) {
    ctx.font = fontSpec(11.5, 400)
    ctx.fillStyle = palette.muted
    ctx.fillText(metaChips.join(' · '), pillX, pillY + 14)
  }

  let cursorY = y + CARD_PAD_Y + 26
  const bodyX = cardX + CARD_PAD_X

  for (const block of card.blocks) {
    cursorY += block.topGap
    if (block.kind === 'code') {
      drawRoundedRect(ctx, bodyX, cursorY, card.contentWidth, block.height, 9)
      ctx.fillStyle = palette.codeBg
      ctx.fill()
      ctx.strokeStyle = palette.codeBorder
      ctx.lineWidth = 1
      ctx.stroke()

      if (block.headerHeight > 0) {
        ctx.save()
        drawRoundedRect(ctx, bodyX, cursorY, card.contentWidth, block.height, 9)
        ctx.clip()
        ctx.fillStyle = palette.codeHeaderBg
        ctx.fillRect(bodyX, cursorY, card.contentWidth, block.headerHeight)
        ctx.strokeStyle = palette.codeBorder
        ctx.beginPath()
        ctx.moveTo(bodyX, cursorY + block.headerHeight)
        ctx.lineTo(bodyX + card.contentWidth, cursorY + block.headerHeight)
        ctx.stroke()
        ctx.restore()
        ctx.font = fontSpec(11, 600, true)
        ctx.fillStyle = palette.muted
        ctx.fillText(block.lang, bodyX + 12, cursorY + 17)
      }

      ctx.font = fontSpec(12.5, 400, true)
      ctx.fillStyle = palette.codeText
      let codeY = cursorY + block.headerHeight + 21
      for (const codeLine of block.lines) {
        ctx.fillText(codeLine, bodyX + 12, codeY)
        codeY += 19.5
      }
      cursorY += block.height
      continue
    }

    if (block.kind === 'list-item') {
      ctx.font = fontSpec(14, 600)
      ctx.fillStyle = palette.accent
      ctx.fillText(block.marker, bodyX + 2, cursorY + 16)
      let lineY = cursorY + 16
      for (const line of block.lines) {
        drawInlineLine(ctx, line, bodyX + block.indent, lineY, 14, false, palette, palette.text)
        lineY += block.lineHeight
      }
      cursorY += block.height
      continue
    }

    if (block.kind === 'blockquote') {
      drawRoundedRect(ctx, bodyX, cursorY + 2, 3, Math.max(16, block.height - 4), 1.5)
      ctx.fillStyle = palette.quoteBar
      ctx.fill()
      let lineY = cursorY + 16
      for (const line of block.lines) {
        drawInlineLine(ctx, line, bodyX + 14, lineY, block.fontSize, false, palette, palette.muted)
        lineY += block.lineHeight
      }
      cursorY += block.height
      continue
    }

    let lineY = cursorY + (block.isHeading ? 18 : 16)
    for (const line of block.lines) {
      drawInlineLine(ctx, line, bodyX, lineY, block.fontSize, block.isHeading, palette, palette.text)
      lineY += block.lineHeight
    }
    cursorY += block.height
  }
}

function clampTitleLines(
  ctx: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
  maxLines = 2,
): readonly string[] {
  ctx.font = fontSpec(21, 700)
  const wrapped = wrapCanvasTextLines(title, maxWidth, s => ctx.measureText(s).width)
  if (wrapped.length <= maxLines) return wrapped
  const kept = wrapped.slice(0, maxLines)
  let last = kept[maxLines - 1]!
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
    const graphemes = splitGraphemes(last)
    graphemes.pop()
    last = graphemes.join('')
  }
  kept[maxLines - 1] = `${last.trimEnd()}…`
  return kept
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',')
  const mimeMatch = /^data:([^;]+);base64$/u.exec(parts[0] ?? '')
  const binary = atob(parts[1] ?? '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeMatch?.[1] ?? 'image/png' })
}

async function canvasToPngBlob(canvas: HTMLCanvasElement, dataUrl: string): Promise<Blob> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (blob) return blob
  }
  return dataUrlToBlob(dataUrl)
}

/**
 * Render selected conversation messages into a publication-grade, 100% client-side 2× Retina PNG
 * using only local HTML5 Canvas 2D and system fonts (zero network or external font dependencies).
 */
export async function renderMessagesShareImage(
  messages: readonly SelectableChatMessage[],
  meta: MessageBatchExportMeta,
  options?: ShareImageOptions,
): Promise<RenderedShareImage> {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    throw new Error('Canvas 2D rendering requires a browser document environment.')
  }

  const theme: MessageExportTheme = options?.theme === 'light' ? 'light' : 'dark'
  const palette = getShareCardPalette(theme)
  const scale = Math.max(1, Math.min(3, options?.scale ?? DEFAULT_SCALE))
  const logicalWidth = Math.max(420, Math.min(1200, Math.round(options?.maxWidth ?? DEFAULT_WIDTH)))
  const maxLogicalHeight = Math.max(
    400,
    Math.min(options?.maxHeight ?? DEFAULT_MAX_HEIGHT, Math.floor(MAX_CANVAS_PHYSICAL_DIM / scale)),
  )

  const measureCtx = document.createElement('canvas').getContext('2d')
  if (!measureCtx) throw new Error('Unable to acquire HTML5 Canvas 2D context.')

  const containerX = OUTER_PAD
  const containerW = logicalWidth - OUTER_PAD * 2
  const contentX = containerX + CONTAINER_PAD_X
  const contentW = containerW - CONTAINER_PAD_X * 2

  const titleLines = clampTitleLines(measureCtx, meta.sessionTitle.trim() || '未命名对话', contentW, 2)
  const subtitleText = [
    meta.runtimeLabel?.trim(),
    meta.modelLabel?.trim(),
    `${messages.length} 条消息`,
    formatExportTimestamp(options?.now ?? new Date()),
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ')

  const headerBrandH = 30
  const headerHeight = headerBrandH + 8 + titleLines.length * 30 + 6 + 22 + 18
  const footerHeight = 42
  const truncationNoticeH = 38

  const placedCards: LaidOutMessage[] = []
  let cardsTotalHeight = 0
  let truncatedCount = 0

  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!
    const cleaned = cleanDelegatedMessageText(message.text, message.isDelegated)
    const card = layoutMessageCard(
      measureCtx,
      {
        role: message.role,
        roleLabel: roleDisplayLabel(message.role),
        text: cleaned.text,
        delegatedBadge: cleaned.delegatedBadge,
        modelLabel: message.modelLabel,
        timestamp: message.timestamp,
      },
      contentW,
    )
    const gapBefore = placedCards.length > 0 ? CARD_GAP : 0
    const reservedTrunc = messages.length - (i + 1) > 0 ? truncationNoticeH + CARD_GAP : 0
    const projectedHeight = OUTER_PAD * 2 + CONTAINER_PAD_TOP + headerHeight + 20 + cardsTotalHeight + gapBefore
      + card.bubbleHeight + reservedTrunc + 20 + footerHeight + CONTAINER_PAD_BOTTOM
    if (projectedHeight > maxLogicalHeight && placedCards.length > 0) {
      truncatedCount = messages.length - i
      break
    }
    placedCards.push(card)
    cardsTotalHeight += gapBefore + card.bubbleHeight
  }

  const emptyStateH = placedCards.length === 0 ? 52 : 0
  const truncBlockH = truncatedCount > 0 ? CARD_GAP + truncationNoticeH : 0
  const containerHeight = CONTAINER_PAD_TOP + headerHeight + 20 + cardsTotalHeight + emptyStateH + truncBlockH + 20
    + footerHeight + CONTAINER_PAD_BOTTOM
  const logicalHeight = Math.min(maxLogicalHeight, OUTER_PAD * 2 + containerHeight)

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(logicalWidth * scale)
  canvas.height = Math.round(logicalHeight * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Unable to acquire HTML5 Canvas 2D rendering context.')
  ctx.scale(scale, scale)
  ctx.textBaseline = 'alphabetic'

  const outerGrad = ctx.createLinearGradient(0, 0, 0, logicalHeight)
  outerGrad.addColorStop(0, palette.outerBgTop)
  outerGrad.addColorStop(1, palette.outerBgBottom)
  ctx.fillStyle = outerGrad
  ctx.fillRect(0, 0, logicalWidth, logicalHeight)

  ctx.save()
  ctx.shadowColor = palette.containerShadow
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 8
  drawRoundedRect(ctx, containerX, OUTER_PAD, containerW, logicalHeight - OUTER_PAD * 2, 18)
  ctx.fillStyle = palette.containerBg
  ctx.fill()
  ctx.restore()

  drawRoundedRect(ctx, containerX, OUTER_PAD, containerW, logicalHeight - OUTER_PAD * 2, 18)
  ctx.strokeStyle = palette.containerBorder
  ctx.lineWidth = 1
  ctx.stroke()

  let y = OUTER_PAD + CONTAINER_PAD_TOP
  drawCordisXBadge(ctx, contentX, y, palette)
  ctx.font = fontSpec(12.5, 700)
  ctx.fillStyle = palette.accent
  ctx.fillText('CORDISX', contentX + 30, y + 15.5)

  const countPillText = `${messages.length} 条消息`
  ctx.font = fontSpec(11.5, 600)
  const countPillW = Math.ceil(ctx.measureText(countPillText).width) + 18
  drawRoundedRect(ctx, contentX + contentW - countPillW, y + 1, countPillW, 21, 10.5)
  ctx.fillStyle = palette.badgeBg
  ctx.fill()
  ctx.fillStyle = palette.badgeText
  ctx.fillText(countPillText, contentX + contentW - countPillW + 9, y + 15)

  y += headerBrandH + 8
  ctx.font = fontSpec(21, 700)
  ctx.fillStyle = palette.text
  for (const titleLine of titleLines) {
    ctx.fillText(titleLine, contentX, y + 21)
    y += 30
  }

  y += 6
  ctx.font = fontSpec(12.5, 400)
  ctx.fillStyle = palette.muted
  ctx.fillText(subtitleText, contentX, y + 14, contentW)
  y += 40

  ctx.strokeStyle = palette.divider
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(contentX, y)
  ctx.lineTo(contentX + contentW, y)
  ctx.stroke()
  y += 20

  if (placedCards.length === 0) {
    ctx.font = fontSpec(14, 400)
    ctx.fillStyle = palette.muted
    ctx.fillText('未选择任何消息', contentX, y + 28)
  } else {
    for (let i = 0; i < placedCards.length; i += 1) {
      if (i > 0) y += CARD_GAP
      drawMessageCard(ctx, placedCards[i]!, contentX, contentW, y, palette)
      y += placedCards[i]!.bubbleHeight
    }
  }

  if (truncatedCount > 0) {
    y += CARD_GAP
    drawRoundedRect(ctx, contentX, y, contentW, truncationNoticeH, 10)
    ctx.fillStyle = palette.badgeBg
    ctx.fill()
    ctx.font = fontSpec(12.5, 600)
    ctx.fillStyle = palette.badgeText
    const truncLabel = `… 还有 ${truncatedCount} 条消息未展示`
    ctx.fillText(truncLabel, contentX + (contentW - ctx.measureText(truncLabel).width) / 2, y + 23.5)
  }

  const footerTop = logicalHeight - OUTER_PAD - CONTAINER_PAD_BOTTOM - footerHeight
  ctx.strokeStyle = palette.divider
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(contentX, footerTop)
  ctx.lineTo(contentX + contentW, footerTop)
  ctx.stroke()

  const footerText = `Generated by CordisX · ${messages.length} messages`
  ctx.font = fontSpec(12, 500)
  ctx.fillStyle = palette.muted
  ctx.fillText(footerText, contentX + (contentW - ctx.measureText(footerText).width) / 2, footerTop + 28)

  const dataUrl = canvas.toDataURL('image/png')
  const blob = await canvasToPngBlob(canvas, dataUrl)
  return { blob, dataUrl, width: canvas.width, height: canvas.height, truncatedCount }
}

/**
 * Copy a PNG Blob to the user's clipboard using the standard Clipboard API.
 * Write-only; returns `'unsupported'` cleanly without throwing when unsupported or denied.
 */
export async function copyPngBlobToClipboard(blob: Blob): Promise<'copied' | 'unsupported'> {
  const clipboard = globalThis.navigator?.clipboard
  const ClipboardItemCtor = globalThis.ClipboardItem
  if (!clipboard || typeof clipboard.write !== 'function' || typeof ClipboardItemCtor !== 'function') {
    return 'unsupported'
  }
  try {
    await clipboard.write([new ClipboardItemCtor({ 'image/png': blob })])
    return 'copied'
  } catch {
    return 'unsupported'
  }
}
