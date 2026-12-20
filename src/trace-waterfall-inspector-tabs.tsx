import type { Copy } from './locales.js'
import { TabClockIcon, TabCodeBracesIcon, TabPayloadIcon, TabResponseIcon } from './trace-tab-icons.js'

export type TraceWaterfallInspectorTab = 'payload' | 'timing' | 'response' | 'raw'

const INSPECTOR_TABS: readonly {
  readonly id: TraceWaterfallInspectorTab
  readonly labelKey: Parameters<Copy>[0]
}[] = [
  { id: 'payload', labelKey: 'trace.waterfall.inspector.payload' },
  { id: 'timing', labelKey: 'trace.timing.tab' },
  { id: 'response', labelKey: 'trace.waterfall.inspector.response' },
  { id: 'raw', labelKey: 'trace.waterfall.inspector.raw' },
]

function InspectorTabIcon({ tabId }: { readonly tabId: TraceWaterfallInspectorTab }) {
  if (tabId === 'timing') return <TabClockIcon size={13} />
  if (tabId === 'response') return <TabResponseIcon size={13} />
  if (tabId === 'raw') return <TabCodeBracesIcon size={13} />
  return <TabPayloadIcon size={13} />
}

export function TraceWaterfallInspectorTabs({
  t,
  activeTab,
  onSelectTab,
}: {
  readonly t: Copy
  readonly activeTab: TraceWaterfallInspectorTab
  readonly onSelectTab: (tab: TraceWaterfallInspectorTab) => void
}) {
  return (
    <div className='cx-wf-inspector-tabs' role='tablist'>
      {INSPECTOR_TABS.map(tab => {
        const active = activeTab === tab.id
        return (
          <button
            key={tab.id}
            type='button'
            role='tab'
            className='cx-wf-inspector-tab'
            aria-selected={active}
            data-active={active ? 'true' : undefined}
            onClick={() => onSelectTab(tab.id)}
          >
            <InspectorTabIcon tabId={tab.id} />
            <span>{t(tab.labelKey)}</span>
          </button>
        )
      })}
    </div>
  )
}
