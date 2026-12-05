import { useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import type { ResolvedEndpointDisplay, SessionContinuationEvent } from './continuation-history.js'
import type { Copy } from './locales.js'
import type { ContinuationHistoryCategory, ContinuationLinkScope, Ref } from './session.js'

function badgeLabel(event: SessionContinuationEvent, t: Copy): string {
  if (event.mode === 'fork') return t('continuation.mode.fork')
  const scope: ContinuationLinkScope = event.scope
  if (scope === 'cross-runtime') return t('continuation.scope.cross-runtime')
  if (scope === 'same-runtime-service') return t('continuation.scope.service')
  if (scope === 'same-runtime-model') return t('continuation.scope.model')
  return t('continuation.scope.general')
}

function directionHeading(event: SessionContinuationEvent, t: Copy): string {
  if (event.mode === 'fork') {
    return event.direction === 'outgoing' ? t('continuation.history.fork.to') : t('continuation.history.fork.from')
  }
  return event.direction === 'outgoing' ? t('continuation.history.to') : t('continuation.history.from')
}

function formatEndpoint(endpoint: ResolvedEndpointDisplay | undefined): string {
  if (!endpoint) return ''
  const runtime = endpoint.runtimeLabel ?? endpoint.runtimeId ?? ''
  const service = endpoint.serviceLabel ?? endpoint.serviceId ?? ''
  const model = endpoint.modelLabel ?? endpoint.modelId ?? ''
  const base = runtime && service && service !== runtime
    ? `${runtime} · ${service}`
    : (runtime || service)
  if (base && model) return `${base} / ${model}`
  return base || model
}

function formatCategories(categories: readonly ContinuationHistoryCategory[], t: Copy): string {
  return categories
    .map(
      cat => (cat === 'user-text' ? t('continuation.category.user-text') : t('continuation.category.assistant-text')),
    )
    .join(' · ')
}

export function ContinuationEventCard({
  t,
  event,
  highlighted,
  busy,
  onOpenPeer,
}: {
  readonly t: Copy
  readonly event: SessionContinuationEvent
  readonly highlighted: boolean
  readonly busy: boolean
  readonly onOpenPeer?: (peerRef: Ref) => Promise<string | undefined>
}) {
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')

  const isOutgoing = event.direction === 'outgoing'
  const heading = directionHeading(event, t)
  const badge = badgeLabel(event, t)
  const sourceDisplay = formatEndpoint(event.sourceEndpoint)
  const destinationDisplay = formatEndpoint(event.destinationEndpoint)
  const peerRefText = event.peerVisible && event.peerRef
    ? `${event.peerRef.providerId} / ${event.peerRef.remoteSessionId}`
    : undefined
  const targetModelText = event.targetModel
    ? `${event.targetModel.providerId} / ${event.targetModel.modelId}`
    : undefined
  const actionLabel = isOutgoing
    ? t('continuation.history.open.destination')
    : t('continuation.history.open.source')
  const accessibleName = [heading, `(${badge})`, peerRefText ?? targetModelText].filter(Boolean).join(' ')

  const handleOpen = async () => {
    if (!onOpenPeer || !event.peerVisible || !event.peerRef || busy || opening) return
    setOpening(true)
    setOpenError('')
    try {
      const errorMessage = await onOpenPeer(event.peerRef)
      if (errorMessage) setOpenError(errorMessage)
    } finally {
      setOpening(false)
    }
  }

  return (
    <section
      className='cx-continuation-event'
      data-continuation-id={event.eventId}
      data-direction={event.direction}
      data-mode={event.mode}
      data-scope={event.scope}
      data-highlighted={highlighted ? 'true' : undefined}
      tabIndex={-1}
      aria-label={accessibleName}
    >
      <div className='cx-continuation-event-head'>
        <div className='cx-continuation-event-title-row'>
          <Icon name='session' className='cx-continuation-event-icon' aria-hidden='true' />
          <span className='cx-continuation-event-title'>{heading}</span>
          <span className='cx-continuation-scope-badge' data-scope={event.scope}>
            {badge}
          </span>
        </div>
        {onOpenPeer && event.peerVisible && event.peerRef && (
          <Button
            variant='secondary'
            className='cx-continuation-open-btn'
            disabled={busy || opening}
            aria-label={`${actionLabel}${peerRefText ? ` (${peerRefText})` : ''}`}
            onClick={() => void handleOpen()}
          >
            {actionLabel}
          </Button>
        )}
      </div>

      <div className='cx-continuation-event-body'>
        {sourceDisplay && destinationDisplay && (
          <p className='cx-continuation-route'>
            <span>{sourceDisplay}</span>
            <span className='cx-continuation-arrow' aria-hidden='true'>→</span>
            <span>{destinationDisplay}</span>
          </p>
        )}
        <div className='cx-continuation-meta-row'>
          {peerRefText
            ? (
              <span className='cx-continuation-meta-item'>
                <span className='cx-continuation-meta-key'>
                  {isOutgoing ? t('continuation.history.dest.ref') : t('continuation.history.source.ref')}
                </span>
                <code className='cx-continuation-ref-code'>{peerRefText}</code>
              </span>
            )
            : (
              <span className='cx-continuation-meta-item'>
                <span>{t('continuation.history.peer.hidden')}</span>
              </span>
            )}
          {(!sourceDisplay || !destinationDisplay) && targetModelText && (
            <span className='cx-continuation-meta-item'>
              <span className='cx-continuation-meta-key'>{t('model')}</span>
              <code className='cx-continuation-ref-code'>{targetModelText}</code>
            </span>
          )}
          {event.historyCategories && event.historyCategories.length > 0 && (
            <span className='cx-continuation-meta-item'>
              <span className='cx-continuation-meta-key'>{t('continuation.history.categories')}</span>
              <span>{formatCategories(event.historyCategories, t)}</span>
            </span>
          )}
          {event.occurredAt && (
            <span className='cx-continuation-meta-item'>
              <span className='cx-continuation-meta-key'>{t('continuation.history.time')}</span>
              <time dateTime={event.occurredAt}>{event.occurredAt}</time>
            </span>
          )}
        </div>
      </div>

      {openError && (
        <p className='cx-continuation-event-error' role='alert'>
          {openError}
        </p>
      )}
    </section>
  )
}
