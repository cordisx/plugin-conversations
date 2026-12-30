import type { Context } from '@deepseek-ai/cordis'
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import type { MarkdownEditorHandle } from 'cordisx/ui'
import { SendArrow } from './brand-icons.js'
import type { RunningSubmitBehavior, RunningSubmitCapabilities } from './composer-submit-preferences.js'
import {
  applyComposerNewlineToEditor,
  hasHostShortcutsSdk,
  resolveComposerIdleKeyAction,
  resolveComposerRunningKeyAction,
  type ResolvedComposerShortcutBindings,
} from './host-shortcuts.js'
import { reconcileConversationContinuation } from './continuation.js'
import { isImeComposingEvent, useImeCompositionGuard } from './ime-composition.js'
import type { Copy } from './locales.js'
import type { SelectableChatMessage } from './message-batch-export.js'
import { buildContinueInterruptedNotice } from './message-envelope.js'
import type { QuoteChip } from './quote-attachment.js'
import { configureSessionFastMode, type FastModeControlPlatform } from './reasoning-effort.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, type Draft, key, type Notebook, type Ref } from './session.js'

export type FastOpState = { readonly status: 'pending' | 'unconfirmed' | 'failed'; readonly targetKey: string }

export function findSelectedTargetModel<
  M extends { readonly hostId?: string; readonly ref: { readonly providerId: string; readonly modelId: string } },
>(
  models: readonly M[],
  selection: { readonly hostId?: string; readonly providerId: string; readonly modelId: string } | undefined,
): M | undefined {
  if (!selection) return undefined
  return models.find(m =>
    m.ref.providerId === selection.providerId
    && m.ref.modelId === selection.modelId
    && (!selection.hostId || m.hostId === selection.hostId)
  )
}

export function buildChatExportMeta(input: {
  readonly sessionTitle: string
  readonly runtimeLabel?: string
  readonly modelLabel?: string
}) {
  return {
    sessionTitle: input.sessionTitle,
    ...(input.runtimeLabel ? { runtimeLabel: input.runtimeLabel } : {}),
    ...(input.modelLabel ? { modelLabel: input.modelLabel } : {}),
  }
}

export function copyChatMessageText(input: {
  readonly text: string
  readonly t: Copy
  readonly live: () => boolean
  readonly writeClipboard: (text: string) => Promise<void>
  readonly onCopied: (msg: string) => void
  readonly onError: (msg: string) => void
  readonly formatError: (err: unknown, t: Copy) => string
}): void {
  void input.writeClipboard(input.text).then(
    () => {
      if (input.live()) input.onCopied(input.t('message.copied'))
    },
    err => {
      if (input.live()) input.onError(input.formatError(err, input.t))
    },
  )
}

export function resolveChatSteerCapabilities(
  models: readonly {
    readonly ref: { readonly providerId: string; readonly modelId: string }
    readonly features?: readonly string[]
  }[],
  chat: CordisXSessionProjection | undefined,
  caps: readonly string[],
): { readonly canSteer: boolean; readonly canSteerTurn: boolean } {
  const runtimeFeatures =
    models.find(m => m.ref.providerId === chat?.ref.providerId && m.ref.modelId === chat.model.modelId)?.features ?? []
  const canSteer = !runtimeFeatures.includes('interrupt-only/v1')
  return { canSteer, canSteerTurn: canSteer && caps.includes('turns.control') }
}

export function computeChatComposerGuards(input: {
  readonly draft: Draft
  readonly book: Notebook | undefined
  readonly chat: CordisXSessionProjection | undefined
  readonly hasSelectedModel: boolean
  readonly quoteCount: number
  readonly annotationCount: number
  readonly fileRefCount: number
  readonly reviewCommentCount?: number
  readonly hasReviewScreenshots?: boolean
  readonly files: {
    readonly files: readonly unknown[]
    readonly readyStagedAttachments: readonly unknown[]
    readonly reading: boolean
    readonly stagedUploading: boolean
    readonly pasteRejectionBlocked: boolean
    readonly sendEvaluation: { readonly allowed: boolean }
    readonly steerEvaluation: { readonly allowed: boolean }
  }
  readonly busy: boolean
  readonly running: boolean
  readonly resumeNeeded: boolean
  readonly canControlTasks: boolean
  readonly canSubmitTurn?: boolean
  readonly hasActiveOptimisticSend?: boolean
  readonly receiptOwnedByOptimisticSend?: boolean
  readonly meshPeerOffline?: boolean
  readonly lastTurnState?: string
}) {
  const { draft, book, chat, files } = input
  const hasFiles = files.files.length > 0
  const hasPathAttachments = files.readyStagedAttachments.length > 0
  const hasReviewComments = (input.reviewCommentCount ?? 0) > 0
  const hasReviewScreenshots = Boolean(input.hasReviewScreenshots)
  const fileIoBlocked = files.reading || files.stagedUploading || files.pasteRejectionBlocked
  const filesBlocked = fileIoBlocked || (hasFiles && !files.sendEvaluation.allowed)
  const steerFilesBlocked = fileIoBlocked || (hasFiles && !files.steerEvaluation.allowed)
  const hasOutgoingContent = Boolean(
    draft.text.trim() || input.quoteCount > 0 || input.annotationCount > 0 || hasFiles || hasPathAttachments
      || input.fileRefCount > 0 || hasReviewComments,
  )
  const hasReceipt = !!book?.data.receipt && !input.receiptOwnedByOptimisticSend
  const hasModelChange = !!book?.data.modelChange
  const hasContinuation = !!book?.data.continuation
  const hasQueue = !!book?.data.queue.length
  const hasOutstanding = hasReceipt || hasModelChange || hasContinuation || hasQueue
  const commonBlocked = input.busy || Boolean(input.meshPeerOffline) || !!book?.data.creationUnverified
    || !hasOutgoingContent || chat?.state !== 'active' || !input.hasSelectedModel || hasReceipt || hasContinuation
    || hasModelChange
  const submitDisabled = commonBlocked || filesBlocked
    || ((hasFiles || hasPathAttachments || hasReviewScreenshots) && input.running)
    || (input.resumeNeeded && !input.canControlTasks) || (!input.running && hasQueue)
  const steerDisabled = commonBlocked || steerFilesBlocked
  const canSendMcpDirect = !input.busy && !input.meshPeerOffline && !input.running && !hasOutstanding
    && chat?.state === 'active'
    && input.hasSelectedModel && !book?.data.creationUnverified && !hasFiles && !hasPathAttachments
    && input.quoteCount === 0 && input.annotationCount === 0 && !hasReviewComments
  const resolvedLastTurnState = input.lastTurnState ?? chat?.turns?.at(-1)?.state
  const canContinueFromDivider = resolvedLastTurnState === 'interrupted'
    && !input.busy && !input.meshPeerOffline && !input.running && !hasOutstanding
    && !input.hasActiveOptimisticSend && input.canSubmitTurn !== false
    && chat?.state === 'active' && input.hasSelectedModel
    && !book?.data.creationUnverified && !(input.resumeNeeded && !input.canControlTasks)
  const canContinueInterrupted = canContinueFromDivider && !hasOutgoingContent
  return {
    hasFiles,
    hasPathAttachments,
    hasOutgoingContent,
    hasOutstanding,
    submitDisabled,
    steerDisabled,
    canSendMcpDirect,
    canContinueInterrupted,
    canContinueFromDivider,
  }
}

/** Convenience wrapper bundling composer guards, continue callbacks, placeholder, and attachment hint for `ChatPane`. */
export function computeChatPaneContinueAndGuards(input: {
  readonly draft: Draft
  readonly book: Notebook | undefined
  readonly chat: CordisXSessionProjection | undefined
  readonly displayedChat: CordisXSessionProjection | undefined
  readonly hasSelectedModel: boolean
  readonly composerQuotes: { readonly quotes: readonly unknown[] }
  readonly messageAnnotations: { readonly annotations: readonly unknown[] }
  readonly workspaceMentions: { readonly references: readonly unknown[] }
  readonly uiReviewComments?: { readonly items: readonly unknown[] }
  readonly hasReviewScreenshots?: boolean
  readonly composerFiles: {
    readonly files: readonly unknown[]
    readonly readyStagedAttachments: readonly unknown[]
    readonly reading: boolean
    readonly stagedUploading: boolean
    readonly pasteRejectionBlocked: boolean
    readonly sendEvaluation: { readonly allowed: boolean }
    readonly steerEvaluation: { readonly allowed: boolean }
    readonly stagingMode?: string
    readonly capability?: { readonly canSelectText: boolean; readonly unavailableReason?: string }
  }
  readonly busy: boolean
  readonly running: boolean
  readonly resumeNeeded: boolean
  readonly caps: readonly string[]
  readonly meshPeerOffline?: boolean
  readonly hasActiveOptimisticSend?: boolean
  readonly receiptOwnedByOptimisticSend?: boolean
  readonly send: (mode: 'send', expectedTurnId?: string, overrideText?: string) => Promise<void> | void
  readonly t: Copy
}) {
  const guards = computeChatComposerGuards({
    draft: input.draft,
    book: input.book,
    chat: input.chat,
    hasSelectedModel: input.hasSelectedModel,
    quoteCount: input.composerQuotes.quotes.length,
    annotationCount: input.messageAnnotations.annotations.length,
    fileRefCount: input.workspaceMentions.references.length,
    reviewCommentCount: input.uiReviewComments?.items.length ?? 0,
    hasReviewScreenshots: Boolean(input.hasReviewScreenshots),
    files: input.composerFiles,
    busy: input.busy,
    running: input.running,
    resumeNeeded: input.resumeNeeded,
    canControlTasks: input.caps.includes('tasks.control'),
    canSubmitTurn: input.caps.includes('turns.submit'),
    hasActiveOptimisticSend: input.hasActiveOptimisticSend,
    receiptOwnedByOptimisticSend: input.receiptOwnedByOptimisticSend,
    meshPeerOffline: input.meshPeerOffline,
    lastTurnState: input.displayedChat?.turns.at(-1)?.state,
  })
  const onContinue = () =>
    void input.send('send', undefined, buildContinueInterruptedNotice(input.t('continue.interrupted.prompt')))
  const blockedByReceipt = Boolean(input.book?.data.receipt && !input.receiptOwnedByOptimisticSend)
  return {
    ...guards,
    canContinue: guards.canContinueInterrupted,
    onContinue,
    onContinueDivider: guards.canContinueFromDivider ? onContinue : undefined,
    attachHint: input.composerFiles.stagingMode === 'path-based' ? input.t('attach.hint.path.files') : undefined,
    blockedByReceipt,
    canAttachFiles: Boolean(input.composerFiles.capability?.canSelectText && !blockedByReceipt),
    composerPlaceholder: input.meshPeerOffline
      ? input.t('mesh.peer.offline.placeholder')
      : input.t('message.placeholder'),
  }
}

/** Serialized action runner for a mounted `ChatPane` backed by `SessionActions`. */
export function createChatPaneWorkRunner(input: {
  readonly alive: RefObject<boolean>
  readonly actions: RefObject<{ readonly pending: boolean; run: (fn: () => Promise<void>) => Promise<void> }>
  readonly setBusy: (busy: boolean) => void
  readonly showError: (message: string) => void
  readonly formatError: (err: unknown) => string
  readonly sync: () => void
}): (run: () => Promise<void>) => Promise<void> {
  return async (run: () => Promise<void>) => {
    if (!input.alive.current || input.actions.current.pending) return
    input.setBusy(true)
    input.showError('')
    try {
      await input.actions.current.run(async () => {
        if (input.alive.current) await run()
      })
    } catch (e) {
      if (input.alive.current) input.showError(input.formatError(e))
    } finally {
      if (input.alive.current) {
        input.setBusy(false)
        input.sync()
      }
    }
  }
}

/** Transient toast/feedback state with automatic unmount cleanup. */
export function useTransientFeedback(live: () => boolean, durationMs = 2600): readonly [string, (msg: string) => void] {
  const [feedback, setFeedback] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => {
    if (timerRef.current !== undefined) clearTimeout(timerRef.current)
  }, [])
  const trigger = (message: string) => {
    if (timerRef.current !== undefined) clearTimeout(timerRef.current)
    setFeedback(message)
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      if (live()) setFeedback('')
    }, durationMs)
  }
  return [feedback, trigger] as const
}

export async function reconcilePendingContinuationOnMount(input: {
  platform: CordisXPlatform
  documents: Context['documents']
  sourceBook: Notebook
  runtimeTargets: readonly RuntimeTarget[]
  t: Copy
  live: () => boolean
  setDraft: (draft: Draft) => void
  showError: (message: string) => void
}): Promise<void> {
  const { sourceBook, t } = input
  const phase = sourceBook.data.continuation?.phase
  if (phase !== 'starting' && phase !== 'unknown' && phase !== 'transferring') return
  const reconciled = await reconcileConversationContinuation({
    platform: input.platform,
    documents: input.documents,
    sourceBook,
    runtimeTargets: input.runtimeTargets,
    live: input.live,
  })
  if (!input.live()) return
  input.setDraft(sourceBook.data.draft)
  if (reconciled?.status === 'rejected') {
    input.showError(`${t('continuation.rejected')} (${reconciled.code})`)
  } else if (reconciled?.status === 'destination-draft-conflict') {
    input.showError(t('continuation.destination-draft-conflict'))
  } else if (reconciled?.status === 'settings-unconfirmed') {
    input.showError(t('continuation.settings-unconfirmed'))
  }
}

export function triggerSubmitShortcut(
  event: KeyboardEvent<HTMLElement>,
  enabled: boolean,
  submit: () => void,
): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !isImeComposingEvent(event) && enabled) {
    event.preventDefault()
    submit()
  }
}

export function dispatchChatComposerSubmitKey(input: {
  readonly event: KeyboardEvent<HTMLTextAreaElement>
  readonly running: boolean
  readonly bindings: ResolvedComposerShortcutBindings
  readonly runningCaps: RunningSubmitCapabilities
  readonly runningSubmitDefault: RunningSubmitBehavior
  readonly canSubmitIdle: boolean
  readonly onSteer: () => void
  readonly onQueue: () => void
  readonly onSubmitIdle: () => void
  readonly onInsertNewline: () => void
  readonly resolveLegacyRunningAction?: (caps: RunningSubmitCapabilities) => RunningSubmitBehavior | undefined
}): void {
  const { event } = input
  if (isImeComposingEvent(event)) return
  if (input.running) {
    const action = resolveComposerRunningKeyAction(event, input.bindings, input.runningCaps, {
      runningSubmitDefault: input.runningSubmitDefault,
    })
    if (action === 'steer' || action === 'queue') {
      event.preventDefault()
      if (action === 'steer') input.onSteer()
      else input.onQueue()
      return
    }
    if (action === 'prevent-empty-submit') {
      event.preventDefault()
      return
    }
    if (action === 'insert-newline') {
      event.preventDefault()
      input.onInsertNewline()
      return
    }
    if (!hasHostShortcutsSdk() && input.resolveLegacyRunningAction) {
      const legacy = input.resolveLegacyRunningAction(input.runningCaps)
      if (legacy) {
        event.preventDefault()
        if (legacy === 'steer') input.onSteer()
        else input.onQueue()
      }
    }
    return
  }
  const idleAction = resolveComposerIdleKeyAction(event, input.bindings, { canSubmit: input.canSubmitIdle })
  if (idleAction === 'submit') {
    event.preventDefault()
    input.onSubmitIdle()
  } else if (idleAction === 'prevent-empty-submit') {
    event.preventDefault()
  } else if (idleAction === 'insert-newline') {
    event.preventDefault()
    input.onInsertNewline()
  }
}

export function createChatComposerSubmitHandler(input: {
  readonly running: boolean
  readonly bindings: ResolvedComposerShortcutBindings
  readonly canSteerTurn: boolean
  readonly steerDisabled: boolean
  readonly submitDisabled: boolean
  readonly canSubmitTurn: boolean
  readonly canContinue: boolean
  readonly runningSubmitDefault: RunningSubmitBehavior
  readonly draftRef: RefObject<Draft>
  readonly editorRef: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>
  readonly noteRef: RefObject<HTMLTextAreaElement | null>
  readonly useEditor: boolean
  readonly onEditDraft: (next: Draft) => void
  readonly onSteer: () => void
  readonly onQueue: () => void
  readonly onSend: () => void
  readonly onContinue: () => void
  readonly resolveLegacyRunningAction?: (
    event: KeyboardEvent<HTMLTextAreaElement>,
    caps: RunningSubmitCapabilities,
  ) => RunningSubmitBehavior | undefined
}) {
  return (
    event: KeyboardEvent<HTMLTextAreaElement>,
    allowContinue: boolean,
    readSel?: () => { readonly start: number; readonly end: number },
  ) =>
    dispatchChatComposerSubmitKey({
      event,
      running: input.running,
      bindings: input.bindings,
      runningCaps: {
        canSteer: input.canSteerTurn,
        canSteerNow: input.canSteerTurn && !input.steerDisabled,
        canQueueNow: input.canSubmitTurn && !input.submitDisabled,
      },
      runningSubmitDefault: input.runningSubmitDefault,
      canSubmitIdle: input.canSubmitTurn && (!input.submitDisabled || (allowContinue && input.canContinue)),
      onSteer: input.onSteer,
      onQueue: input.onQueue,
      onSubmitIdle: () => (allowContinue && input.canContinue ? input.onContinue() : input.onSend()),
      onInsertNewline: () =>
        insertComposerTargetNewline({
          event,
          target: allowContinue ? 'text' : 'note',
          draft: input.draftRef.current,
          readSelection: readSel,
          editorRef: input.editorRef,
          textareaRef: input.textareaRef,
          noteRef: input.noteRef,
          useEditor: input.useEditor,
          onEditDraft: input.onEditDraft,
        }),
      resolveLegacyRunningAction: input.resolveLegacyRunningAction
        ? caps => input.resolveLegacyRunningAction?.(event, caps)
        : undefined,
    })
}

export function insertComposerTargetNewline(input: {
  readonly event: KeyboardEvent<HTMLTextAreaElement>
  readonly target: 'text' | 'note'
  readonly draft: Draft
  readonly readSelection?: () => { readonly start: number; readonly end: number }
  readonly editorRef: RefObject<MarkdownEditorHandle | null>
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>
  readonly noteRef: RefObject<HTMLTextAreaElement | null>
  readonly useEditor: boolean
  readonly onEditDraft: (next: Draft) => void
}): void {
  if (input.target === 'text') {
    applyComposerNewlineToEditor({
      event: input.event,
      text: input.draft.text,
      readSelection: input.readSelection,
      editorRef: input.editorRef,
      textareaRef: input.textareaRef,
      useEditor: input.useEditor,
      onChangeText: nextText => input.onEditDraft({ ...input.draft, text: nextText }),
    })
  } else {
    applyComposerNewlineToEditor({
      event: input.event,
      text: input.draft.note,
      textareaRef: input.noteRef,
      onChangeText: nextNote => input.onEditDraft({ ...input.draft, note: nextNote }),
    })
  }
}

export function runInterruptChatTurn(input: {
  runId: string | undefined
  target: Ref
  platform: CordisXPlatform
  read: () => Promise<CordisXSessionProjection>
  work: (run: () => Promise<void>) => Promise<void>
  isAlive: () => boolean
}) {
  const { runId } = input
  if (!runId) return
  void input.work(async () => {
    const c = await input.read()
    if (!input.isAlive()) return
    if (active(c)?.id !== runId) throw Error('changed')
    const r = await input.platform.turns.control({
      session: input.target,
      turnId: runId,
      action: 'interrupt',
    })
    if (!r.ok) throw Error(r.error.code)
    await input.read()
  })
}

export function runToggleChatFastMode(input: {
  chat: CordisXSessionProjection | undefined
  nextFast: boolean
  platform: CordisXPlatform
  t: Copy
  read: () => Promise<CordisXSessionProjection>
  work: (run: () => Promise<void>) => Promise<void>
  isAlive: () => boolean
  setFastOp: (state: FastOpState | undefined) => void
  showError: (message: string) => void
}) {
  if (!input.chat) return
  const expectedModelId = input.chat.model.modelId
  const opKey = `${key(input.chat.ref)}:${expectedModelId}`
  void input.work(async () => {
    input.setFastOp({ status: 'pending', targetKey: opKey })
    try {
      const outcome = await configureSessionFastMode({
        platform: input.platform as unknown as FastModeControlPlatform,
        expectedModelId,
        fastMode: input.nextFast,
        read: input.read,
        isAlive: input.isAlive,
      })
      if (!input.isAlive()) return
      if (outcome.status === 'applied') input.setFastOp(undefined)
      else if (outcome.status === 'unconfirmed') {
        input.setFastOp({ status: 'unconfirmed', targetKey: opKey })
        input.showError(input.t('fast.unconfirmed'))
      }
    } catch (err) {
      if (input.isAlive()) input.setFastOp({ status: 'failed', targetKey: opKey })
      throw err
    }
  })
}

export function ChatComposerNotePanel({
  t,
  draft,
  busy,
  noteRef,
  onEditDraft,
  onCloseNote,
  onShortcutKeyDown,
}: {
  t: Copy
  draft: Draft
  busy: boolean
  noteRef: RefObject<HTMLTextAreaElement | null>
  onEditDraft: (next: Draft) => void
  onCloseNote: () => void
  onShortcutKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  const noteIme = useImeCompositionGuard()
  return (
    <div className='cx-note-panel'>
      <div className='cx-note-header'>
        <span className='cx-note-label'>{t('note')}</span>
        {!draft.note && (
          <Button
            variant='ghost'
            presentation='icon'
            className='cx-note-close'
            aria-label={t('cancel')}
            title={t('cancel')}
            onClick={onCloseNote}
          >
            <span aria-hidden='true'>×</span>
          </Button>
        )}
      </div>
      <textarea
        ref={noteRef}
        className='cx-chat-input cx-note-textarea'
        data-composer-note='true'
        aria-label={t('note')}
        placeholder={t('note.placeholder')}
        disabled={busy}
        value={draft.note}
        maxLength={4000}
        onChange={e => onEditDraft({ ...draft, note: e.currentTarget.value })}
        {...noteIme.textareaProps}
        onKeyDown={e => {
          if (noteIme.isComposingKeyDown(e)) return
          onShortcutKeyDown(e)
        }}
      />
    </div>
  )
}

export type ComposerPrimaryActionMode = 'pending' | 'stop' | 'steer' | 'queue' | 'continue' | 'send'

export type ComposerShortcutLabels = {
  readonly send?: string
  readonly steer?: string
  readonly queue?: string
}

export type ResolvedComposerAction = {
  readonly mode: ComposerPrimaryActionMode
  readonly disabled: boolean
  readonly showSecondaryStop: boolean
}

/**
 * Resolve the smart context-aware rightmost circular composer button state based on
 * `(running, hasDraftContent, canSteer, canControlTurn, canSubmitTurn, busy, runningSubmitDefault)`.
 */
export function resolveComposerPrimaryAction(input: {
  readonly running: boolean
  readonly hasDraftContent: boolean
  readonly canSteer: boolean
  readonly canControlTurn: boolean
  readonly canSubmitTurn: boolean
  readonly busy: boolean
  readonly submitDisabled: boolean
  readonly steerDisabled: boolean
  readonly canContinue?: boolean
  readonly runningSubmitDefault?: RunningSubmitBehavior
}): ResolvedComposerAction {
  if (input.busy) {
    return { mode: 'pending', disabled: true, showSecondaryStop: false }
  }
  if (input.running) {
    if (!input.hasDraftContent) {
      return input.canControlTurn
        ? { mode: 'stop', disabled: false, showSecondaryStop: false }
        : { mode: 'send', disabled: true, showSecondaryStop: false }
    }
    if (input.runningSubmitDefault === 'queue') {
      if (input.canSubmitTurn) {
        return { mode: 'queue', disabled: input.submitDisabled, showSecondaryStop: input.canControlTurn }
      }
      if (input.canControlTurn && input.canSteer && !input.steerDisabled) {
        return { mode: 'steer', disabled: false, showSecondaryStop: true }
      }
    } else {
      if (input.canControlTurn && input.canSteer && !input.steerDisabled) {
        return { mode: 'steer', disabled: false, showSecondaryStop: true }
      }
      if (input.canSubmitTurn) {
        return { mode: 'queue', disabled: input.submitDisabled, showSecondaryStop: input.canControlTurn }
      }
    }
    return input.canControlTurn
      ? { mode: 'stop', disabled: false, showSecondaryStop: false }
      : { mode: 'send', disabled: true, showSecondaryStop: false }
  }
  if (input.canSubmitTurn && input.canContinue && !input.hasDraftContent) {
    return { mode: 'continue', disabled: false, showSecondaryStop: false }
  }
  return {
    mode: 'send',
    disabled: !input.canSubmitTurn || input.submitDisabled,
    showSecondaryStop: false,
  }
}

function StopSquareIcon() {
  return (
    <svg className='cx-send-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='4.25' y='4.25' width='7.5' height='7.5' rx='1.5' fill='currentColor' />
    </svg>
  )
}

function SteerArrowIcon() {
  return (
    <svg className='cx-send-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4 12.25V7.5C4 6.12 5.12 5 6.5 5H12.25M9.5 2.5L12.5 5L9.5 7.5'
        stroke='currentColor'
        strokeWidth='1.75'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function PendingSpinnerIcon() {
  return (
    <svg className='cx-send-icon cx-composer-spinner' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.25' stroke='currentColor' strokeOpacity='0.26' strokeWidth='1.75' />
      <path d='M8 2.75A5.25 5.25 0 0 1 13.25 8' stroke='currentColor' strokeWidth='1.75' strokeLinecap='round' />
    </svg>
  )
}

function ContinuePlayIcon() {
  return (
    <svg className='cx-send-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M5.25 3.65c0-.62.68-1 1.21-.68l6.2 3.85c.5.31.5 1.05 0 1.36l-6.2 3.85a.79.79 0 0 1-1.21-.68V3.65Z'
        fill='currentColor'
      />
    </svg>
  )
}

export function ChatComposerPrimaryAction({
  t,
  running,
  hasDraftContent,
  canSteer,
  canControlTurn,
  canSubmitTurn,
  busy,
  submitDisabled,
  steerDisabled,
  canContinue,
  runningSubmitDefault,
  shortcutLabels,
  ariaKeyShortcuts,
  onSend,
  onSteer,
  onQueue,
  onStop,
  onContinue,
  onBeforeSubmit,
}: {
  readonly t: Copy
  readonly running: boolean
  readonly hasDraftContent: boolean
  readonly canSteer: boolean
  readonly canControlTurn: boolean
  readonly canSubmitTurn: boolean
  readonly busy: boolean
  readonly submitDisabled: boolean
  readonly steerDisabled: boolean
  readonly canContinue?: boolean
  readonly runningSubmitDefault?: RunningSubmitBehavior
  readonly shortcutLabels?: ComposerShortcutLabels
  readonly ariaKeyShortcuts?: ComposerShortcutLabels
  readonly onSend: () => void
  readonly onSteer: () => void
  readonly onQueue: () => void
  readonly onStop: () => void
  readonly onContinue?: () => void
  readonly onBeforeSubmit?: () => void
}) {
  const action = resolveComposerPrimaryAction({
    running,
    hasDraftContent,
    canSteer,
    canControlTurn,
    canSubmitTurn,
    busy,
    submitDisabled,
    steerDisabled,
    canContinue,
    runningSubmitDefault,
  })
  if (!canSubmitTurn && !canControlTurn) return null

  const label = action.mode === 'stop'
    ? t('stop')
    : action.mode === 'steer'
    ? t('steer')
    : action.mode === 'queue'
    ? t('enqueue')
    : action.mode === 'continue'
    ? t('continue.interrupted')
    : t('send')
  const shortcutLabel = action.mode === 'steer'
    ? (shortcutLabels?.steer ?? t('shortcut.submit'))
    : action.mode === 'queue'
    ? (shortcutLabels?.queue ?? t('shortcut.submit'))
    : action.mode === 'send' || action.mode === 'continue'
    ? (shortcutLabels?.send ?? t('shortcut.submit'))
    : ''
  const ariaKeyShortcut = action.mode === 'steer'
    ? ariaKeyShortcuts?.steer
    : action.mode === 'queue'
    ? ariaKeyShortcuts?.queue
    : action.mode === 'send' || action.mode === 'continue'
    ? ariaKeyShortcuts?.send
    : undefined
  const title = action.mode === 'send' || action.mode === 'steer' || action.mode === 'queue'
      || action.mode === 'continue'
    ? (shortcutLabel ? `${label} (${shortcutLabel})` : label)
    : label

  const handlePrimaryClick = () => {
    if (action.disabled) return
    if (action.mode === 'stop') {
      onStop()
      return
    }
    onBeforeSubmit?.()
    if (action.mode === 'steer') onSteer()
    else if (action.mode === 'queue') onQueue()
    else if (action.mode === 'continue') onContinue?.()
    else if (action.mode === 'send') onSend()
  }

  return (
    <span className='cx-composer-primary-group'>
      {action.showSecondaryStop && (
        <Button
          variant='secondary'
          presentation='icon'
          className='cx-composer-stop-btn'
          data-composer-action='secondary-stop'
          disabled={busy}
          aria-label={t('stop')}
          title={t('stop')}
          onClick={onStop}
        >
          <StopSquareIcon />
        </Button>
      )}
      <Button
        variant='primary'
        presentation='icon'
        className='cx-composer-send'
        data-composer-action={action.mode}
        disabled={action.disabled}
        aria-label={label}
        aria-keyshortcuts={ariaKeyShortcut || undefined}
        title={title}
        onMouseDown={e => {
          if (action.mode !== 'stop' && !action.disabled) e.preventDefault()
        }}
        onClick={handlePrimaryClick}
      >
        {action.mode === 'pending'
          ? <PendingSpinnerIcon />
          : action.mode === 'stop'
          ? <StopSquareIcon />
          : action.mode === 'steer'
          ? <SteerArrowIcon />
          : action.mode === 'continue'
          ? <ContinuePlayIcon />
          : <SendArrow />}
      </Button>
    </span>
  )
}

export function createChatMessageActionHandlers(input: {
  readonly t: Copy
  readonly live: () => boolean
  readonly writeClipboard: (text: string) => Promise<void>
  readonly formatError: (err: unknown, t: Copy) => string
  readonly quoteSelectedMessages: (picked: readonly SelectableChatMessage[]) => 'added' | 'capped' | 'none'
  readonly buildNewChatQuotes: (picked: readonly SelectableChatMessage[]) => readonly QuoteChip[]
  readonly exitMultiSelect: () => void
  readonly onStartNewChatWithQuotes?: (quotes: readonly QuoteChip[]) => void
  readonly onFeedback: (message: string) => void
  readonly onError: (message: string) => void
}) {
  return {
    handleCopyMessage: (text: string) =>
      copyChatMessageText({
        text,
        t: input.t,
        live: input.live,
        writeClipboard: input.writeClipboard,
        onCopied: input.onFeedback,
        onError: input.onError,
        formatError: input.formatError,
      }),
    handleQuoteSelectedMessages: (picked: readonly SelectableChatMessage[]) => {
      const outcome = input.quoteSelectedMessages(picked)
      input.exitMultiSelect()
      if (outcome === 'capped' || outcome === 'added') input.onFeedback(input.t(`multiselect.quote.${outcome}`))
    },
    handleNewChatFromSelectedMessages: input.onStartNewChatWithQuotes
      ? (picked: readonly SelectableChatMessage[]) => {
        const chips = input.buildNewChatQuotes(picked)
        input.exitMultiSelect()
        if (chips.length > 0) input.onStartNewChatWithQuotes?.(chips)
      }
      : undefined,
  }
}

export function createChatTurnControlCallbacks(input: {
  readonly chat: CordisXSessionProjection | undefined
  readonly runId: string | undefined
  readonly target: Ref
  readonly platform: CordisXPlatform
  readonly t: Copy
  readonly read: () => Promise<CordisXSessionProjection>
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly isAlive: () => boolean
  readonly setFastOp: (next: FastOpState | undefined) => void
  readonly showError: (message: string) => void
}) {
  return {
    onToggleFastMode: (nextFast: boolean) =>
      runToggleChatFastMode({
        chat: input.chat,
        nextFast,
        platform: input.platform,
        t: input.t,
        read: input.read,
        work: input.work,
        isAlive: input.isAlive,
        setFastOp: input.setFastOp,
        showError: input.showError,
      }),
    onStop: () =>
      runInterruptChatTurn({
        runId: input.runId,
        target: input.target,
        platform: input.platform,
        read: input.read,
        work: input.work,
        isAlive: input.isAlive,
      }),
  }
}
