import type {
  PlatformContinuationDisclosureV1,
  PlatformContinuationResultV1,
  PlatformContinuationSettingsV1,
  PlatformConversationContinuationV1 as ProtocolContinuationService,
} from '@cordisx/protocol/platform-conversation-continuation/v1'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXPlatformDiagnostic,
  CordisXPlatformSessionRef,
  CordisXSessionProjection,
} from 'cordisx/contracts'
import {
  canonicalRuntimeId,
  defaultRuntimeLabel,
  findTargetForModel,
  isAbsoluteCwd,
  pairedSshWorkspace,
  type RuntimeTarget,
} from './runtime-targets.js'
import { type ContinuationHistoryCategory, type ContinuationRecord, same } from './session.js'

/**
 * Platform conversation continuation v1 consumer contract.
 * Older Hosts omit `platform.tasks.continuation`; consumers must feature-detect it
 * and preserve drafts without copying history into a fresh task.
 */
export const CONTINUATION_PREVIEW_REQUEST_CONTRACT_V1 = 'cordisx.platform-continuation-preview-request/v1' as const
export const CONTINUATION_DISCLOSURE_CONTRACT_V1 = 'cordisx.platform-continuation-disclosure/v1' as const
export const CONTINUATION_REQUEST_CONTRACT_V1 = 'cordisx.platform-continuation-request/v1' as const
export const CONTINUATION_RESULT_CONTRACT_V1 = 'cordisx.platform-continuation-result/v1' as const

export const REQUIRED_CONTINUATION_CATEGORIES: readonly [
  ContinuationHistoryCategory,
  ContinuationHistoryCategory,
] = ['user-text', 'assistant-text']

const ALLOWED_HISTORY_CATEGORIES = new Set(['user-text', 'assistant-text', 'plan', 'command', 'tool'])
const ALLOWED_OMISSIONS = new Set([
  'attachment',
  'raw-reasoning',
  'encrypted-reasoning',
  'unsupported',
  'not-authorized',
])
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/u

export type {
  PlatformContinuationDisclosureV1,
  PlatformContinuationPreviewRequestV1,
  PlatformContinuationRequestV1,
  PlatformContinuationResultV1,
} from '@cordisx/protocol/platform-conversation-continuation/v1'

export type PlatformConversationContinuationV1 = ProtocolContinuationService<CordisXPlatformDiagnostic>

// Preserve the preview reader’s handling of an explicitly unconfirmed handoff.
type ParsedContinuationResult =
  | PlatformContinuationResultV1
  | (
    & Omit<Extract<PlatformContinuationResultV1, { state: 'applied' }>, 'settingsStatus'>
    & { readonly settingsStatus: 'unconfirmed' }
  )

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key))
}

function nonEmpty(value: unknown, max = 512): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

function validSessionRef(value: unknown): value is CordisXPlatformSessionRef {
  return isPlainRecord(value)
    && hasOnlyKeys(value, ['providerId', 'remoteSessionId'])
    && nonEmpty(value.providerId, 128)
    && nonEmpty(value.remoteSessionId, 512)
}

function validModelRef(value: unknown): value is { readonly providerId: string; readonly modelId: string } {
  return isPlainRecord(value)
    && hasOnlyKeys(value, ['providerId', 'modelId'])
    && nonEmpty(value.providerId, 128)
    && nonEmpty(value.modelId, 512)
}

function validCreationSettingsEffort(value: unknown, expectedEffort: string): value is PlatformContinuationSettingsV1 {
  return isPlainRecord(value)
    && hasOnlyKeys(value, ['contract', 'schemaVersion', 'reasoningEffort'])
    && value.contract === 'cordisx.platform-creation-settings/v1'
    && value.schemaVersion === 1
    && value.reasoningEffort === expectedEffort
}

export function resolveContinuationService(
  platform: CordisXPlatform,
): PlatformConversationContinuationV1 | undefined {
  const tasks = platform.tasks as unknown as Record<string, unknown>
  const candidate = tasks.continuation
  if (!candidate || typeof candidate !== 'object') return undefined
  const service = candidate as Record<string, unknown>
  if (
    typeof service.preview !== 'function'
    || typeof service.start !== 'function'
    || typeof service.reconcile !== 'function'
  ) {
    return undefined
  }
  return candidate as PlatformConversationContinuationV1
}

function targetHasRawWorkspace(target: RuntimeTarget | undefined): boolean {
  return target !== undefined && Object.hasOwn(target, 'workspace') && target.workspace !== undefined
}

function resolveHistoricalLocalSourceTarget(
  sourceChat: CordisXSessionProjection,
  runtimeTargets: readonly RuntimeTarget[],
): RuntimeTarget | undefined {
  const rawRecord = sourceChat as unknown as Record<string, unknown>
  const rawRuntime = typeof rawRecord.runtimeId === 'string'
    ? rawRecord.runtimeId
    : typeof rawRecord.runtime === 'string'
    ? rawRecord.runtime
    : undefined
  if (rawRuntime === 'codex-ssh') return undefined
  if (runtimeTargets.some(rt => targetHasRawWorkspace(rt) && rt.model.hostId === sourceChat.hostId)) {
    return undefined
  }

  // 1. Active local service/host with a historical modelId no longer in today's model list.
  const sameHostProvider = runtimeTargets.filter(
    rt =>
      !targetHasRawWorkspace(rt)
      && rt.model.hostId === sourceChat.hostId
      && rt.model.ref.providerId === sourceChat.model.providerId,
  )
  if (sameHostProvider.length > 0) {
    const first = sameHostProvider[0]!
    const uniform = sameHostProvider.every(
      rt => rt.runtimeId === first.runtimeId && rt.serviceId === first.serviceId,
    )
    if (uniform) {
      return {
        runtimeId: first.runtimeId,
        runtimeLabel: first.runtimeLabel,
        serviceId: first.serviceId,
        serviceLabel: first.serviceLabel,
        model: {
          ...first.model,
          ref: sourceChat.model,
          label: sourceChat.model.modelId,
        },
      }
    }
  }

  // 2. Local disk raw-transcript session from a retired or offline local provider.
  if (rawRecord.historySource !== 'raw-transcript') return undefined
  const runtimeId = canonicalRuntimeId(rawRuntime)
    ?? (sourceChat.hostId === 'agy-local' || sourceChat.model.providerId === 'agy-local'
      ? 'agy'
      : sourceChat.hostId === 'claude-code-local' || sourceChat.model.providerId === 'claude-code-local'
      ? 'claude-code'
      : sourceChat.hostId === 'acp-aiden' || sourceChat.model.providerId === 'acp-aiden'
      ? 'aiden'
      : 'codex')
  const explicitRuntimeLabel = typeof rawRecord.runtimeLabel === 'string' ? rawRecord.runtimeLabel : undefined
  const runtimeLabel = defaultRuntimeLabel(runtimeId, explicitRuntimeLabel) ?? runtimeId
  return {
    runtimeId,
    runtimeLabel,
    serviceId: sourceChat.model.providerId,
    serviceLabel: sourceChat.model.providerId,
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: sourceChat.hostId,
      ref: sourceChat.model,
      label: sourceChat.model.modelId,
    },
  }
}

/**
 * Verify source and destination share the same Host-issued filesystem locality and working directory.
 * Never infer locality from runtimeId names, opaque hostId scanning, or identical cwd strings:
 * both source and target must bind uniquely to entries in `runtimeTargets` and their Host `workspace` descriptors
 * (with safe local fallback for historical modelIds on active local services and Host-verified local raw transcripts).
 */
export function checkContinuationWorkspaceCompatibility(input: {
  readonly sourceChat: CordisXSessionProjection
  readonly targetModel: CordisXModelDescriptor
  readonly runtimeTargets: readonly RuntimeTarget[]
}): {
  readonly ok: true
  readonly sourceCwd: string
  readonly sourceTarget: RuntimeTarget
  readonly expectedTarget: RuntimeTarget
} | { readonly ok: false; readonly code: string } {
  const { sourceChat, targetModel, runtimeTargets } = input
  if (!sourceChat.cwd || !isAbsoluteCwd(sourceChat.cwd)) {
    return { ok: false, code: 'continuation.workspace-mismatch' }
  }
  const expectedTarget = findTargetForModel(runtimeTargets, targetModel.ref, targetModel.hostId)
  if (!expectedTarget) {
    return { ok: false, code: 'continuation.target-evidence-missing' }
  }
  const sourceTarget = findTargetForModel(runtimeTargets, sourceChat.model, sourceChat.hostId)
    ?? resolveHistoricalLocalSourceTarget(sourceChat, runtimeTargets)
  if (!sourceTarget) {
    return { ok: false, code: 'continuation.source-evidence-missing' }
  }

  const sourceSsh = pairedSshWorkspace(sourceTarget)
  if (targetHasRawWorkspace(sourceTarget) && !sourceSsh) {
    return { ok: false, code: 'continuation.workspace-mismatch' }
  }
  const targetSsh = pairedSshWorkspace(expectedTarget)
  if (targetHasRawWorkspace(expectedTarget) && !targetSsh) {
    return { ok: false, code: 'continuation.workspace-mismatch' }
  }

  const sourceIsRemote = sourceSsh !== undefined
  const targetIsRemote = targetSsh !== undefined
  if (sourceIsRemote !== targetIsRemote) {
    return { ok: false, code: 'continuation.workspace-mismatch' }
  }
  if (sourceSsh && targetSsh) {
    if (
      sourceChat.hostId !== targetModel.hostId
      || sourceTarget.serviceId !== expectedTarget.serviceId
      || sourceTarget.runtimeId !== expectedTarget.runtimeId
      || sourceSsh.cwd !== sourceChat.cwd
      || targetSsh.cwd !== sourceChat.cwd
    ) {
      return { ok: false, code: 'continuation.workspace-mismatch' }
    }
  }
  return { ok: true, sourceCwd: sourceChat.cwd, sourceTarget, expectedTarget }
}

/** Validate Host disclosure strictly against user's source, target, runtime/service, settings, and minimal text categories. */
export function validateContinuationDisclosure(input: {
  readonly disclosure: unknown
  readonly source: CordisXPlatformSessionRef
  readonly target: { readonly providerId: string; readonly modelId: string }
  readonly expectedTarget: RuntimeTarget
  readonly expectedEffort?: string
}):
  | { readonly ok: true; readonly disclosure: PlatformContinuationDisclosureV1 & { readonly mode: 'linked' } }
  | { readonly ok: false; readonly code: string }
{
  const { disclosure, source, target, expectedTarget, expectedEffort } = input
  if (!isPlainRecord(disclosure)) return { ok: false, code: 'continuation.disclosure-mismatch' }
  if (disclosure.contract !== CONTINUATION_DISCLOSURE_CONTRACT_V1) {
    return { ok: false, code: 'continuation.disclosure-mismatch' }
  }
  if (disclosure.mode !== 'linked') return { ok: false, code: 'continuation.disclosure-mismatch' }
  const allowedKeys = expectedEffort
    ? [
      'contract',
      'source',
      'target',
      'destination',
      'logicalConversationId',
      'expectedRevision',
      'mode',
      'historyCategories',
      'omitted',
      'handoff',
      'targetProviderMayReceive',
      'disclosureDigest',
      'settings',
    ]
    : [
      'contract',
      'source',
      'target',
      'destination',
      'logicalConversationId',
      'expectedRevision',
      'mode',
      'historyCategories',
      'omitted',
      'handoff',
      'targetProviderMayReceive',
      'disclosureDigest',
    ]
  if (!hasOnlyKeys(disclosure, allowedKeys)) {
    return { ok: false, code: 'continuation.disclosure-mismatch' }
  }
  if (expectedEffort && !validCreationSettingsEffort(disclosure.settings, expectedEffort)) {
    return { ok: false, code: 'continuation.effort-unsupported' }
  }
  if (
    !validSessionRef(disclosure.source)
    || !validModelRef(disclosure.target)
    || !isPlainRecord(disclosure.destination)
    || !hasOnlyKeys(disclosure.destination, ['runtimeId', 'runtimeLabel', 'serviceId', 'serviceLabel'])
    || !nonEmpty(disclosure.destination.runtimeId, 256)
    || !nonEmpty(disclosure.destination.runtimeLabel, 256)
    || !nonEmpty(disclosure.destination.serviceId, 256)
    || !nonEmpty(disclosure.destination.serviceLabel, 256)
    || !nonEmpty(disclosure.logicalConversationId, 512)
    || typeof disclosure.expectedRevision !== 'number'
    || !Number.isInteger(disclosure.expectedRevision)
    || disclosure.expectedRevision < 0
    || !Array.isArray(disclosure.omitted)
    || new Set(disclosure.omitted).size !== disclosure.omitted.length
    || !disclosure.omitted.every(item => typeof item === 'string' && ALLOWED_OMISSIONS.has(item))
    || disclosure.handoff !== 'none'
    || disclosure.targetProviderMayReceive !== true
    || typeof disclosure.disclosureDigest !== 'string'
    || !SHA256_HEX_PATTERN.test(disclosure.disclosureDigest)
    || !Array.isArray(disclosure.historyCategories)
    || disclosure.historyCategories.length === 0
    || new Set(disclosure.historyCategories).size !== disclosure.historyCategories.length
    || !disclosure.historyCategories.every(cat => typeof cat === 'string' && ALLOWED_HISTORY_CATEGORIES.has(cat))
  ) {
    return { ok: false, code: 'continuation.disclosure-mismatch' }
  }

  if (!same(disclosure.source, source)) return { ok: false, code: 'continuation.disclosure-mismatch' }
  if (disclosure.target.providerId !== target.providerId || disclosure.target.modelId !== target.modelId) {
    return { ok: false, code: 'continuation.disclosure-mismatch' }
  }
  if (
    disclosure.destination.runtimeId !== expectedTarget.runtimeId
    || disclosure.destination.serviceId !== expectedTarget.serviceId
  ) {
    return { ok: false, code: 'continuation.disclosure-mismatch' }
  }
  const disclosedCategories = new Set(disclosure.historyCategories)
  if (!REQUIRED_CONTINUATION_CATEGORIES.every(cat => disclosedCategories.has(cat))) {
    return { ok: false, code: 'continuation.history-scope-mismatch' }
  }
  return {
    ok: true,
    disclosure: disclosure as unknown as PlatformContinuationDisclosureV1 & { readonly mode: 'linked' },
  }
}

export function validateContinuationResult(
  value: unknown,
  expectedOperationId: string,
): ParsedContinuationResult | undefined {
  if (!isPlainRecord(value)) return undefined
  if (value.contract !== CONTINUATION_RESULT_CONTRACT_V1) return undefined
  if (value.operationId !== expectedOperationId) return undefined
  switch (value.state) {
    case 'pending':
      return hasOnlyKeys(value, ['contract', 'state', 'operationId'])
        ? (value as ParsedContinuationResult)
        : undefined
    case 'applied':
      return hasOnlyKeys(value, ['contract', 'state', 'operationId', 'destination', 'settingsStatus'])
          && validSessionRef(value.destination)
          && (value.settingsStatus === undefined
            || value.settingsStatus === 'applied'
            || value.settingsStatus === 'unconfirmed')
        ? (value as ParsedContinuationResult)
        : undefined
    case 'rejected':
      return hasOnlyKeys(value, ['contract', 'state', 'operationId', 'code'])
          && nonEmpty(value.code, 128)
        ? (value as ParsedContinuationResult)
        : undefined
    case 'unknown':
      return hasOnlyKeys(value, ['contract', 'state', 'operationId', 'destination'])
          && (value.destination === undefined || validSessionRef(value.destination))
        ? (value as ParsedContinuationResult)
        : undefined
    default:
      return undefined
  }
}

export function verifyContinuedDestination(
  destination: CordisXSessionProjection,
  expectedDestinationRef: CordisXPlatformSessionRef,
  record: ContinuationRecord,
  runtimeTargets?: readonly RuntimeTarget[],
): boolean {
  if (!same(destination.ref, expectedDestinationRef)) return false
  if (same(destination.ref, record.source)) return false
  if (
    destination.model.providerId !== record.target.providerId
    || destination.model.modelId !== record.target.modelId
  ) {
    return false
  }
  if (destination.hostId !== record.targetHostId) return false
  if (destination.cwd !== record.sourceCwd) return false
  const destRuntimeId = 'runtimeId' in destination && typeof destination.runtimeId === 'string'
    ? destination.runtimeId
    : undefined
  if (destRuntimeId !== undefined && destRuntimeId !== record.destinationRuntimeId) return false
  if (destination.state !== 'active') return false
  if (runtimeTargets && runtimeTargets.length > 0) {
    const destTarget = findTargetForModel(runtimeTargets, destination.model, destination.hostId)
    if (!destTarget) return false
    if (
      destTarget.runtimeId !== record.destinationRuntimeId
      || destTarget.serviceId !== record.destinationServiceId
    ) {
      return false
    }
    const destSsh = pairedSshWorkspace(destTarget)
    if (targetHasRawWorkspace(destTarget) && (!destSsh || destSsh.cwd !== record.sourceCwd)) {
      return false
    }
  }
  return true
}
