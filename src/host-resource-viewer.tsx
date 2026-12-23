import { type ReactElement, type ReactNode, useEffect } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import { OverlayPortal } from './overlay-portal.js'

export type HostResourceViewerCloseReason = 'escape' | 'backdrop' | 'button' | 'programmatic'

export type HostResourceViewerImageItem = {
  readonly kind: 'image'
  readonly id: string
  readonly src: string
  readonly alt?: string
  readonly title?: string
  readonly description?: string
  readonly downloadName?: string
  readonly width?: number
  readonly height?: number
}

export type HostResourceViewerCustomItem = {
  readonly kind: 'custom'
  readonly id: string
  readonly title?: string
  readonly description?: string
  readonly render: () => ReactNode
}

export type HostResourceViewerItem = HostResourceViewerImageItem | HostResourceViewerCustomItem

export type HostResourceViewerLabels = {
  readonly dialogLabel?: string
  readonly close?: string
  readonly previous?: string
  readonly next?: string
  readonly zoomIn?: string
  readonly zoomOut?: string
  readonly fit?: string
  readonly actualSize?: string
  readonly download?: string
  readonly copy?: string
  readonly copied?: string
  readonly loadError?: string
}

export type HostResourceViewerProps = {
  readonly open: boolean
  readonly items: readonly HostResourceViewerItem[]
  readonly activeIndex?: number
  readonly initialIndex?: number
  readonly onActiveIndexChange?: (index: number) => void
  readonly onClose: (reason: HostResourceViewerCloseReason) => void
  readonly closeOnBackdrop?: boolean
  readonly loop?: boolean
  readonly showThumbnails?: boolean
  readonly enableDownload?: boolean
  readonly enableCopy?: boolean
  readonly labels?: HostResourceViewerLabels
  readonly className?: string
  readonly 'aria-label'?: string
}

type HostResourceViewerComponent = (props: HostResourceViewerProps) => ReactElement | null

const RESOURCE_VIEWER_KEY = 'ResourceViewer'

export function resolveHostResourceViewer(): HostResourceViewerComponent | undefined {
  const candidate = Reflect.get(cordisxUi, RESOURCE_VIEWER_KEY)
  return typeof candidate === 'function' ? (candidate as HostResourceViewerComponent) : undefined
}

export function hasHostResourceViewer(): boolean {
  return resolveHostResourceViewer() !== undefined
}

function LegacyResourceViewerFallback({
  open,
  items,
  activeIndex = 0,
  onActiveIndexChange,
  onClose,
  closeOnBackdrop = true,
  labels,
  'aria-label': ariaLabel,
}: HostResourceViewerProps): ReactElement | null {
  const count = items.length
  const safeIndex = count > 0 ? Math.min(count - 1, Math.max(0, activeIndex)) : 0
  const item = open && count > 0 ? items[safeIndex] : undefined

  useEffect(() => {
    if (!open || count === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose('escape')
      } else if (event.key === 'ArrowLeft' && safeIndex > 0) {
        event.preventDefault()
        onActiveIndexChange?.(safeIndex - 1)
      } else if (event.key === 'ArrowRight' && safeIndex < count - 1) {
        event.preventDefault()
        onActiveIndexChange?.(safeIndex + 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [count, onActiveIndexChange, onClose, open, safeIndex])

  if (!open || !item) return null
  const label = ariaLabel ?? item.title ?? (item.kind === 'image' ? item.alt : undefined) ?? labels?.dialogLabel
    ?? 'Preview'
  const closeLabel = labels?.close ?? 'Close'

  return (
    <OverlayPortal>
      <div
        className='cx-user-image-lightbox'
        role='dialog'
        aria-modal='true'
        aria-label={label}
        onClick={event => {
          event.stopPropagation()
          if (closeOnBackdrop) onClose('backdrop')
        }}
      >
        <button
          type='button'
          className='cx-user-image-lightbox-close'
          aria-label={closeLabel}
          onClick={event => {
            event.stopPropagation()
            onClose('button')
          }}
        >
          <svg viewBox='0 0 16 16' width='16' height='16' fill='none' aria-hidden='true'>
            <path d='M4 4l8 8M12 4l-8 8' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' />
          </svg>
        </button>
        {item.kind === 'image'
          ? (
            <img
              className='cx-user-image-lightbox-img'
              src={item.src}
              alt={item.alt ?? item.title ?? ''}
              onClick={event => event.stopPropagation()}
            />
          )
          : (
            <div onClick={event => event.stopPropagation()}>
              {item.render()}
            </div>
          )}
      </div>
    </OverlayPortal>
  )
}

export function HostResourceViewer(props: HostResourceViewerProps): ReactElement | null {
  const HostViewer = resolveHostResourceViewer()
  if (HostViewer !== undefined) {
    return <HostViewer {...props} />
  }
  return <LegacyResourceViewerFallback {...props} />
}
