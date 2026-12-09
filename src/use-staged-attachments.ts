import { type ComponentProps, useEffect, useRef, useState } from 'cordisx/react'
import {
  type CordisXStagedAttachment,
  extractDroppedFiles,
  hasFileTransferPayload,
  removeStagedAttachmentOnHost,
  resolveAttachmentLimits,
  type StagedAttachmentError,
  type StagedAttachmentItem,
  type UploadableUserFile,
  uploadStagedAttachment,
  validateAttachmentCandidate,
} from './staged-attachments.js'

export type DivDragHandler = NonNullable<ComponentProps<'div'>['onDragOver']>

export type StagedAttachmentsController = {
  readonly items: readonly StagedAttachmentItem[]
  readonly readyAttachments: readonly CordisXStagedAttachment[]
  readonly uploading: boolean
  readonly errors: readonly StagedAttachmentError[]
  readonly dragActive: boolean
  readonly enqueueFiles: (
    rawFiles: readonly UploadableUserFile[],
    options: { readonly allowGeneratedName: boolean },
  ) => Promise<void>
  readonly removeItem: (localId: string) => void
  readonly consumeAttachments: (attachmentIds?: readonly string[]) => void
  readonly clearAll: (options?: { readonly deleteOnHost?: boolean }) => void
  readonly dismissErrors: () => void
  readonly handleDragEnter: DivDragHandler
  readonly handleDragOver: DivDragHandler
  readonly handleDragLeave: DivDragHandler
  readonly handleDrop: (event: Parameters<DivDragHandler>[0], onFallbackDrop?: (files: readonly File[]) => void) => void
}

function createPreviewUrl(file: UploadableUserFile, isImage: boolean): string | undefined {
  if (!isImage) return undefined
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined
  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    try {
      return URL.createObjectURL(file)
    } catch {
      return undefined
    }
  }
  return undefined
}

function revokePreviewUrl(url: string | undefined): void {
  if (!url) return
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url)
    } catch {
      // ignore object URL revocation errors
    }
  }
}

function itemSize(item: StagedAttachmentItem): number {
  return item.status === 'uploading' ? item.size : item.attachment.size
}

/**
 * Manages path-based local binary attachment uploads for one composer scope:
 * - Supports ANY file type up to 10 files / 25 MiB per file / 50 MiB total (or Host-advertised limits).
 * - Streams raw binary directly via `platform.attachments.upload(...)` (zero Base64 JSON RPC).
 * - Creates instant local object-URL thumbnails for images and cleans them up on remove/unmount/scope change.
 * - Handles scope fencing and in-flight cancellation so abandoned uploads never leak across sessions.
 */
export function useStagedAttachments(input: {
  readonly scopeKey: string
  readonly platform: unknown
  readonly enabled: boolean
  readonly disabled: boolean
}): StagedAttachmentsController {
  const { scopeKey, platform, enabled, disabled } = input
  const [items, setItems] = useState<readonly StagedAttachmentItem[]>([])
  const [errors, setErrors] = useState<readonly StagedAttachmentError[]>([])
  const [dragActive, setDragActive] = useState(false)

  const itemsRef = useRef<readonly StagedAttachmentItem[]>([])
  itemsRef.current = items
  const platformRef = useRef(platform)
  platformRef.current = platform
  const scopeRef = useRef(scopeKey)
  const epochRef = useRef(0)
  const mountedRef = useRef(true)
  const cancelledIdsRef = useRef<Set<string>>(new Set())
  const dragDepthRef = useRef(0)

  const commitItems = (updater: (current: readonly StagedAttachmentItem[]) => readonly StagedAttachmentItem[]) => {
    const next = updater(itemsRef.current)
    itemsRef.current = next
    if (mountedRef.current) setItems(next)
  }

  useEffect(() => {
    if (scopeRef.current === scopeKey) return
    scopeRef.current = scopeKey
    epochRef.current += 1
    dragDepthRef.current = 0
    for (const item of itemsRef.current) revokePreviewUrl(item.previewUrl)
    cancelledIdsRef.current.clear()
    itemsRef.current = []
    setItems([])
    setErrors([])
    setDragActive(false)
  }, [scopeKey])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      epochRef.current += 1
      for (const item of itemsRef.current) revokePreviewUrl(item.previewUrl)
    }
  }, [])

  const enqueueFiles: StagedAttachmentsController['enqueueFiles'] = async (rawFiles, options) => {
    if (!enabled || disabled || rawFiles.length === 0) return
    const jobEpoch = epochRef.current
    const jobScope = scopeRef.current
    const limits = resolveAttachmentLimits(platformRef.current)
    const nextErrors: StagedAttachmentError[] = []

    type UploadJob = {
      readonly localId: string
      readonly file: UploadableUserFile
      readonly name: string
      readonly mediaType: string
      readonly previewUrl?: string
    }
    const jobs: UploadJob[] = []
    const stagedAdditions: StagedAttachmentItem[] = []
    let runningCount = itemsRef.current.length
    let runningBytes = itemsRef.current.reduce((sum, item) => sum + itemSize(item), 0)

    for (let i = 0; i < rawFiles.length; i += 1) {
      const file = rawFiles[i]!
      const check = validateAttachmentCandidate({
        file,
        existingCount: runningCount,
        existingTotalBytes: runningBytes,
        allowGeneratedName: options.allowGeneratedName,
        fallbackIndex: runningCount + 1,
        limits,
      })
      if (!check.ok) {
        nextErrors.push(check.error)
        continue
      }
      const localId = crypto.randomUUID()
      const previewUrl = createPreviewUrl(file, check.isImage)
      runningCount += 1
      runningBytes += file.size
      stagedAdditions.push({
        status: 'uploading',
        localId,
        name: check.name,
        mediaType: check.mediaType,
        size: file.size,
        isImage: check.isImage,
        ...(previewUrl ? { previewUrl } : {}),
      })
      jobs.push({ localId, file, name: check.name, mediaType: check.mediaType, ...(previewUrl ? { previewUrl } : {}) })
    }

    if (stagedAdditions.length > 0) {
      commitItems(current => [...current, ...stagedAdditions])
    }
    if (nextErrors.length > 0) {
      setErrors(nextErrors)
    } else if (stagedAdditions.length > 0) {
      setErrors([])
    }

    await Promise.all(
      jobs.map(async job => {
        const res = await uploadStagedAttachment({
          platform: platformRef.current,
          file: job.file,
          name: job.name,
          mediaType: job.mediaType,
        })
        const isStillValid = mountedRef.current
          && epochRef.current === jobEpoch
          && scopeRef.current === jobScope
          && !cancelledIdsRef.current.has(job.localId)

        if (!isStillValid) {
          revokePreviewUrl(job.previewUrl)
          if (res.ok) {
            void removeStagedAttachmentOnHost({ platform: platformRef.current, id: res.attachment.id })
          }
          return
        }

        if (!res.ok) {
          revokePreviewUrl(job.previewUrl)
          commitItems(current => current.filter(item => item.localId !== job.localId))
          setErrors(current => [...current, { name: job.name, reason: 'upload-failed', detail: res.detail }])
          return
        }

        commitItems(current =>
          current.map(item =>
            item.localId === job.localId
              ? {
                status: 'ready',
                localId: job.localId,
                attachment: res.attachment,
                ...(job.previewUrl ? { previewUrl: job.previewUrl } : {}),
              }
              : item
          )
        )
      }),
    )
  }

  const removeItem = (localId: string) => {
    const target = itemsRef.current.find(item => item.localId === localId)
    if (!target) return
    cancelledIdsRef.current.add(localId)
    revokePreviewUrl(target.previewUrl)
    commitItems(current => current.filter(item => item.localId !== localId))
    if (target.status === 'ready') {
      void removeStagedAttachmentOnHost({ platform: platformRef.current, id: target.attachment.id })
    }
  }

  const consumeAttachments = (attachmentIds?: readonly string[]) => {
    const idSet = attachmentIds ? new Set(attachmentIds) : undefined
    const toRemove = itemsRef.current.filter(item =>
      item.status === 'ready' && (!idSet || idSet.has(item.attachment.id))
    )
    if (toRemove.length === 0) return
    const removeLocalIds = new Set(toRemove.map(item => item.localId))
    for (const item of toRemove) revokePreviewUrl(item.previewUrl)
    commitItems(current => current.filter(item => !removeLocalIds.has(item.localId)))
    setErrors([])
  }

  const clearAll = (options?: { readonly deleteOnHost?: boolean }) => {
    const deleteOnHost = options?.deleteOnHost ?? true
    epochRef.current += 1
    const snapshot = itemsRef.current
    for (const item of snapshot) {
      cancelledIdsRef.current.add(item.localId)
      revokePreviewUrl(item.previewUrl)
      if (deleteOnHost && item.status === 'ready') {
        void removeStagedAttachmentOnHost({ platform: platformRef.current, id: item.attachment.id })
      }
    }
    commitItems(() => [])
    setErrors([])
  }

  const handleDragEnter: DivDragHandler = event => {
    if (disabled || !hasFileTransferPayload(event.dataTransfer)) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }

  const handleDragOver: DivDragHandler = event => {
    if (disabled || !hasFileTransferPayload(event.dataTransfer)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    if (!dragActive) setDragActive(true)
  }

  const handleDragLeave: DivDragHandler = event => {
    if (dragDepthRef.current <= 0) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }

  const handleDrop: StagedAttachmentsController['handleDrop'] = (event, onFallbackDrop) => {
    dragDepthRef.current = 0
    setDragActive(false)
    if (disabled || !hasFileTransferPayload(event.dataTransfer)) return
    event.preventDefault()
    const dropped = extractDroppedFiles(event.dataTransfer)
    if (dropped.length === 0) return
    if (enabled) {
      void enqueueFiles(dropped, { allowGeneratedName: false })
    } else if (onFallbackDrop) {
      onFallbackDrop(dropped)
    }
  }

  const readyAttachments = items
    .filter((item): item is Extract<StagedAttachmentItem, { readonly status: 'ready' }> => item.status === 'ready')
    .map(item => item.attachment)

  return {
    items,
    readyAttachments,
    uploading: items.some(item => item.status === 'uploading'),
    errors,
    dragActive,
    enqueueFiles,
    removeItem,
    consumeAttachments,
    clearAll,
    dismissErrors: () => setErrors([]),
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  }
}
