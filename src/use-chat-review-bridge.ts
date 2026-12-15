import { useEffect, useRef } from 'cordisx/react'
import type { ConversationPaneReviewComment } from './conversation-pane-contract.js'
import { applyReviewCommentToComposer } from './conversation-pane-review.js'
import type { Copy } from './locales.js'
import { addQuoteChip, type QuoteChip } from './quote-attachment.js'
import { formatInlineQuoteToken, hydrateInlineQuoteTokens } from './inline-quote-tokens.js'
import type { Draft } from './session.js'
import { createMcpAppChatHandlers } from './mcp-app-composer.js'
import { pushToast } from './toast-notifications.js'
import type { ComposerFilesController } from './use-composer-files.js'
import type { ComposerQuoteInput } from './use-composer-quotes.js'

export type ReviewCommentBridgeRef = {
  current?: (payload: ConversationPaneReviewComment) => Promise<void>
}

/** Combine MCP App composer actions and right-dock review comment bridging for an active ChatPane. */
export function useChatExternalComposerBridges(input: {
  readonly bridgeRef?: ReviewCommentBridgeRef
  readonly t: Copy
  readonly draft: Draft
  readonly draftRef: { readonly current: Draft }
  readonly editDraft: (next: Draft) => void
  readonly saveDraftState: (next: Draft) => void
  readonly addQuote: (quoteInput: ComposerQuoteInput) => boolean
  readonly replaceAppContextChip: Parameters<typeof createMcpAppChatHandlers>[0]['replaceAppContextChip']
  readonly composerFiles: Pick<ComposerFilesController, 'enqueueExternalFiles'>
  readonly canSubmitTurn: boolean
  readonly canSendDirect: boolean
  readonly isRunning: boolean
  readonly send: (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) => Promise<void>
  readonly focusComposer: () => void
  readonly onFeedback: (message: string) => void
}) {
  useChatReviewCommentBridge({
    bridgeRef: input.bridgeRef,
    t: input.t,
    draftRef: input.draftRef,
    saveDraftState: input.saveDraftState,
    addQuote: input.addQuote,
    composerFiles: input.composerFiles,
    canSubmitTurn: input.canSubmitTurn,
    canSendDirect: input.canSendDirect,
    isRunning: input.isRunning,
    send: input.send,
    focusComposer: input.focusComposer,
    onFeedback: input.onFeedback,
  })
  return createMcpAppChatHandlers({
    t: input.t,
    draft: input.draft,
    canSendDirect: input.canSubmitTurn && input.canSendDirect,
    sendDirect: text => input.send('send', undefined, text),
    editDraft: input.editDraft,
    focusComposer: input.focusComposer,
    replaceAppContextChip: input.replaceAppContextChip,
    onFeedback: input.onFeedback,
  })
}

/** Bind an active ChatPane's composer quote chips, file queue, and send path to the right-dock review bridge. */
export function useChatReviewCommentBridge(input: {
  readonly bridgeRef?: ReviewCommentBridgeRef
  readonly t: Copy
  readonly draftRef: { readonly current: Draft }
  readonly saveDraftState: (next: Draft) => void
  readonly addQuote: (quoteInput: ComposerQuoteInput) => boolean
  readonly composerFiles: Pick<ComposerFilesController, 'enqueueExternalFiles'>
  readonly canSubmitTurn: boolean
  readonly canSendDirect: boolean
  readonly isRunning: boolean
  readonly send: (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) => Promise<void>
  readonly focusComposer: () => void
  readonly onFeedback: (message: string) => void
}): void {
  const latestRef = useRef(input)
  latestRef.current = input

  useEffect(() => {
    const ref = latestRef.current.bridgeRef
    if (!ref) return
    const handler = async (payload: ConversationPaneReviewComment) => {
      const cfg = latestRef.current
      await applyReviewCommentToComposer(payload, {
        getDraftText: () => cfg.draftRef.current.text,
        setDraftText: nextText => cfg.saveDraftState({ ...cfg.draftRef.current, text: nextText }),
        addQuote: cfg.addQuote,
        enqueueFiles: files => cfg.composerFiles.enqueueExternalFiles(files),
        sendDirect: cfg.canSubmitTurn && cfg.canSendDirect
          ? text => cfg.send(cfg.isRunning ? 'queue' : 'send', undefined, text)
          : undefined,
        sendCurrentComposer: cfg.canSubmitTurn
          ? () => cfg.send(cfg.isRunning ? 'queue' : 'send')
          : undefined,
        focusComposer: cfg.focusComposer,
        onDraftAdded: () => cfg.onFeedback(cfg.t('right.dock.review.added')),
        onSent: () => cfg.onFeedback(cfg.t('right.dock.review.sent')),
        onImageAttachWarning: () => {
          void pushToast({ tone: 'info', message: cfg.t('right.dock.review.image.failed') })
        },
      })
    }
    ref.current = handler
    return () => {
      if (ref.current === handler) ref.current = undefined
    }
  }, [input.bridgeRef])
}

/** Deliver a right-dock review comment into the New Chat create composer. */
export async function applyReviewCommentToCreateComposer(
  payload: ConversationPaneReviewComment,
  input: {
    readonly t: Copy
    readonly getDraft: () => Draft
    readonly setDraft: (next: Draft) => void
    readonly getQuotes: () => readonly QuoteChip[]
    readonly setQuotes: (next: readonly QuoteChip[]) => void
    readonly filesController: Pick<ComposerFilesController, 'enqueueExternalFiles'>
    readonly canSend: boolean
    readonly onSend: () => Promise<void>
  },
): Promise<void> {
  let draftSnapshot = input.getDraft()
  let quotesSnapshot = input.getQuotes()
  await applyReviewCommentToComposer(payload, {
    getDraftText: () => draftSnapshot.text,
    setDraftText: nextText => {
      draftSnapshot = { ...draftSnapshot, text: nextText }
      input.setDraft(draftSnapshot)
    },
    addQuote: quoteInput => {
      const res = addQuoteChip(quotesSnapshot, {
        excerpt: quoteInput.excerpt,
        roleLabel: quoteInput.roleLabel ?? input.t('assistant'),
        ...(quoteInput.originSummary ? { originSummary: quoteInput.originSummary } : {}),
      })
      if (!res.ok) return false
      quotesSnapshot = res.quotes
      input.setQuotes(res.quotes)
      const token = formatInlineQuoteToken(res.chip.id)
      if (!draftSnapshot.text.includes(token)) {
        const hydrated = hydrateInlineQuoteTokens(draftSnapshot.text, res.quotes)
        draftSnapshot = { ...draftSnapshot, text: hydrated.text }
        input.setDraft(draftSnapshot)
      }
      return true
    },
    enqueueFiles: files => input.filesController.enqueueExternalFiles(files),
    sendCurrentComposer: input.canSend ? input.onSend : undefined,
    onDraftAdded: () => {
      void pushToast({ tone: 'info', message: input.t('right.dock.review.added') })
    },
    onSent: () => {
      void pushToast({ tone: 'info', message: input.t('right.dock.review.sent') })
    },
    onImageAttachWarning: () => {
      void pushToast({ tone: 'info', message: input.t('right.dock.review.image.failed') })
    },
  })
}
