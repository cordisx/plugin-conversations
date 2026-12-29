import { conversationRoute } from './conversation-route.js'
import { messages } from './locales.js'
import type { ModelProvidersFacade, ModelProviderSummary } from './brand-icons.js'
import {
  type ComposerStatusBarItemProps,
  type ComposerStatusBarItemRegistration,
  type ComposerStatusBarLocale,
  type ComposerStatusBarTheme,
  CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1,
  type ConversationsComposerStatusBarService,
  createScopedComposerStatusBarService,
  ensureDefaultComposerStatusBarItems,
  getDefaultComposerStatusBarRegistry,
} from './composer-status-bar.js'
import { BUILTIN_COMPOSER_STATUS_ITEMS } from './composer-status-builtins.js'
import type { ComposerStatusZone } from './composer-status-layout.js'
import type { ComposerStatusMetrics, ComposerStatusMetricSource } from './composer-status-metrics.js'
import {
  attachGlobalConversationPaneBridge,
  bindSlotConversationPaneDiscovery,
  CONVERSATION_PANE_CONTRACT_V1,
  CONVERSATION_PANE_GLOBAL_REGISTRY_KEY,
  CONVERSATION_PANE_PREINIT_QUEUE_KEY,
  CONVERSATION_PANE_REGISTER_EVENT,
  CONVERSATION_PANE_SLOT_NAME,
  type ConversationPaneCloseMode,
  type ConversationPaneGroup,
  type ConversationPaneIconLayer,
  type ConversationPaneIconLayerKind,
  type ConversationPaneInstance,
  type ConversationPaneInstancePatch,
  type ConversationPaneLaunchTarget,
  type ConversationPaneLaunchTargetGroup,
  type ConversationPanePendingReviewComment,
  type ConversationPaneProvider,
  type ConversationPaneRenderContext,
  type ConversationPaneReviewBounds,
  type ConversationPaneReviewComment,
  type ConversationPaneReviewCommentsController,
  type ConversationPaneScope,
  type ConversationsPaneRegistryService,
  createConversationPaneRegistry,
  createScopedConversationPaneService,
  ensureDefaultConversationPaneProviders,
  getDefaultConversationPaneRegistry,
  isPaneDetachHideable,
  registerConversationPaneProvider,
  unregisterConversationPaneProvider,
} from './conversation-pane-contract.js'
import {
  attachGlobalConversationSidebarFilterBridge,
  bindSlotConversationSidebarFilterDiscovery,
  CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1,
  CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY,
  CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY,
  CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT,
  CONVERSATION_SIDEBAR_FILTER_SLOT_NAME,
  type ConversationSidebarFilterContribution,
  type ConversationSidebarFilterControl,
  type ConversationsSidebarFilterRegistryService,
  createConversationSidebarFilterRegistry,
  createScopedConversationSidebarFilterService,
  getDefaultConversationSidebarFilterRegistry,
  registerConversationSidebarFilter,
  type SidebarFilterCatalogContext,
  type SidebarFilterLocale,
  type SidebarFilterLocalizedText,
  type SidebarFilterOption,
  type SidebarFilterRenderContext,
  type SidebarFilterStatusTone,
  unregisterConversationSidebarFilter,
} from './conversation-sidebar-filter-contract.js'
import { LAZY_SIDE_CONVERSATION_PANE_PROVIDER } from './side-conversation-pane-builtin.js'
import { HostLoadingState } from './host-loading-state.js'
import { registerConversationsShortcuts } from './host-shortcuts.js'
import {
  createSettingsHeaderBridge,
  createWebChatHeaderBridge,
  type SettingsHeaderBridge,
  type WebChatHeaderBridge,
} from './host-workspace.js'
import { getDefaultPluginHydrationTracker } from './plugin-renderer-pending.js'
import { isGuestReadOnlyPrincipal, readSessionPrincipal } from './session-principal.js'
import {
  CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1,
  type ConversationsToolRenderersService,
  createScopedToolRendererService,
  getDefaultToolRendererRegistry,
  type ResolvedToolRendererMatch,
  type ToolRenderContext,
  type ToolRendererMatch,
  type ToolRendererPlacement,
  type ToolRendererProps,
  type ToolRendererRegistration,
} from './tool-renderers.js'
export {
  type ComposerStatusBarItemProps,
  type ComposerStatusBarItemRegistration,
  type ComposerStatusBarLocale,
  type ComposerStatusBarTheme,
  type ComposerStatusMetrics,
  type ComposerStatusMetricSource,
  type ComposerStatusZone,
  CONVERSATIONS_COMPOSER_STATUS_BAR_CONTRACT_V1,
  CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1,
  type ConversationsComposerStatusBarService,
  type ConversationsToolRenderersService,
  type ResolvedToolRendererMatch,
  type ToolRenderContext,
  type ToolRendererMatch,
  type ToolRendererPlacement,
  type ToolRendererProps,
  type ToolRendererRegistration,
}
export {
  CONVERSATION_PANE_CONTRACT_V1,
  CONVERSATION_PANE_GLOBAL_REGISTRY_KEY,
  CONVERSATION_PANE_PREINIT_QUEUE_KEY,
  CONVERSATION_PANE_REGISTER_EVENT,
  CONVERSATION_PANE_SLOT_NAME,
  type ConversationPaneCloseMode,
  type ConversationPaneGroup,
  type ConversationPaneIconLayer,
  type ConversationPaneIconLayerKind,
  type ConversationPaneInstance,
  type ConversationPaneInstancePatch,
  type ConversationPaneLaunchTarget,
  type ConversationPaneLaunchTargetGroup,
  type ConversationPanePendingReviewComment,
  type ConversationPaneProvider,
  type ConversationPaneRenderContext,
  type ConversationPaneReviewBounds,
  type ConversationPaneReviewComment,
  type ConversationPaneReviewCommentsController,
  type ConversationPaneScope,
  type ConversationsPaneRegistryService,
  createConversationPaneRegistry,
  createScopedConversationPaneService,
  getDefaultConversationPaneRegistry,
  isPaneDetachHideable,
  registerConversationPaneProvider,
  unregisterConversationPaneProvider,
}
export {
  CONVERSATION_SIDEBAR_FILTER_CONTRACT_V1,
  CONVERSATION_SIDEBAR_FILTER_GLOBAL_REGISTRY_KEY,
  CONVERSATION_SIDEBAR_FILTER_PREINIT_QUEUE_KEY,
  CONVERSATION_SIDEBAR_FILTER_REGISTER_EVENT,
  CONVERSATION_SIDEBAR_FILTER_SLOT_NAME,
  type ConversationSidebarFilterContribution,
  type ConversationSidebarFilterControl,
  type ConversationsSidebarFilterRegistryService,
  createConversationSidebarFilterRegistry,
  createScopedConversationSidebarFilterService,
  getDefaultConversationSidebarFilterRegistry,
  registerConversationSidebarFilter,
  type SidebarFilterCatalogContext,
  type SidebarFilterLocale,
  type SidebarFilterLocalizedText,
  type SidebarFilterOption,
  type SidebarFilterRenderContext,
  type SidebarFilterStatusTone,
  unregisterConversationSidebarFilter,
}
export {
  TOOL_PRESENTATION_CONTRACT_V1,
  TOOL_PRESENTATION_SENTINEL_V1,
  type ToolPresentationBlock,
  type ToolPresentationChannel,
  type ToolPresentationPlacement,
  type ToolPresentationStatus,
  type ToolPresentationTarget,
  type ToolPresentationV1,
} from './tool-presentation.js'
import type { Context } from '@deepseek-ai/cordis'
import { defineReactPage as defineHostReactPage, lazy, Suspense } from 'cordisx/react'
import {
  CORDISX_PAGE_SCHEMA_V3,
  CORDISX_PAGE_SCHEMA_V4,
  CORDISX_PLUGIN_MANIFEST_SCHEMA_V13,
  CORDISX_ROUTE_SCHEMA_V2,
  CORDISX_SURFACE_CONTRIBUTION_SCHEMA_V9,
  type CordisXCommands,
  type CordisXManagerSettingsNavigationItem,
  type CordisXPageHeaderActionV4,
  type CordisXPluginManifestV13,
  type CordisXReactPageProps,
} from 'cordisx/contracts'

export const name = 'conversations'
export const inject = ['i18n', 'pages', 'routes', 'slots', 'platform', 'documents', 'commands']
const exact = ['tasks.content.read', 'tasks.create', 'tasks.control', 'turns.submit', 'turns.control'] as const
export const manifest = {
  $schema: CORDISX_PLUGIN_MANIFEST_SCHEMA_V13,
  schemaVersion: 13,
  id: name,
  name: 'Conversations',
  services: [],
  capabilities: [
    { name: 'models.read', required: false, scope: {} },
    { name: 'tasks.catalog.read', required: false, scope: {} },
    {
      name: 'ui.extension-points.render',
      required: false,
      scope: { extensionPoints: ['manager.settings.navigation-items', 'manager.content'] },
    },
    ...exact.map(name => ({ name, required: false as const, scope: { runtime: 'exact-request' as const } })),
  ],
} satisfies CordisXPluginManifestV13

const title = { key: 'title', fallback: 'Conversations' }
const description = { key: 'description', fallback: 'Chat with a model available through CordisX.' }
const settingsTitle = { key: 'settings.page.title', fallback: 'Conversations UI' }
const settingsDescription = {
  key: 'settings.page.description',
  fallback: 'Configure default composer status bar behavior, indicator layout, and conversation interface preferences.',
}
const settingsGroupId = 'interface' as const
const legacySettingsGroup = { key: 'settings.nav.group', fallback: 'Interface' }
const webChatHeaderActions: readonly CordisXPageHeaderActionV4[] = [
  {
    id: 'search',
    label: { key: 'search', fallback: 'Search chats' },
    icon: 'host:search',
    command: { id: 'toggle-search' },
  },
  {
    id: 'focus-view',
    label: { key: 'focus.view.tooltip', fallback: 'Focus view: running, pinned, and active within 3 days' },
    icon: 'host:fit',
    command: { id: 'toggle-focus-view' },
  },
  {
    id: 'more',
    label: { key: 'more.actions', fallback: 'More actions' },
    icon: 'host:more',
    command: { id: 'toggle-more-menu' },
  },
]
const settingsHeaderActions: readonly CordisXPageHeaderActionV4[] = [
  {
    id: 'reset-platform-defaults',
    label: { key: 'settings.layered.reset.platform', fallback: 'Reset to platform default' },
    tooltip: {
      key: 'settings.layered.reset.platform.tooltip',
      fallback: 'Personal overrides active — click to reset to platform default',
    },
    icon: 'host:refresh',
    presentation: 'text',
    command: { id: 'reset-settings-platform-defaults' },
  },
]
const Page = lazy(async () => ({ default: (await import('./overview-page.js')).OverviewPage }))
const GuestPage = lazy(async () => ({ default: (await import('./guest-chat-pane.js')).GuestReadOnlyPage }))
const SettingsPage = lazy(async () => ({
  default: (await import('./conversations-settings-page.js')).ConversationsSettingsPage,
}))
const ToastViewport = lazy(async () => ({ default: (await import('./toast-notifications.js')).ToastViewport }))
type ReactPageRouteUpdateOptions = Readonly<{ routeUpdates: 'same-page/v1' }>
const defineReactPage: (
  component: Parameters<typeof defineHostReactPage>[0],
  options?: ReactPageRouteUpdateOptions,
) => ReturnType<typeof defineHostReactPage> = defineHostReactPage
const samePageRouteUpdates: ReactPageRouteUpdateOptions = { routeUpdates: 'same-page/v1' }

function readCommandsService(ctx: Context): Pick<CordisXCommands, 'register'> | undefined {
  try {
    const candidate = Reflect.get(ctx, 'commands')
    if (candidate && typeof candidate === 'object' && typeof Reflect.get(candidate, 'register') === 'function') {
      return candidate as Pick<CordisXCommands, 'register'>
    }
  } catch { /* Unavailable on minimal contexts or older Hosts. */ }
  return undefined
}

function readModelProvidersFacade(ctx: Context): ModelProvidersFacade | undefined {
  try {
    const candidate = Reflect.get(ctx, 'modelProviders')
    if (
      candidate && typeof candidate === 'object'
      && Reflect.get(candidate, 'contract') === 'cordisx.model-providers/v1'
    ) {
      return candidate as ModelProvidersFacade
    }
  } catch { /* Unavailable on older Hosts without modelProviders. */ }
  return undefined
}

function createOptionalModelProviders(ctx: Context): ModelProvidersFacade {
  let current = readModelProvidersFacade(ctx)
  let unsubscribeUpstream: (() => void) | undefined
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const attach = (next: ModelProvidersFacade | undefined) => {
    if (next === current) return
    unsubscribeUpstream?.()
    unsubscribeUpstream = undefined
    current = next
    if (next && listeners.size > 0) {
      try {
        unsubscribeUpstream = next.subscribe(notify)
      } catch { /* Host owner unavailable. */ }
    }
    notify()
  }
  try {
    ctx.inject(['modelProviders'], childCtx => {
      attach(readModelProvidersFacade(childCtx))
    })
  } catch { /* Safe noop on Hosts without modelProviders service. */ }
  return {
    contract: 'cordisx.model-providers/v1',
    list(): readonly ModelProviderSummary[] {
      const facade = current ?? readModelProvidersFacade(ctx)
      if (!facade) return []
      try {
        return facade.list()
      } catch {
        return []
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      const facade = current ?? readModelProvidersFacade(ctx)
      if (facade && !unsubscribeUpstream) {
        try {
          unsubscribeUpstream = facade.subscribe(notify)
        } catch { /* Host owner unavailable. */ }
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          unsubscribeUpstream?.()
          unsubscribeUpstream = undefined
        }
      }
    },
  }
}

function registerChatRoutes(ctx: Context, base: string, outlet: 'main' | 'manager.content', path: string) {
  for (
    const [suffix, segment] of [['', ''], ['-new', '/new'], ['-session', '/sessions/:providerId/:sessionId']] as const
  ) {
    ctx.routes.register({
      $schema: CORDISX_ROUTE_SCHEMA_V2,
      schemaVersion: 2,
      id: base + suffix,
      path: path + segment,
      page: base,
      outlet,
      title,
      description,
    })
  }
}

function pageNavigation(mount: CordisXReactPageProps) {
  const route = conversationRoute(mount)
  return route ? { route, resolveSessionLink: route.resolveSessionLink } : {}
}

function renderConversationsPage(
  mount: CordisXReactPageProps,
  deps: {
    readonly platform: Context['platform']
    readonly documents: Context['documents']
    readonly modelProviders: ModelProvidersFacade
    readonly embedded?: boolean
    readonly hasHostHeaderActions?: boolean
    readonly headerBridge?: WebChatHeaderBridge
  },
) {
  const nav = pageNavigation(mount)
  const principal = readSessionPrincipal()
  if (isGuestReadOnlyPrincipal(principal)) {
    return (
      <Suspense fallback={<HostLoadingState variant='page' delayed fallback={null} />}>
        <GuestPage
          route={nav.route}
          t={mount.t}
          platform={deps.platform}
          modelProviders={deps.modelProviders}
          embedded={deps.embedded}
          principal={principal}
        />
        <ToastViewport dismissLabel={mount.t('attach.staged.dismiss')} />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<HostLoadingState variant='page' delayed fallback={null} />}>
      <Page
        {...nav}
        t={mount.t}
        platform={deps.platform}
        documents={deps.documents}
        modelProviders={deps.modelProviders}
        embedded={deps.embedded}
        hasHostHeaderActions={deps.hasHostHeaderActions}
        headerBridge={deps.headerBridge}
      />
      <ToastViewport dismissLabel={mount.t('attach.staged.dismiss')} />
    </Suspense>
  )
}

export function apply(ctx: Context) {
  const modelProviders = createOptionalModelProviders(ctx)
  const toolRenderers = createScopedToolRendererService(getDefaultToolRendererRegistry())
  const stopHydrationWindow = getDefaultPluginHydrationTracker().beginHydrationWindow(toolRenderers)
  const statusBarBacking = getDefaultComposerStatusBarRegistry()
  ensureDefaultComposerStatusBarItems(BUILTIN_COMPOSER_STATUS_ITEMS, statusBarBacking)
  const composerStatusBar = createScopedComposerStatusBarService(statusBarBacking)
  const paneBacking = getDefaultConversationPaneRegistry()
  ensureDefaultConversationPaneProviders([LAZY_SIDE_CONVERSATION_PANE_PROVIDER], paneBacking)
  const stopGlobalPaneBridge = attachGlobalConversationPaneBridge(paneBacking)
  const stopSlotPaneBridge = bindSlotConversationPaneDiscovery(ctx.slots, paneBacking)
  const conversationsPanes = createScopedConversationPaneService(paneBacking)
  const sidebarFilterBacking = getDefaultConversationSidebarFilterRegistry()
  const stopGlobalSidebarFilterBridge = attachGlobalConversationSidebarFilterBridge(sidebarFilterBacking)
  const stopSlotSidebarFilterBridge = bindSlotConversationSidebarFilterDiscovery(ctx.slots, sidebarFilterBacking)
  const conversationsSidebarFilters = createScopedConversationSidebarFilterService(sidebarFilterBacking)
  const unregisterShortcuts = registerConversationsShortcuts()
  try {
    const reflect = Reflect.get(ctx, 'reflect') as
      | {
        readonly provide?: (name: string, value: unknown) => unknown
        readonly notify?: (names: string[]) => unknown
      }
      | undefined
    if (reflect && typeof reflect.provide === 'function') {
      reflect.provide('conversationsToolRenderers', toolRenderers)
      reflect.provide('conversationsComposerStatusBar', composerStatusBar)
      reflect.provide('conversationsPanes', conversationsPanes)
      reflect.provide('conversationsSidebarFilters', conversationsSidebarFilters)
      if (typeof reflect.notify === 'function') {
        reflect.notify(['conversationsToolRenderers', 'conversationsComposerStatusBar', 'conversationsPanes'])
        reflect.notify(['conversationsSidebarFilters'])
      }
    }
    ctx.effect?.(() => () => {
      stopHydrationWindow()
      stopGlobalPaneBridge()
      stopSlotPaneBridge()
      stopGlobalSidebarFilterBridge()
      stopSlotSidebarFilterBridge()
      unregisterShortcuts()
      toolRenderers.dispose()
      composerStatusBar.dispose()
      conversationsPanes.dispose()
      conversationsSidebarFilters.dispose()
    })
  } catch { /* Minimal test contexts may omit Cordis reflect/lifecycle hooks. */ }
  ctx.i18n.define({
    namespace: name,
    locale: 'en',
    default: true,
    messages: { ...messages(1), title: 'Conversations', description: description.fallback },
  })
  ctx.i18n.define({
    namespace: name,
    locale: 'zh-CN',
    messages: { ...messages(0), title: '对话', description: '使用 CordisX 中可用的模型进行对话。' },
  })
  ctx.pages.register(
    { $schema: CORDISX_PAGE_SCHEMA_V3, schemaVersion: 3, id: 'chat', title, description, icon: 'host:info' },
    defineReactPage(
      mount =>
        renderConversationsPage(mount, {
          platform: ctx.platform,
          documents: ctx.documents,
          modelProviders,
        }),
      samePageRouteUpdates,
    ),
  )
  registerChatRoutes(ctx, 'chat', 'main', '/main/conversations')
  ctx.slots.register({ name: 'sidebar.navigation.items', id: 'open', order: 10 }, {
    label: title,
    icon: 'host:open',
    route: { id: 'chat' },
  })
  const commands = readCommandsService(ctx)
  const headerBridge = commands ? createWebChatHeaderBridge(commands) : undefined
  const settingsHeaderBridge: SettingsHeaderBridge | undefined = commands
    ? createSettingsHeaderBridge(commands)
    : undefined
  if (headerBridge || settingsHeaderBridge) {
    try {
      ctx.effect?.(() => () => {
        headerBridge?.dispose()
        settingsHeaderBridge?.dispose()
      })
    } catch { /* Minimal test contexts may omit lifecycle hooks. */ }
  }
  const makeWebChatPage = (hostedHeaderActions: boolean) =>
    defineReactPage(
      mount =>
        renderConversationsPage(mount, {
          platform: ctx.platform,
          documents: ctx.documents,
          modelProviders,
          embedded: true,
          hasHostHeaderActions: hostedHeaderActions,
          headerBridge: hostedHeaderActions ? headerBridge : undefined,
        }),
      samePageRouteUpdates,
    )
  const baseWebChatMetadata = {
    $schema: CORDISX_PAGE_SCHEMA_V4,
    schemaVersion: 4,
    id: 'web-chat',
    title,
    description,
    icon: 'host:chat',
    contentInset: 'none',
  } as const
  if (headerBridge) {
    try {
      ctx.pages.register(
        {
          ...baseWebChatMetadata,
          headerActions: webChatHeaderActions,
        },
        makeWebChatPage(true),
      )
    } catch {
      headerBridge.dispose()
      ctx.pages.register(baseWebChatMetadata, makeWebChatPage(false))
    }
  } else {
    ctx.pages.register(baseWebChatMetadata, makeWebChatPage(false))
  }
  registerChatRoutes(ctx, 'web-chat', 'manager.content', '/manager/extensions/conversations/chat')
  ctx.slots.register({
    $schema: CORDISX_SURFACE_CONTRIBUTION_SCHEMA_V9,
    schemaVersion: 9,
    name: 'manager.settings.navigation-items',
    id: 'open-web',
    group: 'after-settings',
    order: 10,
  }, {
    route: { id: 'web-chat' },
    navigationGroup: { id: 'collaboration' },
  })
  const makeSettingsPage = (hostedHeaderActions: boolean) =>
    defineReactPage(mount => (
      <Suspense fallback={<HostLoadingState variant='page' delayed fallback={null} />}>
        <SettingsPage
          t={mount.t}
          documents={ctx.documents}
          hasHostHeaderActions={hostedHeaderActions}
          headerBridge={hostedHeaderActions ? settingsHeaderBridge : undefined}
        />
      </Suspense>
    ))
  const baseSettingsMetadata = {
    $schema: CORDISX_PAGE_SCHEMA_V4,
    schemaVersion: 4,
    id: 'conversations-settings',
    title: settingsTitle,
    description: settingsDescription,
    icon: 'host:chat',
    contentInset: 'standard',
  } as const
  if (settingsHeaderBridge) {
    try {
      ctx.pages.register(
        {
          ...baseSettingsMetadata,
          headerActions: settingsHeaderActions,
        },
        makeSettingsPage(true),
      )
    } catch {
      settingsHeaderBridge.dispose()
      ctx.pages.register(baseSettingsMetadata, makeSettingsPage(false))
    }
  } else {
    ctx.pages.register(baseSettingsMetadata, makeSettingsPage(false))
  }
  ctx.routes.register({
    $schema: CORDISX_ROUTE_SCHEMA_V2,
    schemaVersion: 2,
    id: 'conversations-settings',
    path: '/manager/extensions/conversations/settings',
    page: 'conversations-settings',
    outlet: 'manager.content',
    title: settingsTitle,
    description: settingsDescription,
  })
  const settingsContribution = {
    $schema: CORDISX_SURFACE_CONTRIBUTION_SCHEMA_V9,
    schemaVersion: 9,
    name: 'manager.settings.navigation-items',
    id: 'conversations-settings',
    group: 'after-settings',
    order: 15,
  } as const
  try {
    const settingsNavigationItem = {
      route: { id: 'conversations-settings' },
      placement: 'settings' as const,
      settingsGroup: settingsGroupId,
    }
    ctx.slots.register(
      settingsContribution,
      settingsNavigationItem as unknown as CordisXManagerSettingsNavigationItem,
    )
  } catch {
    try {
      const legacySettingsNavigationItem = {
        route: { id: 'conversations-settings' },
        placement: 'settings' as const,
        settingsGroup: legacySettingsGroup,
      }
      ctx.slots.register(
        settingsContribution,
        legacySettingsNavigationItem as unknown as CordisXManagerSettingsNavigationItem,
      )
    } catch {
      // Older Hosts strictly reject `placement` / `settingsGroup` on `manager.settings.navigation-items`;
      // skip gracefully so conversations remains 100% compatible with older Hosts.
    }
  }
}
