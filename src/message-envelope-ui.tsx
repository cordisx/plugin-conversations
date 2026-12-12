import { useEffect, useRef, useState } from 'cordisx/react'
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
import { type ParsedMessageEnvelope, redactEnvelopeContext } from './message-envelope.js'
import './message-envelope.css'

type StructuredEnvelope = Exclude<ParsedMessageEnvelope, { readonly version: 'plain' }>

function FeishuWingIcon() {
  return (
    <svg className='cx-envelope-platform-svg' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path d='M2.2 3.1L8.1 6.7L5.6 9.3L2.2 3.1Z' fill='#00D6B9' />
      <path d='M2.2 3.1L13.8 5.9L8.1 6.7L2.2 3.1Z' fill='#3370FF' />
      <path d='M5.6 9.3L13.8 5.9L7.6 13.4L5.6 9.3Z' fill='#1456F0' />
    </svg>
  )
}

function ChannelPlatformIcon({ adapterId }: { readonly adapterId?: string }) {
  const lower = adapterId?.toLowerCase()
  if (lower === 'feishu' || lower === 'lark') return <FeishuWingIcon />
  return <Icon name='host:chat' className='cx-envelope-icon' aria-hidden='true' />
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
          aria-expanded={open}
          aria-haspopup='dialog'
          onClick={event => {
            event.stopPropagation()
            setOpen(cur => !cur)
          }}
        >
          <Icon name='host:info' className='cx-envelope-detail-icon' aria-hidden='true' />
          <span>{t('envelope.details')}</span>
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
  )
}

/** Compact provenance header + files + optional quoted preview above a user/assistant bubble. */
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
  const showConvName = Boolean(ch?.conversationName)

  return (
    <>
      <div
        className='cx-envelope-header'
        data-envelope-kind={header.kind}
        title={t('message.origin.provenance.only')}
      >
        <div className='cx-envelope-provenance'>
          {header.kind === 'channel-incoming' && (
            <>
              {channelLabel && (
                <span className='cx-envelope-badge'>
                  <ChannelPlatformIcon adapterId={ch?.adapterId} />
                  <span className='cx-envelope-badge-key'>{t('envelope.channel')}:</span>
                  <bdi className='cx-envelope-badge-val'>{channelLabel}</bdi>
                </span>
              )}
              {senderLabel && (
                <span className='cx-envelope-badge'>
                  <span className='cx-envelope-badge-key'>{t('envelope.sender')}:</span>
                  <bdi className='cx-envelope-badge-val'>{senderLabel}</bdi>
                </span>
              )}
              {showConvName && ch?.conversationName && (
                <span className='cx-envelope-badge cx-envelope-badge-subtle'>
                  <bdi className='cx-envelope-badge-val'>{ch.conversationName}</bdi>
                </span>
              )}
              {sender?.mentionedBot && (
                <span className='cx-envelope-badge cx-envelope-badge-subtle'>
                  {t('envelope.mentioned.bot')}
                </span>
              )}
            </>
          )}

          {header.kind === 'agent-delegated' && (
            <span className='cx-envelope-badge'>
              <Icon name='relationship' className='cx-envelope-icon' aria-hidden='true' />
              <span className='cx-envelope-badge-val'>{t('envelope.delegated')}</span>
              {originSession && (
                <>
                  <span className='cx-envelope-sep' aria-hidden='true'>·</span>
                  <bdi className='cx-envelope-badge-key' title={originSession.sessionId}>
                    {originSession.label ?? truncateEnvelopeId(originSession.sessionId)}
                  </bdi>
                </>
              )}
            </span>
          )}

          {header.kind === 'chatroom-assignment' && (
            <span className='cx-envelope-badge'>
              <Icon name='role' className='cx-envelope-icon' aria-hidden='true' />
              <span className='cx-envelope-badge-key'>{t('envelope.chatroom')}:</span>
              <bdi className='cx-envelope-badge-val'>
                {chatroom
                  ? `${chatroom.label ?? chatroom.memberId ?? chatroom.roomId}${
                    chatroom.role ? ` (${chatroom.role})` : ''
                  }`
                  : t('envelope.chatroom')}
              </bdi>
            </span>
          )}

          {header.kind === 'origin-tagged' && origin && (
            <>
              {(['source', 'sender', 'chat'] as const).map(field => {
                const who = origin[field]
                if (!who) return null
                const keyLabel = field === 'source'
                  ? t('origin.source')
                  : field === 'sender'
                  ? t('origin.sender')
                  : t('origin.chat')
                const val = who.label && who.label !== who.id ? `${who.label} (${who.id})` : who.id
                return (
                  <span key={field} className='cx-envelope-badge'>
                    <span className='cx-envelope-badge-key'>{keyLabel}:</span>
                    <bdi className='cx-envelope-badge-val'>{val}</bdi>
                  </span>
                )
              })}
            </>
          )}

          {header.kind === 'custom' && (
            <span className='cx-envelope-badge'>
              <Icon name='host:tags' className='cx-envelope-icon' aria-hidden='true' />
              <bdi className='cx-envelope-badge-val'>
                {header.summary?.title ?? header.customKind ?? t('envelope.details')}
              </bdi>
            </span>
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

/** Compact muted system-notice row for `host-notice`, `continuation`, and `channel-reaction`. */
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

  let iconNode = <Icon name='host:info' className='cx-envelope-icon' aria-hidden='true' />
  let primaryText = header.summary?.title ?? ''
  let secondaryText = header.summary?.subtitle ?? ''

  if (header.kind === 'host-notice') {
    iconNode = tone === 'warning'
      ? <Icon name='host:warning' className='cx-envelope-icon' aria-hidden='true' />
      : <Icon name='host:info' className='cx-envelope-icon' aria-hidden='true' />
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
    iconNode = <Icon name='host:history' className='cx-envelope-icon' aria-hidden='true' />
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
      primaryText = [platform, senderName].filter(Boolean).join(' · ') || t('envelope.section.reaction')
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
            <span className='cx-envelope-notice-sub' title={secondaryText}>{secondaryText}</span>
          </>
        )}
      </div>
      <MessageEnvelopeDetailPopover parsed={parsed} t={t} onCopyRedacted={onCopyRedacted} />
    </div>
  )
}
