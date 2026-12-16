import { type CSSProperties, useEffect, useMemo, useState } from 'cordisx/react'
import type { ConversationPaneIconLayer } from './conversation-pane-contract.js'
import { PaneProviderIcon } from './conversation-pane-runtime-context.js'
import { sanitizePaneIconImageUrl, sanitizePaneIconStack } from './conversation-pane-storage.js'

const LAYER_GLYPH_CLASS = 'cx-right-dock-icon-layer-svg'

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
  if (key === 'chrome' || key === 'chromium') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.35' />
        <circle cx='8' cy='8' r='2.35' stroke='currentColor' strokeWidth='1.35' />
        <path
          d='M8 5.65H13.35M5.95 9.15L3.35 4.7M10.05 9.15L7.45 13.6'
          stroke='currentColor'
          strokeWidth='1.25'
          strokeLinecap='round'
        />
      </svg>
    )
  }
  if (key === 'edge') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M12.9 10.6A5.6 5.6 0 0 1 3.1 9.1C2.6 5.8 5.1 2.75 8.5 2.75C11.4 2.75 13.4 4.85 13.4 7.35C13.4 8.7 12.4 9.5 11.1 9.5H7.2C6.4 9.5 6 8.85 6.3 8.1'
          stroke='currentColor'
          strokeWidth='1.35'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (key === 'brave') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M8 2.25L12.75 4.25L11.75 10.25L8 13.5L4.25 10.25L3.25 4.25L8 2.25Z'
          stroke='currentColor'
          strokeWidth='1.3'
          strokeLinejoin='round'
        />
        <path d='M6 6.75L8 8.25L10 6.75M8 8.25V10.75' stroke='currentColor' strokeWidth='1.2' strokeLinecap='round' />
      </svg>
    )
  }
  if (key === 'arc') {
    return (
      <svg className={LAYER_GLYPH_CLASS} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M3.25 12.75C3.5 7.4 5.5 3.25 8 3.25C10.5 3.25 12.5 7.4 12.75 12.75'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
        />
        <path
          d='M5.5 12.5C5.75 9.2 6.8 6.75 8 6.75C9.2 6.75 10.25 9.2 10.5 12.5'
          stroke='currentColor'
          strokeWidth='1.25'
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
          const zIndex = normalized.length - index
          return (
            <span
              key={layer.id}
              className='cx-right-dock-icon-layer'
              data-icon-layer-id={layer.id}
              data-icon-layer-kind={layer.kind}
              data-icon-layer-index={index}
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
