import type { ReactNode } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { SectionChevron } from './brand-icons.js'
import type { Copy } from './locales.js'
import { offlineSubgroupSectionId } from './sidebar-offline-partition.js'
import './sidebar-offline.css'

export function SidebarOfflineSubgroup({
  t,
  parentSectionId,
  collapsed,
  autoExpanded = false,
  offlineCount,
  onToggleCollapsed,
  children,
}: {
  readonly t: Copy
  readonly parentSectionId: string
  readonly collapsed: boolean
  readonly autoExpanded?: boolean
  readonly offlineCount: number
  readonly onToggleCollapsed: (offlineSectionId: string) => void
  readonly children: ReactNode
}) {
  if (offlineCount <= 0) return null
  const offlineSectionId = offlineSubgroupSectionId(parentSectionId)
  const label = t('group.offline.subgroup')

  return (
    <div
      className='cx-offline-subgroup'
      role='group'
      aria-label={label}
      data-offline-subgroup={offlineSectionId}
      data-parent-section={parentSectionId}
      data-offline-collapsed={collapsed ? 'true' : 'false'}
      data-offline-auto-expanded={autoExpanded ? 'true' : undefined}
    >
      <div className='cx-offline-subgroup-header'>
        <button
          type='button'
          className='cx-offline-subgroup-toggle'
          aria-expanded={!collapsed}
          aria-label={label}
          data-offline-subgroup-toggle={offlineSectionId}
          onClick={() => onToggleCollapsed(offlineSectionId)}
        >
          <Icon name='host:nodes' className='cx-offline-subgroup-icon' aria-hidden='true' />
          <span className='cx-offline-subgroup-heading'>
            <span className='cx-offline-subgroup-title'>{label}</span>
            <SectionChevron collapsed={collapsed} />
          </span>
        </button>
      </div>
      {!collapsed && <div className='cx-offline-subgroup-items'>{children}</div>}
    </div>
  )
}
