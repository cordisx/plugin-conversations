import { useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import {
  hasVerifiedModelBrand,
  isKnownProviderId,
  ModelGlyph,
  ProviderGlyph,
  type ProviderIconMap,
  resolveServiceDisplayLabel,
  RuntimeGlyph,
} from './brand-icons.js'
import type { ResolvedEndpointDisplay, SessionContinuationEvent } from './continuation-history.js'
import type { Copy } from './locales.js'
import { formatModelDisplay } from './model-display.js'
import type { ContinuationHistoryCategory, ContinuationLinkScope, Ref } from './session.js'
import './continuation-event.css'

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

function resolveEndpointParts(
  endpoint: ResolvedEndpointDisplay | undefined,
  providerIcons?: ProviderIconMap,
) {
  if (!endpoint) return undefined
  const runtimeId = endpoint.runtimeId?.trim() || undefined
  const runtimeLabel = endpoint.runtimeLabel?.trim() || runtimeId || ''
  const serviceId = endpoint.serviceId?.trim() || undefined
  const serviceLabel = serviceId
    ? resolveServiceDisplayLabel(serviceId, endpoint.serviceLabel, providerIcons)
    : (endpoint.serviceLabel?.trim() || '')
  const normalizedRuntime = runtimeLabel.toLowerCase()
  const normalizedService = serviceLabel.toLowerCase()
  const showService = Boolean(serviceLabel && normalizedService !== normalizedRuntime)
  const baseText = runtimeLabel && showService
    ? `${runtimeLabel} · ${serviceLabel}`
    : (runtimeLabel || serviceLabel)
  const modelId = endpoint.modelId?.trim() || undefined
  const formattedModel = modelId || endpoint.modelLabel?.trim()
    ? formatModelDisplay({
      modelId: modelId ?? endpoint.modelLabel?.trim() ?? '',
      label: endpoint.modelLabel,
      providerId: serviceId,
    })
    : undefined
  const modelLabel = formattedModel?.disambiguatedLabel || ''
  const showProviderGlyph = Boolean(
    showService
      && serviceId
      && (providerIcons?.has(serviceId)
        || isKnownProviderId(serviceId)
        || serviceId.toLowerCase().includes('aiden')),
  )
  const showModelGlyph = Boolean(modelId && hasVerifiedModelBrand(modelId))
  return {
    runtimeId,
    serviceId,
    modelId,
    baseText,
    modelLabel,
    showProviderGlyph,
    showModelGlyph,
    providerIcon: serviceId ? providerIcons?.get(serviceId)?.icon : undefined,
    plainText: baseText && modelLabel ? `${baseText} / ${modelLabel}` : (baseText || modelLabel),
  }
}

function EndpointInline({
  endpoint,
  providerIcons,
  fallbackTargetModel,
}: {
  readonly endpoint: ResolvedEndpointDisplay | undefined
  readonly providerIcons?: ProviderIconMap
  readonly fallbackTargetModel?: { readonly providerId: string; readonly modelId: string }
}) {
  const parts = resolveEndpointParts(endpoint, providerIcons)
  if (!parts || !parts.plainText) {
    if (fallbackTargetModel) {
      const hasBrand = hasVerifiedModelBrand(fallbackTargetModel.modelId)
      const fallbackFormatted = formatModelDisplay({
        modelId: fallbackTargetModel.modelId,
        providerId: fallbackTargetModel.providerId,
      })
      return (
        <span className='cx-continuation-endpoint'>
          {hasBrand && (
            <span className='cx-continuation-glyph' data-glyph-kind='model'>
              <ModelGlyph
                providerId={fallbackTargetModel.providerId}
                modelId={fallbackTargetModel.modelId}
                label={fallbackFormatted.modelName}
                size={14}
              />
            </span>
          )}
          <span className='cx-continuation-endpoint-model'>
            <span className='cx-continuation-endpoint-text'>{fallbackFormatted.disambiguatedLabel}</span>
          </span>
        </span>
      )
    }
    return (
      <span className='cx-continuation-endpoint'>
        <span className='cx-continuation-glyph' data-glyph-kind='session'>
          <Icon name='session' className='cx-brand-icon' aria-hidden='true' />
        </span>
      </span>
    )
  }

  const isAidenService = Boolean(parts.serviceId && parts.serviceId.toLowerCase().includes('aiden'))
  return (
    <span className='cx-continuation-endpoint'>
      {parts.runtimeId && (
        <span className='cx-continuation-glyph' data-glyph-kind='runtime'>
          <RuntimeGlyph runtimeId={parts.runtimeId} size={14} />
        </span>
      )}
      {parts.showProviderGlyph && parts.serviceId && (
        <span className='cx-continuation-glyph' data-glyph-kind='provider'>
          {isAidenService && !parts.providerIcon
            ? <RuntimeGlyph runtimeId='aiden' size={14} />
            : <ProviderGlyph providerId={parts.serviceId} icon={parts.providerIcon} size={14} />}
        </span>
      )}
      {parts.baseText && (
        <span className='cx-continuation-endpoint-base'>
          <span className='cx-continuation-endpoint-text'>{parts.baseText}</span>
        </span>
      )}
      {parts.baseText && parts.modelLabel && <span className='cx-continuation-slash' aria-hidden='true'>/</span>}
      {parts.modelLabel && (
        <span className='cx-continuation-endpoint-model'>
          {parts.showModelGlyph && parts.modelId && (
            <span className='cx-continuation-glyph' data-glyph-kind='model'>
              <ModelGlyph
                providerId={parts.serviceId ?? ''}
                modelId={parts.modelId}
                label={parts.modelLabel}
                size={14}
              />
            </span>
          )}
          <span className='cx-continuation-endpoint-text'>{parts.modelLabel}</span>
        </span>
      )}
    </span>
  )
}

function TransitionArrow({ mode }: { readonly mode: SessionContinuationEvent['mode'] }) {
  return (
    <span className='cx-continuation-arrow' aria-hidden='true'>
      {mode === 'fork' && <Icon name='relationship' className='cx-continuation-fork-icon' aria-hidden='true' />}
      <svg className='cx-continuation-arrow-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M3 8H13M13 8L9.25 4.25M13 8L9.25 11.75'
          stroke='currentColor'
          strokeWidth='1.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    </span>
  )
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
  providerIcons,
  highlighted,
  busy,
  onOpenPeer,
}: {
  readonly t: Copy
  readonly event: SessionContinuationEvent
  readonly providerIcons?: ProviderIconMap
  readonly highlighted: boolean
  readonly busy: boolean
  readonly onOpenPeer?: (peerRef: Ref) => Promise<string | undefined>
}) {
  const [expanded, setExpanded] = useState(false)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')

  const isOutgoing = event.direction === 'outgoing'
  const heading = directionHeading(event, t)
  const badge = badgeLabel(event, t)
  const sourceParts = resolveEndpointParts(event.sourceEndpoint, providerIcons)
  const destinationParts = resolveEndpointParts(event.destinationEndpoint, providerIcons)
  const peerRefText = event.peerVisible && event.peerRef
    ? `${event.peerRef.providerId} / ${event.peerRef.remoteSessionId}`
    : undefined
  const targetModelText = event.targetModel
    ? `${event.targetModel.providerId} / ${event.targetModel.modelId}`
    : undefined
  const routeSummary = [sourceParts?.plainText, destinationParts?.plainText ?? event.targetModel?.modelId]
    .filter(Boolean)
    .join(' → ')
  const actionLabel = isOutgoing
    ? t('continuation.history.open.destination')
    : t('continuation.history.open.source')
  const accessibleName = [heading, routeSummary || undefined, `(${badge})`, peerRefText ?? targetModelText]
    .filter(Boolean)
    .join(' ')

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
      data-expanded={expanded ? 'true' : undefined}
      data-highlighted={highlighted ? 'true' : undefined}
      tabIndex={-1}
      aria-label={accessibleName}
    >
      <div className='cx-continuation-divider-row'>
        <button
          type='button'
          className='cx-continuation-divider-trigger'
          aria-expanded={expanded}
          title={accessibleName}
          onClick={() => setExpanded(cur => !cur)}
        >
          <EndpointInline
            endpoint={event.sourceEndpoint}
            providerIcons={providerIcons}
          />
          <TransitionArrow mode={event.mode} />
          <EndpointInline
            endpoint={event.destinationEndpoint}
            providerIcons={providerIcons}
            fallbackTargetModel={event.targetModel}
          />
        </button>
      </div>

      {expanded && (
        <div className='cx-continuation-details'>
          <div className='cx-continuation-details-head'>
            <div className='cx-continuation-details-title-row'>
              <span className='cx-continuation-details-title'>{heading}</span>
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
          {openError && (
            <p className='cx-continuation-event-error' role='alert'>
              {openError}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
