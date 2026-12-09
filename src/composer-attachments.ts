import type { PlatformTurnFilesV1 } from '@cordisx/protocol/platform-turn-files/v1'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXPlatformResult,
  CordisXPlatformSessionRef,
  CordisXTurnControlOutcome,
  CordisXTurnStart,
} from 'cordisx/contracts'
import { type Draft, same } from './session.js'

export const TURN_FILES_CONTRACT_V1 = 'cordisx.platform-turn-files/v1' as const
export const TURN_FILES_SCHEMA_VERSION_V1 = 1 as const
export const TURN_INPUT_FILES_FEATURE_V1 = 'turn-input-files/v1' as const
export const TURN_INPUT_IMAGES_FEATURE_V1 = 'turn-input-images/v1' as const
/** Indicates the Host adapter can transport and attempt image inputs; does not assert service or model support. */
export const TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1 = 'turn-input-images-attempt/v1' as const
/** Indicates the Host/runtime can carry all staged files during a running-turn steer (`turns.steerWithFiles`). */
export const TURN_STEER_FILES_FEATURE_V1 = 'turn-steer-files/v1' as const

export const TURN_FILES_MAX_COUNT = 2
export const TURN_FILE_MIN_BYTES = 1
export const TURN_FILE_MAX_BYTES = 131_072
export const TURN_FILES_MAX_TOTAL_BYTES = 196_608
export const TURN_FILE_MAX_NAME_LENGTH = 128
export const TURN_FILE_MAX_BASE64_LENGTH = 174_764

const MAX_MESSAGE_CHARS = 24_000
const MAX_NOTE_CHARS = 4_000
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const STANDARD_PADDED_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const

const DEFINITE_REJECT_CODES = new Set<string>([
  'permission-undeclared',
  'permission-denied',
  'permission-scope-denied',
  'invalid-request',
  'invalid-model',
  'invalid-provider',
  'adapter-read-only',
  'task-not-found',
  'turn-not-found',
])

export function isDefiniteTurnFilesRejection(code: string | undefined): boolean {
  return typeof code === 'string' && DEFINITE_REJECT_CODES.has(code)
}

export type TurnFilesPayloadV1 = PlatformTurnFilesV1
export type TurnFileItemV1 = PlatformTurnFilesV1['items'][number]
export type TurnFileMediaType = TurnFileItemV1['mediaType']

export type SubmitWithFilesInput = {
  readonly session: CordisXPlatformSessionRef
  readonly message: string
  readonly files: TurnFilesPayloadV1
}

export type SteerWithFilesInput = {
  readonly session: CordisXPlatformSessionRef
  readonly turnId: string
  readonly message: string
  readonly files: TurnFilesPayloadV1
}

export type TurnSteerWithFilesOutcomeCompat = CordisXTurnControlOutcome & {
  readonly inputReceipt?: unknown
}

export type PlatformTurnsWithFilesCompat = {
  readonly submitWithFiles?: (input: SubmitWithFilesInput) => Promise<CordisXPlatformResult<CordisXTurnStart>>
  readonly steerWithFiles?: (
    input: SteerWithFilesInput,
  ) => Promise<CordisXPlatformResult<TurnSteerWithFilesOutcomeCompat>>
}

/** Memory-only staged attachment; raw base64 bytes must never be persisted to durable documents or logged. */
export type StagedTurnFile = {
  readonly id: string
  readonly name: string
  readonly mediaType: TurnFileMediaType
  readonly byteLength: number
  readonly data: string
}

export type TurnFilesCapabilityUnavailableReason =
  | 'host-unsupported'
  | 'read-only'
  | 'permission-missing'
  | 'model-unsupported'

export type TurnFilesCapabilityState = {
  readonly canSelectText: boolean
  readonly canSelectImages: boolean
  readonly acceptAttr?: string
  readonly unavailableReason?: TurnFilesCapabilityUnavailableReason
}

export type TurnSteerFilesCapabilityState = {
  readonly canSteerText: boolean
  readonly canSteerImages: boolean
  readonly unavailableReason?: TurnFilesCapabilityUnavailableReason
}

export type TurnFilesSubmitBlockReason =
  | TurnFilesCapabilityUnavailableReason
  | 'images-unsupported'
  | 'running-turn'
  | 'target-busy'
  | 'turn-ended'
  | 'continuation-pending'
  | 'expected-model-missing'
  | 'count-exceeded'
  | 'size-exceeded'
  | 'total-size-exceeded'
  | 'invalid-file'

export type TurnFilesSendEvaluation = {
  readonly allowed: boolean
  readonly blockReason?: TurnFilesSubmitBlockReason
  readonly incompatibleFileIds: readonly string[]
}

export type FileRejectionReason =
  | 'invalid-name'
  | 'empty-file'
  | 'file-too-large'
  | 'total-too-large'
  | 'count-limit'
  | 'unsupported-type'
  | 'invalid-utf8'
  | 'invalid-image'
  | 'images-unsupported'
  | 'read-failed'

export type FileStageRejection = {
  readonly name: string
  readonly reason: FileRejectionReason
}

export type DispatchTurnWithFilesOutcome =
  | { readonly status: 'accepted'; readonly turnId: string }
  | { readonly status: 'rejected'; readonly code: string }
  | { readonly status: 'unknown'; readonly code: string }

export type ClipboardLike = {
  readonly files?: ArrayLike<{ readonly name?: string }> | null
  readonly items?: ArrayLike<{ readonly kind?: string; getAsFile?: () => { readonly name?: string } | null }> | null
}

/** True ONLY when the Host explicitly exposes a callable public `platform.turns.submitWithFiles` method. */
export function hasCallableSubmitWithFiles(platform: Pick<CordisXPlatform, 'turns'> | undefined): boolean {
  if (!platform || !platform.turns || typeof platform.turns !== 'object') return false
  return typeof Reflect.get(platform.turns, 'submitWithFiles') === 'function'
}

/** True ONLY when the Host explicitly exposes a callable public `platform.turns.steerWithFiles` method. */
export function hasCallableSteerWithFiles(platform: Pick<CordisXPlatform, 'turns'> | undefined): boolean {
  if (!platform || !platform.turns || typeof platform.turns !== 'object') return false
  return typeof Reflect.get(platform.turns, 'steerWithFiles') === 'function'
}

export function isImageMediaType(mediaType: TurnFileMediaType): boolean {
  return mediaType === 'image/png' || mediaType === 'image/jpeg'
}

/** Validate `name`: 1–128 Unicode code points with visible content, no control chars, no `/` or `\`, and not `.` or `..`. */
export function validateTurnFileName(name: string): boolean {
  if (typeof name !== 'string') return false
  const codePointLength = Array.from(name).length
  if (codePointLength < 1 || codePointLength > TURN_FILE_MAX_NAME_LENGTH) return false
  if (name.trim().length === 0) return false
  if (name === '.' || name === '..') return false
  if (name.includes('/') || name.includes('\\')) return false
  if (/[\p{Cc}]/u.test(name)) return false
  return true
}

/** Encode raw bytes into standard padded base64 (never a data URL, file path, or remote URL). */
export function bytesToStandardBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return ''
  const chunks: string[] = []
  for (let i = 0; i < bytes.byteLength; i += 3) {
    const b0 = bytes[i]!
    const has1 = i + 1 < bytes.byteLength
    const has2 = i + 2 < bytes.byteLength
    const b1 = has1 ? bytes[i + 1]! : 0
    const b2 = has2 ? bytes[i + 2]! : 0
    const triplet = (b0 << 16) | (b1 << 8) | b2
    chunks.push(
      BASE64_ALPHABET[(triplet >> 18) & 0x3f]!,
      BASE64_ALPHABET[(triplet >> 12) & 0x3f]!,
      has1 ? BASE64_ALPHABET[(triplet >> 6) & 0x3f]! : '=',
      has2 ? BASE64_ALPHABET[triplet & 0x3f]! : '=',
    )
  }
  return chunks.join('')
}

/** Verify canonical padded base64 encoding within schema bounds (rejecting URLs, paths, data URLs, and unpadded variants). */
export function isValidStandardBase64(data: string): boolean {
  if (
    typeof data !== 'string'
    || data.length < 4
    || data.length > TURN_FILE_MAX_BASE64_LENGTH
    || data.length % 4 !== 0
  ) return false
  return STANDARD_PADDED_BASE64_RE.test(data)
}

function matchesSignature(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.byteLength < signature.length) return false
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false
  }
  return true
}

function isStrictUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false
  if (matchesSignature(bytes, PNG_SIGNATURE) || matchesSignature(bytes, JPEG_SIGNATURE)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

function normalizeMimeType(rawMime: string | undefined): string {
  return (rawMime ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

export function resolveAllowedMediaType(
  rawMime: string | undefined,
  name: string,
): TurnFileMediaType | undefined {
  const mime = normalizeMimeType(rawMime)
  if (mime === 'text/plain') return 'text/plain'
  if (mime === 'image/png') return 'image/png'
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'image/jpeg'
  if (!mime) {
    const lower = name.toLowerCase()
    if (lower.endsWith('.txt')) return 'text/plain'
    if (lower.endsWith('.png')) return 'image/png'
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  }
  return undefined
}

function displayRejectionName(rawName: string, fallbackIndex: number): string {
  const cleaned = rawName.replace(/[\r\n\p{Cc}]+/gu, ' ').trim().slice(0, 80)
  return cleaned || `file-${fallbackIndex}`
}

export function validateAndEncodeTurnFile(input: {
  readonly id: string
  readonly name: string
  readonly mimeType?: string
  readonly bytes: Uint8Array
  readonly allowGeneratedName?: boolean
  readonly fallbackIndex?: number
}): { readonly ok: true; readonly file: StagedTurnFile } | {
  readonly ok: false
  readonly rejection: FileStageRejection
} {
  const { id, name, mimeType, bytes, allowGeneratedName = false, fallbackIndex = 1 } = input
  const label = displayRejectionName(name, fallbackIndex)

  if (name && !validateTurnFileName(name)) {
    return { ok: false, rejection: { name: label, reason: 'invalid-name' } }
  }

  const mediaType = resolveAllowedMediaType(mimeType, name)
  if (!mediaType) {
    return { ok: false, rejection: { name: label, reason: 'unsupported-type' } }
  }

  const finalName = !name && allowGeneratedName
    ? (mediaType === 'image/png'
      ? `pasted-image-${fallbackIndex}.png`
      : mediaType === 'image/jpeg'
      ? `pasted-image-${fallbackIndex}.jpg`
      : `pasted-text-${fallbackIndex}.txt`)
    : name

  if (!validateTurnFileName(finalName)) {
    return { ok: false, rejection: { name: label, reason: 'invalid-name' } }
  }
  if (bytes.byteLength < TURN_FILE_MIN_BYTES) {
    return { ok: false, rejection: { name: finalName, reason: 'empty-file' } }
  }
  if (bytes.byteLength > TURN_FILE_MAX_BYTES) {
    return { ok: false, rejection: { name: finalName, reason: 'file-too-large' } }
  }

  if (mediaType === 'image/png') {
    if (!matchesSignature(bytes, PNG_SIGNATURE)) {
      return { ok: false, rejection: { name: finalName, reason: 'invalid-image' } }
    }
  } else if (mediaType === 'image/jpeg') {
    if (!matchesSignature(bytes, JPEG_SIGNATURE)) {
      return { ok: false, rejection: { name: finalName, reason: 'invalid-image' } }
    }
  } else if (!isStrictUtf8Text(bytes)) {
    return { ok: false, rejection: { name: finalName, reason: 'invalid-utf8' } }
  }

  return {
    ok: true,
    file: {
      id,
      name: finalName,
      mediaType,
      byteLength: bytes.byteLength,
      data: bytesToStandardBase64(bytes),
    },
  }
}

export function stageValidatedFiles(
  existing: readonly StagedTurnFile[],
  candidates: readonly {
    readonly id: string
    readonly name: string
    readonly mimeType?: string
    readonly bytes: Uint8Array
    readonly allowGeneratedName?: boolean
  }[],
  options: { readonly allowImages: boolean },
): {
  readonly nextFiles: readonly StagedTurnFile[]
  readonly rejected: readonly FileStageRejection[]
} {
  const next = [...existing]
  const rejected: FileStageRejection[] = []
  let totalBytes = next.reduce((sum, item) => sum + item.byteLength, 0)

  candidates.forEach((candidate, idx) => {
    const fallbackIndex = next.length + idx + 1
    const validated = validateAndEncodeTurnFile({
      ...candidate,
      fallbackIndex,
    })
    if (!validated.ok) {
      rejected.push(validated.rejection)
      return
    }
    const staged = validated.file
    if (isImageMediaType(staged.mediaType) && !options.allowImages) {
      rejected.push({ name: staged.name, reason: 'images-unsupported' })
      return
    }
    if (next.length >= TURN_FILES_MAX_COUNT) {
      rejected.push({ name: staged.name, reason: 'count-limit' })
      return
    }
    if (totalBytes + staged.byteLength > TURN_FILES_MAX_TOTAL_BYTES) {
      rejected.push({ name: staged.name, reason: 'total-too-large' })
      return
    }
    next.push(staged)
    totalBytes += staged.byteLength
  })

  return { nextFiles: next, rejected }
}

/**
 * Resolve whether the current Host + granted capabilities + bound model can select text and/or image files.
 * Fails closed on Hosts without callable `turns.submitWithFiles`, non-read-write mode, missing `turns.submit`,
 * or models lacking `turn-input-files/v1` (and `turn-input-images/v1` or `turn-input-images-attempt/v1` for PNG/JPEG;
 * `turn-input-images-attempt/v1` indicates Host transport attempt only, without asserting service or model support).
 */
export function resolveTurnFilesCapability(input: {
  readonly platform: Pick<CordisXPlatform, 'turns'> | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly model: Pick<CordisXModelDescriptor, 'features'> | undefined
}): TurnFilesCapabilityState {
  const { platform, supportedCapabilities, platformMode, model } = input
  if (!hasCallableSubmitWithFiles(platform)) {
    return { canSelectText: false, canSelectImages: false, acceptAttr: '', unavailableReason: 'host-unsupported' }
  }
  if (platformMode !== 'read-write') {
    return { canSelectText: false, canSelectImages: false, acceptAttr: '', unavailableReason: 'read-only' }
  }
  if (!supportedCapabilities.includes('turns.submit')) {
    return { canSelectText: false, canSelectImages: false, acceptAttr: '', unavailableReason: 'permission-missing' }
  }
  const features = model?.features ?? []
  if (!features.includes(TURN_INPUT_FILES_FEATURE_V1)) {
    return { canSelectText: false, canSelectImages: false, acceptAttr: '', unavailableReason: 'model-unsupported' }
  }
  const canSelectImages = features.includes(TURN_INPUT_IMAGES_FEATURE_V1)
    || features.includes(TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1)
  return {
    canSelectText: true,
    canSelectImages,
    acceptAttr: canSelectImages ? 'text/plain,.txt,image/png,.png,image/jpeg,.jpg,.jpeg' : 'text/plain,.txt',
  }
}

/**
 * Resolve whether the current Host + granted capabilities + bound model can carry staged files during a running-turn steer.
 * Fails closed without callable `turns.steerWithFiles`, non-read-write mode, missing `turns.control`,
 * `interrupt-only/v1`, or models lacking `turn-input-files/v1` and `turn-steer-files/v1`.
 */
export function resolveTurnSteerFilesCapability(input: {
  readonly platform: Pick<CordisXPlatform, 'turns'> | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly model: Pick<CordisXModelDescriptor, 'features'> | undefined
}): TurnSteerFilesCapabilityState {
  const { platform, supportedCapabilities, platformMode, model } = input
  if (!hasCallableSteerWithFiles(platform)) {
    return { canSteerText: false, canSteerImages: false, unavailableReason: 'host-unsupported' }
  }
  if (platformMode !== 'read-write') {
    return { canSteerText: false, canSteerImages: false, unavailableReason: 'read-only' }
  }
  if (!supportedCapabilities.includes('turns.control')) {
    return { canSteerText: false, canSteerImages: false, unavailableReason: 'permission-missing' }
  }
  const features = model?.features ?? []
  if (
    !features.includes(TURN_INPUT_FILES_FEATURE_V1)
    || !features.includes(TURN_STEER_FILES_FEATURE_V1)
    || features.includes('interrupt-only/v1')
  ) {
    return { canSteerText: false, canSteerImages: false, unavailableReason: 'model-unsupported' }
  }
  const canSteerImages = features.includes(TURN_INPUT_IMAGES_FEATURE_V1)
    || features.includes(TURN_INPUT_IMAGES_ATTEMPT_FEATURE_V1)
  return {
    canSteerText: true,
    canSteerImages,
  }
}

/**
 * Evaluate whether staged files can be submitted right now.
 * Never strips files or downgrades to text-only; returns exact blocking reason and incompatible file IDs
 * so the composer retains files and draft while guiding the user to remove files or switch target.
 */
export function evaluateStagedFilesForSend(input: {
  readonly platform: Pick<CordisXPlatform, 'turns'> | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly model: Pick<CordisXModelDescriptor, 'features' | 'ref'> | undefined
  readonly files: readonly StagedTurnFile[]
  readonly running?: boolean
  readonly continuationPending?: boolean
}): TurnFilesSendEvaluation {
  const {
    platform,
    supportedCapabilities,
    platformMode,
    model,
    files,
    running = false,
    continuationPending = false,
  } = input
  if (files.length === 0) return { allowed: true, incompatibleFileIds: [] }

  const capability = resolveTurnFilesCapability({ platform, supportedCapabilities, platformMode, model })
  const invalidIds = files
    .filter(
      f =>
        !validateTurnFileName(f.name)
        || f.byteLength < TURN_FILE_MIN_BYTES
        || f.byteLength > TURN_FILE_MAX_BYTES
        || !isValidStandardBase64(f.data),
    )
    .map(f => f.id)

  if (continuationPending) {
    return { allowed: false, blockReason: 'continuation-pending', incompatibleFileIds: files.map(f => f.id) }
  }
  if (running) {
    return { allowed: false, blockReason: 'running-turn', incompatibleFileIds: [] }
  }
  if (!capability.canSelectText) {
    return {
      allowed: false,
      blockReason: capability.unavailableReason ?? 'host-unsupported',
      incompatibleFileIds: files.map(f => f.id),
    }
  }
  if (!model?.ref.modelId) {
    return { allowed: false, blockReason: 'expected-model-missing', incompatibleFileIds: files.map(f => f.id) }
  }
  const unsupportedImageIds = !capability.canSelectImages
    ? files.filter(f => isImageMediaType(f.mediaType)).map(f => f.id)
    : []
  if (unsupportedImageIds.length > 0) {
    return { allowed: false, blockReason: 'images-unsupported', incompatibleFileIds: unsupportedImageIds }
  }
  if (files.length > TURN_FILES_MAX_COUNT) {
    return {
      allowed: false,
      blockReason: 'count-exceeded',
      incompatibleFileIds: files.slice(TURN_FILES_MAX_COUNT).map(f => f.id),
    }
  }
  const oversizedIds = files.filter(f => f.byteLength < TURN_FILE_MIN_BYTES || f.byteLength > TURN_FILE_MAX_BYTES).map(
    f => f.id,
  )
  if (oversizedIds.length > 0) {
    return { allowed: false, blockReason: 'size-exceeded', incompatibleFileIds: oversizedIds }
  }
  if (invalidIds.length > 0) {
    return { allowed: false, blockReason: 'invalid-file', incompatibleFileIds: invalidIds }
  }
  const totalBytes = files.reduce((sum, f) => sum + f.byteLength, 0)
  if (totalBytes > TURN_FILES_MAX_TOTAL_BYTES) {
    return { allowed: false, blockReason: 'total-size-exceeded', incompatibleFileIds: files.map(f => f.id) }
  }
  return { allowed: true, incompatibleFileIds: [] }
}

/**
 * Evaluate whether staged files can be steered into the exact currently running turn.
 * Never strips files or downgrades to text-only steer; retains draft and files while reporting exact blocking reason.
 */
export function evaluateStagedFilesForSteer(input: {
  readonly platform: Pick<CordisXPlatform, 'turns'> | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly model: Pick<CordisXModelDescriptor, 'features' | 'ref'> | undefined
  readonly files: readonly StagedTurnFile[]
  readonly activeTurnId?: string
  readonly continuationPending?: boolean
  readonly targetChangePending?: boolean
}): TurnFilesSendEvaluation {
  const {
    platform,
    supportedCapabilities,
    platformMode,
    model,
    files,
    activeTurnId,
    continuationPending = false,
    targetChangePending = false,
  } = input
  if (files.length === 0) return { allowed: true, incompatibleFileIds: [] }

  const invalidIds = files
    .filter(
      f =>
        !validateTurnFileName(f.name)
        || f.byteLength < TURN_FILE_MIN_BYTES
        || f.byteLength > TURN_FILE_MAX_BYTES
        || !isValidStandardBase64(f.data),
    )
    .map(f => f.id)

  if (continuationPending) {
    return { allowed: false, blockReason: 'continuation-pending', incompatibleFileIds: files.map(f => f.id) }
  }
  if (targetChangePending) {
    return { allowed: false, blockReason: 'target-busy', incompatibleFileIds: files.map(f => f.id) }
  }
  if (!activeTurnId?.trim()) {
    return { allowed: false, blockReason: 'turn-ended', incompatibleFileIds: [] }
  }

  const steerCapability = resolveTurnSteerFilesCapability({
    platform,
    supportedCapabilities,
    platformMode,
    model,
  })
  if (!steerCapability.canSteerText) {
    if (
      steerCapability.unavailableReason === 'read-only' || steerCapability.unavailableReason === 'permission-missing'
    ) {
      return {
        allowed: false,
        blockReason: steerCapability.unavailableReason,
        incompatibleFileIds: files.map(f => f.id),
      }
    }
    const baseCapability = resolveTurnFilesCapability({
      platform,
      supportedCapabilities,
      platformMode,
      model,
    })
    if (
      !baseCapability.canSelectText
      && (baseCapability.unavailableReason === 'host-unsupported'
        || baseCapability.unavailableReason === 'model-unsupported')
    ) {
      return {
        allowed: false,
        blockReason: baseCapability.unavailableReason,
        incompatibleFileIds: files.map(f => f.id),
      }
    }
    return { allowed: false, blockReason: 'running-turn', incompatibleFileIds: [] }
  }
  if (!model?.ref.modelId) {
    return { allowed: false, blockReason: 'expected-model-missing', incompatibleFileIds: files.map(f => f.id) }
  }
  const unsupportedImageIds = !steerCapability.canSteerImages
    ? files.filter(f => isImageMediaType(f.mediaType)).map(f => f.id)
    : []
  if (unsupportedImageIds.length > 0) {
    return { allowed: false, blockReason: 'images-unsupported', incompatibleFileIds: unsupportedImageIds }
  }
  if (files.length > TURN_FILES_MAX_COUNT) {
    return {
      allowed: false,
      blockReason: 'count-exceeded',
      incompatibleFileIds: files.slice(TURN_FILES_MAX_COUNT).map(f => f.id),
    }
  }
  const oversizedIds = files.filter(f => f.byteLength < TURN_FILE_MIN_BYTES || f.byteLength > TURN_FILE_MAX_BYTES).map(
    f => f.id,
  )
  if (oversizedIds.length > 0) {
    return { allowed: false, blockReason: 'size-exceeded', incompatibleFileIds: oversizedIds }
  }
  if (invalidIds.length > 0) {
    return { allowed: false, blockReason: 'invalid-file', incompatibleFileIds: invalidIds }
  }
  const totalBytes = files.reduce((sum, f) => sum + f.byteLength, 0)
  if (totalBytes > TURN_FILES_MAX_TOTAL_BYTES) {
    return { allowed: false, blockReason: 'total-size-exceeded', incompatibleFileIds: files.map(f => f.id) }
  }
  return { allowed: true, incompatibleFileIds: [] }
}

export function blockReasonToDiagnosticCode(reason: TurnFilesSubmitBlockReason | undefined): string {
  switch (reason) {
    case 'host-unsupported':
      return 'attach.block.host'
    case 'read-only':
      return 'attach.block.readonly'
    case 'permission-missing':
      return 'attach.block.permission'
    case 'model-unsupported':
    case 'expected-model-missing':
      return 'attach.block.model'
    case 'images-unsupported':
      return 'attach.block.images'
    case 'running-turn':
      return 'attach.block.running'
    case 'target-busy':
      return 'target.busy'
    case 'turn-ended':
      return 'turn.ended'
    case 'continuation-pending':
      return 'attach.block.continuation'
    case 'count-exceeded':
      return 'attach.reject.count'
    case 'size-exceeded':
      return 'attach.reject.size'
    case 'total-size-exceeded':
      return 'attach.reject.total'
    case 'invalid-file':
      return 'attach.reject.type'
    default:
      return 'invalid-request'
  }
}

/** Format message body for `submitWithFiles`; empty message body (`''`) is valid when files are attached. */
export function formatTurnMessageWithFiles(draft: Draft): string {
  if (draft.text.length > MAX_MESSAGE_CHARS || draft.note.length > MAX_NOTE_CHARS) {
    throw Error('invalid.text')
  }
  const hasText = draft.text.trim().length > 0
  const hasNote = draft.note.trim().length > 0
  if (hasText && hasNote) {
    return `${draft.text}\n\n[${draft.noteLabel ?? '用户批注'}]\n${draft.note}`
  }
  if (hasText) return draft.text
  if (hasNote) return `[${draft.noteLabel ?? '用户批注'}]\n${draft.note}`
  return ''
}

/** Build and verify the exact versioned `cordisx.platform-turn-files/v1` submission payload (fail-closed). */
export function buildSubmitWithFilesPayload(input: {
  readonly session: CordisXPlatformSessionRef
  readonly expectedModelId: string
  readonly message: string
  readonly files: readonly StagedTurnFile[]
}): SubmitWithFilesInput {
  const { session, expectedModelId, message, files } = input
  if (!session.providerId || !session.remoteSessionId || !expectedModelId.trim()) {
    throw Error('invalid-request')
  }
  if (files.length < 1 || files.length > TURN_FILES_MAX_COUNT) {
    throw Error('invalid-request')
  }
  let totalBytes = 0
  const items: TurnFileItemV1[] = files.map(file => {
    if (
      !validateTurnFileName(file.name)
      || file.byteLength < TURN_FILE_MIN_BYTES
      || file.byteLength > TURN_FILE_MAX_BYTES
      || !isValidStandardBase64(file.data)
    ) {
      throw Error('invalid-request')
    }
    totalBytes += file.byteLength
    return {
      name: file.name,
      mediaType: file.mediaType,
      data: file.data,
    }
  })
  if (totalBytes > TURN_FILES_MAX_TOTAL_BYTES) {
    throw Error('invalid-request')
  }
  return {
    session: { providerId: session.providerId, remoteSessionId: session.remoteSessionId },
    message,
    files: {
      contract: TURN_FILES_CONTRACT_V1,
      schemaVersion: TURN_FILES_SCHEMA_VERSION_V1,
      expectedModelId,
      items,
    },
  }
}

/** Build and verify the exact versioned `cordisx.platform-turn-files/v1` steer payload (fail-closed). */
export function buildSteerWithFilesPayload(input: {
  readonly session: CordisXPlatformSessionRef
  readonly turnId: string
  readonly expectedModelId: string
  readonly message: string
  readonly files: readonly StagedTurnFile[]
}): SteerWithFilesInput {
  const { session, turnId, expectedModelId, message, files } = input
  if (!turnId.trim()) {
    throw Error('invalid-request')
  }
  const base = buildSubmitWithFilesPayload({ session, expectedModelId, message, files })
  return {
    session: base.session,
    turnId,
    message: base.message,
    files: base.files,
  }
}

/**
 * Single-shot idle dispatch of `platform.turns.submitWithFiles`.
 * Never downgrades to `turns.submit`, never auto-retries, never logs base64 contents,
 * and distinguishes definite rejection from uncertain post-dispatch outcomes.
 */
export async function dispatchTurnWithFiles(input: {
  readonly platform: Pick<CordisXPlatform, 'status' | 'turns'>
  readonly session: CordisXPlatformSessionRef
  readonly expectedModelId: string
  readonly message: string
  readonly files: readonly StagedTurnFile[]
  readonly live?: () => boolean
}): Promise<DispatchTurnWithFilesOutcome> {
  const { platform, session, expectedModelId, message, files, live = () => true } = input
  const status = platform.status()
  if (status.mode !== 'read-write') return { status: 'rejected', code: 'adapter-read-only' }
  if (!status.supportedCapabilities.includes('turns.submit')) {
    return { status: 'rejected', code: 'permission-denied' }
  }
  const turnsCompat = platform.turns as PlatformTurnsWithFilesCompat
  if (typeof turnsCompat.submitWithFiles !== 'function') {
    return { status: 'rejected', code: 'adapter-unavailable' }
  }

  let payload: SubmitWithFilesInput
  try {
    payload = buildSubmitWithFilesPayload({ session, expectedModelId, message, files })
  } catch (err) {
    return { status: 'rejected', code: err instanceof Error ? err.message : 'invalid-request' }
  }
  if (!live()) return { status: 'rejected', code: 'changed' }

  try {
    const result = await turnsCompat.submitWithFiles(payload)
    if (!result.ok) {
      const code = result.error.code || 'unknown'
      return DEFINITE_REJECT_CODES.has(code)
        ? { status: 'rejected', code }
        : { status: 'unknown', code }
    }
    if (!same(result.value.session, payload.session) || !result.value.turnId) {
      return { status: 'unknown', code: 'wrong.ref' }
    }
    return { status: 'accepted', turnId: result.value.turnId }
  } catch (err) {
    const code = err instanceof Error && err.message.trim() ? err.message.trim() : 'unknown'
    return { status: 'unknown', code }
  }
}

export function removeStagedTurnFile(
  files: readonly StagedTurnFile[],
  id: string,
): readonly StagedTurnFile[] {
  return files.filter(item => item.id !== id)
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  return kb >= 10 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`
}

/** Inspect pasted files without interfering with plain-text paste; returns sanitized names for unsupported notices. */
export function extractPastedFileNames(clipboardData: ClipboardLike | null | undefined): readonly string[] {
  if (!clipboardData) return []
  const names: string[] = []
  const seen = new Set<string>()
  const pushName = (raw: string | undefined, fallbackIndex: number) => {
    const label = displayRejectionName(raw ?? '', fallbackIndex)
    if (!seen.has(label)) {
      seen.add(label)
      names.push(label)
    }
  }
  const files = clipboardData.files
  if (files && files.length > 0) {
    for (let i = 0; i < Math.min(files.length, 8); i += 1) {
      pushName(files[i]?.name, i + 1)
    }
    return names
  }
  const items = clipboardData.items
  if (items && items.length > 0) {
    for (let i = 0; i < Math.min(items.length, 8); i += 1) {
      const entry = items[i]
      if (entry?.kind === 'file') {
        const file = entry.getAsFile?.()
        pushName(file?.name, names.length + 1)
      }
    }
  }
  return names
}

/** Extract browser `File` objects from a paste clipboard event without touching plain-text clipboard entries. */
export function extractClipboardFiles(clipboardData: DataTransfer | null | undefined): readonly File[] {
  if (!clipboardData) return []
  if (clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files)
  }
  const extracted: File[] = []
  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const entry = clipboardData.items[i]
      if (entry?.kind === 'file') {
        const file = entry.getAsFile()
        if (file) extracted.push(file)
      }
    }
  }
  return extracted
}
