import { type ReactElement, useEffect, useId, useRef, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  buildEnvelopeDetailSections,
  formatEnvelopeContinuationMode,
  formatEnvelopeEmojiLabel,
  resolveEnvelopeKindTitle,
  truncateEnvelopeId,
} from './message-envelope-sections.js'
import { type MessageEnvelopeSenderV1, type ParsedMessageEnvelope, redactEnvelopeContext } from './message-envelope.js'
import './message-envelope.css'

type StructuredEnvelope = Exclude<ParsedMessageEnvelope, { readonly version: 'plain' }>

const SAFE_AVATAR_URL_RE = /^(?:https?:\/\/|data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,)/iu
const AVATAR_TONE_COUNT = 6

function FeishuWingIcon() {
  return (
    <svg className='cx-envelope-platform-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M2.2 3.1L8.1 6.7L5.6 9.3L2.2 3.1Z' fill='#00D6B9' />
      <path d='M2.2 3.1L13.8 5.9L8.1 6.7L2.2 3.1Z' fill='#3370FF' />
      <path d='M5.6 9.3L13.8 5.9L7.6 13.4L5.6 9.3Z' fill='#1456F0' />
    </svg>
  )
}

export function hasChannelBrandIcon(adapterId?: string): boolean {
  const lower = adapterId?.trim().toLowerCase()
  return lower === 'feishu' || lower === 'lark'
}

function ChannelBrandIcon({ adapterId }: { readonly adapterId?: string }) {
  if (hasChannelBrandIcon(adapterId)) return <FeishuWingIcon />
  return null
}

function ChannelPlatformIcon({ adapterId }: { readonly adapterId?: string }) {
  if (hasChannelBrandIcon(adapterId)) return <FeishuWingIcon />
  return <Icon name='host:chat' className='cx-envelope-icon' aria-hidden='true' />
}

export function readSenderAvatarUrl(sender: MessageEnvelopeSenderV1 | undefined): string | undefined {
  if (!sender || typeof sender !== 'object') return undefined
  const raw = Reflect.get(sender, 'avatarUrl') ?? Reflect.get(sender, 'avatar')
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || !SAFE_AVATAR_URL_RE.test(trimmed)) return undefined
  return trimmed
}

export function extractSenderInitial(name?: string, id?: string): string {
  const cleanName = name?.trim().replace(/^@+/u, '') ?? ''
  if (cleanName) {
    const first = Array.from(cleanName)[0]
    if (first) return /^[a-z]$/u.test(first) ? first.toUpperCase() : first
  }
  const cleanId = id?.trim().replace(/^(?:ou_|u_|user_|usr_)/iu, '') ?? ''
  const idMatch = /[A-Za-z0-9\p{L}]/u.exec(cleanId)
  if (idMatch) return idMatch[0].toUpperCase()
  return '?'
}

function resolveAvatarTone(seed: string): number {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0
  }
  return hash % AVATAR_TONE_COUNT
}

function EnvelopeTooltip({
  label,
  disabled,
  children,
}: {
  readonly label: string
  readonly disabled?: boolean
  readonly children: (tooltipId: string) => ReactElement
}) {
  const rawId = useId()
  const tooltipId = `cx-env-tip-${rawId.replaceAll(':', '')}`
  return (
    <span className='cx-envelope-tip-wrap' data-tip-disabled={disabled ? 'true' : undefined}>
      {children(tooltipId)}
      <span id={tooltipId} role='tooltip' className='cx-envelope-tooltip'>
        {label}
      </span>
    </span>
  )
}

function SenderAvatar({
  name,
  id,
  avatarUrl,
  tooltipLabel,
}: {
  readonly name?: string
  readonly id?: string
  readonly avatarUrl?: string
  readonly tooltipLabel: string
}) {
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
  }, [avatarUrl])

  const initial = extractSenderInitial(name, id)
  const tone = resolveAvatarTone(id ?? name ?? initial)
  const showImage = Boolean(avatarUrl && !imgFailed)

  return (
    <EnvelopeTooltip label={tooltipLabel}>
      {tooltipId => (
        <span
          className='cx-envelope-avatar'
          data-envelope-sender-avatar='true'
          data-avatar-tone={showImage ? undefined : String(tone)}
          role='img'
          tabIndex={0}
          aria-label={tooltipLabel}
          aria-describedby={tooltipId}
        >
          {showImage
            ? (
              <img
                className='cx-envelope-avatar-img'
                src={avatarUrl}
                alt=''
                referrerPolicy='no-referrer'
                onError={() => setImgFailed(true)}
              />
            )
            : <span className='cx-envelope-avatar-initial' aria-hidden='true'>{initial}</span>}
        </span>
      )}
    </EnvelopeTooltip>
  )
}

export function MessageEnvelopeDetailPopover({
  parsed,
  t,
  align = 'end',
  onCopyRedacted,
}: {
  readonly parsed: StructuredEnvelope
  readonly t: Copy
  readonly align?: 'start' | 'end'
  readonly onCopyRedacted?: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const detailViewLabel = t('envelope.details.view')

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
  }, [])

  const sections = buildEnvelopeDetailSections(parsed.header, t)
  const redactedRaw = redactEnvelopeContext(parsed.raw)
  const versionLabel = parsed.version === 2
    ? t('envelope.version.v2')
    : parsed.version === 1
    ? t('envelope.version.v1')
    : t('envelope.version.legacy')

  const handleCopyRaw = () => {
    if (onCopyRedacted) {
      onCopyRedacted(redactedRaw)
    } else {
      void globalThis.navigator?.clipboard?.writeText?.(redactedRaw).catch(() => {})
    }
    setCopied(true)
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = undefined
      setCopied(false)
    }, 1500)
  }

  return (
    <EnvelopeTooltip label={detailViewLabel} disabled={open}>
      {tooltipId => (
        <ComposerPopover
          open={open}
          onOpenChange={setOpen}
          placement='bottom'
          align={align}
          role='dialog'
          aria-label={t('envelope.details.label')}
          className='cx-envelope-popover'
          trigger={
            <button
              type='button'
              className='cx-envelope-detail-trigger'
              data-envelope-detail-trigger='true'
              aria-label={detailViewLabel}
              aria-describedby={open ? undefined : tooltipId}
              aria-expanded={open}
              aria-haspopup='dialog'
              onClick={event => {
                event.stopPropagation()
                setOpen(cur => !cur)
              }}
            >
              <Icon name='host:info' className='cx-envelope-detail-icon' aria-hidden='true' />
            </button>
          }
          content={
            <div
              className='cx-envelope-popover-card'
              data-envelope-detail-card='true'
              onClick={event => event.stopPropagation()}
            >
              <header className='cx-envelope-popover-head'>
                <span className='cx-envelope-popover-title-wrap'>
                  {parsed.header.source?.channel && (
                    <ChannelPlatformIcon adapterId={parsed.header.source.channel.adapterId} />
                  )}
                  <span className='cx-envelope-popover-title'>{resolveEnvelopeKindTitle(parsed.header, t)}</span>
                </span>
                <span className='cx-envelope-popover-version'>{versionLabel}</span>
              </header>

              {sections.map(section => (
                <section key={section.id} className='cx-envelope-section' data-envelope-section={section.id}>
                  <h4 className='cx-envelope-section-title'>{section.title}</h4>
                  <dl className='cx-envelope-kv-list'>
                    {section.entries.map((entry, idx) => (
                      <div key={`${section.id}-${idx}-${entry.key}`} className='cx-envelope-kv-row'>
                        <dt className='cx-envelope-kv-key'>{entry.key}</dt>
                        <dd className={entry.mono ? 'cx-envelope-kv-val cx-envelope-kv-mono' : 'cx-envelope-kv-val'}>
                          {entry.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}

              <details className='cx-envelope-raw-disclosure' data-envelope-raw-disclosure='true'>
                <summary className='cx-envelope-raw-summary'>{t('envelope.section.raw')}</summary>
                <div className='cx-envelope-raw-toolbar'>
                  <span className='cx-envelope-raw-note'>{t('envelope.raw.redacted.note')}</span>
                  <button
                    type='button'
                    className='cx-envelope-raw-copy'
                    data-envelope-raw-copy='true'
                    onClick={handleCopyRaw}
                  >
                    <Icon name='host:copy' className='cx-envelope-detail-icon' aria-hidden='true' />
                    <span>{copied ? t('envelope.raw.copied') : t('envelope.raw.copy')}</span>
                  </button>
                </div>
                <pre className='cx-envelope-raw-pre' data-envelope-raw-pre='true'>{redactedRaw}</pre>
              </details>

              <p className='cx-envelope-popover-foot'>{t('message.origin.provenance.only')}</p>
            </div>
          }
        />
      )}
    </EnvelopeTooltip>
  )
}

function buildSenderTooltip(
  t: Copy,
  name?: string,
  id?: string,
  role?: string,
): string {
  const identity = name && id && name !== id
    ? `${name} (${id})`
    : (name ?? id ?? '')
  const withRole = role ? `${identity} · ${role}` : identity
  return withRole ? `${t('envelope.sender')}: ${withRole}` : t('envelope.sender')
}

/** Ultra-minimal icon/avatar-first provenance row + files + optional quoted preview above a message bubble. */
export function MessageEnvelopeHeader({
  parsed,
  t,
  onCopyRedacted,
}: {
  readonly parsed: StructuredEnvelope
  readonly t: Copy
  readonly onCopyRedacted?: (text: string) => void
}) {
  const { header } = parsed
  const ch = header.source?.channel
  const sender = header.source?.sender
  const originSession = header.source?.originSession
  const chatroom = header.source?.chatroom
  const origin = header.source?.origin

  const channelLabel = ch?.platform ?? ch?.adapterId
  const senderLabel = sender?.name ?? sender?.id
  const senderAvatarUrl = readSenderAvatarUrl(sender)

  const channelTooltip = channelLabel
    ? (ch?.conversationName
      ? `${t('envelope.channel')}: ${channelLabel} · ${ch.conversationName}`
      : `${t('envelope.channel')}: ${channelLabel}`)
    : undefined

  return (
    <>
      <div
        className='cx-envelope-header'
        data-envelope-kind={header.kind}
      >
        <div className='cx-envelope-provenance'>
          {header.kind === 'channel-incoming' && (
            <>
              {channelLabel && channelTooltip && (
                hasChannelBrandIcon(ch?.adapterId)
                  ? (
                    <EnvelopeTooltip label={channelTooltip}>
                      {tooltipId => (
                        <span
                          className='cx-envelope-glyph'
                          data-envelope-channel-icon='true'
                          role='img'
                          tabIndex={0}
                          aria-label={channelTooltip}
                          aria-describedby={tooltipId}
                        >
                          <ChannelBrandIcon adapterId={ch?.adapterId} />
                        </span>
                      )}
                    </EnvelopeTooltip>
                  )
                  : (
                    <EnvelopeTooltip label={channelTooltip}>
                      {tooltipId => (
                        <span
                          className='cx-envelope-text-fallback'
                          tabIndex={0}
                          aria-label={channelTooltip}
                          aria-describedby={tooltipId}
                        >
                          <bdi>{channelLabel}</bdi>
                        </span>
                      )}
                    </EnvelopeTooltip>
                  )
              )}
              {senderLabel && (
                <SenderAvatar
                  name={sender?.name}
                  id={sender?.id}
                  avatarUrl={senderAvatarUrl}
                  tooltipLabel={buildSenderTooltip(t, sender?.name, sender?.id, sender?.role)}
                />
              )}
              {sender?.mentionedBot && (
                <EnvelopeTooltip label={t('envelope.mentioned.bot')}>
                  {tooltipId => (
                    <span
                      className='cx-envelope-mention-mark'
                      data-envelope-mention-mark='true'
                      tabIndex={0}
                      aria-label={t('envelope.mentioned.bot')}
                      aria-describedby={tooltipId}
                    >
                      @
                    </span>
                  )}
                </EnvelopeTooltip>
              )}
            </>
          )}

          {header.kind === 'agent-delegated' && (
            <EnvelopeTooltip
              label={originSession
                ? `${t('envelope.delegated')} · ${originSession.label ?? originSession.sessionId}`
                : t('envelope.delegated')}
            >
              {tooltipId => (
                <span
                  className='cx-envelope-glyph'
                  data-envelope-delegated-icon='true'
                  role='img'
                  tabIndex={0}
                  aria-label={originSession
                    ? `${t('envelope.delegated')} · ${
                      originSession.label ?? truncateEnvelopeId(originSession.sessionId)
                    }`
                    : t('envelope.delegated')}
                  aria-describedby={tooltipId}
                >
                  <Icon name='relationship' className='cx-envelope-icon' aria-hidden='true' />
                </span>
              )}
            </EnvelopeTooltip>
          )}

          {header.kind === 'chatroom-assignment' && (
            <>
              <EnvelopeTooltip
                label={chatroom?.roomId
                  ? `${t('envelope.chatroom')}: ${chatroom.roomId}`
                  : t('envelope.chatroom')}
              >
                {tooltipId => (
                  <span
                    className='cx-envelope-glyph'
                    role='img'
                    tabIndex={0}
                    aria-label={chatroom?.roomId
                      ? `${t('envelope.chatroom')}: ${chatroom.roomId}`
                      : t('envelope.chatroom')}
                    aria-describedby={tooltipId}
                  >
                    <Icon name='role' className='cx-envelope-icon' aria-hidden='true' />
                  </span>
                )}
              </EnvelopeTooltip>
              {(chatroom?.label || chatroom?.memberId) && (
                <SenderAvatar
                  name={chatroom.label}
                  id={chatroom.memberId}
                  tooltipLabel={buildSenderTooltip(t, chatroom.label, chatroom.memberId, chatroom.role)}
                />
              )}
            </>
          )}

          {header.kind === 'origin-tagged' && origin && (
            <>
              {origin.source && (
                hasChannelBrandIcon(origin.source.id)
                  ? (
                    <EnvelopeTooltip
                      label={`${t('origin.source')}: ${
                        origin.source.label && origin.source.label !== origin.source.id
                          ? `${origin.source.label} (${origin.source.id})`
                          : origin.source.id
                      }`}
                    >
                      {tooltipId => (
                        <span
                          className='cx-envelope-glyph'
                          data-envelope-channel-icon='true'
                          role='img'
                          tabIndex={0}
                          aria-label={`${t('origin.source')}: ${origin.source!.label ?? origin.source!.id}`}
                          aria-describedby={tooltipId}
                        >
                          <ChannelBrandIcon adapterId={origin.source!.id} />
                        </span>
                      )}
                    </EnvelopeTooltip>
                  )
                  : (
                    <EnvelopeTooltip
                      label={`${t('origin.source')}: ${
                        origin.source.label && origin.source.label !== origin.source.id
                          ? `${origin.source.label} (${origin.source.id})`
                          : origin.source.id
                      }`}
                    >
                      {tooltipId => (
                        <span
                          className='cx-envelope-text-fallback'
                          tabIndex={0}
                          aria-label={`${t('origin.source')}: ${origin.source!.label ?? origin.source!.id}`}
                          aria-describedby={tooltipId}
                        >
                          <bdi>{origin.source!.label ?? origin.source!.id}</bdi>
                        </span>
                      )}
                    </EnvelopeTooltip>
                  )
              )}
              {origin.sender && (
                <SenderAvatar
                  name={origin.sender.label}
                  id={origin.sender.id}
                  tooltipLabel={buildSenderTooltip(t, origin.sender.label, origin.sender.id)}
                />
              )}
            </>
          )}

          {header.kind === 'custom' && (
            <EnvelopeTooltip label={header.summary?.title ?? header.customKind ?? t('envelope.details')}>
              {tooltipId => (
                <span
                  className='cx-envelope-glyph'
                  role='img'
                  tabIndex={0}
                  aria-label={header.summary?.title ?? header.customKind ?? t('envelope.details')}
                  aria-describedby={tooltipId}
                >
                  <Icon name='host:tags' className='cx-envelope-icon' aria-hidden='true' />
                </span>
              )}
            </EnvelopeTooltip>
          )}
        </div>

        <MessageEnvelopeDetailPopover parsed={parsed} t={t} onCopyRedacted={onCopyRedacted} />
      </div>

      {header.files && header.files.length > 0 && (
        <div className='cx-envelope-files-row' aria-label={t('envelope.files.label')}>
          {header.files.map((file, idx) => (
            <span
              key={`${file.name}-${idx}`}
              className='cx-envelope-file-pill'
              data-status={file.status}
              title={file.path ?? file.mediaType ?? file.name}
            >
              <Icon name='file' className='cx-envelope-file-icon' aria-hidden='true' />
              <span>{file.name}</span>
              {file.status === 'unavailable' && <span>({t('envelope.file.unavailable')})</span>}
            </span>
          ))}
        </div>
      )}

      {header.quoted && (header.quoted.excerpt || header.quoted.senderName) && (
        <div
          className='cx-envelope-quote-strip'
          aria-label={t('envelope.quote.label')}
          title={header.quoted.excerpt ?? header.quoted.senderName}
        >
          <span className='cx-envelope-quote-sender'>
            {header.quoted.senderName ?? t('envelope.quote.label')}:
          </span>
          {header.quoted.excerpt && <span className='cx-envelope-quote-text'>{header.quoted.excerpt}</span>}
        </div>
      )}
    </>
  )
}

/** Full-width borderless inline strip for `host-notice`, `continuation`, and `channel-reaction`. */
export function MessageEnvelopeNoticeRow({
  parsed,
  t,
  onCopyRedacted,
}: {
  readonly parsed: StructuredEnvelope
  readonly t: Copy
  readonly onCopyRedacted?: (text: string) => void
}) {
  const { header } = parsed
  const tone = header.summary?.tone ?? (header.kind === 'host-notice' ? 'info' : 'neutral')

  let iconNode = <Icon name='host:info' className='cx-envelope-notice-icon' aria-hidden='true' />
  let primaryText = header.summary?.title ?? ''
  let secondaryText = header.summary?.subtitle ?? ''

  if (header.kind === 'host-notice') {
    iconNode = tone === 'warning'
      ? <Icon name='host:warning' className='cx-envelope-notice-icon' aria-hidden='true' />
      : header.notice?.code === 'channel-progress-reminder'
      ? <Icon name='host:clock' className='cx-envelope-notice-icon' aria-hidden='true' />
      : <Icon name='host:info' className='cx-envelope-notice-icon' aria-hidden='true' />
    if (!primaryText) {
      if (header.notice?.code === 'channel-progress-reminder') {
        primaryText = header.notice.reminder !== undefined
          ? `${t('envelope.notice.progress')} #${header.notice.reminder}`
          : t('envelope.notice.progress')
      } else {
        primaryText = t('envelope.notice.generic')
      }
    }
    if (!secondaryText && header.notice?.code === 'channel-progress-reminder') {
      secondaryText = t('envelope.notice.progress.waiting')
    }
  } else if (header.kind === 'continuation') {
    iconNode = <Icon name='host:history' className='cx-envelope-notice-icon' aria-hidden='true' />
    if (!primaryText) primaryText = t('envelope.continuation')
    if (!secondaryText) {
      const modeLabel = formatEnvelopeContinuationMode(header.details?.continuation?.mode, t)
      const src = header.details?.continuation?.sourceSessionId
      secondaryText = src ? `${modeLabel} · ${truncateEnvelopeId(src, 16)}` : modeLabel
    }
  } else if (header.kind === 'channel-reaction') {
    iconNode = <ChannelPlatformIcon adapterId={header.source?.channel?.adapterId} />
    const platform = header.source?.channel?.platform ?? header.source?.channel?.adapterId
    const senderName = header.source?.sender?.name ?? header.source?.sender?.id
    const reaction = header.details?.reaction
    if (!primaryText) {
      const parts = hasChannelBrandIcon(header.source?.channel?.adapterId)
        ? [senderName]
        : [platform, senderName]
      primaryText = parts.filter(Boolean).join(' · ') || t('envelope.section.reaction')
    }
    if (!secondaryText && reaction) {
      const verb = reaction.action === 'removed' ? t('envelope.reaction.removed') : t('envelope.reaction.added')
      secondaryText = `${verb} ${formatEnvelopeEmojiLabel(reaction.emojiType)}`
    }
  }

  return (
    <div
      className='cx-envelope-notice-row'
      data-envelope-kind={header.kind}
      data-tone={tone}
      role='note'
    >
      <div className='cx-envelope-notice-main'>
        {iconNode}
        <span className='cx-envelope-notice-title'>{primaryText}</span>
        {secondaryText && (
          <>
            <span className='cx-envelope-sep' aria-hidden='true'>·</span>
            <span className='cx-envelope-notice-sub'>{secondaryText}</span>
          </>
        )}
      </div>
      <MessageEnvelopeDetailPopover parsed={parsed} t={t} onCopyRedacted={onCopyRedacted} />
    </div>
  )
}
