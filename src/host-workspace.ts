import type { CordisXCommands } from 'cordisx/contracts'
import type { createElement } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'

type HostElement = ReturnType<typeof createElement>

export type HostWorkspaceColumnsProps = {
  readonly className?: string
  readonly middle?: HostElement | null | false
  readonly main: HostElement
  readonly middleLabel?: string
  readonly mainLabel?: string
  readonly separatorLabel?: string
  readonly initialMiddleSize?: number
  readonly minMiddleSize?: number
  readonly maxMiddleSize?: number
  readonly narrowBreakpoint?: number
  readonly narrowView?: 'middle' | 'main'
  readonly defaultNarrowView?: 'middle' | 'main'
  readonly onNarrowViewChange?: (view: 'middle' | 'main') => void
  readonly onNarrowModeChange?: (narrow: boolean) => void
  readonly narrowBackLabel?: string
  readonly middleCollapsible?: boolean
  readonly middleCollapsed?: boolean
  readonly defaultMiddleCollapsed?: boolean
  readonly onMiddleCollapsedChange?: (collapsed: boolean) => void
  readonly collapseMiddleLabel?: string
  readonly expandMiddleLabel?: string
}

export type HostWorkspaceColumnsComponent = (props: HostWorkspaceColumnsProps) => HostElement

export type WebChatHeaderHandlers = {
  readonly toggleSearch: () => void
  readonly openCreate: () => void
}

export type WebChatHeaderBridge = {
  readonly bind: (handlers: WebChatHeaderHandlers) => () => void
  readonly setCanCreate: (canCreate: boolean) => void
  readonly dispose: () => void
}

const WORKSPACE_COLUMNS_KEY = ['Workspace', 'Columns'].join('')

export function resolveWorkspaceColumns(): HostWorkspaceColumnsComponent | undefined {
  const candidate = Reflect.get(cordisxUi, WORKSPACE_COLUMNS_KEY)
  return typeof candidate === 'function' ? (candidate as HostWorkspaceColumnsComponent) : undefined
}

export function createWebChatHeaderBridge(
  commands: Pick<CordisXCommands, 'register'> | undefined,
): WebChatHeaderBridge {
  let disposed = false
  let activeToken: symbol | undefined
  let handlers: WebChatHeaderHandlers | undefined
  let canCreate = false
  let disposeSearch: (() => void) | undefined
  let disposeNewChat: (() => void) | undefined

  const disposeAllCommands = () => {
    disposeSearch?.()
    disposeSearch = undefined
    disposeNewChat?.()
    disposeNewChat = undefined
  }

  const syncNewChatCommand = () => {
    if (disposed || !commands || !handlers || !canCreate) {
      disposeNewChat?.()
      disposeNewChat = undefined
      return
    }
    if (disposeNewChat !== undefined) return
    disposeNewChat = commands.register(
      {
        id: 'new-chat',
        title: { key: 'new.chat', fallback: 'New chat' },
        icon: 'host:new',
      },
      () => {
        if (disposed) return
        handlers?.openCreate()
      },
    )
  }

  return {
    bind(nextHandlers) {
      if (disposed || !commands) return () => undefined
      const token = Symbol('web-chat-header')
      activeToken = token
      handlers = nextHandlers
      if (disposeSearch === undefined) {
        disposeSearch = commands.register(
          {
            id: 'toggle-search',
            title: { key: 'search', fallback: 'Search' },
            icon: 'host:search',
          },
          () => {
            if (disposed) return
            handlers?.toggleSearch()
          },
        )
      }
      syncNewChatCommand()
      return () => {
        if (activeToken !== token) return
        activeToken = undefined
        handlers = undefined
        disposeAllCommands()
      }
    },
    setCanCreate(next) {
      canCreate = next
      syncNewChatCommand()
    },
    dispose() {
      if (disposed) return
      disposed = true
      activeToken = undefined
      handlers = undefined
      canCreate = false
      disposeAllCommands()
    },
  }
}
