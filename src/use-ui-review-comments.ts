import { useCallback, useMemo, useRef, useState } from 'cordisx/react'
import type {
  ConversationPaneReviewComment,
  ConversationPaneReviewCommentsController,
} from './conversation-pane-contract.js'
import type { ReviewCommentEnqueueResult } from './conversation-pane-review.js'
import {
  addPendingUiReviewComment,
  clearPendingUiReviewComments,
  clearSentUiReviewComments,
  listPendingUiReviewComments,
  type PendingUiReviewComment,
  removePendingUiReviewComment,
  restorePendingUiReviewComments,
  type UiReviewCommentStoreState,
  updatePendingUiReviewComment,
} from './ui-review-comments.js'

export interface ChatPaneUiReviewCommentsBinding {
  readonly conversationKey: string
  readonly items: readonly PendingUiReviewComment[]
  readonly getItems: () => readonly PendingUiReviewComment[]
  readonly updateComment: (id: string, comment: string) => void
  readonly removeComment: (id: string) => void
  readonly clearAll: (filter?: { readonly paneType?: string }) => void
  readonly clearSent: (sentIds: readonly string[]) => void
  readonly restoreItems: (items: readonly PendingUiReviewComment[]) => void
}

export interface UiReviewCommentsStoreController {
  readonly state: UiReviewCommentStoreState
  readonly getItems: (conversationKey: string) => readonly PendingUiReviewComment[]
  readonly getPaneController: (conversationKey: string) => ConversationPaneReviewCommentsController
  readonly getChatBinding: (conversationKey: string) => ChatPaneUiReviewCommentsBinding
  readonly addComment: (
    conversationKey: string,
    payload: Omit<ConversationPaneReviewComment, 'mode'> & { readonly paneId?: string },
  ) => ReviewCommentEnqueueResult
  readonly updateComment: (conversationKey: string, id: string, comment: string) => void
  readonly removeComment: (conversationKey: string, id: string) => void
  readonly clearAll: (conversationKey: string, filter?: { readonly paneType?: string }) => void
  readonly clearSent: (conversationKey: string, sentIds: readonly string[]) => void
  readonly restoreItems: (conversationKey: string, items: readonly PendingUiReviewComment[]) => void
}

/**
 * Memory-only per-conversation pending UI review comment store lifted into `OverviewPage`
 * and shared by `OverviewRightDockShell`, `ChatPane`, `OverviewCreatePane`, and `optimistic-create-state`.
 * Uses a synchronous ref alongside React state so immediate `mode: 'send'` submissions read
 * the just-enqueued item without waiting for a React render cycle.
 */
export function useUiReviewComments(): UiReviewCommentsStoreController {
  const [state, setState] = useState<UiReviewCommentStoreState>({})
  const stateRef = useRef<UiReviewCommentStoreState>(state)
  stateRef.current = state

  const commit = useCallback((next: UiReviewCommentStoreState) => {
    if (next === stateRef.current) return
    stateRef.current = next
    setState(next)
  }, [])

  const getItems = useCallback((conversationKey: string): readonly PendingUiReviewComment[] => {
    return listPendingUiReviewComments(stateRef.current, conversationKey)
  }, [])

  const addComment = useCallback(
    (
      conversationKey: string,
      payload: Omit<ConversationPaneReviewComment, 'mode'> & { readonly paneId?: string },
    ): ReviewCommentEnqueueResult => {
      const outcome = addPendingUiReviewComment(stateRef.current, conversationKey, payload)
      if (!outcome.limitReached) commit(outcome.state)
      return {
        ...(outcome.item ? { item: outcome.item } : {}),
        count: outcome.count,
        limitReached: outcome.limitReached,
      }
    },
    [commit],
  )

  const updateComment = useCallback(
    (conversationKey: string, id: string, comment: string) => {
      commit(updatePendingUiReviewComment(stateRef.current, conversationKey, id, comment))
    },
    [commit],
  )

  const removeComment = useCallback(
    (conversationKey: string, id: string) => {
      commit(removePendingUiReviewComment(stateRef.current, conversationKey, id))
    },
    [commit],
  )

  const clearAll = useCallback(
    (conversationKey: string, filter?: { readonly paneType?: string }) => {
      commit(clearPendingUiReviewComments(stateRef.current, conversationKey, filter))
    },
    [commit],
  )

  const clearSent = useCallback(
    (conversationKey: string, sentIds: readonly string[]) => {
      commit(clearSentUiReviewComments(stateRef.current, conversationKey, sentIds))
    },
    [commit],
  )

  const restoreItems = useCallback(
    (conversationKey: string, items: readonly PendingUiReviewComment[]) => {
      commit(restorePendingUiReviewComments(stateRef.current, conversationKey, items))
    },
    [commit],
  )

  const getPaneController = useCallback(
    (conversationKey: string): ConversationPaneReviewCommentsController => {
      const items = listPendingUiReviewComments(state, conversationKey)
      return {
        items,
        count: items.length,
        updateComment: (id, comment) => updateComment(conversationKey, id, comment),
        removeComment: id => removeComment(conversationKey, id),
        clearAll: filter => clearAll(conversationKey, filter),
      }
    },
    [state, updateComment, removeComment, clearAll],
  )

  const getChatBinding = useCallback(
    (conversationKey: string): ChatPaneUiReviewCommentsBinding => {
      const items = listPendingUiReviewComments(state, conversationKey)
      return {
        conversationKey,
        items,
        getItems: () => getItems(conversationKey),
        updateComment: (id, comment) => updateComment(conversationKey, id, comment),
        removeComment: id => removeComment(conversationKey, id),
        clearAll: filter => clearAll(conversationKey, filter),
        clearSent: sentIds => clearSent(conversationKey, sentIds),
        restoreItems: itemsToRestore => restoreItems(conversationKey, itemsToRestore),
      }
    },
    [state, getItems, updateComment, removeComment, clearAll, clearSent, restoreItems],
  )

  return useMemo(
    () => ({
      state,
      getItems,
      getPaneController,
      getChatBinding,
      addComment,
      updateComment,
      removeComment,
      clearAll,
      clearSent,
      restoreItems,
    }),
    [
      state,
      getItems,
      getPaneController,
      getChatBinding,
      addComment,
      updateComment,
      removeComment,
      clearAll,
      clearSent,
      restoreItems,
    ],
  )
}
