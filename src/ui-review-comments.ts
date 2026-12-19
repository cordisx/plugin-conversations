import {
  type StagedTurnFile,
  TURN_FILE_MAX_BYTES,
  TURN_FILES_MAX_COUNT,
  TURN_FILES_MAX_TOTAL_BYTES,
  validateAndEncodeTurnFile,
} from './composer-attachments.js'
import type {
  ConversationPanePendingReviewComment,
  ConversationPaneReviewComment,
} from './conversation-pane-contract.js'
import { decodeReviewScreenshotDataUrl } from './conversation-pane-review.js'
import {
  type CordisXStagedAttachment,
  removeStagedAttachmentOnHost,
  supportsPathBasedAttachments,
  uploadStagedAttachment,
} from './staged-attachments.js'

export const NEW_CHAT_REVIEW_CONVERSATION_KEY = 'new-chat' as const
export const MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION = 20
export const MAX_OUTGOING_REVIEW_TEXT_CHARS = 24_000

const MAX_URL_CHARS = 300
const MAX_SELECTOR_CHARS = 220
const MAX_TARGET_LABEL_CHARS = 200
const MAX_ELEMENT_TEXT_CHARS = 400
const MAX_STYLE_ENTRIES = 12
const MAX_STYLE_VALUE_CHARS = 64
const MAX_COMMENT_CHARS = 2_000

export interface PendingUiReviewComment extends ConversationPanePendingReviewComment {
  readonly conversationKey: string
}

export type UiReviewCommentStoreState = Readonly<Record<string, readonly PendingUiReviewComment[]>>

export type AddPendingUiReviewCommentInput = Omit<ConversationPaneReviewComment, 'mode'> & {
  readonly paneId?: string
  readonly id?: string
  readonly createdAt?: number
}

export interface PreparedReviewSendAttachments {
  readonly uploadedStagedAttachments: readonly CordisXStagedAttachment[]
  readonly legacyTurnFiles: readonly StagedTurnFile[]
  readonly screenshotNoteById: ReadonlyMap<string, string>
  readonly failedScreenshotCount: number
}

const EMPTY_LIST: readonly PendingUiReviewComment[] = []

function collapseInlineSpaces(value: string, maxChars: number): string {
  const cleaned = value.replace(/\s+/gu, ' ').trim()
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function escapeQuotedFieldValue(value: string, maxChars: number): string {
  return collapseInlineSpaces(value, maxChars).replace(/"/gu, "'")
}

function normalizeCommentBody(raw: string): string {
  const normalized = raw.replace(/\r\n/gu, '\n').trim()
  if (normalized.length <= MAX_COMMENT_CHARS) return normalized
  return `${normalized.slice(0, MAX_COMMENT_CHARS - 1).trimEnd()}…`
}

/** Resolve the per-conversation key used to scope pending UI review comments (`activeConversationId ?? 'new-chat'`). */
export function resolveUiReviewConversationKey(activeConversationId: string | null | undefined): string {
  const trimmed = typeof activeConversationId === 'string' ? activeConversationId.trim() : ''
  return trimmed || NEW_CHAT_REVIEW_CONVERSATION_KEY
}

/** Return the ordered pending UI review comments for a single conversation scope. */
export function listPendingUiReviewComments(
  state: UiReviewCommentStoreState,
  conversationKey: string,
): readonly PendingUiReviewComment[] {
  return state[conversationKey] ?? EMPTY_LIST
}

/** Return true when any pending UI review comment carries an in-memory crop screenshot data URL. */
export function hasPendingUiReviewScreenshots(items: readonly PendingUiReviewComment[]): boolean {
  return items.some(item => typeof item.screenshotDataUrl === 'string' && item.screenshotDataUrl.trim().length > 0)
}

/** Append one pending UI review comment to a conversation scope (bounded at 20 items per conversation). */
export function addPendingUiReviewComment(
  state: UiReviewCommentStoreState,
  conversationKey: string,
  input: AddPendingUiReviewCommentInput,
): {
  readonly state: UiReviewCommentStoreState
  readonly item?: PendingUiReviewComment
  readonly count: number
  readonly limitReached: boolean
} {
  const existing = state[conversationKey] ?? EMPTY_LIST
  if (existing.length >= MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION) {
    return { state, count: existing.length, limitReached: true }
  }
  const normalizedComment = normalizeCommentBody(input.comment ?? '')
  const item: PendingUiReviewComment = {
    id: input.id?.trim() || crypto.randomUUID(),
    conversationKey,
    createdAt: typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) ? input.createdAt : Date.now(),
    ...(input.paneId?.trim() ? { paneId: input.paneId.trim() } : {}),
    paneType: input.paneType.trim() || 'custom',
    paneTitle: input.paneTitle.trim() || input.paneType.trim() || 'Pane',
    ...(input.sourceUrl?.trim() ? { sourceUrl: input.sourceUrl.trim() } : {}),
    ...(input.targetNodeId?.trim() ? { targetNodeId: input.targetNodeId.trim() } : {}),
    ...(input.targetLabel?.trim() ? { targetLabel: input.targetLabel.trim() } : {}),
    ...(input.selector?.trim() ? { selector: input.selector.trim() } : {}),
    ...(input.domSnippet?.trim() ? { domSnippet: input.domSnippet.replace(/\r\n/gu, '\n').trim() } : {}),
    ...(input.computedStyles ? { computedStyles: { ...input.computedStyles } } : {}),
    ...(input.bounds ? { bounds: { ...input.bounds } } : {}),
    ...(input.screenshotDataUrl?.trim() ? { screenshotDataUrl: input.screenshotDataUrl.trim() } : {}),
    comment: normalizedComment,
  }
  const nextList = [...existing, item]
  return {
    state: { ...state, [conversationKey]: nextList },
    item,
    count: nextList.length,
    limitReached: false,
  }
}

/** Update the text of one pending UI review comment in a conversation scope. */
export function updatePendingUiReviewComment(
  state: UiReviewCommentStoreState,
  conversationKey: string,
  id: string,
  comment: string,
  now = Date.now(),
): UiReviewCommentStoreState {
  const existing = state[conversationKey]
  if (!existing?.length) return state
  const normalized = normalizeCommentBody(comment)
  if (!normalized) return state
  let changed = false
  const nextList = existing.map(item => {
    if (item.id !== id) return item
    changed = true
    return { ...item, comment: normalized, updatedAt: now }
  })
  return changed ? { ...state, [conversationKey]: nextList } : state
}

/** Remove one pending UI review comment by ID from a conversation scope. */
export function removePendingUiReviewComment(
  state: UiReviewCommentStoreState,
  conversationKey: string,
  id: string,
): UiReviewCommentStoreState {
  const existing = state[conversationKey]
  if (!existing?.length) return state
  const nextList = existing.filter(item => item.id !== id)
  if (nextList.length === existing.length) return state
  if (nextList.length === 0) {
    const { [conversationKey]: _removed, ...rest } = state
    return rest
  }
  return { ...state, [conversationKey]: nextList }
}

/** Clear all pending UI review comments for a conversation scope (optionally filtered by `paneType`). */
export function clearPendingUiReviewComments(
  state: UiReviewCommentStoreState,
  conversationKey: string,
  filter?: { readonly paneType?: string },
): UiReviewCommentStoreState {
  const existing = state[conversationKey]
  if (!existing?.length) return state
  const paneType = filter?.paneType?.trim()
  if (!paneType) {
    const { [conversationKey]: _removed, ...rest } = state
    return rest
  }
  const nextList = existing.filter(item => item.paneType !== paneType)
  if (nextList.length === existing.length) return state
  if (nextList.length === 0) {
    const { [conversationKey]: _removed, ...rest } = state
    return rest
  }
  return { ...state, [conversationKey]: nextList }
}

/** Atomically remove ONLY the exact sent comment IDs, preserving any comments added concurrently while send was in flight. */
export function clearSentUiReviewComments(
  state: UiReviewCommentStoreState,
  conversationKey: string,
  sentIds: readonly string[],
): UiReviewCommentStoreState {
  if (sentIds.length === 0) return state
  const existing = state[conversationKey]
  if (!existing?.length) return state
  const idSet = new Set(sentIds)
  const remaining = existing.filter(item => !idSet.has(item.id))
  if (remaining.length === existing.length) return state
  if (remaining.length === 0) {
    const { [conversationKey]: _removed, ...rest } = state
    return rest
  }
  return { ...state, [conversationKey]: remaining }
}

/** Restore previously snapshotted pending UI review comments on send failure/cancel without duplicating concurrent additions. */
export function restorePendingUiReviewComments(
  state: UiReviewCommentStoreState,
  conversationKey: string,
  itemsToRestore: readonly PendingUiReviewComment[],
): UiReviewCommentStoreState {
  if (itemsToRestore.length === 0) return state
  const existing = state[conversationKey] ?? EMPTY_LIST
  const existingIds = new Set(existing.map(item => item.id))
  const missing = itemsToRestore.filter(item => !existingIds.has(item.id))
  if (missing.length === 0) return state
  const merged = [...missing, ...existing].slice(0, MAX_PENDING_UI_REVIEW_COMMENTS_PER_CONVERSATION)
  return { ...state, [conversationKey]: merged }
}

function formatComputedStyles(styles: Readonly<Record<string, string>> | undefined): string | undefined {
  if (!styles || typeof styles !== 'object') return undefined
  const entries = Object.entries(styles)
    .filter(([k, v]) => k.trim().length > 0 && typeof v === 'string' && v.trim().length > 0)
    .slice(0, MAX_STYLE_ENTRIES)
  if (entries.length === 0) return undefined
  return entries.map(([k, v]) => `${k.trim()}: ${collapseInlineSpaces(v, MAX_STYLE_VALUE_CHARS)}`).join('; ')
}

/**
 * Format pending UI review comments into the structured `# UI review comments:` envelope
 * parsed automatically into collapsible `CodexStructuredCommentBadges` in sent chat bubbles.
 */
export function formatUiReviewCommentsPrompt(
  comments: readonly PendingUiReviewComment[],
  options?: {
    readonly screenshotNoteById?: ReadonlyMap<string, string>
  },
): string {
  if (comments.length === 0) return ''
  const blocks: string[] = ['# UI review comments:']

  for (let idx = 0; idx < comments.length; idx += 1) {
    const item = comments[idx]!
    const num = idx + 1
    const lines: string[] = [`## User Comment ${num}`]

    if (item.sourceUrl?.trim()) {
      lines.push(`Page URL: ${collapseInlineSpaces(item.sourceUrl, MAX_URL_CHARS)}`)
    }
    if (item.selector?.trim()) {
      lines.push(`Target selector: ${collapseInlineSpaces(item.selector, MAX_SELECTOR_CHARS)}`)
    }
    const targetDisplay = item.targetLabel?.trim() || item.paneTitle?.trim() || item.paneType?.trim()
    if (targetDisplay) {
      lines.push(`Target: "${escapeQuotedFieldValue(targetDisplay, MAX_TARGET_LABEL_CHARS)}"`)
    }
    if (item.bounds) {
      const { x, y, width, height } = item.bounds
      if ([x, y, width, height].every(n => typeof n === 'number' && Number.isFinite(n))) {
        lines.push(
          `Bounding box: x=${Math.round(x)}, y=${Math.round(y)}, width=${Math.round(width)}, height=${
            Math.round(height)
          }`,
        )
      }
    }
    if (item.domSnippet?.trim()) {
      lines.push(`Element text: "${escapeQuotedFieldValue(item.domSnippet, MAX_ELEMENT_TEXT_CHARS)}"`)
    }
    const formattedStyles = formatComputedStyles(item.computedStyles)
    if (formattedStyles) {
      lines.push(`Computed styles: ${formattedStyles}`)
    }
    const screenshotNote = options?.screenshotNoteById
      ? options.screenshotNoteById.get(item.id)
      : item.screenshotDataUrl?.trim()
      ? `attached as a labeled image for Comment ${num}`
      : undefined
    if (screenshotNote) {
      lines.push(`Saved marker screenshot: ${screenshotNote}`)
    }

    const commentText = normalizeCommentBody(item.comment || '')
    lines.push('Comment:')
    lines.push(commentText || '(See attached UI target context)')
    blocks.push(lines.join('\n'))
  }

  return blocks.join('\n\n')
}

/** Splice pending UI review comments ahead of any user-typed request text at send time. */
export function spliceUiReviewCommentsIntoText(
  composedText: string,
  comments: readonly PendingUiReviewComment[],
  options?: {
    readonly screenshotNoteById?: ReadonlyMap<string, string>
  },
): string {
  if (comments.length === 0) return composedText
  const reviewBlock = formatUiReviewCommentsPrompt(comments, options)
  const trimmedRequest = composedText.trim()
  if (!trimmedRequest) return reviewBlock
  return `${reviewBlock}\n\n# User request:\n${trimmedRequest}`
}

/**
 * Prepare crop screenshots from pending UI review comments directly at send time without ever
 * touching composer file queues:
 * - Path-based hosts: uploads each crop via `uploadStagedAttachment`.
 * - Legacy hosts: validates & encodes each crop into ephemeral `StagedTurnFile` items passed as `extraFiles`.
 */
export async function prepareReviewCommentAttachmentsForSend(input: {
  readonly platform: unknown
  readonly comments: readonly PendingUiReviewComment[]
  readonly stagingMode?: 'path-based' | 'legacy'
  readonly existingLegacyFileCount?: number
  readonly existingLegacyTotalBytes?: number
  readonly allowLegacyImages?: boolean
  readonly fetchImpl?: typeof fetch
}): Promise<PreparedReviewSendAttachments> {
  const uploadedStagedAttachments: CordisXStagedAttachment[] = []
  const legacyTurnFiles: StagedTurnFile[] = []
  const screenshotNoteById = new Map<string, string>()
  let failedScreenshotCount = 0

  const mode = input.stagingMode ?? (supportsPathBasedAttachments(input.platform) ? 'path-based' : 'legacy')
  let legacyCount = input.existingLegacyFileCount ?? 0
  let legacyTotalBytes = input.existingLegacyTotalBytes ?? 0

  for (let idx = 0; idx < input.comments.length; idx += 1) {
    const item = input.comments[idx]!
    const rawDataUrl = item.screenshotDataUrl?.trim()
    if (!rawDataUrl) continue
    const commentIndex = idx + 1
    const decoded = decodeReviewScreenshotDataUrl(rawDataUrl, item.paneType)
    if (!decoded.ok) {
      failedScreenshotCount += 1
      continue
    }

    if (mode === 'path-based') {
      const uploaded = await uploadStagedAttachment({
        platform: input.platform,
        file: decoded.file,
        name: decoded.file.name,
        mediaType: decoded.mediaType,
        fetchImpl: input.fetchImpl,
      })
      if (uploaded.ok) {
        uploadedStagedAttachments.push(uploaded.attachment)
        screenshotNoteById.set(
          item.id,
          `attached as a labeled image for Comment ${commentIndex} (${uploaded.attachment.name})`,
        )
      } else {
        failedScreenshotCount += 1
      }
      continue
    }

    if (
      !input.allowLegacyImages
      || legacyCount >= TURN_FILES_MAX_COUNT
      || decoded.byteLength > TURN_FILE_MAX_BYTES
      || legacyTotalBytes + decoded.byteLength > TURN_FILES_MAX_TOTAL_BYTES
    ) {
      failedScreenshotCount += 1
      continue
    }
    const encoded = validateAndEncodeTurnFile({
      id: `review-shot-${item.id}`,
      name: decoded.file.name,
      mimeType: decoded.mediaType,
      bytes: decoded.bytes,
      allowGeneratedName: true,
      fallbackIndex: commentIndex,
    })
    if (!encoded.ok) {
      failedScreenshotCount += 1
      continue
    }
    legacyTurnFiles.push(encoded.file)
    legacyCount += 1
    legacyTotalBytes += encoded.file.byteLength
    screenshotNoteById.set(
      item.id,
      `attached as a labeled image for Comment ${commentIndex} (${encoded.file.name})`,
    )
  }

  return {
    uploadedStagedAttachments,
    legacyTurnFiles,
    screenshotNoteById,
    failedScreenshotCount,
  }
}

/** Best-effort removal of freshly uploaded review crop attachments if a send fails or is cancelled. */
export async function cleanupUnusedUploadedReviewAttachments(
  platform: unknown,
  attachments: readonly CordisXStagedAttachment[],
  fetchImpl?: typeof fetch,
): Promise<void> {
  if (attachments.length === 0) return
  await Promise.allSettled(
    attachments.map(attachment =>
      removeStagedAttachmentOnHost({
        platform,
        id: attachment.id,
        fetchImpl,
      })
    ),
  )
}
