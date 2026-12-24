import type { ReactNode } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { SectionChevron } from './brand-icons.js'
import type { Copy } from './locales.js'
import { hiddenSubgroupSectionId } from './organization-hidden-rules.js'
import './sidebar-hidden.css'

export function EyeOffIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 2.25L13.75 13.75M6.6 6.62A2 2 0 0 0 9.38 9.4M4.1 4.48C2.8 5.45 1.88 6.72 1.5 8c1.1 3.1 3.74 5 6.5 5 1.2 0 2.34-.36 3.36-.98M6.5 3.18C7 3.06 7.5 3 8 3c2.76 0 5.4 1.9 6.5 5-.34.96-.9 1.88-1.64 2.66'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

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
          <EyeOffIcon className='cx-hidden-subgroup-icon' />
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
            <Icon name='host:restore' className='cx-row-action-icon' aria-hidden='true' />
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
            <Icon name='host:settings' className='cx-row-action-icon' aria-hidden='true' />
          </button>
        </div>
      </div>
      {!collapsed && <div className='cx-hidden-subgroup-items'>{children}</div>}
    </div>
  )
}
