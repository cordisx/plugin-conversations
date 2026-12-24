import type { ReactNode } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { SectionChevron } from './brand-icons.js'
import type { Copy } from './locales.js'
import { hiddenSubgroupSectionId } from './organization-hidden-rules.js'
import './sidebar-hidden.css'

export function SidebarHiddenSubgroup({
  t,
  parentSectionId,
  collapsed,
  hiddenCount,
  onToggleCollapsed,
  onOpenRules,
  onUnhideAll,
  children,
}: {
  readonly t: Copy
  readonly parentSectionId: string
  readonly collapsed: boolean
  readonly hiddenCount: number
  readonly onToggleCollapsed: (hiddenSectionId: string) => void
  readonly onOpenRules: () => void
  readonly onUnhideAll: () => void
  readonly children: ReactNode
}) {
  if (hiddenCount <= 0) return null
  const hiddenSectionId = hiddenSubgroupSectionId(parentSectionId)
  const label = t('group.hidden.subgroup')

  return (
    <div
      className='cx-hidden-subgroup'
      role='group'
      aria-label={label}
      data-hidden-subgroup={hiddenSectionId}
      data-parent-section={parentSectionId}
      data-hidden-collapsed={collapsed ? 'true' : 'false'}
    >
      <div className='cx-hidden-subgroup-header'>
        <button
          type='button'
          className='cx-hidden-subgroup-toggle'
          aria-expanded={!collapsed}
          aria-label={label}
          data-hidden-subgroup-toggle={hiddenSectionId}
          onClick={() => onToggleCollapsed(hiddenSectionId)}
        >
          <Icon name='host:eye-off' className='cx-hidden-subgroup-icon' aria-hidden='true' />
          <span className='cx-hidden-subgroup-heading'>
            <span className='cx-hidden-subgroup-title'>{label}</span>
            <SectionChevron collapsed={collapsed} />
          </span>
        </button>
        <div className='cx-hidden-subgroup-actions' role='group' aria-label={label}>
          <button
            type='button'
            className='cx-hidden-subgroup-action-btn'
            data-hidden-action='unhide-all'
            aria-label={t('group.hidden.unhide.all')}
            title={t('group.hidden.unhide.all')}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              onUnhideAll()
            }}
          >
            <Icon name='host:eye' className='cx-row-action-icon' aria-hidden='true' />
          </button>
          <button
            type='button'
            className='cx-hidden-subgroup-action-btn'
            data-hidden-action='edit-rules'
            aria-label={t('group.hide.rules')}
            title={t('group.hide.rules')}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              onOpenRules()
            }}
          >
            <Icon name='host:filter' className='cx-row-action-icon' aria-hidden='true' />
          </button>
        </div>
      </div>
      {!collapsed && <div className='cx-hidden-subgroup-items'>{children}</div>}
    </div>
  )
}
