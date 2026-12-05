import type { CordisXSessionSummary } from 'cordisx/contracts'
import { Button, Icon, StatusBadge } from 'cordisx/ui'
import { type ArchivedSessionRecord, effectiveArchivedStatus, summaryFromArchivedRecord } from './archived-sessions.js'
import { ModelGlyph, RuntimeGlyph } from './brand-icons.js'
import type { Copy } from './locales.js'
import { matchesSessionSearch, type OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { resolveSessionControlCapabilities } from './session-menu-actions.js'
import { key, type Ref } from './session.js'

type Props = {
  readonly t: Copy
  readonly records: readonly ArchivedSessionRecord[]
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly selectedKey?: string
  readonly filter: string
  readonly canTaskControl: boolean
  readonly busy: boolean
  readonly onSelectSession: (ref: Ref) => void
  readonly onRestore: (session: CordisXSessionSummary) => void
  readonly onRequestDelete?: (session: CordisXSessionSummary) => void
}

export function ArchivedList({
  t,
  records,
  org,
  runtimeTargets,
  selectedKey,
  filter,
  canTaskControl,
  busy,
  onSelectSession,
  onRestore,
  onRequestDelete,
}: Props) {
  const ordered = [...records].sort((a, b) => b.archivedAt.localeCompare(a.archivedAt))
  const trimmedFilter = filter.trim()
  const items = ordered
    .map(record => ({ record, summary: summaryFromArchivedRecord(record) }))
    .filter(({ summary }) => !trimmedFilter || matchesSessionSearch(summary, trimmedFilter, org, runtimeTargets))

  return (
    <div className='cx-list-scroll cx-archived-list' role='region' aria-label={t('archived.toggle')}>
      {items.length === 0
        ? (
          <p className='cx-list-empty'>
            {trimmedFilter ? t('archived.empty.search') : t('archived.empty')}
          </p>
        )
        : items.map(({ record, summary }) => {
          const canonical = key(summary.ref)
          const meta = org.sessions[canonical]
          const title = meta?.customTitle || displayTitle(summary.title, summary.ref.remoteSessionId)
          const runtime = resolveSessionRuntime(runtimeTargets, summary)
          const runtimeLabel = runtime ? `${t('runtime.short')}: ${runtime.runtimeLabel}` : t('runtime.short')
          const status = effectiveArchivedStatus(record)
          const statusTone = status === 'archived' ? 'neutral' : 'warning'
          const statusLabel = status === 'archiving'
            ? t('archived.status.archiving')
            : status === 'restoring'
            ? t('archived.status.restoring')
            : t('state.archived')
          const restoreLabel = status === 'restoring' ? t('card.retry.restore') : t('card.restore')
          const controlCaps = resolveSessionControlCapabilities({
            supportedCapabilities: canTaskControl ? ['tasks.control'] : [],
            session: summary,
          })
          return (
            <div
              key={canonical}
              className='cx-archived-item'
              data-selected={selectedKey === canonical ? 'true' : undefined}
              data-status={status}
            >
              <button
                type='button'
                className='cx-conversation-row cx-archived-row-btn'
                aria-pressed={selectedKey === canonical}
                onClick={() => onSelectSession(summary.ref)}
              >
                <span className='cx-row-top'>
                  <strong className='cx-row-title' title={title}>{title}</strong>
                  <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
                </span>
                <small
                  className='cx-row-meta cx-option-identity'
                  title={`${
                    runtime ? `${runtime.runtimeLabel} · ` : ''
                  }${summary.ref.providerId} · ${summary.model.modelId}`}
                >
                  <span className='cx-row-runtime-icon' role='img' aria-label={runtimeLabel} title={runtimeLabel}>
                    <RuntimeGlyph runtimeId={runtime?.runtimeId} />
                  </span>
                  <ModelGlyph providerId={summary.ref.providerId} modelId={summary.model.modelId} />
                  <span className='cx-model-option-name'>{summary.model.modelId}</span>
                </small>
              </button>
              {controlCaps.canRestore && (
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-archived-restore-btn'
                  disabled={busy}
                  aria-label={`${restoreLabel}: ${title}`}
                  title={restoreLabel}
                  onClick={() => onRestore(summary)}
                >
                  <Icon name='host:restore' className='cx-btn-icon' aria-hidden='true' />
                </Button>
              )}
              {controlCaps.canDelete && onRequestDelete && (
                <Button
                  variant='ghost'
                  presentation='icon'
                  className='cx-archived-restore-btn cx-menu-item-danger'
                  disabled={busy}
                  aria-label={`${t('session.delete')}: ${title}`}
                  title={t('session.delete')}
                  onClick={() => onRequestDelete(summary)}
                >
                  <Icon name='host:delete' className='cx-btn-icon' aria-hidden='true' />
                </Button>
              )}
            </div>
          )
        })}
    </div>
  )
}
