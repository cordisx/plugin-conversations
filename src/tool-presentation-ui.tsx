import {
  Component,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'cordisx/react'
import { Icon, MarkdownViewer } from 'cordisx/ui'
import type { Copy } from './locales.js'
import { prepareSafeMessageMarkdown } from './message-markdown.js'
import {
  BatchSendBody,
  formatSingleTargetLabel,
  resolveBatchModel,
  resolveContentTypePlaceholder,
  resolveEffectiveSentAtIso,
  ToolTimestamp,
} from './tool-presentation-batch-ui.js'
import {
  formatToolPresentationTarget,
  normalizeToolPresentation,
  type ToolPresentationBlock,
  type ToolPresentationStatus,
  type ToolPresentationV1,
} from './tool-presentation.js'
import {
  type ConversationsToolRenderersService,
  getDefaultToolRendererRegistry,
  type ResolvedToolRendererMatch,
  type ToolRenderContext,
  type ToolRendererPlacement,
  type ToolRendererProps,
} from './tool-renderers.js'
import './tool-presentation.css'

const FEISHU_ADAPTERS = new Set(['feishu', 'lark'])

function isFeishuOrLark(adapterId?: string): boolean {
  const lower = adapterId?.trim().toLowerCase()
  return Boolean(lower && FEISHU_ADAPTERS.has(lower))
}

const FEISHU_OFFICIAL_PATHS = [
  {
    fill: '#00D6B9',
    d: 'M8.5611 8.26287L8.59322 8.23075C8.6141 8.20988 8.63658 8.18739 8.65906 8.16652L8.70402 8.12316L8.8373 7.99148L9.02037 7.81324L9.17613 7.65908L9.32226 7.51456L9.47481 7.36361L9.61452 7.22551L9.81043 7.03281C9.84737 6.99588 9.8859 6.96055 9.92444 6.92522C9.9951 6.86099 10.069 6.79836 10.1428 6.73734C10.2119 6.68274 10.2825 6.62975 10.3548 6.57836C10.456 6.5061 10.5603 6.44026 10.6663 6.37603C10.7707 6.31501 10.8783 6.2572 10.9875 6.2026C11.0903 6.15282 11.1963 6.10625 11.3038 6.0645C11.3633 6.04041 11.4243 6.01954 11.4853 5.99866C11.5158 5.98903 11.5463 5.97779 11.5784 5.96815C11.3071 4.90028 10.8109 3.90468 10.122 3.04556C9.98868 2.88016 9.78634 2.78381 9.57438 2.78381H3.94598C3.88817 2.78381 3.84 2.83038 3.84 2.8898C3.84 2.92352 3.85605 2.95403 3.88335 2.97491C5.80391 4.38321 7.39689 6.19297 8.54826 8.27732L8.5611 8.26287Z',
  },
  {
    fill: '#3370FF',
    d: 'M6.32424 13.2168C9.23077 13.2168 11.7631 11.6126 13.0831 9.24238C13.1297 9.15887 13.1747 9.07537 13.218 8.99026C13.1522 9.11712 13.0783 9.23917 12.9964 9.35478C12.9675 9.39493 12.9386 9.43508 12.9081 9.47522C12.8696 9.525 12.831 9.57157 12.7909 9.61814C12.7588 9.65507 12.7266 9.6904 12.6929 9.72573C12.6255 9.79638 12.5548 9.86383 12.4809 9.92646C12.4392 9.96178 12.3991 9.99551 12.3557 10.0276C12.3059 10.0662 12.2545 10.1031 12.2031 10.1368C12.171 10.1593 12.1373 10.1802 12.1036 10.2011C12.0699 10.2219 12.0345 10.2428 11.9976 10.2637C11.9253 10.3038 11.8499 10.3424 11.7744 10.3761C11.7085 10.405 11.6411 10.4323 11.5737 10.458C11.4998 10.4853 11.4259 10.5094 11.3488 10.5302C11.2348 10.5624 11.1208 10.5864 11.0036 10.6041C10.9201 10.617 10.8334 10.6266 10.7483 10.633C10.6583 10.6394 10.5668 10.641 10.4753 10.641C10.3741 10.6394 10.2729 10.633 10.1702 10.6218C10.0947 10.6137 10.0192 10.6025 9.94375 10.5897C9.87791 10.5784 9.81208 10.564 9.74624 10.5479C9.71091 10.5399 9.67719 10.5302 9.64186 10.5206C9.54551 10.4949 9.44916 10.4676 9.35281 10.4403C9.30464 10.4259 9.25646 10.413 9.20989 10.3986C9.13763 10.3777 9.06698 10.3552 8.99632 10.3327C8.93851 10.3151 8.8807 10.2958 8.82289 10.2765C8.76829 10.2589 8.71209 10.2412 8.65749 10.2219L8.54508 10.1834C8.50012 10.1673 8.45355 10.1513 8.40859 10.1352L8.31224 10.0999C8.24801 10.0774 8.18378 10.0533 8.12115 10.0292C8.08421 10.0148 8.04728 10.0019 8.01035 9.98748C7.96057 9.96821 7.91239 9.94894 7.86261 9.92967C7.81123 9.90879 7.75823 9.88792 7.70685 9.86704L7.60568 9.82529L7.48043 9.7739L7.38408 9.73376L7.28452 9.6904L7.1978 9.65186L7.11912 9.61653L7.03883 9.5796L6.95693 9.54106L6.85255 9.49288L6.74336 9.4415C6.70482 9.42223 6.66628 9.40456 6.62774 9.38529L6.52978 9.33712C4.80192 8.4748 3.24267 7.31218 1.92269 5.90227C1.88254 5.86052 1.8167 5.85731 1.77335 5.89746C1.75247 5.91673 1.73962 5.94563 1.73962 5.97454L1.74284 10.9413V11.3444C1.74284 11.5788 1.85845 11.7972 2.05276 11.9273C3.31654 12.772 4.80353 13.22 6.32424 13.2168Z',
  },
  {
    fill: '#133C9A',
    d: 'M14.8656 6.21539C13.8844 5.73525 12.7619 5.63248 11.7101 5.92795C11.6652 5.94079 11.6218 5.95364 11.5784 5.96649C11.5479 5.97612 11.5174 5.98576 11.4853 5.997C11.4243 6.01787 11.3633 6.04036 11.3039 6.06284C11.1963 6.10459 11.0919 6.15116 10.9875 6.20094C10.8783 6.25393 10.7707 6.31174 10.6663 6.37276C10.5588 6.43539 10.456 6.50283 10.3548 6.57509C10.2825 6.62648 10.2119 6.67947 10.1428 6.73407C10.0674 6.79509 9.99511 6.85611 9.92445 6.92195C9.88591 6.95728 9.84898 6.99261 9.81044 7.02954L9.61453 7.22224L9.47482 7.36034L9.32227 7.51129L9.17614 7.65581L9.02038 7.80997L8.83892 7.98982L8.70564 8.1215L8.66067 8.16485C8.6398 8.18573 8.61732 8.20821 8.59483 8.22909L8.56272 8.2612L8.51294 8.30777C8.49367 8.32544 8.476 8.34149 8.45673 8.35916C7.97338 8.80397 7.43383 9.18455 6.85413 9.49447L6.9585 9.54265L7.0404 9.58119L7.12069 9.61812L7.19938 9.65345L7.28609 9.69199L7.38565 9.73534L7.482 9.77549L7.60725 9.82688L7.70842 9.86863C7.75981 9.8895 7.8128 9.91038 7.86419 9.93125C7.91236 9.95052 7.96214 9.9698 8.01192 9.98907C8.04886 10.0035 8.08579 10.0164 8.12272 10.0308C8.18696 10.0549 8.25119 10.0774 8.31382 10.1015L8.41016 10.1368C8.45513 10.1529 8.50009 10.1689 8.54666 10.185L8.65907 10.2235C8.71366 10.2412 8.76826 10.2604 8.82447 10.2781C8.88228 10.2974 8.94008 10.315 8.99789 10.3343C9.06855 10.3568 9.14081 10.3777 9.21147 10.4002C9.25964 10.4146 9.30782 10.4291 9.35439 10.4419C9.45073 10.4692 9.54708 10.4965 9.64343 10.5222C9.67876 10.5318 9.71248 10.5399 9.74781 10.5495C9.81365 10.5656 9.87949 10.5784 9.94533 10.5912C10.0208 10.6041 10.0963 10.6153 10.1717 10.6234C10.2745 10.6346 10.3757 10.641 10.4769 10.6426C10.5684 10.6442 10.6599 10.641 10.7498 10.6346C10.8366 10.6282 10.9217 10.6185 11.0052 10.6057C11.1208 10.588 11.2364 10.5623 11.3504 10.5318C11.4259 10.511 11.5014 10.4869 11.5752 10.4596C11.6427 10.4355 11.7101 10.4082 11.776 10.3777C11.8514 10.344 11.9269 10.3054 11.9992 10.2653C12.0345 10.246 12.0698 10.2251 12.1052 10.2026C12.1405 10.1818 12.1726 10.1593 12.2047 10.1384C12.2561 10.1031 12.3075 10.0677 12.3573 10.0292C12.4006 9.99709 12.4424 9.96337 12.4825 9.92804C12.5548 9.86542 12.6254 9.79797 12.6929 9.72732C12.7266 9.69199 12.7587 9.65666 12.7908 9.61973C12.831 9.57316 12.8711 9.52498 12.9081 9.47681C12.9386 9.43827 12.9675 9.39812 12.9964 9.35637C13.0767 9.24075 13.1505 9.12032 13.2164 8.99506L13.2919 8.84572L13.9631 7.50807L13.9711 7.49202C14.1927 7.01348 14.4946 6.58312 14.8656 6.21539Z',
  },
] as const

/** Genuine official Feishu / Lark vector brand mark (open.feishu.cn). */
export function ToolChannelBrandIcon({
  adapterId,
  compact = false,
}: {
  readonly adapterId?: string
  readonly compact?: boolean
}) {
  if (isFeishuOrLark(adapterId)) {
    return (
      <svg
        className={compact ? 'cx-tool-brand-svg cx-tool-brand-svg-compact' : 'cx-tool-brand-svg'}
        viewBox='0 0 16 16'
        fill='none'
        aria-hidden='true'
      >
        {FEISHU_OFFICIAL_PATHS.map((entry, idx) => <path key={idx} d={entry.d} fill={entry.fill} />)}
      </svg>
    )
  }
  return (
    <Icon
      name='host:chat'
      className={compact ? 'cx-tool-glyph-icon cx-tool-glyph-icon-compact' : 'cx-tool-glyph-icon'}
      aria-hidden='true'
    />
  )
}

/** Subscribe reactively to the active `conversationsToolRenderers` registry and return its monotonic revision. */
export function useToolRenderersState(
  override?: ConversationsToolRenderersService,
): {
  readonly registry: ConversationsToolRenderersService
  readonly revision: number
} {
  const registry = override ?? getDefaultToolRendererRegistry()
  const revisionRef = useMemo(() => ({ value: 0 }), [registry])
  const revision = useSyncExternalStore(
    listener =>
      registry.subscribe(() => {
        revisionRef.value += 1
        listener()
      }),
    () => revisionRef.value,
    () => revisionRef.value,
  )
  return { registry, revision }
}

/** Subscribe reactively to the active `conversationsToolRenderers` registry. */
export function useToolRenderersRegistry(
  override?: ConversationsToolRenderersService,
): ConversationsToolRenderersService {
  return useToolRenderersState(override).registry
}

export function ToolPresentationIcon({
  icon,
  adapterId,
}: {
  readonly icon?: string
  readonly adapterId?: string
}) {
  if (adapterId && isFeishuOrLark(adapterId)) {
    return <ToolChannelBrandIcon adapterId={adapterId} />
  }
  if (icon && isFeishuOrLark(icon)) {
    return <ToolChannelBrandIcon adapterId={icon} />
  }
  if (icon && (icon.startsWith('host:') || /^[a-z0-9-]+$/iu.test(icon))) {
    return <Icon name={icon as never} className='cx-tool-glyph-icon' aria-hidden='true' />
  }
  if (adapterId) {
    return <Icon name='host:chat' className='cx-tool-glyph-icon' aria-hidden='true' />
  }
  return (
    <svg className='cx-tool-brand-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5L6.5 8L3 11.5M8 11.5H13'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function resolveLocale(t: Copy): 'zh-CN' | 'en' {
  return t('activity.run.completed') === '已完成' ? 'zh-CN' : 'en'
}

function readDocumentTheme(): 'dark' | 'light' {
  if (typeof document === 'undefined') return 'dark'
  const attr = document.documentElement.dataset.theme
    ?? document.documentElement.getAttribute('data-color-scheme')
    ?? ''
  return attr.toLowerCase() === 'light' ? 'light' : 'dark'
}

function useActiveTheme(): 'dark' | 'light' {
  const [theme, setTheme] = useState<'dark' | 'light'>(readDocumentTheme)

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
    const sync = () => setTheme(readDocumentTheme())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-color-scheme'],
    })
    return () => observer.disconnect()
  }, [])

  return theme
}

function resolveEffectiveStatus(
  presentation: ToolPresentationV1,
  ctx: ToolRenderContext,
): ToolPresentationStatus | undefined {
  if (presentation.status) return presentation.status
  if (ctx.state === 'in-progress') return presentation.type?.startsWith('channel.') ? 'sending' : 'running'
  if (ctx.state === 'failed') return 'failed'
  if (ctx.state === 'declined') return 'declined'
  if (ctx.state === 'completed') return presentation.type?.startsWith('channel.') ? 'sent' : 'completed'
  return undefined
}

function formatStatusLabel(status: ToolPresentationStatus | undefined, customLabel: string | undefined, t: Copy) {
  if (customLabel) return customLabel
  if (!status) return undefined
  switch (status) {
    case 'sending':
      return t('tool.presentation.status.sending')
    case 'running':
      return t('tool.presentation.status.running')
    case 'pending':
      return t('tool.presentation.status.pending')
    case 'queued':
      return t('tool.presentation.status.queued')
    case 'sent':
      return t('tool.presentation.status.sent')
    case 'delivered':
      return t('tool.presentation.status.delivered')
    case 'partial':
      return t('tool.presentation.status.partial')
    case 'completed':
      return t('tool.presentation.status.completed')
    case 'failed':
      return t('tool.presentation.status.failed')
    case 'declined':
      return t('tool.presentation.status.declined')
  }
}

function statusTone(status: ToolPresentationStatus | undefined): 'live' | 'ok' | 'warn' | 'error' | 'neutral' {
  if (status === 'sending' || status === 'running' || status === 'pending') return 'live'
  if (status === 'sent' || status === 'delivered' || status === 'completed') return 'ok'
  if (status === 'queued' || status === 'partial') return 'warn'
  if (status === 'failed' || status === 'declined') return 'error'
  return 'neutral'
}

function resolveChannelPlatformLabel(presentation: ToolPresentationV1, t: Copy): string | undefined {
  const rawPlatform = presentation.channel?.platform?.trim()
  const lowerPlatform = rawPlatform?.toLowerCase()
  const lowerAdapter = presentation.channel?.adapterId?.trim().toLowerCase()
  if (lowerPlatform === 'feishu' || (!rawPlatform && lowerAdapter === 'feishu')) {
    return t('tool.presentation.channel.feishu')
  }
  if (lowerPlatform === 'lark' || (!rawPlatform && lowerAdapter === 'lark')) {
    return t('tool.presentation.channel.lark')
  }
  if (rawPlatform) return rawPlatform
  return presentation.channel?.adapterId ?? presentation.badge
}

function resolveDefaultActionLabel(presentation: ToolPresentationV1, t: Copy): string | undefined {
  if (presentation.title) return presentation.title
  switch (presentation.type) {
    case 'channel.send':
      return t('tool.presentation.channel.send')
    case 'channel.send-many':
      return t('tool.presentation.channel.send-many')
    case 'channel.ask':
      return t('tool.presentation.channel.ask')
    case 'channel.reaction':
      return t('tool.presentation.channel.reaction')
    case 'channel.memory':
      return t('tool.presentation.channel.memory')
    default:
      return undefined
  }
}

function formatMetaValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(item => String(item)).join(', ')
  return ''
}

function ToolTooltipButton({
  label,
  expanded,
  onClick,
}: {
  readonly label: string
  readonly expanded: boolean
  readonly onClick: () => void
}) {
  const rawId = useId()
  const tooltipId = `cx-tool-tip-${rawId.replaceAll(':', '')}`
  return (
    <span className='cx-tool-tip-wrap'>
      <button
        type='button'
        className='cx-tool-raw-toggle'
        data-tool-raw-toggle='true'
        aria-label={label}
        aria-describedby={tooltipId}
        aria-expanded={expanded}
        onClick={event => {
          event.stopPropagation()
          onClick()
        }}
      >
        <Icon name='host:info' className='cx-tool-raw-toggle-icon' aria-hidden='true' />
      </button>
      <span id={tooltipId} role='tooltip' className='cx-tool-tooltip'>
        {label}
      </span>
    </span>
  )
}

function PresentationMarkdown({ text }: { readonly text: string }) {
  const prepared = useMemo(() => prepareSafeMessageMarkdown(text, { streaming: false }), [text])
  if (!prepared.renderAsMarkdown) {
    return <p className='cx-tool-plain-text'>{text}</p>
  }
  return (
    <div className='cx-tool-markdown'>
      <MarkdownViewer source={prepared.source} />
    </div>
  )
}

function PresentationBlocks({ blocks }: { readonly blocks: readonly ToolPresentationBlock[] }) {
  return (
    <div className='cx-tool-blocks'>
      {blocks.map((block, index) => {
        if (block.kind === 'markdown') {
          return <PresentationMarkdown key={`md-${index}`} text={block.text} />
        }
        if (block.kind === 'text') {
          return <p key={`txt-${index}`} className='cx-tool-plain-text'>{block.text}</p>
        }
        if (block.kind === 'code') {
          return (
            <div key={`code-${index}`} className='cx-tool-block-code-wrap'>
              {(block.label || block.language) && (
                <div className='cx-tool-block-code-head'>
                  <span>{block.label ?? block.language}</span>
                </div>
              )}
              <pre className='cx-tool-block-code'>
                <code>{block.code}</code>
              </pre>
            </div>
          )
        }
        if (block.kind === 'kv') {
          return (
            <dl key={`kv-${index}`} className='cx-tool-kv-grid'>
              {block.entries.map((entry, kvIdx) => (
                <div key={`kv-${index}-${kvIdx}`} className='cx-tool-kv-row'>
                  <dt className='cx-tool-kv-key'>{entry.key}</dt>
                  <dd className={entry.mono ? 'cx-tool-kv-val cx-tool-kv-mono' : 'cx-tool-kv-val'}>
                    {entry.value}
                  </dd>
                </div>
              ))}
            </dl>
          )
        }
        if (block.kind === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul'
          return (
            <ListTag key={`list-${index}`} className='cx-tool-block-list'>
              {block.items.map((item, itemIdx) => <li key={`li-${index}-${itemIdx}`}>{item}</li>)}
            </ListTag>
          )
        }
        return (
          <div key={`notice-${index}`} className='cx-tool-block-notice' data-tone={block.tone ?? 'neutral'}>
            {block.text}
          </div>
        )
      })}
    </div>
  )
}

function MetaStrip({ meta }: { readonly meta: Readonly<Record<string, unknown>> }) {
  const entries = Object.entries(meta)
    .map(([key, value]) => [key, formatMetaValue(value)] as const)
    .filter(([, value]) => value.length > 0)
  if (entries.length === 0) return null
  return (
    <dl className='cx-tool-meta-strip'>
      {entries.map(([key, value]) => (
        <div key={key} className='cx-tool-meta-chip'>
          <dt className='cx-tool-meta-key'>{key}</dt>
          <dd className='cx-tool-meta-val'>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function StatusPill({
  status,
  label,
}: {
  readonly status: ToolPresentationStatus | undefined
  readonly label: string | undefined
}) {
  if (!label) return null
  const tone = statusTone(status)
  return (
    <span className='cx-tool-status-badge' data-status={status} data-tone={tone}>
      <span className='cx-tool-status-dot' aria-hidden='true' />
      <span>{label}</span>
    </span>
  )
}

/** Built-in declarative renderer for `cordisx.tool-presentation/v1` across all 3 placements. */
export function DeclarativeToolPresentation({
  data,
  context,
  placement,
  t,
  highlighted,
  renderRawToolCall,
  onOpenContextMenu,
}: ToolRendererProps<ToolPresentationV1>) {
  const [rawOpen, setRawOpen] = useState(false)
  const presentation = normalizeToolPresentation(data, { allowImplicitContract: true }) ?? data
  const baseStatus = resolveEffectiveStatus(presentation, context)
  const batchModel = resolveBatchModel(presentation, baseStatus, t)
  const effectiveStatus = batchModel ? batchModel.effectiveStatus : baseStatus
  const statusText = batchModel
    ? batchModel.statusLabel
    : formatStatusLabel(effectiveStatus, presentation.statusLabel, t)
  const sentAtIso = resolveEffectiveSentAtIso(presentation, context)
  const channelLabel = resolveChannelPlatformLabel(presentation, t)
  const accountLabel = presentation.channel?.accountLabel
      && presentation.channel.accountLabel !== channelLabel
    ? presentation.channel.accountLabel
    : undefined
  const actionLabel = resolveDefaultActionLabel(presentation, t)
  const rawToggleLabel = rawOpen ? t('tool.presentation.raw.hide') : t('tool.presentation.raw.show')

  if (placement === 'promoted-message') {
    const isBatch = Boolean(batchModel)
    const isAsk = presentation.type === 'channel.ask'
    const singleTarget = isBatch ? {} : formatSingleTargetLabel(presentation.target, t)
    const targetLabel = singleTarget.label
    const replyModeLabel = singleTarget.replyModeLabel
    const contentPlaceholder = !presentation.body && !isBatch
      ? resolveContentTypePlaceholder(presentation, t)
      : undefined

    const headingPrimary = channelLabel ?? actionLabel ?? context.toolName ?? t('tool.presentation.fallback.title')
    const showActionCue = Boolean(
      (isBatch || isAsk || (!channelLabel && actionLabel))
        && actionLabel
        && actionLabel !== headingPrimary,
    )
    const batchTargetCount = batchModel?.summary.totalCount
    const ariaHeading = isBatch
      ? `${headingPrimary} · ${t('tool.presentation.channel.send-many')}${
        batchTargetCount ? ` (${batchTargetCount} ${t('tool.presentation.channel.targets')})` : ''
      }`
      : (targetLabel ? `${headingPrimary} → ${targetLabel}` : headingPrimary)

    const hasMainBody = Boolean(
      batchModel
        || presentation.body
        || contentPlaceholder
        || (presentation.options && presentation.options.length > 0)
        || (presentation.blocks && presentation.blocks.length > 0)
        || presentation.summary,
    )

    return (
      <article
        className='cx-tool-promoted-message'
        data-tool-presentation='promoted-message'
        data-step-id={context.item.id}
        data-tool-type={presentation.type}
        data-status={effectiveStatus}
        data-tone={statusTone(effectiveStatus)}
        data-highlighted={highlighted ? 'true' : undefined}
        aria-label={ariaHeading}
        onContextMenu={onOpenContextMenu}
      >
        <header className='cx-tool-promoted-head'>
          <div className='cx-tool-promoted-meta'>
            <span className='cx-tool-icon-slot'>
              <ToolPresentationIcon icon={presentation.icon} adapterId={presentation.channel?.adapterId} />
            </span>
            <span className='cx-tool-promoted-channel'>{headingPrimary}</span>
            {accountLabel && (
              <span className='cx-tool-promoted-account'>
                <span className='cx-tool-meta-sep' aria-hidden='true'>·</span>
                <span className='cx-tool-account-text'>{accountLabel}</span>
              </span>
            )}
            {showActionCue && (
              <span className='cx-tool-promoted-action-cue'>
                <span className='cx-tool-meta-sep' aria-hidden='true'>·</span>
                <span>{actionLabel}</span>
              </span>
            )}
            {isBatch && batchTargetCount !== undefined && batchTargetCount > 0 && (
              <span className='cx-tool-batch-count'>
                <span className='cx-tool-meta-sep' aria-hidden='true'>·</span>
                <span>{`${batchTargetCount} ${t('tool.presentation.channel.targets')}`}</span>
              </span>
            )}
            {!isBatch && targetLabel && (
              <span className='cx-tool-promoted-target'>
                <span className='cx-tool-target-arrow' aria-hidden='true'>→</span>
                <span className='cx-tool-target-text'>{targetLabel}</span>
              </span>
            )}
            {!isBatch && replyModeLabel && <span className='cx-tool-reply-cue'>{replyModeLabel}</span>}
          </div>
          <div className='cx-tool-promoted-actions'>
            <ToolTimestamp iso={sentAtIso} t={t} />
            <StatusPill status={effectiveStatus} label={statusText} />
            <ToolTooltipButton
              label={rawToggleLabel}
              expanded={rawOpen}
              onClick={() => setRawOpen(current => !current)}
            />
          </div>
        </header>

        {hasMainBody && (
          <div className='cx-tool-promoted-body'>
            {batchModel
              ? (
                <BatchSendBody
                  batch={batchModel}
                  defaultAdapterId={presentation.channel?.adapterId}
                  t={t}
                  renderIcon={adapterId => <ToolChannelBrandIcon adapterId={adapterId} compact />}
                  renderMarkdown={text => <PresentationMarkdown text={text} />}
                />
              )
              : (
                <>
                  {presentation.body && <PresentationMarkdown text={presentation.body} />}
                  {!presentation.body && presentation.summary && (
                    <p className='cx-tool-plain-text'>{presentation.summary}</p>
                  )}
                  {!presentation.body && !presentation.summary && contentPlaceholder && (
                    <p className='cx-tool-plain-text cx-tool-placeholder-text'>{contentPlaceholder}</p>
                  )}
                </>
              )}
            {presentation.options && presentation.options.length > 0 && (
              <div className='cx-tool-options-wrap' aria-label={t('tool.presentation.channel.options')}>
                {presentation.options.map((opt, idx) => (
                  <span key={`${opt.label}-${idx}`} className='cx-tool-option-chip'>
                    {opt.label}
                  </span>
                ))}
              </div>
            )}
            {presentation.blocks && presentation.blocks.length > 0 && (
              <PresentationBlocks blocks={presentation.blocks} />
            )}
          </div>
        )}

        {rawOpen && (
          <div className='cx-tool-raw-drawer' data-tool-raw-drawer='true'>
            {presentation.meta && <MetaStrip meta={presentation.meta} />}
            {renderRawToolCall()}
          </div>
        )}
      </article>
    )
  }

  if (placement === 'inline-card') {
    const targetLabel = formatToolPresentationTarget(presentation.target)
    const title = presentation.title ?? actionLabel ?? context.toolName ?? t('tool.presentation.fallback.title')
    return (
      <section
        className='cx-tool-inline-card'
        data-tool-presentation='inline-card'
        data-step-id={context.item.id}
        data-tool-type={presentation.type}
        data-status={effectiveStatus}
        data-tone={statusTone(effectiveStatus)}
        data-highlighted={highlighted ? 'true' : undefined}
        aria-label={title}
        onContextMenu={onOpenContextMenu}
      >
        <header className='cx-tool-card-head'>
          <div className='cx-tool-card-title-group'>
            <span className='cx-tool-icon-slot'>
              <ToolPresentationIcon icon={presentation.icon} adapterId={presentation.channel?.adapterId} />
            </span>
            {presentation.badge && <span className='cx-tool-card-badge'>{presentation.badge}</span>}
            <span className='cx-tool-card-title'>{title}</span>
            {targetLabel && (
              <span className='cx-tool-card-target'>
                <span className='cx-tool-target-arrow' aria-hidden='true'>·</span>
                <span>{targetLabel}</span>
              </span>
            )}
          </div>
          <div className='cx-tool-promoted-actions'>
            <ToolTimestamp iso={sentAtIso} t={t} />
            <StatusPill status={effectiveStatus} label={statusText} />
            <ToolTooltipButton
              label={rawToggleLabel}
              expanded={rawOpen}
              onClick={() => setRawOpen(current => !current)}
            />
          </div>
        </header>

        {(presentation.summary || presentation.body || presentation.options || presentation.blocks) && (
          <div className='cx-tool-card-body'>
            {presentation.summary && <p className='cx-tool-card-summary'>{presentation.summary}</p>}
            {presentation.body && <PresentationMarkdown text={presentation.body} />}
            {presentation.options && presentation.options.length > 0 && (
              <div className='cx-tool-options-wrap'>
                {presentation.options.map((opt, idx) => (
                  <span key={`${opt.label}-${idx}`} className='cx-tool-option-chip'>
                    {opt.label}
                  </span>
                ))}
              </div>
            )}
            {presentation.blocks && presentation.blocks.length > 0 && (
              <PresentationBlocks blocks={presentation.blocks} />
            )}
          </div>
        )}

        {presentation.meta && !rawOpen && (
          <div className='cx-tool-card-footer'>
            <MetaStrip meta={presentation.meta} />
          </div>
        )}

        {rawOpen && (
          <div className='cx-tool-raw-drawer' data-tool-raw-drawer='true'>
            {presentation.meta && <MetaStrip meta={presentation.meta} />}
            {renderRawToolCall()}
          </div>
        )}
      </section>
    )
  }

  // `step-summary` expanded body inside `ActivityRunGroup`
  return (
    <div className='cx-tool-step-body' data-tool-presentation='step-summary'>
      {presentation.body && <PresentationMarkdown text={presentation.body} />}
      {!presentation.body && presentation.summary && <p className='cx-tool-plain-text'>{presentation.summary}</p>}
      {presentation.blocks && presentation.blocks.length > 0 && <PresentationBlocks blocks={presentation.blocks} />}
      {presentation.meta && <MetaStrip meta={presentation.meta} />}
      <div className='cx-tool-step-raw-bar'>
        <button
          type='button'
          className='cx-tool-step-raw-btn'
          data-tool-raw-toggle='true'
          aria-expanded={rawOpen}
          onClick={() => setRawOpen(current => !current)}
        >
          <Icon name='host:info' className='cx-tool-raw-toggle-icon' aria-hidden='true' />
          <span>{rawToggleLabel}</span>
        </button>
      </div>
      {rawOpen && <div className='cx-tool-raw-drawer' data-tool-raw-drawer='true'>{renderRawToolCall()}</div>}
    </div>
  )
}

type ErrorBoundaryProps = {
  readonly resetKey: string
  readonly fallback: ReactNode
  readonly children: ReactNode
}

type ErrorBoundaryState = {
  readonly hasError: boolean
}

/** Isolates custom plugin tool renderers so any render crash falls back cleanly to `<ProjectedActivity>`. */
export class ToolRendererErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false })
    }
  }

  override render() {
    if (this.state.hasError) {
      return this.props.fallback
    }
    return this.props.children
  }
}

/** Resolve concise 1-line title, summary, and icon for a `step-summary` entry inside `ActivityRunGroup`. */
export function resolveStepSummaryMeta(
  resolved: ResolvedToolRendererMatch,
  context: ToolRenderContext,
  t: Copy,
): {
  readonly title: string
  readonly preview?: string
  readonly icon?: string
  readonly adapterId?: string
} {
  const presentation = normalizeToolPresentation(resolved.match.data, { allowImplicitContract: true })
  const title = resolved.match.title
    ?? presentation?.title
    ?? (presentation ? resolveDefaultActionLabel(presentation, t) : undefined)
    ?? context.toolName
    ?? t('tool.event')
  const preview = resolved.match.summary
    ?? presentation?.summary
    ?? (presentation ? formatToolPresentationTarget(presentation.target) : undefined)
    ?? context.display.summaryPreview
  const icon = resolved.match.icon ?? presentation?.icon
  const adapterId = presentation?.channel?.adapterId
  return {
    title,
    ...(preview && preview !== title ? { preview } : {}),
    ...(icon ? { icon } : {}),
    ...(adapterId ? { adapterId } : {}),
  }
}

/** Render a matched custom or declarative tool renderer inside an ErrorBoundary with raw tool fallback. */
export function ToolPresentationSurface({
  resolved,
  context,
  placement,
  t,
  highlighted,
  fallback,
  renderRawToolCall,
  onCopy,
  onOpenContextMenu,
}: {
  readonly resolved: ResolvedToolRendererMatch
  readonly context: ToolRenderContext
  readonly placement: ToolRendererPlacement
  readonly t: Copy
  readonly highlighted?: boolean
  readonly fallback: ReactNode
  readonly renderRawToolCall: () => ReactElement
  readonly onCopy?: (text: string) => void
  readonly onOpenContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void
}) {
  const theme = useActiveTheme()
  const locale = resolveLocale(t)
  const resetKey = `${context.item.id}:${resolved.registrationId}:${placement}`
  const rendererProps: ToolRendererProps<unknown> = {
    match: resolved.match,
    data: resolved.match.data,
    context,
    placement,
    t,
    locale,
    theme,
    ...(highlighted ? { highlighted } : {}),
    renderRawToolCall,
    ...(onCopy ? { onCopy } : {}),
    ...(onOpenContextMenu ? { onOpenContextMenu } : {}),
  }

  const CustomComponent = resolved.render
  if (CustomComponent) {
    return (
      <ToolRendererErrorBoundary resetKey={resetKey} fallback={fallback}>
        <CustomComponent {...rendererProps} />
      </ToolRendererErrorBoundary>
    )
  }

  const declarativeData = normalizeToolPresentation(resolved.match.data, { allowImplicitContract: true })
  if (!declarativeData) {
    return <>{fallback}</>
  }

  return (
    <ToolRendererErrorBoundary resetKey={resetKey} fallback={fallback}>
      <DeclarativeToolPresentation
        {...(rendererProps as ToolRendererProps<ToolPresentationV1>)}
        data={declarativeData}
      />
    </ToolRendererErrorBoundary>
  )
}
