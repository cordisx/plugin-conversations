import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { createContext, useContext } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import type { ProviderIconMap } from './brand-icons.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'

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
  readonly onOpenSessionInMain?: (ref: Ref) => void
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
