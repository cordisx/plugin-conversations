import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, memo } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import type { ActivityContextMenuRequest } from './activity-run-group.js'
import { type ResolvedTurnCodexUserItem, stripInlineCodexImageTags } from './codex-structured-comments.js'
import { CodexStructuredCommentBadges } from './codex-structured-comments-ui.js'
import { type PreparedStitchedTurn, scopedSegmentItemKey } from './continuation-timeline.js'
import { useConversationDockRuntime } from './conversation-pane-runtime-context.js'
import type { DelegatedSessionLookup } from './delegated-session-target.js'
import { extractHistoricalDraftCandidate, type HistoricalDraftCandidate } from './edit-as-draft.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import type { Copy } from './locales.js'
import type { McpAppModelContextUpdateRequest, McpAppUiMessageRequest, ResolvedMcpAppItem } from './mcp-app-composer.js'
import { MessageActionBar } from './message-action-bar.js'
import { CheckGlyphIcon } from './message-action-icons.js'
import { buildWholeMessageAnnotationTarget } from './message-annotations.js'
import { CollapsibleUserBubble } from './collapsible-user-bubble.js'
import { MessageContent } from './message-content.js'
import { isContinueInterruptedEnvelope, isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
import { MessageEnvelopeHeader, MessageEnvelopeNoticeRow } from './message-envelope-ui.js'
import type { FullscreenMessagePayload } from './message-fullscreen-modal.js'
import { extractMessageCopyBody, type MessageCommentTarget } from './message-interactions.js'
import { type LongPressPointerEvent, measureSelectionRange } from './message-selection-helpers.js'
import { resolveMessageTimestamp } from './message-timestamp.js'
import { detectPluginTargetedMessageEnvelope } from './plugin-renderer-pending.js'
import { PluginMessageRendererSkeleton } from './plugin-renderer-skeleton.js'
import type { ParsedSentQuote } from './quote-attachment.js'
import type { Ref } from './session.js'
import { splitSideInheritedFirstTurn } from './side-conversation-context.js'
import { SideInheritedContextFold } from './side-inherited-pill.js'
import { resolveLastTurnMessageItemId } from './trace-analytics.js'
import { TurnActivitySegment } from './turn-activity-segment.js'
import { TurnRunningIndicator } from './turn-running-indicator.js'
import type { FoldedTurnSegment } from './turn-process-folding.js'
import { extractUserMessageImageDescriptors, UserMessageImages } from './user-message-images.js'
import {
  hasFollowingTurnActivity,
  type MultiSelectJoinState,
  shouldShowInlineMessageActionBar,
} from './use-message-multiselect.js'

export type TurnMessageMeta = {
  readonly sessionRef: Ref
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly body: string
  readonly originSummary?: string
}

export type OpenMessageContextMenuInput = {
  readonly anchor: { readonly x: number; readonly y: number }
  readonly sessionRef: Ref
  readonly turnId: string
  readonly itemId: string
  readonly scopedItemId: string
  readonly isHeadSegment: boolean
  readonly role: 'user-message' | 'assistant-message'
  readonly roleLabel: string
  readonly body: string
  readonly displayBody: string
  readonly literal: boolean
  readonly markdownBody: string
  readonly originSummary?: string
  readonly timestampMs?: number
  readonly draftCandidate?: HistoricalDraftCandidate
  readonly articleEl: HTMLElement
  readonly returnFocusEl: HTMLElement | null
}

export type CaptureBubbleSelectionInput = {
  readonly sessionRef: Ref
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly body: string
  readonly originSummary?: string
  readonly container: HTMLElement
}

export type ChatTurnItemProps = {
  readonly t: Copy
  readonly segmentChat: CordisXSessionProjection
  readonly isHeadSegment: boolean
  readonly prepared: PreparedStitchedTurn
  readonly turn: CordisXSessionProjection['turns'][number]
  readonly scopedTurnId: string
  readonly showFooter: boolean
  readonly suppressInterruptedFooter?: boolean
  readonly canContinueInterrupted?: boolean
  readonly continuedFromInterrupted?: boolean
  readonly onContinueInterrupted?: () => void
  readonly segments: readonly FoldedTurnSegment[]
  readonly codexUserViews: ReadonlyMap<string, ResolvedTurnCodexUserItem>
  readonly highlighted: boolean
  readonly highlightedStepId?: string
  readonly pluginHydrationPending?: boolean
  readonly pluginHydratedReveal?: boolean
  readonly busy: boolean
  readonly multiSelectEnabled: boolean
  readonly multiSelectActive: boolean
  readonly selectedItemIdsKey?: string
  readonly selectedIds?: ReadonlySet<string>
  readonly multiSelectJoinMap?: ReadonlyMap<string, MultiSelectJoinState>
  readonly mcpApps?: Parameters<typeof TurnActivitySegment>[0]['mcpApps']
  readonly resolvedMcpApps: ReadonlyMap<string, ResolvedMcpAppItem>
  readonly onRegisterItemMeta: (scopedItemId: string, meta: TurnMessageMeta) => void
  readonly onCaptureBubbleSelection: (input: CaptureBubbleSelectionInput) => void
  readonly onOpenMessageContextMenu: (input: OpenMessageContextMenuInput) => void
  readonly onOpenActivityContextMenu: (
    turnId: string,
    request: ActivityContextMenuRequest,
    isHeadSegment: boolean,
  ) => void
  readonly onLongPressPointerDown: (scopedItemId: string, event: LongPressPointerEvent) => void
  readonly onLongPressPointerMove: (event: LongPressPointerEvent) => void
  readonly onLongPressPointerEnd: (event: LongPressPointerEvent) => void
  readonly onConsumeSuppressedClick: (scopedItemId: string) => boolean
  readonly onToggleMultiSelect: (scopedItemId: string, shiftKey: boolean) => void
  readonly onEnterMultiSelect: (scopedItemId: string) => void
  readonly onCopyMessage: (text: string) => void
  readonly onQuoteMessage?: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
    readonly turnId?: string
    readonly messageId?: string
  }) => void
  readonly onJumpToQuote?: (quote: ParsedSentQuote, sourceTurnId?: string) => boolean | void
  readonly onCommentMessage?: (target: MessageCommentTarget) => void
  readonly onEditAsDraft?: (candidate: HistoricalDraftCandidate) => void
  readonly delegatedSessionLookup?: DelegatedSessionLookup
  readonly onOpenSession?: (ref: Ref) => Promise<void> | void
  readonly onInspectTurnInTrace?: (turnId: string, preferredStepId?: string) => void
  readonly expandedUserBubbleIds?: ReadonlySet<string>
  readonly onToggleUserBubbleExpanded?: (scopedItemId: string, expanded: boolean) => void
  readonly onOpenMessageFullscreen?: (payload: FullscreenMessagePayload) => void
  readonly onMcpAppMessage?: (
    req: McpAppUiMessageRequest,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  readonly onMcpAppModelContext?: (req: McpAppModelContextUpdateRequest) => Promise<void> | void
}

export const ChatTurnItem = memo(function ChatTurnItem({
  t,
  segmentChat,
  isHeadSegment,
  prepared,
  turn,
  scopedTurnId,
  showFooter,
  suppressInterruptedFooter = false,
  canContinueInterrupted = false,
  continuedFromInterrupted = false,
  onContinueInterrupted,
  segments,
  codexUserViews,
  highlighted,
  highlightedStepId,
  pluginHydrationPending = false,
  pluginHydratedReveal = false,
  busy,
  multiSelectEnabled,
  multiSelectActive,
  selectedIds,
  multiSelectJoinMap,
  mcpApps,
  resolvedMcpApps,
  onRegisterItemMeta,
  onCaptureBubbleSelection,
  onOpenMessageContextMenu,
  onOpenActivityContextMenu,
  onLongPressPointerDown,
  onLongPressPointerMove,
  onLongPressPointerEnd,
  onConsumeSuppressedClick,
  onToggleMultiSelect,
  onEnterMultiSelect,
  onCopyMessage,
  onQuoteMessage,
  onJumpToQuote,
  onCommentMessage,
  onEditAsDraft,
  delegatedSessionLookup,
  onOpenSession,
  onInspectTurnInTrace,
  expandedUserBubbleIds,
  onToggleUserBubbleExpanded,
  onOpenMessageFullscreen,
  onMcpAppMessage,
  onMcpAppModelContext,
}: ChatTurnItemProps) {
  const dockRuntime = useConversationDockRuntime()
  const lastRunIndex = segments.findLastIndex(segment => segment.kind === 'activity-run')
  const lastTurnMessageId = resolveLastTurnMessageItemId(turn.items)
  const firstUserItemId = turn.items.find(item => item.kind === 'user-message')?.id

  return (
    <section
      className='cx-turn'
      data-turn-id={scopedTurnId}
      data-state={turn.state}
      data-highlighted={highlighted ? 'true' : undefined}
      tabIndex={-1}
    >
      <div className='cx-turn-items'>
        {segments.map((segment, segmentIndex) => {
          if (segment.kind !== 'message') {
            const segKey = segment.kind === 'activity-run' ? segment.id : segment.item.id
            return (
              <TurnActivitySegment
                key={segKey}
                t={t}
                segment={segment}
                segmentIndex={segmentIndex}
                lastRunIndex={lastRunIndex}
                isTrailingSegment={segmentIndex === segments.length - 1}
                turn={turn}
                isHeadSegment={isHeadSegment}
                highlightedStepId={highlightedStepId}
                pluginHydratedReveal={pluginHydratedReveal}
                mcpApps={mcpApps as Parameters<typeof TurnActivitySegment>[0]['mcpApps']}
                resolvedMcpApps={resolvedMcpApps}
                onCopyMessage={onCopyMessage}
                onOpenActivityContextMenu={onOpenActivityContextMenu}
                onMcpAppMessage={onMcpAppMessage}
                onMcpAppModelContext={onMcpAppModelContext}
              />
            )
          }

          const item = segment.item
          const scopedItemId = scopedSegmentItemKey(segmentChat.ref, item.id, isHeadSegment)
          const codexUserView = item.kind === 'user-message'
            ? codexUserViews.get(item.id)
            : undefined
          if (codexUserView?.suppressed) return null
          const isLastTurnMessage = item.id === lastTurnMessageId
          const envelope = parseMessageEnvelope(item.text ?? '')
          const pendingMessageSignature = pluginHydrationPending
            ? detectPluginTargetedMessageEnvelope(item.text ?? '', envelope)
            : undefined
          if (pendingMessageSignature) {
            return (
              <article
                className='cx-chat-message'
                key={scopedItemId}
                data-role={item.kind}
                data-item-id={scopedItemId}
                data-plugin-message-pending='true'
              >
                <PluginMessageRendererSkeleton signature={pendingMessageSignature} t={t} />
              </article>
            )
          }
          if (isSystemNoticeEnvelope(envelope) && envelope.version !== 'plain') {
            return (
              <article
                className='cx-chat-message'
                key={scopedItemId}
                data-role={item.kind}
                data-item-id={scopedItemId}
                data-envelope-notice='true'
                data-envelope-kind={envelope.header.kind}
              >
                <MessageEnvelopeNoticeRow
                  parsed={envelope}
                  t={t}
                  continuedFromInterrupted={continuedFromInterrupted
                    && item.id === firstUserItemId
                    && isContinueInterruptedEnvelope(envelope)}
                  onCopyRedacted={onCopyMessage}
                />
              </article>
            )
          }

          const { body: rawUnstrippedBody, literal, originSummary } = extractMessageCopyBody(item.text)
          const strippedUserInline = item.kind === 'user-message' && !literal
            ? stripInlineCodexImageTags(rawUnstrippedBody)
            : { text: rawUnstrippedBody, imageCount: 0 }
          const rawBody = strippedUserInline.text
          const codexStructured = codexUserView?.parsed
          const codexImagePreviews = codexUserView?.imagePreviews ?? []
          const envelopeBody = envelope.version === 'plain' ? envelope.raw : envelope.body
          const cleanedEnvelopeBody = item.kind === 'user-message' && !literal
            ? stripInlineCodexImageTags(envelopeBody).text
            : envelopeBody
          const rawDisplayBody = codexStructured ? codexStructured.requestText : cleanedEnvelopeBody
          const inheritedFold = item.kind === 'user-message' && !codexStructured
            ? splitSideInheritedFirstTurn(rawDisplayBody)
            : undefined
          const hasInheritedFold = Boolean(inheritedFold?.contextHeader)
          const displayBody = hasInheritedFold ? inheritedFold!.userMessage : rawDisplayBody
          const body = hasInheritedFold ? inheritedFold!.userMessage : rawBody
          const markdownBody = hasInheritedFold
            ? inheritedFold!.userMessage
            : literal
            ? envelope.raw
            : (cleanedEnvelopeBody || body)
          const hasTextBody = body.trim().length > 0 || hasInheritedFold
          const hasDisplayBody = displayBody.trim().length > 0
          const attachmentSummary = parseUserAttachmentSummary(item)
          const mergedImageCount = Math.max(
            codexUserView?.imageCount ?? attachmentSummary?.images ?? 0,
            strippedUserInline.imageCount,
          )
          const imageCount = mergedImageCount > 0 ? mergedImageCount : undefined
          const imageCountLabel = imageCount !== undefined
            ? (imageCount === 1
              ? t('message.images.one')
              : `${imageCount} ${t('message.images.many')}`)
            : undefined
          const imageSummaryA11y = imageCountLabel
            ? `${imageCountLabel} · ${hasTextBody ? t('message.images.with.text.a11y') : t('message.images.only.a11y')}`
            : undefined
          const userImageDescriptors = item.kind === 'user-message'
            ? extractUserMessageImageDescriptors(item, codexImagePreviews, t('message.images.one'))
            : []
          const roleLabel = item.kind === 'user-message' ? t('user') : t('assistant')
          const articleLabel = imageCountLabel ? `${roleLabel} · ${imageCountLabel}` : roleLabel
          const draftCandidate = extractHistoricalDraftCandidate({ chat: segmentChat, turn, item })
          const messageTimestampMs = resolveMessageTimestamp(item, turn)
          const itemRec = item as unknown as Record<string, unknown>
          const isItemInProgress = itemRec.streaming === true || itemRec.status === 'in-progress'
          const isStreaming = (turn.state === 'in-progress' || isItemInProgress)
            && item.kind === 'assistant-message'
          const messageRole = item.kind as 'user-message' | 'assistant-message'
          if (hasTextBody) {
            onRegisterItemMeta(scopedItemId, {
              sessionRef: segmentChat.ref,
              turnId: turn.id,
              itemId: item.id,
              role: messageRole,
              body,
              originSummary,
            })
          }

          const handleArticleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
            if (!hasTextBody) return
            if (!((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) return
            if (
              event.target instanceof Element
              && event.target.closest('input, textarea, [contenteditable="true"]')
            ) {
              return
            }
            event.preventDefault()
            event.stopPropagation()
            const box = event.currentTarget.getBoundingClientRect()
            const liveSel = typeof window !== 'undefined' ? window.getSelection() : null
            const selRect = liveSel && !liveSel.isCollapsed
                && liveSel.anchorNode && event.currentTarget.contains(liveSel.anchorNode)
              ? measureSelectionRange(liveSel)
              : undefined
            onOpenMessageContextMenu({
              anchor: selRect
                ? { x: selRect.left, y: selRect.bottom + 4 }
                : { x: box.left + 20, y: box.top + 24 },
              sessionRef: segmentChat.ref,
              turnId: turn.id,
              itemId: item.id,
              scopedItemId,
              isHeadSegment,
              role: messageRole,
              roleLabel,
              body,
              displayBody,
              literal,
              markdownBody,
              originSummary,
              timestampMs: messageTimestampMs,
              draftCandidate,
              articleEl: event.currentTarget,
              returnFocusEl: document.activeElement instanceof HTMLElement
                ? document.activeElement
                : event.currentTarget,
            })
          }

          const openFullscreen = hasTextBody && onOpenMessageFullscreen
            ? (returnFocusEl: HTMLElement | null) =>
              onOpenMessageFullscreen({
                id: scopedItemId,
                role: messageRole,
                displayBody,
                copyBody: body,
                literal,
                originSummary,
                timestampMs: messageTimestampMs,
                returnFocusEl,
              })
            : undefined

          const isSelected = selectedIds?.has(scopedItemId) ?? false
          const canMultiSelectItem = multiSelectActive && hasTextBody
          const joinState = canMultiSelectItem && isSelected
            ? multiSelectJoinMap?.get(scopedItemId)
            : undefined
          const hasFollowingActivity = messageRole === 'assistant-message'
            && hasFollowingTurnActivity(segments, segmentIndex)
          const showInlineBar = shouldShowInlineMessageActionBar({
            role: messageRole,
            isLastTurnMessage,
            multiSelectActive,
            turnState: turn.state,
            hasFollowingActivity,
            isStreaming,
          })

          const messageInnerNodes = (
            <>
              {envelope.version !== 'plain' && (
                <MessageEnvelopeHeader
                  parsed={envelope}
                  t={t}
                  currentSessionRef={segmentChat.ref}
                  delegatedSessionLookup={delegatedSessionLookup}
                  onOpenSession={onOpenSession}
                  onCopyRedacted={onCopyMessage}
                />
              )}
              {!hasTextBody && (userImageDescriptors.length > 0 || (imageCountLabel && imageSummaryA11y))
                ? (
                  <UserMessageImages
                    descriptors={userImageDescriptors}
                    fallbackLabel={imageCountLabel}
                    fallbackA11y={imageSummaryA11y}
                    galleryLabel={imageSummaryA11y ?? imageCountLabel ?? t('message.images.one')}
                    closeLabel={t('message.images.lightbox.close')}
                    imagesOnlyBubble
                  />
                )
                : (
                  <>
                    {item.kind === 'user-message'
                      && (userImageDescriptors.length > 0 || (imageCountLabel && imageSummaryA11y)) && (
                      <UserMessageImages
                        descriptors={userImageDescriptors}
                        fallbackLabel={imageCountLabel}
                        fallbackA11y={imageSummaryA11y}
                        galleryLabel={imageSummaryA11y ?? imageCountLabel ?? t('message.images.one')}
                        closeLabel={t('message.images.lightbox.close')}
                      />
                    )}
                    {codexStructured && (
                      <CodexStructuredCommentBadges
                        parsed={codexStructured}
                        imagePreviews={codexImagePreviews}
                        hideThumbnails
                        t={t}
                      />
                    )}
                    {hasInheritedFold && inheritedFold?.contextHeader && (
                      <SideInheritedContextFold
                        header={inheritedFold.contextHeader}
                        body={inheritedFold.contextBody ?? ''}
                        t={t}
                        onOpenParentSession={dockRuntime?.onOpenSessionInMain}
                      />
                    )}
                    {(!codexStructured || hasDisplayBody) && (() => {
                      const onCapture = (container: HTMLElement) => {
                        if (!multiSelectActive) {
                          onCaptureBubbleSelection({
                            sessionRef: segmentChat.ref,
                            turnId: turn.id,
                            itemId: item.id,
                            role: messageRole,
                            body,
                            originSummary,
                            container,
                          })
                        }
                      }
                      const selectableNode = (
                        <div
                          className='cx-message-selectable'
                          onMouseUp={e => onCapture(e.currentTarget)}
                          onKeyUp={e => onCapture(e.currentTarget)}
                          onTouchEnd={e => onCapture(e.currentTarget)}
                        >
                          <MessageContent
                            text={displayBody}
                            literal={literal}
                            streaming={isStreaming}
                            preserveLineBreaks={item.kind === 'user-message' && !literal}
                            parseSentQuotes={item.kind === 'user-message' && !literal}
                            onJumpToQuote={onJumpToQuote
                              ? quote => onJumpToQuote(quote, scopedTurnId)
                              : undefined}
                            t={t}
                          />
                        </div>
                      )
                      return item.kind === 'user-message'
                        ? (
                          <CollapsibleUserBubble
                            messageId={scopedItemId}
                            expanded={expandedUserBubbleIds?.has(scopedItemId) ?? false}
                            onToggleExpanded={next => onToggleUserBubbleExpanded?.(scopedItemId, next)}
                            autoExpand={highlighted || highlightedStepId === item.id}
                            onOpenFullscreen={openFullscreen}
                            multiSelectActive={multiSelectActive}
                            t={t}
                          >
                            {selectableNode}
                          </CollapsibleUserBubble>
                        )
                        : selectableNode
                    })()}
                  </>
                )}
              {showInlineBar && (
                <MessageActionBar
                  t={t}
                  body={body}
                  role={messageRole}
                  originSummary={originSummary}
                  messageId={item.id}
                  timestampMs={messageTimestampMs}
                  disabled={busy}
                  onCopy={onCopyMessage}
                  onQuote={onQuoteMessage
                    ? excerpt =>
                      onQuoteMessage({
                        excerpt,
                        role: messageRole,
                        originSummary,
                        turnId: turn.id,
                        messageId: item.id,
                      })
                    : undefined}
                  onComment={onCommentMessage
                    ? excerpt =>
                      onCommentMessage(
                        buildWholeMessageAnnotationTarget({
                          sessionRef: segmentChat.ref,
                          turnId: turn.id,
                          itemId: item.id,
                          role: messageRole,
                          body: excerpt,
                          ...(originSummary ? { originSummary } : {}),
                        }),
                      )
                    : undefined}
                  onDiscussInSideChat={dockRuntime?.onOpenSideConversation
                    ? excerpt =>
                      dockRuntime.onOpenSideConversation?.({
                        mode: 'new-inherited',
                        focusedMessage: {
                          role: messageRole,
                          body: excerpt,
                          turnId: turn.id,
                          messageId: item.id,
                        },
                      })
                    : undefined}
                  onEditAsDraft={draftCandidate && onEditAsDraft
                    ? () => onEditAsDraft(draftCandidate)
                    : undefined}
                  onEnterMultiSelect={multiSelectEnabled
                    ? () => onEnterMultiSelect(scopedItemId)
                    : undefined}
                  onViewInTrace={isHeadSegment && onInspectTurnInTrace
                    ? () => onInspectTurnInTrace(turn.id, item.id)
                    : undefined}
                  onViewFullscreen={openFullscreen ? () => openFullscreen(null) : undefined}
                />
              )}
            </>
          )

          return (
            <article
              className='cx-chat-message'
              key={scopedItemId}
              data-role={item.kind}
              data-item-id={scopedItemId}
              data-turn-last-message={isLastTurnMessage ? 'true' : undefined}
              data-multiselect={canMultiSelectItem ? 'true' : undefined}
              data-selected={canMultiSelectItem && isSelected ? 'true' : undefined}
              data-multiselect-selected={canMultiSelectItem && isSelected ? 'true' : undefined}
              data-select-join-top={joinState?.top ? 'true' : undefined}
              data-select-join-bottom={joinState?.bottom ? 'true' : undefined}
              aria-label={articleLabel}
              aria-selected={canMultiSelectItem ? isSelected : undefined}
              onPointerDown={event => {
                if (hasTextBody && !multiSelectActive) onLongPressPointerDown(scopedItemId, event)
              }}
              onPointerMove={onLongPressPointerMove}
              onPointerUp={onLongPressPointerEnd}
              onPointerCancel={onLongPressPointerEnd}
              onClick={event => {
                if (!canMultiSelectItem) return
                if (onConsumeSuppressedClick(scopedItemId)) {
                  event.preventDefault()
                  event.stopPropagation()
                  return
                }
                event.preventDefault()
                onToggleMultiSelect(scopedItemId, event.shiftKey)
              }}
              onKeyDown={handleArticleKeyDown}
              onContextMenu={event => {
                if (multiSelectActive || !hasTextBody || event.shiftKey) return
                if (
                  event.target instanceof Element
                  && event.target.closest('input, textarea, [contenteditable="true"]')
                ) {
                  return
                }
                event.preventDefault()
                onOpenMessageContextMenu({
                  anchor: { x: event.clientX, y: event.clientY },
                  sessionRef: segmentChat.ref,
                  turnId: turn.id,
                  itemId: item.id,
                  scopedItemId,
                  isHeadSegment,
                  role: messageRole,
                  roleLabel,
                  body,
                  displayBody,
                  literal,
                  markdownBody,
                  originSummary,
                  timestampMs: messageTimestampMs,
                  draftCandidate,
                  articleEl: event.currentTarget,
                  returnFocusEl: document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null,
                })
              }}
            >
              {canMultiSelectItem
                ? (
                  <>
                    <button
                      type='button'
                      role='checkbox'
                      className='cx-msg-select-check'
                      aria-checked={isSelected}
                      aria-label={isSelected
                        ? t('multiselect.checkbox.unselect')
                        : t('multiselect.checkbox.select')}
                      onClick={event => {
                        event.stopPropagation()
                        onToggleMultiSelect(scopedItemId, event.shiftKey)
                      }}
                    >
                      <CheckGlyphIcon />
                    </button>
                    <div className='cx-msg-select-content' data-role={item.kind}>
                      {messageInnerNodes}
                    </div>
                  </>
                )
                : messageInnerNodes}
            </article>
          )
        })}
      </div>
      {showFooter && (
        <TurnRunningIndicator
          prepared={prepared}
          t={t}
          suppressInterrupted={suppressInterruptedFooter}
          canContinueInterrupted={canContinueInterrupted}
          busy={busy}
          onContinueInterrupted={onContinueInterrupted}
        />
      )}
    </section>
  )
})
