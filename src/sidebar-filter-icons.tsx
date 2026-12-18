import { Icon, type IconProps } from 'cordisx/ui'

const KNOWN_HOST_FILTER_ICONS = new Set([
  'search',
  'runtime',
  'folder',
  'folder-open',
  'file',
  'role',
  'session',
  'relationship',
  'fit',
  'reset',
  'account',
  'refresh',
  'logout',
  'readiness',
  'health',
  'host:analytics',
  'host:archive',
  'host:back',
  'host:bolt',
  'host:calendar',
  'host:chat',
  'host:clock',
  'host:close',
  'host:copy',
  'host:delete',
  'host:dice',
  'host:error',
  'host:file',
  'host:files',
  'host:fit',
  'host:folder',
  'host:folder-open',
  'host:hierarchy',
  'host:history',
  'host:info',
  'host:key',
  'host:layers',
  'host:link',
  'host:loader',
  'host:log-in',
  'host:log-out',
  'host:marketplace',
  'host:more',
  'host:new',
  'host:open',
  'host:palette',
  'host:people',
  'host:people-search',
  'host:pin',
  'host:pinned',
  'host:playground',
  'host:refresh',
  'host:reset',
  'host:restore',
  'host:review',
  'host:save',
  'host:settings',
  'host:success',
  'host:tags',
  'host:warning',
])

const DEVICE_ICON_ALIASES = new Set([
  'host:network',
  'network',
  'host:device',
  'device',
  'monitor',
  'laptop',
])

const MESH_ICON_ALIASES = new Set([
  'host:mesh',
  'mesh',
  'host:node',
  'node',
])

/** Lucide SlidersHorizontal filter icon matching CordisX sidebar 16×16 stroke weight (1.75). */
export function SidebarFilterIcon({ className = 'cx-toolbar-icon' }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.75'
      strokeLinecap='round'
      strokeLinejoin='round'
      data-filter-glyph='filter'
      aria-hidden='true'
    >
      <path d='M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4' />
    </svg>
  )
}

function DeviceMonitorIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.75'
      strokeLinecap='round'
      strokeLinejoin='round'
      data-filter-glyph='device'
      aria-hidden='true'
    >
      <rect x='2' y='3' width='20' height='14' rx='2' />
      <path d='M8 21h8' />
      <path d='M12 17v4' />
    </svg>
  )
}

function MeshNetworkIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className}
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.75'
      strokeLinecap='round'
      strokeLinejoin='round'
      data-filter-glyph='network'
      aria-hidden='true'
    >
      <rect x='16' y='16' width='6' height='6' rx='1' />
      <rect x='2' y='16' width='6' height='6' rx='1' />
      <rect x='9' y='2' width='6' height='6' rx='1' />
      <path d='M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3' />
      <path d='M12 12V8' />
    </svg>
  )
}

export function FilterChevronGlyph() {
  return (
    <span className='cx-sft-chevron-slot' aria-hidden='true'>
      <svg className='cx-sft-chevron' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M4.25 6.25L8 10L11.75 6.25'
          stroke='currentColor'
          strokeWidth='1.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    </span>
  )
}

export function OptionCheckBox({ checked }: { readonly checked: boolean }) {
  return (
    <span className='cx-sft-checkbox' data-checked={checked ? 'true' : undefined} aria-hidden='true'>
      {checked && (
        <svg className='cx-sft-checkbox-tick' viewBox='0 0 12 12' fill='none'>
          <path
            d='M2.5 6.2L5 8.6L9.5 3.6'
            stroke='currentColor'
            strokeWidth='1.6'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      )}
    </span>
  )
}

export function SidebarFilterGlyph({
  icon,
  className,
  fallback = false,
}: {
  readonly icon?: string
  readonly className: string
  readonly fallback?: boolean
}) {
  const normalized = icon?.trim().toLowerCase()
  if (!normalized) {
    return fallback ? <SidebarFilterIcon className={className} /> : null
  }
  if (DEVICE_ICON_ALIASES.has(normalized)) {
    return <DeviceMonitorIcon className={className} />
  }
  if (MESH_ICON_ALIASES.has(normalized)) {
    return <MeshNetworkIcon className={className} />
  }
  if (normalized === 'host:filter' || normalized === 'filter' || normalized === 'sliders') {
    return <SidebarFilterIcon className={className} />
  }
  if (KNOWN_HOST_FILTER_ICONS.has(normalized)) {
    return <Icon name={normalized as IconProps['name']} className={className} aria-hidden='true' />
  }
  return <SidebarFilterIcon className={className} />
}

export function FilterOptionIcon({ icon }: { readonly icon?: string }) {
  return <SidebarFilterGlyph icon={icon} className='cx-sft-option-icon' />
}

export function FilterRowIconSlot({ icon, label }: { readonly icon?: string; readonly label: string }) {
  return (
    <span
      className='cx-sft-row-icon'
      role='img'
      title={label}
      aria-label={label}
      data-sidebar-filter-icon='true'
    >
      <SidebarFilterGlyph icon={icon} className='cx-sft-row-icon-glyph' fallback />
    </span>
  )
}
