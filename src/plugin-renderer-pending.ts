import { useSyncExternalStore } from 'cordisx/react'
import { type ParsedMessageEnvelope, parseMessageEnvelope } from './message-envelope.js'
import {
  TOOL_PRESENTATION_CONTRACT_V1,
  TOOL_PRESENTATION_SENTINEL_V1,
  type ToolPresentationPlacement,
} from './tool-presentation.js'
import {
  type ConversationsToolRenderersService,
  hasExternalToolRenderers,
  isBuiltInToolRendererId,
  type ResolvedToolRendererMatch,
  type ToolRenderContext,
} from './tool-renderers.js'

export const DEFAULT_PLUGIN_HYDRATION_GRACE_MS = 2500 as const
export const HOST_PLUGINS_SETTLED_EVENT = 'cordisx:plugins-settled' as const

export type PluginToolSignatureSource = 'tool-presentation' | 'channel-cli' | 'plugin-tool-name'

export type PluginToolSignature = {
  readonly placement: ToolPresentationPlacement
  readonly kind: string
  readonly adapterId?: string
  readonly source: PluginToolSignatureSource
}

export type PluginMessageSignature = {
  readonly kind: string
  readonly namespace: string
  readonly version?: string
  readonly source: 'envelope-custom' | 'generic-envelope'
}

export type PluginHydrationTracker = {
  isPending(): boolean
  getRevision(): number
  beginHydrationWindow(registry?: ConversationsToolRenderersService, graceMs?: number): () => void
  markSettled(): void
  subscribe(listener: () => void): () => void
  dispose(): void
}

const CHANNEL_CLI_CONTEXT_RE = /(?:cordisx|cli\.js|CORDISX_HOME|--context|--profile)/iu
const CHANNEL_CLI_SUBCOMMAND_RE = /\bchannel\s+(send-many|send|ask|reaction)\b/iu
const CHANNEL_ADAPTER_IN_CMD_RE = /["']?adapterId["']?\s*:\s*["']([a-z0-9._-]{1,40})["']/iu
const PLUGIN_TOOL_NAME_RE = /(?:^|[:.])channel[_-](send[_-]many|send|ask|reaction)$/iu
const GENERIC_CORDISX_ENVELOPE_RE = /^@cordisx\/([a-z0-9][a-z0-9._-]{0,47})\/([a-z0-9._-]{1,16})\s+\{/iu

function normalizeChannelToolKind(subcommand: string): {
  readonly kind: string
  readonly placement: ToolPresentationPlacement
} {
  const clean = subcommand.toLowerCase().replaceAll('_', '-')
  if (clean === 'reaction') {
    return { kind: 'channel.reaction', placement: 'step-summary' }
  }
  return { kind: `channel.${clean}`, placement: 'promoted-message' }
}

/**
 * Fast synchronous Frame-0 detector for tool calls expected to be rendered by a sibling plugin
 * (e.g. `plugin-channel` or a declarative `$cordisx` tool presentation).
 * Returns `undefined` for ordinary shell/MCP tools so they never show a loading skeleton.
 */
export function detectPluginOwnedToolSignature(ctx: ToolRenderContext): PluginToolSignature | undefined {
  // 1. Declarative `$cordisx` / `cordisx.tool-presentation/v1` / `CORDISX_TOOL_PRESENTATION_V1`
  if (ctx.presentation) {
    const adapterId = ctx.presentation.channel?.adapterId ?? ctx.sessionChannel?.defaultChannel?.adapterId
    return {
      placement: ctx.presentation.placement,
      kind: ctx.presentation.type ?? 'tool-presentation',
      ...(adapterId ? { adapterId } : {}),
      source: 'tool-presentation',
    }
  }

  const output = ctx.outputText
  if (
    output
    && (output.includes(TOOL_PRESENTATION_CONTRACT_V1)
      || output.includes(TOOL_PRESENTATION_SENTINEL_V1)
      || output.includes('"$cordisx"'))
  ) {
    const adapterId = ctx.sessionChannel?.defaultChannel?.adapterId
    return {
      placement: 'promoted-message',
      kind: 'tool-presentation',
      ...(adapterId ? { adapterId } : {}),
      source: 'tool-presentation',
    }
  }

  // 2. CordisX Channel CLI invocations (`cordisx ... channel send / send-many / ask / reaction`)
  const cmd = ctx.commandLine
  if (cmd && CHANNEL_CLI_CONTEXT_RE.test(cmd)) {
    const subMatch = CHANNEL_CLI_SUBCOMMAND_RE.exec(cmd)
    if (subMatch?.[1]) {
      const { kind, placement } = normalizeChannelToolKind(subMatch[1])
      const adapterFromCmd = CHANNEL_ADAPTER_IN_CMD_RE.exec(cmd)?.[1]
      const adapterId = adapterFromCmd ?? ctx.sessionChannel?.defaultChannel?.adapterId
      return {
        placement,
        kind,
        ...(adapterId ? { adapterId } : {}),
        source: 'channel-cli',
      }
    }
  }

  // 3. Direct plugin-owned tool names (`channel_send`, `channel_send_many`, `channel_ask`, `channel_reaction`)
  const toolName = ctx.toolName?.trim()
  if (toolName) {
    const nameMatch = PLUGIN_TOOL_NAME_RE.exec(toolName)
    if (nameMatch?.[1]) {
      const { kind, placement } = normalizeChannelToolKind(nameMatch[1])
      const adapterId = ctx.sessionChannel?.defaultChannel?.adapterId
      return {
        placement,
        kind,
        ...(adapterId ? { adapterId } : {}),
        source: 'plugin-tool-name',
      }
    }
  }

  return undefined
}

/**
 * Fast synchronous Frame-0 detector for structured message envelopes targeting an external plugin
 * renderer (e.g. `@cordisx/message/2` with `kind: 'custom'`, or generic `@cordisx/<plugin>/<ver> {`).
 * Built-in envelopes (`channel-incoming`, `host-notice`, `continuation`, `agent-delegated`, etc.)
 * always return `undefined` so they render synchronously on Frame 0 with zero skeleton flash.
 */
export function detectPluginTargetedMessageEnvelope(
  raw: string,
  parsed?: ParsedMessageEnvelope,
): PluginMessageSignature | undefined {
  if (!raw) return undefined
  const envelope = parsed ?? parseMessageEnvelope(raw)
  if (envelope.version === 2 && envelope.header.kind === 'custom') {
    return {
      kind: envelope.header.customKind ?? 'custom',
      namespace: 'message',
      version: '2',
      source: 'envelope-custom',
    }
  }
  if (envelope.version === 'plain' && raw.startsWith('@cordisx/')) {
    const match = GENERIC_CORDISX_ENVELOPE_RE.exec(raw)
    if (match?.[1] && match[1].toLowerCase() !== 'message') {
      const namespace = match[1].toLowerCase()
      const version = match[2]
      return {
        kind: version ? `${namespace}/${version}` : namespace,
        namespace,
        ...(version ? { version } : {}),
        source: 'generic-envelope',
      }
    }
  }
  return undefined
}

/**
 * Determine whether a tool call should render a pending plugin-hydration loading skeleton
 * instead of flashing raw CLI/JSON or jumping from a built-in fallback to a plugin card.
 */
export function shouldShowPendingToolSkeleton(input: {
  readonly ctx: ToolRenderContext
  readonly resolved?: ResolvedToolRendererMatch
  readonly registry: ConversationsToolRenderersService
  readonly hydrationPending: boolean
}): PluginToolSignature | undefined {
  const { ctx, resolved, registry, hydrationPending } = input
  if (!hydrationPending) return undefined
  if (resolved && !isBuiltInToolRendererId(resolved.registrationId)) return undefined
  if (hasExternalToolRenderers(registry)) return undefined
  return detectPluginOwnedToolSignature(ctx)
}

/**
 * Bounded plugin hydration window tracker.
 * Starts a single grace window from Conversations plugin mount (not per-message),
 * settles immediately when an external renderer registers or Host emits `cordisx:plugins-settled`,
 * and guarantees clean fallback once the grace timer elapses.
 */
export function createPluginHydrationTracker(options?: {
  readonly initialPending?: boolean
  readonly graceMs?: number
}): PluginHydrationTracker {
  const defaultGraceMs = options?.graceMs ?? DEFAULT_PLUGIN_HYDRATION_GRACE_MS
  let pending = options?.initialPending === true
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let unsubRegistry: (() => void) | undefined
  let unsubHostEvent: (() => void) | undefined
  const listeners = new Set<() => void>()

  const notify = () => {
    revision += 1
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch { /* Isolate subscriber failures. */ }
    }
  }

  const clearBindings = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    unsubRegistry?.()
    unsubRegistry = undefined
    unsubHostEvent?.()
    unsubHostEvent = undefined
  }

  const markSettled = () => {
    clearBindings()
    if (!pending) return
    pending = false
    notify()
  }

  const beginHydrationWindow = (
    registry?: ConversationsToolRenderersService,
    graceMs = defaultGraceMs,
  ): () => void => {
    clearBindings()
    if (registry && hasExternalToolRenderers(registry)) {
      if (pending) {
        pending = false
        notify()
      }
      return () => {}
    }

    const boundedMs = Math.max(0, Math.min(graceMs, 15_000))
    if (boundedMs === 0) {
      if (pending) {
        pending = false
        notify()
      }
      return () => {}
    }

    const wasPending = pending
    pending = true
    if (!wasPending) notify()

    if (registry) {
      unsubRegistry = registry.subscribe(() => {
        if (hasExternalToolRenderers(registry)) {
          markSettled()
        }
      })
    }

    if (typeof globalThis.addEventListener === 'function' && typeof globalThis.removeEventListener === 'function') {
      const onSettled = () => markSettled()
      globalThis.addEventListener(HOST_PLUGINS_SETTLED_EVENT, onSettled)
      unsubHostEvent = () => globalThis.removeEventListener(HOST_PLUGINS_SETTLED_EVENT, onSettled)
    }

    timer = setTimeout(() => {
      timer = undefined
      markSettled()
    }, boundedMs)
    if (typeof timer === 'object' && timer !== null && typeof (timer as { unref?: () => void }).unref === 'function') {
      ;(timer as { unref: () => void }).unref()
    }

    return () => {
      clearBindings()
    }
  }

  return {
    isPending: () => pending,
    getRevision: () => revision,
    beginHydrationWindow,
    markSettled,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      clearBindings()
      pending = false
    },
  }
}

let defaultHydrationTracker: PluginHydrationTracker | undefined

/** Shared default tracker started by `plugin-conversations` on mount; settled by default in isolated tests. */
export function getDefaultPluginHydrationTracker(): PluginHydrationTracker {
  defaultHydrationTracker ??= createPluginHydrationTracker({ initialPending: false })
  return defaultHydrationTracker
}

/** Subscribe reactively to whether the initial sibling-plugin hydration window is still active. */
export function usePluginHydrationPending(override?: PluginHydrationTracker): boolean {
  const tracker = override ?? getDefaultPluginHydrationTracker()
  return useSyncExternalStore(
    listener => tracker.subscribe(listener),
    () => tracker.isPending(),
    () => tracker.isPending(),
  )
}
