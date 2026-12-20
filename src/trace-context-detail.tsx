import { type DOMAttributes, useEffect, useMemo, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { CopyIcon } from './message-action-icons.js'
import { formatCompactNumber } from './trace-analytics.js'
import { CONTEXT_SUBSOURCE_KIND_LABEL_KEY } from './trace-context-labels.js'
import type {
  ContextChunkCategory,
  ContextChunkItem,
  ContextSnapshot,
  ContextSourceBreakdownItem,
  ContextTokenAttribution,
} from './trace-context-model.js'
import { isPureUnloadedHistoryChunk } from './trace-context-sources.js'
import { formatOneDecimal } from './trace-overview-dashboard-data.js'
import { formatWallClockMs } from './trace-waterfall-gaps.js'
import { TabCodeBracesIcon, TabFileTextIcon, TabGridIcon, TabLayersIcon } from './trace-tab-icons.js'
import { formatByteSize } from './trace-waterfall-model.js'
import './trace-context-detail.css'
import './trace-context-compaction.css'

type ButtonKeyEvent = Parameters<NonNullable<DOMAttributes<HTMLButtonElement>['onKeyDown']>>[0]

export type ContextDetailTabId = 'overview' | 'breakdown' | 'content' | 'raw'

const DETAIL_CATEGORY_LABEL_KEY: Readonly<Record<ContextChunkCategory, Parameters<Copy>[0]>> = {
  system: 'trace.context.cat.system',
  user: 'trace.context.cat.user',
  assistant: 'trace.context.cat.assistant',
  tool: 'trace.context.cat.tool',
  reasoning: 'trace.context.cat.reasoning',
  compaction: 'trace.context.cat.compaction',
}

const ATTRIBUTION_LABEL_KEY: Readonly<Record<ContextTokenAttribution, Parameters<Copy>[0]>> = {
  parsed: 'trace.context.detail.source.parsed',
  mixed: 'trace.context.detail.source.mixed',
  measured: 'trace.context.detail.source.measured',
  estimated: 'trace.context.detail.source.estimated',
}

function DetailTabIcon({ tabId }: { readonly tabId: ContextDetailTabId }) {
  if (tabId === 'overview') return <TabGridIcon size={13} />
  if (tabId === 'breakdown') return <TabLayersIcon size={13} />
  if (tabId === 'content') return <TabFileTextIcon size={13} />
  return <TabCodeBracesIcon size={13} />
}

const TAB_LABEL_KEY: Readonly<Record<ContextDetailTabId, Parameters<Copy>[0]>> = {
  overview: 'trace.context.detail.tab.overview',
  breakdown: 'trace.context.detail.tab.breakdown',
  content: 'trace.context.detail.tab.content',
  raw: 'trace.context.detail.tab.raw',
}

const MAX_INLINE_CHIPS = 10
export const INITIAL_CONTENT_PREVIEW_CHARS = 24_000
export const INITIAL_SUBSOURCE_PREVIEW_CHARS = 8_000

export type TraceContextDetailProps = {
  readonly t: Copy
  readonly item: ContextChunkItem
  readonly snapshot: ContextSnapshot
  readonly onClose: () => void
  readonly onInspectStepInTimeline?: (turnId: string, stepId: string) => void
  readonly onLocateStepInChat?: (turnId: string, stepId: string) => void
  readonly onCopyText?: (text: string) => void
}

function resolveAttribution(item: ContextChunkItem): ContextTokenAttribution {
  if (item.tokenAttribution) return item.tokenAttribution
  return item.isMeasuredOverhead ? 'measured' : 'estimated'
}

function hasParsedSystemBreakdown(item: ContextChunkItem): boolean {
  return (item.category === 'system' || item.id === 'ctx:prior-history')
    && Boolean(item.subSources?.some(sub => sub.source === 'parsed'))
}

function defaultTabForItem(item: ContextChunkItem): ContextDetailTabId {
  if (item.category === 'compaction' && item.subSources && item.subSources.length > 0) {
    return 'breakdown'
  }
  return hasParsedSystemBreakdown(item) ? 'breakdown' : 'overview'
}

function countLines(text: string): number {
  if (!text) return 0
  return text.split(/\r?\n/u).length
}

/** Compute whether a text block exceeds the initial preview limit and return the displayed text slice. */
export function resolveExpandableTextView(
  text: string,
  previewLimit: number,
  expanded: boolean,
): { readonly isLong: boolean; readonly displayText: string; readonly hiddenChars: number } {
  if (text.length <= previewLimit) {
    return { isLong: false, displayText: text, hiddenChars: 0 }
  }
  if (expanded) {
    return { isLong: true, displayText: text, hiddenChars: 0 }
  }
  return {
    isLong: true,
    displayText: text.slice(0, previewLimit),
    hiddenChars: text.length - previewLimit,
  }
}

function buildRawJsonPayload(item: ContextChunkItem, snapshot: ContextSnapshot): string {
  const payload = {
    id: item.id,
    category: item.category,
    sourceLabel: item.sourceLabel,
    ...(item.originDetail ? { originDetail: item.originDetail } : {}),
    ...(item.toolName ? { toolName: item.toolName } : {}),
    turnNumber: item.turnNumber,
    ...(item.turnId ? { turnId: item.turnId } : {}),
    ...(item.stepId ? { stepId: item.stepId } : {}),
    ...(item.timestampMs !== undefined ? { timestampMs: item.timestampMs } : {}),
    tokens: item.tokens,
    byteSize: item.byteSize,
    sharePct: item.sharePct,
    tokenAttribution: resolveAttribution(item),
    snapshot: {
      pointIndex: snapshot.point.index,
      turnNumber: snapshot.point.turnNumber,
      activeTokens: snapshot.activeTokens,
      visibleContentTokens: snapshot.visibleContentTokens,
      systemOverheadTokens: snapshot.systemOverheadTokens,
      ...(snapshot.contextWindow !== undefined ? { contextWindow: snapshot.contextWindow } : {}),
      ...(snapshot.utilizationRatio !== undefined
        ? { utilizationPct: Number((snapshot.utilizationRatio * 100).toFixed(1)) }
        : {}),
    },
    ...(item.overheadBreakdown ? { overheadBreakdown: item.overheadBreakdown } : {}),
    ...(item.toolIoSplit
      ? {
        toolIoSplit: {
          inputBytes: item.toolIoSplit.inputBytes,
          outputBytes: item.toolIoSplit.outputBytes,
          inputTokens: item.toolIoSplit.inputTokens,
          outputTokens: item.toolIoSplit.outputTokens,
        },
      }
      : {}),
    ...(item.subSources && item.subSources.length > 0
      ? {
        subSources: item.subSources.map(sub => ({
          id: sub.id,
          kind: sub.kind,
          label: sub.label,
          ...(sub.detail ? { detail: sub.detail } : {}),
          source: sub.source,
          tokens: sub.tokens,
          byteSize: sub.byteSize,
          sharePct: sub.sharePct,
          ...(sub.count !== undefined ? { count: sub.count } : {}),
          ...(sub.itemNames && sub.itemNames.length > 0 ? { itemNames: sub.itemNames } : {}),
          ...(sub.content !== undefined ? { contentChars: sub.content.length } : {}),
          ...(sub.truncated ? { truncated: true } : {}),
        })),
      }
      : {}),
  }
  return JSON.stringify(payload, null, 2)
}

/** Right-side tabbed split detail inspector for a selected loaded context item. */
export function TraceContextDetail({
  t,
  item,
  snapshot,
  onClose,
  onInspectStepInTimeline,
  onLocateStepInChat,
  onCopyText,
}: TraceContextDetailProps) {
  const hasBreakdown = Boolean(item.subSources && item.subSources.length > 0)
  const tabs = useMemo<readonly ContextDetailTabId[]>(
    () => (hasBreakdown ? ['overview', 'breakdown', 'content', 'raw'] : ['overview', 'content', 'raw']),
    [hasBreakdown],
  )

  const [manualTab, setManualTab] = useState<ContextDetailTabId | undefined>(undefined)
  const [activeTab, setActiveTab] = useState<ContextDetailTabId>(() => defaultTabForItem(item))
  const [expandedSubIds, setExpandedSubIds] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedChipIds, setExpandedChipIds] = useState<ReadonlySet<string>>(() => new Set())
  const [fullSubContentIds, setFullSubContentIds] = useState<ReadonlySet<string>>(() => new Set())
  const [fullBodyExpanded, setFullBodyExpanded] = useState(false)
  const [highlightedSubId, setHighlightedSubId] = useState<string | undefined>(undefined)
  const [pendingSubJumpId, setPendingSubJumpId] = useState<string | undefined>(undefined)
  const tabButtonRefs = useRef<Partial<Record<ContextDetailTabId, HTMLButtonElement | null>>>({})
  const breakdownListRef = useRef<HTMLDivElement>(null)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
  }, [])

  useEffect(() => {
    setExpandedSubIds(new Set())
    setExpandedChipIds(new Set())
    setFullSubContentIds(new Set())
    setFullBodyExpanded(false)
    setHighlightedSubId(undefined)
    setPendingSubJumpId(undefined)
    if (manualTab && tabs.includes(manualTab)) {
      setActiveTab(manualTab)
    } else {
      setActiveTab(defaultTabForItem(item))
    }
  }, [item.id, tabs])

  const effectiveTab: ContextDetailTabId = tabs.includes(activeTab) ? activeTab : defaultTabForItem(item)

  const selectTab = (next: ContextDetailTabId) => {
    setManualTab(next)
    setActiveTab(next)
  }

  const handleTabKeyDown = (event: ButtonKeyEvent, index: number) => {
    let nextIndex: number | undefined
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = tabs.length - 1
    if (nextIndex === undefined) return
    event.preventDefault()
    const targetTab = tabs[nextIndex]!
    selectTab(targetTab)
    tabButtonRefs.current[targetTab]?.focus()
  }

  const toggleSubExpanded = (subId: string) => {
    setExpandedSubIds(curr => {
      const next = new Set(curr)
      if (next.has(subId)) next.delete(subId)
      else next.add(subId)
      return next
    })
  }

  const expandChips = (subId: string) => {
    setExpandedChipIds(curr => {
      const next = new Set(curr)
      next.add(subId)
      return next
    })
  }

  const attribution = resolveAttribution(item)
  const timeLabel = item.timestampMs !== undefined ? formatWallClockMs(item.timestampMs) : undefined
  const originText = item.originDetail && item.toolName && !item.originDetail.includes(item.toolName)
    ? `${item.toolName} · ${item.originDetail}`
    : item.originDetail ?? item.toolName

  const toggleFullSubContent = (subId: string) => {
    setFullSubContentIds(curr => {
      const next = new Set(curr)
      if (next.has(subId)) next.delete(subId)
      else next.add(subId)
      return next
    })
  }

  const contentLineCount = useMemo(() => countLines(item.fullText), [item.fullText])
  const bodyView = useMemo(
    () => resolveExpandableTextView(item.fullText, INITIAL_CONTENT_PREVIEW_CHARS, fullBodyExpanded),
    [item.fullText, fullBodyExpanded],
  )
  const rawJsonText = useMemo(() => buildRawJsonPayload(item, snapshot), [item, snapshot])

  const subSources = item.subSources ?? []
  const hasParsedSubs = hasParsedSystemBreakdown(item)

  const jumpToSubSource = (subId: string) => {
    const match = subSources.find(sub => sub.id === subId)
    if (!match) return
    const canExpand = Boolean(match.content || match.detail || (match.itemNames && match.itemNames.length > 0))
    if (canExpand) {
      setExpandedSubIds(curr => {
        if (curr.has(subId)) return curr
        const next = new Set(curr)
        next.add(subId)
        return next
      })
    }
    if (effectiveTab !== 'breakdown' && tabs.includes('breakdown')) {
      selectTab('breakdown')
    }
    setPendingSubJumpId(subId)
  }

  useEffect(() => {
    if (!pendingSubJumpId || effectiveTab !== 'breakdown') return
    const targetId = pendingSubJumpId
    setPendingSubJumpId(undefined)
    setHighlightedSubId(targetId)
    if (highlightTimerRef.current !== undefined) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedSubId(undefined), 1400)
    const raf = requestAnimationFrame(() => {
      const container = breakdownListRef.current
      if (!container) return
      const card = Array.from(container.querySelectorAll<HTMLElement>('[data-ctx-subsource-id]'))
        .find(node => node.dataset.ctxSubsourceId === targetId)
      const reduceMotion = typeof window !== 'undefined'
        && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      card?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' })
    })
    return () => cancelAnimationFrame(raf)
  }, [pendingSubJumpId, effectiveTab])

  const formatSubSegmentLabel = (sub: ContextSourceBreakdownItem) =>
    `${sub.label} · ${sub.source === 'parsed' ? '~' : ''}${formatCompactNumber(sub.tokens)} tok (${
      formatOneDecimal(sub.sharePct)
    }%)`
  const showSystemSummaryStack = (
    item.category === 'system'
    || item.category === 'compaction'
    || item.id === 'ctx:prior-history'
  )
    && subSources.length > 0
  const encryptedCompactionSub = item.category === 'compaction'
    ? subSources.find(sub => sub.kind === 'compaction-encrypted')
    : undefined
  const toolSplit = item.toolIoSplit
  const toolTotalBytes = toolSplit ? Math.max(1, toolSplit.inputBytes + toolSplit.outputBytes) : 1
  const toolInputPct = toolSplit ? Number(((toolSplit.inputBytes / toolTotalBytes) * 100).toFixed(1)) : 0
  const toolOutputPct = toolSplit ? Number((100 - toolInputPct).toFixed(1)) : 0

  const renderSubSourceCard = (sub: ContextSourceBreakdownItem) => {
    const isExpanded = expandedSubIds.has(sub.id)
    const chipsExpanded = expandedChipIds.has(sub.id)
    const allNames = sub.itemNames ?? []
    const visibleNames = chipsExpanded ? allNames : allNames.slice(0, MAX_INLINE_CHIPS)
    const hiddenNamesCount = Math.max(0, allNames.length - visibleNames.length)
    const canExpand = Boolean(sub.content || sub.detail || allNames.length > 0)
    const kindBadgeText = t(CONTEXT_SUBSOURCE_KIND_LABEL_KEY[sub.kind])
    const showDistinctKindBadge = sub.label.trim().toLowerCase() !== kindBadgeText.trim().toLowerCase()
    const isSubFull = fullSubContentIds.has(sub.id)
    const subView = sub.content
      ? resolveExpandableTextView(sub.content, INITIAL_SUBSOURCE_PREVIEW_CHARS, isSubFull)
      : undefined
    const subLines = sub.content ? countLines(sub.content) : 0

    return (
      <div
        key={sub.id}
        className='cx-ctx-sub-card'
        data-ctx-subsource-id={sub.id}
        data-subkind={sub.kind}
        data-expanded={isExpanded ? 'true' : undefined}
        data-highlighted={highlightedSubId === sub.id ? 'true' : undefined}
      >
        <button
          type='button'
          className='cx-ctx-sub-head'
          aria-expanded={canExpand ? isExpanded : undefined}
          disabled={!canExpand}
          onClick={() => canExpand && toggleSubExpanded(sub.id)}
        >
          <span className='cx-ctx-sub-head-left'>
            <span className='cx-ctx-sub-dot' data-subkind={sub.kind} aria-hidden='true' />
            {showDistinctKindBadge && (
              <span className='cx-ctx-sub-badge' data-subkind={sub.kind}>
                {kindBadgeText}
              </span>
            )}
            <span className='cx-ctx-sub-label'>{sub.label}</span>
            {sub.count !== undefined && sub.count > 0 && (
              <span className='cx-ctx-sub-count'>
                ×{sub.count}
              </span>
            )}
          </span>
          <span className='cx-ctx-sub-metrics'>
            {sub.byteSize > 0 && <span className='cx-ctx-sub-bytes'>{formatByteSize(sub.byteSize)}</span>}
            <span className='cx-ctx-sub-tokens'>
              {sub.source === 'parsed' ? '~' : ''}
              {formatCompactNumber(sub.tokens)} tok
            </span>
            <span className='cx-ctx-sub-share'>{formatOneDecimal(sub.sharePct)}%</span>
            {canExpand && (
              <span className='cx-ctx-sub-caret' aria-hidden='true'>
                {isExpanded ? '▾' : '▸'}
              </span>
            )}
          </span>
        </button>

        <div className='cx-ctx-sub-bar-track' aria-hidden='true'>
          <span
            className='cx-ctx-sub-bar-fill'
            data-subkind={sub.kind}
            style={{ width: `${Math.max(2, Math.min(100, sub.sharePct))}%` }}
          />
        </div>

        {sub.detail && <p className='cx-ctx-sub-detail'>{sub.detail}</p>}

        {visibleNames.length > 0 && (
          <div className='cx-ctx-sub-chips' data-ctx-subsource-chips={sub.id}>
            {visibleNames.map(name => (
              <span key={name} className='cx-ctx-sub-chip'>
                {name}
              </span>
            ))}
            {hiddenNamesCount > 0 && (
              <button
                type='button'
                className='cx-ctx-sub-chip cx-ctx-sub-chip-more'
                onClick={() => expandChips(sub.id)}
              >
                +{hiddenNamesCount} {t('trace.context.detail.more.items')}
              </button>
            )}
          </div>
        )}

        {isExpanded && (
          <div className='cx-ctx-sub-expanded' data-ctx-subsource-body={sub.id}>
            {subView
              ? (
                <>
                  <div className='cx-ctx-sub-pre-head'>
                    <span className='cx-ctx-content-stats'>
                      {formatCompactNumber(subLines)} {t('trace.context.detail.stats.lines')} ·{' '}
                      {formatCompactNumber(sub.content!.length)} {t('trace.context.detail.stats.chars')}
                      {sub.truncated ? ` · ${t('trace.context.detail.breakdown.truncated')}` : ''}
                    </span>
                    <div className='cx-ctx-pre-actions'>
                      {subView.isLong && (
                        <button
                          type='button'
                          className='cx-ctx-action-btn'
                          data-ctx-expand-subsource={sub.id}
                          data-expanded={isSubFull ? 'true' : undefined}
                          onClick={() => toggleFullSubContent(sub.id)}
                        >
                          <span>
                            {isSubFull
                              ? t('trace.context.detail.content.collapse')
                              : `${t('trace.context.detail.content.expand')} (${
                                formatCompactNumber(sub.content!.length)
                              })`}
                          </span>
                        </button>
                      )}
                      {onCopyText && (
                        <button
                          type='button'
                          className='cx-ctx-action-btn'
                          data-ctx-copy-subsource={sub.id}
                          onClick={() => onCopyText(sub.content!)}
                        >
                          <CopyIcon className='cx-ctx-btn-icon' />
                          <span>{t('message.copy')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <pre className='cx-ctx-sub-pre' data-ctx-subsource-pre={sub.id}>{subView.displayText}</pre>
                  {subView.isLong && (
                    <button
                      type='button'
                      className='cx-ctx-expand-seam-btn'
                      data-ctx-expand-subsource-bottom={sub.id}
                      onClick={() => toggleFullSubContent(sub.id)}
                    >
                      {isSubFull
                        ? t('trace.context.detail.content.collapse')
                        : `${t('trace.context.detail.content.expand')} · ${formatCompactNumber(subLines)} ${
                          t('trace.context.detail.stats.lines')
                        } / ${formatCompactNumber(sub.content!.length)} ${t('trace.context.detail.stats.chars')}`}
                    </button>
                  )}
                </>
              )
              : <p className='cx-ctx-sub-empty'>{t('trace.context.detail.breakdown.no-text')}</p>}
          </div>
        )}
      </div>
    )
  }

  return (
    <aside
      className='cx-ctx-detail-panel'
      data-ctx-detail-panel='true'
      data-category={item.category}
      data-active-tab={effectiveTab}
      aria-label={t('trace.context.detail.title')}
    >
      <div className='cx-ctx-detail-head'>
        <div className='cx-ctx-detail-title-group'>
          <span className='cx-ctx-dot' data-category={item.category} aria-hidden='true' />
          <span className='cx-ctx-cat-badge' data-category={item.category}>
            {isPureUnloadedHistoryChunk(item)
              ? t('trace.context.sub.unloaded-history')
              : t(DETAIL_CATEGORY_LABEL_KEY[item.category])}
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

      <div
        className='cx-ctx-detail-tabs'
        role='tablist'
        aria-label={t('trace.context.detail.tabs')}
      >
        {tabs.map((tabId, index) => {
          const isSelected = effectiveTab === tabId
          return (
            <button
              key={tabId}
              ref={el => {
                tabButtonRefs.current[tabId] = el
              }}
              id={`cx-ctx-tab-${tabId}`}
              type='button'
              role='tab'
              className='cx-ctx-detail-tab'
              aria-selected={isSelected}
              aria-controls={`cx-ctx-tabpanel-${tabId}`}
              tabIndex={isSelected ? 0 : -1}
              data-ctx-detail-tab={tabId}
              data-active={isSelected ? 'true' : undefined}
              onClick={() => selectTab(tabId)}
              onKeyDown={event => handleTabKeyDown(event, index)}
            >
              <DetailTabIcon tabId={tabId} />
              <span>{t(TAB_LABEL_KEY[tabId])}</span>
            </button>
          )
        })}
      </div>

      <div
        id={`cx-ctx-tabpanel-${effectiveTab}`}
        role='tabpanel'
        aria-labelledby={`cx-ctx-tab-${effectiveTab}`}
        className='cx-ctx-detail-body'
        data-ctx-tabpanel={effectiveTab}
      >
        {effectiveTab === 'overview' && (
          <>
            <dl className='cx-ctx-detail-meta'>
              <div className='cx-ctx-detail-meta-row'>
                <dt>{t('trace.context.detail.category')}</dt>
                <dd>
                  {isPureUnloadedHistoryChunk(item)
                    ? t('trace.context.sub.unloaded-history')
                    : t(DETAIL_CATEGORY_LABEL_KEY[item.category])}
                </dd>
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
                    {attribution === 'measured' ? '' : '~'}
                    {formatCompactNumber(item.tokens)} tok
                  </span>
                  <span className='cx-ctx-source-badge' data-source={attribution}>
                    {t(ATTRIBUTION_LABEL_KEY[attribution])}
                  </span>
                </dd>
              </div>
              <div className='cx-ctx-detail-meta-row'>
                <dt>{t('trace.context.detail.share')}</dt>
                <dd className='cx-ctx-detail-share-cell'>
                  <span>
                    {formatOneDecimal(item.sharePct)}% / ~{formatCompactNumber(snapshot.activeTokens)} tok
                  </span>
                  <span className='cx-ctx-overview-share-track' aria-hidden='true'>
                    <span
                      className='cx-ctx-overview-share-fill'
                      data-category={item.category}
                      style={{ width: `${Math.max(2, Math.min(100, item.sharePct))}%` }}
                    />
                  </span>
                </dd>
              </div>
            </dl>

            {showSystemSummaryStack && (
              <section className='cx-ctx-overview-card' data-ctx-overview-breakdown='true'>
                <div className='cx-ctx-overview-card-head'>
                  <h5 className='cx-ctx-overview-card-title'>{t('trace.context.detail.breakdown.summary')}</h5>
                  <button
                    type='button'
                    className='cx-ctx-link-btn'
                    data-ctx-jump-breakdown='true'
                    onClick={() => selectTab('breakdown')}
                  >
                    {t('trace.context.detail.breakdown.open')} →
                  </button>
                </div>
                <div
                  className='cx-ctx-sub-stack-bar'
                  role='group'
                  aria-label={t('trace.context.detail.breakdown.summary')}
                >
                  {subSources.map(sub => {
                    const segLabel = formatSubSegmentLabel(sub)
                    return (
                      <button
                        key={sub.id}
                        type='button'
                        className='cx-ctx-sub-stack-seg'
                        data-subkind={sub.kind}
                        data-ctx-stack-target={sub.id}
                        style={{ flexGrow: Math.max(0.5, sub.sharePct) }}
                        title={segLabel}
                        aria-label={segLabel}
                        onClick={() => jumpToSubSource(sub.id)}
                      />
                    )
                  })}
                </div>
                <div className='cx-ctx-overview-sub-list'>
                  {subSources.slice(0, 6).map(sub => (
                    <div key={sub.id} className='cx-ctx-overview-sub-row'>
                      <span className='cx-ctx-overview-sub-name'>
                        <span className='cx-ctx-sub-dot' data-subkind={sub.kind} aria-hidden='true' />
                        <span>{sub.label}</span>
                      </span>
                      <span className='cx-ctx-overview-sub-val'>
                        {formatCompactNumber(sub.tokens)} tok ({formatOneDecimal(sub.sharePct)}%)
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {toolSplit && (
              <section className='cx-ctx-overview-card' data-ctx-tool-io='true'>
                <div className='cx-ctx-overview-card-head'>
                  <h5 className='cx-ctx-overview-card-title'>{t('trace.context.detail.tool.io')}</h5>
                  {hasBreakdown && (
                    <button
                      type='button'
                      className='cx-ctx-link-btn'
                      onClick={() => selectTab('breakdown')}
                    >
                      {t('trace.context.detail.breakdown.open')} →
                    </button>
                  )}
                </div>
                <div
                  className='cx-ctx-sub-stack-bar'
                  role='group'
                  aria-label={t('trace.context.detail.tool.io')}
                >
                  {toolSplit.inputBytes > 0 && (() => {
                    const inputSub = subSources.find(s => s.kind === 'tool-input')
                    const inputLabel = `${t('trace.context.sub.tool-input')} · ~${
                      formatCompactNumber(toolSplit.inputTokens)
                    } tok (${formatOneDecimal(toolInputPct)}%)`
                    return (
                      <button
                        type='button'
                        className='cx-ctx-sub-stack-seg'
                        data-subkind='tool-input'
                        data-ctx-stack-target={inputSub?.id}
                        style={{ flexGrow: Math.max(1, toolInputPct) }}
                        title={inputLabel}
                        aria-label={inputLabel}
                        onClick={() => {
                          if (inputSub) jumpToSubSource(inputSub.id)
                          else if (tabs.includes('breakdown')) selectTab('breakdown')
                        }}
                      />
                    )
                  })()}
                  {toolSplit.outputBytes > 0 && (() => {
                    const outputSub = subSources.find(s => s.kind === 'tool-output')
                    const outputLabel = `${t('trace.context.sub.tool-output')} · ~${
                      formatCompactNumber(toolSplit.outputTokens)
                    } tok (${formatOneDecimal(toolOutputPct)}%)`
                    return (
                      <button
                        type='button'
                        className='cx-ctx-sub-stack-seg'
                        data-subkind='tool-output'
                        data-ctx-stack-target={outputSub?.id}
                        style={{ flexGrow: Math.max(1, toolOutputPct) }}
                        title={outputLabel}
                        aria-label={outputLabel}
                        onClick={() => {
                          if (outputSub) jumpToSubSource(outputSub.id)
                          else if (tabs.includes('breakdown')) selectTab('breakdown')
                        }}
                      />
                    )
                  })()}
                </div>
                <div className='cx-ctx-overview-sub-list'>
                  <div className='cx-ctx-overview-sub-row'>
                    <span className='cx-ctx-overview-sub-name'>
                      <span className='cx-ctx-sub-dot' data-subkind='tool-input' aria-hidden='true' />
                      <span>{t('trace.context.sub.tool-input')}</span>
                    </span>
                    <span className='cx-ctx-overview-sub-val'>
                      {formatByteSize(toolSplit.inputBytes)} · ~{formatCompactNumber(toolSplit.inputTokens)} tok (
                      {formatOneDecimal(toolInputPct)}%)
                    </span>
                  </div>
                  <div className='cx-ctx-overview-sub-row'>
                    <span className='cx-ctx-overview-sub-name'>
                      <span className='cx-ctx-sub-dot' data-subkind='tool-output' aria-hidden='true' />
                      <span>{t('trace.context.sub.tool-output')}</span>
                    </span>
                    <span className='cx-ctx-overview-sub-val'>
                      {formatByteSize(toolSplit.outputBytes)} · ~{formatCompactNumber(toolSplit.outputTokens)} tok (
                      {formatOneDecimal(toolOutputPct)}%)
                    </span>
                  </div>
                </div>
              </section>
            )}

            {item.overheadBreakdown && (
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
                    <span>{formatCompactNumber(item.overheadBreakdown.derivedOverheadTokens)} tok</span>
                  </div>
                  {item.overheadBreakdown.parsedSystemTokens !== undefined
                    && item.overheadBreakdown.parsedSystemTokens > 0 && (
                    <div className='cx-ctx-derivation-row'>
                      <span>{t('trace.context.detail.derivation.parsed')}</span>
                      <span>~{formatCompactNumber(item.overheadBreakdown.parsedSystemTokens)} tok</span>
                    </div>
                  )}
                  {item.overheadBreakdown.priorHistoryTokens !== undefined
                    && item.overheadBreakdown.priorHistoryTokens > 0 && (
                    <div className='cx-ctx-derivation-row'>
                      <span>
                        {item.overheadBreakdown.hasCompactedHistory === false
                          ? t('trace.context.detail.derivation.unloaded')
                          : t('trace.context.detail.derivation.prior')}
                      </span>
                      <span>~{formatCompactNumber(item.overheadBreakdown.priorHistoryTokens)} tok</span>
                    </div>
                  )}
                  {item.overheadBreakdown.unobservedOverheadTokens !== undefined
                    && item.overheadBreakdown.unobservedOverheadTokens > 0 && (
                    <div className='cx-ctx-derivation-row'>
                      <span>{t('trace.context.detail.derivation.unobserved')}</span>
                      <span>~{formatCompactNumber(item.overheadBreakdown.unobservedOverheadTokens)} tok</span>
                    </div>
                  )}
                </div>
                <p className='cx-ctx-derivation-note'>
                  ~{formatCompactNumber(snapshot.activeTokens)} − ~
                  {formatCompactNumber(snapshot.visibleContentTokens)} ={' '}
                  {formatCompactNumber(snapshot.systemOverheadTokens)} tok
                </p>
              </section>
            )}

            {item.category === 'system' && !hasParsedSubs && snapshot.categoryBreakdown.length > 0 && (
              <section className='cx-ctx-overview-card' data-ctx-snapshot-shares='true'>
                <h5 className='cx-ctx-overview-card-title'>{t('trace.context.detail.snapshot.shares')}</h5>
                <div className='cx-ctx-overview-sub-list'>
                  {snapshot.categoryBreakdown.map(seg => (
                    <div key={seg.category} className='cx-ctx-overview-sub-row'>
                      <span className='cx-ctx-overview-sub-name'>
                        <span className='cx-ctx-dot' data-category={seg.category} aria-hidden='true' />
                        <span>{t(DETAIL_CATEGORY_LABEL_KEY[seg.category])}</span>
                      </span>
                      <span className='cx-ctx-overview-sub-val'>
                        {formatCompactNumber(seg.tokens)} tok ({formatOneDecimal(seg.sharePct)}%)
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {effectiveTab === 'breakdown' && (
          <div className='cx-ctx-breakdown-pane' data-ctx-breakdown-pane='true'>
            {encryptedCompactionSub && (
              <div className='cx-ctx-compaction-notice' data-ctx-encrypted-notice='true'>
                <div className='cx-ctx-compaction-notice-head'>
                  <span className='cx-ctx-compaction-notice-dot' aria-hidden='true' />
                  <span>{t('trace.context.compaction.encrypted.title')}</span>
                </div>
                <div className='cx-ctx-compaction-notice-meta'>
                  {encryptedCompactionSub.byteSize > 0 && (
                    <span>
                      {t('trace.context.compaction.encrypted.bytes')} {formatByteSize(encryptedCompactionSub.byteSize)}
                    </span>
                  )}
                  {item.originDetail && <span>{item.originDetail}</span>}
                </div>
              </div>
            )}
            {subSources.length > 0 && (
              <div
                className='cx-ctx-sub-stack-bar'
                data-ctx-breakdown-stack='true'
                role='group'
                aria-label={t('trace.context.detail.breakdown.summary')}
              >
                {subSources.map(sub => {
                  const segLabel = formatSubSegmentLabel(sub)
                  return (
                    <button
                      key={sub.id}
                      type='button'
                      className='cx-ctx-sub-stack-seg'
                      data-subkind={sub.kind}
                      data-ctx-stack-target={sub.id}
                      style={{ flexGrow: Math.max(0.5, sub.sharePct) }}
                      title={segLabel}
                      aria-label={segLabel}
                      onClick={() => jumpToSubSource(sub.id)}
                    />
                  )
                })}
              </div>
            )}

            <div ref={breakdownListRef} className='cx-ctx-breakdown-list' data-ctx-breakdown-list='true'>
              {subSources.map(renderSubSourceCard)}
            </div>
          </div>
        )}

        {effectiveTab === 'content' && (
          <div className='cx-ctx-detail-content cx-ctx-detail-content-fill' data-ctx-content-pane='true'>
            <div className='cx-ctx-detail-content-head'>
              <span className='cx-ctx-content-stats'>
                {formatCompactNumber(contentLineCount)} {t('trace.context.detail.stats.lines')} ·{' '}
                {formatCompactNumber(item.fullText.length)} {t('trace.context.detail.stats.chars')} ·{' '}
                {formatByteSize(item.byteSize)}
              </span>
              <div className='cx-ctx-pre-actions'>
                {bodyView.isLong && (
                  <button
                    type='button'
                    className='cx-ctx-action-btn'
                    data-ctx-expand-content='true'
                    data-expanded={fullBodyExpanded ? 'true' : undefined}
                    onClick={() =>
                      setFullBodyExpanded(curr => !curr)}
                  >
                    <span>
                      {fullBodyExpanded
                        ? t('trace.context.detail.content.collapse')
                        : `${t('trace.context.detail.content.expand')} (${formatCompactNumber(item.fullText.length)})`}
                    </span>
                  </button>
                )}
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
            </div>
            <pre className='cx-ctx-detail-pre cx-ctx-detail-pre-full' data-ctx-content-pre='true'>
              {bodyView.displayText}
            </pre>
            {bodyView.isLong && (
              <button
                type='button'
                className='cx-ctx-expand-seam-btn'
                data-ctx-expand-content-bottom='true'
                onClick={() =>
                  setFullBodyExpanded(curr => !curr)}
              >
                {fullBodyExpanded
                  ? t('trace.context.detail.content.collapse')
                  : `${t('trace.context.detail.content.expand')} · ${formatCompactNumber(contentLineCount)} ${
                    t('trace.context.detail.stats.lines')
                  } / ${formatCompactNumber(item.fullText.length)} ${t('trace.context.detail.stats.chars')}`}
              </button>
            )}
          </div>
        )}

        {effectiveTab === 'raw' && (
          <div className='cx-ctx-detail-content cx-ctx-detail-content-fill' data-ctx-raw-pane='true'>
            <div className='cx-ctx-detail-content-head'>
              <span>{t('trace.context.detail.raw.title')}</span>
              {onCopyText && (
                <button
                  type='button'
                  className='cx-ctx-action-btn'
                  data-ctx-copy-raw='true'
                  onClick={() => onCopyText(rawJsonText)}
                >
                  <CopyIcon className='cx-ctx-btn-icon' />
                  <span>{t('message.copy')}</span>
                </button>
              )}
            </div>
            <pre className='cx-ctx-detail-pre cx-ctx-detail-pre-full' data-ctx-raw-json='true'>
              {rawJsonText}
            </pre>
          </div>
        )}
      </div>
    </aside>
  )
}
