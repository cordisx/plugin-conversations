import {
  MESSAGE_ORIGIN_PREFIX,
  type MessageOriginMetadataV1,
  parseOriginMessage,
} from '@cordisx/protocol/message-origin/v1'
import { parseLegacyMessageEnvelope } from './message-envelope-legacy.js'
import { LONE_SURROGATE_RE, UNSAFE_CHAR_RE, validateEnvelopeHeader } from './message-envelope-validate.js'

export const MESSAGE_ENVELOPE_PREFIX = '@cordisx/message/2 ' as const
export const MESSAGE_ENVELOPE_CONTRACT = 'cordisx.message-envelope/v1' as const
export const MESSAGE_ENVELOPE_MAX_HEADER_LENGTH = 16_384 as const
export const CONTINUE_INTERRUPTED_NOTICE_CODE = 'turn.continue-interrupted' as const

export type MessageEnvelopeKindV1 =
  | 'channel-incoming'
  | 'channel-reaction'
  | 'host-notice'
  | 'agent-delegated'
  | 'continuation'
  | 'chatroom-assignment'
  | 'cordisx-user'
  | 'origin-tagged'
  | 'custom'

export type MessageEnvelopeConversationKindV1 = 'direct' | 'group' | 'thread' | 'unknown'
export type MessageEnvelopeFileKind = 'image' | 'file' | 'audio' | 'video' | 'reference'
export type MessageEnvelopeFileStatus = 'ready' | 'unavailable'
export type MessageEnvelopeToneV1 = 'neutral' | 'info' | 'warning'

export interface MessageEnvelopeChannelSourceV1 {
  readonly adapterId: string
  readonly platform?: string
  readonly accountId?: string
  readonly tenantId?: string
  readonly conversationId?: string
  readonly conversationKind?: MessageEnvelopeConversationKindV1
  readonly conversationName?: string
  readonly threadId?: string
  readonly messageId?: string
  readonly eventId?: string
}

export interface MessageEnvelopeSenderV1 {
  readonly id?: string
  readonly name?: string
  readonly role?: string
  readonly avatarUrl?: string
  readonly mentionedBot?: boolean
}

export interface MessageEnvelopeOriginSessionV1 {
  readonly runtimeId?: string
  readonly providerId?: string
  readonly nodeId?: string
  readonly sessionId: string
  readonly turnId?: string
  readonly label?: string
}

export interface MessageEnvelopeChatroomSourceV1 {
  readonly roomId: string
  readonly memberId?: string
  readonly label?: string
  readonly role?: string
  readonly runId?: string
}

export type MessageEnvelopeCordisxAccountRoleV1 = 'admin' | 'member' | 'viewer'

export interface MessageEnvelopeCordisxAccountV1 {
  readonly id: string
  readonly displayName?: string
  readonly role?: MessageEnvelopeCordisxAccountRoleV1
  readonly avatarUrl?: string
  readonly authProvider?: string
}

export interface MessageEnvelopeLinkedIdentityV1 {
  readonly provider: string
  readonly subject: string
  readonly displayName?: string
}

export interface MessageEnvelopeSourceV1 {
  readonly channel?: MessageEnvelopeChannelSourceV1
  readonly sender?: MessageEnvelopeSenderV1
  readonly originSession?: MessageEnvelopeOriginSessionV1
  readonly chatroom?: MessageEnvelopeChatroomSourceV1
  readonly origin?: MessageOriginMetadataV1
  readonly surface?: string
  readonly account?: MessageEnvelopeCordisxAccountV1
  readonly linkedIdentities?: readonly MessageEnvelopeLinkedIdentityV1[]
}

export interface MessageEnvelopeFileV1 {
  readonly name: string
  readonly path?: string
  readonly mediaType?: string
  readonly size?: number
  readonly kind: MessageEnvelopeFileKind
  readonly status?: MessageEnvelopeFileStatus
}

export interface MessageEnvelopeQuotedV1 {
  readonly messageId?: string
  readonly parentId?: string
  readonly senderId?: string
  readonly senderName?: string
  readonly excerpt?: string
  readonly sentAt?: string
}

export interface MessageEnvelopeMentionV1 {
  readonly id: string
  readonly name?: string
  readonly key?: string
}

export interface MessageEnvelopeNoticeV1 {
  readonly code: string
  readonly reminder?: number
  readonly finishSeconds?: number
}

export interface MessageEnvelopeSummaryV1 {
  readonly title?: string
  readonly subtitle?: string
  readonly tone?: MessageEnvelopeToneV1
}

export interface MessageEnvelopeDetailEntryV1 {
  readonly key: string
  readonly value: string
  readonly mono?: boolean
}

export interface MessageEnvelopeDetailSectionV1 {
  readonly id: string
  readonly title: string
  readonly entries: readonly MessageEnvelopeDetailEntryV1[]
}

export interface MessageEnvelopeDetailsV1 {
  readonly channelConfig?: {
    readonly autoReplyEnabled?: boolean
    readonly replyMode?: string
    readonly fallbackMode?: string
    readonly routingPolicy?: string
    readonly profile?: string
  }
  readonly persona?: {
    readonly personaId?: string
    readonly name?: string
    readonly revision?: string
    readonly styleSummary?: string
  }
  readonly memory?: {
    readonly action?: string
    readonly status?: string
    readonly audience?: string
    readonly recordCount?: number
    readonly records?: readonly {
      readonly id?: string
      readonly title: string
      readonly kind?: string
    }[]
  }
  readonly continuation?: {
    readonly mode?: string
    readonly sourceSessionId?: string
    readonly sourceRuntime?: string
    readonly goal?: string
    readonly remaining?: string
  }
  readonly reaction?: {
    readonly action: string
    readonly emojiType: string
    readonly targetMessageId?: string
    readonly targetExcerpt?: string
  }
  readonly sections?: readonly MessageEnvelopeDetailSectionV1[]
}

export interface MessageEnvelopeHeaderV1 {
  readonly v: 1
  readonly kind: MessageEnvelopeKindV1
  readonly customKind?: string
  readonly contextLength?: number
  readonly operationId?: string
  readonly receivedAt?: string
  readonly source?: MessageEnvelopeSourceV1
  readonly files?: readonly MessageEnvelopeFileV1[]
  readonly quoted?: MessageEnvelopeQuotedV1
  readonly mentions?: readonly MessageEnvelopeMentionV1[]
  readonly notice?: MessageEnvelopeNoticeV1
  readonly summary?: MessageEnvelopeSummaryV1
  readonly details?: MessageEnvelopeDetailsV1
}

export interface MessageEnvelopeFormatInputV1 {
  readonly header: Omit<MessageEnvelopeHeaderV1, 'v' | 'contextLength'> & { readonly v?: 1 }
  readonly context?: string
  readonly body?: string
}

export type ParsedMessageEnvelope =
  | {
    readonly version: 2
    readonly contract: typeof MESSAGE_ENVELOPE_CONTRACT
    readonly raw: string
    readonly header: MessageEnvelopeHeaderV1
    readonly context: string
    readonly body: string
  }
  | {
    readonly version: 1
    readonly contract: typeof MESSAGE_ENVELOPE_CONTRACT
    readonly raw: string
    readonly header: MessageEnvelopeHeaderV1
    readonly context: ''
    readonly body: string
  }
  | {
    readonly version: 'legacy'
    readonly contract: typeof MESSAGE_ENVELOPE_CONTRACT
    readonly raw: string
    readonly header: MessageEnvelopeHeaderV1
    readonly context: string
    readonly body: string
  }
  | {
    readonly version: 'plain'
    readonly raw: string
    readonly body: string
    readonly malformed?: true
  }

/**
 * Format a canonical `@cordisx/message/2 ` structured message envelope.
 * LF-normalizes `context`, computes exact UTF-16 `contextLength`, and validates via parser fail-closed rules.
 */
export function formatMessageEnvelope(input: MessageEnvelopeFormatInputV1): string {
  const normalizedContext = (input.context ?? '').replace(/\r\n?/gu, '\n')
  const body = input.body ?? ''
  if (typeof body !== 'string') throw new TypeError('Expected message body string')

  const wireHeader: Record<string, unknown> = {
    v: 1,
    ...input.header,
  }
  wireHeader.v = 1
  delete wireHeader.contextLength
  if (normalizedContext.length > 0) {
    wireHeader.contextLength = normalizedContext.length
  }

  const headerLine = MESSAGE_ENVELOPE_PREFIX + JSON.stringify(wireHeader)
  if (headerLine.length > MESSAGE_ENVELOPE_MAX_HEADER_LENGTH) {
    throw new TypeError('Message envelope header exceeds maximum length')
  }

  const raw = normalizedContext.length > 0
    ? (body.length > 0 ? `${headerLine}\n${normalizedContext}\n\n${body}` : `${headerLine}\n${normalizedContext}`)
    : `${headerLine}\n${body}`

  const verified = parseMessageEnvelope(raw, { legacy: false })
  if (verified.version !== 2) throw new TypeError('Invalid message envelope header')
  return raw
}

/**
 * Append additional LLM-only instructions inside an existing `@cordisx/message/2 ` envelope's context block,
 * incrementing `contextLength` while preserving header metadata and verbatim human `body`.
 */
export function appendEnvelopeContext(raw: string, extraContext: string): string {
  const parsed = parseMessageEnvelope(raw, { legacy: false })
  if (parsed.version !== 2) throw new TypeError('Expected a valid @cordisx/message/2 envelope')
  const normalizedExtra = extraContext.replace(/\r\n?/gu, '\n')
  if (!normalizedExtra) return raw
  const nextContext = parsed.context ? `${parsed.context}\n${normalizedExtra}` : normalizedExtra
  return formatMessageEnvelope({
    header: parsed.header,
    context: nextContext,
    body: parsed.body,
  })
}

/**
 * Redact ephemeral Host capability tokens (`--context <hex>`, `--context=<hex>`, `progressToken`)
 * before displaying raw envelope text in secondary UI inspection. Idempotent.
 */
export function redactEnvelopeContext(text: string): string {
  if (!text) return ''
  return text
    .replace(
      /(--context(?:\s+|=))(?:'[A-Za-z0-9._-]{12,}'|"[A-Za-z0-9._-]{12,}"|[A-Za-z0-9._-]{12,})/gu,
      '$1[redacted]',
    )
    .replace(
      /("?progressToken"?\s*:\s*)(?:"(?!\[redacted\]")[^"]*"|'(?!\[redacted\]')[^']*'|(?!\[redacted\])[A-Za-z0-9._:-]{6,})/gu,
      '$1"[redacted]"',
    )
}

/**
 * 3-tier fail-closed parser for CordisX structured message envelopes:
 * - Tier 1: `@cordisx/message/2 ` (strict header + exact-length context fencing)
 * - Tier 2: `@cordisx/message/1 ` (delegated to `@cordisx/protocol/message-origin/v1`)
 * - Tier 3: Strict structural legacy recognizers for all 6 historical transcript formats (opt-out via `legacy: false`)
 */
export function parseMessageEnvelope(
  raw: string,
  options?: { readonly legacy?: boolean },
): ParsedMessageEnvelope {
  if (typeof raw !== 'string') throw new TypeError('Expected message text')

  // Tier 1: @cordisx/message/2
  if (raw.startsWith(MESSAGE_ENVELOPE_PREFIX)) {
    const end = raw.slice(0, MESSAGE_ENVELOPE_MAX_HEADER_LENGTH + 1).indexOf('\n')
    if (end < 0) return { version: 'plain', raw, body: raw, malformed: true }
    const headerSlice = raw.slice(MESSAGE_ENVELOPE_PREFIX.length, end)
    if (UNSAFE_CHAR_RE.test(headerSlice) || LONE_SURROGATE_RE.test(headerSlice)) {
      return { version: 'plain', raw, body: raw, malformed: true }
    }
    try {
      const parsedJson: unknown = JSON.parse(headerSlice)
      const validated = validateEnvelopeHeader(parsedJson)
      if (!validated) return { version: 'plain', raw, body: raw, malformed: true }
      const rest = raw.slice(end + 1)
      const ctxLen = validated.contextLength
      if (ctxLen === 0) {
        return {
          version: 2,
          contract: MESSAGE_ENVELOPE_CONTRACT,
          raw,
          header: validated.header,
          context: '',
          body: rest,
        }
      }
      if (rest.length < ctxLen) return { version: 'plain', raw, body: raw, malformed: true }
      const context = rest.slice(0, ctxLen)
      if (rest.length === ctxLen) {
        return {
          version: 2,
          contract: MESSAGE_ENVELOPE_CONTRACT,
          raw,
          header: validated.header,
          context,
          body: '',
        }
      }
      if (!rest.startsWith('\n\n', ctxLen)) return { version: 'plain', raw, body: raw, malformed: true }
      return {
        version: 2,
        contract: MESSAGE_ENVELOPE_CONTRACT,
        raw,
        header: validated.header,
        context,
        body: rest.slice(ctxLen + 2),
      }
    } catch {
      return { version: 'plain', raw, body: raw, malformed: true }
    }
  }

  // Tier 2: @cordisx/message/1
  if (raw.startsWith(MESSAGE_ORIGIN_PREFIX)) {
    const v1 = parseOriginMessage(raw)
    if (!v1.metadata) return { version: 'plain', raw, body: raw, malformed: true }
    return {
      version: 1,
      contract: MESSAGE_ENVELOPE_CONTRACT,
      raw,
      header: {
        v: 1,
        kind: 'origin-tagged',
        source: { origin: v1.metadata },
      },
      context: '',
      body: v1.body,
    }
  }

  // Any other `@cordisx/message/` prefix fails closed as malformed literal (never falls through to Tier 3).
  if (raw.startsWith('@cordisx/message/')) {
    return { version: 'plain', raw, body: raw, malformed: true }
  }

  // Tier 3: Legacy structural recognizers
  if (options?.legacy !== false) {
    const legacy = parseLegacyMessageEnvelope(raw)
    if (legacy) {
      return {
        version: 'legacy',
        contract: MESSAGE_ENVELOPE_CONTRACT,
        raw,
        header: legacy.header,
        context: legacy.context,
        body: legacy.body,
      }
    }
  }

  return { version: 'plain', raw, body: raw }
}

/** True for Host system notices / lifecycle handoffs / reactions that are NOT primary user utterances. */
export function isSystemNoticeEnvelope(parsed: ParsedMessageEnvelope): boolean {
  if (parsed.version === 'plain') return false
  return (
    parsed.header.kind === 'host-notice'
    || parsed.header.kind === 'continuation'
    || parsed.header.kind === 'channel-reaction'
  )
}

/** Build a canonical `@cordisx/message/2` `host-notice` envelope for continuing an interrupted turn. */
export function buildContinueInterruptedEnvelope(
  promptText: string,
  options?: { readonly operationId?: string },
): string {
  const operationId = options?.operationId?.trim()
  return formatMessageEnvelope({
    header: {
      kind: 'host-notice',
      ...(operationId ? { operationId } : {}),
      notice: { code: CONTINUE_INTERRUPTED_NOTICE_CODE },
      summary: { tone: 'neutral' },
    },
    body: promptText,
  })
}

/** Build a continue-interrupted notice envelope stamped with a fresh `operationId`. */
export const buildContinueInterruptedNotice = (promptText: string): string =>
  buildContinueInterruptedEnvelope(promptText, { operationId: crypto.randomUUID() })

/** True when a parsed envelope is a `host-notice` with `notice.code === 'turn.continue-interrupted'`. */
export function isContinueInterruptedEnvelope(parsed: ParsedMessageEnvelope): boolean {
  return (
    parsed.version !== 'plain'
    && parsed.header.kind === 'host-notice'
    && parsed.header.notice?.code === CONTINUE_INTERRUPTED_NOTICE_CODE
  )
}

/** Extract the structured `notice.code` and optional `operationId` from a system notice message. */
export function readSystemNoticeMatchKey(raw: string | undefined): {
  readonly code: string
  readonly operationId?: string
} | undefined {
  if (!raw) return undefined
  const parsed = parseMessageEnvelope(raw)
  if (!isSystemNoticeEnvelope(parsed) || parsed.version === 'plain') return undefined
  const code = parsed.header.notice?.code
  if (!code) return undefined
  return {
    code,
    ...(parsed.header.operationId ? { operationId: parsed.header.operationId } : {}),
  }
}

/** True when a parsed envelope carries provenance metadata (keeps intermediate messages visible in turn folding). */
export function hasEnvelopeProvenance(parsed: ParsedMessageEnvelope): boolean {
  if (parsed.version === 'plain') return false
  const src = parsed.header.source
  return Boolean(
    src?.channel
      || src?.sender
      || src?.originSession
      || src?.chatroom
      || src?.origin
      || src?.account
      || src?.surface
      || (src?.linkedIdentities && src.linkedIdentities.length > 0),
  )
}

/** Human-readable single-line provenance caption used in quotes, annotations, copy metadata, and Markdown export. */
export function formatEnvelopeOriginSummary(parsed: ParsedMessageEnvelope): string | undefined {
  if (parsed.version === 'plain') return undefined
  const { header } = parsed
  if (header.source?.origin) {
    const meta = header.source.origin
    const fields = ['source', 'sender', 'chat'] as const
    const parts = fields.flatMap(field => {
      const who = meta[field]
      return who ? [who.label && who.label !== who.id ? `${who.label} (${who.id})` : who.id] : []
    })
    return parts.length > 0 ? parts.join(' · ') : undefined
  }
  if (header.kind === 'channel-incoming' || header.kind === 'channel-reaction') {
    const ch = header.source?.channel
    const sender = header.source?.sender
    const parts = [
      ch?.platform ?? ch?.adapterId,
      sender?.name ?? sender?.id,
      ch?.conversationName,
    ].filter((v): v is string => Boolean(v))
    return parts.length > 0 ? parts.join(' · ') : undefined
  }
  if (header.kind === 'agent-delegated') {
    const os = header.source?.originSession
    const idPart = os?.label ?? os?.sessionId
    return idPart ? `delegated · ${idPart}` : 'delegated'
  }
  if (header.kind === 'chatroom-assignment') {
    const cr = header.source?.chatroom
    if (!cr) return 'chatroom'
    const member = cr.label ?? cr.memberId
    const rolePart = cr.role ? ` (${cr.role})` : ''
    return member ? `${member}${rolePart}` : cr.roomId
  }
  if (header.kind === 'cordisx-user') {
    const acc = header.source?.account
    const who = acc?.displayName ?? acc?.id
    const surface = header.source?.surface
    const parts = [
      surface ? `CordisX (${surface})` : 'CordisX',
      who,
    ].filter((v): v is string => Boolean(v))
    return parts.join(' · ')
  }
  return header.summary?.title
}

/** Structured Markdown origin metadata lines for session Markdown export (preserving v1 exact format). */
export function formatEnvelopeMarkdownMetaLines(parsed: ParsedMessageEnvelope): readonly string[] {
  if (parsed.version === 'plain') return []
  const { header } = parsed
  if (header.source?.origin) {
    const meta = header.source.origin
    const lines: string[] = []
    for (const field of ['source', 'sender', 'chat'] as const) {
      const who = meta[field]
      if (!who) continue
      const label = field === 'source' ? 'Source' : field === 'sender' ? 'Sender' : 'Chat'
      const val = who.label && who.label !== who.id ? `${who.label} (${who.id})` : who.id
      lines.push(`> ${label}: ${val}`)
    }
    return lines
  }
  if (header.kind === 'channel-incoming') {
    const lines: string[] = []
    const ch = header.source?.channel
    const sender = header.source?.sender
    if (ch) lines.push(`> Source: ${ch.platform ?? ch.adapterId}`)
    if (sender?.name || sender?.id) {
      const val = sender.name && sender.id && sender.name !== sender.id
        ? `${sender.name} (${sender.id})`
        : (sender.name ?? sender.id!)
      lines.push(`> Sender: ${val}`)
    }
    if (ch?.conversationName || ch?.conversationId) {
      const val = ch.conversationName && ch.conversationId && ch.conversationName !== ch.conversationId
        ? `${ch.conversationName} (${ch.conversationId})`
        : (ch.conversationName ?? ch.conversationId!)
      lines.push(`> Chat: ${val}`)
    }
    return lines
  }
  if (header.kind === 'agent-delegated') {
    const os = header.source?.originSession
    return [os?.sessionId ? `> Delegated from: ${os.label ?? os.sessionId}` : '> Delegated input']
  }
  if (header.kind === 'chatroom-assignment') {
    const cr = header.source?.chatroom
    if (!cr) return []
    const who = cr.label ?? cr.memberId ?? cr.roomId
    return [`> Chatroom: ${who}${cr.role ? ` (${cr.role})` : ''}`]
  }
  if (header.kind === 'cordisx-user') {
    const lines: string[] = []
    const surface = header.source?.surface
    lines.push(`> Source: CordisX${surface ? ` (${surface})` : ''}`)
    const acc = header.source?.account
    if (acc) {
      const val = acc.displayName && acc.displayName !== acc.id
        ? `${acc.displayName} (${acc.id})`
        : acc.id
      lines.push(`> Sender: ${val}`)
    }
    return lines
  }
  return []
}
