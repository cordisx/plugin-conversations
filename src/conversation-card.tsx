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
import type { CardMenuAnchor } from './conversation-card-menu.js'
import { type Copy, stateLabel } from './locales.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import { PINNED_SECTION_ID } from './organization.js'
import { displayTitle } from './prefix.js'
import { workspaceDisplayName } from './runtime-targets.js'
import { buildSessionStatusIndicator } from './session-status.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'

type DivPointerEvent = Parameters<NonNullable<DOMAttributes<HTMLDivElement>['onPointerDown']>>[0]

const ACTION_BUTTON_WIDTH = 28
const ACTION_TRAY_PADDING = 8

type Props = {
  readonly t: Copy
  readonly session: CordisXSessionSummary
  readonly sessionProjection?: CordisXSessionProjection
  readonly customTitle?: string
  readonly sectionId: string
  readonly cardIndex: number
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly isSelected: boolean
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
  readonly onTogglePin: () => void
  readonly onArchiveOrRestore: () => void
  readonly onSwipeOpenChange: (open: boolean) => void
  readonly onOpenMenu: (anchor: CardMenuAnchor) => void
  readonly onStartDrag: (input: { pointerId: number; x: number; y: number }) => void
  readonly onMoveDelta: (delta: -1 | 1) => void
}

export function ConversationCard({
  t,
  session,
  sessionProjection,
  customTitle,
  sectionId,
  cardIndex,
  runtime,
  isSelected,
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
  onTogglePin,
  onArchiveOrRestore,
  onSwipeOpenChange,
  onOpenMenu,
  onStartDrag,
  onMoveDelta,
}: Props) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const rowBtnRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const controllerRef = useRef<CardGestureController | null>(null)
  const suppressClickUntilRef = useRef(0)

  const showArchiveAction = canTaskControl && (session.state === 'active' || session.state === 'archived')
  const actionCount = showArchiveAction ? 3 : 2
  const maxSwipeOffset = actionCount * ACTION_BUTTON_WIDTH + ACTION_TRAY_PADDING

  const [dragSwipeOffset, setDragSwipeOffset] = useState<number | null>(null)
  const [longPressArmed, setLongPressArmed] = useState(false)

  const activeSwipeOffset = dragSwipeOffset !== null ? dragSwipeOffset : (isSwipedOpen ? maxSwipeOffset : 0)

  const latestRef = useRef({
    canDrag,
    isSwipedOpen,
    maxSwipeOffset,
    onSwipeOpenChange,
    onOpenMenu,
    onStartDrag,
  })
  latestRef.current = {
    canDrag,
    isSwipedOpen,
    maxSwipeOffset,
    onSwipeOpenChange,
    onOpenMenu,
    onStartDrag,
  }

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

  const handleRowClick = () => {
    if (Date.now() < suppressClickUntilRef.current) return
    if (isSwipedOpen) {
      onSwipeOpenChange(false)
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
  const rowTooltip = [
    title,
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
      data-swiped={activeSwipeOffset > 0 ? 'true' : undefined}
      data-swiping={dragSwipeOffset !== null ? 'true' : undefined}
      data-menu-open={isMenuOpen ? 'true' : undefined}
      data-long-press={longPressArmed ? 'true' : undefined}
      data-dragging-source={isDraggingSource ? 'true' : undefined}
      data-drop-card='true'
      data-section-id={sectionId}
      data-card-index={cardIndex}
      data-action-count={actionCount}
      onContextMenu={handleContextMenu}
    >
      {dropIndicator === 'before' && <div className='cx-drop-indicator cx-drop-indicator-before' aria-hidden='true' />}
      <div
        ref={surfaceRef}
        className='cx-row-surface'
        style={activeSwipeOffset > 0 ? { transform: `translateX(${-activeSwipeOffset}px)` } : undefined}
        onPointerDown={handlePointerDown}
        onLostPointerCapture={() => controllerRef.current?.cancel()}
      >
        <button
          ref={rowBtnRef}
          type='button'
          className='cx-conversation-row'
          draggable={false}
          aria-pressed={isSelected}
          aria-current={isSelected ? 'page' : undefined}
          title={rowTooltip}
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
          <span className='cx-row-title-wrap'>
            <span className='cx-row-title'>{title}</span>
            {showPinMark && (
              <Icon
                name='host:pinned'
                className='cx-row-pin-mark'
                aria-label={t('group.pinned')}
              />
            )}
          </span>
          {(firstTag || session.state !== 'active') && (
            <span className='cx-row-trailing'>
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
      </div>

      <div
        className='cx-row-actions'
        role='group'
        aria-label={t('card.actions')}
        data-open={activeSwipeOffset > 0 || isMenuOpen ? 'true' : undefined}
      >
        <button
          type='button'
          className='cx-row-action-btn'
          aria-label={isPinned ? t('card.unpin') : t('card.pin')}
          title={isPinned ? t('card.unpin') : t('card.pin')}
          aria-pressed={isPinned}
          onClick={event => {
            event.stopPropagation()
            onSwipeOpenChange(false)
            onTogglePin()
          }}
        >
          <Icon name={isPinned ? 'host:pinned' : 'host:pin'} className='cx-row-action-icon' aria-hidden='true' />
        </button>
        {showArchiveAction && (
          <button
            type='button'
            className='cx-row-action-btn'
            disabled={busy}
            aria-label={archiveLabel}
            title={archiveLabel}
            onClick={event => {
              event.stopPropagation()
              onSwipeOpenChange(false)
              onArchiveOrRestore()
            }}
          >
            <Icon
              name={session.state === 'archived' ? 'host:restore' : 'host:archive'}
              className='cx-row-action-icon'
              aria-hidden='true'
            />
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
