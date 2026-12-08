import type { CordisXModelDescriptor, CordisXSessionProjection } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { Copy } from './locales.js'
import { effortDisplayLabel, modelTargetKey } from './reasoning-effort.js'
import { findTargetForModel, isLocalRuntimeTarget, pickDefaultTarget, type RuntimeTarget } from './runtime-targets.js'
import type { Notebook } from './session.js'
import {
  type AppliedEffortRecord,
  currentTarget,
  isSameAsSessionTarget,
  planTarget,
  readNativeReasoningEffort,
  reconcileSelectionOnChatRead,
  resolveAppliedReasoningEffort,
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
  if (!chat || !selection) return undefined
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
}) {
  const { book, chat, models, runtimeTargets = [], canControl } = input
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

  const effectiveAppliedEffort = resolveAppliedReasoningEffort({
    chat,
    confirmedApplied,
    nativeEffortObserved: nativeEffortObservedRef.current,
  })

  useEffect(() => {
    if (restoredPendingTargetRef.current || !book || !chat || models.length === 0) return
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
    const currentConfirmed = confirmedAppliedRef.current
    const keepConfirmed = !!currentConfirmed
      && nativeEffort === undefined
      && !nativeEffortObservedRef.current
      && currentConfirmed.hostId === accepted.hostId
      && currentConfirmed.providerId === accepted.model.providerId
      && currentConfirmed.modelId === accepted.model.modelId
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
    return {
      latestAppliedEffort,
      activeChoice: selectionRef.current
        ?? resolveDefaultExternalTarget({ chat: freshChat, models, runtimeTargets })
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

  const defaultExternalTarget = selection
    ? undefined
    : resolveDefaultExternalTarget({ chat, models, runtimeTargets })

  return {
    activeSelection: selection ?? defaultExternalTarget
      ?? (chat ? currentTarget(chat, effectiveAppliedEffort) : undefined),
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

export function PendingTargetBar({
  t,
  info,
  busy,
  onReset,
}: {
  readonly t: Copy
  readonly info: PendingTargetInfo
  readonly busy: boolean
  readonly onReset: () => void
}) {
  const summary = [
    info.kind === 'continuation' ? info.runtimeLabel : undefined,
    info.kind === 'continuation' ? info.serviceLabel : undefined,
    info.modelLabel,
    info.effortLabel ? `${t('effort')}: ${info.effortLabel}` : undefined,
  ].filter(Boolean).join(' · ')

  return (
    <div className='cx-pending-target-bar' role='status'>
      <span className='cx-pending-target-text'>
        {t(info.kind === 'continuation' ? 'pending.target.continuation' : 'pending.target.configure')}
        {': '}
        {summary}
      </span>
      <Button
        variant='ghost'
        className='cx-pending-target-reset'
        disabled={busy}
        onClick={onReset}
      >
        {t('pending.target.reset')}
      </Button>
    </div>
  )
}
