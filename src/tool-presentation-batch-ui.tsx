import { type ReactNode, useId, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatMessageTimestampDetail, resolveMessageTimestamp, resolveTimestampLocale } from './message-timestamp.js'
import {
  asRecord,
  extractTimestampIsoFromReceipt,
  normalizeTimestampIso,
  type ToolPresentationBatchItem,
  type ToolPresentationBatchSummary,
  type ToolPresentationStatus,
  type ToolPresentationTarget,
  type ToolPresentationTargetObject,
  type ToolPresentationV1,
} from './tool-presentation.js'
import type { ToolRenderContext } from './tool-renderers.js'
import './tool-presentation-batch.css'

const MAX_COLLAPSED_BATCH_TARGETS = 4
const OPAQUE_CHANNEL_ID_RE = /^(?:oc|ou|om|on|cli)_[a-z0-9]{8,}$/iu

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** Resolve the best available ISO-8601 timestamp for a tool presentation (`sentAt` -> receipt -> item). */
export function resolveEffectiveSentAtIso(
  presentation: ToolPresentationV1,
  ctx: ToolRenderContext,
): string | undefined {
  if (presentation.sentAt) return presentation.sentAt
  const fromMeta = normalizeTimestampIso(presentation.meta?.sentAt)
    ?? normalizeTimestampIso(presentation.meta?.updatedAt)
    ?? normalizeTimestampIso(presentation.meta?.createdAt)
  if (fromMeta) return fromMeta
  const fromReceipt = extractTimestampIsoFromReceipt(asRecord(ctx.parsedOutputJson))
  if (fromReceipt) return fromReceipt
  if (ctx.itemTimestamp) return ctx.itemTimestamp
  const fromItemMs = resolveMessageTimestamp(ctx.item)
  return fromItemMs !== undefined ? normalizeTimestampIso(fromItemMs) : undefined
}

/** Format a compact local timestamp (`HH:mm` today, `MM-DD HH:mm` same year, `YYYY-MM-DD HH:mm` otherwise). */
export function formatCompactLocalTime(iso: string, nowMs = Date.now()): string | undefined {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return undefined
  const date = new Date(ms)
  const now = new Date(nowMs)
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (
    date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  ) {
    return hhmm
  }
  const mmdd = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  if (date.getFullYear() === now.getFullYear()) {
    return `${mmdd} ${hhmm}`
  }
  return `${date.getFullYear()}-${mmdd} ${hhmm}`
}

/** Render a compact formatted timestamp with a custom hover tooltip showing full local time + ISO. */
export function ToolTimestamp({
  iso,
  t,
}: {
  readonly iso: string | undefined
  readonly t: Copy
}) {
  const rawId = useId()
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const compact = formatCompactLocalTime(iso)
  if (!compact) return null
  const locale = resolveTimestampLocale(t)
  const fullLocal = formatMessageTimestampDetail(ms, locale)
  const tooltipId = `cx-tool-time-tip-${rawId.replaceAll(':', '')}`
  const tooltipText = `${fullLocal} · ${iso}`

  return (
    <span className='cx-tool-tip-wrap cx-tool-time-wrap'>
      <time
        className='cx-tool-timestamp'
        data-tool-timestamp={iso}
        dateTime={iso}
        tabIndex={0}
        aria-describedby={tooltipId}
      >
        {compact}
      </time>
      <span id={tooltipId} role='tooltip' className='cx-tool-tooltip'>
        {tooltipText}
      </span>
    </span>
  )
}

function formatConversationKindFallback(kind: string | undefined, t: Copy): string | undefined {
  const lower = kind?.trim().toLowerCase()
  if (lower === 'direct') return t('tool.presentation.channel.direct')
  if (lower === 'group') return t('tool.presentation.channel.group')
  if (lower === 'thread') return t('tool.presentation.channel.thread')
  return undefined
}

export function formatSingleTargetLabel(
  target: ToolPresentationTarget | undefined,
  t: Copy,
): { readonly label?: string; readonly replyModeLabel?: string } {
  if (!target) return {}
  if (typeof target === 'string') {
    const trimmed = target.trim()
    return trimmed ? { label: trimmed } : {}
  }
  const rawLabel = target.label ?? target.name
  const cleanLabel = rawLabel && !OPAQUE_CHANNEL_ID_RE.test(rawLabel) ? rawLabel : undefined
  const kindFallback = formatConversationKindFallback(target.kind, t)
  const idFallback = target.conversationId ?? target.id
  const label = cleanLabel ?? kindFallback ?? rawLabel ?? idFallback
  const lowerMode = target.replyMode?.trim().toLowerCase()
  const replyModeLabel = lowerMode === 'reply'
    ? t('tool.presentation.channel.reply-mode.reply')
    : lowerMode === 'thread'
    ? t('tool.presentation.channel.reply-mode.thread')
    : undefined
  return {
    ...(label ? { label } : {}),
    ...(replyModeLabel ? { replyModeLabel } : {}),
  }
}

export function formatBatchItemTargetLabel(
  target: ToolPresentationTargetObject | undefined,
  index: number,
  t: Copy,
): string {
  if (!target) return `#${index + 1}`
  const rawLabel = target.label ?? target.name
  if (rawLabel && !OPAQUE_CHANNEL_ID_RE.test(rawLabel)) return rawLabel
  const kindFallback = formatConversationKindFallback(target.kind, t)
  return kindFallback ?? rawLabel ?? target.conversationId ?? target.id ?? `#${index + 1}`
}

export function resolveContentTypePlaceholder(presentation: ToolPresentationV1, t: Copy): string | undefined {
  const rawType = typeof presentation.meta?.contentType === 'string'
    ? presentation.meta.contentType.trim().toLowerCase()
    : undefined
  if (!rawType) return undefined
  if (rawType === 'image') return t('tool.presentation.channel.content.image')
  if (rawType === 'file') return t('tool.presentation.channel.content.file')
  if (rawType === 'audio') return t('tool.presentation.channel.content.audio')
  if (rawType === 'video') return t('tool.presentation.channel.content.video')
  if (rawType === 'card') return t('tool.presentation.channel.content.card')
  if (rawType === 'richtext') return t('tool.presentation.channel.content.richtext')
  return undefined
}

export type ResolvedBatchModel = {
  readonly items: readonly ToolPresentationBatchItem[]
  readonly summary: ToolPresentationBatchSummary
  readonly isHomogeneous: boolean
  readonly sharedBody?: string
  readonly effectiveStatus: ToolPresentationStatus
  readonly statusLabel: string
}

function isItemOk(status: ToolPresentationStatus | undefined): boolean {
  return status === 'sent' || status === 'delivered' || status === 'completed'
}

function isItemFailed(status: ToolPresentationStatus | undefined): boolean {
  return status === 'failed' || status === 'declined'
}

function isItemPending(status: ToolPresentationStatus | undefined): boolean {
  return status === 'sending' || status === 'running' || status === 'pending' || status === 'queued'
}

/** Normalize batch items, counts, homogeneity, and aggregate status pill label for `channel.send-many`. */
export function resolveBatchModel(
  presentation: ToolPresentationV1,
  baseStatus: ToolPresentationStatus | undefined,
  t: Copy,
): ResolvedBatchModel | undefined {
  if (presentation.type !== 'channel.send-many') return undefined

  let items: readonly ToolPresentationBatchItem[] = presentation.items ?? []
  if (items.length === 0 && typeof presentation.target === 'object' && presentation.target.targets?.length) {
    items = presentation.target.targets.map(entry => ({
      target: entry,
      ...(presentation.channel ? { channel: presentation.channel } : {}),
      ...(baseStatus ? { status: baseStatus } : {}),
    }))
  }

  let sentCount = 0
  let queuedCount = 0
  let pendingCount = 0
  let failedCount = 0
  for (const item of items) {
    if (isItemOk(item.status)) sentCount += 1
    else if (item.status === 'queued') queuedCount += 1
    else if (isItemFailed(item.status)) failedCount += 1
    else pendingCount += 1
  }

  const targetCount = typeof presentation.target === 'object' ? presentation.target.count : undefined
  const summary: ToolPresentationBatchSummary = presentation.batch ?? {
    totalCount: targetCount ?? items.length,
    sentCount,
    ...(queuedCount > 0 ? { queuedCount } : {}),
    ...(pendingCount > 0 ? { pendingCount } : {}),
    failedCount,
  }

  // Determine whether all items share the same message body (homogeneous) or have distinct per-target bodies (heterogeneous).
  const distinctBodies = new Set<string>()
  let hasTitleVariation = false
  for (const item of items) {
    if (item.title) hasTitleVariation = true
    const itemText = item.body?.trim()
    if (itemText) distinctBodies.add(itemText)
  }
  const topBody = presentation.body?.trim()
  const isHomogeneous = !hasTitleVariation
    && (distinctBodies.size === 0 || (distinctBodies.size === 1 && (!topBody || distinctBodies.has(topBody))))
  const sharedBody = isHomogeneous
    ? (presentation.body ?? items.find(entry => entry.body)?.body)
    : undefined

  const total = summary.totalCount
  const effectiveStatus: ToolPresentationStatus = baseStatus === 'sending' || baseStatus === 'running'
    ? 'sending'
    : summary.sentCount > 0 && summary.failedCount > 0
    ? 'partial'
    : baseStatus === 'partial'
    ? 'partial'
    : total > 0 && summary.failedCount >= total
    ? 'failed'
    : total > 0 && summary.sentCount >= total
    ? 'delivered'
    : baseStatus ?? 'sent'

  let statusLabel: string
  if (presentation.statusLabel) {
    statusLabel = presentation.statusLabel
  } else if (effectiveStatus === 'sending') {
    statusLabel = t('tool.presentation.status.sending')
  } else if (effectiveStatus === 'partial') {
    statusLabel = total > 0
      ? `${summary.sentCount}/${total} ${t('tool.presentation.status.partial')}`
      : t('tool.presentation.status.partial')
  } else if (effectiveStatus === 'failed') {
    statusLabel = t('tool.presentation.status.all-failed')
  } else if (effectiveStatus === 'queued') {
    statusLabel = total > 0
      ? `${summary.queuedCount ?? total}/${total} ${t('tool.presentation.status.queued')}`
      : t('tool.presentation.status.queued')
  } else if (total > 0 && summary.sentCount > 0) {
    statusLabel = `${summary.sentCount}/${total} ${t('tool.presentation.status.delivered')}`
  } else {
    statusLabel = t('tool.presentation.status.delivered')
  }

  return {
    items,
    summary,
    isHomogeneous,
    ...(sharedBody ? { sharedBody } : {}),
    effectiveStatus,
    statusLabel,
  }
}

function batchItemTone(status: ToolPresentationStatus | undefined): 'ok' | 'error' | 'live' | 'warn' | 'neutral' {
  if (isItemOk(status)) return 'ok'
  if (isItemFailed(status)) return 'error'
  if (status === 'queued') return 'warn'
  if (isItemPending(status)) return 'live'
  return 'neutral'
}

function batchItemGlyph(status: ToolPresentationStatus | undefined): string {
  if (isItemOk(status)) return '✓'
  if (isItemFailed(status)) return '✗'
  if (isItemPending(status)) return '…'
  return '·'
}

function BatchChipStatusIndicator({
  status,
  error,
}: {
  readonly status: ToolPresentationStatus | undefined
  readonly error?: string
}) {
  const rawId = useId()
  const tone = batchItemTone(status)
  const glyph = batchItemGlyph(status)
  if (!error) {
    return (
      <span className='cx-tool-batch-chip-status' data-tone={tone} aria-hidden='true'>
        {glyph}
      </span>
    )
  }
  const tipId = `cx-batch-err-${rawId.replaceAll(':', '')}`
  return (
    <span className='cx-tool-tip-wrap'>
      <span
        className='cx-tool-batch-chip-status'
        data-tone={tone}
        tabIndex={0}
        aria-label={error}
        aria-describedby={tipId}
      >
        {glyph}
      </span>
      <span id={tipId} role='tooltip' className='cx-tool-tooltip'>
        {error}
      </span>
    </span>
  )
}

/** Renders either a homogeneous batch (shared body + target chips) or heterogeneous batch (per-target rows). */
export function BatchSendBody({
  batch,
  defaultAdapterId,
  t,
  renderIcon,
  renderMarkdown,
}: {
  readonly batch: ResolvedBatchModel
  readonly defaultAdapterId?: string
  readonly t: Copy
  readonly renderIcon: (adapterId?: string) => ReactNode
  readonly renderMarkdown: (text: string) => ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const totalVisible = expanded ? batch.items.length : Math.min(MAX_COLLAPSED_BATCH_TARGETS, batch.items.length)
  const visibleItems = batch.items.slice(0, totalVisible)
  const hiddenCount = Math.max(0, batch.items.length - visibleItems.length)
  const extraTruncatedCount = Math.max(0, batch.summary.totalCount - batch.items.length)
  const totalHidden = hiddenCount + (expanded ? extraTruncatedCount : extraTruncatedCount)
  const moreLabel = t('tool.presentation.channel.batch-more', { count: totalHidden }).replace(
    '{count}',
    String(totalHidden),
  )

  if (batch.isHomogeneous) {
    return (
      <div className='cx-tool-batch-body' data-batch-layout='homogeneous'>
        {batch.sharedBody && <div className='cx-tool-batch-shared-body'>{renderMarkdown(batch.sharedBody)}</div>}
        {visibleItems.length > 0 && (
          <div className='cx-tool-batch-chips' role='list' aria-label={t('tool.presentation.channel.targets')}>
            {visibleItems.map((entry, idx) => {
              const label = formatBatchItemTargetLabel(entry.target, idx, t)
              const adapterId = entry.channel?.adapterId ?? defaultAdapterId
              const tone = batchItemTone(entry.status)
              return (
                <span
                  key={`${entry.target?.id ?? label}-${idx}`}
                  role='listitem'
                  className='cx-tool-batch-chip'
                  data-tone={tone}
                >
                  <span className='cx-tool-batch-chip-icon'>{renderIcon(adapterId)}</span>
                  <span className='cx-tool-batch-chip-label'>{label}</span>
                  <BatchChipStatusIndicator status={entry.status} error={entry.error ?? entry.code} />
                </span>
              )
            })}
            {hiddenCount > 0 && (
              <button
                type='button'
                className='cx-tool-batch-more-btn'
                data-batch-expand='true'
                onClick={event => {
                  event.stopPropagation()
                  setExpanded(true)
                }}
              >
                {moreLabel}
              </button>
            )}
            {expanded && batch.items.length > MAX_COLLAPSED_BATCH_TARGETS && (
              <button
                type='button'
                className='cx-tool-batch-more-btn'
                data-batch-collapse='true'
                onClick={event => {
                  event.stopPropagation()
                  setExpanded(false)
                }}
              >
                {t('tool.presentation.channel.batch-collapse')}
              </button>
            )}
            {hiddenCount === 0 && extraTruncatedCount > 0 && (
              <span className='cx-tool-batch-overflow-note'>
                {t('tool.presentation.channel.batch-more', { count: extraTruncatedCount }).replace(
                  '{count}',
                  String(extraTruncatedCount),
                )}
              </span>
            )}
          </div>
        )}
      </div>
    )
  }

  // Heterogeneous batch: compact per-target sub-rows with target header + message preview.
  return (
    <div className='cx-tool-batch-body' data-batch-layout='heterogeneous'>
      <ul className='cx-tool-batch-rows' aria-label={t('tool.presentation.channel.targets')}>
        {visibleItems.map((entry, idx) => {
          const label = formatBatchItemTargetLabel(entry.target, idx, t)
          const adapterId = entry.channel?.adapterId ?? defaultAdapterId
          const tone = batchItemTone(entry.status)
          const previewText = entry.title && entry.body
            ? `${entry.title}\n${entry.body}`
            : (entry.body ?? entry.title)
          return (
            <li
              key={`${entry.target?.id ?? label}-${idx}`}
              className='cx-tool-batch-row'
              data-tone={tone}
            >
              <div className='cx-tool-batch-row-head'>
                <span className='cx-tool-batch-row-target'>
                  <span className='cx-tool-batch-chip-icon'>{renderIcon(adapterId)}</span>
                  <span className='cx-tool-batch-row-name'>{label}</span>
                  {entry.channel?.accountLabel && (
                    <span className='cx-tool-batch-row-account'>· {entry.channel.accountLabel}</span>
                  )}
                </span>
                <span className='cx-tool-batch-row-status' data-tone={tone}>
                  <span>{batchItemGlyph(entry.status)}</span>
                </span>
              </div>
              {previewText && <div className='cx-tool-batch-row-preview'>{renderMarkdown(previewText)}</div>}
              {(entry.error || entry.code) && (
                <div className='cx-tool-batch-row-error'>{entry.error ?? entry.code}</div>
              )}
            </li>
          )
        })}
      </ul>
      {hiddenCount > 0 && (
        <button
          type='button'
          className='cx-tool-batch-more-btn'
          data-batch-expand='true'
          onClick={event => {
            event.stopPropagation()
            setExpanded(true)
          }}
        >
          {moreLabel}
        </button>
      )}
      {expanded && batch.items.length > MAX_COLLAPSED_BATCH_TARGETS && (
        <button
          type='button'
          className='cx-tool-batch-more-btn'
          data-batch-collapse='true'
          onClick={event => {
            event.stopPropagation()
            setExpanded(false)
          }}
        >
          {t('tool.presentation.channel.batch-collapse')}
        </button>
      )}
    </div>
  )
}
