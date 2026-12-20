import type { Copy } from './locales.js'
import { CopyIcon } from './message-action-icons.js'
import { formatCompactNumber } from './trace-analytics.js'
import type { ContextChunkCategory, ContextChunkItem, ContextSnapshot } from './trace-context-model.js'
import { formatOneDecimal } from './trace-overview-dashboard-data.js'
import { formatWallClockMs } from './trace-waterfall-gaps.js'
import { formatByteSize } from './trace-waterfall-model.js'
import './trace-context-detail.css'

const DETAIL_CATEGORY_LABEL_KEY: Readonly<Record<ContextChunkCategory, Parameters<Copy>[0]>> = {
  system: 'trace.context.cat.system',
  user: 'trace.context.cat.user',
  assistant: 'trace.context.cat.assistant',
  tool: 'trace.context.cat.tool',
  reasoning: 'trace.context.cat.reasoning',
  compaction: 'trace.context.cat.compaction',
}

export type TraceContextDetailProps = {
  readonly t: Copy
  readonly item: ContextChunkItem
  readonly snapshot: ContextSnapshot
  readonly onClose: () => void
  readonly onInspectStepInTimeline?: (turnId: string, stepId: string) => void
  readonly onLocateStepInChat?: (turnId: string, stepId: string) => void
  readonly onCopyText?: (text: string) => void
}

/** Right-side split detail inspector for a selected loaded context item. */
export function TraceContextDetail({
  t,
  item,
  snapshot,
  onClose,
  onInspectStepInTimeline,
  onLocateStepInChat,
  onCopyText,
}: TraceContextDetailProps) {
  const timeLabel = item.timestampMs !== undefined ? formatWallClockMs(item.timestampMs) : undefined
  const originText = item.originDetail && item.toolName && !item.originDetail.includes(item.toolName)
    ? `${item.toolName} · ${item.originDetail}`
    : item.originDetail ?? item.toolName
  const bodyPreview = item.fullText.length > 32_000
    ? `${item.fullText.slice(0, 32_000)}\n… (${formatCompactNumber(item.fullText.length)} chars)`
    : item.fullText

  return (
    <aside
      className='cx-ctx-detail-panel'
      data-ctx-detail-panel='true'
      data-category={item.category}
      aria-label={t('trace.context.detail.title')}
    >
      <div className='cx-ctx-detail-head'>
        <div className='cx-ctx-detail-title-group'>
          <span className='cx-ctx-dot' data-category={item.category} aria-hidden='true' />
          <span className='cx-ctx-cat-badge' data-category={item.category}>
            {t(DETAIL_CATEGORY_LABEL_KEY[item.category])}
          </span>
          <span className='cx-ctx-detail-title'>{item.sourceLabel}</span>
        </div>
        <div className='cx-ctx-detail-head-actions'>
          {item.turnId && item.stepId && onInspectStepInTimeline && (
            <button
              type='button'
              className='cx-ctx-action-btn'
              onClick={() => onInspectStepInTimeline(item.turnId!, item.stepId!)}
            >
              <span>{t('trace.context.inspect.timeline')}</span>
            </button>
          )}
          {item.turnId && item.stepId && onLocateStepInChat && (
            <button
              type='button'
              className='cx-ctx-action-btn cx-ctx-action-primary'
              data-ctx-locate-chat='true'
              onClick={() => onLocateStepInChat(item.turnId!, item.stepId!)}
            >
              <span>{t('trace.context.inspect.chat')}</span>
            </button>
          )}
          <button
            type='button'
            className='cx-ctx-detail-close'
            data-ctx-detail-close='true'
            aria-label={t('trace.context.detail.close')}
            title={t('trace.context.detail.close')}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      <div className='cx-ctx-detail-body'>
        <dl className='cx-ctx-detail-meta'>
          <div className='cx-ctx-detail-meta-row'>
            <dt>{t('trace.context.detail.category')}</dt>
            <dd>{t(DETAIL_CATEGORY_LABEL_KEY[item.category])}</dd>
          </div>
          <div className='cx-ctx-detail-meta-row'>
            <dt>{t('trace.context.col.source')}</dt>
            <dd>{item.sourceLabel}</dd>
          </div>
          {originText && (
            <div className='cx-ctx-detail-meta-row'>
              <dt>{t('trace.context.detail.origin')}</dt>
              <dd>{originText}</dd>
            </div>
          )}
          <div className='cx-ctx-detail-meta-row'>
            <dt>{t('trace.context.detail.turn')}</dt>
            <dd>{item.turnNumber > 0 ? `#${item.turnNumber}` : t('trace.context.detail.session.scope')}</dd>
          </div>
          {timeLabel && (
            <div className='cx-ctx-detail-meta-row'>
              <dt>{t('trace.context.detail.time')}</dt>
              <dd>{timeLabel}</dd>
            </div>
          )}
          <div className='cx-ctx-detail-meta-row'>
            <dt>{t('trace.context.detail.size')}</dt>
            <dd>{formatByteSize(item.byteSize)}</dd>
          </div>
          <div className='cx-ctx-detail-meta-row'>
            <dt>{t('trace.context.detail.tokens')}</dt>
            <dd className='cx-ctx-detail-token-cell'>
              <span>
                {item.isMeasuredOverhead ? '' : '~'}
                {formatCompactNumber(item.tokens)} tok
              </span>
              <span
                className='cx-ctx-source-badge'
                data-source={item.isMeasuredOverhead ? 'measured' : 'estimated'}
              >
                {item.isMeasuredOverhead
                  ? t('trace.context.detail.source.measured')
                  : t('trace.context.detail.source.estimated')}
              </span>
            </dd>
          </div>
          <div className='cx-ctx-detail-meta-row'>
            <dt>{t('trace.context.detail.share')}</dt>
            <dd>
              {formatOneDecimal(item.sharePct)}% / ~{formatCompactNumber(snapshot.activeTokens)} tok
            </dd>
          </div>
        </dl>

        {item.isMeasuredOverhead && item.overheadBreakdown && (
          <section className='cx-ctx-derivation-card' data-ctx-derivation='true'>
            <h5 className='cx-ctx-derivation-title'>{t('trace.context.detail.derivation')}</h5>
            <div className='cx-ctx-derivation-rows'>
              <div className='cx-ctx-derivation-row'>
                <span>{t('trace.context.detail.derivation.measured')}</span>
                <span>{formatCompactNumber(item.overheadBreakdown.measuredInputTokens)} tok</span>
              </div>
              <div className='cx-ctx-derivation-row'>
                <span>{t('trace.context.detail.derivation.visible')}</span>
                <span>-{formatCompactNumber(item.overheadBreakdown.visibleInputTokens)} tok</span>
              </div>
              <div className='cx-ctx-derivation-row cx-ctx-derivation-total'>
                <span>{t('trace.context.detail.derivation.overhead')}</span>
                <span>{formatCompactNumber(item.tokens)} tok</span>
              </div>
            </div>
            <p className='cx-ctx-derivation-note'>
              ~{formatCompactNumber(snapshot.activeTokens)} − ~
              {formatCompactNumber(snapshot.visibleContentTokens)} ={' '}
              {formatCompactNumber(snapshot.systemOverheadTokens)} tok
            </p>
          </section>
        )}

        <div className='cx-ctx-detail-content'>
          <div className='cx-ctx-detail-content-head'>
            <span>{t('trace.context.detail.content')}</span>
            {onCopyText && (
              <button
                type='button'
                className='cx-ctx-action-btn'
                data-ctx-copy-content='true'
                onClick={() => onCopyText(item.fullText)}
              >
                <CopyIcon className='cx-ctx-btn-icon' />
                <span>{t('message.copy')}</span>
              </button>
            )}
          </div>
          <pre className='cx-ctx-detail-pre'>{bodyPreview}</pre>
        </div>
      </div>
    </aside>
  )
}
