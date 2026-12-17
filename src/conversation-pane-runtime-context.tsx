import type { Context } from '@deepseek-ai/cordis'
import type {
  CordisXModelDescriptor,
  CordisXPlatform,
  CordisXSessionProjection,
  CordisXSessionSummary,
} from 'cordisx/contracts'
import { createContext, useContext } from 'cordisx/react'
import type { ProviderIconMap } from './brand-icons.js'
import type { RuntimeDefaultPolicyMap } from './execution-policy-preference.js'
import type { Copy } from './locales.js'
import type { OrganizationState } from './organization.js'
import type { RuntimeTarget } from './runtime-targets.js'
import type { Ref } from './session.js'
import type { SideConversationFocusedMessage } from './side-conversation-context.js'
import type { SideConversationRelationKind } from './side-conversation-relations.js'

export type OpenSideConversationOptions = {
  readonly mode?: 'new-inherited' | 'browse'
  readonly focusedMessage?: SideConversationFocusedMessage
  readonly title?: string
  readonly sessionRef?: Ref
}

export type ConversationDockRuntimeValue = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly documents?: Context['documents']
  readonly hostId: string
  readonly sessions: readonly CordisXSessionSummary[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  readonly org?: OrganizationState
  readonly providerIcons?: ProviderIconMap
  readonly activeSessionRef?: Ref
  readonly activeSessionProjection?: CordisXSessionProjection
  readonly activeDraftCwd?: string
  readonly activeDraftModel?: CordisXModelDescriptor['ref']
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onUpdateSessionSummary?: (chat: CordisXSessionProjection) => void
  readonly onOpenSessionInMain?: (ref: Ref) => void
  readonly onOpenSideConversation?: (options?: OpenSideConversationOptions) => void
  readonly onCreatedSideSession?: (session: CordisXSessionSummary) => void
  readonly onLinkSideConversation?: (childRef: Ref, parentKey: string, relation: SideConversationRelationKind) => void
  readonly onArchiveSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  readonly onRestoreSession?: (chat: CordisXSessionProjection) => Promise<{ readonly persisted: boolean }>
  readonly onForkedSession?: (forked: CordisXSessionSummary) => void
  readonly onDeletedSession?: (ref: Ref) => void
}

export const ConversationDockRuntimeContext = createContext<ConversationDockRuntimeValue | undefined>(undefined)

export function useConversationDockRuntime(): ConversationDockRuntimeValue | undefined {
  return useContext(ConversationDockRuntimeContext)
}

export function RightDockToggleIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='1.75' y='2.5' width='12.5' height='11' rx='2' stroke='currentColor' strokeWidth='1.35' />
      <path d='M10 2.75V13.25' stroke='currentColor' strokeWidth='1.35' />
      <path d='M11.6 5.5H12.7M11.6 8H12.7' stroke='currentColor' strokeWidth='1.2' strokeLinecap='round' />
    </svg>
  )
}
