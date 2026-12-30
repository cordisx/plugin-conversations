import type { CordisXPlatformSessionRef } from 'cordisx/contracts'
import type { ActivityContextMenuRequest } from './activity-run-group.js'
import type { HistoricalDraftCandidate } from './edit-as-draft.js'
import type { Copy } from './locales.js'
import {
  CodeIcon,
  CommentIcon,
  CopyIcon,
  EditDraftIcon,
  ExpandToggleIcon,
  FullscreenIcon,
  MarkdownIcon,
  MultiSelectIcon,
  QuoteIcon,
  TraceAnalyticsIcon,
} from './message-action-icons.js'
import { buildWholeMessageAnnotationTarget } from './message-annotations.js'
import type { ContextMenuAction } from './message-context-menu.js'
import {
  extractFencedCodeBlocks,
  type MessageCommentTarget,
  type ResolvedSelectionAnchor,
} from './message-interactions.js'
import { extractActivityCopyParts } from './trace-analytics.js'

export type MessageContextMenuInput = {
  readonly t: Copy
  readonly sessionRef: CordisXPlatformSessionRef
  readonly turnId: string
  readonly itemId: string
  readonly role: 'user-message' | 'assistant-message'
  readonly body: string
  readonly markdownBody: string
  readonly originSummary?: string
  readonly draftCandidate?: HistoricalDraftCandidate
  readonly selectedExcerpt?: string
  readonly selectedAnchor?: ResolvedSelectionAnchor
  readonly busy: boolean
  readonly onCopy: (text: string) => void
  readonly onQuote?: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
  }) => void
  readonly onComment?: (target: MessageCommentTarget) => void
  readonly onClearSelection: () => void
  readonly onEditAsDraft?: (candidate: HistoricalDraftCandidate) => void
  readonly onEnterMultiSelect?: (itemId: string) => void
  readonly onInspectTurnInTrace?: (turnId: string, preferredStepId?: string) => void
  readonly onViewFullscreen?: () => void
}

/** Build right-click context menu actions for any user or assistant message inside a turn. */
export function buildMessageContextMenuItems(input: MessageContextMenuInput): readonly ContextMenuAction[] {
  const {
    t,
    sessionRef,
    turnId,
    itemId,
    role,
    body,
    markdownBody,
    originSummary,
    draftCandidate,
    selectedExcerpt,
    selectedAnchor,
    busy,
    onCopy,
    onQuote,
    onComment,
    onClearSelection,
    onEditAsDraft,
    onEnterMultiSelect,
    onInspectTurnInTrace,
    onViewFullscreen,
  } = input

  const codeBlocks = extractFencedCodeBlocks(body)
  const items: ContextMenuAction[] = []

  if (selectedExcerpt) {
    const excerpt = selectedExcerpt
    const anchor = selectedAnchor
    items.push(
      {
        id: 'copy-selection',
        label: t('message.copy.selection'),
        icon: <CopyIcon />,
        onSelect: () => onCopy(excerpt),
      },
      ...(onQuote
        ? [{
          id: 'quote-selection',
          label: t('message.quote.selection'),
          icon: <QuoteIcon />,
          disabled: busy,
          onSelect: () => {
            onQuote({ excerpt, role, originSummary })
            onClearSelection()
          },
        }]
        : []),
      ...(onComment
        ? [{
          id: 'comment-selection',
          label: t('message.comment.selection'),
          icon: <CommentIcon />,
          disabled: busy,
          onSelect: () => {
            onComment({
              sessionRef,
              turnId,
              itemId,
              role,
              excerpt,
              ...(originSummary ? { originSummary } : {}),
              ...(anchor?.startOffset !== undefined && anchor.endOffset !== undefined
                ? { startOffset: anchor.startOffset, endOffset: anchor.endOffset }
                : {}),
              ...(anchor?.occurrenceIndex !== undefined && anchor.occurrenceCount !== undefined
                ? { occurrenceIndex: anchor.occurrenceIndex, occurrenceCount: anchor.occurrenceCount }
                : {}),
              ...(anchor?.occurrenceContext ? { occurrenceContext: anchor.occurrenceContext } : {}),
            })
            onClearSelection()
          },
        }]
        : []),
    )
  }

  items.push(
    {
      id: 'copy',
      label: t('message.copy'),
      icon: <CopyIcon />,
      dividerBefore: selectedExcerpt !== undefined,
      onSelect: () => onCopy(body),
    },
    {
      id: 'copy-markdown',
      label: t('message.copy.markdown'),
      icon: <MarkdownIcon />,
      onSelect: () => onCopy(markdownBody),
    },
    ...(codeBlocks.length > 0
      ? [{
        id: 'copy-code',
        label: t('message.copy.code'),
        icon: <CodeIcon />,
        onSelect: () => onCopy(codeBlocks.join('\n\n')),
      }]
      : []),
    ...(onQuote
      ? [{
        id: 'quote',
        label: t('message.quote'),
        icon: <QuoteIcon />,
        disabled: busy,
        onSelect: () => onQuote({ excerpt: body, role, originSummary }),
      }]
      : []),
    ...(onComment
      ? [{
        id: 'comment',
        label: t('message.comment'),
        icon: <CommentIcon />,
        disabled: busy,
        onSelect: () =>
          onComment(
            buildWholeMessageAnnotationTarget({
              sessionRef,
              turnId,
              itemId,
              role,
              body,
              ...(originSummary ? { originSummary } : {}),
            }),
          ),
      }]
      : []),
    ...(draftCandidate && onEditAsDraft
      ? [{
        id: 'edit-draft',
        label: t('message.edit.draft'),
        icon: <EditDraftIcon />,
        disabled: busy,
        onSelect: () => onEditAsDraft(draftCandidate),
      }]
      : []),
    ...(onEnterMultiSelect
      ? [{
        id: 'multi-select',
        label: t('multiselect.enter'),
        icon: <MultiSelectIcon />,
        dividerBefore: true,
        onSelect: () => onEnterMultiSelect(itemId),
      }]
      : []),
    ...(onInspectTurnInTrace
      ? [{
        id: 'view-in-trace',
        label: t('message.view.in.trace'),
        icon: <TraceAnalyticsIcon />,
        dividerBefore: !onEnterMultiSelect,
        onSelect: () => onInspectTurnInTrace(turnId, itemId),
      }]
      : []),
    ...(onViewFullscreen
      ? [{
        id: 'view-fullscreen',
        label: t('message.fullscreen'),
        icon: <FullscreenIcon />,
        dividerBefore: !onEnterMultiSelect && !onInspectTurnInTrace,
        onSelect: onViewFullscreen,
      }]
      : []),
  )

  return items
}

export type ActivityContextMenuBuilderInput = {
  readonly t: Copy
  readonly turnId: string
  readonly request: ActivityContextMenuRequest
  readonly busy: boolean
  readonly isToolKeptUnfolded?: (toolName: string) => boolean
  readonly onToggleKeepToolUnfolded?: (toolName: string) => void
  readonly onOpenFoldingRules?: () => void
  readonly onCopy: (text: string) => void
  readonly onQuote?: (input: {
    readonly excerpt: string
    readonly role: 'user-message' | 'assistant-message'
    readonly originSummary?: string
  }) => void
  readonly onLocateStepInTrace?: (turnId: string, stepId: string) => void
}

/** Build right-click context menu actions for tool call and reasoning rows (run headers & individual steps). */
export function buildActivityContextMenuItems(
  input: ActivityContextMenuBuilderInput,
): readonly ContextMenuAction[] {
  const {
    t,
    turnId,
    request,
    busy,
    isToolKeptUnfolded,
    onToggleKeepToolUnfolded,
    onOpenFoldingRules,
    onCopy,
    onQuote,
    onLocateStepInTrace,
  } = input
  const items: ContextMenuAction[] = []

  if (request.onToggleExpand) {
    const toggleExpand = request.onToggleExpand
    items.push({
      id: 'toggle-expand',
      label: request.expanded ? t('activity.collapse') : t('activity.expand'),
      icon: <ExpandToggleIcon />,
      onSelect: toggleExpand,
    })
  }

  const pushToolFoldingActions = (toolName: string | undefined) => {
    if (toolName && onToggleKeepToolUnfolded) {
      const kept = isToolKeptUnfolded?.(toolName) ?? false
      items.push({
        id: 'toggle-keep-unfolded',
        label: kept ? t('activity.restore.folded') : t('activity.keep.unfolded'),
        icon: <ExpandToggleIcon />,
        dividerBefore: true,
        onSelect: () => onToggleKeepToolUnfolded(toolName),
      })
    }
    if (onOpenFoldingRules) {
      items.push({
        id: 'manage-folding-rules',
        label: t('activity.manage.folding'),
        icon: <CodeIcon />,
        dividerBefore: !(toolName && onToggleKeepToolUnfolded),
        onSelect: onOpenFoldingRules,
      })
    }
  }

  if (request.targetKind === 'step' && request.entry) {
    const { item, projection } = request.entry
    const parts = extractActivityCopyParts(item, projection)
    const isReasoning = projection.kind === 'reasoning'
    items.push({
      id: isReasoning ? 'copy-reasoning' : 'copy-tool',
      label: isReasoning ? t('activity.copy.reasoning') : t('activity.copy.tool'),
      icon: <CopyIcon />,
      dividerBefore: items.length > 0,
      onSelect: () => onCopy(parts.inputText),
    })
    if (parts.outputText && projection.kind === 'tool') {
      const outputText = parts.outputText
      items.push({
        id: 'copy-output',
        label: t('activity.copy.output'),
        icon: <CodeIcon />,
        onSelect: () => onCopy(outputText),
      })
    }
    items.push(
      {
        id: 'copy-summary',
        label: t('activity.copy.summary'),
        icon: <MarkdownIcon />,
        onSelect: () => onCopy(parts.fullText),
      },
      ...(onQuote
        ? [{
          id: 'quote-step',
          label: t('activity.quote'),
          icon: <QuoteIcon />,
          disabled: busy,
          onSelect: () =>
            onQuote({
              excerpt: parts.fullText,
              role: 'assistant-message',
              originSummary: projection.name ?? projection.kind,
            }),
        }]
        : []),
    )
    if (projection.kind === 'tool') {
      pushToolFoldingActions(projection.name)
    } else if (onOpenFoldingRules) {
      pushToolFoldingActions(undefined)
    }
    if (onLocateStepInTrace) {
      items.push({
        id: 'locate-in-trace',
        label: t('activity.locate.trace'),
        icon: <TraceAnalyticsIcon />,
        dividerBefore: true,
        onSelect: () => onLocateStepInTrace(turnId, item.id),
      })
    }
    return items
  }

  // Collapsed or expanded ActivityRunGroup header
  const firstEntry = request.entries[0]
  const summaryLines = request.entries.map(entry => {
    const parts = extractActivityCopyParts(entry.item, entry.projection)
    return parts.fullText
  })
  const fullSummary = summaryLines.join('\n\n')
  const firstParts = firstEntry ? extractActivityCopyParts(firstEntry.item, firstEntry.projection) : undefined
  const isSingleReasoning = request.entries.length === 1 && firstEntry?.projection.kind === 'reasoning'

  if (firstParts) {
    items.push({
      id: isSingleReasoning ? 'copy-reasoning' : 'copy-tool',
      label: isSingleReasoning ? t('activity.copy.reasoning') : t('activity.copy.tool'),
      icon: <CopyIcon />,
      dividerBefore: items.length > 0,
      onSelect: () => onCopy(firstParts.inputText),
    })
    if (firstParts.outputText && !isSingleReasoning && request.entries.length === 1) {
      const outputText = firstParts.outputText
      items.push({
        id: 'copy-output',
        label: t('activity.copy.output'),
        icon: <CodeIcon />,
        onSelect: () => onCopy(outputText),
      })
    }
  }

  if (fullSummary) {
    items.push(
      {
        id: 'copy-summary',
        label: t('activity.copy.summary'),
        icon: <MarkdownIcon />,
        onSelect: () => onCopy(fullSummary),
      },
      ...(onQuote
        ? [{
          id: 'quote-step',
          label: t('activity.quote'),
          icon: <QuoteIcon />,
          disabled: busy,
          onSelect: () =>
            onQuote({
              excerpt: fullSummary,
              role: 'assistant-message',
              originSummary: request.summaryLabel,
            }),
        }]
        : []),
    )
  }

  pushToolFoldingActions(
    request.entries.length === 1 && firstEntry?.projection.kind === 'tool' ? firstEntry.projection.name : undefined,
  )

  if (onLocateStepInTrace && firstEntry) {
    items.push({
      id: 'locate-in-trace',
      label: t('activity.locate.trace'),
      icon: <TraceAnalyticsIcon />,
      dividerBefore: true,
      onSelect: () => onLocateStepInTrace(turnId, firstEntry.item.id),
    })
  }

  return items
}
