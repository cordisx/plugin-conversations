import type { CordisXTaskContentItem, CordisXTurnProjection } from 'cordisx/contracts'
import type { ComponentType, MouseEvent as ReactMouseEvent, ReactElement } from 'cordisx/react'
import type { ResolvedActivityDisplayState, ResolvedActivityProjection } from './history-activity.js'
import type { Copy } from './locales.js'
import { type ParsedToolActivityDisplay, parseToolActivityDisplay } from './tool-activity-format.js'
import {
  extractToolPresentation,
  parseToolOutputJson,
  recognizeBuiltInChannelCliPresentation,
  type ToolPresentationPlacement,
  type ToolPresentationV1,
} from './tool-presentation.js'

export const CONVERSATIONS_TOOL_RENDERERS_CONTRACT_V1 = 'cordisx.conversations.tool-renderers/v1' as const

export const BUILTIN_DECLARATIVE_RENDERER_PRIORITY = -10
export const BUILTIN_CHANNEL_CLI_RENDERER_PRIORITY = -20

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

/** Build the normalized `ToolRenderContext` passed to tool renderer matchers & components. */
export function buildToolRenderContext(
  item: CordisXTaskContentItem,
  itemIndex: number,
  turnState: CordisXTurnProjection['state'],
  projection: ResolvedActivityProjection,
): ToolRenderContext {
  const display = parseToolActivityDisplay(item, projection)
  const parsedArgs = parseArgsJsonSafe(display, item)
  const parsedOutputJson = parseToolOutputJson(display.outputText)
  const presentation = extractToolPresentation(item, display, parsedOutputJson)

  return {
    item,
    itemIndex,
    turnState,
    projection,
    display,
    ...(projection.name ? { toolName: projection.name } : {}),
    ...(display.commandLine ? { commandLine: display.commandLine } : {}),
    ...(parsedArgs !== undefined ? { parsedArgs } : {}),
    ...(display.outputText ? { outputText: display.outputText } : {}),
    ...(parsedOutputJson !== undefined ? { parsedOutputJson } : {}),
    ...(presentation ? { presentation } : {}),
    state: projection.state,
    ...(projection.exitCode !== undefined ? { exitCode: projection.exitCode } : {}),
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
      parsedOutputJson: ctx.parsedOutputJson,
      state: ctx.state,
      exitCode: ctx.exitCode,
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
