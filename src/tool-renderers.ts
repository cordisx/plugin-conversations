import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import type { ComponentType, MouseEvent as ReactMouseEvent, ReactElement } from 'cordisx/react'
import type { ResolvedActivityDisplayState, ResolvedActivityProjection } from './history-activity.js'
import type { Copy } from './locales.js'
import { resolveMessageTimestamp } from './message-timestamp.js'
import { type ParsedToolActivityDisplay, parseToolActivityDisplay } from './tool-activity-format.js'
import {
  extractToolPresentation,
  normalizeTimestampIso,
  parseToolOutputJson,
  recognizeBuiltInChannelCliPresentation,
  type SessionChannelFallbackContext,
  type ToolPresentationPlacement,
  type ToolPresentationV1,
} from './tool-presentation.js'

export const CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1 = 'cordisx.conversations.tool-renderers/v1' as const

export const BUILTIN_DECLARATIVE_RENDERER_PRIORITY = -10
export const BUILTIN_CHANNEL_CLI_RENDERER_PRIORITY = -20

/** True when a tool-renderer registration ID belongs to Conversations' own built-in fallback layer. */
export function isBuiltInToolRendererId(id: string): boolean {
  return id.startsWith('builtin:')
}

/** True when at least one external (sibling plugin) renderer is currently registered. */
export function hasExternalToolRenderers(registry: ConversationsToolRenderersService): boolean {
  return registry.list().some(entry => !isBuiltInToolRendererId(entry.id))
}

export type ToolRendererPlacement = ToolPresentationPlacement

export type ToolRenderContext = {
  readonly item: CordisXTaskContentItem
  readonly itemIndex: number
  readonly turnState: CordisXTurnProjection['state']
  readonly projection: ResolvedActivityProjection
  readonly display: ParsedToolActivityDisplay
  readonly toolName?: string
  readonly commandLine?: string
  readonly parsedArgs?: unknown
  readonly outputText?: string
  readonly parsedOutputJson?: unknown
  readonly presentation?: ToolPresentationV1
  readonly state: ResolvedActivityDisplayState | undefined
  readonly exitCode?: number
  readonly itemTimestamp?: string
  readonly stdinText?: string
  readonly sessionChannel?: SessionChannelFallbackContext
}

export type ToolRendererMatch<TData = unknown> = {
  readonly placement: ToolRendererPlacement
  readonly data: TData
  readonly title?: string
  readonly summary?: string
  readonly icon?: string
}

export type ToolRendererProps<TData = unknown> = {
  readonly match: ToolRendererMatch<TData>
  readonly data: TData
  readonly context: ToolRenderContext
  readonly placement: ToolRendererPlacement
  readonly t: Copy
  readonly locale: 'zh-CN' | 'en'
  readonly theme: 'dark' | 'light'
  readonly highlighted?: boolean
  readonly renderRawToolCall: () => ReactElement
  readonly onCopy?: (text: string) => void
  readonly onOpenContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void
}

export type ToolRendererRegistration<TData = unknown> = {
  readonly id: string
  readonly priority?: number
  readonly match: (ctx: ToolRenderContext) => ToolRendererMatch<TData> | null | undefined
  readonly render?: ComponentType<ToolRendererProps<TData>>
}

export type ResolvedToolRendererMatch<TData = unknown> = {
  readonly registrationId: string
  readonly priority: number
  readonly match: ToolRendererMatch<TData>
  readonly render?: ComponentType<ToolRendererProps<TData>>
}

export type ConversationsToolRenderersService = {
  readonly contract: typeof CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1
  register<TData = unknown>(registration: ToolRendererRegistration<TData>): () => void
  list(): readonly ToolRendererRegistration<unknown>[]
  subscribe(listener: () => void): () => void
  resolve(ctx: ToolRenderContext): ResolvedToolRendererMatch | undefined
}

export type DisposableToolRenderersService = ConversationsToolRenderersService & {
  readonly dispose: () => void
}

type InternalRegistration = {
  readonly id: string
  readonly priority: number
  readonly order: number
  readonly registration: ToolRendererRegistration<unknown>
}

function parseArgsJsonSafe(display: ParsedToolActivityDisplay, item: CordisXTaskContentItem): unknown {
  const directArgs = Reflect.get(item, 'arguments') ?? Reflect.get(item, 'input')
  if (directArgs !== undefined && directArgs !== null) return directArgs
  if (!display.argsText || !display.argsIsJson) return undefined
  try {
    return JSON.parse(display.argsText) as unknown
  } catch {
    return undefined
  }
}

export type BuildToolRenderContextOptions = {
  readonly mergedOutputText?: string
  readonly stdinText?: string
  readonly stateOverride?: ResolvedActivityDisplayState
  readonly exitCodeOverride?: number
  readonly completedAtOverride?: number
  readonly turn?: CordisXTurnProjection
  readonly sessionChannel?: SessionChannelFallbackContext
}

/** Build the normalized `ToolRenderContext` passed to tool renderer matchers & components. */
export function buildToolRenderContext(
  item: CordisXTaskContentItem,
  itemIndex: number,
  turnState: CordisXTurnProjection['state'],
  projection: ResolvedActivityProjection,
  options?: BuildToolRenderContextOptions,
): ToolRenderContext {
  const baseDisplay = parseToolActivityDisplay(item, projection)
  const effectiveOutputText = options?.mergedOutputText ?? baseDisplay.outputText
  const display: ParsedToolActivityDisplay = effectiveOutputText !== baseDisplay.outputText
    ? { ...baseDisplay, outputText: effectiveOutputText, hasDetails: true }
    : baseDisplay
  const parsedArgs = parseArgsJsonSafe(display, item)
  const parsedOutputJson = parseToolOutputJson(effectiveOutputText)
  const rawTsMs = options?.completedAtOverride ?? resolveMessageTimestamp(item, options?.turn)
  const itemTimestamp = rawTsMs !== undefined ? normalizeTimestampIso(rawTsMs) : undefined
  const presentation = extractToolPresentation(item, display, parsedOutputJson, {
    ...(itemTimestamp ? { itemTimestamp } : {}),
    ...(options?.sessionChannel ? { sessionChannel: options.sessionChannel } : {}),
  })
  const effectiveState = options?.stateOverride ?? projection.state
  const effectiveExitCode = options?.exitCodeOverride ?? projection.exitCode

  return {
    item,
    itemIndex,
    turnState,
    projection,
    display,
    ...(projection.name ? { toolName: projection.name } : {}),
    ...(display.commandLine ? { commandLine: display.commandLine } : {}),
    ...(parsedArgs !== undefined ? { parsedArgs } : {}),
    ...(effectiveOutputText ? { outputText: effectiveOutputText } : {}),
    ...(parsedOutputJson !== undefined ? { parsedOutputJson } : {}),
    ...(presentation ? { presentation } : {}),
    state: effectiveState,
    ...(effectiveExitCode !== undefined ? { exitCode: effectiveExitCode } : {}),
    ...(itemTimestamp ? { itemTimestamp } : {}),
    ...(options?.stdinText ? { stdinText: options.stdinText } : {}),
    ...(options?.sessionChannel ? { sessionChannel: options.sessionChannel } : {}),
  }
}

const BUILTIN_DECLARATIVE_REGISTRATION: ToolRendererRegistration<ToolPresentationV1> = {
  id: 'builtin:cordisx.tool-presentation/v1',
  priority: BUILTIN_DECLARATIVE_RENDERER_PRIORITY,
  match(ctx) {
    if (!ctx.presentation) return null
    return {
      placement: ctx.presentation.placement,
      data: ctx.presentation,
      ...(ctx.presentation.title ? { title: ctx.presentation.title } : {}),
      ...(ctx.presentation.summary ? { summary: ctx.presentation.summary } : {}),
      ...(ctx.presentation.icon ? { icon: ctx.presentation.icon } : {}),
    }
  },
}

const BUILTIN_CHANNEL_CLI_REGISTRATION: ToolRendererRegistration<ToolPresentationV1> = {
  id: 'builtin:cordisx.channel-cli-fallback',
  priority: BUILTIN_CHANNEL_CLI_RENDERER_PRIORITY,
  match(ctx) {
    const presentation = recognizeBuiltInChannelCliPresentation({
      commandLine: ctx.commandLine,
      argsText: ctx.display.argsText,
      stdinText: ctx.stdinText,
      parsedOutputJson: ctx.parsedOutputJson,
      state: ctx.state,
      exitCode: ctx.exitCode,
      itemTimestamp: ctx.itemTimestamp,
      sessionChannel: ctx.sessionChannel,
    })
    if (!presentation) return null
    return {
      placement: presentation.placement,
      data: presentation,
      ...(presentation.title ? { title: presentation.title } : {}),
      ...(presentation.summary ? { summary: presentation.summary } : {}),
      ...(presentation.icon ? { icon: presentation.icon } : {}),
    }
  },
}

/** Create an extensible tool-renderer registry with optional built-in zero-MCP & Channel CLI recognizers. */
export function createToolRendererRegistry(options?: {
  readonly includeBuiltIns?: boolean
}): ConversationsToolRenderersService {
  const entries = new Map<string, InternalRegistration>()
  const listeners = new Set<() => void>()
  let nextOrder = 1
  let cachedSorted: readonly InternalRegistration[] | undefined

  const notify = () => {
    cachedSorted = undefined
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch { /* Isolate subscriber failures. */ }
    }
  }

  const getSorted = (): readonly InternalRegistration[] => {
    if (!cachedSorted) {
      cachedSorted = [...entries.values()].sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority
        return b.order - a.order
      })
    }
    return cachedSorted
  }

  const register = <TData = unknown>(registration: ToolRendererRegistration<TData>): () => void => {
    const id = typeof registration?.id === 'string' ? registration.id.trim() : ''
    if (!id || typeof registration?.match !== 'function') {
      return () => {}
    }
    const priority = typeof registration.priority === 'number' && Number.isFinite(registration.priority)
      ? registration.priority
      : 0
    const record: InternalRegistration = {
      id,
      priority,
      order: nextOrder++,
      registration: registration as ToolRendererRegistration<unknown>,
    }
    entries.set(id, record)
    notify()

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (entries.get(id) === record) {
        entries.delete(id)
        notify()
      }
    }
  }

  if (options?.includeBuiltIns !== false) {
    register(BUILTIN_CHANNEL_CLI_REGISTRATION)
    register(BUILTIN_DECLARATIVE_REGISTRATION)
  }

  return {
    contract: CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1,
    register,
    list(): readonly ToolRendererRegistration<unknown>[] {
      return getSorted().map(entry => entry.registration)
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    resolve(ctx: ToolRenderContext): ResolvedToolRendererMatch | undefined {
      for (const entry of getSorted()) {
        let matched: ToolRendererMatch<unknown> | null | undefined
        try {
          matched = entry.registration.match(ctx)
        } catch {
          continue
        }
        if (
          matched
          && (matched.placement === 'promoted-message'
            || matched.placement === 'inline-card'
            || matched.placement === 'step-summary')
        ) {
          return {
            registrationId: entry.id,
            priority: entry.priority,
            match: matched,
            ...(entry.registration.render ? { render: entry.registration.render } : {}),
          }
        }
      }
      return undefined
    },
  }
}

/**
 * Create a disposable scoped view over a backing registry so unloading the provider
 * cleanly disposes all registrations registered through this service instance.
 */
export function createScopedToolRendererService(
  backing: ConversationsToolRenderersService,
): DisposableToolRenderersService {
  const ownedDisposers = new Set<() => void>()
  let disposed = false

  return {
    contract: CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1,
    register<TData = unknown>(registration: ToolRendererRegistration<TData>): () => void {
      if (disposed) return () => {}
      const release = backing.register(registration)
      const wrapped = () => {
        ownedDisposers.delete(wrapped)
        release()
      }
      ownedDisposers.add(wrapped)
      return wrapped
    },
    list: () => backing.list(),
    subscribe: listener => backing.subscribe(listener),
    resolve: ctx => backing.resolve(ctx),
    dispose() {
      if (disposed) return
      disposed = true
      for (const release of [...ownedDisposers]) {
        try {
          release()
        } catch { /* Ignore cleanup failure. */ }
      }
      ownedDisposers.clear()
    },
  }
}

let defaultRegistry: ConversationsToolRenderersService | undefined

/** Shared default registry backing the Conversations UI and `conversationsToolRenderers` Cordis service. */
export function getDefaultToolRendererRegistry(): ConversationsToolRenderersService {
  defaultRegistry ??= createToolRendererRegistry({ includeBuiltIns: true })
  return defaultRegistry
}
