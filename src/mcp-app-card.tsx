import type { CordisXTaskContentItem } from 'cordisx/contracts'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'cordisx/react'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import {
  formatMcpAppRawOutput,
  type McpAppModelContextUpdateRequest,
  type McpAppUiMessageRequest,
} from './mcp-app-composer.js'
import { createMcpAppHostBridge } from './mcp-app-protocol.js'
import {
  buildSandboxedMcpAppSrcDoc,
  collectCordisXHostStyleVariables,
  detectCordisXTheme,
  observeCordisXTheme,
} from './mcp-app-theme.js'
import {
  type CordisXPlatformMcpApps,
  type DetectedMcpToolCall,
  MCP_APP_DEFAULT_HEIGHT_PX,
  MCP_APP_MAX_HEIGHT_PX,
  MCP_APP_MIN_HEIGHT_PX,
  type McpAppHostBridge,
  type McpAppResolvedToolUi,
} from './mcp-app-types.js'
import './mcp-app-card.css'

/** Strict iframe sandbox policy: NEVER grant `allow-same-origin`. */
export const MCP_APP_IFRAME_SANDBOX = 'allow-scripts allow-forms' as const

function clampCardHeight(height: number): number {
  if (!Number.isFinite(height)) return MCP_APP_DEFAULT_HEIGHT_PX
  return Math.round(Math.min(MCP_APP_MAX_HEIGHT_PX, Math.max(MCP_APP_MIN_HEIGHT_PX, height)))
}

function resolveUserLocale(t: Copy): string {
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language
  return t('mcp.app.badge') === 'MCP 应用' ? 'zh-CN' : 'en-US'
}

function resolveUserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
  } catch {
    return undefined
  }
}

function McpAppGlyph() {
  return (
    <svg className='cx-mcp-app-icon-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2' y='2' width='5' height='5' rx='1.2' stroke='currentColor' strokeWidth='1.4' />
      <rect x='9' y='2' width='5' height='5' rx='1.2' stroke='currentColor' strokeWidth='1.4' />
      <rect x='2' y='9' width='5' height='5' rx='1.2' stroke='currentColor' strokeWidth='1.4' />
      <path d='M9.5 11.5h4M11.5 9.5v4' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round' />
    </svg>
  )
}

function WideToggleIcon({ wide }: { readonly wide: boolean }) {
  return wide
    ? (
      <svg className='cx-mcp-app-ctrl-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M6 2.75V6H2.75M10 2.75V6h3.25M6 13.25V10H2.75M10 13.25V10h3.25'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
    : (
      <svg className='cx-mcp-app-ctrl-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='M2.75 6V2.75H6M13.25 6V2.75H10M2.75 10v3.25H6M13.25 10v3.25H10'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
}

function ReloadIcon() {
  return (
    <svg className='cx-mcp-app-ctrl-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M13.25 8a5.25 5.25 0 1 1-1.36-3.52M13.25 2.75v2.5h-2.5'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function RawOutputIcon() {
  return (
    <svg className='cx-mcp-app-ctrl-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M5.5 4.25L2.25 8 5.5 11.75M10.5 4.25L13.75 8l-3.25 3.75M8.75 3.5l-1.5 9'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function CollapseChevronIcon({ collapsed }: { readonly collapsed: boolean }) {
  return (
    <svg className='cx-mcp-app-ctrl-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d={collapsed ? 'M6 4.25L9.75 8 6 11.75' : 'M4.25 6L8 9.75 11.75 6'}
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export interface McpAppCardProps {
  readonly t: Copy
  readonly item: CordisXTaskContentItem
  readonly detected: DetectedMcpToolCall
  /** Pre-resolved SEP-1865 tool UI payload from Host; if omitted, resolves lazily via `mcpApps`. */
  readonly resolved?: McpAppResolvedToolUi
  readonly mcpApps?: CordisXPlatformMcpApps
  readonly turnId?: string
  readonly highlighted?: boolean
  /** Rendered seamlessly when `mcpApps` is unavailable or `resolveToolUi` returns `{ supported: false }`. */
  readonly fallback?: ReactNode
  readonly onSendMessage?: (
    req: McpAppUiMessageRequest,
  ) => Promise<{ readonly isError?: boolean; readonly _meta?: Readonly<Record<string, unknown>> } | void> | void
  readonly onUpdateModelContext?: (req: McpAppModelContextUpdateRequest) => Promise<void> | void
  readonly onOpenLink?: (url: string) => void
}

/**
 * Sandboxed SEP-1865 MCP App card rendered inline in Web Chat turns.
 *
 * Security & UX guarantees:
 * - Strictly `sandbox="allow-scripts allow-forms"` (NEVER `allow-same-origin`).
 * - Prepends Host-supplied strict `<meta http-equiv="Content-Security-Policy">` into `srcdoc`.
 * - Wires `@mcp-apps-bridge`'s `createMcpAppHostBridge` directly to `iframe.contentWindow`.
 * - Respects `prefersBorder`, dynamic auto-height (`80px..1200px`), live Dark/Light theme sync,
 *   and progressive fallback to standard tool activity with zero error noise.
 */
export function McpAppCard({
  t,
  item,
  detected,
  resolved: initialResolved,
  mcpApps,
  turnId,
  highlighted = false,
  fallback = null,
  onSendMessage,
  onUpdateModelContext,
  onOpenLink,
}: McpAppCardProps) {
  const [resolvedUi, setResolvedUi] = useState<McpAppResolvedToolUi | undefined>(initialResolved)
  const [unsupported, setUnsupported] = useState(false)
  const [reloadSeq, setReloadSeq] = useState(0)
  const [heightPx, setHeightPx] = useState<number>(MCP_APP_DEFAULT_HEIGHT_PX)
  const [wide, setWide] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [showRaw, setShowRaw] = useState(false)
  const [initialized, setInitialized] = useState(false)

  const cardRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const bridgeRef = useRef<McpAppHostBridge | undefined>(undefined)

  const onSendMessageRef = useRef(onSendMessage)
  onSendMessageRef.current = onSendMessage
  const onUpdateModelContextRef = useRef(onUpdateModelContext)
  onUpdateModelContextRef.current = onUpdateModelContext
  const onOpenLinkRef = useRef(onOpenLink)
  onOpenLinkRef.current = onOpenLink
  const mcpAppsRef = useRef(mcpApps)
  mcpAppsRef.current = mcpApps
  const detectedRef = useRef(detected)
  detectedRef.current = detected

  useEffect(() => {
    if (initialResolved) {
      setResolvedUi(initialResolved)
      setUnsupported(false)
    }
  }, [initialResolved])

  // Lazy resolution when mounted standalone without pre-resolved payload (or on explicit Reload).
  useEffect(() => {
    if (initialResolved && reloadSeq === 0) return
    if (!mcpApps) {
      if (!initialResolved) setUnsupported(true)
      return
    }
    let active = true
    void mcpApps.resolveToolUi({
      ...(detected.serverName ? { serverName: detected.serverName } : {}),
      toolName: detected.toolName,
      ...(detected.resourceUri ? { resourceUri: detected.resourceUri } : {}),
    }).then(
      outcome => {
        if (!active) return
        if (outcome.supported) {
          setResolvedUi(outcome)
          setUnsupported(false)
        } else if (!initialResolved) {
          setResolvedUi(undefined)
          setUnsupported(true)
        }
      },
      () => {
        if (!active) return
        if (!initialResolved) {
          setResolvedUi(undefined)
          setUnsupported(true)
        }
      },
    )
    return () => {
      active = false
    }
  }, [mcpApps, detected.serverName, detected.toolName, detected.resourceUri, initialResolved, reloadSeq])

  const appTitle = resolvedUi?.title ?? detected.title ?? resolvedUi?.toolName ?? detected.toolName
  const serverName = resolvedUi?.serverName ?? detected.serverName ?? ''
  const toolName = resolvedUi?.toolName ?? detected.toolName
  const srcDoc = useMemo(
    () => (resolvedUi ? buildSandboxedMcpAppSrcDoc(resolvedUi.html, resolvedUi.cspHeader) : undefined),
    [resolvedUi],
  )

  // Mount & dispose SEP-1865 JSON-RPC host bridge bound strictly to `iframe.contentWindow`.
  // `useLayoutEffect` ensures the `message` listener is attached before async `srcdoc` scripts run.
  useLayoutEffect(() => {
    if (!resolvedUi || collapsed) {
      bridgeRef.current?.dispose()
      bridgeRef.current = undefined
      return
    }
    setInitialized(false)
    const initialTheme = detectCordisXTheme(cardRef.current)
    const initialVars = collectCordisXHostStyleVariables(cardRef.current, initialTheme)
    const timeZone = resolveUserTimeZone()

    const bridge = createMcpAppHostBridge({
      serverName: resolvedUi.serverName,
      toolName: resolvedUi.toolName,
      getTargetWindow: () => iframeRef.current?.contentWindow,
      initialHostContext: {
        theme: initialTheme,
        locale: resolveUserLocale(t),
        ...(timeZone ? { timeZone } : {}),
        platform: 'web',
        displayMode: wide ? 'fullscreen' : 'inline',
        availableDisplayModes: ['inline', 'fullscreen'],
        containerDimensions: { maxHeight: MCP_APP_MAX_HEIGHT_PX },
        styles: { variables: initialVars },
      },
      toolInput: detectedRef.current.toolInput,
      ...(detectedRef.current.toolResult ? { toolResult: detectedRef.current.toolResult } : {}),
      ...(mcpAppsRef.current
        ? {
          callTool: input => {
            const client = mcpAppsRef.current
            if (!client) return Promise.resolve({ ok: false as const, error: 'MCP Apps host unavailable' })
            return client.callTool(input)
          },
        }
        : {}),
      ...(onSendMessageRef.current
        ? {
          onMessage: payload =>
            onSendMessageRef.current?.({
              serverName: resolvedUi.serverName,
              toolName: resolvedUi.toolName,
              title: appTitle,
              payload,
            }),
        }
        : {}),
      ...(onUpdateModelContextRef.current
        ? {
          onUpdateModelContext: payload =>
            onUpdateModelContextRef.current?.({
              serverName: resolvedUi.serverName,
              toolName: resolvedUi.toolName,
              title: appTitle,
              ...(turnId ? { turnId } : {}),
              payload,
            }),
        }
        : {}),
      onSizeChange: size => {
        setHeightPx(clampCardHeight(size.height))
      },
      onOpenLink: ({ url }) => {
        if (onOpenLinkRef.current) {
          onOpenLinkRef.current(url)
        } else if (typeof window !== 'undefined') {
          window.open(url, '_blank', 'noopener,noreferrer')
        }
      },
      onRequestDisplayMode: mode => {
        setWide(mode === 'fullscreen')
        return mode
      },
      onInitialized: () => {
        setInitialized(true)
      },
    })

    bridgeRef.current = bridge

    const stopThemeObserver = observeCordisXTheme(cardRef.current, nextTheme => {
      bridge.setTheme(nextTheme, {
        variables: collectCordisXHostStyleVariables(cardRef.current, nextTheme),
      })
    })

    return () => {
      stopThemeObserver()
      bridge.dispose()
      if (bridgeRef.current === bridge) bridgeRef.current = undefined
    }
  }, [resolvedUi?.serverName, resolvedUi?.toolName, resolvedUi?.resourceUri, srcDoc, reloadSeq, collapsed])

  // Sync displayMode toggle into live app without reloading the frame.
  useEffect(() => {
    bridgeRef.current?.setDisplayMode(wide ? 'fullscreen' : 'inline', {
      maxHeight: MCP_APP_MAX_HEIGHT_PX,
    })
  }, [wide])

  // Push streaming toolInput / toolResult updates to an already-mounted live app.
  const toolInputJson = useMemo(() => {
    try {
      return JSON.stringify(detected.toolInput)
    } catch {
      return ''
    }
  }, [detected.toolInput])
  const toolResultJson = useMemo(() => {
    if (!detected.toolResult) return ''
    try {
      return JSON.stringify(detected.toolResult)
    } catch {
      return ''
    }
  }, [detected.toolResult])

  useEffect(() => {
    if (!bridgeRef.current || !toolInputJson) return
    bridgeRef.current.sendToolInput(detected.toolInput)
  }, [toolInputJson])

  useEffect(() => {
    if (!bridgeRef.current || !detected.toolResult) return
    bridgeRef.current.sendToolResult(detected.toolResult)
  }, [toolResultJson])

  if (unsupported || !resolvedUi || !srcDoc) {
    return <>{fallback}</>
  }

  const rawOutput = formatMcpAppRawOutput(item.text, detected)
  const wideLabel = wide ? t('mcp.app.restore-inline') : t('mcp.app.expand-wide')
  const rawLabel = showRaw ? t('mcp.app.raw-hide') : t('mcp.app.raw-show')
  const collapseLabel = collapsed ? t('mcp.app.expand') : t('mcp.app.collapse')

  return (
    <div
      ref={cardRef}
      className='cx-mcp-app-card'
      role='region'
      aria-label={`${t('mcp.app.region')} · ${appTitle}`}
      data-mcp-app='true'
      data-step-id={item.id}
      data-server-name={serverName}
      data-tool-name={toolName}
      data-prefers-border={resolvedUi.prefersBorder ? 'true' : 'false'}
      data-wide={wide ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      data-initialized={initialized ? 'true' : 'false'}
      data-highlighted={highlighted ? 'true' : undefined}
    >
      <header className='cx-mcp-app-header'>
        <div className='cx-mcp-app-identity'>
          <span className='cx-mcp-app-icon' title={t('mcp.app.badge')}>
            <McpAppGlyph />
          </span>
          <span className='cx-mcp-app-title' title={appTitle}>{appTitle}</span>
          {serverName && (
            <span className='cx-mcp-app-server-badge' title={serverName}>
              {serverName}
            </span>
          )}
        </div>
        <div className='cx-mcp-app-controls'>
          <button
            type='button'
            className='cx-mcp-app-ctrl-btn'
            data-mcp-action='wide'
            aria-label={wideLabel}
            aria-pressed={wide}
            title={wideLabel}
            onClick={() => setWide(current => !current)}
          >
            <WideToggleIcon wide={wide} />
          </button>
          <button
            type='button'
            className='cx-mcp-app-ctrl-btn'
            data-mcp-action='reload'
            aria-label={t('mcp.app.reload')}
            title={t('mcp.app.reload')}
            onClick={() => {
              setCollapsed(false)
              setInitialized(false)
              setReloadSeq(n => n + 1)
            }}
          >
            <ReloadIcon />
          </button>
          <button
            type='button'
            className='cx-mcp-app-ctrl-btn'
            data-mcp-action='raw'
            aria-label={rawLabel}
            aria-pressed={showRaw}
            title={rawLabel}
            onClick={() => setShowRaw(current => !current)}
          >
            <RawOutputIcon />
          </button>
          <button
            type='button'
            className='cx-mcp-app-ctrl-btn'
            data-mcp-action='collapse'
            aria-label={collapseLabel}
            aria-expanded={!collapsed}
            title={collapseLabel}
            onClick={() => setCollapsed(current => !current)}
          >
            <CollapseChevronIcon collapsed={collapsed} />
          </button>
        </div>
      </header>

      {!collapsed && (
        <div className='cx-mcp-app-stage'>
          {!initialized && (
            <HostLoadingState
              variant='inline'
              size='sm'
              label={t('mcp.app.loading')}
              className='cx-mcp-app-loading'
              fallback={
                <div className='cx-mcp-app-loading' role='status'>
                  <span className='cx-mcp-app-loading-dot' aria-hidden='true' />
                  <span>{t('mcp.app.loading')}</span>
                </div>
              }
            />
          )}
          <iframe
            key={reloadSeq}
            ref={iframeRef}
            className='cx-mcp-app-iframe'
            sandbox={MCP_APP_IFRAME_SANDBOX}
            srcDoc={srcDoc}
            title={appTitle}
            style={{ height: `${heightPx}px` }}
          />
        </div>
      )}

      {showRaw && (
        <div className='cx-mcp-app-raw-drawer' data-mcp-raw='true'>
          {rawOutput
            ? <pre className='cx-chat-original cx-mcp-app-raw-pre'>{rawOutput}</pre>
            : <p className='cx-mcp-app-raw-empty'>{t('mcp.app.raw-empty')}</p>}
        </div>
      )}
    </div>
  )
}
