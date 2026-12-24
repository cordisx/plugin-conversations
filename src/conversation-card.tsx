import {
  type DOMAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useRef,
  useState,
} from 'cordisx/react'
import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { Icon, StatusBadge } from 'cordisx/ui'
import { attachCardGestureController, type CardGestureController } from './card-gesture-controller.js'
import { CoordinatorTaskBadge } from './channel-task-ui.js'
import type { CardMenuAnchor } from './conversation-card-menu.js'
import { createInlineArchiveConfirmController, type InlineArchiveConfirmController } from './inline-archive-confirm.js'
import { type Copy, stateLabel } from './locales.js'
import { formatMeshPeerTooltip, type MeshPeerDescriptor } from './mesh-peer-meta.js'
import { MeshNodeBadge } from './mesh-peer-ui.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { PINNED_SECTION_ID } from './organization.js'
import { displayTitle } from './prefix.js'
import { workspaceDisplayName } from './runtime-targets.js'
import { buildSessionStatusIndicator } from './session-status.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]

const ACTION_BUTTON_WIDTH = 28
const ACTION_TRAY_PADDING = 8
const ARCHIVE_CONFIRM_EXTRA_WIDTH = 48

type Props = {
  readonly t: Copy
  readonly session: CordisXSessionSummary
  readonly sessionProjection?: CordisXSessionProjection
  readonly customTitle?: string
  readonly sectionId: string
  readonly cardIndex: number
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly meshPeer?: MeshPeerDescriptor
  readonly isSelected: boolean
  readonly isMultiSelected?: boolean
  readonly isOpenInSplit?: boolean
  readonly isPinned: boolean
  readonly tags: readonly string[]
  readonly isSwipedOpen: boolean
  readonly isMenuOpen: boolean
  readonly isDraggingSource: boolean
  readonly dropIndicator: 'before' | 'after' | null
  readonly canTaskControl: boolean
  readonly canDrag: boolean
  readonly canMoveUp: boolean
  readonly canMoveDown: boolean
  readonly busy: boolean
  readonly onSelect: () => void
  readonly onMultiSelectClick?: (mode: 'toggle' | 'range') => void
  readonly onOpenInSplit?: () => void
  readonly onTogglePin: () => void
  readonly onArchiveOrRestore: () => void
  readonly onSwipeOpenChange: (open: boolean) => void
  readonly onOpenMenu: (anchor: CardMenuAnchor) => void
  readonly onStartDrag: (input: { pointerId: number; x: number; y: number }) => void
  readonly onMoveDelta: (delta: -1 | 1) => void
  readonly coordinatorTasks?: {
    readonly activeCount: number
    readonly totalCount: number
    readonly collapsed: boolean
    readonly onToggleCollapsed?: () => void
  }
}

export function ConversationCard({
  t,
  session,
  sessionProjection,
  customTitle,
  sectionId,
  cardIndex,
  runtime,
  meshPeer,
  isSelected,
  isMultiSelected = false,
  isOpenInSplit = false,
  isPinned,
  tags,
  isSwipedOpen,
  isMenuOpen,
  isDraggingSource,
  dropIndicator,
  canTaskControl,
  canDrag,
  canMoveUp,
  canMoveDown,
  busy,
  onSelect,
  onMultiSelectClick,
  onOpenInSplit,
  onTogglePin,
  onArchiveOrRestore,
  onSwipeOpenChange,
  onOpenMenu,
  onStartDrag,
  onMoveDelta,
  coordinatorTasks,
}: Props) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const rowBtnRef = useRef<HTMLButtonElement>(null)
  const archiveBtnRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const controllerRef = useRef<CardGestureController | null>(null)
  const archiveConfirmRef = useRef<InlineArchiveConfirmController | null>(null)
  const suppressClickUntilRef = useRef(0)

  const [dragSwipeOffset, setDragSwipeOffset] = useState<number | null>(null)
  const [longPressArmed, setLongPressArmed] = useState(false)
  const [confirmingArchive, setConfirmingArchive] = useState(false)

  const showArchiveAction = canTaskControl && (session.state === 'active' || session.state === 'archived')
  const requiresArchiveConfirm = session.state === 'active'
  const showCoordinatorBadge = Boolean(
    coordinatorTasks && (coordinatorTasks.activeCount > 0 || coordinatorTasks.totalCount > 0),
  )
  const actionCount = showArchiveAction ? 3 : 2
  const maxSwipeOffset = actionCount * ACTION_BUTTON_WIDTH + ACTION_TRAY_PADDING
    + (confirmingArchive ? ARCHIVE_CONFIRM_EXTRA_WIDTH : 0)

  const activeSwipeOffset = dragSwipeOffset !== null ? dragSwipeOffset : (isSwipedOpen ? maxSwipeOffset : 0)

  const latestRef = useRef({
    canDrag,
    isSwipedOpen,
    maxSwipeOffset,
    onArchiveOrRestore,
    onSwipeOpenChange,
    onOpenMenu,
    onStartDrag,
  })
  latestRef.current = {
    canDrag,
    isSwipedOpen,
    maxSwipeOffset,
    onArchiveOrRestore,
    onSwipeOpenChange,
    onOpenMenu,
    onStartDrag,
  }

  if (!archiveConfirmRef.current) {
    archiveConfirmRef.current = createInlineArchiveConfirmController({
      onArmedChange: setConfirmingArchive,
      onConfirm: () => {
        latestRef.current.onSwipeOpenChange(false)
        latestRef.current.onArchiveOrRestore()
      },
    })
  }

  useEffect(() => () => {
    archiveConfirmRef.current?.dispose()
  }, [])

  const sessionIdentity = `${session.ref.providerId}:${session.ref.remoteSessionId}`
  useEffect(() => {
    archiveConfirmRef.current?.disarm()
  }, [sessionIdentity])

  useEffect(() => {
    if (busy || !showArchiveAction || !requiresArchiveConfirm || isMenuOpen || isDraggingSource) {
      archiveConfirmRef.current?.disarm()
    }
  }, [busy, showArchiveAction, requiresArchiveConfirm, isMenuOpen, isDraggingSource])

  useEffect(() => {
    if (!confirmingArchive || typeof document === 'undefined') return
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (archiveConfirmRef.current?.handleEscape()) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      const inside = Boolean(target && archiveBtnRef.current?.contains(target))
      archiveConfirmRef.current?.handleOutsidePointerDown(inside)
    }
    document.addEventListener('keydown', handleDocumentKeyDown, true)
    document.addEventListener('pointerdown', handleDocumentPointerDown, true)
    return () => {
      document.removeEventListener('keydown', handleDocumentKeyDown, true)
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true)
    }
  }, [confirmingArchive])

  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface || typeof window === 'undefined') return
    const controller = attachCardGestureController({
      surface,
      win: window,
      getConfig: () => ({
        canDrag: latestRef.current.canDrag,
        isSwipedOpen: latestRef.current.isSwipedOpen,
        maxSwipeOffset: latestRef.current.maxSwipeOffset,
      }),
      callbacks: {
        onLongPressArmedChange: setLongPressArmed,
        onSwipeOffsetChange: setDragSwipeOffset,
        onSwipeOpenChange: open => latestRef.current.onSwipeOpenChange(open),
        onOpenMenu: ({ x, y }) =>
          latestRef.current.onOpenMenu({
            x,
            y,
            restoreFocus: () => rowBtnRef.current?.focus(),
          }),
        onStartDrag: input => latestRef.current.onStartDrag(input),
        onSuppressClick: () => {
          suppressClickUntilRef.current = Date.now() + 450
        },
      },
    })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [])

  const handlePointerDown = (event: DivPointerEvent) => {
    controllerRef.current?.handlePointerDown(event)
  }

  const handleRowClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    archiveConfirmRef.current?.disarm()
    if (Date.now() < suppressClickUntilRef.current) return
    if (isSwipedOpen) {
      onSwipeOpenChange(false)
      return
    }
    if ((event.metaKey || event.ctrlKey) && onMultiSelectClick) {
      event.preventDefault()
      onMultiSelectClick('toggle')
      return
    }
    if (event.shiftKey && onMultiSelectClick) {
      event.preventDefault()
      onMultiSelectClick('range')
      return
    }
    if ((event.metaKey || event.ctrlKey) && onOpenInSplit) {
      event.preventDefault()
      onOpenInSplit()
      return
    }
    onSelect()
  }

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    controllerRef.current?.handleContextMenu(event)
  }

  const handleRowKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      const rect = rowBtnRef.current?.getBoundingClientRect()
      onOpenMenu({
        x: rect ? rect.right - 16 : 24,
        y: rect ? rect.bottom + 4 : 24,
        restoreFocus: () => rowBtnRef.current?.focus(),
      })
      return
    }
    if (event.altKey && event.key === 'ArrowUp' && canMoveUp) {
      event.preventDefault()
      onMoveDelta(-1)
      return
    }
    if (event.altKey && event.key === 'ArrowDown' && canMoveDown) {
      event.preventDefault()
      onMoveDelta(1)
    }
  }

  const native = readNativeSessionMetadata(session)
  const title = customTitle || displayTitle(session.title, session.ref.remoteSessionId)
  const effectiveRuntimeName = runtime?.runtimeLabel ?? native.runtimeLabel
  const statusIndicator = buildSessionStatusIndicator({
    session,
    projection: sessionProjection,
    runtimeName: effectiveRuntimeName,
    t,
  })
  const projectHint = native.projectName || workspaceDisplayName(session.cwd)
  const meshPeerHint = meshPeer ? formatMeshPeerTooltip(meshPeer, t) : undefined
  const rowTooltip = [
    title,
    meshPeerHint,
    statusIndicator.label,
    effectiveRuntimeName,
    projectHint,
    session.model.modelId,
  ].filter(Boolean).join(' · ')
  const firstTag = tags[0]
  const extraTagCount = tags.length > 1 ? tags.length - 1 : 0
  const archiveLabel = session.state === 'archived' ? t('card.restore') : t('card.archive')
  const showPinMark = isPinned && sectionId !== PINNED_SECTION_ID

  return (
    <div
      className='cx-conversation-item'
      data-selected={isSelected ? 'true' : undefined}
      data-multi-selected={isMultiSelected ? 'true' : undefined}
      data-pane-state={isSelected ? 'focused' : isOpenInSplit ? 'open' : undefined}
      data-swiped={activeSwipeOffset > 0 ? 'true' : undefined}
      data-swiping={dragSwipeOffset !== null ? 'true' : undefined}
      data-menu-open={isMenuOpen ? 'true' : undefined}
      data-confirming-archive={confirmingArchive ? 'true' : undefined}
      data-long-press={longPressArmed ? 'true' : undefined}
      data-dragging-source={isDraggingSource ? 'true' : undefined}
      data-drop-card='true'
      data-section-id={sectionId}
      data-card-index={cardIndex}
      data-action-count={actionCount}
      data-channel-role={native.channelTask?.role}
      data-has-coord-badge={showCoordinatorBadge ? 'true' : undefined}
      data-mesh-node={meshPeer?.nodeId}
      data-mesh-offline={meshPeer && !meshPeer.available ? 'true' : undefined}
      onContextMenu={handleContextMenu}
      onMouseEnter={() => archiveConfirmRef.current?.handleRowMouseEnter()}
      onMouseLeave={() => archiveConfirmRef.current?.handleRowMouseLeave()}
    >
      {dropIndicator === 'before' && <div className='cx-drop-indicator cx-drop-indicator-before' aria-hidden='true' />}
      <div
        ref={surfaceRef}
        className='cx-row-surface'
        data-has-coord-badge={showCoordinatorBadge ? 'true' : undefined}
        style={activeSwipeOffset > 0 ? { transform: `translateX(${-activeSwipeOffset}px)` } : undefined}
        onPointerDown={handlePointerDown}
        onLostPointerCapture={() => controllerRef.current?.cancel()}
      >
        <button
          ref={rowBtnRef}
          type='button'
          className='cx-conversation-row'
          data-multi-selected={isMultiSelected ? 'true' : undefined}
          data-pane-state={isSelected ? 'focused' : isOpenInSplit ? 'open' : undefined}
          draggable={false}
          aria-pressed={isSelected}
          aria-current={isSelected ? 'page' : undefined}
          onClick={handleRowClick}
          onKeyDown={handleRowKeyDown}
        >
          <SessionRuntimeStatusIcon
            t={t}
            session={session}
            projection={sessionProjection}
            runtime={runtime}
            placement='right'
            size={16}
          />
          <span className='cx-row-title-wrap' title={rowTooltip}>
            <span className='cx-row-title'>{title}</span>
            {showPinMark && (
              <Icon
                name='host:pinned'
                className='cx-row-pin-mark'
                aria-label={t('group.pinned')}
              />
            )}
          </span>
          {(meshPeer || firstTag || session.state !== 'active') && (
            <span className='cx-row-trailing'>
              {meshPeer && <MeshNodeBadge t={t} peer={meshPeer} variant='card' />}
              {firstTag && (
                <span className='cx-row-tags' aria-label={t('tags.heading')}>
                  <span className='cx-row-tag-pill'>{firstTag}</span>
                  {extraTagCount > 0 && <span className='cx-row-tag-pill'>+{extraTagCount}</span>}
                </span>
              )}
              {session.state !== 'active' && (
                <StatusBadge tone={session.state === 'archived' ? 'neutral' : 'warning'}>
                  {stateLabel(session.state, t)}
                </StatusBadge>
              )}
            </span>
          )}
        </button>
        {showCoordinatorBadge && coordinatorTasks && (
          <CoordinatorTaskBadge
            t={t}
            activeCount={coordinatorTasks.activeCount}
            totalCount={coordinatorTasks.totalCount}
            collapsed={coordinatorTasks.collapsed}
            onToggleCollapsed={coordinatorTasks.onToggleCollapsed
              ? () => {
                archiveConfirmRef.current?.disarm()
                onSwipeOpenChange(false)
                coordinatorTasks.onToggleCollapsed?.()
              }
              : undefined}
          />
        )}
      </div>

      <div
        className='cx-row-actions'
        role='group'
        aria-label={t('card.actions')}
        data-open={activeSwipeOffset > 0 || isMenuOpen || confirmingArchive ? 'true' : undefined}
        data-confirming={confirmingArchive ? 'true' : undefined}
      >
        <button
          type='button'
          className='cx-row-action-btn'
          aria-label={isPinned ? t('card.unpin') : t('card.pin')}
          title={isPinned ? t('card.unpin') : t('card.pin')}
          aria-pressed={isPinned}
          onClick={event => {
            event.stopPropagation()
            archiveConfirmRef.current?.disarm()
            onSwipeOpenChange(false)
            onTogglePin()
          }}
        >
          <Icon name={isPinned ? 'host:pinned' : 'host:pin'} className='cx-row-action-icon' aria-hidden='true' />
        </button>
        {showArchiveAction && (
          <button
            ref={archiveBtnRef}
            type='button'
            className='cx-row-action-btn cx-row-action-archive'
            disabled={busy}
            data-confirming={confirmingArchive ? 'true' : undefined}
            aria-label={confirmingArchive ? t('card.archive.confirm.aria') : archiveLabel}
            title={confirmingArchive ? t('card.archive.confirm.aria') : archiveLabel}
            onClick={event => {
              event.stopPropagation()
              archiveConfirmRef.current?.press({
                requiresConfirmation: requiresArchiveConfirm,
                disabled: busy,
              })
            }}
            onBlur={event => {
              const related = event.relatedTarget as Node | null
              const inside = Boolean(related && event.currentTarget.contains(related))
              archiveConfirmRef.current?.handleButtonBlur(inside)
            }}
          >
            <Icon
              name={session.state === 'archived' ? 'host:restore' : 'host:archive'}
              className='cx-row-action-icon'
              aria-hidden='true'
            />
            {confirmingArchive && <span className='cx-row-action-confirm-label'>{t('card.archive.confirm')}</span>}
          </button>
        )}
        <button
          ref={moreBtnRef}
          type='button'
          className='cx-row-action-btn'
          aria-label={t('card.more')}
          title={t('card.more')}
          aria-haspopup='menu'
          aria-expanded={isMenuOpen}
          onClick={event => {
            event.stopPropagation()
            archiveConfirmRef.current?.disarm()
            const rect = event.currentTarget.getBoundingClientRect()
            onSwipeOpenChange(false)
            onOpenMenu({
              x: rect.right - 180,
              y: rect.bottom + 4,
              restoreFocus: () => moreBtnRef.current?.focus(),
            })
          }}
        >
          <Icon name='host:more' className='cx-row-action-icon' aria-hidden='true' />
        </button>
      </div>
      {dropIndicator === 'after' && <div className='cx-drop-indicator cx-drop-indicator-after' aria-hidden='true' />}
    </div>
  )
}
