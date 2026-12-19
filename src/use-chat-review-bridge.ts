import { useEffect, useRef } from 'cordisx/react'
import type { Copy } from './locales.js'
import { createMcpAppChatHandlers } from './mcp-app-composer.js'
import type { Draft } from './session.js'
import { pushToast } from './toast-notifications.js'
import { hasPendingUiReviewScreenshots, type PendingUiReviewComment } from './ui-review-comments.js'

export type ReviewCommentBridgeRef = {
  current?: () => Promise<boolean>
}

/** Combine MCP App composer actions and right-dock review immediate-send bridging for an active ChatPane. */
export function useChatExternalComposerBridges(input: {
  readonly bridgeRef?: ReviewCommentBridgeRef
  readonly t: Copy
  readonly draft: Draft
  readonly editDraft: (next: Draft) => void
  readonly replaceAppContextChip: Parameters<typeof createMcpAppChatHandlers>[0]['replaceAppContextChip']
  readonly canSubmitTurn: boolean
  readonly canSendDirect: boolean
  readonly canSteer: boolean
  readonly canControlTurn: boolean
  readonly steerDisabled: boolean
  readonly isRunning: boolean
  readonly runningTurnId?: string
  readonly hasComposerFiles: boolean
  readonly getPendingReviewComments?: () => readonly PendingUiReviewComment[]
  readonly send: (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) => Promise<void>
  readonly focusComposer: () => void
  readonly onFeedback: (message: string) => void
}) {
  useChatReviewCommentBridge({
    bridgeRef: input.bridgeRef,
    t: input.t,
    canSubmitTurn: input.canSubmitTurn,
    canSteer: input.canSteer,
    canControlTurn: input.canControlTurn,
    steerDisabled: input.steerDisabled,
    isRunning: input.isRunning,
    runningTurnId: input.runningTurnId,
    hasComposerFiles: input.hasComposerFiles,
    getPendingReviewComments: input.getPendingReviewComments,
    send: input.send,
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

/**
 * Bind an active ChatPane's unified send path to the right-dock review bridge so `mode: 'send'`
 * enqueues into the conversation's pending UI review store and immediately sends through the
 * exact same splice-on-send pipeline (never mutating composer text, quotes, or files).
 */
export function useChatReviewCommentBridge(input: {
  readonly bridgeRef?: ReviewCommentBridgeRef
  readonly t: Copy
  readonly canSubmitTurn: boolean
  readonly canSteer: boolean
  readonly canControlTurn: boolean
  readonly steerDisabled: boolean
  readonly isRunning: boolean
  readonly runningTurnId?: string
  readonly hasComposerFiles: boolean
  readonly getPendingReviewComments?: () => readonly PendingUiReviewComment[]
  readonly send: (mode: 'send' | 'steer' | 'queue', expectedTurnId?: string, overrideText?: string) => Promise<void>
}): void {
  const latestRef = useRef(input)
  latestRef.current = input

  useEffect(() => {
    const ref = latestRef.current.bridgeRef
    if (!ref) return
    const handler = async (): Promise<boolean> => {
      const cfg = latestRef.current
      if (!cfg.canSubmitTurn) return false
      const pending = cfg.getPendingReviewComments?.() ?? []
      const hasImagesOrFiles = cfg.hasComposerFiles || hasPendingUiReviewScreenshots(pending)
      if (cfg.isRunning) {
        if (hasImagesOrFiles) {
          if (cfg.canSteer && cfg.canControlTurn && !cfg.steerDisabled && cfg.runningTurnId) {
            await cfg.send('steer', cfg.runningTurnId)
            return true
          }
          void pushToast({ tone: 'info', message: cfg.t('attach.block.running') })
          return false
        }
        await cfg.send('queue')
        return true
      }
      await cfg.send('send')
      return true
    }
    ref.current = handler
    return () => {
      if (ref.current === handler) ref.current = undefined
    }
  }, [input.bridgeRef])
}
