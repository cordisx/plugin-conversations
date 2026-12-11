import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import {
  extractModelMatchHint,
  formatDescriptorModelDisplay,
  matchesChannelProvider,
  type ModelMatchHint,
} from './model-display.js'
import { advertisedEfforts, creationEfforts, effortDisplayLabel, modelTargetKey } from './reasoning-effort.js'
import {
  canonicalRuntimeId,
  findTargetForModel,
  isLocalRuntimeTarget,
  pickDefaultTarget,
  resolveSessionRuntime,
  type RuntimeTarget,
} from './runtime-targets.js'
import { key, type Notebook } from './session.js'
import {
  type AppliedEffortRecord,
  clearCreatedSessionTarget,
  currentTarget,
  isHydratingSessionModel,
  isSameAsSessionTarget,
  lookupCreatedSessionTarget,
  planTarget,
  readNativeReasoningEffort,
  reconcileSelectionOnChatRead,
  resolveAppliedReasoningEffort,
  resolveEffectiveSessionTarget,
  sanitizePersistedTargetSelection,
  type TargetSelection,
} from './target-selection.js'

export type PendingTargetInfo = {
  readonly kind: 'continuation' | 'configure'
  readonly runtimeLabel?: string
  readonly serviceLabel?: string
  readonly modelLabel: string
  readonly effortLabel?: string
}

export function resolvePendingTargetInfo(input: {
  readonly chat?: CordisXSessionProjection
  readonly selection?: TargetSelection
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly canControl: boolean
  readonly appliedEffort?: string
  readonly t: Copy
}): PendingTargetInfo | undefined {
  const { chat, selection, models, runtimeTargets, canControl, appliedEffort, t } = input
  if (!chat || !selection || isHydratingSessionModel(chat.model.modelId)) return undefined
  const plan = planTarget(chat, selection, models, canControl, appliedEffort)
  if (plan.kind !== 'continuation' && plan.kind !== 'configure') return undefined
  const matched = findTargetForModel(runtimeTargets, plan.model.ref, plan.model.hostId)
  const sameModel = plan.model.ref.providerId === chat.model.providerId
    && plan.model.ref.modelId === chat.model.modelId
    && plan.model.hostId === chat.hostId
  const effortLabel = plan.effort
    ? effortDisplayLabel(plan.effort, t)
    : (plan.kind === 'configure' && sameModel && appliedEffort ? t('provider.default') : undefined)
  return {
    kind: plan.kind,
    ...(matched?.runtimeLabel ? { runtimeLabel: matched.runtimeLabel } : {}),
    ...(matched?.serviceLabel ? { serviceLabel: matched.serviceLabel } : {}),
    modelLabel: plan.model.label,
    ...(effortLabel ? { effortLabel } : {}),
  }
}

export function persistChatTargetState(input: {
  readonly book?: Notebook
  readonly chat?: CordisXSessionProjection
  readonly appliedEffort?: string
  readonly nextSelection?: TargetSelection
  readonly nextEfforts: Readonly<Record<string, string>>
}) {
  const { book, chat, appliedEffort, nextSelection, nextEfforts } = input
  if (!book) return
  const sameAsCurrent = !!chat && !!nextSelection && isSameAsSessionTarget(nextSelection, chat, appliedEffort)
  void book.change(d => {
    if (!nextSelection || sameAsCurrent || !nextSelection.providerId || !nextSelection.modelId) {
      delete d.pendingTarget
    } else {
      d.pendingTarget = {
        providerId: nextSelection.providerId,
        modelId: nextSelection.modelId,
        ...(nextSelection.hostId ? { hostId: nextSelection.hostId } : {}),
        ...(nextSelection.effort ? { effort: nextSelection.effort } : {}),
      }
    }
    const entries = Object.entries(nextEfforts).slice(-64)
    if (entries.length > 0) d.targetEfforts = Object.fromEntries(entries)
    else delete d.targetEfforts
  }).catch(() => {
    /* Preserve in-memory target selection if a background revision save races. */
  })
}

function omitEffortKey(
  targetEfforts: Record<string, string>,
  target: { readonly hostId?: string; readonly providerId: string; readonly modelId: string },
): Record<string, string> {
  const targetKey = modelTargetKey(target)
  if (!(targetKey in targetEfforts)) return targetEfforts
  return Object.fromEntries(Object.entries(targetEfforts).filter(([k]) => k !== targetKey))
}

type FallbackMatchCandidate = {
  readonly model: CordisXModelDescriptor
  readonly serviceId?: string
  readonly hint: ModelMatchHint
  readonly matchKeys: ReadonlySet<string>
}

function buildFallbackCandidate(
  model: CordisXModelDescriptor,
  serviceId?: string,
): FallbackMatchCandidate {
  const hint = extractModelMatchHint({ modelId: model.ref.modelId, providerId: model.ref.providerId })
  const display = formatDescriptorModelDisplay(model)
  const keys = new Set<string>()
  for (const candidate of [hint.modelLeaf, display.modelName, model.label]) {
    const normalized = candidate?.trim().toLowerCase()
    if (normalized) keys.add(normalized)
  }
  return { model, ...(serviceId ? { serviceId } : {}), hint, matchKeys: keys }
}

function matchesExactProviderHint(
  candidate: FallbackMatchCandidate,
  providerHints: readonly string[],
): boolean {
  if (providerHints.length === 0) return false
  const ids = [candidate.model.ref.providerId, candidate.serviceId]
    .map(value => value?.trim().toLowerCase())
    .filter((value): value is string => Boolean(value))
  return ids.some(id => providerHints.includes(id))
}

function matchesChannelHint(candidate: FallbackMatchCandidate, channel: string | undefined): boolean {
  if (!channel) return false
  return matchesChannelProvider(channel, candidate.model.ref.providerId)
    || matchesChannelProvider(channel, candidate.serviceId)
}

function pickBestMatchedCandidate(
  matches: readonly FallbackMatchCandidate[],
  sessionHint: ModelMatchHint,
): CordisXModelDescriptor | undefined {
  if (matches.length === 0) return undefined
  if (matches.length === 1) return matches[0]!.model
  const sessionAccounts = [sessionHint.account, sessionHint.rawAccount]
    .map(value => value?.trim().toLowerCase())
    .filter((value): value is string => Boolean(value))
  if (sessionAccounts.length > 0) {
    const sameAccount = matches.filter(candidate => {
      const candidateAccounts = [candidate.hint.account, candidate.hint.rawAccount]
        .map(value => value?.trim().toLowerCase())
        .filter((value): value is string => Boolean(value))
      return candidateAccounts.some(account => sessionAccounts.includes(account))
    })
    if (sameAccount.length > 0) {
      return sameAccount.find(c => c.model.isDefault)?.model ?? sameAccount[0]!.model
    }
  }
  return matches.find(c => c.model.isDefault)?.model ?? matches[0]!.model
}

function matchFallbackModelByName(
  candidates: readonly FallbackMatchCandidate[],
  sessionHint: ModelMatchHint,
  sessionProviderId: string,
): CordisXModelDescriptor | undefined {
  const primaryLeaf = sessionHint.modelLeaf.trim().toLowerCase()
  if (!primaryLeaf || candidates.length === 0) return undefined
  const trailingLeaf = primaryLeaf.includes('/') ? primaryLeaf.split('/').at(-1)?.trim() : undefined
  const leafTiers = trailingLeaf && trailingLeaf !== primaryLeaf ? [primaryLeaf, trailingLeaf] : [primaryLeaf]
  const exactProviderHints = [
    ...new Set(
      [sessionHint.providerHint, sessionProviderId]
        .map(value => value?.trim().toLowerCase())
        .filter((value): value is string => Boolean(value)),
    ),
  ]

  for (const leaf of leafTiers) {
    const leafMatches = candidates.filter(candidate => candidate.matchKeys.has(leaf))
    if (leafMatches.length === 0) continue

    const exactProviderMatches = leafMatches.filter(candidate =>
      matchesExactProviderHint(candidate, exactProviderHints)
    )
    if (exactProviderMatches.length > 0) {
      return pickBestMatchedCandidate(exactProviderMatches, sessionHint)
    }

    const channelMatches = leafMatches.filter(candidate => matchesChannelHint(candidate, sessionHint.channel))
    if (channelMatches.length > 0) {
      return pickBestMatchedCandidate(channelMatches, sessionHint)
    }

    return pickBestMatchedCandidate(leafMatches, sessionHint)
  }
  return undefined
}

export function resolveDefaultExternalTarget(input: {
  readonly chat?: CordisXSessionProjection
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets?: readonly RuntimeTarget[]
}): TargetSelection | undefined {
  const { chat, models, runtimeTargets = [] } = input
  if (!chat || models.length === 0) return undefined
  const rawModelId = typeof chat.model.modelId === 'string' ? chat.model.modelId.trim() : ''
  if (!rawModelId || rawModelId.toLowerCase() === 'unknown') return undefined
  const hasExactInPlaceModel = models.some(
    m =>
      m.hostId === chat.hostId
      && m.ref.providerId === chat.model.providerId
      && m.ref.modelId === chat.model.modelId,
  )
  if (hasExactInPlaceModel) return undefined
  const isRawTranscript = (chat as { readonly historySource?: unknown }).historySource === 'raw-transcript'
  if (!isRawTranscript && runtimeTargets.length === 0) return undefined
  if (runtimeTargets.some(rt => !isLocalRuntimeTarget(rt) && rt.model.hostId === chat.hostId)) return undefined

  const localTargets = runtimeTargets.filter(isLocalRuntimeTarget)
  const sessionRuntime = resolveSessionRuntime(runtimeTargets, chat)
  const sameRuntimeLocalTargets = sessionRuntime
    ? localTargets.filter(rt => canonicalRuntimeId(rt.runtimeId) === sessionRuntime.runtimeId)
    : []
  const preferredTargets = sameRuntimeLocalTargets.length > 0 ? sameRuntimeLocalTargets : localTargets

  const sessionHint = extractModelMatchHint({ modelId: rawModelId, providerId: chat.model.providerId })
  const matchedByName = preferredTargets.length > 0
    ? matchFallbackModelByName(
      preferredTargets.map(rt => buildFallbackCandidate(rt.model, rt.serviceId)),
      sessionHint,
      chat.model.providerId,
    )
    : matchFallbackModelByName(
      models.map(model => buildFallbackCandidate(model)),
      sessionHint,
      chat.model.providerId,
    )

  const sameServiceDefault = pickDefaultTarget(
    localTargets.filter(
      rt => rt.model.hostId === chat.hostId && rt.model.ref.providerId === chat.model.providerId,
    ),
  )?.model
  const fallbackModel = matchedByName
    ?? sameServiceDefault
    ?? pickDefaultTarget(preferredTargets)?.model
    ?? pickDefaultTarget(localTargets)?.model
    ?? models.find(m => m.isDefault)
    ?? models[0]
  if (!fallbackModel) return undefined

  const nativeEffort = readNativeReasoningEffort(chat)
  const sameConnection = fallbackModel.hostId === chat.hostId
    && fallbackModel.ref.providerId === chat.ref.providerId
  const supportedEfforts = sameConnection && fallbackModel.features?.includes('configure-idle-model/v1')
    ? advertisedEfforts(fallbackModel)
    : creationEfforts(fallbackModel)
  const preservedEffort = nativeEffort && supportedEfforts.includes(nativeEffort) ? nativeEffort : undefined

  return {
    providerId: fallbackModel.ref.providerId,
    modelId: fallbackModel.ref.modelId,
    hostId: fallbackModel.hostId,
    ...(preservedEffort ? { effort: preservedEffort } : {}),
  }
}

export function useChatTargetState(input: {
  readonly book?: Notebook
  readonly chat?: CordisXSessionProjection
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly canControl: boolean
  readonly initialTarget?: TargetSelection
}) {
  const { book, chat, models, runtimeTargets = [], canControl, initialTarget } = input
  const [selection, setSelection] = useState<TargetSelection>()
  const [targetEfforts, setTargetEfforts] = useState<Record<string, string>>({})
  const [confirmedApplied, setConfirmedApplied] = useState<AppliedEffortRecord>()
  const selectionRef = useRef<TargetSelection | undefined>(undefined)
  const targetEffortsRef = useRef<Record<string, string>>(targetEfforts)
  const confirmedAppliedRef = useRef<AppliedEffortRecord | undefined>(undefined)
  const nativeEffortObservedRef = useRef(false)
  const restoredPendingTargetRef = useRef(false)
  selectionRef.current = selection
  targetEffortsRef.current = targetEfforts
  confirmedAppliedRef.current = confirmedApplied

  const createdTarget = initialTarget ?? lookupCreatedSessionTarget({ bookId: book?.id, chat })
  const createdTargetEffortFallback = (() => {
    if (!chat || !createdTarget?.effort || confirmedApplied || nativeEffortObservedRef.current) return undefined
    const sameConnection = createdTarget.providerId === chat.model.providerId
      && (!createdTarget.hostId || createdTarget.hostId === chat.hostId)
    if (!sameConnection) return undefined
    if (!isHydratingSessionModel(chat.model.modelId) && chat.model.modelId !== createdTarget.modelId) {
      return undefined
    }
    return {
      hostId: chat.hostId,
      providerId: chat.model.providerId,
      modelId: chat.model.modelId,
      effort: createdTarget.effort,
    } satisfies AppliedEffortRecord
  })()

  const effectiveAppliedEffort = resolveAppliedReasoningEffort({
    chat,
    confirmedApplied: confirmedApplied ?? createdTargetEffortFallback,
    nativeEffortObserved: nativeEffortObservedRef.current,
  })

  useEffect(() => {
    if (restoredPendingTargetRef.current || !book || !chat || models.length === 0) return
    if (isHydratingSessionModel(chat.model.modelId)) return
    restoredPendingTargetRef.current = true
    if (selectionRef.current !== undefined) return
    const restored = sanitizePersistedTargetSelection({
      persisted: book.data.pendingTarget,
      chat,
      models,
      canControl,
      appliedEffort: effectiveAppliedEffort,
    })
    if (restored) {
      selectionRef.current = restored
      setSelection(restored)
    }
  }, [book, chat, models, canControl, effectiveAppliedEffort])

  const loadFromBook = (opened: Notebook) => {
    if (opened.data.targetEfforts) {
      const next = { ...opened.data.targetEfforts }
      targetEffortsRef.current = next
      setTargetEfforts(next)
    }
  }

  const observeRead = (accepted: CordisXSessionProjection) => {
    const nativeEffort = readNativeReasoningEffort(accepted)
    if (nativeEffort !== undefined) nativeEffortObservedRef.current = true
    const matchedCreated = initialTarget ?? lookupCreatedSessionTarget({ bookId: book?.id, chat: accepted })
    const hydrating = isHydratingSessionModel(accepted.model.modelId)
    if (!hydrating && matchedCreated) {
      const sameModel = matchedCreated.providerId === accepted.model.providerId
        && matchedCreated.modelId === accepted.model.modelId
        && (!matchedCreated.hostId || matchedCreated.hostId === accepted.hostId)
      if (!sameModel) {
        clearCreatedSessionTarget({ sessionKey: key(accepted.ref), bookId: book?.id })
      } else if (
        matchedCreated.effort && nativeEffort === undefined && !nativeEffortObservedRef.current
        && !confirmedAppliedRef.current
      ) {
        const seeded: AppliedEffortRecord = {
          hostId: accepted.hostId,
          providerId: accepted.model.providerId,
          modelId: accepted.model.modelId,
          effort: matchedCreated.effort,
        }
        confirmedAppliedRef.current = seeded
        setConfirmedApplied(seeded)
      }
    }
    const currentConfirmed = confirmedAppliedRef.current
    const keepConfirmed = !!currentConfirmed
      && nativeEffort === undefined
      && !nativeEffortObservedRef.current
      && currentConfirmed.hostId === accepted.hostId
      && currentConfirmed.providerId === accepted.model.providerId
      && (hydrating || currentConfirmed.modelId === accepted.model.modelId)
    const nextConfirmed = keepConfirmed ? currentConfirmed : undefined
    if (!keepConfirmed && currentConfirmed) {
      confirmedAppliedRef.current = undefined
      setConfirmedApplied(undefined)
    }
    const nextApplied = resolveAppliedReasoningEffort({
      chat: accepted,
      confirmedApplied: nextConfirmed,
      nativeEffortObserved: nativeEffortObservedRef.current,
    })
    const nextSelection = reconcileSelectionOnChatRead({
      currentSelection: selectionRef.current,
      nextChat: accepted,
      appliedEffort: nextApplied,
    })
    if (nextSelection !== selectionRef.current) {
      selectionRef.current = nextSelection
      setSelection(nextSelection)
    }
  }

  const resolveLatestForSend = (freshChat: CordisXSessionProjection) => {
    const latestAppliedEffort = resolveAppliedReasoningEffort({
      chat: freshChat,
      confirmedApplied: confirmedAppliedRef.current,
      nativeEffortObserved: nativeEffortObservedRef.current,
    })
    const externalFallback = isHydratingSessionModel(freshChat.model.modelId)
      ? undefined
      : resolveDefaultExternalTarget({ chat: freshChat, models, runtimeTargets })
    return {
      latestAppliedEffort,
      activeChoice: selectionRef.current
        ?? externalFallback
        ?? currentTarget(freshChat, latestAppliedEffort),
    }
  }

  const handleSelectionChange = (next: TargetSelection, effortEdited = false) => {
    const matchesApplied = !!chat && isSameAsSessionTarget(next, chat, effectiveAppliedEffort)
    const storedSelection = matchesApplied ? undefined : next
    selectionRef.current = storedSelection
    setSelection(storedSelection)
    let nextEfforts = targetEffortsRef.current
    if (effortEdited && next.providerId && next.modelId) {
      const targetKey = modelTargetKey({
        hostId: next.hostId,
        providerId: next.providerId,
        modelId: next.modelId,
      })
      nextEfforts = { ...targetEffortsRef.current }
      if (!matchesApplied && next.effort) nextEfforts[targetKey] = next.effort
      else delete nextEfforts[targetKey]
      targetEffortsRef.current = nextEfforts
      setTargetEfforts(nextEfforts)
    }
    persistChatTargetState({
      book,
      chat,
      appliedEffort: effectiveAppliedEffort,
      nextSelection: storedSelection,
      nextEfforts,
    })
  }

  const resetPendingSelection = () => {
    if (!chat) return
    const nextEfforts = omitEffortKey(targetEffortsRef.current, {
      hostId: chat.hostId,
      providerId: chat.model.providerId,
      modelId: chat.model.modelId,
    })
    if (nextEfforts !== targetEffortsRef.current) {
      targetEffortsRef.current = nextEfforts
      setTargetEfforts(nextEfforts)
    }
    selectionRef.current = undefined
    setSelection(undefined)
    persistChatTargetState({
      book,
      chat,
      appliedEffort: effectiveAppliedEffort,
      nextSelection: undefined,
      nextEfforts,
    })
  }

  const clearPendingAfterContinuation = () => {
    selectionRef.current = undefined
    setSelection(undefined)
    persistChatTargetState({
      book,
      chat,
      appliedEffort: effectiveAppliedEffort,
      nextSelection: undefined,
      nextEfforts: targetEffortsRef.current,
    })
  }

  const recordConfirmedIdleChange = (
    model: Pick<CordisXModelDescriptor, 'hostId' | 'ref'>,
    effort: string | undefined,
    freshChat: CordisXSessionProjection,
  ) => {
    const nextConfirmed: AppliedEffortRecord = {
      hostId: model.hostId,
      providerId: model.ref.providerId,
      modelId: model.ref.modelId,
      ...(effort ? { effort } : {}),
    }
    confirmedAppliedRef.current = nextConfirmed
    setConfirmedApplied(nextConfirmed)
    selectionRef.current = undefined
    setSelection(undefined)
    const nextEfforts = omitEffortKey(targetEffortsRef.current, {
      hostId: model.hostId,
      providerId: model.ref.providerId,
      modelId: model.ref.modelId,
    })
    if (nextEfforts !== targetEffortsRef.current) {
      targetEffortsRef.current = nextEfforts
      setTargetEfforts(nextEfforts)
    }
    persistChatTargetState({
      book,
      chat: freshChat,
      appliedEffort: effort || undefined,
      nextSelection: undefined,
      nextEfforts,
    })
  }

  const preservedSessionTarget = resolveEffectiveSessionTarget({
    chat,
    createdTarget,
    appliedEffort: effectiveAppliedEffort,
  })
  const defaultExternalTarget = selection || (createdTarget && (!chat || isHydratingSessionModel(chat.model.modelId)))
    ? undefined
    : resolveDefaultExternalTarget({ chat, models, runtimeTargets })

  return {
    activeSelection: selection ?? defaultExternalTarget ?? preservedSessionTarget,
    effectiveAppliedEffort,
    targetEfforts,
    loadFromBook,
    observeRead,
    resolveLatestForSend,
    handleSelectionChange,
    resetPendingSelection,
    clearPendingAfterContinuation,
    recordConfirmedIdleChange,
  }
}

/**
 * Redundant inline "next send applies settings" banners above the composer are suppressed per
 * CordisX UI guardrails; the composer model pill itself communicates the active/selected model.
 */
export function PendingTargetBar(_props: {
  readonly t: Copy
  readonly info: PendingTargetInfo
  readonly busy: boolean
  readonly onReset: () => void
}) {
  return null
}
