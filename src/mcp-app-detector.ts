import type { CordisXTaskContentItem } from 'cordisx/contracts'
import { resolveActivityProjection, type ResolvedActivityProjection } from './history-activity.js'
import {
  type DetectedMcpToolCall,
  MCP_APP_URI_PREFIX,
  type McpAppCallToolPayload,
  type McpAppContentBlock,
  type McpAppDetectionSource,
} from './mcp-app-types.js'

const MAX_IDENTIFIER_LEN = 128
const MAX_RESOURCE_URI_LEN = 2048

const SAFE_SERVER_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u
const SAFE_TOOL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u

/** `mcp__<server>__<tool>` (Claude Code, Codex MCP, Aiden, Cursor). */
const PREFIXED_MCP_RE = /^mcp__([A-Za-z0-9][A-Za-z0-9._-]{0,127}?)__([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/u

/** `mcp:<server>:<tool>` (Antigravity, Aiden colon-scoped MCP). */
const COLON_MCP_RE = /^mcp:([A-Za-z0-9][A-Za-z0-9._-]{0,127}):([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/u

/** `mcp/<server>/<tool>` (Aiden slash-prefixed MCP). */
const SLASH_PREFIXED_MCP_RE = /^mcp\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/u

/** `<server> / <tool>` (Codex / CordisX `platform-history-activity/v1` scoped MCP name). */
const SLASH_SCOPED_RE = /^([A-Za-z0-9][A-Za-z0-9._:-]{0,127}) \/ ([A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/u

/**
 * Built-in runtime pseudo-namespaces that must NEVER be mistaken for MCP servers
 * when formatted as `<namespace> / <tool>`.
 */
const NON_MCP_NAMESPACES = new Set<string>([
  'default_api',
  'default',
  'builtin',
  'built-in',
  'functions',
  'function',
  'system',
  'internal',
  'native',
  'local',
  'shell',
  'bash',
  'exec',
  'terminal',
  'command',
  'tool',
  'tools',
  'agent',
  'subagent',
])

const OUTPUT_SECTION_RE = /\n(?:output|stdout|result|response)\s*:\s*\n?/iu
const INPUT_SECTION_RE = /^(?:input|arguments|args)\s*:\s*\n?/iu

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function readStringField(obj: unknown, key: string): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined
  const value = Reflect.get(obj, key)
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function isSafeIdentifier(value: string, pattern: RegExp): boolean {
  return value.length > 0 && value.length <= MAX_IDENTIFIER_LEN && pattern.test(value)
}

/**
 * Strictly validate an SEP-1865 `ui://` resource URI.
 * Must start with `ui://`, have a non-empty authority/path, and contain no whitespace or control chars.
 */
export function isValidMcpAppResourceUri(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (!value.startsWith(MCP_APP_URI_PREFIX)) return false
  if (value.length <= MCP_APP_URI_PREFIX.length || value.length > MAX_RESOURCE_URI_LEN) return false
  if (/[\s\u0000-\u001f\u007f]/u.test(value)) return false
  const rest = value.slice(MCP_APP_URI_PREFIX.length)
  if (!rest || rest.startsWith('/')) return false
  return true
}

export interface ParsedMcpToolName {
  readonly serverName: string
  readonly toolName: string
  readonly source: Exclude<McpAppDetectionSource, 'explicit-metadata' | 'text-header'>
}

/**
 * Parse a tool name string across Codex, Claude Code, Antigravity, and Aiden conventions.
 * Returns `undefined` for ordinary built-in shell/file/search/agent tools (zero false positives).
 */
export function parseMcpToolName(rawName: unknown): ParsedMcpToolName | undefined {
  if (typeof rawName !== 'string') return undefined
  const trimmed = rawName.trim()
  if (!trimmed || /[\r\n\t\u0000-\u001f]/u.test(trimmed)) return undefined

  const prefixed = PREFIXED_MCP_RE.exec(trimmed)
  if (prefixed) {
    const serverName = prefixed[1]!
    const toolName = prefixed[2]!
    if (!NON_MCP_NAMESPACES.has(serverName.toLowerCase())) {
      return { serverName, toolName, source: 'prefixed-mcp' }
    }
    return undefined
  }

  const colon = COLON_MCP_RE.exec(trimmed)
  if (colon) {
    const serverName = colon[1]!
    const toolName = colon[2]!
    if (!NON_MCP_NAMESPACES.has(serverName.toLowerCase())) {
      return { serverName, toolName, source: 'colon-scoped' }
    }
    return undefined
  }

  const slashPrefixed = SLASH_PREFIXED_MCP_RE.exec(trimmed)
  if (slashPrefixed) {
    const serverName = slashPrefixed[1]!
    const toolName = slashPrefixed[2]!
    if (!NON_MCP_NAMESPACES.has(serverName.toLowerCase())) {
      return { serverName, toolName, source: 'colon-scoped' }
    }
    return undefined
  }

  const slashScoped = SLASH_SCOPED_RE.exec(trimmed)
  if (slashScoped) {
    const serverName = slashScoped[1]!
    const toolName = slashScoped[2]!
    if (!NON_MCP_NAMESPACES.has(serverName.toLowerCase())) {
      return { serverName, toolName, source: 'slash-scoped' }
    }
    return undefined
  }

  return undefined
}

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return undefined
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return undefined
  }
}

function coerceToolInputObject(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (isPlainObject(value)) return value
  if (typeof value === 'string') {
    const parsed = tryParseJson(value)
    if (isPlainObject(parsed)) return parsed
  }
  return undefined
}

function isContentBlockArray(value: unknown): value is readonly McpAppContentBlock[] {
  if (!Array.isArray(value)) return false
  return value.every(
    entry =>
      entry !== null
      && typeof entry === 'object'
      && !Array.isArray(entry)
      && typeof Reflect.get(entry, 'type') === 'string',
  )
}

function normalizeToolResultPayload(value: unknown, fallbackError?: boolean): McpAppCallToolPayload | undefined {
  if (value === undefined || value === null) return undefined

  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const parsed = tryParseJson(trimmed)
    if (parsed !== undefined) {
      return normalizeToolResultPayload(parsed, fallbackError)
    }
    return {
      content: [{ type: 'text', text: trimmed }],
      ...(fallbackError ? { isError: true } : {}),
    }
  }

  if (isPlainObject(value)) {
    const hasContent = isContentBlockArray(value.content)
    const hasStructured = 'structuredContent' in value && value.structuredContent !== undefined
    const isError = typeof value.isError === 'boolean' ? value.isError : fallbackError
    const meta = isPlainObject(value._meta) ? value._meta : undefined

    if (hasContent || hasStructured) {
      return {
        ...(hasContent ? { content: value.content as readonly McpAppContentBlock[] } : {}),
        ...(hasStructured ? { structuredContent: value.structuredContent } : {}),
        ...(isError !== undefined ? { isError } : {}),
        ...(meta ? { _meta: meta } : {}),
      }
    }

    let serialized: string
    try {
      serialized = JSON.stringify(value)
    } catch {
      serialized = String(value)
    }
    return {
      content: [{ type: 'text', text: serialized }],
      structuredContent: value,
      ...(isError !== undefined ? { isError } : {}),
      ...(meta ? { _meta: meta } : {}),
    }
  }

  if (Array.isArray(value)) {
    if (isContentBlockArray(value) && value.length > 0) {
      return {
        content: value,
        ...(fallbackError ? { isError: true } : {}),
      }
    }
    let serialized: string
    try {
      serialized = JSON.stringify(value)
    } catch {
      serialized = String(value)
    }
    return {
      content: [{ type: 'text', text: serialized }],
      structuredContent: value,
      ...(fallbackError ? { isError: true } : {}),
    }
  }

  return {
    content: [{ type: 'text', text: String(value) }],
    ...(fallbackError ? { isError: true } : {}),
  }
}

function extractResourceUriFromMetaContainer(container: unknown): string | undefined {
  if (!container || typeof container !== 'object') return undefined
  const direct = Reflect.get(container, 'resourceUri')
  if (isValidMcpAppResourceUri(direct)) return direct

  for (const metaKey of ['_meta', 'meta'] as const) {
    const meta = Reflect.get(container, metaKey)
    if (!meta || typeof meta !== 'object') continue
    const ui = Reflect.get(meta, 'ui')
    if (ui && typeof ui === 'object') {
      const nested = Reflect.get(ui, 'resourceUri')
      if (isValidMcpAppResourceUri(nested)) return nested
    }
    const legacyFlat = Reflect.get(meta, 'ui/resourceUri')
    if (isValidMcpAppResourceUri(legacyFlat)) return legacyFlat
  }
  return undefined
}

function extractNameAndInlineInputFromFirstLine(
  firstLine: string,
): { readonly parsed: ParsedMcpToolName; readonly rawName: string; readonly inlineInput?: string } | undefined {
  const trimmed = firstLine.trim()
  if (!trimmed) return undefined

  // Case 1: Exact name on first line
  const exact = parseMcpToolName(trimmed)
  if (exact) return { parsed: exact, rawName: trimmed }

  // Case 2: `<server> / <tool> {...}` or `<server> / <tool>({...})`
  const slashHeader = /^([A-Za-z0-9][A-Za-z0-9._:-]{0,127} \/ [A-Za-z0-9][A-Za-z0-9._:-]{0,127})(?:\s+|\()(.+)$/u.exec(
    trimmed,
  )
  if (slashHeader) {
    const parsed = parseMcpToolName(slashHeader[1]!)
    if (parsed) {
      let rest = slashHeader[2]!.trim()
      if (trimmed[slashHeader[1]!.length] === '(' && rest.endsWith(')')) {
        rest = rest.slice(0, -1).trim()
      }
      return { parsed, rawName: slashHeader[1]!, ...(rest ? { inlineInput: rest } : {}) }
    }
  }

  // Case 3: `mcp__server__tool {...}` / `mcp:server:tool({...})` / `mcp/server/tool {...}`
  const tokenHeader = /^(mcp(?:__|:|\/)[^\s(]+)(?:\s+|\()(.+)$/u.exec(trimmed)
  if (tokenHeader) {
    const parsed = parseMcpToolName(tokenHeader[1]!)
    if (parsed) {
      let rest = tokenHeader[2]!.trim()
      if (trimmed[tokenHeader[1]!.length] === '(' && rest.endsWith(')')) {
        rest = rest.slice(0, -1).trim()
      }
      return { parsed, rawName: tokenHeader[1]!, ...(rest ? { inlineInput: rest } : {}) }
    }
  }

  return undefined
}

function extractTextSections(
  rawText: string | undefined,
  strippedFirstLine?: string,
): { readonly rawInputText?: string; readonly rawResultText?: string } {
  const normalized = (rawText ?? '').replace(/\r\n/gu, '\n').trim()
  if (!normalized) return {}

  const outputMatch = OUTPUT_SECTION_RE.exec(normalized)
  if (outputMatch && outputMatch.index >= 0) {
    let before = normalized.slice(0, outputMatch.index).trim()
    const after = normalized.slice(outputMatch.index + outputMatch[0].length).trim()
    if (strippedFirstLine && before.startsWith(strippedFirstLine)) {
      before = before.slice(strippedFirstLine.length).trim()
    }
    before = before.replace(INPUT_SECTION_RE, '').trim()
    return {
      ...(before ? { rawInputText: before } : {}),
      ...(after ? { rawResultText: after } : {}),
    }
  }

  if (INPUT_SECTION_RE.test(normalized)) {
    const inputOnly = normalized.replace(INPUT_SECTION_RE, '').trim()
    return inputOnly ? { rawInputText: inputOnly } : {}
  }

  const parsedWhole = tryParseJson(normalized)
  if (isPlainObject(parsedWhole)) {
    if (isContentBlockArray(parsedWhole.content) || 'structuredContent' in parsedWhole) {
      return { rawResultText: normalized }
    }
    return { rawInputText: normalized }
  }

  return { rawResultText: normalized }
}

/**
 * Detect whether a CordisX turn item represents an MCP tool call across Codex,
 * Claude Code, Antigravity, and Aiden, extracting `(serverName, toolName, toolInput, toolResult, resourceUri?)`.
 *
 * Returns `undefined` for messages, reasoning, compaction, errors, and ordinary
 * shell/file/search/agent tools (strictly zero false positives).
 */
export function detectMcpToolCall(
  item: CordisXTaskContentItem | Readonly<Record<string, unknown>>,
  projection?: ResolvedActivityProjection,
): DetectedMcpToolCall | undefined {
  if (!item || typeof item !== 'object') return undefined

  const resolved = projection ?? resolveActivityProjection(item as CordisXTaskContentItem, 'completed', false)
  if (resolved.kind !== 'tool') return undefined

  const rawText = typeof Reflect.get(item, 'text') === 'string'
    ? (Reflect.get(item, 'text') as string)
    : undefined
  const isErrorFromState = resolved.state === 'failed'
    || Reflect.get(item, 'isError') === true
    || (typeof resolved.exitCode === 'number' && resolved.exitCode !== 0)

  const mcpAppMeta = Reflect.get(item, 'mcpApp')
  const hasExplicitMetaObject = isPlainObject(mcpAppMeta)

  let serverName: string | undefined
  let toolName: string | undefined
  let rawName: string | undefined
  let source: McpAppDetectionSource | undefined
  let inlineInputText: string | undefined
  let strippedFirstLine: string | undefined

  // 1. Explicit `item.mcpApp` metadata (projected by CordisX Host or runtime adapter; `serverName` is optional per `#252`)
  if (hasExplicitMetaObject) {
    const metaServer = readStringField(mcpAppMeta, 'serverName')
    const metaTool = readStringField(mcpAppMeta, 'toolName')
    if (metaTool) {
      const parsedFromMetaTool = parseMcpToolName(metaTool)
      const parsedFromProjected = resolved.name ? parseMcpToolName(resolved.name) : undefined
      if (metaServer && isSafeIdentifier(metaServer, SAFE_SERVER_RE) && isSafeIdentifier(metaTool, SAFE_TOOL_RE)) {
        serverName = metaServer
        toolName = metaTool
        rawName = resolved.name ?? `${metaServer} / ${metaTool}`
        source = 'explicit-metadata'
      } else if (parsedFromMetaTool) {
        serverName = metaServer && isSafeIdentifier(metaServer, SAFE_SERVER_RE)
          ? metaServer
          : parsedFromMetaTool.serverName
        toolName = parsedFromMetaTool.toolName
        rawName = resolved.name ?? metaTool
        source = 'explicit-metadata'
      } else if (isSafeIdentifier(metaTool, SAFE_TOOL_RE)) {
        const inferredServer = parsedFromProjected?.serverName
        const hasValidMetaUri = extractResourceUriFromMetaContainer(mcpAppMeta) !== undefined
          || extractResourceUriFromMetaContainer(item) !== undefined
        if (inferredServer || hasValidMetaUri) {
          serverName = inferredServer
          toolName = metaTool
          rawName = resolved.name ?? (inferredServer ? `${inferredServer} / ${metaTool}` : metaTool)
          source = 'explicit-metadata'
        }
      }
    }
  }

  // 2. Projected activity name (`mcp__s__t`, `mcp:s:t`, `mcp/s/t`, `s / t`)
  if (!toolName) {
    const candidateNames = [
      resolved.name,
      readStringField(item, 'toolName'),
      readStringField(item, 'name'),
    ]
    for (const candidate of candidateNames) {
      if (!candidate) continue
      const parsed = parseMcpToolName(candidate)
      if (parsed) {
        serverName = parsed.serverName
        toolName = parsed.toolName
        rawName = candidate.trim()
        source = parsed.source
        break
      }
    }
  }

  // 3. Explicit `serverName` + `toolName` sibling fields on structured tool item
  if (!toolName) {
    const directServer = readStringField(item, 'serverName') ?? readStringField(item, 'mcpServer')
    const directTool = readStringField(item, 'toolName') ?? readStringField(item, 'name')
    if (
      directServer
      && directTool
      && isSafeIdentifier(directServer, SAFE_SERVER_RE)
      && isSafeIdentifier(directTool, SAFE_TOOL_RE)
      && !NON_MCP_NAMESPACES.has(directServer.toLowerCase())
    ) {
      serverName = directServer
      toolName = directTool
      rawName = `${directServer} / ${directTool}`
      source = 'explicit-metadata'
    }
  }

  // 4. Legacy tool text first-line header fallback (strictly when kind === 'tool')
  if (!toolName && rawText) {
    const firstLine = rawText.replace(/\r\n/gu, '\n').split('\n')[0] ?? ''
    const headerMatch = extractNameAndInlineInputFromFirstLine(firstLine)
    if (headerMatch) {
      serverName = headerMatch.parsed.serverName
      toolName = headerMatch.parsed.toolName
      rawName = headerMatch.rawName
      source = 'text-header'
      inlineInputText = headerMatch.inlineInput
      strippedFirstLine = firstLine.trim()
    }
  }

  if (!toolName || !rawName || !source) return undefined

  // Extract input & result sections from text if present
  const sections = extractTextSections(rawText, strippedFirstLine)
  const effectiveRawInput = inlineInputText ?? sections.rawInputText

  const toolInput: Readonly<Record<string, unknown>> = (hasExplicitMetaObject
    ? coerceToolInputObject(mcpAppMeta.toolInput) ?? coerceToolInputObject(mcpAppMeta.arguments)
    : undefined)
    ?? coerceToolInputObject(Reflect.get(item, 'toolInput'))
    ?? coerceToolInputObject(Reflect.get(item, 'arguments'))
    ?? coerceToolInputObject(Reflect.get(item, 'input'))
    ?? coerceToolInputObject(Reflect.get(item, 'args'))
    ?? coerceToolInputObject(effectiveRawInput)
    ?? {}

  const fallbackError = isErrorFromState ? true : undefined

  const explicitResult = (hasExplicitMetaObject
    ? normalizeToolResultPayload(mcpAppMeta.toolResult ?? mcpAppMeta.result, fallbackError)
    : undefined)
    ?? normalizeToolResultPayload(
      Reflect.get(item, 'toolResult') ?? Reflect.get(item, 'result') ?? Reflect.get(item, 'output'),
      fallbackError,
    )

  const inferredTextResult = !explicitResult && resolved.state !== 'in-progress' && sections.rawResultText
    ? normalizeToolResultPayload(sections.rawResultText, fallbackError)
    : undefined

  const toolResult = explicitResult ?? inferredTextResult

  const resourceUri = (hasExplicitMetaObject ? extractResourceUriFromMetaContainer(mcpAppMeta) : undefined)
    ?? extractResourceUriFromMetaContainer(item)
    ?? extractResourceUriFromMetaContainer(toolResult)

  const title = (hasExplicitMetaObject ? readStringField(mcpAppMeta, 'title') : undefined)
    ?? readStringField(item, 'title')

  const isError = (hasExplicitMetaObject && typeof mcpAppMeta.isError === 'boolean'
    ? mcpAppMeta.isError
    : undefined)
    ?? toolResult?.isError
    ?? (isErrorFromState ? true : undefined)

  return {
    ...(serverName ? { serverName } : {}),
    toolName,
    rawName,
    source,
    toolInput,
    ...(toolResult ? { toolResult } : {}),
    ...(effectiveRawInput ? { rawInputText: effectiveRawInput } : {}),
    ...(sections.rawResultText ? { rawResultText: sections.rawResultText } : {}),
    ...(resourceUri ? { resourceUri } : {}),
    ...(title ? { title } : {}),
    ...(isError !== undefined ? { isError } : {}),
  }
}

/** Fast boolean predicate checking whether a turn item is a detected MCP tool call. */
export function isMcpToolCall(
  item: CordisXTaskContentItem | Readonly<Record<string, unknown>>,
  projection?: ResolvedActivityProjection,
): boolean {
  return detectMcpToolCall(item, projection) !== undefined
}
