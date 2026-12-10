export const MCP_APP_PROTOCOL_VERSION = '2026-01-26' as const
export const MCP_APP_SUPPORTED_PROTOCOL_VERSIONS = ['2026-01-26', '2025-11-21'] as const
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const
export const MCP_APP_URI_PREFIX = 'ui://' as const

/** SEP-1865 max serialized CallToolResult size delivered to an app (1 MiB). */
export const MCP_APP_MAX_RESULT_BYTES = 1024 * 1024
/** SEP-1865 max HTML resource payload size (10 MiB). */
export const MCP_APP_MAX_HTML_BYTES = 10 * 1024 * 1024
/** Host-enforced height clamp bounds for inline MCP App frames. */
export const MCP_APP_MIN_HEIGHT_PX = 80
export const MCP_APP_MAX_HEIGHT_PX = 1200
export const MCP_APP_DEFAULT_HEIGHT_PX = 150
/** Host-enforced payload caps for guest -> host message and model-context calls. */
export const MCP_APP_MAX_MESSAGE_BYTES = 64 * 1024
export const MCP_APP_MAX_CONTEXT_BYTES = 64 * 1024
/** Max concurrent in-flight `tools/call` requests per app frame. */
export const MCP_APP_MAX_INFLIGHT_TOOL_CALLS = 24

export const JSON_RPC_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  SERVER_SCOPE_DENIED: -32001,
  RATE_LIMITED: -32002,
  CAPABILITY_DISABLED: -32003,
} as const

export type JsonRpcErrorCode = (typeof JSON_RPC_ERROR_CODES)[keyof typeof JSON_RPC_ERROR_CODES]

export const MCP_APP_PLATFORM_CONTRACT_V1 = 'cordisx.platform-mcp-apps/v1' as const
export const MCP_APP_PLATFORM_SCHEMA_VERSION_V1 = 1 as const

export type CordisXMcpAppVisibility = 'model' | 'app'
export type McpAppVisibility = CordisXMcpAppVisibility

export interface CordisXMcpAppCsp {
  readonly connectDomains: readonly string[]
  readonly resourceDomains: readonly string[]
  readonly frameDomains: readonly string[]
  readonly baseUriDomains: readonly string[]
}
export type McpAppCspConfig = CordisXMcpAppCsp

export interface CordisXMcpAppResolveInput {
  readonly serverName?: string
  readonly toolName: string
  readonly resourceUri?: string
}
export type McpAppResolveToolUiInput = CordisXMcpAppResolveInput

export interface McpAppResolvedToolUi {
  readonly supported: true
  readonly serverName: string
  readonly toolName: string
  readonly resourceUri: string
  readonly html: string
  readonly mimeType: 'text/html;profile=mcp-app' | string
  readonly csp: CordisXMcpAppCsp
  readonly cspHeader: string
  readonly prefersBorder: boolean
  readonly visibility: readonly CordisXMcpAppVisibility[]
  readonly title?: string
  readonly description?: string
}

export interface McpAppUnsupportedToolUi {
  readonly supported: false
  readonly reason?: string
}

export type CordisXMcpAppResolveResult = McpAppResolvedToolUi | McpAppUnsupportedToolUi
export type McpAppResolveToolUiResult = CordisXMcpAppResolveResult

export interface McpAppContentBlock {
  readonly type: string
  readonly text?: string
  readonly uri?: string
  readonly name?: string
  readonly title?: string
  readonly description?: string
  readonly mimeType?: string
  readonly data?: string
  readonly resource?: Readonly<Record<string, unknown>>
  readonly [key: string]: unknown
}

export interface CordisXMcpAppToolCallResult {
  readonly content?: readonly Record<string, unknown>[]
  readonly structuredContent?: Readonly<Record<string, unknown>> | unknown
  readonly isError?: boolean
  readonly _meta?: Readonly<Record<string, unknown>>
}

export interface McpAppCallToolPayload extends CordisXMcpAppToolCallResult {
  readonly content?: readonly McpAppContentBlock[]
}

export interface CordisXMcpAppCallToolInput {
  readonly serverName: string
  readonly toolName: string
  readonly arguments?: Readonly<Record<string, unknown>>
}
export type McpAppCallToolInput = CordisXMcpAppCallToolInput

export type CordisXMcpAppCallToolResult =
  | { readonly ok: true; readonly result: CordisXMcpAppToolCallResult }
  | { readonly ok: false; readonly error: string; readonly code?: string | number }
export type McpAppCallToolResult = CordisXMcpAppCallToolResult

export type CordisXMcpAppToolSource = 'codex' | 'claude' | 'cordisx' | 'antigravity' | 'aiden'

export interface CordisXMcpAppToolSummary {
  readonly serverName: string
  readonly toolName: string
  readonly title?: string
  readonly description?: string
  readonly resourceUri: string
  readonly visibility: readonly CordisXMcpAppVisibility[]
  readonly source: CordisXMcpAppToolSource
}
export type McpAppToolDescriptor = CordisXMcpAppToolSummary

/**
 * Host platform `platform.mcpApps` surface exposed by CordisX Host (Track 1, `#252`).
 * Aligned 1:1 with `CordisXPlatform['mcpApps']` for progressive enhancement.
 */
export interface CordisXPlatformMcpApps {
  readonly contract?: typeof MCP_APP_PLATFORM_CONTRACT_V1
  readonly schemaVersion?: typeof MCP_APP_PLATFORM_SCHEMA_VERSION_V1
  resolveToolUi(input: CordisXMcpAppResolveInput): Promise<CordisXMcpAppResolveResult>
  callTool(input: CordisXMcpAppCallToolInput): Promise<CordisXMcpAppCallToolResult>
  listAppTools?(): Promise<readonly CordisXMcpAppToolSummary[]>
}
export type CordisXMcpAppsClient = CordisXPlatformMcpApps

/** Safely read optional `platform.mcpApps` from a CordisX platform object. */
export function getPlatformMcpApps(platform: unknown): CordisXPlatformMcpApps | undefined {
  if (!platform || typeof platform !== 'object') return undefined
  const candidate = Reflect.get(platform, 'mcpApps')
  if (!candidate || typeof candidate !== 'object') return undefined
  const contract = Reflect.get(candidate, 'contract')
  if (contract !== undefined && contract !== MCP_APP_PLATFORM_CONTRACT_V1) return undefined
  const schemaVersion = Reflect.get(candidate, 'schemaVersion')
  if (schemaVersion !== undefined && schemaVersion !== MCP_APP_PLATFORM_SCHEMA_VERSION_V1) return undefined
  const resolveToolUi = Reflect.get(candidate, 'resolveToolUi')
  const callTool = Reflect.get(candidate, 'callTool')
  if (typeof resolveToolUi !== 'function' || typeof callTool !== 'function') return undefined
  return candidate as CordisXPlatformMcpApps
}

export type McpAppDetectionSource =
  | 'explicit-metadata'
  | 'prefixed-mcp'
  | 'slash-scoped'
  | 'colon-scoped'
  | 'text-header'

/** Optional hint attached on `CordisXTaskContentItem['mcpApp']` (aligned with `#252`). */
export interface CordisXMcpAppToolHint {
  readonly serverName?: string
  readonly toolName: string
  readonly resourceUri?: string
  readonly title?: string
  readonly arguments?: Readonly<Record<string, unknown>>
  readonly toolInput?: Readonly<Record<string, unknown>>
  readonly result?: CordisXMcpAppToolCallResult
  readonly toolResult?: CordisXMcpAppToolCallResult
  readonly isError?: boolean
}
export type McpAppMetadataHint = CordisXMcpAppToolHint

export interface DetectedMcpToolCall {
  readonly serverName?: string
  readonly toolName: string
  readonly rawName: string
  readonly source: McpAppDetectionSource
  readonly toolInput: Readonly<Record<string, unknown>>
  readonly toolResult?: McpAppCallToolPayload
  readonly rawInputText?: string
  readonly rawResultText?: string
  readonly resourceUri?: string
  readonly title?: string
  readonly isError?: boolean
}

export type JsonRpcId = string | number

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0'
  readonly id: JsonRpcId
  readonly method: string
  readonly params?: unknown
}

export interface JsonRpcNotification {
  readonly jsonrpc: '2.0'
  readonly method: string
  readonly params?: unknown
}

export interface JsonRpcErrorObject {
  readonly code: number
  readonly message: string
  readonly data?: unknown
}

export interface JsonRpcSuccessResponse {
  readonly jsonrpc: '2.0'
  readonly id: JsonRpcId
  readonly result: unknown
}

export interface JsonRpcErrorResponse {
  readonly jsonrpc: '2.0'
  readonly id: JsonRpcId
  readonly error: JsonRpcErrorObject
}

export type JsonRpcMessage =
  | JsonRpcRequest
  | JsonRpcNotification
  | JsonRpcSuccessResponse
  | JsonRpcErrorResponse

export type McpAppTheme = 'light' | 'dark'
export type McpAppDisplayMode = 'inline' | 'fullscreen'

export interface McpAppContainerDimensions {
  readonly width?: number
  readonly height?: number
  readonly maxWidth?: number
  readonly maxHeight?: number
}

export type McpAppHostStyleVariables = Readonly<Record<string, string>>

export interface McpAppHostContext {
  readonly theme: McpAppTheme
  readonly locale: string
  readonly timeZone?: string
  readonly platform?: 'web' | 'desktop' | 'mobile'
  readonly displayMode: McpAppDisplayMode
  readonly availableDisplayModes?: readonly McpAppDisplayMode[]
  readonly containerDimensions?: McpAppContainerDimensions
  readonly styles?: {
    readonly variables?: McpAppHostStyleVariables
  }
}

export interface McpAppHostCapabilities {
  readonly serverTools?: { readonly listChanged?: boolean }
  readonly message?: { readonly text?: Readonly<Record<string, never>> }
  readonly updateModelContext?: {
    readonly text?: Readonly<Record<string, never>>
    readonly resourceLinks?: Readonly<Record<string, never>>
  }
  readonly openLinks?: Readonly<Record<string, never>>
  readonly logging?: Readonly<Record<string, never>>
}

export interface McpAppHostInfo {
  readonly name: string
  readonly version: string
}

export interface McpAppClientInfo {
  readonly name: string
  readonly version: string
}

export interface McpAppInitializeResult {
  readonly protocolVersion: string
  readonly hostInfo: McpAppHostInfo
  readonly hostCapabilities: McpAppHostCapabilities
  readonly hostContext: McpAppHostContext
}

export interface McpAppMessagePayload {
  readonly role: 'user'
  readonly text: string
  readonly content: readonly McpAppContentBlock[]
  readonly meta?: Readonly<Record<string, unknown>>
}

export interface McpAppModelContextResourceLink {
  readonly uri: string
  readonly name?: string
  readonly title?: string
  readonly description?: string
  readonly mimeType?: string
}

export interface McpAppModelContextPayload {
  readonly text?: string
  readonly resourceLinks: readonly McpAppModelContextResourceLink[]
  readonly content: readonly McpAppContentBlock[]
  readonly cleared: boolean
}

export interface McpAppSizeChange {
  readonly width?: number
  readonly height: number
}

export interface McpAppMessageWindow {
  postMessage(message: unknown, targetOrigin: string): void
}

export interface McpAppMessageEventLike {
  readonly source: unknown
  readonly origin?: string
  readonly data: unknown
}

export interface McpAppEventTargetLike {
  addEventListener(type: 'message', listener: (event: McpAppMessageEventLike) => void): void
  removeEventListener(type: 'message', listener: (event: McpAppMessageEventLike) => void): void
}

export interface McpAppHostBridgeOptions {
  /** Owning MCP server name; all `tools/call` requests are strictly scoped to this server. */
  readonly serverName: string
  /** Owning MCP tool name for diagnostics and initial metadata. */
  readonly toolName: string
  /** Returns the target iframe `contentWindow`; verified strictly via `event.source === contentWindow`. */
  readonly getTargetWindow: () => McpAppMessageWindow | null | undefined
  /** Window event target receiving `message` events (defaults to `globalThis.window`). */
  readonly eventTarget?: McpAppEventTargetLike
  /** Outbound `postMessage` targetOrigin (defaults to `'*'` for sandboxed opaque-origin `srcdoc` iframes). */
  readonly targetOrigin?: string
  /** Optional host info override (defaults to `{ name: 'CordisX', version: '1.0.2' }`). */
  readonly hostInfo?: Partial<McpAppHostInfo>
  /** Initial host context (theme, locale, displayMode, containerDimensions, styles). */
  readonly initialHostContext: McpAppHostContext
  /** Initial tool input arguments pushed on `ui/notifications/initialized`. */
  readonly toolInput?: Readonly<Record<string, unknown>>
  /** Initial CallToolResult pushed on `ui/notifications/initialized` if `<= 1 MiB`. */
  readonly toolResult?: McpAppCallToolPayload
  /** Optional custom caps (defaults to SEP-1865 limits). */
  readonly maxResultBytes?: number
  readonly maxMessageBytes?: number
  readonly maxContextBytes?: number
  readonly minHeightPx?: number
  readonly maxHeightPx?: number
  readonly maxInFlightToolCalls?: number
  /** Server-scoped tool invocation callback (`tools/call`). */
  readonly callTool?: (
    input: McpAppCallToolInput,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<McpAppCallToolResult>
  /** Conversation message callback (`ui/message`). */
  readonly onMessage?: (
    payload: McpAppMessagePayload,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  /** Read-only next-turn context chip callback (`ui/update-model-context`). */
  readonly onUpdateModelContext?: (payload: McpAppModelContextPayload) => Promise<void> | void
  /** Size change callback (`ui/size-change` / `ui/notifications/size-changed`). */
  readonly onSizeChange?: (size: McpAppSizeChange) => void
  /** Safe external link callback (`ui/open-link`, `http(s)` only). */
  readonly onOpenLink?: (input: { readonly url: string }) => Promise<void> | void
  /** Display mode change request callback (`ui/request-display-mode`). */
  readonly onRequestDisplayMode?: (
    mode: McpAppDisplayMode,
  ) => Promise<McpAppDisplayMode> | McpAppDisplayMode
  /** Optional lifecycle & diagnostic hooks. */
  readonly onInitialized?: (info: { readonly clientInfo?: McpAppClientInfo }) => void
  readonly onResultOmitted?: (info: { readonly byteLength: number; readonly maxBytes: number }) => void
  readonly onLog?: (entry: { readonly level: string; readonly logger?: string; readonly data: unknown }) => void
}

export interface McpAppHostBridge {
  readonly serverName: string
  readonly toolName: string
  isInitialized(): boolean
  isDisposed(): boolean
  getHostContext(): McpAppHostContext
  getHostCapabilities(): McpAppHostCapabilities
  getClientInfo(): McpAppClientInfo | undefined
  /** Merge partial host context and push `ui/notifications/host-context-changed` when initialized. */
  updateHostContext(patch: Partial<McpAppHostContext>): void
  /** Convenience helper for live dark/light theme sync. */
  setTheme(theme: McpAppTheme, styles?: McpAppHostContext['styles']): void
  /** Convenience helper for inline <-> fullscreen display mode sync. */
  setDisplayMode(displayMode: McpAppDisplayMode, containerDimensions?: McpAppContainerDimensions): void
  /** Update and (if initialized) push `ui/notifications/tool-input`. */
  sendToolInput(toolInput: Readonly<Record<string, unknown>>): void
  /** Update and (if initialized and `<= 1 MiB`) push `ui/notifications/tool-result`. Returns `true` if pushed. */
  sendToolResult(toolResult: McpAppCallToolPayload): boolean
  /** Push `ui/notifications/tool-cancelled` when initialized. */
  sendToolCancelled(reason?: string): void
  /** Detach window message listener, abort in-flight calls, and prevent further messaging. */
  dispose(): void
}
