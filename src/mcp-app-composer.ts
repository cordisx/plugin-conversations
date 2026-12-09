import type { CordisXTurnProjection } from 'cordisx/contracts'
import { useEffect, useMemo, useRef, useState } from 'cordisx/react'
import { resolveActivityProjection } from './history-activity.js'
import type { Copy } from './locales.js'
import { detectMcpToolCall } from './mcp-app-detector.js'
import type { Draft } from './session.js'
import {
  type CordisXMcpAppResolveResult,
  type CordisXPlatformMcpApps,
  type DetectedMcpToolCall,
  getPlatformMcpApps,
  type McpAppMessagePayload,
  type McpAppModelContextPayload,
  type McpAppResolvedToolUi,
} from './mcp-app-types.js'

export interface McpAppUiMessageRequest {
  readonly serverName: string
  readonly toolName: string
  readonly title?: string
  readonly payload: McpAppMessagePayload
}

export interface McpAppModelContextUpdateRequest {
  readonly serverName: string
  readonly toolName: string
  readonly title?: string
  readonly turnId?: string
  readonly payload: McpAppModelContextPayload
}

export interface ResolvedMcpAppItem {
  readonly itemId: string
  readonly cacheKey: string
  readonly detected: DetectedMcpToolCall
  readonly resolved: McpAppResolvedToolUi
}

export function buildMcpAppResolveCacheKey(detected: DetectedMcpToolCall): string {
  return `${detected.serverName ?? ''}::${detected.toolName}::${detected.resourceUri ?? ''}`
}

export function buildMcpAppContextOrigin(serverName: string, toolName: string): string {
  return `mcp-app:${serverName}/${toolName}`
}

/** Format SEP-1865 `ui/update-model-context` payload (text + resource_link blocks) for an immutable composer chip. */
export function formatMcpAppModelContextExcerpt(payload: McpAppModelContextPayload): string | undefined {
  if (payload.cleared) return undefined
  const parts: string[] = []
  if (payload.text?.trim()) parts.push(payload.text.trim())
  for (const link of payload.resourceLinks) {
    const label = link.title || link.name
    const desc = link.description ? ` — ${link.description}` : ''
    parts.push(label ? `[${label}](${link.uri})${desc}` : `${link.uri}${desc}`)
  }
  const combined = parts.join('\n').trim()
  return combined.length > 0 ? combined : undefined
}

/**
 * Scan visible turns for detected MCP tool calls and progressively resolve SEP-1865 UI resources
 * via `platform.mcpApps.resolveToolUi`.
 *
 * Guarantees:
 * - Zero overhead and empty map when `platform.mcpApps` is unavailable.
 * - Caches per `(serverName, toolName, resourceUri)` across re-renders for the mounted session.
 * - Silently ignores `{ supported: false }` and transport errors (progressive fallback with zero noise).
 */
export function useMcpAppTurnResolver(
  platform: unknown,
  turns: readonly CordisXTurnProjection[] | undefined,
): {
  readonly mcpApps: CordisXPlatformMcpApps | undefined
  readonly resolvedItems: ReadonlyMap<string, ResolvedMcpAppItem>
  readonly resolvedItemIds: ReadonlySet<string>
} {
  const mcpApps = useMemo(() => getPlatformMcpApps(platform), [platform])
  const cacheRef = useRef(new Map<string, CordisXMcpAppResolveResult>())
  const inflightRef = useRef(new Set<string>())
  const [cacheVersion, setCacheVersion] = useState(0)

  // Reset resolution cache if the Host platform.mcpApps facade identity changes.
  const lastMcpAppsRef = useRef<CordisXPlatformMcpApps | undefined>(mcpApps)
  if (lastMcpAppsRef.current !== mcpApps) {
    lastMcpAppsRef.current = mcpApps
    cacheRef.current.clear()
    inflightRef.current.clear()
  }

  const candidates = useMemo(() => {
    if (!mcpApps || !turns || turns.length === 0) return []
    const list: Array<{
      readonly itemId: string
      readonly cacheKey: string
      readonly detected: DetectedMcpToolCall
    }> = []
    for (const turn of turns) {
      const lastActivityIndex = turn.items.findLastIndex(
        i => i.kind !== 'user-message' && i.kind !== 'assistant-message',
      )
      for (let idx = 0; idx < turn.items.length; idx += 1) {
        const item = turn.items[idx]!
        if (item.kind === 'user-message' || item.kind === 'assistant-message') continue
        const projection = resolveActivityProjection(
          item,
          turn.state,
          turn.state === 'in-progress' && idx === lastActivityIndex,
        )
        const detected = detectMcpToolCall(item, projection)
        if (!detected) continue
        list.push({
          itemId: item.id,
          cacheKey: buildMcpAppResolveCacheKey(detected),
          detected,
        })
      }
    }
    return list
  }, [mcpApps, turns])

  useEffect(() => {
    if (!mcpApps || candidates.length === 0) return
    let active = true
    for (const entry of candidates) {
      if (cacheRef.current.has(entry.cacheKey) || inflightRef.current.has(entry.cacheKey)) continue
      inflightRef.current.add(entry.cacheKey)
      void mcpApps.resolveToolUi({
        ...(entry.detected.serverName ? { serverName: entry.detected.serverName } : {}),
        toolName: entry.detected.toolName,
        ...(entry.detected.resourceUri ? { resourceUri: entry.detected.resourceUri } : {}),
      }).then(
        result => {
          inflightRef.current.delete(entry.cacheKey)
          cacheRef.current.set(entry.cacheKey, result)
          if (active && result.supported) {
            setCacheVersion(v => v + 1)
          }
        },
        () => {
          inflightRef.current.delete(entry.cacheKey)
          cacheRef.current.set(entry.cacheKey, { supported: false, reason: 'resolve-error' })
        },
      )
    }
    return () => {
      active = false
    }
  }, [mcpApps, candidates])

  const resolvedItems = useMemo(() => {
    const map = new Map<string, ResolvedMcpAppItem>()
    if (!mcpApps) return map
    for (const entry of candidates) {
      const cached = cacheRef.current.get(entry.cacheKey)
      if (cached && cached.supported) {
        map.set(entry.itemId, {
          itemId: entry.itemId,
          cacheKey: entry.cacheKey,
          detected: entry.detected,
          resolved: cached,
        })
      }
    }
    return map
  }, [mcpApps, candidates, cacheVersion])

  const resolvedItemIds = useMemo(() => new Set<string>(resolvedItems.keys()), [resolvedItems])

  return { mcpApps, resolvedItems, resolvedItemIds }
}

/** Format raw tool output fallback for the card's "View raw output" drawer. */
export function formatMcpAppRawOutput(
  itemText: string | undefined,
  detected: DetectedMcpToolCall,
): string | undefined {
  if (itemText && itemText.trim().length > 0) return itemText
  if (detected.rawResultText && detected.rawResultText.trim().length > 0) return detected.rawResultText
  if (detected.toolResult) {
    try {
      return JSON.stringify(detected.toolResult, null, 2)
    } catch { /* Fall through. */ }
  }
  if (Object.keys(detected.toolInput).length > 0) {
    try {
      return JSON.stringify(detected.toolInput, null, 2)
    } catch { /* Fall through. */ }
  }
  return undefined
}

/**
 * Create `ChatPane` callbacks for SEP-1865 `ui/message` and `ui/update-model-context`.
 * - `ui/message`: sends directly when the chat is idle with an empty draft; otherwise drafts safely into composer.
 * - `ui/update-model-context`: replaces (or clears) an immutable context chip in `ComposerQuoteChips`.
 */
export function createMcpAppChatHandlers(input: {
  readonly t: Copy
  readonly draft: Draft
  readonly canSendDirect: boolean
  readonly sendDirect: (text: string) => Promise<void>
  readonly editDraft: (next: Draft) => void
  readonly focusComposer: () => void
  readonly replaceAppContextChip: (args: {
    readonly originSummary: string
    readonly roleLabel: string
    readonly excerpt?: string
    readonly turnId?: string
  }) => { readonly ok: boolean; readonly cleared?: boolean }
  readonly onFeedback: (message: string) => void
}) {
  const onMcpAppMessage = async (req: McpAppUiMessageRequest) => {
    const text = req.payload.text.trim()
    if (!text) return { isError: true }
    if (input.canSendDirect && !input.draft.text.trim()) {
      await input.sendDirect(text)
      input.onFeedback(input.t('mcp.app.message-sent'))
      return {}
    }
    const merged = input.draft.text.trim() ? `${input.draft.text.trimEnd()}\n\n${text}` : text
    input.editDraft({ ...input.draft, text: merged.slice(0, 24_000) })
    input.focusComposer()
    input.onFeedback(input.t('mcp.app.message-drafted'))
    return {}
  }

  const onMcpAppModelContext = (req: McpAppModelContextUpdateRequest) => {
    const excerpt = formatMcpAppModelContextExcerpt(req.payload)
    const outcome = input.replaceAppContextChip({
      originSummary: buildMcpAppContextOrigin(req.serverName, req.toolName),
      roleLabel: `${input.t('mcp.app.badge')} · ${req.title ?? req.toolName}`,
      ...(excerpt ? { excerpt } : {}),
      ...(req.turnId ? { turnId: req.turnId } : {}),
    })
    if (outcome.ok) {
      input.onFeedback(input.t(outcome.cleared ? 'mcp.app.context-cleared' : 'mcp.app.context-attached'))
    }
  }

  return { onMcpAppMessage, onMcpAppModelContext }
}
