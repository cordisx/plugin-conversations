import { type RefObject, useRef, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  DEFAULT_MESH_NODE_FILTER,
  formatMeshPeerTooltip,
  type MeshNodeCatalog,
  type MeshNodeFilter,
  type MeshPeerDescriptor,
  normalizeMeshNodeFilter,
} from './mesh-peer-meta.js'
import './mesh-peer.css'

function MeshCloudGlyph({ className = 'cx-mesh-node-cloud-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4.5 12.25H11.6C13.06 12.25 14.25 11.1 14.25 9.68C14.25 8.38 13.26 7.3 11.98 7.14C11.61 5.06 9.79 3.5 7.6 3.5C5.25 3.5 3.33 5.31 3.17 7.61C2.35 7.98 1.75 8.8 1.75 9.78C1.75 11.14 2.98 12.25 4.5 12.25Z'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function MeshNodeGlyph({ className = 'cx-mesh-node-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.5' width='11.5' height='4.5' rx='1.4' stroke='currentColor' strokeWidth='1.35' />
      <rect x='2.25' y='9' width='11.5' height='4.5' rx='1.4' stroke='currentColor' strokeWidth='1.35' />
      <circle cx='4.75' cy='4.75' r='0.8' fill='currentColor' />
      <circle cx='4.75' cy='11.25' r='0.8' fill='currentColor' />
    </svg>
  )
}

function MeshChevronGlyph() {
  return (
    <svg className='cx-mesh-chevron' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5L6 7.5L9 4.5'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function MeshNodeBadge({
  t,
  peer,
  variant = 'card',
  className,
}: {
  readonly t: Copy
  readonly peer: MeshPeerDescriptor
  readonly variant?: 'card' | 'header' | 'picker'
  readonly className?: string
}) {
  const tooltip = formatMeshPeerTooltip(peer, t)
  const offline = !peer.available
  const classes = ['cx-mesh-node-badge', className].filter(Boolean).join(' ')
  return (
    <span
      className={classes}
      data-mesh-badge='true'
      data-mesh-node={peer.nodeId}
      data-mesh-status={peer.status}
      data-mesh-offline={offline ? 'true' : undefined}
      data-variant={variant}
      title={tooltip}
      aria-label={tooltip}
    >
      <MeshCloudGlyph className='cx-mesh-node-cloud-icon' />
      <span className='cx-mesh-node-label'>{peer.displayName}</span>
      <span className='cx-mesh-node-dot' aria-hidden='true' />
    </span>
  )
}

export function MeshGroupRemoteCornerBadge({
  peers,
}: {
  readonly peers: readonly MeshPeerDescriptor[]
}) {
  if (peers.length === 0) return null
  const allOffline = peers.every(peer => !peer.available)
  return (
    <span
      className='cx-group-remote-corner'
      data-group-remote-badge='true'
      data-mesh-offline={allOffline ? 'true' : undefined}
      aria-hidden='true'
    >
      <MeshCloudGlyph className='cx-group-remote-corner-icon' />
    </span>
  )
}

export function MeshNodeFilterBar({
  t,
  catalog,
  filter,
  onChange,
}: {
  readonly t: Copy
  readonly catalog: MeshNodeCatalog
  readonly filter: MeshNodeFilter
  readonly onChange: (next: MeshNodeFilter) => void
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)

  if (!catalog.hasMeshPeers) return null

  const effective = normalizeMeshNodeFilter(filter, catalog)
  const active = effective.kind !== 'all'
  const activePeer = effective.kind === 'node' ? catalog.byNodeId.get(effective.nodeId) : undefined
  const activeLabel = effective.kind === 'all'
    ? t('mesh.node.all')
    : effective.kind === 'local'
    ? t('mesh.node.local')
    : effective.kind === 'node'
    ? (activePeer?.displayName ?? effective.nodeId)
    : t('mesh.node.filter.group', { group: effective.group })

  const selectFilter = (next: MeshNodeFilter) => {
    onChange(next)
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <div className='cx-mesh-filter-bar' data-mesh-filter-bar='true' data-active={active ? 'true' : undefined}>
      <ComposerPopover
        open={open}
        onOpenChange={setOpen}
        role='menu'
        aria-label={t('mesh.node.filter.label')}
        className='cx-mesh-popover-menu'
        placement='bottom'
        align='start'
        trigger={
          <button
            ref={triggerRef}
            type='button'
            className='cx-mesh-filter-trigger'
            data-mesh-filter-trigger='true'
            data-active={active ? 'true' : undefined}
            aria-label={`${t('mesh.node.filter.label')}: ${activeLabel}`}
            aria-haspopup='menu'
            aria-expanded={open}
            title={activePeer ? formatMeshPeerTooltip(activePeer, t) : activeLabel}
            onClick={() => setOpen(cur => !cur)}
          >
            <MeshNodeGlyph className='cx-mesh-filter-icon' />
            {activePeer && (
              <span
                className='cx-mesh-node-dot'
                data-mesh-status={activePeer.status}
                aria-hidden='true'
              />
            )}
            <span className='cx-mesh-filter-label'>{activeLabel}</span>
            <MeshChevronGlyph />
          </button>
        }
        content={
          <div className='cx-mesh-menu-list'>
            <button
              type='button'
              role='menuitemradio'
              aria-checked={effective.kind === 'all'}
              className='cx-mesh-menu-item'
              data-selected={effective.kind === 'all' ? 'true' : undefined}
              onClick={() => selectFilter(DEFAULT_MESH_NODE_FILTER)}
            >
              <span className='cx-mesh-menu-item-main'>
                <MeshNodeGlyph className='cx-mesh-menu-icon' />
                <span className='cx-mesh-menu-label'>{t('mesh.node.all')}</span>
              </span>
              {effective.kind === 'all' && <SelectedCheck />}
            </button>
            <button
              type='button'
              role='menuitemradio'
              aria-checked={effective.kind === 'local'}
              className='cx-mesh-menu-item'
              data-selected={effective.kind === 'local' ? 'true' : undefined}
              onClick={() => selectFilter({ kind: 'local' })}
            >
              <span className='cx-mesh-menu-item-main'>
                <span className='cx-mesh-node-dot' data-mesh-status='online' aria-hidden='true' />
                <span className='cx-mesh-menu-label'>{t('mesh.node.local')}</span>
              </span>
              {effective.kind === 'local' && <SelectedCheck />}
            </button>

            <div className='cx-mesh-menu-section-label' role='presentation'>
              {t('mesh.node.section.peers')}
            </div>
            {catalog.peers.map(peer => {
              const selected = effective.kind === 'node' && effective.nodeId === peer.nodeId
              const offline = !peer.available
              return (
                <button
                  key={peer.nodeId}
                  type='button'
                  role='menuitemradio'
                  aria-checked={selected}
                  className='cx-mesh-menu-item'
                  data-mesh-node-option={peer.nodeId}
                  data-mesh-offline={offline ? 'true' : undefined}
                  data-selected={selected ? 'true' : undefined}
                  title={formatMeshPeerTooltip(peer, t)}
                  onClick={() => selectFilter({ kind: 'node', nodeId: peer.nodeId })}
                >
                  <span className='cx-mesh-menu-item-main'>
                    <span className='cx-mesh-node-dot' data-mesh-status={peer.status} aria-hidden='true' />
                    <span className='cx-mesh-menu-label'>{peer.displayName}</span>
                    {offline && <span className='cx-mesh-menu-offline-tag'>{t('mesh.peer.offline.short')}</span>}
                  </span>
                  {selected && <SelectedCheck />}
                </button>
              )
            })}

            {catalog.groups.length > 0 && (
              <>
                <div className='cx-mesh-menu-section-label' role='presentation'>
                  {t('mesh.node.section.groups')}
                </div>
                {catalog.groups.map(group => {
                  const selected = effective.kind === 'group' && effective.group === group
                  return (
                    <button
                      key={group}
                      type='button'
                      role='menuitemradio'
                      aria-checked={selected}
                      className='cx-mesh-menu-item'
                      data-mesh-group-option={group}
                      data-selected={selected ? 'true' : undefined}
                      onClick={() => selectFilter({ kind: 'group', group })}
                    >
                      <span className='cx-mesh-menu-item-main'>
                        <Icon name='host:tags' className='cx-mesh-menu-icon' aria-hidden='true' />
                        <span className='cx-mesh-menu-label'>{group}</span>
                      </span>
                      {selected && <SelectedCheck />}
                    </button>
                  )
                })}
              </>
            )}
          </div>
        }
      />
      {active && (
        <button
          type='button'
          className='cx-mesh-filter-clear'
          aria-label={t('mesh.node.filter.clear')}
          title={t('mesh.node.filter.clear')}
          onClick={() => onChange(DEFAULT_MESH_NODE_FILTER)}
        >
          <Icon name='host:close' className='cx-mesh-filter-clear-icon' aria-hidden='true' />
        </button>
      )}
    </div>
  )
}

export function MeshCreateNodePicker({
  t,
  catalog,
  activeNodeId,
  hasLocalTargets,
  open,
  onOpenChange,
  onSelectLocal,
  onSelectPeer,
  triggerRef,
  busy,
}: {
  readonly t: Copy
  readonly catalog: MeshNodeCatalog
  readonly activeNodeId: 'local' | string
  readonly hasLocalTargets: boolean
  readonly open: boolean
  readonly onOpenChange: (next: boolean) => void
  readonly onSelectLocal: () => void
  readonly onSelectPeer: (peer: MeshPeerDescriptor) => void
  readonly triggerRef?: RefObject<HTMLButtonElement | null>
  readonly busy: boolean
}) {
  if (!catalog.hasMeshPeers) return null

  const activePeer = activeNodeId === 'local' ? undefined : catalog.byNodeId.get(activeNodeId)
  const triggerLabel = activePeer ? activePeer.displayName : t('mesh.node.local')
  const triggerTooltip = activePeer
    ? formatMeshPeerTooltip(activePeer, t)
    : `${t('mesh.create.target.node')}: ${t('mesh.node.local')}`

  return (
    <ComposerPopover
      open={open}
      onOpenChange={onOpenChange}
      role='menu'
      aria-label={t('mesh.create.target.node')}
      className='cx-mesh-popover-menu cx-mesh-create-node-menu'
      align='start'
      trigger={
        <button
          ref={triggerRef}
          type='button'
          className='cx-composer-pill cx-mesh-create-node-trigger'
          data-mesh-create-node-trigger='true'
          data-mesh-node={activePeer?.nodeId ?? 'local'}
          data-mesh-offline={activePeer && !activePeer.available ? 'true' : undefined}
          disabled={busy}
          aria-label={`${t('mesh.create.target.node')}: ${triggerLabel}`}
          title={triggerTooltip}
          aria-haspopup='menu'
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          <MeshNodeGlyph className='cx-mesh-trigger-icon' />
          {activePeer && (
            <span
              className='cx-mesh-node-dot'
              data-mesh-status={activePeer.status}
              aria-hidden='true'
            />
          )}
          <span className='cx-mesh-create-node-label'>{triggerLabel}</span>
          <MeshChevronGlyph />
        </button>
      }
      content={
        <div className='cx-mesh-menu-list'>
          <div className='cx-mesh-menu-section-label' role='presentation'>
            {t('mesh.create.target.node')}
          </div>
          {hasLocalTargets && (
            <button
              type='button'
              role='menuitemradio'
              aria-checked={activeNodeId === 'local'}
              className='cx-mesh-menu-item'
              data-mesh-create-option='local'
              data-selected={activeNodeId === 'local' ? 'true' : undefined}
              title={t('mesh.create.target.node.local.desc')}
              onClick={() => {
                onSelectLocal()
                onOpenChange(false)
              }}
            >
              <span className='cx-mesh-menu-item-main'>
                <span className='cx-mesh-node-dot' data-mesh-status='online' aria-hidden='true' />
                <span className='cx-mesh-menu-label'>{t('mesh.node.local')}</span>
              </span>
              {activeNodeId === 'local' && <SelectedCheck />}
            </button>
          )}
          {catalog.peers.map(peer => {
            const selected = activeNodeId === peer.nodeId
            const offline = !peer.available
            return (
              <button
                key={peer.nodeId}
                type='button'
                role='menuitemradio'
                aria-checked={selected}
                aria-disabled={offline ? 'true' : undefined}
                disabled={offline}
                className='cx-mesh-menu-item'
                data-mesh-create-option={peer.nodeId}
                data-mesh-offline={offline ? 'true' : undefined}
                data-selected={selected ? 'true' : undefined}
                title={offline
                  ? `${formatMeshPeerTooltip(peer, t)} · ${t('mesh.create.target.node.offline')}`
                  : formatMeshPeerTooltip(peer, t)}
                onClick={() => {
                  if (offline) return
                  onSelectPeer(peer)
                  onOpenChange(false)
                }}
              >
                <span className='cx-mesh-menu-item-main'>
                  <span className='cx-mesh-node-dot' data-mesh-status={peer.status} aria-hidden='true' />
                  <span className='cx-mesh-menu-label'>{peer.displayName}</span>
                  {offline && <span className='cx-mesh-menu-offline-tag'>{t('mesh.peer.offline.short')}</span>}
                </span>
                {selected && !offline && <SelectedCheck />}
              </button>
            )
          })}
        </div>
      }
    />
  )
}
