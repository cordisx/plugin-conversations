import { type CSSProperties, type ReactNode, useLayoutEffect, useState } from 'cordisx/react'

const HOST_THEME_TOKEN_PROPS = [
  '--cx-surface',
  '--cx-surface-raised',
  '--cx-backdrop',
  '--cx-text',
  '--cx-muted',
  '--cx-border',
  '--cx-primary',
  '--cx-primary-text',
  '--cx-success',
  '--cx-warning',
  '--cx-danger',
  '--cx-hover',
  '--cx-pressed',
  '--cx-focus',
  '--cx-disabled',
  '--cx-shadow',
  '--cx-accent',
] as const

type PortalCreator = (children: ReactNode, container: Element, key?: string | null) => ReactNode

type CordisXGlobalWithReactRuntime = {
  readonly __cordisxSharedReactRuntime?: {
    readonly reactDom?: {
      readonly createPortal?: PortalCreator
    }
  }
}

const REACT_PORTAL_TYPE = Symbol.for('react.portal')

function createBodyPortalNode(children: ReactNode, container: Element, key: string | null = null): ReactNode {
  const hostCreatePortal = (globalThis as unknown as CordisXGlobalWithReactRuntime)
    .__cordisxSharedReactRuntime
    ?.reactDom
    ?.createPortal
  if (typeof hostCreatePortal === 'function') {
    return hostCreatePortal(children, container, key)
  }
  return {
    $$typeof: REACT_PORTAL_TYPE,
    key: key === null ? null : String(key),
    children,
    containerInfo: container,
    implementation: null,
  } as unknown as ReactNode
}

function readThemeVariables(doc: Document, sourceEl?: HTMLElement | null): CSSProperties {
  const view = doc.defaultView
  if (!view || typeof view.getComputedStyle !== 'function') return { display: 'contents' }
  const themeProbe = (sourceEl?.isConnected ? sourceEl : null)
    ?? doc.querySelector<HTMLElement>('.cx-conversations')
    ?? doc.documentElement
  if (!themeProbe) return { display: 'contents' }
  const computed = view.getComputedStyle(themeProbe)
  const vars: Record<string, string> = { display: 'contents' }
  for (const prop of HOST_THEME_TOKEN_PROPS) {
    const val = computed.getPropertyValue(prop).trim()
    if (val) vars[prop] = val
  }
  const colorScheme = computed.colorScheme?.trim()
  if (colorScheme && colorScheme !== 'normal') {
    vars.colorScheme = colorScheme
  }
  return vars as CSSProperties
}

/**
 * Render floating menus and popovers into `document.body` so ancestor `overflow: hidden`,
 * `transform`, or column stacking contexts never clip or occlude top-layer overlays,
 * while preserving live `--cx-*` theme tokens from the enclosing Host/Conversations root.
 */
export function OverlayPortal({
  children,
  sourceEl,
}: {
  readonly children: ReactNode
  readonly sourceEl?: HTMLElement | null
}) {
  const doc = sourceEl?.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined)
  const portalTarget = doc?.body ?? null
  const [themeStyle, setThemeStyle] = useState<CSSProperties>(() =>
    doc && portalTarget ? readThemeVariables(doc, sourceEl) : { display: 'contents' }
  )

  useLayoutEffect(() => {
    if (!doc || !portalTarget) return
    const sync = () => {
      setThemeStyle(readThemeVariables(doc, sourceEl))
    }
    sync()
    const Observer = doc.defaultView?.MutationObserver
    if (!Observer) return
    const observer = new Observer(sync)
    const observeAttrs = {
      attributes: true,
      attributeFilter: [
        'style',
        'class',
        'data-theme',
        'data-color-theme',
        'data-color-scheme',
        'data-cordisx-app-theme',
      ],
    }
    if (doc.documentElement) observer.observe(doc.documentElement, observeAttrs)
    if (doc.body) observer.observe(doc.body, observeAttrs)
    const conversationsRoot = (sourceEl?.isConnected ? sourceEl.closest<HTMLElement>('.cx-conversations') : null)
      ?? doc.querySelector<HTMLElement>('.cx-conversations')
    if (conversationsRoot?.parentElement) {
      observer.observe(conversationsRoot.parentElement, observeAttrs)
    }
    return () => observer.disconnect()
  }, [doc, portalTarget, sourceEl])

  if (!portalTarget) {
    return <>{children}</>
  }

  return createBodyPortalNode(
    <div className='cx-overlay-portal' data-overlay-portal='true' style={themeStyle}>
      {children}
    </div>,
    portalTarget,
  )
}
