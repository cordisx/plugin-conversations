import type { ReadableUserFile } from './composer-file-queue.js'
import type { ConversationPaneReviewComment } from './conversation-pane-contract.js'
import type { PendingUiReviewComment } from './ui-review-comments.js'

const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\r\n\s]+)$/u

export type DecodedReviewScreenshot =
  | {
    readonly ok: true
    readonly file: File | ReadableUserFile
    readonly bytes: Uint8Array
    readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp'
    readonly byteLength: number
  }
  | { readonly ok: false; readonly reason: 'invalid-data-url' | 'empty' }

export type ReviewCommentEnqueueResult = {
  readonly item?: PendingUiReviewComment
  readonly count: number
  readonly limitReached: boolean
}

export type ReviewCommentStoreTarget = {
  readonly enqueue: (
    payload: Omit<ConversationPaneReviewComment, 'mode'> & { readonly paneId?: string },
  ) => ReviewCommentEnqueueResult
  readonly triggerSend?: () => Promise<boolean | void>
  readonly onDraftAdded?: (count: number) => void
  readonly onSent?: () => void
  readonly onLimitReached?: () => void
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

/** Decode an annotated screenshot data URL from a right-pane review comment into an uploadable file and raw bytes. */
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
    bytes: copyBuffer,
    mediaType,
    byteLength: bytes.byteLength,
  }
}

/**
 * Deliver a structured `ConversationPaneReviewComment` from any right-side pane into the unified
 * per-conversation pending UI review comment store without mutating composer text, quotes, or files:
 * - `mode: 'draft'` (default): enqueue only and notify pending count (never steals focus from the pane).
 * - `mode: 'send'`: enqueue into the pending store and immediately trigger the active composer's unified
 *   splice-on-send pipeline.
 */
export async function submitPaneReviewComment(
  payload: ConversationPaneReviewComment,
  target: ReviewCommentStoreTarget,
  meta?: { readonly paneId?: string },
): Promise<{
  readonly mode: 'draft' | 'send'
  readonly added: boolean
  readonly sent: boolean
  readonly count: number
  readonly limitReached: boolean
}> {
  const mode = payload.mode === 'send' ? 'send' : 'draft'
  const { mode: _ignoredMode, ...commentPayload } = payload
  const enqueued = target.enqueue({
    ...commentPayload,
    ...(meta?.paneId ? { paneId: meta.paneId } : {}),
  })
  if (enqueued.limitReached) {
    target.onLimitReached?.()
    return { mode, added: false, sent: false, count: enqueued.count, limitReached: true }
  }
  if (mode === 'send' && target.triggerSend) {
    const result = await target.triggerSend()
    if (result !== false) {
      target.onSent?.()
      return { mode: 'send', added: true, sent: true, count: enqueued.count, limitReached: false }
    }
    return { mode: 'send', added: true, sent: false, count: enqueued.count, limitReached: false }
  }
  target.onDraftAdded?.(enqueued.count)
  return { mode: 'draft', added: true, sent: false, count: enqueued.count, limitReached: false }
}
