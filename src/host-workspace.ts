import type { CordisXCommands, CordisXIconToken } from 'cordisx/contracts'
import type { createElement } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import type {
  WorkbenchExternalDrag,
  WorkbenchLayout,
  WorkbenchPaneRenderProps,
} from './conversations-workbench-model.js'
import type { GroupMode } from './organization.js'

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
  readonly toggleFocusView?: () => void
  readonly toggleMoreMenu?: () => void
  readonly openCreate?: () => void
  readonly setGroupMode?: (mode: GroupMode) => void
  readonly toggleArchived?: () => void
  readonly expandAllGroups?: () => void
  readonly collapseAllGroups?: () => void
  readonly refreshList?: () => void
}

export type WebChatHeaderBridge = {
  readonly bind: (handlers: WebChatHeaderHandlers) => () => void
  readonly setCanCreate: (canCreate: boolean) => void
  readonly dispose: () => void
}

export type SettingsHeaderBridge = {
  readonly bind: (onResetPlatformDefaults: () => void | Promise<void>) => () => void
  readonly setCanReset: (canReset: boolean) => void
  readonly dispose: () => void
}

export type HostSplitWorkbenchProps = {
  readonly layout: WorkbenchLayout
  readonly onLayoutChange: (next: WorkbenchLayout) => void
  readonly renderPane: (props: WorkbenchPaneRenderProps) => HostElement
  readonly createSplitItemKey?: (sourcePaneId: string, direction: 'horizontal' | 'vertical') => string
  readonly minPaneWidth?: number
  readonly minPaneHeight?: number
  readonly narrowBreakpoint?: number
  readonly maxPanes?: number
  readonly externalDrag?: WorkbenchExternalDrag | null
  readonly onNarrowModeChange?: (narrow: boolean) => void
  readonly labels?: {
    readonly resize?: string
    readonly dropLeft?: string
    readonly dropRight?: string
    readonly dropTop?: string
    readonly dropBottom?: string
    readonly dropCenter?: string
  }
  readonly className?: string
}

export type HostSplitWorkbenchComponent = (props: HostSplitWorkbenchProps) => HostElement

const WORKSPACE_COLUMNS_KEY = ['Workspace', 'Columns'].join('')
const SPLIT_WORKBENCH_KEY = ['Split', 'Workbench'].join('')

export function resolveWorkspaceColumns(): HostWorkspaceColumnsComponent | undefined {
  const candidate = Reflect.get(cordisxUi, WORKSPACE_COLUMNS_KEY)
  return typeof candidate === 'function' ? (candidate as HostWorkspaceColumnsComponent) : undefined
}

export function resolveSplitWorkbench(): HostSplitWorkbenchComponent | undefined {
  const candidate = Reflect.get(cordisxUi, SPLIT_WORKBENCH_KEY)
  return typeof candidate === 'function' ? (candidate as HostSplitWorkbenchComponent) : undefined
}

const SECONDARY_HEADER_COMMANDS: readonly {
  readonly id: string
  readonly key: string
  readonly fallback: string
  readonly icon: CordisXIconToken
  readonly invoke: (handlers: WebChatHeaderHandlers) => void
}[] = [
  {
    id: 'group-mode-custom',
    key: 'group.mode.custom',
    fallback: 'Custom groups',
    icon: 'host:layers',
    invoke: h => h.setGroupMode?.('custom'),
  },
  {
    id: 'group-mode-project',
    key: 'group.mode.project',
    fallback: 'By project',
    icon: 'host:hierarchy',
    invoke: h => h.setGroupMode?.('project'),
  },
  {
    id: 'group-mode-runtime',
    key: 'group.mode.runtime',
    fallback: 'By runtime',
    icon: 'host:settings',
    invoke: h => h.setGroupMode?.('runtime'),
  },
  {
    id: 'group-mode-model',
    key: 'group.mode.model',
    fallback: 'By model',
    icon: 'host:chat',
    invoke: h => h.setGroupMode?.('model'),
  },
  {
    id: 'group-mode-tag',
    key: 'group.mode.tag',
    fallback: 'By tag',
    icon: 'host:fit',
    invoke: h => h.setGroupMode?.('tag'),
  },
  {
    id: 'toggle-archived',
    key: 'archived.toggle',
    fallback: 'Archived chats',
    icon: 'host:archive',
    invoke: h => h.toggleArchived?.(),
  },
  {
    id: 'expand-all-groups',
    key: 'groups.expand.all',
    fallback: 'Expand all sections',
    icon: 'host:layers',
    invoke: h => h.expandAllGroups?.(),
  },
  {
    id: 'collapse-all-groups',
    key: 'groups.collapse.all',
    fallback: 'Collapse all sections',
    icon: 'host:layers',
    invoke: h => h.collapseAllGroups?.(),
  },
  {
    id: 'refresh-list',
    key: 'refresh.list',
    fallback: 'Refresh chat list',
    icon: 'host:refresh',
    invoke: h => h.refreshList?.(),
  },
]

export function createWebChatHeaderBridge(
  commands: Pick<CordisXCommands, 'register'> | undefined,
): WebChatHeaderBridge {
  let disposed = false
  let activeToken: symbol | undefined
  let handlers: WebChatHeaderHandlers | undefined
  let canCreate = false
  let disposeSearch: (() => void) | undefined
  let disposeFocusView: (() => void) | undefined
  let disposeMoreMenu: (() => void) | undefined
  let disposeNewChat: (() => void) | undefined
  const secondaryDisposers = new Map<string, () => void>()

  const disposeSecondaryCommands = () => {
    for (const dispose of secondaryDisposers.values()) dispose()
    secondaryDisposers.clear()
  }

  const disposeAllCommands = () => {
    disposeSearch?.()
    disposeSearch = undefined
    disposeFocusView?.()
    disposeFocusView = undefined
    disposeMoreMenu?.()
    disposeMoreMenu = undefined
    disposeNewChat?.()
    disposeNewChat = undefined
    disposeSecondaryCommands()
  }

  const syncFocusViewCommand = () => {
    if (disposed || !commands || !handlers?.toggleFocusView) {
      disposeFocusView?.()
      disposeFocusView = undefined
      return
    }
    if (disposeFocusView !== undefined) return
    disposeFocusView = commands.register(
      {
        id: 'toggle-focus-view',
        title: { key: 'focus.view.toggle', fallback: 'Focus view' },
        icon: 'host:fit',
      },
      () => {
        if (disposed) return
        handlers?.toggleFocusView?.()
      },
    )
  }

  const syncMoreMenuCommand = () => {
    if (disposed || !commands || !handlers?.toggleMoreMenu) {
      disposeMoreMenu?.()
      disposeMoreMenu = undefined
      return
    }
    if (disposeMoreMenu !== undefined) return
    disposeMoreMenu = commands.register(
      {
        id: 'toggle-more-menu',
        title: { key: 'more.actions', fallback: 'More actions' },
        icon: 'host:more',
      },
      () => {
        if (disposed) return
        handlers?.toggleMoreMenu?.()
      },
    )
  }

  const syncNewChatCommand = () => {
    if (disposed || !commands || !handlers?.openCreate || !canCreate) {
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
        handlers?.openCreate?.()
      },
    )
  }

  const syncSecondaryCommands = () => {
    if (disposed || !commands || !handlers) {
      disposeSecondaryCommands()
      return
    }
    const hasExtendedHandlers = Boolean(
      handlers.setGroupMode || handlers.toggleArchived || handlers.expandAllGroups
        || handlers.collapseAllGroups || handlers.refreshList,
    )
    if (!hasExtendedHandlers) {
      disposeSecondaryCommands()
      return
    }
    for (const spec of SECONDARY_HEADER_COMMANDS) {
      if (secondaryDisposers.has(spec.id)) continue
      const dispose = commands.register(
        {
          id: spec.id,
          title: { key: spec.key, fallback: spec.fallback },
          icon: spec.icon,
        },
        () => {
          if (disposed || !handlers) return
          spec.invoke(handlers)
        },
      )
      secondaryDisposers.set(spec.id, dispose)
    }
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
      syncFocusViewCommand()
      syncMoreMenuCommand()
      syncNewChatCommand()
      syncSecondaryCommands()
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

export function createSettingsHeaderBridge(
  commands: Pick<CordisXCommands, 'register'> | undefined,
): SettingsHeaderBridge {
  let disposed = false
  let activeToken: symbol | undefined
  let onReset: (() => void | Promise<void>) | undefined
  let canReset = false
  let disposeReset: (() => void) | undefined

  const syncResetCommand = () => {
    if (disposed || !commands || !onReset || !canReset) {
      disposeReset?.()
      disposeReset = undefined
      return
    }
    if (disposeReset !== undefined) return
    disposeReset = commands.register(
      {
        id: 'reset-settings-platform-defaults',
        title: { key: 'settings.layered.reset.platform', fallback: 'Reset to platform default' },
        icon: 'host:refresh',
      },
      async () => {
        if (disposed) return
        await onReset?.()
      },
    )
  }

  return {
    bind(nextOnReset) {
      if (disposed || !commands) return () => undefined
      const token = Symbol('settings-header')
      activeToken = token
      onReset = nextOnReset
      syncResetCommand()
      return () => {
        if (activeToken !== token) return
        activeToken = undefined
        onReset = undefined
        disposeReset?.()
        disposeReset = undefined
      }
    },
    setCanReset(next) {
      canReset = next
      syncResetCommand()
    },
    dispose() {
      if (disposed) return
      disposed = true
      activeToken = undefined
      onReset = undefined
      canReset = false
      disposeReset?.()
      disposeReset = undefined
    },
  }
}
