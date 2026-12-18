import { type MouseEvent as ReactMouseEvent, type ReactNode, useRef, useState } from 'cordisx/react'
import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { Icon } from 'cordisx/ui'
import { SectionChevron } from './brand-icons.js'
import {
  type ChannelTaskHierarchy,
  channelTaskStatusLabel,
  channelTaskStatusTone,
  countActiveChannelTasks,
  formatChannelTaskSenderChip,
  isChannelCoordinatorSession,
  isChannelTaskActiveStatus,
  readChannelTaskProjection,
} from './channel-task.js'
import type { CardMenuAnchor } from './conversation-card-menu.js'
import { RightDockToggleIcon } from './conversation-pane-runtime-context.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  formatMeshPeerTooltip,
  type MeshNodeCatalog,
  type MeshPeerDescriptor,
  resolveSessionMeshPeer,
} from './mesh-peer-meta.js'
import { MeshNodeBadge } from './mesh-peer-ui.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { SessionRuntimeStatusIcon } from './session-status-icon.js'
import { key, type Ref } from './session.js'
import './channel-task.css'

export function CoordinatorBranchIcon({ className = 'cx-coord-badge-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='4' cy='3.75' r='1.75' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='12' cy='5.25' r='1.75' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='12' cy='12.25' r='1.75' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M4 5.5V9.75C4 11.13 5.12 12.25 6.5 12.25H10.25M4 6.5C4 5.81 4.56 5.25 5.25 5.25H10.25'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function CoordinatorTaskBadge({
  t,
  activeCount,
  totalCount,
  collapsed = false,
  onToggleCollapsed,
}: {
  readonly t: Copy
  readonly activeCount: number
  readonly totalCount: number
  readonly collapsed?: boolean
  readonly onToggleCollapsed?: () => void
}) {
  const count = activeCount > 0 ? activeCount : totalCount
  if (count <= 0) return null
  const summary = activeCount > 0
    ? `${t('channel.task.coordinator.label')} · ${activeCount} ${t('channel.task.summary.active')}`
    : `${t('channel.task.coordinator.label')} · ${totalCount} ${
      totalCount === 1 ? t('channel.task.summary.count.one') : t('channel.task.summary.count')
    }`
  const content = (
    <>
      {activeCount > 0
        ? <span className='cx-coord-badge-dot' aria-hidden='true' />
        : <CoordinatorBranchIcon className='cx-coord-badge-icon' />}
      <span>{count}</span>
      {totalCount > 0 && onToggleCollapsed && <SectionChevron collapsed={collapsed} />}
    </>
  )
  if (totalCount > 0 && onToggleCollapsed) {
    const toggleHint = collapsed ? t('channel.task.toggle.expand') : t('channel.task.toggle.collapse')
    return (
      <button
        type='button'
        className='cx-coord-badge cx-coord-badge-btn'
        data-coordinator-badge='true'
        data-coordinator-toggle='true'
        data-active={activeCount > 0 ? 'true' : undefined}
        aria-expanded={!collapsed}
        aria-label={`${toggleHint} (${summary})`}
        title={`${summary} · ${toggleHint}`}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation()
          onToggleCollapsed()
        }}
      >
        {content}
      </button>
    )
  }
  return (
    <span
      className='cx-coord-badge'
      data-coordinator-badge='true'
      data-active={activeCount > 0 ? 'true' : undefined}
      aria-label={summary}
      title={summary}
    >
      {content}
    </span>
  )
}

type ChildRowProps = {
  readonly t: Copy
  readonly session: CordisXSessionSummary
  readonly sessionProjection?: CordisXSessionProjection
  readonly customTitle?: string
  readonly runtime?: { readonly runtimeId: string; readonly runtimeLabel: string }
  readonly meshPeer?: MeshPeerDescriptor
  readonly isSelected: boolean
  readonly isMenuOpen: boolean
  readonly onSelect: () => void
  readonly onOpenInRightDock?: () => void
  readonly onOpenMenu: (anchor: CardMenuAnchor) => void
}

export function ChannelTaskChildRow({
  t,
  session,
  sessionProjection,
  customTitle,
  runtime,
  meshPeer,
  isSelected,
  isMenuOpen,
  onSelect,
  onOpenInRightDock,
  onOpenMenu,
}: ChildRowProps) {
  const rowBtnRef = useRef<HTMLButtonElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const native = readNativeSessionMetadata(session)
  const taskMeta = native.channelTask
  const title = customTitle || displayTitle(session.title, session.ref.remoteSessionId)
  const senderChip = formatChannelTaskSenderChip(taskMeta, t)
  const statusText = channelTaskStatusLabel(taskMeta?.status, t)
  const statusTone = taskMeta?.status ? channelTaskStatusTone(taskMeta.status) : undefined
  const effectiveRuntimeName = runtime?.runtimeLabel ?? native.runtimeLabel
  const meshPeerHint = meshPeer ? formatMeshPeerTooltip(meshPeer, t) : undefined
  const tooltip = [title, meshPeerHint, statusText, senderChip, effectiveRuntimeName].filter(Boolean).join(' · ')
  const hasSecondLine = Boolean(senderChip || statusText)

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    onOpenMenu({
      x: event.clientX,
      y: event.clientY,
      restoreFocus: () => rowBtnRef.current?.focus(),
    })
  }

  return (
    <div
      className='cx-channel-task-item'
      data-channel-task-row='true'
      data-channel-task-id={taskMeta?.taskId}
      data-channel-task-status={taskMeta?.status}
      data-selected={isSelected ? 'true' : undefined}
      data-menu-open={isMenuOpen ? 'true' : undefined}
      onContextMenu={handleContextMenu}
    >
      <button
        ref={rowBtnRef}
        type='button'
        className='cx-channel-task-row'
        aria-pressed={isSelected}
        aria-current={isSelected ? 'page' : undefined}
        title={tooltip}
        onClick={onSelect}
      >
        <span className='cx-channel-task-line1'>
          <SessionRuntimeStatusIcon
            t={t}
            session={session}
            projection={sessionProjection}
            runtime={runtime}
            placement='right'
            size={14}
          />
          <span className='cx-channel-task-title'>{title}</span>
          {meshPeer && <MeshNodeBadge t={t} peer={meshPeer} variant='card' />}
        </span>
        {hasSecondLine && (
          <span className='cx-channel-task-line2' data-channel-task-meta='true'>
            {senderChip && (
              <span className='cx-channel-task-sender-text' data-channel-task-sender='true'>
                {senderChip}
              </span>
            )}
            {senderChip && statusText && <span className='cx-channel-task-meta-sep' aria-hidden='true'>·</span>}
            {statusText && (
              <span className='cx-channel-task-status-text' data-status-tone={statusTone}>
                {statusText}
              </span>
            )}
          </span>
        )}
      </button>
      <div
        className='cx-channel-task-actions'
        role='group'
        aria-label={t('card.actions')}
        data-open={isMenuOpen ? 'true' : undefined}
      >
        {onOpenInRightDock && (
          <button
            type='button'
            className='cx-row-action-btn'
            data-channel-task-action='open-in-right-dock'
            aria-label={t('channel.task.open.right')}
            title={t('channel.task.open.right')}
            onClick={event => {
              event.stopPropagation()
              onOpenInRightDock()
            }}
          >
            <RightDockToggleIcon className='cx-row-action-icon' />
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
    </div>
  )
}

type TreeProps = {
  readonly t: Copy
  readonly coordinatorKey: string
  readonly childrenSessions: readonly CordisXSessionSummary[]
  readonly activeCount: number
  readonly collapsed: boolean
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
  readonly selectedKey?: string
  readonly activeProjectionKey?: string
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly openMenuSessionKey?: string
  readonly onToggleCollapsed: () => void
  readonly onSelectSession: (ref: Ref) => void
  readonly onOpenInRightDock?: (session: CordisXSessionSummary) => void
  readonly onOpenMenu: (session: CordisXSessionSummary, anchor: CardMenuAnchor) => void
}

export function ChannelTaskTreeSection({
  t,
  coordinatorKey,
  childrenSessions,
  activeCount,
  collapsed,
  org,
  runtimeTargets,
  meshCatalog,
  selectedKey,
  activeProjectionKey,
  activeSessionProjection,
  openMenuSessionKey,
  onToggleCollapsed,
  onSelectSession,
  onOpenInRightDock,
  onOpenMenu,
}: TreeProps) {
  if (childrenSessions.length === 0) return null
  if (collapsed) {
    const countUnit = childrenSessions.length === 1
      ? t('channel.task.summary.count.one')
      : t('channel.task.summary.count')
    const summaryLabel = activeCount > 0
      ? `${childrenSessions.length} ${countUnit} · ${activeCount} ${t('channel.task.summary.active')}`
      : `${childrenSessions.length} ${countUnit}`
    return (
      <button
        type='button'
        className='cx-coord-collapsed-toggle'
        data-channel-task-collapsed-toggle={coordinatorKey}
        aria-expanded={false}
        onClick={onToggleCollapsed}
      >
        <SectionChevron collapsed={true} />
        <span>{summaryLabel}</span>
      </button>
    )
  }

  return (
    <div
      className='cx-channel-task-children'
      role='group'
      aria-label={t('channel.task.group.title')}
      data-channel-task-children={coordinatorKey}
    >
      {childrenSessions.map(child => {
        const childKey = key(child.ref)
        const meta = org.sessions[childKey]
        const runtime = resolveSessionRuntime(runtimeTargets, child)
        const meshPeer = meshCatalog ? resolveSessionMeshPeer(child, meshCatalog) : undefined
        return (
          <ChannelTaskChildRow
            key={childKey}
            t={t}
            session={child}
            sessionProjection={activeProjectionKey === childKey ? activeSessionProjection : undefined}
            customTitle={meta?.customTitle}
            runtime={runtime}
            meshPeer={meshPeer}
            isSelected={selectedKey === childKey}
            isMenuOpen={openMenuSessionKey === childKey}
            onSelect={() => onSelectSession(child.ref)}
            onOpenInRightDock={onOpenInRightDock ? () => onOpenInRightDock(child) : undefined}
            onOpenMenu={anchor => onOpenMenu(child, anchor)}
          />
        )
      })}
    </div>
  )
}

export function resolveCoordinatorCardProps(input: {
  readonly session: CordisXSessionSummary
  readonly canonical: string
  readonly hierarchy: ChannelTaskHierarchy
  readonly collapsedMap: Readonly<Record<string, boolean>>
  readonly onToggle: (canonical: string) => void
}) {
  const children = input.hierarchy.childrenByParentKey.get(input.canonical) ?? []
  const isCoordinator = isChannelCoordinatorSession(input.session)
  const activeCount = isCoordinator ? countActiveChannelTasks(input.session, children) : 0
  const collapsed = !input.hierarchy.autoExpandedParentKeys.has(input.canonical)
    && Boolean(input.collapsedMap[input.canonical])
  const toggle = () => input.onToggle(input.canonical)
  return {
    children,
    activeCount,
    collapsed,
    toggle,
    coordinatorTasks: isCoordinator && (children.length > 0 || activeCount > 0)
      ? {
        activeCount,
        totalCount: children.length,
        collapsed,
        onToggleCollapsed: children.length > 0 ? toggle : undefined,
      }
      : undefined,
  }
}

export function CoordinatorCardShell({
  coordinatorKey,
  card,
  treeProps,
}: {
  readonly coordinatorKey: string
  readonly card: ReactNode
  readonly treeProps: Omit<TreeProps, 'coordinatorKey'>
}) {
  if (treeProps.childrenSessions.length === 0) return <>{card}</>
  return (
    <div className='cx-coord-card-group' data-coordinator-group={coordinatorKey}>
      {card}
      <ChannelTaskTreeSection coordinatorKey={coordinatorKey} {...treeProps} />
    </div>
  )
}

type HeaderPopoverProps = {
  readonly t: Copy
  readonly tasks: readonly CordisXSessionSummary[]
  readonly org?: OrganizationState
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly onOpenTaskInRightDock: (session: CordisXSessionSummary) => void
  readonly onOpenTaskInMain?: (ref: Ref) => void
}

export function CoordinatorTasksHeaderPopover({
  t,
  tasks,
  org,
  runtimeTargets = [],
  onOpenTaskInRightDock,
  onOpenTaskInMain,
}: HeaderPopoverProps) {
  const [open, setOpen] = useState(false)
  if (tasks.length === 0) return null

  const activeCount = tasks.filter(item => isChannelTaskActiveStatus(readChannelTaskProjection(item)?.status)).length
  const totalPart = `${t('channel.task.header.total.prefix')}${tasks.length}${t('channel.task.header.total.suffix')}`
  const triggerLabel = activeCount > 0
    ? `${t('channel.task.header.trigger')} · ${activeCount} ${t('channel.task.summary.active')} / ${totalPart}`
    : `${t('channel.task.header.trigger')} · ${totalPart}`

  return (
    <ComposerPopover
      open={open}
      onOpenChange={setOpen}
      placement='bottom'
      align='end'
      role='dialog'
      aria-label={t('channel.task.header.trigger')}
      className='cx-header-tasks-popover'
      trigger={
        <button
          type='button'
          className='cx-header-tasks-trigger'
          data-header-action='coordinator-tasks'
          data-has-active={activeCount > 0 ? 'true' : undefined}
          aria-label={triggerLabel}
          title={triggerLabel}
          aria-expanded={open}
          onClick={() => setOpen(cur => !cur)}
        >
          <span className='cx-header-tasks-icon-wrap'>
            <CoordinatorBranchIcon className='cx-btn-icon' />
            {activeCount > 0 && <span className='cx-header-tasks-active-dot' aria-hidden='true' />}
          </span>
          <span>{tasks.length}</span>
        </button>
      }
      content={
        <div className='cx-header-tasks-panel' data-coordinator-tasks-menu='true'>
          <div className='cx-header-tasks-head'>
            <span>{t('channel.task.group.title')}</span>
            {activeCount > 0 && <span>{activeCount} {t('channel.task.summary.active')}</span>}
          </div>
          <div className='cx-header-tasks-list'>
            {tasks.map(task => {
              const taskKey = key(task.ref)
              const native = readNativeSessionMetadata(task)
              const taskMeta = native.channelTask
              const customTitle = org?.sessions[taskKey]?.customTitle?.trim()
              const title = customTitle || displayTitle(task.title, task.ref.remoteSessionId)
              const runtime = resolveSessionRuntime(runtimeTargets, task)
              const statusText = channelTaskStatusLabel(taskMeta?.status, t)
              const senderText = formatChannelTaskSenderChip(taskMeta, t)
              const sub = [statusText, senderText, runtime?.runtimeLabel ?? native.runtimeLabel]
                .filter(Boolean)
                .join(' · ')
              return (
                <div key={taskKey} className='cx-header-tasks-row' data-coordinator-task-item={taskKey}>
                  <button
                    type='button'
                    className='cx-header-tasks-open-btn'
                    title={t('channel.task.open.right')}
                    onClick={() => {
                      onOpenTaskInRightDock(task)
                      setOpen(false)
                    }}
                  >
                    <SessionRuntimeStatusIcon
                      t={t}
                      session={task}
                      runtime={runtime}
                      placement='right'
                      size={16}
                    />
                    <span className='cx-header-tasks-meta'>
                      <span className='cx-header-tasks-title'>{title}</span>
                      {sub && <span className='cx-header-tasks-sub'>{sub}</span>}
                    </span>
                  </button>
                  {onOpenTaskInMain && (
                    <button
                      type='button'
                      className='cx-header-tasks-main-btn'
                      data-coordinator-task-open-main={taskKey}
                      aria-label={t('channel.task.open.main')}
                      title={t('channel.task.open.main')}
                      onClick={() => {
                        onOpenTaskInMain(task.ref)
                        setOpen(false)
                      }}
                    >
                      <Icon name='host:open' className='cx-row-action-icon' aria-hidden='true' />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      }
    />
  )
}
