import type { CordisXSessionProjection } from 'cordisx/contracts'
import { useMemo } from 'cordisx/react'
import type { Copy } from './locales.js'
import { formatDurationMs } from './trace-analytics.js'
import {
  extractTraceTimingBreakdown,
  type TimingBreakdownSource,
  type TimingPhaseHintKey,
  type TimingPhaseSegment,
  type TraceTimingBreakdownResult,
} from './trace-timing-breakdown.js'
import type { WaterfallEntry } from './trace-waterfall-model.js'
import './trace-timing-breakdown.css'

type Props = {
  readonly t: Copy
  readonly entry: WaterfallEntry
  readonly entries?: readonly WaterfallEntry[]
  readonly session?: CordisXSessionProjection
  readonly breakdown?: TraceTimingBreakdownResult
}

function phaseLabel(phase: TimingPhaseSegment, t: Copy): string {
  if (phase.kind === 'execution-overhead' && phase.labelVariant === 'non-exec-overhead') {
    return t('trace.timing.phase.non-exec-overhead')
  }
  switch (phase.kind) {
    case 'queue':
      return t('trace.timing.phase.queue')
    case 'model-generation':
      return t('trace.timing.phase.model-generation')
    case 'tool-execution':
      return t('trace.timing.phase.tool-execution')
    case 'execution-overhead':
      return t('trace.timing.phase.execution-overhead')
    case 'post-handoff':
      return t('trace.timing.phase.post-handoff')
    case 'reasoning':
      return t('trace.timing.phase.reasoning')
    case 'first-token':
      return t('trace.timing.phase.first-token')
    case 'response-generation':
      return t('trace.timing.phase.response-generation')
    case 'step-execution':
      return t('trace.timing.phase.step-execution')
  }
}

function phaseHintText(hint: TimingPhaseHintKey, telemetryField: string | undefined, t: Copy): string {
  let base: string
  switch (hint) {
    case 'explicit':
      base = t('trace.timing.hint.explicit')
      break
    case 'wall-time':
      base = t('trace.timing.hint.wall-time')
      break
    case 'item-span':
      base = t('trace.timing.hint.item-span')
      break
    case 'prev-gap':
      base = t('trace.timing.hint.prev-gap')
      break
    case 'turn-gap':
      base = t('trace.timing.hint.turn-gap')
      break
    case 'overhead':
      base = t('trace.timing.hint.overhead')
      break
    case 'next-gap':
      base = t('trace.timing.hint.next-gap')
      break
  }
  return telemetryField ? `${base} (${telemetryField})` : base
}

function sourceBadgeLabel(source: TimingBreakdownSource, t: Copy): string {
  if (source === 'measured') return t('trace.timing.source.measured')
  if (source === 'derived') return t('trace.timing.source.derived')
  if (source === 'mixed') return t('trace.timing.source.mixed')
  return t('trace.timing.source.unavailable')
}

function sourceNoteText(source: TimingBreakdownSource, t: Copy): string {
  if (source === 'measured') return t('trace.timing.note.measured')
  if (source === 'derived') return t('trace.timing.note.derived')
  if (source === 'mixed') return t('trace.timing.note.mixed')
  return t('trace.timing.note.unavailable')
}

function formatSharePct(sharePct: number): string {
  if (!Number.isFinite(sharePct) || sharePct <= 0) return '0%'
  if (sharePct < 1) return '<1%'
  if (sharePct >= 99.5) return '100%'
  return `${Math.round(sharePct)}%`
}

function formatPhaseDuration(ms: number): string {
  return formatDurationMs(ms) ?? '0ms'
}

export function TraceTimingBreakdown({ t, entry, entries, session, breakdown: precomputed }: Props) {
  const breakdown = useMemo(
    () => precomputed ?? extractTraceTimingBreakdown({ entry, entries, session }),
    [precomputed, entry, entries, session],
  )

  const totalText = formatPhaseDuration(breakdown.totalMs)
  const midText = formatPhaseDuration(Math.round(breakdown.totalMs / 2))
  const showSeparateStepSpan = breakdown.itemSpanMs !== undefined
    && Math.abs(breakdown.totalMs - breakdown.itemSpanMs) >= 20

  return (
    <section
      className='cx-timing-card'
      data-trace-timing='true'
      data-timing-source={breakdown.source}
      aria-label={t('trace.timing.title')}
    >
      <div className='cx-timing-head'>
        <div className='cx-timing-title-group'>
          <span className='cx-timing-title'>{t('trace.timing.title')}</span>
          <span className='cx-timing-source-pill' data-source={breakdown.source}>
            {sourceBadgeLabel(breakdown.source, t)}
          </span>
        </div>
        {breakdown.hasTiming && (
          <span className='cx-timing-head-total' data-timing-total='true'>
            {totalText}
          </span>
        )}
      </div>

      {!breakdown.hasTiming
        ? (
          <p className='cx-timing-empty' data-timing-unavailable='true'>
            {t('trace.timing.note.unavailable')}
          </p>
        )
        : (
          <>
            <div className='cx-timing-summary-wrap'>
              <div
                className='cx-timing-summary-bar'
                role='img'
                aria-label={`${t('trace.timing.title')}: ${totalText}`}
              >
                {breakdown.phases.map(phase => {
                  const label = phaseLabel(phase, t)
                  const dur = formatPhaseDuration(phase.durationMs)
                  const pct = formatSharePct(phase.sharePct)
                  return (
                    <span
                      key={`sum:${phase.kind}:${phase.startMs}`}
                      className='cx-timing-summary-seg'
                      data-phase={phase.kind}
                      style={{ width: `${phase.widthPct}%` }}
                      title={`${label}: ${dur} (${pct})`}
                    />
                  )
                })}
              </div>
              <div className='cx-timing-axis' aria-hidden='true'>
                <span>0ms</span>
                <span>{midText}</span>
                <span>{totalText}</span>
              </div>
            </div>

            <div className='cx-timing-table' role='table' aria-label={t('trace.timing.title')}>
              <div className='cx-timing-table-head' role='row'>
                <span role='columnheader'>{t('trace.timing.col.phase')}</span>
                <span role='columnheader'>{t('trace.timing.col.timeline')}</span>
                <span role='columnheader' className='cx-timing-col-right'>
                  {t('trace.timing.col.duration')}
                </span>
              </div>
              <div className='cx-timing-rows' role='rowgroup'>
                {breakdown.phases.map(phase => {
                  const label = phaseLabel(phase, t)
                  const dur = formatPhaseDuration(phase.durationMs)
                  const pct = formatSharePct(phase.sharePct)
                  const hint = phaseHintText(phase.hint, phase.telemetryField, t)
                  const sourceTag = phase.source === 'measured'
                    ? t('trace.timing.source.measured')
                    : t('trace.timing.source.derived')
                  const tooltip = `${label} · ${dur} (${pct}) · ${sourceTag} · ${hint}`
                  return (
                    <div
                      key={`${phase.kind}:${phase.startMs}`}
                      className='cx-timing-row'
                      role='row'
                      data-timing-phase={phase.kind}
                      data-timing-phase-source={phase.source}
                      title={tooltip}
                    >
                      <span className='cx-timing-phase-cell' role='cell'>
                        <span className='cx-timing-swatch' data-phase={phase.kind} aria-hidden='true' />
                        <span className='cx-timing-phase-label'>{label}</span>
                      </span>
                      <span className='cx-timing-track' role='cell' aria-hidden='true'>
                        <span className='cx-timing-gridline' style={{ left: '25%' }} />
                        <span className='cx-timing-gridline' style={{ left: '50%' }} />
                        <span className='cx-timing-gridline' style={{ left: '75%' }} />
                        <span
                          className='cx-timing-bar'
                          data-phase={phase.kind}
                          style={{
                            left: `min(${phase.offsetPct}%, calc(100% - 4px))`,
                            width: `${phase.widthPct}%`,
                          }}
                        />
                      </span>
                      <span className='cx-timing-metrics' role='cell'>
                        <span className='cx-timing-dur'>{dur}</span>
                        <span className='cx-timing-pct'>{pct}</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            {breakdown.subCommands.length > 0 && (
              <div className='cx-timing-subcommands' data-timing-subcommands='true'>
                <div className='cx-timing-sub-head'>
                  <span>{t('trace.timing.subcommands.title')}</span>
                  <span className='cx-timing-sub-count'>{breakdown.subCommands.length}</span>
                </div>
                <div className='cx-timing-sub-list'>
                  {breakdown.subCommands.map((sub, idx) => {
                    const subLabel = sub.label ?? `${t('trace.timing.subcommands.default-label')} #${idx + 1}`
                    const subDur = formatPhaseDuration(sub.durationMs)
                    const isFail = sub.exitCode !== undefined && sub.exitCode !== 0
                    return (
                      <div
                        key={sub.id}
                        className='cx-timing-sub-row'
                        data-timing-subcommand='true'
                        title={`${subLabel} · ${subDur}${sub.exitCode !== undefined ? ` · exit ${sub.exitCode}` : ''}`}
                      >
                        <span className='cx-timing-sub-cmd-wrap'>
                          <span className='cx-timing-sub-cmd'>{subLabel}</span>
                          {isFail && <span className='cx-timing-sub-exit'>exit {sub.exitCode}</span>}
                        </span>
                        <span className='cx-timing-sub-track' aria-hidden='true'>
                          <span
                            className='cx-timing-sub-bar'
                            data-error={isFail ? 'true' : undefined}
                            style={{ width: `${sub.sharePct}%` }}
                          />
                        </span>
                        <span className='cx-timing-sub-dur'>{subDur}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <div className='cx-timing-footer'>
              <span className='cx-timing-note'>{sourceNoteText(breakdown.source, t)}</span>
              <span className='cx-timing-total-summary'>
                {showSeparateStepSpan
                  ? (
                    <>
                      <span>
                        {t('trace.timing.total.step-span')} {formatPhaseDuration(breakdown.itemSpanMs!)}
                      </span>
                      <span aria-hidden='true'>·</span>
                      <strong>
                        {t('trace.timing.total.lifecycle')} {totalText}
                      </strong>
                    </>
                  )
                  : (
                    <strong>
                      {t('trace.timing.total')} {totalText}
                    </strong>
                  )}
              </span>
            </div>
          </>
        )}
    </section>
  )
}
