import { parseMcpToolName } from './mcp-app-detector.js'
import {
  JSON_RPC_ERROR_CODES,
  type JsonRpcErrorResponse,
  type JsonRpcId,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcSuccessResponse,
  MCP_APP_MAX_CONTEXT_BYTES,
  MCP_APP_MAX_HEIGHT_PX,
  MCP_APP_MAX_INFLIGHT_TOOL_CALLS,
  MCP_APP_MAX_MESSAGE_BYTES,
  MCP_APP_MAX_RESULT_BYTES,
  MCP_APP_MIN_HEIGHT_PX,
  MCP_APP_PROTOCOL_VERSION,
  MCP_APP_SUPPORTED_PROTOCOL_VERSIONS,
  type McpAppCallToolPayload,
  type McpAppClientInfo,
  type McpAppContainerDimensions,
  type McpAppContentBlock,
  type McpAppDisplayMode,
  type McpAppEventTargetLike,
  type McpAppHostBridge,
  type McpAppHostBridgeOptions,
  type McpAppHostCapabilities,
  type McpAppHostContext,
  type McpAppHostInfo,
  type McpAppInitializeResult,
  type McpAppMessageEventLike,
  type McpAppMessagePayload,
  type McpAppModelContextPayload,
  type McpAppModelContextResourceLink,
  type McpAppTheme,
} from './mcp-app-types.js'

const DEFAULT_HOST_INFO: McpAppHostInfo = {
  name: 'CordisX',
  version: '1.0.1',
}

const MAX_TOOL_NAME_LEN = 256
const MAX_WIDTH_PX = 4096
const SAFE_TOOL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:/ -]{0,255}$/u
const DISALLOWED_URI_SCHEMES = new Set(['javascript:', 'vbscript:', 'data:'])

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined

export function utf8JsonByteLength(value: unknown): number {
  let serialized: string
  try {
    serialized = JSON.stringify(value)
  } catch {
    return Number.POSITIVE_INFINITY
  }
  if (typeof serialized !== 'string') return 0
  if (utf8Encoder) return utf8Encoder.encode(serialized).length
  return serialized.length
}

function utf8TextByteLength(text: string): number {
  if (!text) return 0
  if (utf8Encoder) return utf8Encoder.encode(text).length
  return text.length
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function isValidJsonRpcId(value: unknown): value is JsonRpcId {
  return (typeof value === 'string' && value.length > 0)
    || (typeof value === 'number' && Number.isFinite(value))
}

function clampHeight(height: number, minPx: number, maxPx: number): number {
  return Math.round(Math.min(maxPx, Math.max(minPx, height)))
}

function clampWidth(width: number, minPx: number): number {
  return Math.round(Math.min(MAX_WIDTH_PX, Math.max(minPx, width)))
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 4096) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function isSafeResourceLinkUri(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048 || /[\s\u0000-\u001f\u007f]/u.test(trimmed)) return false
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*:)/u.exec(trimmed)
  if (!schemeMatch) return false
  if (DISALLOWED_URI_SCHEMES.has(schemeMatch[1]!.toLowerCase())) return false
  return true
}

function negotiateProtocolVersion(requested: unknown): string {
  if (
    typeof requested === 'string'
    && (MCP_APP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested
  }
  return MCP_APP_PROTOCOL_VERSION
}

function buildHostCapabilities(options: McpAppHostBridgeOptions): McpAppHostCapabilities {
  return {
    ...(options.callTool ? { serverTools: {} } : {}),
    ...(options.onMessage ? { message: { text: {} } } : {}),
    ...(options.onUpdateModelContext ? { updateModelContext: { text: {}, resourceLinks: {} } } : {}),
    ...(options.onOpenLink ? { openLinks: {} } : {}),
    ...(options.onLog ? { logging: {} } : {}),
  }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function resolveDefaultEventTarget(): McpAppEventTargetLike | undefined {
  if (typeof globalThis === 'undefined') return undefined
  const win = Reflect.get(globalThis, 'window')
  if (
    win
    && typeof win === 'object'
    && typeof Reflect.get(win, 'addEventListener') === 'function'
    && typeof Reflect.get(win, 'removeEventListener') === 'function'
  ) {
    return win as McpAppEventTargetLike
  }
  return undefined
}

/**
 * Resolve and validate a guest `tools/call` target against the bridge's owning `serverName`.
 * Strictly denies any explicit cross-server target or cross-server prefixed tool name.
 */
function resolveScopedToolTarget(
  ownedServerName: string,
  params: Record<string, unknown>,
): { readonly ok: true; readonly toolName: string; readonly args: Readonly<Record<string, unknown>> } | {
  readonly ok: false
  readonly code: number
  readonly message: string
} {
  // Reject explicit cross-server overrides (`serverName` or `server`)
  for (const serverKey of ['serverName', 'server'] as const) {
    const requestedServer = params[serverKey]
    if (requestedServer !== undefined) {
      if (typeof requestedServer !== 'string' || !requestedServer.trim()) {
        return {
          ok: false,
          code: JSON_RPC_ERROR_CODES.INVALID_PARAMS,
          message: `Invalid "${serverKey}" parameter`,
        }
      }
      if (requestedServer.trim() !== ownedServerName) {
        return {
          ok: false,
          code: JSON_RPC_ERROR_CODES.SERVER_SCOPE_DENIED,
          message: `Cross-server tool call denied: app is scoped to "${ownedServerName}"`,
        }
      }
    }
  }

  const rawName = params.name
  if (typeof rawName !== 'string') {
    return { ok: false, code: JSON_RPC_ERROR_CODES.INVALID_PARAMS, message: 'Missing or invalid tool "name"' }
  }
  const trimmedName = rawName.trim()
  if (
    !trimmedName
    || trimmedName.length > MAX_TOOL_NAME_LEN
    || /[\r\n\t\u0000-\u001f]/u.test(trimmedName)
    || !SAFE_TOOL_NAME_RE.test(trimmedName)
  ) {
    return { ok: false, code: JSON_RPC_ERROR_CODES.INVALID_PARAMS, message: 'Malformed tool "name"' }
  }

  // If the guest passed a server-prefixed tool name, enforce same-server scoping and unwrap to canonical toolName
  let toolName = trimmedName
  const parsedScoped = parseMcpToolName(trimmedName)
  if (parsedScoped) {
    if (parsedScoped.serverName !== ownedServerName) {
      return {
        ok: false,
        code: JSON_RPC_ERROR_CODES.SERVER_SCOPE_DENIED,
        message: `Cross-server tool call denied: "${parsedScoped.serverName}" !== "${ownedServerName}"`,
      }
    }
    toolName = parsedScoped.toolName
  }

  const rawArgs = params.arguments
  if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
    return {
      ok: false,
      code: JSON_RPC_ERROR_CODES.INVALID_PARAMS,
      message: '"arguments" must be a JSON object when provided',
    }
  }

  return {
    ok: true,
    toolName,
    args: (rawArgs ?? {}) as Readonly<Record<string, unknown>>,
  }
}

function parseUiMessageParams(
  params: unknown,
  maxBytes: number,
): { readonly ok: true; readonly payload: McpAppMessagePayload } | {
  readonly ok: false
  readonly message: string
} {
  if (!isPlainObject(params)) {
    return { ok: false, message: 'Invalid ui/message params: expected object' }
  }

  const role = params.role
  if (role !== undefined && role !== 'user') {
    return { ok: false, message: 'Invalid ui/message role: only "user" is supported' }
  }

  const rawContent = params.content
  if (!Array.isArray(rawContent) || rawContent.length === 0) {
    return { ok: false, message: 'Invalid ui/message content: expected non-empty array of text blocks' }
  }

  const blocks: McpAppContentBlock[] = []
  const textParts: string[] = []
  for (const entry of rawContent) {
    if (!isPlainObject(entry) || entry.type !== 'text' || typeof entry.text !== 'string') {
      return { ok: false, message: 'Invalid ui/message block: text content only' }
    }
    blocks.push({ type: 'text', text: entry.text })
    textParts.push(entry.text)
  }

  const combinedText = textParts.join('\n').trim()
  if (!combinedText) {
    return { ok: false, message: 'ui/message text must not be empty' }
  }
  if (utf8TextByteLength(combinedText) > maxBytes) {
    return { ok: false, message: `ui/message exceeds maximum allowed size (${maxBytes} bytes)` }
  }

  const meta = isPlainObject(params._meta) ? params._meta : undefined
  return {
    ok: true,
    payload: {
      role: 'user',
      text: combinedText,
      content: blocks,
      ...(meta ? { meta } : {}),
    },
  }
}

function parseUpdateModelContextParams(
  params: unknown,
  maxBytes: number,
): { readonly ok: true; readonly payload: McpAppModelContextPayload } | {
  readonly ok: false
  readonly message: string
} {
  if (!isPlainObject(params)) {
    return { ok: false, message: 'Invalid ui/update-model-context params: expected object' }
  }

  const rawContent = params.content
  if (rawContent === undefined) {
    return {
      ok: true,
      payload: { resourceLinks: [], content: [], cleared: true },
    }
  }
  if (!Array.isArray(rawContent)) {
    return { ok: false, message: 'Invalid ui/update-model-context content: expected array' }
  }
  if (rawContent.length === 0) {
    return {
      ok: true,
      payload: { resourceLinks: [], content: [], cleared: true },
    }
  }

  const blocks: McpAppContentBlock[] = []
  const textParts: string[] = []
  const resourceLinks: McpAppModelContextResourceLink[] = []

  for (const entry of rawContent) {
    if (!isPlainObject(entry) || typeof entry.type !== 'string') {
      return { ok: false, message: 'Invalid model context block' }
    }
    if (entry.type === 'text') {
      if (typeof entry.text !== 'string') {
        return { ok: false, message: 'Invalid text block in ui/update-model-context' }
      }
      blocks.push({ type: 'text', text: entry.text })
      if (entry.text.trim()) textParts.push(entry.text)
      continue
    }
    if (entry.type === 'resource_link') {
      if (!isSafeResourceLinkUri(entry.uri)) {
        return { ok: false, message: 'Invalid or disallowed resource_link URI in ui/update-model-context' }
      }
      const link: McpAppModelContextResourceLink = {
        uri: entry.uri.trim(),
        ...(typeof entry.name === 'string' && entry.name.trim() ? { name: entry.name.trim() } : {}),
        ...(typeof entry.title === 'string' && entry.title.trim() ? { title: entry.title.trim() } : {}),
        ...(typeof entry.description === 'string' && entry.description.trim()
          ? { description: entry.description.trim() }
          : {}),
        ...(typeof entry.mimeType === 'string' && entry.mimeType.trim() ? { mimeType: entry.mimeType.trim() } : {}),
      }
      resourceLinks.push(link)
      blocks.push({ type: 'resource_link', ...link })
      continue
    }
    return {
      ok: false,
      message: `Unsupported content block type "${entry.type}" in ui/update-model-context`,
    }
  }

  if (utf8JsonByteLength(blocks) > maxBytes) {
    return { ok: false, message: `ui/update-model-context exceeds maximum size (${maxBytes} bytes)` }
  }

  const combinedText = textParts.join('\n').trim()
  const cleared = !combinedText && resourceLinks.length === 0
  return {
    ok: true,
    payload: {
      ...(combinedText ? { text: combinedText } : {}),
      resourceLinks,
      content: blocks,
      cleared,
    },
  }
}

/**
 * Create a framework-agnostic SEP-1865 JSON-RPC 2.0 `postMessage` host bridge
 * for a single sandboxed MCP App iframe.
 */
export function createMcpAppHostBridge(options: McpAppHostBridgeOptions): McpAppHostBridge {
  const {
    serverName,
    toolName,
    getTargetWindow,
    targetOrigin = '*',
    maxResultBytes = MCP_APP_MAX_RESULT_BYTES,
    maxMessageBytes = MCP_APP_MAX_MESSAGE_BYTES,
    maxContextBytes = MCP_APP_MAX_CONTEXT_BYTES,
    minHeightPx = MCP_APP_MIN_HEIGHT_PX,
    maxHeightPx = MCP_APP_MAX_HEIGHT_PX,
    maxInFlightToolCalls = MCP_APP_MAX_INFLIGHT_TOOL_CALLS,
  } = options

  const eventTarget = options.eventTarget ?? resolveDefaultEventTarget()
  const hostInfo: McpAppHostInfo = {
    name: options.hostInfo?.name?.trim() || DEFAULT_HOST_INFO.name,
    version: options.hostInfo?.version?.trim() || DEFAULT_HOST_INFO.version,
  }
  const hostCapabilities = buildHostCapabilities(options)

  let hostContext: McpAppHostContext = {
    platform: 'web',
    availableDisplayModes: ['inline', 'fullscreen'],
    ...options.initialHostContext,
  }
  let currentToolInput: Readonly<Record<string, unknown>> = options.toolInput ?? {}
  let currentToolResult: McpAppCallToolPayload | undefined = options.toolResult
  let clientInfo: McpAppClientInfo | undefined
  let initialized = false
  let disposed = false
  let inFlightToolCalls = 0
  const abortController = typeof AbortController !== 'undefined' ? new AbortController() : undefined

  function postRaw(message: JsonRpcNotification | JsonRpcSuccessResponse | JsonRpcErrorResponse): boolean {
    if (disposed) return false
    const target = getTargetWindow()
    if (!target || typeof target.postMessage !== 'function') return false
    try {
      target.postMessage(message, targetOrigin)
      return true
    } catch {
      return false
    }
  }

  function postResult(id: JsonRpcId, result: unknown): void {
    postRaw({ jsonrpc: '2.0', id, result })
  }

  function postError(id: JsonRpcId, code: number, message: string, data?: unknown): void {
    postRaw({
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    })
  }

  function postNotification(method: string, params?: unknown): boolean {
    return postRaw({
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
    })
  }

  function pushToolResultIfWithinLimit(result: McpAppCallToolPayload): boolean {
    const byteLength = utf8JsonByteLength(result)
    if (byteLength > maxResultBytes) {
      try {
        options.onResultOmitted?.({ byteLength, maxBytes: maxResultBytes })
      } catch { /* Isolate callback errors. */ }
      return false
    }
    return postNotification('ui/notifications/tool-result', result)
  }

  function handleInitialize(req: JsonRpcRequest): void {
    const params = isPlainObject(req.params) ? req.params : {}
    const rawAppInfo = isPlainObject(params.appInfo) ? params.appInfo : undefined
    if (rawAppInfo && typeof rawAppInfo.name === 'string' && typeof rawAppInfo.version === 'string') {
      clientInfo = {
        name: rawAppInfo.name.trim(),
        version: rawAppInfo.version.trim(),
      }
    }
    const response: McpAppInitializeResult = {
      protocolVersion: negotiateProtocolVersion(params.protocolVersion),
      hostInfo,
      hostCapabilities,
      hostContext,
    }
    postResult(req.id, response)
  }

  function handleInitialized(): void {
    if (initialized) return
    initialized = true
    try {
      options.onInitialized?.({ ...(clientInfo ? { clientInfo } : {}) })
    } catch { /* Isolate callback errors. */ }
    postNotification('ui/notifications/tool-input', { arguments: currentToolInput })
    if (currentToolResult !== undefined) {
      pushToolResultIfWithinLimit(currentToolResult)
    }
  }

  function handleSizeChange(params: unknown, requestId?: JsonRpcId): void {
    if (!isPlainObject(params)) {
      if (requestId !== undefined) {
        postError(requestId, JSON_RPC_ERROR_CODES.INVALID_PARAMS, 'Invalid size-change params')
      }
      return
    }
    const rawHeight = params.height
    const rawWidth = params.width
    if (typeof rawHeight !== 'number' || !Number.isFinite(rawHeight)) {
      if (requestId !== undefined) {
        postError(requestId, JSON_RPC_ERROR_CODES.INVALID_PARAMS, 'Size change requires finite numeric "height"')
      }
      return
    }
    const clampedHeight = clampHeight(rawHeight, minHeightPx, maxHeightPx)
    const clampedWidth = typeof rawWidth === 'number' && Number.isFinite(rawWidth) && rawWidth > 0
      ? clampWidth(rawWidth, minHeightPx)
      : undefined
    const payload = {
      height: clampedHeight,
      ...(clampedWidth !== undefined ? { width: clampedWidth } : {}),
    }
    try {
      options.onSizeChange?.(payload)
    } catch { /* Isolate callback errors. */ }
    if (requestId !== undefined) {
      postResult(requestId, payload)
    }
  }

  async function handleToolsCall(req: JsonRpcRequest): Promise<void> {
    if (!options.callTool) {
      postError(req.id, JSON_RPC_ERROR_CODES.CAPABILITY_DISABLED, 'Host does not expose serverTools capability')
      return
    }
    if (!isPlainObject(req.params)) {
      postError(req.id, JSON_RPC_ERROR_CODES.INVALID_PARAMS, 'Invalid tools/call params: expected object')
      return
    }
    const resolvedTarget = resolveScopedToolTarget(serverName, req.params)
    if (!resolvedTarget.ok) {
      postError(req.id, resolvedTarget.code, resolvedTarget.message)
      return
    }
    if (inFlightToolCalls >= maxInFlightToolCalls) {
      postError(
        req.id,
        JSON_RPC_ERROR_CODES.RATE_LIMITED,
        `Too many concurrent tools/call requests (limit ${maxInFlightToolCalls})`,
      )
      return
    }

    inFlightToolCalls += 1
    try {
      const outcome = await options.callTool(
        {
          serverName,
          toolName: resolvedTarget.toolName,
          arguments: resolvedTarget.args,
        },
        abortController ? { signal: abortController.signal } : undefined,
      )
      if (disposed) return
      if (outcome.ok) {
        postResult(req.id, outcome.result)
      } else {
        const hostCode = outcome.code
        const rpcCode = typeof hostCode === 'number'
          ? hostCode
          : typeof hostCode === 'string' && /(?:scope|visibility|denied|forbidden)/iu.test(hostCode)
          ? JSON_RPC_ERROR_CODES.SERVER_SCOPE_DENIED
          : JSON_RPC_ERROR_CODES.INTERNAL_ERROR
        postError(
          req.id,
          rpcCode,
          outcome.error || 'Tool call failed',
          typeof hostCode === 'string' ? { hostCode } : undefined,
        )
      }
    } catch (error) {
      if (disposed) return
      postError(req.id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, errorMessage(error, 'Tool call threw an unexpected error'))
    } finally {
      inFlightToolCalls = Math.max(0, inFlightToolCalls - 1)
    }
  }

  async function handleUiMessage(req: JsonRpcRequest): Promise<void> {
    if (!options.onMessage) {
      postError(req.id, JSON_RPC_ERROR_CODES.CAPABILITY_DISABLED, 'Host does not support ui/message')
      return
    }
    const parsed = parseUiMessageParams(req.params, maxMessageBytes)
    if (!parsed.ok) {
      postError(req.id, JSON_RPC_ERROR_CODES.INVALID_PARAMS, parsed.message)
      return
    }
    try {
      const result = await options.onMessage(parsed.payload)
      if (!disposed) postResult(req.id, result ?? {})
    } catch (error) {
      if (!disposed) {
        postError(req.id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, errorMessage(error, 'Failed to deliver ui/message'))
      }
    }
  }

  async function handleUpdateModelContext(req: JsonRpcRequest): Promise<void> {
    if (!options.onUpdateModelContext) {
      postError(req.id, JSON_RPC_ERROR_CODES.CAPABILITY_DISABLED, 'Host does not support ui/update-model-context')
      return
    }
    const parsed = parseUpdateModelContextParams(req.params, maxContextBytes)
    if (!parsed.ok) {
      postError(req.id, JSON_RPC_ERROR_CODES.INVALID_PARAMS, parsed.message)
      return
    }
    try {
      await options.onUpdateModelContext(parsed.payload)
      if (!disposed) postResult(req.id, {})
    } catch (error) {
      if (!disposed) {
        postError(req.id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, errorMessage(error, 'Failed to update model context'))
      }
    }
  }

  async function handleOpenLink(req: JsonRpcRequest): Promise<void> {
    if (!options.onOpenLink) {
      postError(req.id, JSON_RPC_ERROR_CODES.CAPABILITY_DISABLED, 'Host does not support ui/open-link')
      return
    }
    if (!isPlainObject(req.params) || !isSafeHttpUrl(req.params.url)) {
      postError(req.id, JSON_RPC_ERROR_CODES.INVALID_PARAMS, 'ui/open-link requires a valid http(s) URL')
      return
    }
    try {
      await options.onOpenLink({ url: req.params.url.trim() })
      if (!disposed) postResult(req.id, {})
    } catch (error) {
      if (!disposed) postError(req.id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, errorMessage(error, 'Failed to open link'))
    }
  }

  async function handleRequestDisplayMode(req: JsonRpcRequest): Promise<void> {
    if (!isPlainObject(req.params) || (req.params.mode !== 'inline' && req.params.mode !== 'fullscreen')) {
      postError(
        req.id,
        JSON_RPC_ERROR_CODES.INVALID_PARAMS,
        'ui/request-display-mode requires mode "inline" or "fullscreen"',
      )
      return
    }
    if (!options.onRequestDisplayMode) {
      postResult(req.id, { mode: hostContext.displayMode })
      return
    }
    try {
      const granted = await options.onRequestDisplayMode(req.params.mode)
      if (disposed) return
      hostContext = { ...hostContext, displayMode: granted }
      postResult(req.id, { mode: granted })
    } catch (error) {
      if (!disposed) {
        postError(req.id, JSON_RPC_ERROR_CODES.INTERNAL_ERROR, errorMessage(error, 'Failed to change display mode'))
      }
    }
  }

  function handleLoggingNotification(params: unknown): void {
    if (!options.onLog || !isPlainObject(params)) return
    const level = typeof params.level === 'string' ? params.level : 'info'
    const logger = typeof params.logger === 'string' ? params.logger : undefined
    try {
      options.onLog({ level, ...(logger ? { logger } : {}), data: params.data })
    } catch { /* Isolate callback errors. */ }
  }

  function onMessageEvent(event: McpAppMessageEventLike): void {
    if (disposed) return

    // CRITICAL SECURITY BOUNDARY: Strictly verify event.source === iframe.contentWindow.
    const expectedSource = getTargetWindow()
    if (!expectedSource || event.source !== expectedSource) return

    const data = event.data
    if (!isPlainObject(data)) return
    if (data.jsonrpc !== '2.0' || typeof data.method !== 'string') return

    const method = data.method
    const hasId = 'id' in data && data.id !== undefined

    if (!hasId) {
      // JSON-RPC 2.0 Notification
      if (method === 'ui/notifications/initialized') {
        handleInitialized()
        return
      }
      if (method === 'ui/notifications/size-changed' || method === 'ui/size-change') {
        handleSizeChange(data.params)
        return
      }
      if (method === 'notifications/message') {
        handleLoggingNotification(data.params)
      }
      return
    }

    if (!isValidJsonRpcId(data.id)) return
    const req: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: data.id,
      method,
      ...('params' in data ? { params: data.params } : {}),
    }

    switch (method) {
      case 'ui/initialize':
        handleInitialize(req)
        return
      case 'ping':
        postResult(req.id, {})
        return
      case 'tools/call':
        void handleToolsCall(req)
        return
      case 'ui/message':
        void handleUiMessage(req)
        return
      case 'ui/update-model-context':
        void handleUpdateModelContext(req)
        return
      case 'ui/size-change':
      case 'ui/notifications/size-changed':
        handleSizeChange(req.params, req.id)
        return
      case 'ui/open-link':
        void handleOpenLink(req)
        return
      case 'ui/request-display-mode':
        void handleRequestDisplayMode(req)
        return
      default:
        postError(req.id, JSON_RPC_ERROR_CODES.METHOD_NOT_FOUND, `Method not found: ${method}`)
    }
  }

  eventTarget?.addEventListener('message', onMessageEvent)

  function updateHostContext(patch: Partial<McpAppHostContext>): void {
    if (disposed) return
    const nextStyles = patch.styles
      ? {
        ...hostContext.styles,
        ...patch.styles,
        ...(patch.styles.variables
          ? { variables: { ...hostContext.styles?.variables, ...patch.styles.variables } }
          : {}),
      }
      : hostContext.styles
    hostContext = {
      ...hostContext,
      ...patch,
      ...(nextStyles ? { styles: nextStyles } : {}),
    }
    if (initialized) {
      postNotification('ui/notifications/host-context-changed', patch)
    }
  }

  return {
    serverName,
    toolName,
    isInitialized: () => initialized,
    isDisposed: () => disposed,
    getHostContext: () => hostContext,
    getHostCapabilities: () => hostCapabilities,
    getClientInfo: () => clientInfo,
    updateHostContext,
    setTheme(theme: McpAppTheme, styles?: McpAppHostContext['styles']): void {
      updateHostContext({
        theme,
        ...(styles ? { styles } : {}),
      })
    },
    setDisplayMode(displayMode: McpAppDisplayMode, containerDimensions?: McpAppContainerDimensions): void {
      updateHostContext({
        displayMode,
        ...(containerDimensions ? { containerDimensions } : {}),
      })
    },
    sendToolInput(nextInput: Readonly<Record<string, unknown>>): void {
      if (disposed) return
      currentToolInput = nextInput
      if (initialized) {
        postNotification('ui/notifications/tool-input', { arguments: currentToolInput })
      }
    },
    sendToolResult(nextResult: McpAppCallToolPayload): boolean {
      if (disposed) return false
      currentToolResult = nextResult
      if (!initialized) return false
      return pushToolResultIfWithinLimit(nextResult)
    },
    sendToolCancelled(reason?: string): void {
      if (disposed || !initialized) return
      postNotification('ui/notifications/tool-cancelled', reason ? { reason } : {})
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      eventTarget?.removeEventListener('message', onMessageEvent)
      abortController?.abort()
    },
  }
}
