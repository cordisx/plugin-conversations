import { useCallback, useEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatCompactNumber } from './trace-analytics.js'
import type { ContextSnapshot } from './trace-context-model.js'
import { formatPercentRatio } from './trace-overview-dashboard-data.js'

export type ContextTurnFetchState = 'idle' | 'loading' | 'error' | 'unavailable'
export type ContextTurnFetchOutcome = 'cached' | 'loaded' | 'not-found' | 'error'

/**
 * Debounced on-demand fetcher for unloaded historical bars selected in the full-session Context Timeline.
 * Avoids spamming requests while scrubbing quickly across bars and bumps `cacheVersion` once cached.
 */
export function useContextTurnFetch(input: {
  readonly sessionKey: string
  readonly activeTurnId: string | undefined
  readonly isSummaryOnly: boolean
  readonly isScrubbing: boolean
  readonly onFetchContextTurn?: (turnId: string) => Promise<ContextTurnFetchOutcome>
  readonly onCacheUpdated: () => void
}) {
  const { sessionKey, activeTurnId, isSummaryOnly, isScrubbing, onFetchContextTurn, onCacheUpdated } = input
  const [fetchStates, setFetchStates] = useState<Readonly<Record<string, ContextTurnFetchState>>>({})
  const inFlightRef = useRef<Set<string>>(new Set())
  const fetchFnRef = useRef(onFetchContextTurn)
  fetchFnRef.current = onFetchContextTurn
  const cacheUpdatedRef = useRef(onCacheUpdated)
  cacheUpdatedRef.current = onCacheUpdated
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    setFetchStates({})
    inFlightRef.current.clear()
  }, [sessionKey])

  const triggerFetch = useCallback((turnId: string) => {
    const fn = fetchFnRef.current
    if (!fn || !turnId || inFlightRef.current.has(turnId)) return
    inFlightRef.current.add(turnId)
    setFetchStates(prev => ({ ...prev, [turnId]: 'loading' }))
    void Promise.resolve()
      .then(() => fn(turnId))
      .then(outcome => {
        if (!mountedRef.current) return
        if (outcome === 'loaded' || outcome === 'cached') {
          setFetchStates(prev => {
            if (!(turnId in prev)) return prev
            const next = { ...prev }
            delete next[turnId]
            return next
          })
          cacheUpdatedRef.current()
          return
        }
        setFetchStates(prev => ({
          ...prev,
          [turnId]: outcome === 'not-found' ? 'unavailable' : 'error',
        }))
      })
      .catch(() => {
        if (!mountedRef.current) return
        setFetchStates(prev => ({ ...prev, [turnId]: 'error' }))
      })
      .finally(() => {
        inFlightRef.current.delete(turnId)
      })
  }, [])

  useEffect(() => {
    if (!isSummaryOnly || isScrubbing || !activeTurnId || !onFetchContextTurn) return
    const existing = fetchStates[activeTurnId]
    if (existing === 'loading' || existing === 'error' || existing === 'unavailable') return
    const timer = setTimeout(() => triggerFetch(activeTurnId), 180)
    return () => clearTimeout(timer)
  }, [isSummaryOnly, isScrubbing, activeTurnId, onFetchContextTurn, fetchStates, triggerFetch])

  const activeFetchState: ContextTurnFetchState = !activeTurnId
    ? 'idle'
    : fetchStates[activeTurnId] ?? 'idle'

  return {
    activeFetchState,
    canFetch: Boolean(onFetchContextTurn && activeTurnId && activeFetchState !== 'unavailable'),
    requestFetch: () => {
      if (activeTurnId) triggerFetch(activeTurnId)
    },
  }
}

function formatDelta(delta: number): string {
  if (delta === 0) return '±0'
  return `${delta > 0 ? '+' : '-'}${formatCompactNumber(Math.abs(delta))}`
}

/**
 * Clean inline card shown when an unloaded historical bar (`isSummaryOnly === true`) is selected
 * on a full-session Context Timeline. Displays cached token summary, timestamp, and preview
 * immediately alongside on-demand turn detail loading state.
 */
export function TraceContextSummaryPanel(input: {
  readonly t: Copy
  readonly snapshot: ContextSnapshot
  readonly fetchState: ContextTurnFetchState
  readonly canFetch: boolean
  readonly onRequestFetch: () => void
}) {
  const { t, snapshot, fetchState, canFetch, onRequestFetch } = input
  const { point } = snapshot
  const hasMetrics = snapshot.hasTokenEstimate !== false
  const utilPct = formatPercentRatio(snapshot.utilizationRatio)
  const preview = point.preview?.trim()

  return (
    <section
      className='cx-ctx-summary-only-card'
      data-ctx-summary-only-panel='true'
      data-turn-number={point.turnNumber}
      data-fetch-state={fetchState}
    >
      <div className='cx-ctx-summary-only-head'>
        <div className='cx-ctx-summary-only-title'>
          <span className='cx-ctx-turn-chip'>#{point.turnNumber}</span>
          <span>{t('trace.context.summary.title')}</span>
          <span className='cx-ctx-tooltip-summary-tag'>{t('trace.context.summary.badge')}</span>
          {point.isCompaction && (
            <span className='cx-ctx-info-badge' data-tone='warn'>
              {t('trace.context.compaction.marker')}
            </span>
          )}
        </div>
        {point.timeLabel && <span className='cx-ctx-strip-meta'>{point.timeLabel}</span>}
      </div>

      <div className='cx-ctx-summary-only-metrics'>
        {hasMetrics
          ? (
            <>
              <strong>
                ~{formatCompactNumber(snapshot.activeTokens)}
                {snapshot.contextWindow ? ` / ${formatCompactNumber(snapshot.contextWindow)}` : ''}
              </strong>
              {utilPct && <span>({utilPct})</span>}
              <span
                className='cx-ctx-delta-badge'
                data-delta={point.isCompaction ? 'compaction' : point.deltaTokens < 0 ? 'down' : 'up'}
              >
                {point.isCompaction
                  ? `${t('trace.context.compaction.drop')} ${formatDelta(point.deltaTokens)}`
                  : `${formatDelta(point.deltaTokens)} tok`}
              </span>
              {point.isCompaction && point.preCompactionTokens !== undefined && (
                <span>
                  {formatCompactNumber(point.preCompactionTokens)} → {formatCompactNumber(snapshot.activeTokens)} tok
                </span>
              )}
            </>
          )
          : <span>{t('trace.context.summary.no-metrics')}</span>}
      </div>

      {preview && <p className='cx-ctx-summary-only-preview'>{preview}</p>}

      <div className='cx-ctx-summary-only-status'>
        {fetchState === 'loading'
          ? (
            <span className='cx-ctx-summary-only-loading' role='status' aria-live='polite'>
              <span className='cx-ctx-backfill-dot' aria-hidden='true' />
              <span>{t('trace.context.turn.loading')}</span>
            </span>
          )
          : fetchState === 'error'
          ? (
            <>
              <span className='cx-ctx-summary-only-note'>{t('trace.context.turn.error')}</span>
              {canFetch && (
                <button
                  type='button'
                  className='cx-ctx-summary-only-action'
                  data-ctx-load-turn='true'
                  onClick={onRequestFetch}
                >
                  {t('trace.context.turn.retry')}
                </button>
              )}
            </>
          )
          : canFetch
          ? (
            <>
              <button
                type='button'
                className='cx-ctx-summary-only-action'
                data-ctx-load-turn='true'
                onClick={onRequestFetch}
              >
                {t('trace.context.turn.load')}
              </button>
              <span className='cx-ctx-summary-only-note'>{t('trace.context.summary.cached-hint')}</span>
            </>
          )
          : (
            <span className='cx-ctx-summary-only-note'>
              {t('trace.context.turn.unavailable')}
            </span>
          )}
      </div>
    </section>
  )
}
