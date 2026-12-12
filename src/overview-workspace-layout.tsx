import { type ReactNode, useEffect, useRef } from 'cordisx/react'
import type { Copy } from './locales.js'
import type { HostWorkspaceColumnsComponent, HostWorkspaceColumnsProps } from './host-workspace.js'
import './workspace-layout.css'

type Props = {
  t: Copy
  embedded: boolean
  narrow: boolean
  showingDetail: boolean
  listCollapsed: boolean
  useHostColumns: boolean
  notices: ReactNode
  HostWorkspaceColumns?: HostWorkspaceColumnsComponent
  middlePane: HostWorkspaceColumnsProps['middle']
  mainPane: HostWorkspaceColumnsProps['main']
  onReturnToList: () => void
  onShowDetailMobile: () => void
  onNarrowModeChange: (narrow: boolean) => void
  onMiddleCollapsedChange: (collapsed: boolean) => void
}

export function OverviewWorkspaceLayout({
  t,
  embedded,
  narrow,
  showingDetail,
  listCollapsed,
  useHostColumns,
  notices,
  HostWorkspaceColumns,
  middlePane,
  mainPane,
  onReturnToList,
  onShowDetailMobile,
  onNarrowModeChange,
  onMiddleCollapsedChange,
}: Props) {
  const sidebarShellRef = useRef<HTMLDivElement>(null)
  const desktopListCollapsed = !narrow && listCollapsed

  useEffect(() => {
    const el = sidebarShellRef.current as (HTMLDivElement & { inert: boolean }) | null
    if (el) el.inert = desktopListCollapsed
  }, [desktopListCollapsed])

  return (
    <div
      className='cx-conversations'
      data-view={showingDetail ? 'detail' : 'list'}
      data-narrow={narrow ? 'true' : undefined}
      data-list-collapsed={desktopListCollapsed ? 'true' : undefined}
      data-embedded={embedded ? 'true' : undefined}
    >
      {!useHostColumns ? notices : null}
      {HostWorkspaceColumns !== undefined
        ? (
          <HostWorkspaceColumns
            className='cx-workspace-columns'
            initialMiddleSize={280}
            minMiddleSize={220}
            maxMiddleSize={420}
            separatorLabel={t('sessions')}
            middleLabel={t('sessions')}
            narrowView={showingDetail ? 'main' : 'middle'}
            onNarrowViewChange={view => {
              if (view === 'middle') onReturnToList()
              else onShowDetailMobile()
            }}
            onNarrowModeChange={onNarrowModeChange}
            middleCollapsible
            middleCollapsed={listCollapsed}
            onMiddleCollapsedChange={onMiddleCollapsedChange}
            collapseMiddleLabel={t('collapse.list')}
            expandMiddleLabel={t('expand.list')}
            middle={middlePane}
            main={mainPane}
          />
        )
        : (
          <div className='cx-workspace'>
            <div
              ref={sidebarShellRef}
              className='cx-workspace-sidebar-shell'
              data-collapsed={desktopListCollapsed ? 'true' : 'false'}
              aria-hidden={desktopListCollapsed ? true : undefined}
            >
              <div className='cx-workspace-sidebar-inner'>{middlePane}</div>
            </div>
            {mainPane}
          </div>
        )}
    </div>
  )
}
