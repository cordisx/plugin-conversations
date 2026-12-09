import { validateTurnFileName } from './composer-attachments.js'

export const STAGED_ATTACHMENTS_CONTRACT_V1 = 'cordisx.platform-attachments/v1' as const
export const STAGED_ATTACHMENTS_MAX_COUNT = 10
export const STAGED_ATTACHMENT_MIN_BYTES = 1
export const STAGED_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024
export const STAGED_ATTACHMENTS_MAX_TOTAL_BYTES = 50 * 1024 * 1024
export const STAGED_ATTACHMENT_UPLOAD_ENDPOINT = '/api/renderer/attachments/upload'
export const STAGED_ATTACHMENT_REMOVE_ENDPOINT = '/api/renderer/attachments/remove'

export type CordisXStagedAttachment = {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly mediaType: string
  readonly size: number
  readonly sha256: string
  readonly isImage: boolean
}

export type StagedAttachmentRef = CordisXStagedAttachment

export type StagedAttachmentLimits = {
  readonly maxFileBytes: number
  readonly maxFilesPerTurn: number
  readonly maxTotalBytesPerTurn: number
}

export type PlatformAttachmentsCompat = {
  readonly contract?: 'cordisx.platform-attachments/v1'
  readonly schemaVersion?: 1
  readonly limits?: Partial<StagedAttachmentLimits>
  readonly uploadUrl?: string
  readonly removeUrl?: string
  readonly upload?: (input: {
    readonly file: Blob | Uint8Array | ArrayBuffer
    readonly name: string
    readonly mediaType?: string
  }) => Promise<
    | { readonly ok: true; readonly attachment: CordisXStagedAttachment }
    | { readonly ok: false; readonly error: string; readonly code: string }
  >
  readonly remove?: (input: {
    readonly id: string
  }) => Promise<
    | { readonly ok: true; readonly removed: boolean }
    | { readonly ok: false; readonly error: string; readonly code: string }
  >
}

export type StagedAttachmentItem =
  | {
    readonly status: 'uploading'
    readonly localId: string
    readonly name: string
    readonly mediaType: string
    readonly size: number
    readonly isImage: boolean
    readonly previewUrl?: string
  }
  | {
    readonly status: 'ready'
    readonly localId: string
    readonly attachment: CordisXStagedAttachment
    readonly previewUrl?: string
  }

export type StagedAttachmentErrorReason =
  | 'invalid-name'
  | 'empty-file'
  | 'file-too-large'
  | 'total-too-large'
  | 'count-limit'
  | 'upload-failed'

export type StagedAttachmentError = {
  readonly name: string
  readonly reason: StagedAttachmentErrorReason
  readonly detail?: string
}

export type StagedAttachmentFileKind = 'image' | 'pdf' | 'code' | 'archive' | 'data' | 'document' | 'file'

export type UploadableUserFile = {
  readonly name: string
  readonly type: string
  readonly size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

const EXT_TO_MIME: ReadonlyMap<string, string> = new Map(
  (
    'png=image/png|jpg=image/jpeg|jpeg=image/jpeg|webp=image/webp|gif=image/gif|pdf=application/pdf|'
    + 'txt=text/plain|log=text/plain|md=text/markdown|markdown=text/markdown|json=application/json|'
    + 'csv=text/csv|tsv=text/tab-separated-values|yaml=application/yaml|yml=application/yaml|toml=application/toml|'
    + 'xml=application/xml|html=text/html|css=text/css|js=text/javascript|mjs=text/javascript|cjs=text/javascript|'
    + 'ts=text/typescript|tsx=text/tsx|jsx=text/jsx|py=text/x-python|rs=text/x-rust|go=text/x-go|java=text/x-java|'
    + 'c=text/x-c|cpp=text/x-c++|h=text/x-c|sh=text/x-shellscript|sql=application/sql|zip=application/zip|'
    + 'gz=application/gzip|tar=application/x-tar|tgz=application/gzip'
  ).split('|').map(pair => pair.split('=') as [string, string]),
)

const CODE_EXTS = new Set(
  'ts,tsx,js,jsx,mjs,cjs,py,rs,go,java,kt,swift,c,cc,cpp,h,hpp,cs,rb,php,sh,zsh,bash,sql,html,css,scss,less,vue,svelte'
    .split(','),
)
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'])
const DATA_EXTS = new Set(['json', 'csv', 'tsv', 'yaml', 'yml', 'toml', 'xml', 'parquet', 'ndjson'])
const DOC_EXTS = new Set(['txt', 'md', 'markdown', 'log', 'rtf', 'doc', 'docx'])

export function extractFileExtension(name: string): string {
  const trimmed = name.trim()
  const dot = trimmed.lastIndexOf('.')
  return dot > 0 && dot < trimmed.length - 1 ? trimmed.slice(dot + 1).toLowerCase() : ''
}

export function normalizeAttachmentMediaType(rawMime: string | undefined, name: string): string {
  const cleaned = (rawMime ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (cleaned === 'image/jpg') return 'image/jpeg'
  if (cleaned && cleaned !== 'application/octet-stream') return cleaned
  const ext = extractFileExtension(name)
  return (ext && EXT_TO_MIME.get(ext)) || cleaned || 'application/octet-stream'
}

export function isStagedImageAttachment(mediaType: string, name = ''): boolean {
  return IMAGE_MEDIA_TYPES.has(normalizeAttachmentMediaType(mediaType, name))
}

export function classifyAttachmentKind(mediaType: string, name: string): StagedAttachmentFileKind {
  if (isStagedImageAttachment(mediaType, name)) return 'image'
  const normalized = normalizeAttachmentMediaType(mediaType, name)
  const ext = extractFileExtension(name)
  if (normalized === 'application/pdf' || ext === 'pdf') return 'pdf'
  if (ARCHIVE_EXTS.has(ext) || /zip|gzip|tar/u.test(normalized)) return 'archive'
  if (CODE_EXTS.has(ext)) return 'code'
  if (DATA_EXTS.has(ext) || normalized === 'application/json' || normalized === 'text/csv') return 'data'
  if (DOC_EXTS.has(ext) || normalized.startsWith('text/')) return 'document'
  return 'file'
}

export function attachmentExtensionBadge(name: string, mediaType: string): string {
  const ext = extractFileExtension(name)
  if (ext && ext.length <= 5) return ext.toUpperCase()
  const normalized = normalizeAttachmentMediaType(mediaType, name)
  if (normalized === 'image/png') return 'PNG'
  if (normalized === 'image/jpeg') return 'JPG'
  if (normalized === 'image/webp') return 'WEBP'
  if (normalized === 'image/gif') return 'GIF'
  if (normalized === 'application/pdf') return 'PDF'
  return normalized.startsWith('text/') ? 'TXT' : 'FILE'
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return kb >= 10 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`
}

export function generatePastedAttachmentName(mediaType: string, index: number): string {
  const normalized = normalizeAttachmentMediaType(mediaType, '')
  if (normalized === 'image/png') return `pasted-image-${index}.png`
  if (normalized === 'image/jpeg') return `pasted-image-${index}.jpg`
  if (normalized === 'image/webp') return `pasted-image-${index}.webp`
  if (normalized === 'image/gif') return `pasted-image-${index}.gif`
  if (normalized === 'application/pdf') return `pasted-document-${index}.pdf`
  if (normalized.startsWith('text/')) return `pasted-text-${index}.txt`
  return `pasted-file-${index}.bin`
}

export function sanitizeAttachmentDisplayName(rawName: string, fallbackIndex: number): string {
  return rawName.replace(/[\r\n\p{Cc}]+/gu, ' ').trim().slice(0, 80) || `file-${fallbackIndex}`
}

export function resolvePlatformAttachmentsService(platform: unknown): PlatformAttachmentsCompat | undefined {
  if (!platform || typeof platform !== 'object') return undefined
  const raw = Reflect.get(platform, 'attachments')
  return raw && typeof raw === 'object' ? (raw as PlatformAttachmentsCompat) : undefined
}

export function supportsPathBasedAttachments(platform: unknown): boolean {
  const service = resolvePlatformAttachmentsService(platform)
  return !!service && (typeof service.upload === 'function' || typeof service.uploadUrl === 'string')
}

export function resolveAttachmentLimits(platform: unknown): StagedAttachmentLimits {
  const raw = resolvePlatformAttachmentsService(platform)?.limits
  return {
    maxFileBytes: typeof raw?.maxFileBytes === 'number' && raw.maxFileBytes > 0
      ? raw.maxFileBytes
      : STAGED_ATTACHMENT_MAX_BYTES,
    maxFilesPerTurn: typeof raw?.maxFilesPerTurn === 'number' && raw.maxFilesPerTurn > 0
      ? raw.maxFilesPerTurn
      : STAGED_ATTACHMENTS_MAX_COUNT,
    maxTotalBytesPerTurn: typeof raw?.maxTotalBytesPerTurn === 'number' && raw.maxTotalBytesPerTurn > 0
      ? raw.maxTotalBytesPerTurn
      : STAGED_ATTACHMENTS_MAX_TOTAL_BYTES,
  }
}

export function validateAttachmentCandidate(input: {
  readonly file: Pick<UploadableUserFile, 'name' | 'type' | 'size'>
  readonly existingCount: number
  readonly existingTotalBytes: number
  readonly allowGeneratedName: boolean
  readonly fallbackIndex: number
  readonly limits?: StagedAttachmentLimits
}): {
  readonly ok: true
  readonly name: string
  readonly mediaType: string
  readonly isImage: boolean
} | {
  readonly ok: false
  readonly error: StagedAttachmentError
} {
  const { file, existingCount, existingTotalBytes, allowGeneratedName, fallbackIndex } = input
  const limits = input.limits ?? {
    maxFileBytes: STAGED_ATTACHMENT_MAX_BYTES,
    maxFilesPerTurn: STAGED_ATTACHMENTS_MAX_COUNT,
    maxTotalBytesPerTurn: STAGED_ATTACHMENTS_MAX_TOTAL_BYTES,
  }
  const safeLabel = sanitizeAttachmentDisplayName(file.name, fallbackIndex)

  if (file.name && !validateTurnFileName(file.name)) {
    return { ok: false, error: { name: safeLabel, reason: 'invalid-name' } }
  }
  const mediaType = normalizeAttachmentMediaType(file.type, file.name)
  const finalName = !file.name && allowGeneratedName
    ? generatePastedAttachmentName(mediaType, fallbackIndex)
    : file.name
  if (!validateTurnFileName(finalName)) return { ok: false, error: { name: safeLabel, reason: 'invalid-name' } }
  if (file.size < STAGED_ATTACHMENT_MIN_BYTES) return { ok: false, error: { name: finalName, reason: 'empty-file' } }
  if (file.size > limits.maxFileBytes) return { ok: false, error: { name: finalName, reason: 'file-too-large' } }
  if (existingCount >= limits.maxFilesPerTurn) return { ok: false, error: { name: finalName, reason: 'count-limit' } }
  if (existingTotalBytes + file.size > limits.maxTotalBytesPerTurn) {
    return { ok: false, error: { name: finalName, reason: 'total-too-large' } }
  }
  return { ok: true, name: finalName, mediaType, isImage: isStagedImageAttachment(mediaType, finalName) }
}

function parseStagedAttachment(raw: unknown): CordisXStagedAttachment | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const candidate = (record.attachment && typeof record.attachment === 'object'
    ? record.attachment
    : record) as Record<string, unknown>
  if (
    typeof candidate.id !== 'string' || !candidate.id.trim()
    || typeof candidate.name !== 'string' || !candidate.name.trim()
    || typeof candidate.path !== 'string' || !candidate.path.trim()
    || typeof candidate.mediaType !== 'string' || !candidate.mediaType.trim()
    || typeof candidate.size !== 'number' || !Number.isFinite(candidate.size) || candidate.size < 0
  ) {
    return undefined
  }
  return {
    id: candidate.id,
    name: candidate.name,
    path: candidate.path,
    mediaType: candidate.mediaType,
    size: candidate.size,
    sha256: typeof candidate.sha256 === 'string' ? candidate.sha256 : '',
    isImage: typeof candidate.isImage === 'boolean'
      ? candidate.isImage
      : isStagedImageAttachment(candidate.mediaType, candidate.name),
  }
}

export async function uploadStagedAttachment(input: {
  readonly platform: unknown
  readonly file: UploadableUserFile
  readonly name: string
  readonly mediaType: string
  readonly fetchImpl?: typeof fetch
}): Promise<
  | { readonly ok: true; readonly attachment: CordisXStagedAttachment }
  | { readonly ok: false; readonly detail: string; readonly code?: string }
> {
  const { platform, file, name, mediaType, fetchImpl } = input
  const service = resolvePlatformAttachmentsService(platform)
  if (service && typeof service.upload === 'function') {
    try {
      const payload: Blob | Uint8Array = typeof Blob !== 'undefined' && file instanceof Blob
        ? file
        : new Uint8Array(await file.arrayBuffer())
      const result = await service.upload({ file: payload, name, mediaType })
      if (!result.ok) return { ok: false, detail: result.error || result.code || 'upload-failed', code: result.code }
      const parsed = parseStagedAttachment(result.attachment)
      return parsed ? { ok: true, attachment: parsed } : { ok: false, detail: 'invalid-response' }
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : 'upload-failed' }
    }
  }
  const fetcher = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetcher) return { ok: false, detail: 'upload-unavailable' }
  const endpoint = service?.uploadUrl || STAGED_ATTACHMENT_UPLOAD_ENDPOINT
  try {
    const body = typeof Blob !== 'undefined' && file instanceof Blob ? file : await file.arrayBuffer()
    const response = await fetcher(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/octet-stream',
        'x-cordisx-attachment-name': encodeURIComponent(name),
        'x-cordisx-attachment-media-type': mediaType,
      },
      body,
    })
    const payload = await response.json().catch(() => undefined) as Record<string, unknown> | undefined
    if (!response.ok || payload?.ok === false) {
      const detail = typeof payload?.error === 'string'
        ? payload.error
        : typeof payload?.code === 'string'
        ? payload.code
        : `HTTP ${response.status}`
      return { ok: false, detail, ...(typeof payload?.code === 'string' ? { code: payload.code } : {}) }
    }
    const parsed = parseStagedAttachment(payload)
    return parsed ? { ok: true, attachment: parsed } : { ok: false, detail: 'invalid-response' }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'upload-failed' }
  }
}

export async function removeStagedAttachmentOnHost(input: {
  readonly platform: unknown
  readonly id: string
  readonly fetchImpl?: typeof fetch
}): Promise<boolean> {
  const { platform, id, fetchImpl } = input
  if (!id.trim()) return false
  const service = resolvePlatformAttachmentsService(platform)
  if (service && typeof service.remove === 'function') {
    try {
      const res = await service.remove({ id })
      return res.ok && res.removed
    } catch {
      return false
    }
  }
  const fetcher = fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetcher || !service?.removeUrl) return false
  try {
    const res = await fetcher(service.removeUrl || STAGED_ATTACHMENT_REMOVE_ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    return res.ok
  } catch {
    return false
  }
}

export function hasFileTransferPayload(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false
  if (dataTransfer.files && dataTransfer.files.length > 0) return true
  if (dataTransfer.types) {
    for (let i = 0; i < dataTransfer.types.length; i += 1) {
      if (dataTransfer.types[i] === 'Files') return true
    }
  }
  return false
}

export function extractDroppedFiles(dataTransfer: DataTransfer | null | undefined): readonly File[] {
  if (!dataTransfer) return []
  if (dataTransfer.files && dataTransfer.files.length > 0) return Array.from(dataTransfer.files)
  const files: File[] = []
  if (dataTransfer.items) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i]
      if (item?.kind === 'file') {
        const f = item.getAsFile()
        if (f) files.push(f)
      }
    }
  }
  return files
}
