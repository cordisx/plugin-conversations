import type { ReactNode } from 'cordisx/react'
import type { Copy } from './locales.js'
import type { PluginMessageSignature, PluginToolSignature } from './plugin-renderer-pending.js'
import './plugin-renderer-skeleton.css'

/**
 * Compact, accessible shimmer loading card shown while sibling plugins hydrate
 * their custom tool renderers (e.g. `plugin-channel` for outbound Channel cards).
 */
export function PluginToolRendererSkeleton({
  signature,
  highlighted = false,
  t,
}: {
  readonly signature: PluginToolSignature
  readonly highlighted?: boolean
  readonly t: Copy
}) {
  const label = t('plugin.renderer.loading.view')
  if (signature.placement === 'step-summary') {
    return (
      <div
        className='cx-plugin-skeleton-step'
        role='status'
        aria-busy='true'
        aria-label={label}
        data-plugin-render-skeleton='true'
        data-skeleton-placement='step-summary'
        data-skeleton-kind={signature.kind}
      >
        <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-avatar' aria-hidden='true' />
        <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-title' aria-hidden='true' />
        <span className='cx-plugin-skeleton-status'>{label}</span>
      </div>
    )
  }

  return (
    <section
      className='cx-plugin-skeleton-card'
      role='status'
      aria-busy='true'
      aria-label={label}
      data-plugin-render-skeleton='true'
      data-skeleton-placement={signature.placement}
      data-skeleton-kind={signature.kind}
      data-skeleton-source={signature.source}
      data-skeleton-adapter={signature.adapterId}
      data-highlighted={highlighted ? 'true' : undefined}
    >
      <header className='cx-plugin-skeleton-head'>
        <div className='cx-plugin-skeleton-meta'>
          <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-avatar' aria-hidden='true' />
          <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-title' aria-hidden='true' />
          <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-pill' aria-hidden='true' />
        </div>
        <span className='cx-plugin-skeleton-status'>{label}</span>
      </header>
      <div className='cx-plugin-skeleton-body' aria-hidden='true'>
        <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-line cx-plugin-skeleton-line-primary' />
        <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-line cx-plugin-skeleton-line-secondary' />
      </div>
    </section>
  )
}

/**
 * Compact shimmer placeholder shown for plugin-targeted message envelopes
 * (`@cordisx/<plugin>/<ver>` or custom `@cordisx/message/2` kinds) during initial plugin hydration.
 */
export function PluginMessageRendererSkeleton({
  signature,
  t,
}: {
  readonly signature: PluginMessageSignature
  readonly t: Copy
}) {
  const label = t('plugin.renderer.loading.message')
  return (
    <div
      className='cx-plugin-skeleton-card'
      role='status'
      aria-busy='true'
      aria-label={label}
      data-plugin-render-skeleton='true'
      data-skeleton-placement='message'
      data-skeleton-kind={signature.kind}
      data-skeleton-source={signature.source}
    >
      <header className='cx-plugin-skeleton-head'>
        <div className='cx-plugin-skeleton-meta'>
          <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-avatar' aria-hidden='true' />
          <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-title' aria-hidden='true' />
        </div>
        <span className='cx-plugin-skeleton-status'>{label}</span>
      </header>
      <div className='cx-plugin-skeleton-body' aria-hidden='true'>
        <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-line cx-plugin-skeleton-line-primary' />
        <span className='cx-plugin-skeleton-shimmer cx-plugin-skeleton-line cx-plugin-skeleton-line-secondary' />
      </div>
    </div>
  )
}

/** Subtle fade-in reveal wrapper applied when a skeleton swaps into the hydrated renderer. */
export function PluginHydratedReveal({
  animate,
  children,
}: {
  readonly animate: boolean
  readonly children: ReactNode
}) {
  if (!animate) return <>{children}</>
  return (
    <div className='cx-plugin-hydrated-surface' data-plugin-hydrated='true'>
      {children}
    </div>
  )
}
