import { type ReactElement, useEffect, useId, useRef, useState } from 'cordisx/react'
import { Icon } from 'cordisx/ui'
import { ComposerPopover } from './host-popover.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import {
  type DelegatedSessionLookup,
  type ResolvedDelegatedSessionTarget,
  resolveDelegatedSessionTarget,
} from './delegated-session-target.js'
import type { Copy } from './locales.js'
import { defaultMeshNodeDisplayName } from './mesh-peer-meta.js'
import type { Ref } from './session.js'
import {
  buildEnvelopeDetailSections,
  formatCordisxAccountRole,
  formatCordisxUserSourceLabel,
  formatEnvelopeContinuationMode,
  formatEnvelopeEmojiLabel,
  formatIdentityProviderLabel,
  resolveEnvelopeKindTitle,
  truncateEnvelopeId,
} from './message-envelope-sections.js'
import {
  CONTINUE_INTERRUPTED_NOTICE_CODE,
  type MessageEnvelopeSenderV1,
  type ParsedMessageEnvelope,
  redactEnvelopeContext,
} from './message-envelope.js'
import { useResolvedChannelSenderAvatar } from './channel-sender-avatar.js'
import './message-envelope.css'

type StructuredEnvelope = Exclude<ParsedMessageEnvelope, { readonly version: 'plain' }>

const SAFE_AVATAR_URL_RE = /^(?:https?:\/\/|\/api\/renderer\/|data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,)/iu
const AVATAR_TONE_COUNT = 6

/**
 * Official Feishu / Lark brand icon vector paths (source: open.feishu.cn favicon-logo.svg,
 * transparent 16x16 viewBox, official brand colors #00D6B9 / #3370FF / #133C9A).
 */
export function FeishuBrandIcon({ className = 'cx-envelope-platform-svg' }: { readonly className?: string } = {}) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true' data-brand-icon='feishu'>
      <path
        d='M8.5611 8.26287L8.59322 8.23075C8.6141 8.20988 8.63658 8.18739 8.65906 8.16652L8.70402 8.12316L8.8373 7.99148L9.02037 7.81324L9.17613 7.65908L9.32226 7.51456L9.47481 7.36361L9.61452 7.22551L9.81043 7.03281C9.84737 6.99588 9.8859 6.96055 9.92444 6.92522C9.9951 6.86099 10.069 6.79836 10.1428 6.73734C10.2119 6.68274 10.2825 6.62975 10.3548 6.57836C10.456 6.5061 10.5603 6.44026 10.6663 6.37603C10.7707 6.31501 10.8783 6.2572 10.9875 6.2026C11.0903 6.15282 11.1963 6.10625 11.3038 6.0645C11.3633 6.04041 11.4243 6.01954 11.4853 5.99866C11.5158 5.98903 11.5463 5.97779 11.5784 5.96815C11.3071 4.90028 10.8109 3.90468 10.122 3.04556C9.98868 2.88016 9.78634 2.78381 9.57438 2.78381H3.94598C3.88817 2.78381 3.84 2.83038 3.84 2.8898C3.84 2.92352 3.85605 2.95403 3.88335 2.97491C5.80391 4.38321 7.39689 6.19297 8.54826 8.27732L8.5611 8.26287Z'
        fill='#00D6B9'
      />
      <path
        d='M6.32424 13.2168C9.23077 13.2168 11.7631 11.6126 13.0831 9.24238C13.1297 9.15887 13.1747 9.07537 13.218 8.99026C13.1522 9.11712 13.0783 9.23917 12.9964 9.35478C12.9675 9.39493 12.9386 9.43508 12.9081 9.47522C12.8696 9.525 12.831 9.57157 12.7909 9.61814C12.7588 9.65507 12.7266 9.6904 12.6929 9.72573C12.6255 9.79638 12.5548 9.86383 12.4809 9.92646C12.4392 9.96178 12.3991 9.99551 12.3557 10.0276C12.3059 10.0662 12.2545 10.1031 12.2031 10.1368C12.171 10.1593 12.1373 10.1802 12.1036 10.2011C12.0699 10.2219 12.0345 10.2428 11.9976 10.2637C11.9253 10.3038 11.8499 10.3424 11.7744 10.3761C11.7085 10.405 11.6411 10.4323 11.5737 10.458C11.4998 10.4853 11.4259 10.5094 11.3488 10.5302C11.2348 10.5624 11.1208 10.5864 11.0036 10.6041C10.9201 10.617 10.8334 10.6266 10.7483 10.633C10.6583 10.6394 10.5668 10.641 10.4753 10.641C10.3741 10.6394 10.2729 10.633 10.1702 10.6218C10.0947 10.6137 10.0192 10.6025 9.94375 10.5897C9.87791 10.5784 9.81208 10.564 9.74624 10.5479C9.71091 10.5399 9.67719 10.5302 9.64186 10.5206C9.54551 10.4949 9.44916 10.4676 9.35281 10.4403C9.30464 10.4259 9.25646 10.413 9.20989 10.3986C9.13763 10.3777 9.06698 10.3552 8.99632 10.3327C8.93851 10.3151 8.8807 10.2958 8.82289 10.2765C8.76829 10.2589 8.71209 10.2412 8.65749 10.2219L8.54508 10.1834C8.50012 10.1673 8.45355 10.1513 8.40859 10.1352L8.31224 10.0999C8.24801 10.0774 8.18378 10.0533 8.12115 10.0292C8.08421 10.0148 8.04728 10.0019 8.01035 9.98748C7.96057 9.96821 7.91239 9.94894 7.86261 9.92967C7.81123 9.90879 7.75823 9.88792 7.70685 9.86704L7.60568 9.82529L7.48043 9.7739L7.38408 9.73376L7.28452 9.6904L7.1978 9.65186L7.11912 9.61653L7.03883 9.5796L6.95693 9.54106L6.85255 9.49288L6.74336 9.4415C6.70482 9.42223 6.66628 9.40456 6.62774 9.38529L6.52978 9.33712C4.80192 8.4748 3.24267 7.31218 1.92269 5.90227C1.88254 5.86052 1.8167 5.85731 1.77335 5.89746C1.75247 5.91673 1.73962 5.94563 1.73962 5.97454L1.74284 10.9413V11.3444C1.74284 11.5788 1.85845 11.7972 2.05276 11.9273C3.31654 12.772 4.80353 13.22 6.32424 13.2168Z'
        fill='#3370FF'
      />
      <path
        d='M14.8656 6.21539C13.8844 5.73525 12.7619 5.63248 11.7101 5.92795C11.6652 5.94079 11.6218 5.95364 11.5784 5.96649C11.5479 5.97612 11.5174 5.98576 11.4853 5.997C11.4243 6.01787 11.3633 6.04036 11.3039 6.06284C11.1963 6.10459 11.0919 6.15116 10.9875 6.20094C10.8783 6.25393 10.7707 6.31174 10.6663 6.37276C10.5588 6.43539 10.456 6.50283 10.3548 6.57509C10.2825 6.62648 10.2119 6.67947 10.1428 6.73407C10.0674 6.79509 9.99511 6.85611 9.92445 6.92195C9.88591 6.95728 9.84898 6.99261 9.81044 7.02954L9.61453 7.22224L9.47482 7.36034L9.32227 7.51129L9.17614 7.65581L9.02038 7.80997L8.83892 7.98982L8.70564 8.1215L8.66067 8.16485C8.6398 8.18573 8.61732 8.20821 8.59483 8.22909L8.56272 8.2612L8.51294 8.30777C8.49367 8.32544 8.476 8.34149 8.45673 8.35916C7.97338 8.80397 7.43383 9.18455 6.85413 9.49447L6.9585 9.54265L7.0404 9.58119L7.12069 9.61812L7.19938 9.65345L7.28609 9.69199L7.38565 9.73534L7.482 9.77549L7.60725 9.82688L7.70842 9.86863C7.75981 9.8895 7.8128 9.91038 7.86419 9.93125C7.91236 9.95052 7.96214 9.9698 8.01192 9.98907C8.04886 10.0035 8.08579 10.0164 8.12272 10.0308C8.18696 10.0549 8.25119 10.0774 8.31382 10.1015L8.41016 10.1368C8.45513 10.1529 8.50009 10.1689 8.54666 10.185L8.65907 10.2235C8.71366 10.2412 8.76826 10.2604 8.82447 10.2781C8.88228 10.2974 8.94008 10.315 8.99789 10.3343C9.06855 10.3568 9.14081 10.3777 9.21147 10.4002C9.25964 10.4146 9.30782 10.4291 9.35439 10.4419C9.45073 10.4692 9.54708 10.4965 9.64343 10.5222C9.67876 10.5318 9.71248 10.5399 9.74781 10.5495C9.81365 10.5656 9.87949 10.5784 9.94533 10.5912C10.0208 10.6041 10.0963 10.6153 10.1717 10.6234C10.2745 10.6346 10.3757 10.641 10.4769 10.6426C10.5684 10.6442 10.6599 10.641 10.7498 10.6346C10.8366 10.6282 10.9217 10.6185 11.0052 10.6057C11.1208 10.588 11.2364 10.5623 11.3504 10.5318C11.4259 10.511 11.5014 10.4869 11.5752 10.4596C11.6427 10.4355 11.7101 10.4082 11.776 10.3777C11.8514 10.344 11.9269 10.3054 11.9992 10.2653C12.0345 10.246 12.0698 10.2251 12.1052 10.2026C12.1405 10.1818 12.1726 10.1593 12.2047 10.1384C12.2561 10.1031 12.3075 10.0677 12.3573 10.0292C12.4006 9.99709 12.4424 9.96337 12.4825 9.92804C12.5548 9.86542 12.6254 9.79797 12.6929 9.72732C12.7266 9.69199 12.7587 9.65666 12.7908 9.61973C12.831 9.57316 12.8711 9.52498 12.9081 9.47681C12.9386 9.43827 12.9675 9.39812 12.9964 9.35637C13.0767 9.24075 13.1505 9.12032 13.2164 8.99506L13.2919 8.84572L13.9631 7.50807L13.9711 7.49202C14.1927 7.01348 14.4946 6.58312 14.8656 6.21539Z'
        fill='#133C9A'
      />
    </svg>
  )
}

export function CordisxSystemMarkIcon(
  { className = 'cx-envelope-platform-svg' }: { readonly className?: string } = {},
) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true' data-brand-icon='cordisx'>
      <ellipse
        cx='8'
        cy='8'
        rx='5.75'
        ry='2.35'
        transform='rotate(-35 8 8)'
        stroke='currentColor'
        strokeWidth='1.35'
      />
      <ellipse
        cx='8'
        cy='8'
        rx='5.75'
        ry='2.35'
        transform='rotate(35 8 8)'
        stroke='currentColor'
        strokeWidth='1.35'
      />
      <circle cx='8' cy='8' r='1.35' fill='currentColor' />
    </svg>
  )
}

export function hasChannelBrandIcon(adapterId?: string): boolean {
  const lower = adapterId?.trim().toLowerCase()
  return lower === 'feishu' || lower === 'lark'
}

export function ChannelBrandIcon(
  { adapterId, className }: { readonly adapterId?: string; readonly className?: string },
) {
  if (hasChannelBrandIcon(adapterId)) return <FeishuBrandIcon className={className} />
  return null
}

function ChannelPlatformIcon({ adapterId }: { readonly adapterId?: string }) {
  if (hasChannelBrandIcon(adapterId)) return <FeishuBrandIcon />
  return <Icon name='host:chat' className='cx-envelope-icon' aria-hidden='true' />
}

export function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || !SAFE_AVATAR_URL_RE.test(trimmed)) return undefined
  return trimmed
}

export function readSenderAvatarUrl(sender: MessageEnvelopeSenderV1 | undefined): string | undefined {
  if (!sender || typeof sender !== 'object') return undefined
  return sanitizeAvatarUrl(Reflect.get(sender, 'avatarUrl') ?? Reflect.get(sender, 'avatar'))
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

function useAvatarCircleContent({
  name,
  id,
  avatarUrl,
}: {
  readonly name?: string
  readonly id?: string
  readonly avatarUrl?: string
}) {
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
  }, [avatarUrl])

  const initial = extractSenderInitial(name, id)
  const tone = resolveAvatarTone(id ?? name ?? initial)
  const showImage = Boolean(avatarUrl && !imgFailed)

  return {
    tone,
    showImage,
    node: showImage
      ? (
        <img
          className='cx-envelope-avatar-img'
          src={avatarUrl}
          alt=''
          referrerPolicy='no-referrer'
          onError={() => setImgFailed(true)}
        />
      )
      : <span className='cx-envelope-avatar-initial' aria-hidden='true'>{initial}</span>,
  }
}

function InlineAccountAvatar({
  name,
  id,
  avatarUrl,
}: {
  readonly name?: string
  readonly id?: string
  readonly avatarUrl?: string
}) {
  const { tone, showImage, node } = useAvatarCircleContent({ name, id, avatarUrl })
  return (
    <span
      className='cx-envelope-avatar cx-envelope-avatar-inline'
      data-avatar-tone={showImage ? undefined : String(tone)}
      aria-hidden='true'
    >
      {node}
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
  const { tone, showImage, node } = useAvatarCircleContent({ name, id, avatarUrl })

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
          {node}
        </span>
      )}
    </EnvelopeTooltip>
  )
}

export function MessageEnvelopeDetailPopover({
  parsed,
  t,
  align = 'end',
  delegatedTarget,
  onOpenSession,
  onCopyRedacted,
}: {
  readonly parsed: StructuredEnvelope
  readonly t: Copy
  readonly align?: 'start' | 'end'
  readonly delegatedTarget?: ResolvedDelegatedSessionTarget
  readonly onOpenSession?: (ref: Ref) => Promise<void> | void
  readonly onCopyRedacted?: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [accountCopied, setAccountCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const accountCopyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const detailViewLabel = t('envelope.details.view')
  const canJumpDelegated = Boolean(delegatedTarget && !delegatedTarget.isCurrentSession && onOpenSession)
  const delegatedPeerHint = delegatedTarget?.nodeId
    ? (delegatedTarget.peerLabel ?? defaultMeshNodeDisplayName(delegatedTarget.nodeId))
    : undefined

  useEffect(() => () => {
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current)
    if (accountCopyTimerRef.current !== undefined) clearTimeout(accountCopyTimerRef.current)
  }, [])

  const sections = buildEnvelopeDetailSections(parsed.header, t)
  const redactedRaw = redactEnvelopeContext(parsed.raw)
  const versionLabel = parsed.version === 2
    ? t('envelope.version.v2')
    : parsed.version === 1
    ? t('envelope.version.v1')
    : t('envelope.version.legacy')

  const handleCopyAccountId = (accountId: string) => {
    if (onCopyRedacted) {
      onCopyRedacted(accountId)
    } else {
      void writeTextToClipboard(accountId).catch(() => {})
    }
    setAccountCopied(true)
    if (accountCopyTimerRef.current !== undefined) clearTimeout(accountCopyTimerRef.current)
    accountCopyTimerRef.current = setTimeout(() => {
      accountCopyTimerRef.current = undefined
      setAccountCopied(false)
    }, 1500)
  }

  const handleCopyRaw = () => {
    if (onCopyRedacted) {
      onCopyRedacted(redactedRaw)
    } else {
      void writeTextToClipboard(redactedRaw).catch(() => {})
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
                  {parsed.header.kind === 'cordisx-user' && <CordisxSystemMarkIcon />}
                  <span className='cx-envelope-popover-title'>{resolveEnvelopeKindTitle(parsed.header, t)}</span>
                </span>
                <span className='cx-envelope-popover-version'>{versionLabel}</span>
              </header>

              {sections.map(section => {
                if (section.id === 'cordisx-user' && parsed.header.kind === 'cordisx-user') {
                  const acc = parsed.header.source?.account
                  const linked = parsed.header.source?.linkedIdentities
                  const accRoleLabel = formatCordisxAccountRole(acc?.role, t)
                  const accAvatarUrl = sanitizeAvatarUrl(acc?.avatarUrl)
                  return (
                    <section key={section.id} className='cx-envelope-section' data-envelope-section='cordisx-user'>
                      <h4 className='cx-envelope-section-title'>{section.title}</h4>
                      <dl className='cx-envelope-kv-list'>
                        <div className='cx-envelope-kv-row'>
                          <dt className='cx-envelope-kv-key'>{t('envelope.field.source')}</dt>
                          <dd className='cx-envelope-kv-val'>
                            {formatCordisxUserSourceLabel(parsed.header.source?.surface, t)}
                          </dd>
                        </div>
                        {acc && (
                          <>
                            <div className='cx-envelope-kv-row'>
                              <dt className='cx-envelope-kv-key'>{t('envelope.field.sender')}</dt>
                              <dd className='cx-envelope-kv-val cx-envelope-user-row'>
                                <InlineAccountAvatar
                                  name={acc.displayName}
                                  id={acc.id}
                                  avatarUrl={accAvatarUrl}
                                />
                                <span className='cx-envelope-user-name'>{acc.displayName ?? acc.id}</span>
                                {accRoleLabel && (
                                  <span className='cx-envelope-role-pill' data-role={acc.role}>
                                    {accRoleLabel}
                                  </span>
                                )}
                              </dd>
                            </div>
                            <div className='cx-envelope-kv-row'>
                              <dt className='cx-envelope-kv-key'>{t('envelope.field.account.id')}</dt>
                              <dd className='cx-envelope-kv-val cx-envelope-id-copy-row'>
                                <code className='cx-envelope-kv-mono'>{acc.id}</code>
                                <button
                                  type='button'
                                  className='cx-envelope-inline-copy'
                                  data-envelope-account-copy='true'
                                  aria-label={accountCopied ? t('envelope.account.copied') : t('envelope.account.copy')}
                                  title={accountCopied ? t('envelope.account.copied') : t('envelope.account.copy')}
                                  onClick={() => handleCopyAccountId(acc.id)}
                                >
                                  <Icon name='host:copy' className='cx-envelope-detail-icon' aria-hidden='true' />
                                  {accountCopied && (
                                    <span className='cx-envelope-inline-copy-done'>{t('envelope.account.copied')}</span>
                                  )}
                                </button>
                              </dd>
                            </div>
                            {acc.authProvider && (
                              <div className='cx-envelope-kv-row'>
                                <dt className='cx-envelope-kv-key'>{t('envelope.field.auth.provider')}</dt>
                                <dd className='cx-envelope-kv-val cx-envelope-provider-val'>
                                  {hasChannelBrandIcon(acc.authProvider) && (
                                    <ChannelBrandIcon adapterId={acc.authProvider} />
                                  )}
                                  <span>{formatIdentityProviderLabel(acc.authProvider, t)}</span>
                                </dd>
                              </div>
                            )}
                          </>
                        )}
                        {linked && linked.length > 0 && (
                          <div className='cx-envelope-kv-row'>
                            <dt className='cx-envelope-kv-key'>{t('envelope.field.linked.identities')}</dt>
                            <dd className='cx-envelope-kv-val'>
                              <ul className='cx-envelope-linked-list' data-envelope-linked-identities='true'>
                                {linked.map((item, idx) => (
                                  <li
                                    key={`${item.provider}-${item.subject}-${idx}`}
                                    className='cx-envelope-linked-item'
                                  >
                                    {hasChannelBrandIcon(item.provider)
                                      ? <ChannelBrandIcon adapterId={item.provider} />
                                      : <Icon name='host:chat' className='cx-envelope-icon' aria-hidden='true' />}
                                    <span className='cx-envelope-linked-text'>
                                      {formatIdentityProviderLabel(item.provider, t)}
                                      {' · '}
                                      <code className='cx-envelope-kv-mono'>{item.subject}</code>
                                      {item.displayName ? ` (${item.displayName})` : ''}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </dd>
                          </div>
                        )}
                      </dl>
                    </section>
                  )
                }
                return (
                  <section key={section.id} className='cx-envelope-section' data-envelope-section={section.id}>
                    <h4 className='cx-envelope-section-title'>{section.title}</h4>
                    <dl className='cx-envelope-kv-list'>
                      {section.entries.map((entry, idx) => (
                        <div key={`${section.id}-${idx}-${entry.key}`} className='cx-envelope-kv-row'>
                          <dt className='cx-envelope-kv-key'>{entry.key}</dt>
                          {section.id === 'delegated' && idx === 0 && canJumpDelegated && delegatedTarget
                            ? (
                              <dd className='cx-envelope-kv-val'>
                                <button
                                  type='button'
                                  className='cx-envelope-session-link'
                                  data-envelope-delegated-popover-jump='true'
                                  data-envelope-delegated-node={delegatedTarget.nodeId}
                                  aria-label={`${t('envelope.delegated.open.prefix')}${
                                    delegatedTarget.title ?? delegatedTarget.sessionId
                                  }${delegatedPeerHint ? ` · ${delegatedPeerHint}` : ''}`}
                                  onClick={event => {
                                    event.stopPropagation()
                                    setOpen(false)
                                    void onOpenSession!(delegatedTarget.ref)
                                  }}
                                >
                                  <span className='cx-envelope-session-link-main'>
                                    {delegatedTarget.title && (
                                      <span className='cx-envelope-session-link-title'>{delegatedTarget.title}</span>
                                    )}
                                    <span className='cx-envelope-session-link-id cx-envelope-kv-mono'>
                                      {delegatedTarget.sessionId}
                                    </span>
                                  </span>
                                  <span className='cx-envelope-session-link-cta' aria-hidden='true'>
                                    {t('envelope.delegated.open.action')} ↗
                                  </span>
                                </button>
                              </dd>
                            )
                            : (
                              <dd
                                className={entry.mono ? 'cx-envelope-kv-val cx-envelope-kv-mono' : 'cx-envelope-kv-val'}
                              >
                                {entry.value}
                              </dd>
                            )}
                        </div>
                      ))}
                    </dl>
                  </section>
                )
              })}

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
  currentSessionRef,
  delegatedSessionLookup,
  onOpenSession,
  onCopyRedacted,
}: {
  readonly parsed: StructuredEnvelope
  readonly t: Copy
  readonly currentSessionRef?: Ref
  readonly delegatedSessionLookup?: DelegatedSessionLookup
  readonly onOpenSession?: (ref: Ref) => Promise<void> | void
  readonly onCopyRedacted?: (text: string) => void
}) {
  const { header } = parsed
  const ch = header.source?.channel
  const sender = header.source?.sender
  const originSession = header.source?.originSession
  const chatroom = header.source?.chatroom
  const origin = header.source?.origin
  const cordisxAccount = header.source?.account
  const cordisxAccountAvatarUrl = sanitizeAvatarUrl(cordisxAccount?.avatarUrl)
  const cordisxAccountRole = formatCordisxAccountRole(cordisxAccount?.role, t)
  const cordisxAccountLabel = cordisxAccount?.displayName ?? cordisxAccount?.id
  const cordisxAccountTooltip = cordisxAccountLabel
    ? (cordisxAccountRole ? `${cordisxAccountLabel} · ${cordisxAccountRole}` : cordisxAccountLabel)
    : undefined
  const delegatedTarget = header.kind === 'agent-delegated'
    ? resolveDelegatedSessionTarget({
      header,
      sessionLookup: delegatedSessionLookup,
      currentSessionRef,
    })
    : undefined
  const canJumpDelegated = Boolean(delegatedTarget && !delegatedTarget.isCurrentSession && onOpenSession)
  const delegatedPeerHint = delegatedTarget?.nodeId
    ? (delegatedTarget.peerLabel ?? defaultMeshNodeDisplayName(delegatedTarget.nodeId))
    : undefined
  const delegatedJumpLabel = delegatedTarget
    ? `${t('envelope.delegated.open.prefix')}${delegatedTarget.title ?? truncateEnvelopeId(delegatedTarget.sessionId)}${
      delegatedPeerHint ? ` · ${delegatedPeerHint}` : ''
    }`
    : undefined

  const channelLabel = ch?.platform ?? ch?.adapterId
  const senderLabel = sender?.name ?? sender?.id
  const explicitAvatarUrl = readSenderAvatarUrl(sender)
  const senderAvatarUrl = useResolvedChannelSenderAvatar(ch, sender, explicitAvatarUrl)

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
            canJumpDelegated && delegatedTarget && delegatedJumpLabel
              ? (
                <EnvelopeTooltip label={delegatedJumpLabel}>
                  {tooltipId => (
                    <button
                      type='button'
                      className='cx-envelope-glyph cx-envelope-glyph-action'
                      data-envelope-delegated-icon='true'
                      data-envelope-delegated-jump='true'
                      data-envelope-delegated-node={delegatedTarget.nodeId}
                      aria-label={delegatedJumpLabel}
                      aria-describedby={tooltipId}
                      onClick={event => {
                        event.stopPropagation()
                        void onOpenSession!(delegatedTarget.ref)
                      }}
                    >
                      <Icon name='relationship' className='cx-envelope-icon' aria-hidden='true' />
                    </button>
                  )}
                </EnvelopeTooltip>
              )
              : (
                <EnvelopeTooltip
                  label={originSession
                    ? `${t('envelope.delegated')} · ${
                      delegatedTarget?.title ?? originSession.label ?? originSession.sessionId
                    }${delegatedPeerHint ? ` · ${delegatedPeerHint}` : ''}`
                    : t('envelope.delegated')}
                >
                  {tooltipId => (
                    <span
                      className='cx-envelope-glyph'
                      data-envelope-delegated-icon='true'
                      data-envelope-delegated-node={delegatedTarget?.nodeId}
                      role='img'
                      tabIndex={0}
                      aria-label={originSession
                        ? `${t('envelope.delegated')} · ${
                          delegatedTarget?.title ?? originSession.label ?? truncateEnvelopeId(originSession.sessionId)
                        }${delegatedPeerHint ? ` · ${delegatedPeerHint}` : ''}`
                        : t('envelope.delegated')}
                      aria-describedby={tooltipId}
                    >
                      <Icon name='relationship' className='cx-envelope-icon' aria-hidden='true' />
                    </span>
                  )}
                </EnvelopeTooltip>
              )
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

          {header.kind === 'cordisx-user' && (
            <>
              <EnvelopeTooltip label={t('envelope.cordisx.internal')}>
                {tooltipId => (
                  <span
                    className='cx-envelope-glyph cx-envelope-cordisx-mark'
                    data-envelope-cordisx-icon='true'
                    role='img'
                    tabIndex={0}
                    aria-label={t('envelope.cordisx.internal')}
                    aria-describedby={tooltipId}
                  >
                    <CordisxSystemMarkIcon />
                  </span>
                )}
              </EnvelopeTooltip>
              {cordisxAccount && cordisxAccountTooltip && (
                <SenderAvatar
                  name={cordisxAccount.displayName}
                  id={cordisxAccount.id}
                  avatarUrl={cordisxAccountAvatarUrl}
                  tooltipLabel={cordisxAccountTooltip}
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

        <MessageEnvelopeDetailPopover
          parsed={parsed}
          t={t}
          delegatedTarget={delegatedTarget}
          onOpenSession={onOpenSession}
          onCopyRedacted={onCopyRedacted}
        />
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
  continuedFromInterrupted = false,
  onCopyRedacted,
}: {
  readonly parsed: StructuredEnvelope
  readonly t: Copy
  readonly continuedFromInterrupted?: boolean
  readonly onCopyRedacted?: (text: string) => void
}) {
  const { header } = parsed
  if (header.kind === 'host-notice' && header.notice?.code === CONTINUE_INTERRUPTED_NOTICE_CODE) {
    const label = header.summary?.title
      || (continuedFromInterrupted
        ? t('envelope.notice.interrupted.continued')
        : t('envelope.notice.continue.interrupted'))
    return (
      <div
        className='cx-envelope-notice-row cx-envelope-continue-divider'
        data-envelope-kind={header.kind}
        data-notice-code={CONTINUE_INTERRUPTED_NOTICE_CODE}
        data-continued-from-interrupted={continuedFromInterrupted ? 'true' : undefined}
        data-tone='neutral'
        role='note'
        aria-label={label}
      >
        <span className='cx-envelope-continue-line' aria-hidden='true' />
        <span className='cx-envelope-continue-label'>{label}</span>
        <span className='cx-envelope-continue-line' aria-hidden='true' />
      </div>
    )
  }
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
