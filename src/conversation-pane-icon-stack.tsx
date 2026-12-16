import { type CSSProperties, useEffect, useMemo, useState } from 'cordisx/react'
import type { ConversationPaneIconLayer } from './conversation-pane-contract.js'
import { PaneProviderIcon } from './conversation-pane-runtime-context.js'
import { sanitizePaneIconImageUrl, sanitizePaneIconStack } from './conversation-pane-storage.js'

const LAYER_GLYPH_CLASS = 'cx-right-dock-icon-layer-svg'
const LAYER_BRAND_GLYPH_CLASS = 'cx-right-dock-icon-layer-brand-svg'
const FULL_COLOR_BROWSER_TOKENS = new Set([
  'chrome',
  'chromium',
  'safari',
  'firefox',
  'edge',
  'brave',
  'arc',
])

function isFullColorBrowserToken(token?: string): boolean {
  if (!token) return false
  return FULL_COLOR_BROWSER_TOKENS.has(token.trim().toLowerCase())
}

function IconStackTokenGlyph({
  token,
  kind,
}: {
  readonly token?: string
  readonly kind: ConversationPaneIconLayer['kind']
}) {
  const key = (token || '').trim().toLowerCase()
  if (key.startsWith('host:')) {
    return <PaneProviderIcon icon={token} className={LAYER_GLYPH_CLASS} />
  }
  if (key === 'chrome') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path d='M12 7H21.8A11 11 0 0 0 2.77 6.02L7.67 14.5A5 5 0 0 1 12 7Z' fill='#EA4335' />
        <path d='M16.33 14.5L11.43 22.99A11 11 0 0 0 21.8 7H12A5 5 0 0 1 16.33 14.5Z' fill='#FBBC05' />
        <path d='M7.67 14.5L2.77 6.02A11 11 0 0 0 11.43 22.99L16.33 14.5A5 5 0 0 1 7.67 14.5Z' fill='#34A853' />
        <circle cx='12' cy='12' r='5' fill='#FFFFFF' />
        <circle cx='12' cy='12' r='3.85' fill='#4285F4' />
      </svg>
    )
  }
  if (key === 'chromium') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path d='M12 7H21.8A11 11 0 0 0 2.77 6.02L7.67 14.5A5 5 0 0 1 12 7Z' fill='#3974D1' />
        <path d='M16.33 14.5L11.43 22.99A11 11 0 0 0 21.8 7H12A5 5 0 0 1 16.33 14.5Z' fill='#7BB3F5' />
        <path d='M7.67 14.5L2.77 6.02A11 11 0 0 0 11.43 22.99L16.33 14.5A5 5 0 0 1 7.67 14.5Z' fill='#4E91E8' />
        <circle cx='12' cy='12' r='5' fill='#FFFFFF' />
        <circle cx='12' cy='12' r='3.85' fill='#2A67C7' />
      </svg>
    )
  }
  if (key === 'safari') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <circle cx='12' cy='12' r='11' fill='#E5E7EB' />
        <circle cx='12' cy='12' r='9.8' fill='#1D9BF0' />
        <circle cx='12' cy='12' r='8.2' fill='#007AFF' />
        <path
          d='M12 3.4V5.2M12 18.8V20.6M3.4 12H5.2M18.8 12H20.6M5.9 5.9L7.1 7.1M16.9 16.9L18.1 18.1M18.1 5.9L16.9 7.1M7.1 16.9L5.9 18.1'
          stroke='#FFFFFF'
          strokeOpacity='0.78'
          strokeWidth='1.15'
          strokeLinecap='round'
        />
        <path d='M17.8 6.2L13.5 13.5L10.5 10.5L17.8 6.2Z' fill='#FF3B30' />
        <path d='M6.2 17.8L10.5 10.5L13.5 13.5L6.2 17.8Z' fill='#FFFFFF' />
        <circle cx='12' cy='12' r='1.1' fill='#D1D5DB' />
      </svg>
    )
  }
  if (key === 'firefox') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <circle cx='12.3' cy='12.4' r='6.2' fill='#5B3FD9' />
        <path d='M14.2 7.2A5.6 5.6 0 0 1 17.8 14.8A5.6 5.6 0 0 1 10.8 17.6A5.2 5.2 0 0 0 14.2 7.2Z' fill='#3B82F6' />
        <path
          d='M18.6 5.1C20.9 7.1 22.3 10 22.1 13.1C21.8 18.4 17.3 22.5 12 22.5C6.2 22.5 1.7 17.8 1.9 12C2 8.2 4.1 4.9 7.3 3.1C6.5 4.9 6.6 6.8 7.5 8.1C8.3 6.5 9.8 5.6 11.4 5.5C10.1 6.7 9.7 8.1 10.3 9.2C9.1 9.8 8.3 11.1 8.4 12.6C8.6 15 10.8 16.8 13.3 16.5C15.8 16.2 17.6 14 17.4 11.4C17.3 9.9 16.4 8.7 15.2 8C16.7 7.8 18 6.8 18.6 5.1Z'
          fill='#FF5A1F'
        />
        <path
          d='M19.8 7.2C21.1 9.2 21.5 11.8 20.8 14.4C19.6 18.7 15.6 21.6 11.1 21.3C7.2 21 4.1 18.1 3.4 14.4C4.7 16.8 7.2 18.5 10.2 18.7C14.1 18.9 17.6 16.2 18.4 12.4C18.8 10.5 18.4 8.6 17.5 7.2C18.4 7.3 19.2 7.3 19.8 7.2Z'
          fill='#FF9500'
        />
        <path
          d='M18.7 5.2C19.7 6.8 20.1 8.8 19.6 10.9C19.1 9 18 7.6 16.5 6.9C17.5 6.6 18.3 6 18.7 5.2Z'
          fill='#FFD000'
        />
      </svg>
    )
  }
  if (key === 'edge') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path
          d='M3.4 14.8C3.9 19.2 7.7 22.5 12.2 22.5C15.5 22.5 18.4 20.8 20.1 18.2C18.4 19.1 16.4 19.4 14.3 19C10.4 18.2 7.8 15 8 11.4C8.1 9.6 9 8.2 10.4 7.5C6.4 7.6 3 10.7 3.4 14.8Z'
          fill='#0C59A4'
        />
        <path
          d='M12.2 1.8C6.6 1.8 2 6.3 1.9 11.9C1.9 13.7 2.4 15.4 3.3 16.9C3.3 12.6 6.7 9.1 11 9C13 9 14.6 10.1 14.9 11.8C15.1 13 14.2 14.1 13 14.2C11.9 14.3 11.1 13.7 10.9 12.7C9.6 14 9.9 16.2 11.6 17.3C14 18.8 17.8 18.4 20.2 16.5C21.4 15.4 22.1 13.8 22.1 12C22.1 6.4 17.7 1.8 12.2 1.8Z'
          fill='#0078D4'
        />
        <path
          d='M12.2 1.8C8.3 1.8 4.9 4 3.2 7.3C5.1 5.6 7.8 4.8 10.6 5.2C14.4 5.7 17.1 8.8 16.9 12.4C16.8 14.3 15.6 15.8 13.9 16.4C17.2 16.6 20.6 14.7 21.8 11.7C21.6 6.2 17.4 1.8 12.2 1.8Z'
          fill='#2CC986'
        />
      </svg>
    )
  }
  if (key === 'brave') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path d='M12 2L20.5 5.4L19 15.4L12 22L5 15.4L3.5 5.4L12 2Z' fill='#FB542B' />
        <path d='M12 2L20.5 5.4L19 15.4L12 22V2Z' fill='#E03B14' fillOpacity='0.42' />
        <path
          d='M7.2 8.8L9.6 7.4L12 8.7L14.4 7.4L16.8 8.8L15.6 12.4L16.2 14.2L12 17.4L7.8 14.2L8.4 12.4L7.2 8.8Z'
          fill='#FFFFFF'
        />
        <path d='M10.4 12.6L12 14L13.6 12.6L12 11.7L10.4 12.6Z' fill='#FB542B' />
      </svg>
    )
  }
  if (key === 'arc') {
    return (
      <svg className={LAYER_BRAND_GLYPH_CLASS} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <circle cx='12' cy='12' r='10.5' fill='#3B5BDB' />
        <path
          d='M5.8 18.2C6.4 10.6 8.8 5.6 12 5.6C15.2 5.6 17.6 10.6 18.2 18.2'
          stroke='#FFFFFF'
          strokeWidth='2.3'
          strokeLinecap='round'
        />
        <path
          d='M8.8 18C9.3 13 10.6 9.8 12 9.8C13.4 9.8 14.7 13 15.2 18'
          stroke='#93C5FD'
          strokeWidth='1.9'
          strokeLinecap='round'
        />
      </svg>
    )
  }
  if (key === 'laptop') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='3' y='3.25' width='10' height='7' rx='1.3' stroke='currentColor' strokeWidth='1.3' />
        <path d='M1.75 12.25H14.25' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
      </svg>
    )
  }
  if (key === 'desktop' || key === 'monitor') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='2.25' y='2.75' width='11.5' height='8' rx='1.4' stroke='currentColor' strokeWidth='1.3' />
        <path d='M5.75 13.25H10.25M8 10.75V13.25' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
      </svg>
    )
  }
  if (key === 'server') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='2.5' y='2.75' width='11' height='4.5' rx='1.2' stroke='currentColor' strokeWidth='1.25' />
        <rect x='2.5' y='8.75' width='11' height='4.5' rx='1.2' stroke='currentColor' strokeWidth='1.25' />
        <circle cx='5' cy='5' r='0.75' fill='currentColor' />
        <circle cx='5' cy='11' r='0.75' fill='currentColor' />
      </svg>
    )
  }
  if (key === 'mobile' || key === 'phone' || key === 'smartphone') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='4.25' y='2' width='7.5' height='12' rx='1.6' stroke='currentColor' strokeWidth='1.3' />
        <path d='M7 11.75H9' stroke='currentColor' strokeWidth='1.3' strokeLinecap='round' />
      </svg>
    )
  }
  if (key === 'user' || key === 'account' || kind === 'account') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='5.5' r='2.4' stroke='currentColor' strokeWidth='1.3' />
        <path
          d='M3.25 13.25C3.75 10.7 5.6 9.5 8 9.5C10.4 9.5 12.25 10.7 12.75 13.25'
          stroke='currentColor'
          strokeWidth='1.3'
          strokeLinecap='round'
        />
      </svg>
    )
  }
  if (key === 'window' || key === 'app' || kind === 'app') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='2.25' y='2.75' width='11.5' height='10.5' rx='1.75' stroke='currentColor' strokeWidth='1.3' />
        <path d='M2.5 5.75H13.5' stroke='currentColor' strokeWidth='1.2' />
      </svg>
    )
  }
  if (key === 'globe' || key === 'browser' || key === 'web' || kind === 'favicon' || kind === 'browser') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.3' />
        <ellipse cx='8' cy='8' rx='2.55' ry='5.75' stroke='currentColor' strokeWidth='1.2' />
        <path d='M2.5 8H13.5' stroke='currentColor' strokeWidth='1.2' />
      </svg>
    )
  }
  return <PaneProviderIcon icon={token} paneType={kind} className={LAYER_GLYPH_CLASS} />
}

export type ConversationPaneIconStackProps = {
  readonly layers: readonly ConversationPaneIconLayer[]
  readonly interactive?: boolean
}

export function ConversationPaneIconStack({
  layers,
  interactive = true,
}: ConversationPaneIconStackProps) {
  const normalized = useMemo(() => sanitizePaneIconStack(layers) ?? [], [layers])
  const [failedImages, setFailedImages] = useState<Readonly<Record<string, string>>>({})

  const signature = normalized.map(layer => `${layer.id}:${layer.imageUrl ?? ''}`).join('|')
  useEffect(() => {
    setFailedImages({})
  }, [signature])

  if (normalized.length === 0) return null

  const slotStyle = {
    '--cx-icon-stack-count': String(normalized.length),
  } as CSSProperties
  const expandable = interactive && normalized.length > 1

  return (
    <span
      className='cx-right-dock-icon-stack-slot'
      data-icon-stack='true'
      data-icon-stack-count={normalized.length}
      data-interactive={expandable ? 'true' : undefined}
      style={slotStyle}
    >
      <span className='cx-right-dock-icon-stack'>
        {normalized.map((layer, index) => {
          const safeUrl = sanitizePaneIconImageUrl(layer.imageUrl)
          const imageFailed = safeUrl ? failedImages[layer.id] === safeUrl : false
          const showImage = Boolean(safeUrl && !imageFailed)
          const showInitials = !showImage && Boolean(layer.initials)
          const brandColored = !showImage && !showInitials && isFullColorBrowserToken(layer.icon)
          const zIndex = normalized.length - index
          return (
            <span
              key={layer.id}
              className='cx-right-dock-icon-layer'
              data-icon-layer-id={layer.id}
              data-icon-layer-kind={layer.kind}
              data-icon-layer-index={index}
              data-icon-brand={brandColored ? (layer.icon ?? '').trim().toLowerCase() : undefined}
              title={layer.label}
              aria-label={layer.label}
              style={{ zIndex }}
            >
              {showImage && safeUrl
                ? (
                  <img
                    className='cx-right-dock-icon-layer-img'
                    src={safeUrl}
                    alt=''
                    aria-hidden='true'
                    draggable={false}
                    onError={() => {
                      setFailedImages(prev => (prev[layer.id] === safeUrl ? prev : { ...prev, [layer.id]: safeUrl }))
                    }}
                  />
                )
                : showInitials
                ? <span className='cx-right-dock-icon-layer-initials' aria-hidden='true'>{layer.initials}</span>
                : <IconStackTokenGlyph token={layer.icon} kind={layer.kind} />}
            </span>
          )
        })}
      </span>
    </span>
  )
}
