import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { effortDisplayLabel, modelTargetKey } from './reasoning-effort.js'
import { findTargetForModel, isLocalRuntimeTarget, pickDefaultTarget, type RuntimeTarget } from './runtime-targets.js'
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
  const sameServiceDefault = pickDefaultTarget(
    localTargets.filter(
      rt => rt.model.hostId === chat.hostId && rt.model.ref.providerId === chat.model.providerId,
    ),
  )?.model
  const fallbackModel = sameServiceDefault
    ?? pickDefaultTarget(localTargets)?.model
    ?? models.find(m => m.isDefault)
    ?? models[0]
  if (!fallbackModel) return undefined
  return {
    providerId: fallbackModel.ref.providerId,
    modelId: fallbackModel.ref.modelId,
    hostId: fallbackModel.hostId,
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
