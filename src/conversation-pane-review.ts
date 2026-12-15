import type { ReadableUserFile } from './composer-file-queue.js'
import type { ConversationPaneReviewComment } from './conversation-pane-contract.js'
import { formatQuotedExcerpt } from './message-interactions.js'
import { MAX_QUOTE_FULL_TEXT_CHARS, MAX_QUOTE_ORIGIN_CHARS, MAX_QUOTE_ROLE_LABEL_CHARS } from './quote-attachment.js'
import type { ComposerQuoteInput } from './use-composer-quotes.js'

const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\r\n\s]+)$/u
const MAX_REVIEW_STYLES = 12
const MAX_REVIEW_SNIPPET_CHARS = 1_600
const MAX_REVIEW_URL_CHARS = 300

export type DecodedReviewScreenshot =
  | {
    readonly ok: true
    readonly file: File | ReadableUserFile
    readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp'
    readonly byteLength: number
  }
  | { readonly ok: false; readonly reason: 'invalid-data-url' | 'empty' }

export type ReviewCommentQuotePayload = {
  readonly quoteInput: ComposerQuoteInput
  readonly commentText: string
  readonly hasStructuredContext: boolean
  readonly fullDirectMessage: string
}

export type ReviewCommentComposerTarget = {
  readonly getDraftText: () => string
  readonly setDraftText: (nextText: string) => void
  readonly addQuote: (input: ComposerQuoteInput) => boolean
  readonly enqueueFiles?: (files: readonly (File | ReadableUserFile)[]) => Promise<{ readonly attached: boolean }>
  readonly sendDirect?: (text: string) => Promise<void>
  readonly sendCurrentComposer?: () => Promise<void>
  readonly focusComposer?: () => void
  readonly onDraftAdded?: () => void
  readonly onSent?: () => void
  readonly onImageAttachWarning?: () => void
}

function collapseSpaces(value: string, maxChars: number): string {
  const cleaned = value.replace(/\s+/gu, ' ').trim()
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function sanitizeFileSlug(paneType: string): string {
  const slug = paneType.toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 32)
  return slug || 'pane'
}

function decodeBase64ToBytes(base64Raw: string): Uint8Array | undefined {
  const compact = base64Raw.replace(/\s+/gu, '')
  if (!compact) return undefined
  try {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(compact, 'base64')
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    }
    if (typeof atob === 'function') {
      const binary = atob(compact)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i)
      }
      return bytes
    }
  } catch { /* Invalid base64 payload. */ }
  return undefined
}

/** Decode an annotated screenshot data URL from a right-pane review comment into an attachable file. */
export function decodeReviewScreenshotDataUrl(
  dataUrl: string,
  paneType: string,
): DecodedReviewScreenshot {
  const trimmed = typeof dataUrl === 'string' ? dataUrl.trim() : ''
  const match = DATA_URL_IMAGE_RE.exec(trimmed)
  if (!match) return { ok: false, reason: 'invalid-data-url' }
  const rawMime = match[1]!
  const mediaType: 'image/png' | 'image/jpeg' | 'image/webp' = rawMime === 'image/jpg'
    ? 'image/jpeg'
    : rawMime as 'image/png' | 'image/jpeg' | 'image/webp'
  const bytes = decodeBase64ToBytes(match[2]!)
  if (!bytes || bytes.byteLength === 0) return { ok: false, reason: 'empty' }
  const ext = mediaType === 'image/jpeg' ? 'jpg' : mediaType === 'image/webp' ? 'webp' : 'png'
  const fileName = `review-${sanitizeFileSlug(paneType)}-${Date.now()}.${ext}`
  const copyBuffer = new Uint8Array(bytes.byteLength)
  copyBuffer.set(bytes)
  const arrayBuffer = copyBuffer.buffer
  const file: File | ReadableUserFile = typeof File === 'function'
    ? new File([arrayBuffer], fileName, { type: mediaType })
    : {
      name: fileName,
      type: mediaType,
      size: bytes.byteLength,
      arrayBuffer: async () => arrayBuffer.slice(0),
    }
  return {
    ok: true,
    file,
    mediaType,
    byteLength: bytes.byteLength,
  }
}

/** Build structured composer quote metadata and direct-send Markdown from a pane review comment. */
export function buildReviewCommentQuotePayload(
  payload: ConversationPaneReviewComment,
): ReviewCommentQuotePayload {
  const paneTitle = collapseSpaces(payload.paneTitle || payload.paneType || 'Pane', 48)
  const targetLabel = payload.targetLabel ? collapseSpaces(payload.targetLabel, 36) : ''
  const roleLabel = collapseSpaces(
    targetLabel ? `${paneTitle} · ${targetLabel}` : paneTitle,
    MAX_QUOTE_ROLE_LABEL_CHARS,
  )

  const originParts: string[] = [`pane:${collapseSpaces(payload.paneType || 'custom', 40)}`]
  if (payload.targetNodeId?.trim()) {
    originParts.push(`node:${collapseSpaces(payload.targetNodeId, 48)}`)
  }
  if (payload.sourceUrl?.trim()) {
    originParts.push(collapseSpaces(payload.sourceUrl, 120))
  }
  const originSummary = collapseSpaces(originParts.join(' · '), MAX_QUOTE_ORIGIN_CHARS)

  const contextLines: string[] = []
  if (payload.sourceUrl?.trim()) {
    contextLines.push(`URL: ${collapseSpaces(payload.sourceUrl, MAX_REVIEW_URL_CHARS)}`)
  }
  if (payload.targetNodeId?.trim()) {
    contextLines.push(`Node: ${collapseSpaces(payload.targetNodeId, 80)}`)
  }
  if (targetLabel) {
    contextLines.push(`Target: ${targetLabel}`)
  }
  if (payload.selector?.trim()) {
    contextLines.push(`Selector: \`${collapseSpaces(payload.selector, 220)}\``)
  }
  if (payload.bounds) {
    const { x, y, width, height } = payload.bounds
    if ([x, y, width, height].every(n => typeof n === 'number' && Number.isFinite(n))) {
      contextLines.push(
        `Bounds: (${Math.round(x)}, ${Math.round(y)}) ${Math.round(width)}×${Math.round(height)}`,
      )
    }
  }
  if (payload.computedStyles && typeof payload.computedStyles === 'object') {
    const entries = Object.entries(payload.computedStyles)
      .filter(([k, v]) => k.trim().length > 0 && typeof v === 'string' && v.trim().length > 0)
      .slice(0, MAX_REVIEW_STYLES)
    if (entries.length > 0) {
      const formatted = entries.map(([k, v]) => `${k.trim()}: ${collapseSpaces(v, 64)}`).join('; ')
      contextLines.push(`Styles: ${formatted}`)
    }
  }
  const normalizedSnippet = payload.domSnippet?.replace(/\r\n/gu, '\n').trim() ?? ''
  if (normalizedSnippet) {
    const boundedSnippet = normalizedSnippet.length > MAX_REVIEW_SNIPPET_CHARS
      ? `${normalizedSnippet.slice(0, MAX_REVIEW_SNIPPET_CHARS - 1).trimEnd()}…`
      : normalizedSnippet
    contextLines.push(contextLines.length > 0 ? `\n${boundedSnippet}` : boundedSnippet)
  }

  const commentText = payload.comment.replace(/\r\n/gu, '\n').trim()
  const hasStructuredContext = contextLines.length > 0
  const rawExcerpt = hasStructuredContext
    ? contextLines.join('\n')
    : commentText || paneTitle
  const excerpt = rawExcerpt.length > MAX_QUOTE_FULL_TEXT_CHARS
    ? `${rawExcerpt.slice(0, MAX_QUOTE_FULL_TEXT_CHARS - 1).trimEnd()}…`
    : rawExcerpt

  const quoteBlock = formatQuotedExcerpt(excerpt, {
    speakerLabel: roleLabel,
    originSummary,
  })
  const fullDirectMessage = hasStructuredContext && commentText
    ? `${quoteBlock}\n\n${commentText}`
    : quoteBlock

  return {
    quoteInput: {
      excerpt,
      roleLabel,
      originSummary,
    },
    commentText,
    hasStructuredContext,
    fullDirectMessage,
  }
}

function appendCommentAfterDraft(currentText: string, commentText: string): string {
  if (!commentText) return currentText
  if (!currentText.trim()) return commentText
  const separator = currentText.endsWith('\n') ? '' : currentText.endsWith(' ') ? '' : ' '
  return `${currentText}${separator}${commentText}`
}

/**
 * Deliver a structured `ConversationPaneReviewComment` from any right-side pane directly into
 * the active left composer (quote chips + optional screenshot attachment + comment text), either
 * as an editable draft (`mode: 'draft'`) or immediate send (`mode: 'send'`).
 */
export async function applyReviewCommentToComposer(
  payload: ConversationPaneReviewComment,
  target: ReviewCommentComposerTarget,
): Promise<{ readonly mode: 'draft' | 'send'; readonly attachedScreenshot: boolean }> {
  const mode = payload.mode === 'send' ? 'send' : 'draft'
  const built = buildReviewCommentQuotePayload(payload)

  let attachedScreenshot = false
  let screenshotAttempted = false
  if (payload.screenshotDataUrl?.trim()) {
    screenshotAttempted = true
    const decoded = decodeReviewScreenshotDataUrl(payload.screenshotDataUrl, payload.paneType)
    if (decoded.ok && target.enqueueFiles) {
      const outcome = await target.enqueueFiles([decoded.file])
      attachedScreenshot = outcome.attached
    }
    if (!attachedScreenshot) {
      target.onImageAttachWarning?.()
    }
  }

  if (mode === 'send' && !attachedScreenshot && target.sendDirect) {
    await target.sendDirect(built.fullDirectMessage)
    target.onSent?.()
    return { mode: 'send', attachedScreenshot: false }
  }

  const added = target.addQuote(built.quoteInput)
  if (built.commentText && (built.hasStructuredContext || !added)) {
    const nextDraft = appendCommentAfterDraft(target.getDraftText(), built.commentText)
    target.setDraftText(nextDraft)
  }

  if (mode === 'send' && target.sendCurrentComposer) {
    await target.sendCurrentComposer()
    target.onSent?.()
    return { mode: 'send', attachedScreenshot: screenshotAttempted && attachedScreenshot }
  }

  target.focusComposer?.()
  target.onDraftAdded?.()
  return { mode: 'draft', attachedScreenshot: screenshotAttempted && attachedScreenshot }
}
