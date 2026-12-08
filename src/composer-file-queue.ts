import {
  type FileStageRejection,
  isImageMediaType,
  resolveAllowedMediaType,
  type StagedTurnFile,
  TURN_FILE_MAX_BYTES,
  TURN_FILE_MIN_BYTES,
  TURN_FILES_MAX_COUNT,
  TURN_FILES_MAX_TOTAL_BYTES,
  validateAndEncodeTurnFile,
  validateTurnFileName,
} from './composer-attachments.js'

/** Minimal user-selected file shape matching browser `File` and deterministic test fixtures. */
export type ReadableUserFile = {
  readonly name: string
  readonly type: string
  readonly size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export type ComposerFileIntakeBatchResult = {
  readonly files: readonly StagedTurnFile[]
  readonly rejected: readonly FileStageRejection[]
  readonly stale: boolean
}

export type ComposerFileIntakeQueue = {
  readonly getFiles: () => readonly StagedTurnFile[]
  readonly enqueue: (
    rawFiles: readonly ReadableUserFile[],
    input: {
      readonly allowGeneratedName: boolean
      readonly allowImages: boolean
      readonly makeId?: () => string
    },
  ) => Promise<ComposerFileIntakeBatchResult>
  readonly removeFile: (id: string) => readonly StagedTurnFile[]
  readonly removeFiles: (ids: readonly string[]) => readonly StagedTurnFile[]
  readonly mergeRestoredFiles: (restored: readonly StagedTurnFile[]) => readonly StagedTurnFile[]
  readonly clearFiles: () => void
  readonly setScope: (nextScopeKey: string, initialFiles?: readonly StagedTurnFile[]) => void
  readonly dispose: () => void
}

function safeDisplayName(rawName: string, fallbackIndex: number): string {
  const cleaned = rawName.replace(/[\r\n\p{Cc}]+/gu, ' ').trim().slice(0, 80)
  return cleaned || `file-${fallbackIndex}`
}

function generatedPastedName(mediaType: 'text/plain' | 'image/png' | 'image/jpeg', index: number): string {
  if (mediaType === 'image/png') return `pasted-image-${index}.png`
  if (mediaType === 'image/jpeg') return `pasted-image-${index}.jpg`
  return `pasted-text-${index}.txt`
}

/**
 * Serialized, budgeted, scope/epoch-fenced intake queue for user-selected and pasted files:
 * - Checks filename, media type, image capability, file size, remaining slot count, and remaining total byte budget
 *   BEFORE calling `file.arrayBuffer()`, rejecting excess/invalid files without reading their bytes into memory.
 * - Serializes concurrent picker and paste batches against one authoritative in-memory file list so slower reads
 *   never overwrite newer selections or resurrect removed files.
 * - Detaches and fences by scope & epoch on clear/session-switch/dispose so abandoned reads from an old session
 *   never leak into another session or block new selections.
 */
export function createComposerFileIntakeQueue(options: {
  readonly initialScopeKey: string
  readonly initialFiles?: readonly StagedTurnFile[]
  readonly onFilesChange?: (files: readonly StagedTurnFile[]) => void
  readonly onFileAdded?: (file: StagedTurnFile) => void
  readonly onRejections?: (rejections: readonly FileStageRejection[], append: boolean) => void
  readonly onReadingChange?: (reading: boolean) => void
}): ComposerFileIntakeQueue {
  let scopeKey = options.initialScopeKey
  let epoch = 0
  let files: StagedTurnFile[] = [...(options.initialFiles ?? [])]
  let removedIds = new Set<string>()
  let activeJobs = 0
  let chain: Promise<void> = Promise.resolve()

  const totalBytes = () => files.reduce((sum, item) => sum + item.byteLength, 0)

  const isCurrent = (jobEpoch: number, jobScope: string) => epoch === jobEpoch && scopeKey === jobScope

  const enqueue: ComposerFileIntakeQueue['enqueue'] = (rawFiles, input) => {
    if (rawFiles.length === 0) {
      return Promise.resolve({ files: [...files], rejected: [], stale: false })
    }
    const jobEpoch = epoch
    const jobScope = scopeKey
    const appendRejections = activeJobs > 0
    activeJobs += 1
    if (activeJobs === 1) {
      options.onReadingChange?.(true)
      options.onRejections?.([], false)
    }

    const run = async (): Promise<ComposerFileIntakeBatchResult> => {
      const rejected: FileStageRejection[] = []
      try {
        for (let i = 0; i < rawFiles.length; i += 1) {
          if (!isCurrent(jobEpoch, jobScope)) {
            return { files: [...files], rejected, stale: true }
          }
          const file = rawFiles[i]!
          const fallbackIndex = files.length + i + 1
          const safeLabel = safeDisplayName(file.name, fallbackIndex)

          // Pre-read metadata & budget checks BEFORE calling arrayBuffer().
          if (file.name && !validateTurnFileName(file.name)) {
            rejected.push({ name: safeLabel, reason: 'invalid-name' })
            continue
          }
          const mediaType = resolveAllowedMediaType(file.type, file.name)
          if (!mediaType) {
            rejected.push({ name: safeLabel, reason: 'unsupported-type' })
            continue
          }
          const finalName = !file.name && input.allowGeneratedName
            ? generatedPastedName(mediaType, fallbackIndex)
            : file.name
          if (!validateTurnFileName(finalName)) {
            rejected.push({ name: safeLabel, reason: 'invalid-name' })
            continue
          }
          if (isImageMediaType(mediaType) && !input.allowImages) {
            rejected.push({ name: finalName, reason: 'images-unsupported' })
            continue
          }
          if (file.size < TURN_FILE_MIN_BYTES) {
            rejected.push({ name: finalName, reason: 'empty-file' })
            continue
          }
          if (file.size > TURN_FILE_MAX_BYTES) {
            rejected.push({ name: finalName, reason: 'file-too-large' })
            continue
          }
          if (files.length >= TURN_FILES_MAX_COUNT) {
            rejected.push({ name: finalName, reason: 'count-limit' })
            continue
          }
          if (totalBytes() + file.size > TURN_FILES_MAX_TOTAL_BYTES) {
            rejected.push({ name: finalName, reason: 'total-too-large' })
            continue
          }

          let bytes: Uint8Array
          try {
            bytes = new Uint8Array(await file.arrayBuffer())
          } catch {
            if (!isCurrent(jobEpoch, jobScope)) {
              return { files: [...files], rejected, stale: true }
            }
            rejected.push({ name: finalName, reason: 'read-failed' })
            continue
          }

          // Re-check scope/epoch after await: abandoned reads are discarded cleanly.
          if (!isCurrent(jobEpoch, jobScope)) {
            return { files: [...files], rejected, stale: true }
          }

          const validated = validateAndEncodeTurnFile({
            id: input.makeId ? input.makeId() : crypto.randomUUID(),
            name: file.name,
            mimeType: file.type,
            bytes,
            allowGeneratedName: input.allowGeneratedName,
            fallbackIndex,
          })
          if (!validated.ok) {
            rejected.push(validated.rejection)
            continue
          }
          if (isImageMediaType(validated.file.mediaType) && !input.allowImages) {
            rejected.push({ name: validated.file.name, reason: 'images-unsupported' })
            continue
          }
          // Re-check live slots & byte budget against current authoritative list (never resurrects deleted files).
          if (files.length >= TURN_FILES_MAX_COUNT) {
            rejected.push({ name: validated.file.name, reason: 'count-limit' })
            continue
          }
          if (totalBytes() + validated.file.byteLength > TURN_FILES_MAX_TOTAL_BYTES) {
            rejected.push({ name: validated.file.name, reason: 'total-too-large' })
            continue
          }

          files = [...files, validated.file]
          options.onFileAdded?.(validated.file)
          options.onFilesChange?.([...files])
        }

        if (isCurrent(jobEpoch, jobScope) && rejected.length > 0) {
          options.onRejections?.(rejected, appendRejections)
        }
        return {
          files: [...files],
          rejected,
          stale: !isCurrent(jobEpoch, jobScope),
        }
      } finally {
        if (isCurrent(jobEpoch, jobScope)) {
          activeJobs = Math.max(0, activeJobs - 1)
          if (activeJobs === 0) options.onReadingChange?.(false)
        }
      }
    }

    const jobPromise = chain.then(run, run)
    chain = jobPromise.then(
      () => undefined,
      () => undefined,
    )
    return jobPromise
  }

  return {
    getFiles: () => [...files],
    enqueue,
    removeFile: id => {
      removedIds.add(id)
      const next = files.filter(item => item.id !== id)
      files = next
      options.onFilesChange?.([...files])
      return [...files]
    },
    removeFiles: ids => {
      if (ids.length === 0) return [...files]
      for (const id of ids) removedIds.add(id)
      const removeSet = new Set(ids)
      const next = files.filter(item => !removeSet.has(item.id))
      if (next.length === files.length) return [...files]
      files = next
      options.onFilesChange?.([...files])
      return [...files]
    },
    mergeRestoredFiles: restored => {
      if (restored.length === 0) return [...files]
      const existingIds = new Set(files.map(item => item.id))
      const additions: StagedTurnFile[] = []
      let currentCount = files.length
      let currentBytes = totalBytes()
      for (const file of restored) {
        if (removedIds.has(file.id) || existingIds.has(file.id)) continue
        if (currentCount >= TURN_FILES_MAX_COUNT || currentBytes + file.byteLength > TURN_FILES_MAX_TOTAL_BYTES) {
          continue
        }
        existingIds.add(file.id)
        additions.push(file)
        currentCount += 1
        currentBytes += file.byteLength
      }
      if (additions.length === 0) return [...files]
      files = [...additions, ...files]
      options.onFilesChange?.([...files])
      return [...files]
    },
    clearFiles: () => {
      epoch += 1
      for (const item of files) removedIds.add(item.id)
      files = []
      activeJobs = 0
      chain = Promise.resolve()
      options.onFilesChange?.([])
      options.onRejections?.([], false)
      options.onReadingChange?.(false)
    },
    setScope: (nextScopeKey, initialFiles) => {
      if (nextScopeKey === scopeKey) return
      scopeKey = nextScopeKey
      epoch += 1
      removedIds = new Set<string>()
      files = [...(initialFiles ?? [])]
      activeJobs = 0
      chain = Promise.resolve()
      options.onFilesChange?.([...files])
      options.onRejections?.([], false)
      options.onReadingChange?.(false)
    },
    dispose: () => {
      epoch += 1
      activeJobs = 0
      chain = Promise.resolve()
    },
  }
}
