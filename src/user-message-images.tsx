import { useEffect, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import type { CodexCommentImagePreview } from './codex-structured-comments.js'
import './user-message-images.css'

export interface HostAttachmentPreviewRolloutRef {
  readonly sessionId: string
  readonly lineOffset: number
  readonly imageIndex: number
}

export interface HostAttachmentPreviewRequest {
  readonly stagedId?: string
  readonly stagedProfileId?: string
  readonly rolloutImage?: HostAttachmentPreviewRolloutRef
}

export type HostAttachmentPreviewResult =
  | { readonly ok: true; readonly objectUrl: string; readonly mediaType: string }
  | { readonly ok: false; readonly code?: string }

type HostAttachmentPreviewBridge = (
  request: HostAttachmentPreviewRequest,
) => Promise<HostAttachmentPreviewResult>

export type UserMessageImageDescriptor = {
  readonly id: string
  readonly alt: string
  readonly directSrc?: string
  readonly bridgeRequest?: HostAttachmentPreviewRequest
}

const HOST_PREVIEW_BRIDGE_KEY = '__cordisxPlatformAttachmentPreviewV1'
const SAFE_DATA_IMAGE_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/iu
const SAFE_PREVIEW_SRC_RE =
  /^(?:data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+|blob:|\/api\/renderer\/attachments\/)/iu
const MAX_CACHE_ENTRIES = 128
const NEGATIVE_CACHE_MS = 60_000

const positiveCache = new Map<string, string>()
const negativeCache = new Map<string, number>()
const inflight = new Map<string, Promise<string | undefined>>()

function readHostPreviewBridge(): HostAttachmentPreviewBridge | undefined {
  const candidate = Reflect.get(globalThis, HOST_PREVIEW_BRIDGE_KEY)
  return typeof candidate === 'function' ? candidate as HostAttachmentPreviewBridge : undefined
}

function buildRequestKey(req: HostAttachmentPreviewRequest): string {
  return JSON.stringify({
    ...(req.stagedId ? { stagedId: req.stagedId, stagedProfileId: req.stagedProfileId ?? '' } : {}),
    ...(req.rolloutImage
      ? {
        rolloutImage: [
          req.rolloutImage.sessionId,
          req.rolloutImage.lineOffset,
          req.rolloutImage.imageIndex,
        ],
      }
      : {}),
  })
}

function setPositive(key: string, src: string): void {
  positiveCache.delete(key)
  positiveCache.set(key, src)
  negativeCache.delete(key)
  while (positiveCache.size > MAX_CACHE_ENTRIES) {
    const oldest = positiveCache.keys().next().value
    if (oldest !== undefined) positiveCache.delete(oldest)
  }
}

function setNegative(key: string): void {
  negativeCache.delete(key)
  negativeCache.set(key, Date.now() + NEGATIVE_CACHE_MS)
  while (negativeCache.size > MAX_CACHE_ENTRIES) {
    const oldest = negativeCache.keys().next().value
    if (oldest !== undefined) negativeCache.delete(oldest)
  }
}

export function isSafeUserImageSrc(src: string | undefined): src is string {
  if (!src) return false
  return SAFE_PREVIEW_SRC_RE.test(src.trim())
}

/** Resolve an image preview through Host's authenticated attachment preview bridge with bounded caching. */
export async function resolveHostAttachmentPreview(
  request: HostAttachmentPreviewRequest,
): Promise<string | undefined> {
  const key = buildRequestKey(request)
  const hit = positiveCache.get(key)
  if (hit) return hit
  const negUntil = negativeCache.get(key)
  if (negUntil !== undefined && negUntil > Date.now()) return undefined
  const existing = inflight.get(key)
  if (existing) return await existing
  const bridge = readHostPreviewBridge()
  if (!bridge) return undefined
  const task = (async (): Promise<string | undefined> => {
    try {
      const result = await bridge(request)
      if (result && result.ok === true && isSafeUserImageSrc(result.objectUrl)) {
        const cleanUrl = result.objectUrl.trim()
        setPositive(key, cleanUrl)
        return cleanUrl
      }
      setNegative(key)
      return undefined
    } catch {
      setNegative(key)
      return undefined
    }
  })()
  inflight.set(key, task)
  try {
    return await task
  } finally {
    if (inflight.get(key) === task) inflight.delete(key)
  }
}

function parseRolloutRef(raw: unknown): HostAttachmentPreviewRolloutRef | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  if (
    typeof rec.sessionId !== 'string'
    || !rec.sessionId
    || typeof rec.lineOffset !== 'number'
    || !Number.isSafeInteger(rec.lineOffset)
    || rec.lineOffset < 0
    || typeof rec.imageIndex !== 'number'
    || !Number.isInteger(rec.imageIndex)
    || rec.imageIndex < 0
  ) {
    return undefined
  }
  return { sessionId: rec.sessionId, lineOffset: rec.lineOffset, imageIndex: rec.imageIndex }
}

/**
 * Extract normalized image descriptors from a projected `user-message` item's `imageAttachments`
 * field combined with any validated inline `data:image/*;base64,...` previews.
 */
export function extractUserMessageImageDescriptors(
  item: unknown,
  inlinePreviews: readonly CodexCommentImagePreview[] = [],
  fallbackAlt = 'Image',
): readonly UserMessageImageDescriptor[] {
  const descriptors: UserMessageImageDescriptor[] = []
  const seenIds = new Set<string>()
  const seenDirectSrc = new Set<string>()

  if (item && typeof item === 'object') {
    const rawList = Reflect.get(item, 'imageAttachments')
    if (Array.isArray(rawList)) {
      for (let i = 0; i < rawList.length; i += 1) {
        const raw = rawList[i]
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
        const rec = raw as Record<string, unknown>
        const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `img-${i + 1}`
        if (seenIds.has(id)) continue
        const alt = typeof rec.alt === 'string' && rec.alt.trim()
          ? rec.alt.trim()
          : `${fallbackAlt} ${descriptors.length + 1}`
        const directDataUrl = typeof rec.dataUrl === 'string' && SAFE_DATA_IMAGE_URL_RE.test(rec.dataUrl.trim())
          ? rec.dataUrl.trim()
          : undefined
        if (directDataUrl) {
          if (seenDirectSrc.has(directDataUrl)) continue
          seenDirectSrc.add(directDataUrl)
          seenIds.add(id)
          descriptors.push({ id, alt, directSrc: directDataUrl })
          continue
        }
        const stagedId = typeof rec.stagedId === 'string' && rec.stagedId.trim() ? rec.stagedId.trim() : undefined
        const stagedProfileId = typeof rec.stagedProfileId === 'string' && rec.stagedProfileId.trim()
          ? rec.stagedProfileId.trim()
          : undefined
        const rolloutImage = parseRolloutRef(rec.rolloutImage)
        if (!stagedId && !rolloutImage) continue
        seenIds.add(id)
        descriptors.push({
          id,
          alt,
          bridgeRequest: {
            ...(stagedId ? { stagedId, ...(stagedProfileId ? { stagedProfileId } : {}) } : {}),
            ...(rolloutImage ? { rolloutImage } : {}),
          },
        })
      }
    }
  }

  for (const preview of inlinePreviews) {
    if (!SAFE_DATA_IMAGE_URL_RE.test(preview.dataUrl.trim())) continue
    const clean = preview.dataUrl.trim()
    if (seenDirectSrc.has(clean)) continue
    seenDirectSrc.add(clean)
    descriptors.push({
      id: preview.id,
      alt: preview.alt || `${fallbackAlt} ${descriptors.length + 1}`,
      directSrc: clean,
    })
  }

  return descriptors
}

type ResolvedSlot = {
  readonly status: 'loading' | 'ready' | 'error'
  readonly src?: string
}

function resolveInitialSlots(
  descriptors: readonly UserMessageImageDescriptor[],
): Readonly<Record<string, ResolvedSlot>> {
  const map: Record<string, ResolvedSlot> = {}
  const bridge = readHostPreviewBridge()
  for (const desc of descriptors) {
    if (desc.directSrc && isSafeUserImageSrc(desc.directSrc)) {
      map[desc.id] = { status: 'ready', src: desc.directSrc }
      continue
    }
    if (!desc.bridgeRequest || !bridge) {
      map[desc.id] = { status: 'error' }
      continue
    }
    const key = buildRequestKey(desc.bridgeRequest)
    const hit = positiveCache.get(key)
    if (hit) {
      map[desc.id] = { status: 'ready', src: hit }
      continue
    }
    const negUntil = negativeCache.get(key)
    if (negUntil !== undefined && negUntil > Date.now()) {
      map[desc.id] = { status: 'error' }
      continue
    }
    map[desc.id] = { status: 'loading' }
  }
  return map
}

/**
 * Render original user-attached images directly above the user message bubble with click-to-zoom lightbox.
 * Falls back to the compact count pill above the bubble ONLY when no image source exists or all loads fail.
 */
export function UserMessageImages({
  descriptors,
  fallbackLabel,
  fallbackA11y,
  galleryLabel,
  closeLabel,
  imagesOnlyBubble = false,
}: {
  readonly descriptors: readonly UserMessageImageDescriptor[]
  readonly fallbackLabel?: string
  readonly fallbackA11y?: string
  readonly galleryLabel: string
  readonly closeLabel: string
  readonly imagesOnlyBubble?: boolean
}) {
  const [slots, setSlots] = useState<Readonly<Record<string, ResolvedSlot>>>(() => resolveInitialSlots(descriptors))
  const [lightbox, setLightbox] = useState<{ readonly src: string; readonly alt: string } | undefined>(undefined)

  const descriptorSignature = descriptors
    .map(d => `${d.id}:${d.directSrc ? 'direct' : d.bridgeRequest ? buildRequestKey(d.bridgeRequest) : 'none'}`)
    .join('|')

  useEffect(() => {
    setSlots(resolveInitialSlots(descriptors))
    let cancelled = false
    for (const desc of descriptors) {
      if (desc.directSrc || !desc.bridgeRequest) continue
      const key = buildRequestKey(desc.bridgeRequest)
      if (positiveCache.has(key)) continue
      const negUntil = negativeCache.get(key)
      if (negUntil !== undefined && negUntil > Date.now()) continue
      void resolveHostAttachmentPreview(desc.bridgeRequest).then(src => {
        if (cancelled) return
        setSlots(prev => ({
          ...prev,
          [desc.id]: src ? { status: 'ready', src } : { status: 'error' },
        }))
      })
    }
    return () => {
      cancelled = true
    }
  }, [descriptorSignature])

  useEffect(() => {
    if (!lightbox) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setLightbox(undefined)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightbox])

  const readyImages: { readonly id: string; readonly src: string; readonly alt: string }[] = []
  let loadingCount = 0
  for (const desc of descriptors) {
    const slot = slots[desc.id]
    if (slot?.status === 'ready' && slot.src) {
      readyImages.push({ id: desc.id, src: slot.src, alt: desc.alt })
    } else if (slot?.status === 'loading') {
      loadingCount += 1
    }
  }

  if (readyImages.length === 0 && loadingCount === 0) {
    if (!fallbackLabel || !fallbackA11y) return null
    const summaryPill = (
      <div
        className='cx-user-attachment-summary'
        role='note'
        tabIndex={0}
        aria-label={fallbackA11y}
        title={fallbackA11y}
      >
        <Icon name='file' className='cx-attachment-summary-icon' aria-hidden='true' />
        <span>{fallbackLabel}</span>
      </div>
    )
    if (imagesOnlyBubble) {
      return <div className='cx-chat-bubble cx-chat-bubble-images-only'>{summaryPill}</div>
    }
    return summaryPill
  }

  const isSingle = readyImages.length + loadingCount === 1

  return (
    <>
      <div
        className='cx-user-images'
        data-layout={isSingle ? 'single' : 'grid'}
        aria-label={galleryLabel}
      >
        {readyImages.map(image => (
          <button
            key={image.id}
            type='button'
            className='cx-user-image-btn'
            aria-label={image.alt}
            title={image.alt}
            onClick={event => {
              event.stopPropagation()
              setLightbox({ src: image.src, alt: image.alt })
            }}
          >
            <img
              className='cx-user-image-img'
              src={image.src}
              alt={image.alt}
              loading='lazy'
              decoding='async'
              onError={() => {
                setSlots(prev => ({ ...prev, [image.id]: { status: 'error' } }))
              }}
            />
          </button>
        ))}
        {Array.from({ length: loadingCount }, (_, idx) => (
          <span
            key={`loading-${idx}`}
            className='cx-user-image-skeleton'
            data-loading='true'
            aria-hidden='true'
          />
        ))}
      </div>
      {lightbox && (
        <div
          className='cx-user-image-lightbox'
          role='dialog'
          aria-modal='true'
          aria-label={lightbox.alt}
          onClick={event => {
            event.stopPropagation()
            setLightbox(undefined)
          }}
        >
          <button
            type='button'
            className='cx-user-image-lightbox-close'
            aria-label={closeLabel}
            onClick={event => {
              event.stopPropagation()
              setLightbox(undefined)
            }}
          >
            <svg viewBox='0 0 16 16' width='16' height='16' fill='none' aria-hidden='true'>
              <path d='M4 4l8 8M12 4l-8 8' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' />
            </svg>
          </button>
          <img
            className='cx-user-image-lightbox-img'
            src={lightbox.src}
            alt={lightbox.alt}
            onClick={event => event.stopPropagation()}
          />
        </div>
      )}
    </>
  )
}
