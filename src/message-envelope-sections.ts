import type { Copy } from './locales.js'
import { parseMeshProviderId } from './mesh-peer-meta.js'
import {
  CONTINUE_INTERRUPTED_NOTICE_CODE,
  type MessageEnvelopeDetailEntryV1,
  type MessageEnvelopeHeaderV1,
} from './message-envelope.js'

export type EnvelopeDetailSection = {
  readonly id: string
  readonly title: string
  readonly entries: readonly MessageEnvelopeDetailEntryV1[]
}

const FEISHU_EMOJI_GLYPHS: Readonly<Record<string, string>> = {
  THUMBSUP: '👍',
  THUMBSDOWN: '👎',
  OK: '👌',
  HEART: '❤️',
  SMILE: '😊',
  CLAP: '👏',
  DONE: '✅',
  CHECKMARK: '✅',
  FIRE: '🔥',
  JIAYI: '+1',
  THANKS: '🙏',
  JOYFUL: '😄',
  THINKING: '🤔',
  EYES: '👀',
  PARTY: '🎉',
}

export function formatEnvelopeByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function truncateEnvelopeId(value: string, max = 18): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1)}…`
}

export function formatEnvelopeConversationKind(kind: string | undefined, t: Copy): string | undefined {
  if (kind === 'direct') return t('envelope.conv.direct')
  if (kind === 'group') return t('envelope.conv.group')
  if (kind === 'thread') return t('envelope.conv.thread')
  if (kind === 'unknown') return t('envelope.conv.unknown')
  return kind
}

export function formatEnvelopeContinuationMode(mode: string | undefined, t: Copy): string {
  if (mode === 'preparation') return t('envelope.continuation.preparation')
  if (mode === 'live-handoff') return t('envelope.continuation.live')
  if (mode === 'checkpoint') return t('envelope.continuation.checkpoint')
  if (mode === 'runtime-handoff') return t('envelope.continuation.runtime')
  return mode ?? t('envelope.continuation.checkpoint')
}

export function formatEnvelopeEmojiLabel(emojiType: string): string {
  const glyph = FEISHU_EMOJI_GLYPHS[emojiType.toUpperCase()]
  return glyph ? `${glyph} (${emojiType})` : emojiType
}

export function formatCordisxAccountRole(role: string | undefined, t: Copy): string | undefined {
  if (role === 'admin') return t('envelope.role.admin')
  if (role === 'member') return t('envelope.role.member')
  if (role === 'viewer') return t('envelope.role.viewer')
  return role
}

export function formatIdentityProviderLabel(provider: string, t: Copy): string {
  const lower = provider.trim().toLowerCase()
  if (lower === 'feishu') return t('envelope.provider.feishu')
  if (lower === 'lark') return t('envelope.provider.lark')
  return provider
}

export function formatCordisxUserSourceLabel(surface: string | undefined, t: Copy): string {
  const normalized = surface?.trim().toLowerCase()
  if (!normalized || normalized === 'web') return t('envelope.cordisx.source.web')
  return `${t('envelope.cordisx.source.other')} · ${surface}`
}

export function resolveEnvelopeKindTitle(header: MessageEnvelopeHeaderV1, t: Copy): string {
  if (header.summary?.title) return header.summary.title
  switch (header.kind) {
    case 'channel-incoming':
      return t('envelope.channel')
    case 'channel-reaction':
      return t('envelope.section.reaction')
    case 'host-notice':
      return header.notice?.code === CONTINUE_INTERRUPTED_NOTICE_CODE
        ? t('envelope.notice.continue.interrupted')
        : header.notice?.code === 'channel-progress-reminder'
        ? t('envelope.notice.progress')
        : t('envelope.notice.generic')
    case 'agent-delegated':
      return t('envelope.delegated')
    case 'continuation':
      return t('envelope.continuation')
    case 'chatroom-assignment':
      return t('envelope.chatroom')
    case 'cordisx-user':
      return t('envelope.cordisx.user.title')
    case 'origin-tagged':
      return t('envelope.section.origin')
    case 'custom':
      return header.customKind ?? t('envelope.details')
  }
}

export function buildEnvelopeDetailSections(
  header: MessageEnvelopeHeaderV1,
  t: Copy,
): readonly EnvelopeDetailSection[] {
  const sections: EnvelopeDetailSection[] = []
  const ch = header.source?.channel
  const cfg = header.details?.channelConfig

  // 1. Channel & routing configuration
  const channelEntries: MessageEnvelopeDetailEntryV1[] = []
  if (ch?.platform || ch?.adapterId) {
    channelEntries.push({
      key: t('envelope.field.platform'),
      value: ch.platform && ch.adapterId && ch.platform !== ch.adapterId
        ? `${ch.platform} (${ch.adapterId})`
        : (ch.platform ?? ch.adapterId),
    })
  }
  if (ch?.accountId) channelEntries.push({ key: t('envelope.field.account'), value: ch.accountId, mono: true })
  if (ch?.tenantId) channelEntries.push({ key: t('envelope.field.tenant'), value: ch.tenantId, mono: true })
  if (ch?.conversationKind) {
    channelEntries.push({
      key: t('envelope.field.conv.kind'),
      value: formatEnvelopeConversationKind(ch.conversationKind, t) ?? ch.conversationKind,
    })
  }
  if (ch?.conversationName) {
    channelEntries.push({ key: t('envelope.field.conv.name'), value: ch.conversationName })
  }
  if (ch?.conversationId) {
    channelEntries.push({ key: t('envelope.field.conv.id'), value: ch.conversationId, mono: true })
  }
  if (ch?.threadId) channelEntries.push({ key: t('envelope.field.thread'), value: ch.threadId, mono: true })
  if (ch?.messageId) channelEntries.push({ key: t('envelope.field.message'), value: ch.messageId, mono: true })
  if (cfg?.autoReplyEnabled !== undefined) {
    channelEntries.push({
      key: t('envelope.field.autoreply'),
      value: cfg.autoReplyEnabled ? t('envelope.bool.enabled') : t('envelope.bool.disabled'),
    })
  }
  if (cfg?.replyMode) channelEntries.push({ key: t('envelope.field.reply.mode'), value: cfg.replyMode, mono: true })
  if (cfg?.fallbackMode) {
    channelEntries.push({ key: t('envelope.field.fallback.mode'), value: cfg.fallbackMode, mono: true })
  }
  if (cfg?.routingPolicy) {
    channelEntries.push({ key: t('envelope.field.routing'), value: cfg.routingPolicy, mono: true })
  }
  if (cfg?.profile) channelEntries.push({ key: t('envelope.field.profile'), value: cfg.profile, mono: true })
  if (header.operationId) {
    channelEntries.push({ key: t('envelope.field.operation'), value: header.operationId, mono: true })
  }
  if (header.receivedAt) {
    channelEntries.push({ key: t('envelope.field.received'), value: header.receivedAt, mono: true })
  }
  if (channelEntries.length > 0) {
    sections.push({ id: 'channel', title: t('envelope.section.channel'), entries: channelEntries })
  }

  // 2. Sender & mentions
  const sender = header.source?.sender
  const senderEntries: MessageEnvelopeDetailEntryV1[] = []
  if (sender?.name) senderEntries.push({ key: t('envelope.field.sender'), value: sender.name })
  if (sender?.id) senderEntries.push({ key: t('envelope.field.sender.id'), value: sender.id, mono: true })
  if (sender?.role) senderEntries.push({ key: t('envelope.field.sender.role'), value: sender.role })
  if (sender?.mentionedBot !== undefined) {
    senderEntries.push({
      key: t('envelope.field.mentioned.bot'),
      value: sender.mentionedBot ? t('envelope.bool.yes') : t('envelope.bool.no'),
    })
  }
  if (header.mentions && header.mentions.length > 0) {
    const formatted = header.mentions.map(m => (m.name ? `${m.name} (${m.id})` : m.id)).join(', ')
    senderEntries.push({ key: t('envelope.field.mentions'), value: formatted })
  }
  if (senderEntries.length > 0) {
    sections.push({ id: 'sender', title: t('envelope.section.sender'), entries: senderEntries })
  }

  // 2a. CordisX internal web user account & linked channel identities
  const cordisxAcc = header.source?.account
  const linkedIdentities = header.source?.linkedIdentities
  if (header.kind === 'cordisx-user' || cordisxAcc || (linkedIdentities && linkedIdentities.length > 0)) {
    const cuEntries: MessageEnvelopeDetailEntryV1[] = [
      { key: t('envelope.field.source'), value: formatCordisxUserSourceLabel(header.source?.surface, t) },
    ]
    if (cordisxAcc) {
      const roleLabel = formatCordisxAccountRole(cordisxAcc.role, t)
      const senderSummary = [cordisxAcc.displayName, roleLabel].filter(Boolean).join(' · ')
      if (senderSummary) {
        cuEntries.push({ key: t('envelope.field.sender'), value: senderSummary })
      }
      cuEntries.push({ key: t('envelope.field.account.id'), value: cordisxAcc.id, mono: true })
      if (cordisxAcc.authProvider) {
        cuEntries.push({
          key: t('envelope.field.auth.provider'),
          value: formatIdentityProviderLabel(cordisxAcc.authProvider, t),
        })
      }
    }
    if (linkedIdentities && linkedIdentities.length > 0) {
      const formatted = linkedIdentities
        .map(id => {
          const providerLabel = formatIdentityProviderLabel(id.provider, t)
          const base = `${providerLabel} · ${id.subject}`
          return id.displayName ? `${base} (${id.displayName})` : base
        })
        .join(', ')
      cuEntries.push({ key: t('envelope.field.linked.identities'), value: formatted })
    }
    sections.push({ id: 'cordisx-user', title: t('envelope.section.cordisx.user'), entries: cuEntries })
  }

  // 2b. Delegated / Chatroom / Notice / Reaction / Origin v1
  const os = header.source?.originSession
  if (os) {
    const osEntries: MessageEnvelopeDetailEntryV1[] = [
      { key: t('envelope.field.origin.session'), value: os.sessionId, mono: true },
    ]
    if (os.label) osEntries.push({ key: t('origin.source'), value: os.label })
    const originNodeId = os.nodeId ?? parseMeshProviderId(os.providerId)?.nodeId
    if (originNodeId) osEntries.push({ key: t('envelope.field.origin.node'), value: originNodeId, mono: true })
    if (os.runtimeId) osEntries.push({ key: t('envelope.field.origin.runtime'), value: os.runtimeId, mono: true })
    if (os.providerId) osEntries.push({ key: t('envelope.field.origin.provider'), value: os.providerId, mono: true })
    if (os.turnId) osEntries.push({ key: t('envelope.field.origin.turn'), value: os.turnId, mono: true })
    sections.push({ id: 'delegated', title: t('envelope.section.delegated'), entries: osEntries })
  }

  const cr = header.source?.chatroom
  if (cr) {
    const crEntries: MessageEnvelopeDetailEntryV1[] = [
      { key: t('envelope.field.room'), value: cr.roomId, mono: true },
    ]
    if (cr.label || cr.memberId) {
      crEntries.push({
        key: t('envelope.field.member'),
        value: cr.label && cr.memberId && cr.label !== cr.memberId
          ? `${cr.label} (${cr.memberId})`
          : (cr.label ?? cr.memberId!),
      })
    }
    if (cr.role) crEntries.push({ key: t('envelope.field.sender.role'), value: cr.role })
    if (cr.runId) crEntries.push({ key: t('envelope.field.run'), value: cr.runId, mono: true })
    sections.push({ id: 'chatroom', title: t('envelope.section.chatroom'), entries: crEntries })
  }

  if (header.notice) {
    const nEntries: MessageEnvelopeDetailEntryV1[] = [
      { key: t('envelope.field.notice.code'), value: header.notice.code, mono: true },
    ]
    if (header.notice.reminder !== undefined) {
      nEntries.push({ key: t('envelope.field.notice.reminder'), value: `#${header.notice.reminder}` })
    }
    if (header.notice.finishSeconds !== undefined) {
      nEntries.push({ key: t('envelope.field.notice.finish'), value: `${header.notice.finishSeconds}s` })
    }
    sections.push({ id: 'notice', title: t('envelope.section.notice'), entries: nEntries })
  }

  const reaction = header.details?.reaction
  if (reaction) {
    const rEntries: MessageEnvelopeDetailEntryV1[] = [
      { key: t('envelope.field.reaction.action'), value: reaction.action },
      { key: t('envelope.field.reaction.emoji'), value: formatEnvelopeEmojiLabel(reaction.emojiType) },
    ]
    if (reaction.targetMessageId) {
      rEntries.push({ key: t('envelope.field.reaction.target'), value: reaction.targetMessageId, mono: true })
    }
    if (reaction.targetExcerpt) {
      rEntries.push({ key: t('envelope.field.quoted.excerpt'), value: reaction.targetExcerpt })
    }
    sections.push({ id: 'reaction', title: t('envelope.section.reaction'), entries: rEntries })
  }

  const origin = header.source?.origin
  if (origin) {
    const oEntries: MessageEnvelopeDetailEntryV1[] = []
    for (const field of ['source', 'sender', 'chat'] as const) {
      const who = origin[field]
      if (!who) continue
      const label = field === 'source' ? t('origin.source') : field === 'sender' ? t('origin.sender') : t('origin.chat')
      oEntries.push({
        key: label,
        value: who.label && who.label !== who.id ? `${who.label} (${who.id})` : who.id,
      })
    }
    if (oEntries.length > 0) {
      sections.push({ id: 'origin', title: t('envelope.section.origin'), entries: oEntries })
    }
  }

  // 3. Files & quoted message
  const fileEntries: MessageEnvelopeDetailEntryV1[] = []
  if (header.files && header.files.length > 0) {
    for (const f of header.files) {
      const metaBits = [
        f.mediaType,
        f.size !== undefined ? formatEnvelopeByteSize(f.size) : undefined,
        f.status === 'unavailable'
          ? t('envelope.file.unavailable')
          : f.status === 'ready'
          ? t('envelope.file.ready')
          : undefined,
      ].filter(Boolean)
      fileEntries.push({
        key: f.name,
        value: metaBits.length > 0 ? metaBits.join(' · ') : f.kind,
        mono: Boolean(f.mediaType),
      })
    }
  }
  if (header.quoted) {
    const q = header.quoted
    if (q.senderName || q.senderId) {
      fileEntries.push({
        key: t('envelope.field.quoted.sender'),
        value: q.senderName && q.senderId && q.senderName !== q.senderId
          ? `${q.senderName} (${q.senderId})`
          : (q.senderName ?? q.senderId!),
      })
    }
    if (q.messageId) {
      fileEntries.push({ key: t('envelope.field.quoted.id'), value: q.messageId, mono: true })
    }
    if (q.excerpt) {
      fileEntries.push({ key: t('envelope.field.quoted.excerpt'), value: q.excerpt })
    }
  }
  if (fileEntries.length > 0) {
    sections.push({ id: 'files', title: t('envelope.section.files'), entries: fileEntries })
  }

  // 4. Persona / Memory / Continuation context
  const ctxEntries: MessageEnvelopeDetailEntryV1[] = []
  const persona = header.details?.persona
  if (persona) {
    if (persona.name || persona.personaId) {
      ctxEntries.push({
        key: t('envelope.field.persona'),
        value: persona.name && persona.personaId && persona.name !== persona.personaId
          ? `${persona.name} (${persona.personaId})`
          : (persona.name ?? persona.personaId!),
      })
    }
    if (persona.revision) {
      ctxEntries.push({ key: t('envelope.field.persona.rev'), value: persona.revision, mono: true })
    }
    if (persona.styleSummary) {
      ctxEntries.push({ key: t('envelope.field.persona.style'), value: persona.styleSummary })
    }
  }
  const memory = header.details?.memory
  if (memory) {
    const memSummary = [memory.action, memory.status, memory.audience].filter(Boolean).join(' · ')
    if (memSummary) {
      ctxEntries.push({ key: t('envelope.field.memory'), value: memSummary })
    }
    if (memory.records && memory.records.length > 0) {
      ctxEntries.push({
        key: t('envelope.field.memory.records'),
        value: memory.records.map(r => r.title).join(' · '),
      })
    }
  }
  const cont = header.details?.continuation
  if (cont) {
    if (cont.mode) {
      ctxEntries.push({ key: t('envelope.field.cont.mode'), value: formatEnvelopeContinuationMode(cont.mode, t) })
    }
    if (cont.sourceSessionId) {
      ctxEntries.push({ key: t('envelope.field.cont.source'), value: cont.sourceSessionId, mono: true })
    }
    if (cont.sourceRuntime) {
      ctxEntries.push({ key: t('envelope.field.cont.runtime'), value: cont.sourceRuntime, mono: true })
    }
    if (cont.goal) ctxEntries.push({ key: t('envelope.field.cont.goal'), value: cont.goal })
    if (cont.remaining) ctxEntries.push({ key: t('envelope.field.cont.remaining'), value: cont.remaining })
  }
  if (ctxEntries.length > 0) {
    sections.push({ id: 'context', title: t('envelope.section.context'), entries: ctxEntries })
  }

  // 5. Third-party extensible sections
  if (header.details?.sections) {
    for (const sec of header.details.sections) {
      if (sec.entries.length > 0) sections.push(sec)
    }
  }

  return sections
}
