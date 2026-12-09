import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'

const sessionTargetKey = (ref: Pick<CordisXSessionProjection['ref'], 'providerId' | 'remoteSessionId'>) =>
  JSON.stringify([ref.providerId, ref.remoteSessionId])

/** Narrow structural projection for Host builds that report native session reasoning effort. */
export type SessionWithReasoningEffort = Pick<CordisXSessionProjection, 'ref' | 'model' | 'hostId'> & {
  readonly reasoningEffort?: unknown
}

/** Applied reasoning effort confirmed for one specific session connection + model. */
export type AppliedEffortRecord = {
  readonly hostId: string
  readonly providerId: string
  readonly modelId: string
  readonly effort?: string
}

/** A choice is local UI state until the user submits a message. */
export type TargetSelection = {
  providerId: string
  modelId: string
  hostId?: string
  effort?: string
}

export type TargetPlan =
  | { kind: 'unchanged' }
  | { kind: 'configure'; model: CordisXModelDescriptor; effort?: string }
  | { kind: 'continuation'; model: CordisXModelDescriptor; effort?: string }
  | { kind: 'unavailable' }

const CREATED_TARGET_TTL_MS = 10 * 60 * 1000
const CREATED_TARGET_MAX_ENTRIES = 64

type CreatedSessionTargetEntry = {
  readonly target: TargetSelection
  readonly createdAt: number
}

const createdSessionTargetsBySessionKey = new Map<string, CreatedSessionTargetEntry>()
const createdSessionTargetsByBookId = new Map<string, CreatedSessionTargetEntry>()

function pruneCreatedTargets(now: number) {
  for (const [k, entry] of createdSessionTargetsBySessionKey) {
    if (now - entry.createdAt > CREATED_TARGET_TTL_MS) createdSessionTargetsBySessionKey.delete(k)
  }
  for (const [k, entry] of createdSessionTargetsByBookId) {
    if (now - entry.createdAt > CREATED_TARGET_TTL_MS) createdSessionTargetsByBookId.delete(k)
  }
  while (createdSessionTargetsBySessionKey.size > CREATED_TARGET_MAX_ENTRIES) {
    const oldest = createdSessionTargetsBySessionKey.keys().next().value
    if (oldest === undefined) break
    createdSessionTargetsBySessionKey.delete(oldest)
  }
  while (createdSessionTargetsByBookId.size > CREATED_TARGET_MAX_ENTRIES) {
    const oldest = createdSessionTargetsByBookId.keys().next().value
    if (oldest === undefined) break
    createdSessionTargetsByBookId.delete(oldest)
  }
}

/** Whether a session model ID is absent or still hydrating (`'unknown'`). */
export function isHydratingSessionModel(modelId?: string): boolean {
  if (typeof modelId !== 'string') return true
  const trimmed = modelId.trim()
  return trimmed.length === 0 || trimmed.toLowerCase() === 'unknown'
}

/**
 * Record the exact `{ providerId, modelId, hostId, effort }` chosen when creating a new session,
 * so `ChatPane` / `useChatTargetState` preserves it while initial `tasks.read` is pending or hydrating.
 */
export function registerCreatedSessionTarget(input: {
  readonly sessionKey: string
  readonly bookId?: string
  readonly target: TargetSelection
  readonly now?: number
}): void {
  const { sessionKey, bookId, target, now = Date.now() } = input
  if (!sessionKey || !target.providerId || isHydratingSessionModel(target.modelId)) return
  pruneCreatedTargets(now)
  const normalized: TargetSelection = {
    providerId: target.providerId,
    modelId: target.modelId,
    ...(target.hostId ? { hostId: target.hostId } : {}),
    ...(target.effort ? { effort: target.effort } : {}),
  }
  const entry: CreatedSessionTargetEntry = { target: normalized, createdAt: now }
  createdSessionTargetsBySessionKey.set(sessionKey, entry)
  if (bookId) createdSessionTargetsByBookId.set(bookId, entry)
}

/** Look up the preserved creation target for a newly created session by `chat.ref` or `book.id`. */
export function lookupCreatedSessionTarget(input: {
  readonly sessionKey?: string
  readonly bookId?: string
  readonly chat?: Pick<CordisXSessionProjection, 'ref' | 'model' | 'hostId'>
  readonly now?: number
}): TargetSelection | undefined {
  const { sessionKey, bookId, chat, now = Date.now() } = input
  const resolvedSessionKey = sessionKey ?? (chat ? sessionTargetKey(chat.ref) : undefined)
  const entry = (resolvedSessionKey ? createdSessionTargetsBySessionKey.get(resolvedSessionKey) : undefined)
    ?? (bookId ? createdSessionTargetsByBookId.get(bookId) : undefined)
  if (!entry) return undefined
  if (now - entry.createdAt > CREATED_TARGET_TTL_MS) {
    if (resolvedSessionKey) createdSessionTargetsBySessionKey.delete(resolvedSessionKey)
    if (bookId) createdSessionTargetsByBookId.delete(bookId)
    return undefined
  }
  if (chat) {
    const providerMatches = entry.target.providerId === chat.ref.providerId
      || entry.target.providerId === chat.model.providerId
    const hostMatches = !entry.target.hostId || entry.target.hostId === chat.hostId
    if (!providerMatches || !hostMatches) return undefined
  }
  return entry.target
}

/** Clear a created-session target record once the Host reports a different concrete model or on explicit reset. */
export function clearCreatedSessionTarget(input: {
  readonly sessionKey?: string
  readonly bookId?: string
}): void {
  if (input.sessionKey) createdSessionTargetsBySessionKey.delete(input.sessionKey)
  if (input.bookId) createdSessionTargetsByBookId.delete(input.bookId)
}

/** Reset module-level created-session target registry in unit tests. */
export function resetCreatedSessionTargetsForTests(): void {
  createdSessionTargetsBySessionKey.clear()
  createdSessionTargetsByBookId.clear()
}

/**
 * Resolve the effective displayed target for a session, preserving `createdTarget` when `chat`
 * has not yet loaded or reports a hydrating `modelId === 'unknown'`.
 */
export function resolveEffectiveSessionTarget(input: {
  readonly chat?: SessionWithReasoningEffort
  readonly createdTarget?: TargetSelection
  readonly appliedEffort?: string
}): TargetSelection | undefined {
  const { chat, createdTarget, appliedEffort } = input
  if (!chat) return createdTarget
  if (isHydratingSessionModel(chat.model.modelId) && createdTarget) {
    const providerMatches = createdTarget.providerId === chat.ref.providerId
      || createdTarget.providerId === chat.model.providerId
    const hostMatches = !createdTarget.hostId || createdTarget.hostId === chat.hostId
    if (providerMatches && hostMatches) {
      const effectiveEffort = readNativeReasoningEffort(chat) ?? appliedEffort ?? createdTarget.effort
      return {
        providerId: createdTarget.providerId,
        modelId: createdTarget.modelId,
        hostId: createdTarget.hostId ?? chat.hostId,
        ...(effectiveEffort ? { effort: effectiveEffort } : {}),
      }
    }
  }
  return currentTarget(chat, appliedEffort)
}

/**
 * Safely extract Host-reported native reasoning effort from a session projection.
 * Returns `undefined` when absent, empty, or invalid; never fabricates a value.
 */
export function readNativeReasoningEffort(chat?: SessionWithReasoningEffort): string | undefined {
  if (!chat || !('reasoningEffort' in chat) || typeof chat.reasoningEffort !== 'string') return undefined
  const value = chat.reasoningEffort
  return value.length <= 32 && value === value.trim() && /^[a-z][a-z0-9-]*$/u.test(value) ? value : undefined
}

/**
 * Resolve the currently applied reasoning effort for a session + model:
 * - Native Host readback (`chat.reasoningEffort`) always takes highest priority.
 * - If this Host has reported native effort and later omits it, treat as unset (never mask with stale local state).
 * - Only fall back to a same-session/same-model `confirmedApplied` record on Hosts that omit `chat.reasoningEffort`.
 * - Never fabricate an effort when neither native readback nor confirmed mutation exists.
 */
export function resolveAppliedReasoningEffort(input: {
  readonly chat?: SessionWithReasoningEffort
  readonly confirmedApplied?: AppliedEffortRecord
  readonly nativeEffortObserved?: boolean
}): string | undefined {
  const { chat, confirmedApplied, nativeEffortObserved = false } = input
  if (!chat) return undefined
  const nativeEffort = readNativeReasoningEffort(chat)
  if (nativeEffort !== undefined) return nativeEffort
  if (nativeEffortObserved) return undefined
  if (
    confirmedApplied
    && confirmedApplied.hostId === chat.hostId
    && confirmedApplied.providerId === chat.model.providerId
    && confirmedApplied.modelId === chat.model.modelId
  ) {
    return confirmedApplied.effort
  }
  return undefined
}

export function isSameAsSessionTarget(
  selection: TargetSelection,
  chat: Pick<CordisXSessionProjection, 'model' | 'hostId'>,
  appliedEffort?: string,
): boolean {
  return selection.providerId === chat.model.providerId
    && selection.modelId === chat.model.modelId
    && selection.hostId === chat.hostId
    && (selection.effort ?? '') === (appliedEffort ?? '')
}

export function currentTarget(chat: SessionWithReasoningEffort, appliedEffort?: string): TargetSelection {
  const effectiveEffort = readNativeReasoningEffort(chat) ?? appliedEffort
  return {
    providerId: chat.model.providerId,
    modelId: chat.model.modelId,
    hostId: chat.hostId,
    ...(effectiveEffort ? { effort: effectiveEffort } : {}),
  }
}

/**
 * Reconcile any unsent user selection against a fresh Host session read.
 * Never overwrites a user's unsent different target or unsent different reasoning effort;
 * only releases the override when the native session now matches the user's choice.
 */
export function reconcileSelectionOnChatRead(input: {
  readonly currentSelection?: TargetSelection
  readonly nextChat: SessionWithReasoningEffort
  readonly appliedEffort?: string
}): TargetSelection | undefined {
  const { currentSelection, nextChat, appliedEffort } = input
  if (!currentSelection) return undefined
  const effectiveApplied = readNativeReasoningEffort(nextChat) ?? appliedEffort
  return isSameAsSessionTarget(currentSelection, nextChat, effectiveApplied) ? undefined : currentSelection
}

/** Validate and restore a persisted pending target against the current live Host model catalog and native effort. */
export function sanitizePersistedTargetSelection(input: {
  readonly persisted?: TargetSelection
  readonly chat: Pick<CordisXSessionProjection, 'ref' | 'model' | 'hostId' | 'state'> & {
    readonly reasoningEffort?: unknown
  }
  readonly models: readonly CordisXModelDescriptor[]
  readonly canControl: boolean
  readonly appliedEffort?: string
}): TargetSelection | undefined {
  const { persisted, chat, models, canControl, appliedEffort } = input
  if (!persisted?.providerId || !persisted.modelId || !persisted.hostId) return undefined
  const matches = models.filter(model =>
    model.ref.providerId === persisted.providerId
    && model.ref.modelId === persisted.modelId
    && model.hostId === persisted.hostId
  )
  if (matches.length !== 1) return undefined
  const model = matches[0]!
  const sameConnection = model.ref.providerId === chat.ref.providerId && model.hostId === chat.hostId
  const sameModel = sameConnection && model.ref.modelId === chat.model.modelId
  const supportsIdle = canControl && (model.features?.includes('configure-idle-model/v1') ?? false)
  const effectiveApplied = readNativeReasoningEffort(chat) ?? appliedEffort

  if (sameModel) {
    if (persisted.effort) {
      if (!supportsIdle || !(model.features?.includes(`reasoning-effort/${persisted.effort}`) ?? false)) {
        return undefined
      }
      if (persisted.effort === effectiveApplied) return undefined
      return {
        providerId: model.ref.providerId,
        modelId: model.ref.modelId,
        hostId: model.hostId,
        effort: persisted.effort,
      }
    }
    if (!effectiveApplied || !supportsIdle) return undefined
    return {
      providerId: model.ref.providerId,
      modelId: model.ref.modelId,
      hostId: model.hostId,
    }
  }

  const effortSupported = !!persisted.effort
    && (model.features?.includes(`reasoning-effort/${persisted.effort}`) ?? false)
    && (sameConnection ? supportsIdle : (model.features?.includes('creation-settings/v1') ?? false))
  const validEffort = effortSupported ? persisted.effort : undefined
  return {
    providerId: model.ref.providerId,
    modelId: model.ref.modelId,
    hostId: model.hostId,
    ...(validEffort ? { effort: validEffort } : {}),
  }
}

/** Never derive a runtime from an opaque host or provider identifier. */
export function planTarget(
  chat: SessionWithReasoningEffort,
  selection: TargetSelection,
  models: readonly CordisXModelDescriptor[],
  canControl: boolean,
  appliedEffort?: string,
): TargetPlan {
  if (!selection.providerId || !selection.modelId || !selection.hostId) return { kind: 'unavailable' }
  const effectiveApplied = readNativeReasoningEffort(chat) ?? appliedEffort
  const sameConnection = selection.providerId === chat.ref.providerId && selection.hostId === chat.hostId
  const sameModel = sameConnection && selection.modelId === chat.model.modelId
  if (sameModel && (selection.effort ?? '') === (effectiveApplied ?? '')) return { kind: 'unchanged' }
  const matches = models.filter(model =>
    model.ref.providerId === selection.providerId && model.ref.modelId === selection.modelId
    && model.hostId === selection.hostId
  )
  if (matches.length !== 1) return { kind: 'unavailable' }
  const model = matches[0]!
  if (selection.effort && !model.features?.includes(`reasoning-effort/${selection.effort}`)) {
    return { kind: 'unavailable' }
  }
  const effort = selection.effort ? { effort: selection.effort } : {}
  if (sameConnection) {
    if (canControl && model.features?.includes('configure-idle-model/v1')) {
      return { kind: 'configure', model, ...effort }
    }
    if (sameModel) return { kind: 'unavailable' }
  }
  if (selection.effort && !model.features?.includes('creation-settings/v1')) {
    return { kind: 'unavailable' }
  }
  return { kind: 'continuation', model, ...effort }
}
