import {
  cleanDelegatedMessageText,
  formatExportTimestamp,
  type MessageBatchExportMeta,
  type MessageExportTheme,
  type SelectableChatMessage,
} from './message-batch-export.js'
import {
  fontSpec,
  getShareCardPalette,
  INLINE_CODE_PAD_X,
  type LaidOutInlineLine,
  type LaidOutMessage,
  layoutMessageCard,
  type ShareCardPalette,
  splitGraphemes,
  TIMESTAMP_GAP,
  wrapCanvasTextLines,
} from './message-share-layout.js'
import { generateQrCode, type QrMatrix } from './qr-code.js'

export {
  type CardMarkdownBlock,
  type InlineSpan,
  type InlineSpanKind,
  layoutMessageCard,
  parseInlineSpans,
  parseMarkdownBlocksForCard,
  wrapCanvasTextLines,
} from './message-share-layout.js'
export { generateQrCode, type QrEccLevel, type QrMatrix } from './qr-code.js'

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
const CONTAINER_PAD_X = 30
const CONTAINER_PAD_TOP = 28
const CONTAINER_PAD_BOTTOM = 22
const MESSAGE_GAP = 18
const QR_BOX_SIZE = 92
const QR_HEADER_GAP = 20

type BrandSegment = {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly width: number
  readonly depth: number
}

let cachedBrandSegments: readonly BrandSegment[] | undefined

/**
 * Compute the exact 3D three-ring spherical geometry of the official CordisX brand mark
 * (`cordisx-mark-dark.svg` / `cordisx-mark-light.svg`, 1024×1024 viewBox, painter-sorted by depth).
 */
function getOfficialBrandSegments(): readonly BrandSegment[] {
  if (cachedBrandSegments) return cachedBrandSegments
  const center = 512
  const radius = 340
  const baseWidth = 56
  const tilt = (64.8 * Math.PI) / 180
  const steps = 180
  const configs = [
    { axis: null, direction: 0, distance: Number.POSITIVE_INFINITY },
    { axis: (135 * Math.PI) / 180, direction: 1, distance: 4040 },
    { axis: (45 * Math.PI) / 180, direction: -1, distance: 4500 },
  ] as const

  const rotate = (x: number, y: number, axisAngle: number, angle: number) => {
    const ux = Math.cos(axisAngle)
    const uy = Math.sin(axisAngle)
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const dot = ux * x + uy * y
    return {
      x: x * c + ux * dot * (1 - c),
      y: y * c + uy * dot * (1 - c),
      z: (ux * y - uy * x) * s,
    }
  }

  const segments: BrandSegment[] = []
  for (const cfg of configs) {
    for (let i = 0; i < steps; i += 1) {
      const t1 = (i / steps) * Math.PI * 2
      const t2 = ((i + 1) / steps) * Math.PI * 2
      const x1 = radius * Math.cos(t1)
      const y1 = radius * Math.sin(t1)
      const x2 = radius * Math.cos(t2)
      const y2 = radius * Math.sin(t2)
      if (cfg.axis === null) {
        segments.push({
          x1: center + x1,
          y1: center + y1,
          x2: center + x2,
          y2: center + y2,
          width: baseWidth,
          depth: 0,
        })
        continue
      }
      const angle = cfg.direction * tilt
      const p1 = rotate(x1, y1, cfg.axis, angle)
      const p2 = rotate(x2, y2, cfg.axis, angle)
      const s1 = cfg.distance / (cfg.distance - p1.z)
      const s2 = cfg.distance / (cfg.distance - p2.z)
      const depth = (p1.z + p2.z) / 2
      const width = baseWidth * (cfg.distance / (cfg.distance - depth))
      segments.push({
        x1: center + p1.x * s1,
        y1: center + p1.y * s1,
        x2: center + p2.x * s2,
        y2: center + p2.y * s2,
        width,
        depth,
      })
    }
  }

  segments.sort((a, b) => a.depth - b.depth)
  cachedBrandSegments = segments
  return segments
}

function clampByte(value: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, value)))
}

function hexByte(value: number): string {
  return clampByte(value, 0, 255).toString(16).padStart(2, '0')
}

function brandSegmentColor(width: number, theme: MessageExportTheme): string {
  const baseWidth = 56
  if (theme === 'dark') {
    const mid = Math.min(252, Math.max(123, 188 + (width - baseWidth) * 15.4))
    return `#${hexByte(mid - 2)}${hexByte(mid)}${hexByte(mid + 2)}`
  }
  const mid = Math.min(139, Math.max(3, 71 - (width - baseWidth) * 16.5))
  const channel = hexByte(mid)
  return `#${channel}${channel}${channel}`
}

/** Draw the exact official CordisX 3-ring spherical mark directly onto Canvas 2D (100% offline). */
function drawOfficialCordisXMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  theme: MessageExportTheme,
): void {
  const segments = getOfficialBrandSegments()
  // Crop the 1024×1024 viewBox's outer padding (rings span 144..880) so the visible sphere fills `size`.
  const viewMin = 136
  const viewSpan = 752
  const factor = size / viewSpan

  ctx.save()
  ctx.translate(x - viewMin * factor, y - viewMin * factor)
  ctx.scale(factor, factor)
  ctx.lineCap = 'round'
  for (const seg of segments) {
    ctx.beginPath()
    ctx.moveTo(seg.x1, seg.y1)
    ctx.lineTo(seg.x2, seg.y2)
    ctx.strokeStyle = brandSegmentColor(seg.width, theme)
    ctx.lineWidth = seg.width
    ctx.stroke()
  }
  ctx.restore()
}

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

function tryBuildHeaderQr(sessionUrl?: string): QrMatrix | undefined {
  const normalized = sessionUrl?.trim()
  if (!normalized) return undefined
  try {
    const byteLen = new TextEncoder().encode(normalized).length
    // Prefer ECC M for typical URLs; automatically use ECC L for longer URLs to keep modules chunky & crisp.
    return generateQrCode(normalized, { ecc: byteLen <= 106 ? 'M' : 'L', quietZone: 2 })
  } catch {
    return undefined
  }
}

/**
 * Draw a crisp, phone-scannable QR code on a rounded white card backing.
 * Snaps module coordinates to exact physical pixels so 2× Retina exports have zero subpixel blur.
 */
function drawHeaderQrCode(
  ctx: CanvasRenderingContext2D,
  qr: QrMatrix,
  x: number,
  y: number,
  boxSize: number,
  scale: number,
  palette: ShareCardPalette,
): void {
  drawRoundedRect(ctx, x, y, boxSize, boxSize, 10)
  ctx.fillStyle = palette.qrBg
  ctx.fill()
  ctx.strokeStyle = palette.qrBorder
  ctx.lineWidth = 1
  ctx.stroke()

  const boxPhys = Math.round(boxSize * scale)
  const modulePhys = Math.max(1, Math.floor(boxPhys / (qr.size + qr.quietZone * 2)))
  const qrPhys = qr.size * modulePhys
  const originX = Math.round(x * scale + (boxPhys - qrPhys) / 2)
  const originY = Math.round(y * scale + (boxPhys - qrPhys) / 2)

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = palette.qrFg
  for (let row = 0; row < qr.size; row += 1) {
    const py = originY + row * modulePhys
    for (let col = 0; col < qr.size; col += 1) {
      if (qr.modules[row * qr.size + col]) {
        ctx.fillRect(originX + col * modulePhys, py, modulePhys, modulePhys)
      }
    }
  }
  ctx.restore()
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
  inlineCodeBg: string,
): void {
  let cursorX = startX
  for (const token of line.tokens) {
    if (token.kind === 'code') {
      const codeFontSize = Math.max(11.5, fontSize - 1.5)
      drawRoundedRect(ctx, cursorX, baselineY - fontSize + 1, token.width, fontSize + 4, 4)
      ctx.fillStyle = inlineCodeBg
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
  const isSystem = card.role === 'system'
  const cardX = isUser ? contentX + (contentWidth - card.bubbleWidth) : contentX

  // Optional third-party platform source caption strictly ABOVE the bubble (omitted for own-platform messages).
  if (card.externalSource) {
    ctx.font = fontSpec(11, 500)
    ctx.fillStyle = palette.muted
    const srcW = ctx.measureText(card.externalSource).width
    const srcX = isUser ? cardX + card.bubbleWidth - srcW - 2 : cardX + 2
    ctx.fillText(card.externalSource, srcX, y + 12)
  }

  const bubbleY = y + card.sourceHeight

  if (isUser) {
    drawRoundedRect(ctx, cardX, bubbleY, card.bubbleWidth, card.bubbleHeight, 14)
    ctx.fillStyle = palette.userBg
    ctx.fill()
  } else if (isSystem) {
    drawRoundedRect(ctx, cardX, bubbleY, card.bubbleWidth, card.bubbleHeight, 12)
    ctx.fillStyle = palette.systemBg
    ctx.fill()
    ctx.strokeStyle = palette.systemBorder
    ctx.lineWidth = 1
    ctx.stroke()
  }
  // Assistant messages render as clean borderless prose directly on the main card surface (1:1 real UI parity).

  let cursorY = bubbleY + card.padY
  const bodyX = cardX + card.padX
  const inlineCodeBg = isUser ? palette.userInlineCodeBg : palette.inlineCodeBg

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
      ctx.fillStyle = palette.listMarker
      ctx.fillText(block.marker, bodyX + 2, cursorY + 16)
      let lineY = cursorY + 16
      for (const line of block.lines) {
        drawInlineLine(ctx, line, bodyX + block.indent, lineY, 14, false, palette, palette.text, inlineCodeBg)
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
        drawInlineLine(ctx, line, bodyX + 14, lineY, block.fontSize, false, palette, palette.muted, inlineCodeBg)
        lineY += block.lineHeight
      }
      cursorY += block.height
      continue
    }

    let lineY = cursorY + (block.isHeading ? 18 : 16)
    for (const line of block.lines) {
      drawInlineLine(ctx, line, bodyX, lineY, block.fontSize, block.isHeading, palette, palette.text, inlineCodeBg)
      lineY += block.lineHeight
    }
    cursorY += block.height
  }

  // Timestamp strictly OUTSIDE directly below the bubble at bottom-right.
  if (card.timestamp) {
    ctx.font = fontSpec(11, 400)
    ctx.fillStyle = palette.timestamp
    const tsW = ctx.measureText(card.timestamp).width
    const rightEdge = cardX + card.bubbleWidth - 2
    ctx.fillText(card.timestamp, rightEdge - tsW, bubbleY + card.bubbleHeight + TIMESTAMP_GAP + 10)
  }
}

function clampTitleLines(
  ctx: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
  maxLines = 2,
): readonly string[] {
  ctx.font = fontSpec(20, 700)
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
 * with 1:1 visual parity to CordisX Web Chat (official brand mark, optional scannable QR code,
 * borderless assistant prose, neutral user bubbles, and outside bottom-right timestamps).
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

  const headerQr = tryBuildHeaderQr(meta.sessionUrl)
  const headerTextW = headerQr ? contentW - QR_BOX_SIZE - QR_HEADER_GAP : contentW

  const titleLines = clampTitleLines(measureCtx, meta.sessionTitle.trim() || '未命名对话', headerTextW, 2)
  const subtitleText = `${messages.length} 条消息 · ${formatExportTimestamp(options?.now ?? new Date())}`

  const brandRowH = 26
  const leftHeaderH = brandRowH + 10 + titleLines.length * 28 + 6 + 18
  const headerHeight = Math.max(leftHeaderH, headerQr ? QR_BOX_SIZE : 0) + 18
  const footerHeight = 38
  const truncationNoticeH = 36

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
        text: cleaned.text,
        externalSource: message.externalSource,
        timestamp: message.timestamp,
      },
      contentW,
    )
    const gapBefore = placedCards.length > 0 ? MESSAGE_GAP : 0
    const reservedTrunc = messages.length - (i + 1) > 0 ? truncationNoticeH + MESSAGE_GAP : 0
    const projectedHeight = OUTER_PAD * 2 + CONTAINER_PAD_TOP + headerHeight + 22 + cardsTotalHeight + gapBefore
      + card.totalHeight + reservedTrunc + 20 + footerHeight + CONTAINER_PAD_BOTTOM
    if (projectedHeight > maxLogicalHeight && placedCards.length > 0) {
      truncatedCount = messages.length - i
      break
    }
    placedCards.push(card)
    cardsTotalHeight += gapBefore + card.totalHeight
  }

  const emptyStateH = placedCards.length === 0 ? 52 : 0
  const truncBlockH = truncatedCount > 0 ? MESSAGE_GAP + truncationNoticeH : 0
  const containerHeight = CONTAINER_PAD_TOP + headerHeight + 22 + cardsTotalHeight + emptyStateH + truncBlockH + 20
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

  const headerTop = OUTER_PAD + CONTAINER_PAD_TOP
  drawOfficialCordisXMark(ctx, contentX, headerTop + 1, 22, theme)
  ctx.font = fontSpec(14, 600)
  ctx.fillStyle = palette.text
  ctx.fillText('CordisX', contentX + 30, headerTop + 17)

  if (headerQr) {
    drawHeaderQrCode(ctx, headerQr, contentX + contentW - QR_BOX_SIZE, headerTop, QR_BOX_SIZE, scale, palette)
  }

  let textY = headerTop + brandRowH + 10
  ctx.font = fontSpec(20, 700)
  ctx.fillStyle = palette.text
  for (const titleLine of titleLines) {
    ctx.fillText(titleLine, contentX, textY + 20)
    textY += 28
  }

  textY += 6
  ctx.font = fontSpec(12.5, 400)
  ctx.fillStyle = palette.muted
  ctx.fillText(subtitleText, contentX, textY + 13, headerTextW)

  let y = headerTop + headerHeight
  ctx.strokeStyle = palette.divider
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(contentX, y)
  ctx.lineTo(contentX + contentW, y)
  ctx.stroke()
  y += 22

  if (placedCards.length === 0) {
    ctx.font = fontSpec(14, 400)
    ctx.fillStyle = palette.muted
    ctx.fillText('未选择任何消息', contentX, y + 28)
  } else {
    for (let i = 0; i < placedCards.length; i += 1) {
      if (i > 0) y += MESSAGE_GAP
      drawMessageCard(ctx, placedCards[i]!, contentX, contentW, y, palette)
      y += placedCards[i]!.totalHeight
    }
  }

  if (truncatedCount > 0) {
    y += MESSAGE_GAP
    drawRoundedRect(ctx, contentX, y, contentW, truncationNoticeH, 10)
    ctx.fillStyle = palette.noticeBg
    ctx.fill()
    ctx.font = fontSpec(12.5, 500)
    ctx.fillStyle = palette.noticeText
    const truncLabel = `… 还有 ${truncatedCount} 条消息未展示`
    ctx.fillText(truncLabel, contentX + (contentW - ctx.measureText(truncLabel).width) / 2, y + 22.5)
  }

  const footerTop = logicalHeight - OUTER_PAD - CONTAINER_PAD_BOTTOM - footerHeight
  ctx.strokeStyle = palette.divider
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(contentX, footerTop)
  ctx.lineTo(contentX + contentW, footerTop)
  ctx.stroke()

  const footerText = 'Generated by CordisX'
  ctx.font = fontSpec(11.5, 500)
  ctx.fillStyle = palette.muted
  ctx.fillText(footerText, contentX + (contentW - ctx.measureText(footerText).width) / 2, footerTop + 26)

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
