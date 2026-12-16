import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import { createContext, useContext } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import type { ProviderIconMap } from './brand-icons.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'
import type { SideConversationFocusedMessage } from './side-conversation-context.js'

export type OpenSideConversationOptions = {
  readonly mode?: 'new-inherited' | 'browse'
  readonly focusedMessage?: SideConversationFocusedMessage
  readonly title?: string
}

export type ConversationDockRuntimeValue = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly hostId: string
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly org?: OrganizationState
  readonly providerIcons?: ProviderIconMap
  readonly activeSessionRef?: Ref
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly activeDraftCwd?: string
  readonly activeDraftModel?: CordisXModelDescriptor['ref']
  readonly onOpenSessionInMain?: (ref: Ref) => void
  readonly onOpenSideConversation?: (options?: OpenSideConversationOptions) => void
  readonly onCreatedSideSession?: (session: CordisXSessionSummary) => void
}

export const ConversationDockRuntimeContext = createContext<ConversationDockRuntimeValue | undefined>(undefined)

export function useConversationDockRuntime(): ConversationDockRuntimeValue | undefined {
  return useContext(ConversationDockRuntimeContext)
}

export function RightDockToggleIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='1.75' y='2.5' width='12.5' height='11' rx='2' stroke='currentColor' strokeWidth='1.35' />
      <path d='M10 2.75V13.25' stroke='currentColor' strokeWidth='1.35' />
      <path d='M11.6 5.5H12.7M11.6 8H12.7' stroke='currentColor' strokeWidth='1.2' strokeLinecap='round' />
    </svg>
  )
}

export function RightDockPlusIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M8 3.25V12.75M3.25 8H12.75' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
  )
}

export function RightDockCollapseIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6.5 4.25L10.25 8L6.5 11.75'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path d='M12.25 3.5V12.5' stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' />
    </svg>
  )
}

export function RightDockFullscreenIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M9.75 2.75H13.25V6.25M13.25 2.75L9.25 6.75M6.25 13.25H2.75V9.75M2.75 13.25L6.75 9.25'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function RightDockExitFullscreenIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M13.25 6.25H9.75V2.75M9.75 6.25L13.5 2.5M2.75 9.75H6.25V13.25M6.25 9.75L2.5 13.5'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function RightDockPinIcon({
  pinned = false,
  className = 'cx-right-dock-tab-action-icon',
}: {
  readonly pinned?: boolean
  readonly className?: string
}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M5.5 2.75H10.5L9.75 6.75L11.75 8.75V9.75H4.25V8.75L6.25 6.75L5.5 2.75Z'
        fill={pinned ? 'currentColor' : 'none'}
        stroke='currentColor'
        strokeWidth='1.25'
        strokeLinejoin='round'
      />
      <path d='M8 9.75V13.5' stroke='currentColor' strokeWidth='1.3' strokeLinecap='round' />
    </svg>
  )
}

export function RightDockCloseIcon({ className = 'cx-right-dock-tab-action-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function RightDockHideIcon({ className = 'cx-right-dock-tab-action-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 2.5L13.5 13.5'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
      />
      <path
        d='M6.55 4.2C7.02 4.07 7.5 4 8 4C11.15 4 13.5 6.45 14.25 8C13.92 8.68 13.36 9.48 12.6 10.18M10.45 11.42C9.69 11.79 8.87 12 8 12C4.85 12 2.5 9.55 1.75 8C2.22 7.04 3.06 5.96 4.22 5.18'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
      <path
        d='M6.65 6.65A1.9 1.9 0 0 0 9.35 9.35'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function RightDockRenameIcon({ className = 'cx-right-dock-context-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M10.75 2.75L13.25 5.25L6.25 12.25H3.75V9.75L10.75 2.75Z'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinejoin='round'
      />
      <path d='M9.25 4.25L11.75 6.75' stroke='currentColor' strokeWidth='1.25' strokeLinecap='round' />
    </svg>
  )
}

export function RightDockBatchCloseIcon({
  className = 'cx-right-dock-context-icon',
}: {
  readonly className?: string
}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='4.25' width='9.5' height='9' rx='1.6' stroke='currentColor' strokeWidth='1.3' />
      <path
        d='M4.75 4.25V3.5C4.75 2.81 5.31 2.25 6 2.25H12.5C13.19 2.25 13.75 2.81 13.75 3.5V9.75C13.75 10.44 13.19 11 12.5 11H11.75'
        stroke='currentColor'
        strokeWidth='1.25'
        strokeLinecap='round'
      />
      <path
        d='M5.4 7.15L8.6 10.35M8.6 7.15L5.4 10.35'
        stroke='currentColor'
        strokeWidth='1.25'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function RightDockCloseOthersIcon({
  className = 'cx-right-dock-context-icon',
}: {
  readonly className?: string
}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='5.5' y='3.25' width='5' height='9.5' rx='1.25' stroke='currentColor' strokeWidth='1.3' />
      <path
        d='M2.25 6.5L3.75 8L2.25 9.5M13.75 6.5L12.25 8L13.75 9.5'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function RightDockCloseRightIcon({
  className = 'cx-right-dock-context-icon',
}: {
  readonly className?: string
}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M3.25 3V13' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
      <path
        d='M6.25 8H13M10.25 5.25L13 8L10.25 10.75'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function RightDockCloseAllIcon({
  className = 'cx-right-dock-context-icon',
}: {
  readonly className?: string
}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.3' />
      <path
        d='M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function RightDockChevronIcon({
  direction,
  className = 'cx-right-dock-tab-action-icon',
}: {
  readonly direction: 'left' | 'right' | 'down'
  readonly className?: string
}) {
  const path = direction === 'left'
    ? 'M9.75 3.75L5.5 8L9.75 12.25'
    : direction === 'right'
    ? 'M6.25 3.75L10.5 8L6.25 12.25'
    : 'M3.75 6.25L8 10.5L12.25 6.25'
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d={path} stroke='currentColor' strokeWidth='1.45' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
  )
}

export function RightDockCheckIcon({ className = 'cx-right-dock-tab-action-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.5 8.5L6.5 11.5L12.5 4.75'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function RightDockContextLinkIcon({
  className = 'cx-side-conv-context-icon',
}: {
  readonly className?: string
}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M6.25 9.75L9.75 6.25M5.25 6.75L3.75 8.25C2.65 9.35 2.65 11.15 3.75 12.25C4.85 13.35 6.65 13.35 7.75 12.25L9.25 10.75M6.75 5.25L8.25 3.75C9.35 2.65 11.15 2.65 12.25 3.75C13.35 4.85 13.35 6.65 12.25 7.75L10.75 9.25'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
      />
    </svg>
  )
}

export function RightDockSendIcon({ className = 'cx-side-conv-send-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 12.5V3.5M4.5 7L8 3.5L11.5 7'
        stroke='currentColor'
        strokeWidth='1.55'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Render a crisp semantic icon for built-in and external right-dock pane providers. */
export function PaneProviderIcon({
  icon,
  paneType,
  className = 'cx-right-dock-provider-icon',
}: {
  readonly icon?: string
  readonly paneType?: string
  readonly className?: string
}) {
  const key = (icon || paneType || '').toLowerCase()
  if (key.startsWith('host:')) {
    return <Icon name={icon as 'host:chat'} className={className} aria-hidden='true' />
  }
  if (key.includes('browser') || key.includes('globe') || key.includes('web') || key.includes('cdp')) {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <circle cx='8' cy='8' r='5.75' stroke='currentColor' strokeWidth='1.3' />
        <ellipse cx='8' cy='8' rx='2.6' ry='5.75' stroke='currentColor' strokeWidth='1.2' />
        <path d='M2.5 8H13.5' stroke='currentColor' strokeWidth='1.2' />
      </svg>
    )
  }
  if (key.includes('terminal') || key.includes('console') || key.includes('shell')) {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='2' y='2.75' width='12' height='10.5' rx='2' stroke='currentColor' strokeWidth='1.3' />
        <path
          d='M4.75 6.25L7 8L4.75 9.75M8.25 9.75H11'
          stroke='currentColor'
          strokeWidth='1.3'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (key.includes('mobile') || key.includes('phone') || key.includes('smartphone')) {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='4.25' y='1.75' width='7.5' height='12.5' rx='1.8' stroke='currentColor' strokeWidth='1.3' />
        <path d='M7 11.75H9' stroke='currentColor' strokeWidth='1.3' strokeLinecap='round' />
      </svg>
    )
  }
  if (key.includes('desktop') || key.includes('monitor') || key.includes('cua') || key.includes('remote')) {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <rect x='2' y='2.5' width='12' height='8.5' rx='1.6' stroke='currentColor' strokeWidth='1.3' />
        <path d='M5.5 13.5H10.5M8 11V13.5' stroke='currentColor' strokeWidth='1.3' strokeLinecap='round' />
      </svg>
    )
  }
  if (key.includes('conversation') || key.includes('chat') || key.includes('message')) {
    return (
      <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M2.5 4.25C2.5 3.28 3.28 2.5 4.25 2.5H11.75C12.72 2.5 13.5 3.28 13.5 4.25V9.5C13.5 10.47 12.72 11.25 11.75 11.25H6.5L3.5 13.5V11.25H4.25C3.28 11.25 2.5 10.47 2.5 9.5V4.25Z'
          stroke='currentColor'
          strokeWidth='1.3'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.5' width='11.5' height='11' rx='2' stroke='currentColor' strokeWidth='1.3' />
      <path d='M2.5 5.5H13.5' stroke='currentColor' strokeWidth='1.2' />
    </svg>
  )
}
