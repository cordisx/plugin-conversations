import type {
  ConversationPaneInstance,
  ConversationPaneInstancePatch,
  ConversationPaneScope,
} from './conversation-pane-contract.js'

export const PANE_CONTROL_CONTRACT_V1 = 'cordisx.pane-control/v1' as const
export const PANE_COMMAND_BUS_GLOBAL_KEY = '__CORDISX_PANE_COMMAND_BUS_V1__' as const
export const PANE_COMMAND_EVENT_NAME = 'cordisx:pane-command' as const
export const PANE_CONTROL_STREAM_ENDPOINT = '/api/pane-control/stream' as const
export const PANE_CONTROL_STATE_ENDPOINT = '/api/pane-control/state' as const

export type PaneControlAction = 'open' | 'focus' | 'close' | 'update'

export type PaneControlCommand = {
  readonly commandId?: string
  readonly ts?: number
  readonly action: PaneControlAction
  readonly conversationId?: string | null
  readonly paneId?: string
  readonly type?: string
  readonly title?: string
  readonly targetNodeId?: string
  readonly dedupeKey?: string
  readonly reuseExisting?: boolean
  readonly params?: Readonly<Record<string, unknown>>
  readonly scope?: ConversationPaneScope
}

export type PaneCommandExecutionResult = {
  readonly ok: boolean
  readonly paneId?: string
  readonly reason?: string
}

export type PaneCommandSnapshotItem = {
  readonly paneId: string
  readonly type: string
  readonly title: string
  readonly scope: ConversationPaneScope
  readonly pinned: boolean
  readonly conversationId: string | null
  readonly targetNodeId?: string
  readonly params: Readonly<Record<string, unknown>>
  readonly active: boolean
}

export type PaneCommandSnapshot = {
  readonly clientId?: string
  readonly conversationId: string | null
  readonly open: boolean
  readonly dockOpen: boolean
  readonly activePaneId: string | null
  readonly panes: readonly PaneCommandSnapshotItem[]
}

export type PaneCommandBusV1 = {
  readonly contract: typeof PANE_CONTROL_CONTRACT_V1
  readonly dispatch: (rawCommand: unknown) => PaneCommandExecutionResult
  readonly getSnapshot: () => PaneCommandSnapshot
}

type EventSourceLike = {
  onmessage: ((event: { readonly data?: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onopen?: ((event: unknown) => void) | null
  addEventListener?: (type: string, listener: (event: { readonly data?: unknown }) => void) => void
  removeEventListener?: (type: string, listener: (event: { readonly data?: unknown }) => void) => void
  close: () => void
}

type EventSourceCtorLike = new(url: string) => EventSourceLike

const MAX_SEEN_COMMAND_IDS = 128
let sseEndpointUnsupported = false
let stateEndpointUnsupported = false

export function resetPaneCommandTransportUnsupportedForTests(): void {
  sseEndpointUnsupported = false
  stateEndpointUnsupported = false
}

function readTrimmedString(value: unknown, maxLen = 256): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed
}

/** Validate and normalize an incoming `cordisx.pane-control/v1` command payload. */
export function normalizePaneControlCommand(raw: unknown): PaneControlCommand | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const action = obj.action
  if (action !== 'open' && action !== 'focus' && action !== 'close' && action !== 'update') {
    return undefined
  }
  const commandId = readTrimmedString(obj.commandId, 128)
  const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : undefined
  const conversationId = obj.conversationId === null
    ? null
    : readTrimmedString(obj.conversationId, 256)
  const paneId = readTrimmedString(obj.paneId, 128)
  const type = readTrimmedString(obj.type, 80)
  const title = readTrimmedString(obj.title, 120)
  const targetNodeId = readTrimmedString(obj.targetNodeId, 128)
  const dedupeKey = readTrimmedString(obj.dedupeKey, 128)
  const reuseExisting = typeof obj.reuseExisting === 'boolean' ? obj.reuseExisting : undefined
  const scope: ConversationPaneScope | undefined = obj.scope === 'global'
    ? 'global'
    : obj.scope === 'conversation'
    ? 'conversation'
    : obj.pin === true
    ? 'global'
    : obj.pin === false
    ? 'conversation'
    : undefined
  const params = obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
    ? ({ ...(obj.params as Record<string, unknown>) })
    : undefined

  if (action === 'open' && !type) return undefined
  if ((action === 'focus' || action === 'close' || action === 'update') && !paneId && !type) {
    return undefined
  }
  return {
    action,
    ...(commandId ? { commandId } : {}),
    ...(ts !== undefined ? { ts } : {}),
    ...(conversationId !== undefined ? { conversationId } : {}),
    ...(paneId ? { paneId } : {}),
    ...(type ? { type } : {}),
    ...(title ? { title } : {}),
    ...(targetNodeId ? { targetNodeId } : {}),
    ...(dedupeKey ? { dedupeKey } : {}),
    ...(reuseExisting !== undefined ? { reuseExisting } : {}),
    ...(params ? { params } : {}),
    ...(scope ? { scope } : {}),
  }
}

const DEFAULT_CLIENT_ID = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? `conv-ui-${crypto.randomUUID().slice(0, 12)}`
  : `conv-ui-${Math.random().toString(36).slice(2, 12)}`

export function buildPaneCommandSnapshot(input: {
  readonly clientId?: string
  readonly activeConversationId: string | null
  readonly open: boolean
  readonly activePaneId: string | null
  readonly visiblePanes: readonly ConversationPaneInstance[]
}): PaneCommandSnapshot {
  return {
    clientId: input.clientId ?? DEFAULT_CLIENT_ID,
    conversationId: input.activeConversationId,
    open: input.open,
    dockOpen: input.open,
    activePaneId: input.activePaneId,
    panes: input.visiblePanes.map(pane => ({
      paneId: pane.paneId,
      type: pane.type,
      title: pane.title,
      scope: pane.scope,
      pinned: pane.scope === 'global',
      conversationId: pane.conversationId ?? null,
      ...(pane.targetNodeId ? { targetNodeId: pane.targetNodeId } : {}),
      params: pane.params,
      active: pane.paneId === input.activePaneId,
    })),
  }
}

export type PaneCommandExecutionTarget = {
  readonly getActiveConversationId: () => string | null
  readonly getVisiblePanes: () => readonly ConversationPaneInstance[]
  readonly getSnapshot: () => PaneCommandSnapshot
  readonly openProvider: (
    type: string,
    options?: {
      readonly paneId?: string
      readonly title?: string
      readonly targetNodeId?: string
      readonly dedupeKey?: string
      readonly reuseExisting?: boolean
      readonly params?: Readonly<Record<string, unknown>>
      readonly scope?: ConversationPaneScope
    },
  ) => ConversationPaneInstance | undefined
  readonly selectPane: (paneId: string) => void
  readonly updatePane: (paneId: string, patch: ConversationPaneInstancePatch) => void
  readonly closePane: (paneId: string) => void
}

function parseConversationKeyParts(id: string): { readonly providerId?: string; readonly remoteId: string } {
  const trimmed = id.trim()
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (
        Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string'
      ) {
        return { providerId: parsed[0].trim(), remoteId: parsed[1].trim() }
      }
    } catch { /* Fall through */ }
  }
  const sepIndex = trimmed.indexOf(':')
  if (sepIndex > 0 && sepIndex < trimmed.length - 1) {
    return { providerId: trimmed.slice(0, sepIndex).trim(), remoteId: trimmed.slice(sepIndex + 1).trim() }
  }
  return { remoteId: trimmed }
}

function matchesConversationTarget(
  commandConversationId: string | null | undefined,
  activeConversationId: string | null,
): boolean {
  if (commandConversationId === undefined) return true
  if (commandConversationId === null) return activeConversationId === null
  if (!activeConversationId) return true
  if (commandConversationId === activeConversationId) return true
  const cmd = parseConversationKeyParts(commandConversationId)
  const active = parseConversationKeyParts(activeConversationId)
  if (cmd.remoteId !== active.remoteId) return false
  return !cmd.providerId || !active.providerId || cmd.providerId === active.providerId
}

function findMatchingPane(
  panes: readonly ConversationPaneInstance[],
  command: PaneControlCommand,
): ConversationPaneInstance | undefined {
  if (command.paneId) {
    const byId = panes.find(pane => pane.paneId === command.paneId)
    if (byId) return byId
  }
  if (command.type) {
    const byType = [...panes].reverse().find(pane => pane.type === command.type)
    if (byType) return byType
  }
  return undefined
}

/** Execute a validated `PaneControlCommand` against the active right-dock controller. */
export function executePaneControlCommand(
  command: PaneControlCommand,
  target: PaneCommandExecutionTarget,
): PaneCommandExecutionResult {
  const activeConvId = target.getActiveConversationId()
  if (!matchesConversationTarget(command.conversationId, activeConvId)) {
    return { ok: false, reason: 'conversation-mismatch' }
  }

  const visible = target.getVisiblePanes()
  if (command.action === 'open') {
    if (!command.type) return { ok: false, reason: 'missing-type' }
    if (command.paneId) {
      const existing = visible.find(pane => pane.paneId === command.paneId)
      if (existing) {
        const patch: ConversationPaneInstancePatch = {
          ...(command.title ? { title: command.title } : {}),
          ...(command.targetNodeId !== undefined ? { targetNodeId: command.targetNodeId } : {}),
          ...(command.params ? { params: command.params } : {}),
          ...(command.scope ? { scope: command.scope } : {}),
        }
        if (Object.keys(patch).length > 0) target.updatePane(existing.paneId, patch)
        target.selectPane(existing.paneId)
        return { ok: true, paneId: existing.paneId }
      }
    }
    const created = target.openProvider(command.type, {
      ...(command.paneId ? { paneId: command.paneId } : {}),
      ...(command.title ? { title: command.title } : {}),
      ...(command.targetNodeId ? { targetNodeId: command.targetNodeId } : {}),
      ...(command.dedupeKey ? { dedupeKey: command.dedupeKey } : {}),
      ...(command.reuseExisting !== undefined ? { reuseExisting: command.reuseExisting } : {}),
      ...(command.params ? { params: command.params } : {}),
      ...(command.scope ? { scope: command.scope } : {}),
    })
    if (!created) return { ok: false, reason: 'unknown-provider' }
    return { ok: true, paneId: created.paneId }
  }

  const matched = findMatchingPane(visible, command)
  if (!matched) return { ok: false, reason: 'pane-not-found' }

  if (command.action === 'focus') {
    target.selectPane(matched.paneId)
    return { ok: true, paneId: matched.paneId }
  }

  if (command.action === 'close') {
    target.closePane(matched.paneId)
    return { ok: true, paneId: matched.paneId }
  }

  const patch: ConversationPaneInstancePatch = {
    ...(command.title ? { title: command.title } : {}),
    ...(command.targetNodeId !== undefined ? { targetNodeId: command.targetNodeId } : {}),
    ...(command.params ? { params: command.params } : {}),
    ...(command.scope ? { scope: command.scope } : {}),
  }
  if (Object.keys(patch).length > 0) target.updatePane(matched.paneId, patch)
  target.selectPane(matched.paneId)
  return { ok: true, paneId: matched.paneId }
}

function canUseRelativeHttpEndpoint(): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.location?.protocol !== 'string') return false
    return window.location.protocol === 'http:' || window.location.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Best-effort fire-and-forget state sync to `POST /api/pane-control/state` so AI CLI commands
 * like `cordisx pane list` can inspect open right-dock tabs. Silently disables on 404/405.
 */
export function syncPaneControlStateSnapshot(
  snapshot: PaneCommandSnapshot,
  options?: {
    readonly endpoint?: string
    readonly fetcher?: typeof fetch
  },
): void {
  if (!options?.fetcher && stateEndpointUnsupported) return
  const fetcher = options?.fetcher ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetcher) return
  if (!options?.fetcher && !canUseRelativeHttpEndpoint()) return

  const endpoint = options?.endpoint ?? PANE_CONTROL_STATE_ENDPOINT
  try {
    void Promise.resolve(
      fetcher(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(snapshot),
        keepalive: true,
      }),
    )
      .then(res => {
        if (!options?.fetcher && res && (res.status === 404 || res.status === 405)) {
          stateEndpointUnsupported = true
        }
      })
      .catch(() => {/* Best-effort sync must never surface errors. */})
  } catch { /* Ignore serialization failures. */ }
}

/**
 * Subscribe the right-side multi-window dock to live AI pane commands via:
 * 1. `globalThis.__CORDISX_PANE_COMMAND_BUS_V1__` (`dispatch` + `getSnapshot`)
 * 2. `CustomEvent('cordisx:pane-command')` on `globalThis`
 * 3. Optional SSE `/api/pane-control/stream` (gracefully silent no-op on 404 / older servers)
 */
export function subscribePaneCommands(options: {
  readonly target: PaneCommandExecutionTarget
  readonly host?: Record<PropertyKey, unknown>
  readonly enableSse?: boolean
  readonly streamEndpoint?: string
  readonly EventSourceCtor?: EventSourceCtorLike
}): () => void {
  const host = options.host ?? (globalThis as Record<PropertyKey, unknown>)
  const seenCommandIds = new Set<string>()
  const seenOrder: string[] = []

  const rememberCommandId = (id: string | undefined): boolean => {
    if (!id) return true
    if (seenCommandIds.has(id)) return false
    seenCommandIds.add(id)
    seenOrder.push(id)
    if (seenOrder.length > MAX_SEEN_COMMAND_IDS) {
      const oldest = seenOrder.shift()
      if (oldest) seenCommandIds.delete(oldest)
    }
    return true
  }

  const dispatch = (raw: unknown): PaneCommandExecutionResult => {
    const command = normalizePaneControlCommand(raw)
    if (!command) return { ok: false, reason: 'invalid-command' }
    if (!rememberCommandId(command.commandId)) {
      return { ok: true, reason: 'duplicate-ignored' }
    }
    return executePaneControlCommand(command, options.target)
  }

  const bus: PaneCommandBusV1 = {
    contract: PANE_CONTROL_CONTRACT_V1,
    dispatch,
    getSnapshot: () => options.target.getSnapshot(),
  }
  const previousBus = host[PANE_COMMAND_BUS_GLOBAL_KEY]
  host[PANE_COMMAND_BUS_GLOBAL_KEY] = bus

  const addEventListenerFn = typeof host.addEventListener === 'function'
    ? (host.addEventListener as (type: string, listener: (event: Event) => void) => void).bind(host)
    : undefined
  const removeEventListenerFn = typeof host.removeEventListener === 'function'
    ? (host.removeEventListener as (type: string, listener: (event: Event) => void) => void).bind(host)
    : undefined

  const onCustomEvent = (event: Event) => {
    const detail = Reflect.get(event, 'detail')
    dispatch(detail)
  }
  addEventListenerFn?.(PANE_COMMAND_EVENT_NAME, onCustomEvent)

  let sse: EventSourceLike | undefined
  const useCustomSse = Boolean(options.EventSourceCtor)
  const shouldConnectSse = options.enableSse !== false
    && (useCustomSse || (!sseEndpointUnsupported && canUseRelativeHttpEndpoint()))

  if (shouldConnectSse) {
    const Ctor = options.EventSourceCtor
      ?? (typeof EventSource === 'function' ? (EventSource as unknown as EventSourceCtorLike) : undefined)
    if (Ctor) {
      let opened = false
      let receivedAny = false
      const handleSsePayload = (event: { readonly data?: unknown }) => {
        receivedAny = true
        if (typeof event.data !== 'string' || !event.data.trim()) return
        try {
          const parsed = JSON.parse(event.data) as unknown
          dispatch(parsed)
        } catch { /* Ignore non-JSON keepalive/comment frames. */ }
      }
      try {
        sse = new Ctor(options.streamEndpoint ?? PANE_CONTROL_STREAM_ENDPOINT)
        sse.onopen = () => {
          opened = true
        }
        sse.addEventListener?.('ready', () => {
          opened = true
        })
        sse.onmessage = handleSsePayload
        sse.addEventListener?.('pane-command', handleSsePayload)
        sse.addEventListener?.('command', handleSsePayload)
        sse.onerror = () => {
          // If the endpoint never opened or delivered anything (e.g. 404 on older servers),
          // close quietly so the browser never spams reconnect errors.
          if (!opened && !receivedAny) {
            if (!useCustomSse) sseEndpointUnsupported = true
            try {
              sse?.close()
            } catch { /* Ignore close errors. */ }
            sse = undefined
          }
        }
      } catch {
        sse = undefined
      }
    }
  }

  return () => {
    removeEventListenerFn?.(PANE_COMMAND_EVENT_NAME, onCustomEvent)
    if (host[PANE_COMMAND_BUS_GLOBAL_KEY] === bus) {
      if (previousBus !== undefined) host[PANE_COMMAND_BUS_GLOBAL_KEY] = previousBus
      else delete host[PANE_COMMAND_BUS_GLOBAL_KEY]
    }
    try {
      sse?.close()
    } catch { /* Ignore SSE cleanup error. */ }
    sse = undefined
  }
}
