import type { MessageOriginMetadataV1 } from '@cordisx/protocol/message-origin/v1'
import type {
  MessageEnvelopeChannelSourceV1,
  MessageEnvelopeChatroomSourceV1,
  MessageEnvelopeConversationKindV1,
  MessageEnvelopeCordisxAccountRoleV1,
  MessageEnvelopeCordisxAccountV1,
  MessageEnvelopeDetailEntryV1,
  MessageEnvelopeDetailSectionV1,
  MessageEnvelopeDetailsV1,
  MessageEnvelopeFileKind,
  MessageEnvelopeFileStatus,
  MessageEnvelopeFileV1,
  MessageEnvelopeHeaderV1,
  MessageEnvelopeKindV1,
  MessageEnvelopeLinkedIdentityV1,
  MessageEnvelopeMentionV1,
  MessageEnvelopeNoticeV1,
  MessageEnvelopeOriginSessionV1,
  MessageEnvelopeQuotedV1,
  MessageEnvelopeSenderV1,
  MessageEnvelopeSourceV1,
  MessageEnvelopeSummaryV1,
  MessageEnvelopeToneV1,
} from './message-envelope.js'

const VALID_KINDS = new Set<string>([
  'channel-incoming',
  'channel-reaction',
  'host-notice',
  'agent-delegated',
  'continuation',
  'chatroom-assignment',
  'cordisx-user',
  'origin-tagged',
  'custom',
])
const VALID_ACCOUNT_ROLES = new Set<string>(['admin', 'member', 'viewer'])
const VALID_CONV_KINDS = new Set<string>(['direct', 'group', 'thread', 'unknown'])
const VALID_FILE_KINDS = new Set<string>(['image', 'file', 'audio', 'video', 'reference'])
const VALID_FILE_STATUS = new Set<string>(['ready', 'unavailable'])
const VALID_TONES = new Set<string>(['neutral', 'info', 'warning'])
const FORBIDDEN_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype'])
export const UNSAFE_CHAR_RE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u
export const LONE_SURROGATE_RE = /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isSafeString(value: unknown, maxLen: number): value is string {
  return (
    typeof value === 'string'
    && value.length <= maxLen
    && value.trim().length > 0
    && !UNSAFE_CHAR_RE.test(value)
    && !LONE_SURROGATE_RE.test(value)
  )
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validateTreeSafety(value: unknown, depth = 0): boolean {
  if (depth > 16) return false
  if (value === null || typeof value !== 'object') return true
  if (Array.isArray(value)) {
    return value.every(item => validateTreeSafety(item, depth + 1))
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return false
    if (!validateTreeSafety((value as Record<string, unknown>)[key], depth + 1)) return false
  }
  return true
}

function readOptionalString(
  obj: Record<string, unknown>,
  key: string,
  maxLen: number,
): { readonly ok: true; readonly value?: string } | { readonly ok: false } {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined) return { ok: true }
  const val = obj[key]
  if (!isSafeString(val, maxLen)) return { ok: false }
  return { ok: true, value: val }
}

function readOptionalBool(
  obj: Record<string, unknown>,
  key: string,
): { readonly ok: true; readonly value?: boolean } | { readonly ok: false } {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined) return { ok: true }
  const val = obj[key]
  if (typeof val !== 'boolean') return { ok: false }
  return { ok: true, value: val }
}

function readOptionalNonNegInt(
  obj: Record<string, unknown>,
  key: string,
): { readonly ok: true; readonly value?: number } | { readonly ok: false } {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined) return { ok: true }
  const val = obj[key]
  if (!isNonNegativeInt(val)) return { ok: false }
  return { ok: true, value: val }
}

function validateOriginEntry(raw: unknown): { readonly id: string; readonly label?: string } | undefined {
  if (!isRecord(raw) || !Object.hasOwn(raw, 'id') || !isSafeString(raw.id, 160)) return undefined
  if (Object.hasOwn(raw, 'label') && raw.label !== undefined) {
    if (!isSafeString(raw.label, 160)) return undefined
    return { id: raw.id, label: raw.label }
  }
  return { id: raw.id }
}

function validateOriginMetadata(raw: unknown): MessageOriginMetadataV1 | undefined {
  if (!isRecord(raw) || !Object.hasOwn(raw, 'source')) return undefined
  const source = validateOriginEntry(raw.source)
  if (!source) return undefined
  const sender = Object.hasOwn(raw, 'sender') && raw.sender !== undefined
    ? validateOriginEntry(raw.sender)
    : undefined
  if (Object.hasOwn(raw, 'sender') && raw.sender !== undefined && !sender) return undefined
  const chat = Object.hasOwn(raw, 'chat') && raw.chat !== undefined
    ? validateOriginEntry(raw.chat)
    : undefined
  if (Object.hasOwn(raw, 'chat') && raw.chat !== undefined && !chat) return undefined
  return {
    source,
    ...(sender ? { sender } : {}),
    ...(chat ? { chat } : {}),
  }
}

function validateSource(raw: unknown): MessageEnvelopeSourceV1 | undefined {
  if (!isRecord(raw)) return undefined
  let channel: MessageEnvelopeChannelSourceV1 | undefined
  if (Object.hasOwn(raw, 'channel') && raw.channel !== undefined) {
    const ch = raw.channel
    if (!isRecord(ch) || !isSafeString(ch.adapterId, 160)) return undefined
    const platform = readOptionalString(ch, 'platform', 160)
    const accountId = readOptionalString(ch, 'accountId', 160)
    const tenantId = readOptionalString(ch, 'tenantId', 160)
    const conversationId = readOptionalString(ch, 'conversationId', 256)
    const conversationName = readOptionalString(ch, 'conversationName', 256)
    const threadId = readOptionalString(ch, 'threadId', 256)
    const messageId = readOptionalString(ch, 'messageId', 256)
    const eventId = readOptionalString(ch, 'eventId', 256)
    if (
      !platform.ok || !accountId.ok || !tenantId.ok || !conversationId.ok || !conversationName.ok
      || !threadId.ok || !messageId.ok || !eventId.ok
    ) return undefined
    let conversationKind: MessageEnvelopeConversationKindV1 | undefined
    if (Object.hasOwn(ch, 'conversationKind') && ch.conversationKind !== undefined) {
      if (typeof ch.conversationKind !== 'string' || !VALID_CONV_KINDS.has(ch.conversationKind)) return undefined
      conversationKind = ch.conversationKind as MessageEnvelopeConversationKindV1
    }
    channel = {
      adapterId: ch.adapterId,
      ...(platform.value ? { platform: platform.value } : {}),
      ...(accountId.value ? { accountId: accountId.value } : {}),
      ...(tenantId.value ? { tenantId: tenantId.value } : {}),
      ...(conversationId.value ? { conversationId: conversationId.value } : {}),
      ...(conversationKind ? { conversationKind } : {}),
      ...(conversationName.value ? { conversationName: conversationName.value } : {}),
      ...(threadId.value ? { threadId: threadId.value } : {}),
      ...(messageId.value ? { messageId: messageId.value } : {}),
      ...(eventId.value ? { eventId: eventId.value } : {}),
    }
  }

  let sender: MessageEnvelopeSenderV1 | undefined
  if (Object.hasOwn(raw, 'sender') && raw.sender !== undefined) {
    const s = raw.sender
    if (!isRecord(s)) return undefined
    const id = readOptionalString(s, 'id', 256)
    const name = readOptionalString(s, 'name', 256)
    const role = readOptionalString(s, 'role', 120)
    const avatarUrl = readOptionalString(s, 'avatarUrl', 4096)
    const mentionedBot = readOptionalBool(s, 'mentionedBot')
    if (!id.ok || !name.ok || !role.ok || !avatarUrl.ok || !mentionedBot.ok) return undefined
    sender = {
      ...(id.value ? { id: id.value } : {}),
      ...(name.value ? { name: name.value } : {}),
      ...(role.value ? { role: role.value } : {}),
      ...(avatarUrl.value ? { avatarUrl: avatarUrl.value } : {}),
      ...(mentionedBot.value !== undefined ? { mentionedBot: mentionedBot.value } : {}),
    }
  }

  let originSession: MessageEnvelopeOriginSessionV1 | undefined
  if (Object.hasOwn(raw, 'originSession') && raw.originSession !== undefined) {
    const os = raw.originSession
    if (!isRecord(os) || !isSafeString(os.sessionId, 256)) return undefined
    const runtimeId = readOptionalString(os, 'runtimeId', 120)
    const providerId = readOptionalString(os, 'providerId', 512)
    const nodeId = readOptionalString(os, 'nodeId', 256)
    const turnId = readOptionalString(os, 'turnId', 256)
    const label = readOptionalString(os, 'label', 256)
    if (!runtimeId.ok || !providerId.ok || !nodeId.ok || !turnId.ok || !label.ok) return undefined
    originSession = {
      sessionId: os.sessionId,
      ...(runtimeId.value ? { runtimeId: runtimeId.value } : {}),
      ...(providerId.value ? { providerId: providerId.value } : {}),
      ...(nodeId.value ? { nodeId: nodeId.value } : {}),
      ...(turnId.value ? { turnId: turnId.value } : {}),
      ...(label.value ? { label: label.value } : {}),
    }
  }

  let chatroom: MessageEnvelopeChatroomSourceV1 | undefined
  if (Object.hasOwn(raw, 'chatroom') && raw.chatroom !== undefined) {
    const cr = raw.chatroom
    if (!isRecord(cr) || !isSafeString(cr.roomId, 256)) return undefined
    const memberId = readOptionalString(cr, 'memberId', 256)
    const label = readOptionalString(cr, 'label', 256)
    const role = readOptionalString(cr, 'role', 120)
    const runId = readOptionalString(cr, 'runId', 256)
    if (!memberId.ok || !label.ok || !role.ok || !runId.ok) return undefined
    chatroom = {
      roomId: cr.roomId,
      ...(memberId.value ? { memberId: memberId.value } : {}),
      ...(label.value ? { label: label.value } : {}),
      ...(role.value ? { role: role.value } : {}),
      ...(runId.value ? { runId: runId.value } : {}),
    }
  }

  let origin: MessageOriginMetadataV1 | undefined
  if (Object.hasOwn(raw, 'origin') && raw.origin !== undefined) {
    origin = validateOriginMetadata(raw.origin)
    if (!origin) return undefined
  }

  const surface = readOptionalString(raw, 'surface', 120)
  if (!surface.ok) return undefined

  let account: MessageEnvelopeCordisxAccountV1 | undefined
  if (Object.hasOwn(raw, 'account') && raw.account !== undefined) {
    const a = raw.account
    if (!isRecord(a) || !isSafeString(a.id, 256)) return undefined
    const displayName = readOptionalString(a, 'displayName', 256)
    const avatarUrl = readOptionalString(a, 'avatarUrl', 4096)
    const authProvider = readOptionalString(a, 'authProvider', 120)
    if (!displayName.ok || !avatarUrl.ok || !authProvider.ok) return undefined
    let role: MessageEnvelopeCordisxAccountRoleV1 | undefined
    if (Object.hasOwn(a, 'role') && a.role !== undefined) {
      if (typeof a.role !== 'string' || !VALID_ACCOUNT_ROLES.has(a.role)) return undefined
      role = a.role as MessageEnvelopeCordisxAccountRoleV1
    }
    account = {
      id: a.id,
      ...(displayName.value ? { displayName: displayName.value } : {}),
      ...(role ? { role } : {}),
      ...(avatarUrl.value ? { avatarUrl: avatarUrl.value } : {}),
      ...(authProvider.value ? { authProvider: authProvider.value } : {}),
    }
  }

  let linkedIdentities: MessageEnvelopeLinkedIdentityV1[] | undefined
  if (Object.hasOwn(raw, 'linkedIdentities') && raw.linkedIdentities !== undefined) {
    if (!Array.isArray(raw.linkedIdentities) || raw.linkedIdentities.length > 32) return undefined
    linkedIdentities = []
    for (const item of raw.linkedIdentities) {
      if (!isRecord(item) || !isSafeString(item.provider, 120) || !isSafeString(item.subject, 256)) {
        return undefined
      }
      const displayName = readOptionalString(item, 'displayName', 256)
      if (!displayName.ok) return undefined
      linkedIdentities.push({
        provider: item.provider,
        subject: item.subject,
        ...(displayName.value ? { displayName: displayName.value } : {}),
      })
    }
  }

  return {
    ...(channel ? { channel } : {}),
    ...(sender ? { sender } : {}),
    ...(originSession ? { originSession } : {}),
    ...(chatroom ? { chatroom } : {}),
    ...(origin ? { origin } : {}),
    ...(surface.value ? { surface: surface.value } : {}),
    ...(account ? { account } : {}),
    ...(linkedIdentities ? { linkedIdentities } : {}),
  }
}

function validateDetails(raw: unknown): MessageEnvelopeDetailsV1 | undefined {
  if (!isRecord(raw)) return undefined
  let channelConfig: MessageEnvelopeDetailsV1['channelConfig']
  if (Object.hasOwn(raw, 'channelConfig') && raw.channelConfig !== undefined) {
    const cc = raw.channelConfig
    if (!isRecord(cc)) return undefined
    const autoReplyEnabled = readOptionalBool(cc, 'autoReplyEnabled')
    const replyMode = readOptionalString(cc, 'replyMode', 160)
    const fallbackMode = readOptionalString(cc, 'fallbackMode', 160)
    const routingPolicy = readOptionalString(cc, 'routingPolicy', 160)
    const profile = readOptionalString(cc, 'profile', 160)
    if (!autoReplyEnabled.ok || !replyMode.ok || !fallbackMode.ok || !routingPolicy.ok || !profile.ok) return undefined
    channelConfig = {
      ...(autoReplyEnabled.value !== undefined ? { autoReplyEnabled: autoReplyEnabled.value } : {}),
      ...(replyMode.value ? { replyMode: replyMode.value } : {}),
      ...(fallbackMode.value ? { fallbackMode: fallbackMode.value } : {}),
      ...(routingPolicy.value ? { routingPolicy: routingPolicy.value } : {}),
      ...(profile.value ? { profile: profile.value } : {}),
    }
  }

  let persona: MessageEnvelopeDetailsV1['persona']
  if (Object.hasOwn(raw, 'persona') && raw.persona !== undefined) {
    const p = raw.persona
    if (!isRecord(p)) return undefined
    const personaId = readOptionalString(p, 'personaId', 160)
    const name = readOptionalString(p, 'name', 160)
    const revision = readOptionalString(p, 'revision', 64)
    const styleSummary = readOptionalString(p, 'styleSummary', 512)
    if (!personaId.ok || !name.ok || !revision.ok || !styleSummary.ok) return undefined
    persona = {
      ...(personaId.value ? { personaId: personaId.value } : {}),
      ...(name.value ? { name: name.value } : {}),
      ...(revision.value ? { revision: revision.value } : {}),
      ...(styleSummary.value ? { styleSummary: styleSummary.value } : {}),
    }
  }

  let memory: MessageEnvelopeDetailsV1['memory']
  if (Object.hasOwn(raw, 'memory') && raw.memory !== undefined) {
    const m = raw.memory
    if (!isRecord(m)) return undefined
    const action = readOptionalString(m, 'action', 120)
    const status = readOptionalString(m, 'status', 120)
    const audience = readOptionalString(m, 'audience', 120)
    const recordCount = readOptionalNonNegInt(m, 'recordCount')
    if (!action.ok || !status.ok || !audience.ok || !recordCount.ok) return undefined
    let records: { readonly id?: string; readonly title: string; readonly kind?: string }[] | undefined
    if (Object.hasOwn(m, 'records') && m.records !== undefined) {
      if (!Array.isArray(m.records) || m.records.length > 32) return undefined
      records = []
      for (const item of m.records) {
        if (!isRecord(item) || !isSafeString(item.title, 256)) return undefined
        const id = readOptionalString(item, 'id', 160)
        const kind = readOptionalString(item, 'kind', 120)
        if (!id.ok || !kind.ok) return undefined
        records.push({
          ...(id.value ? { id: id.value } : {}),
          title: item.title,
          ...(kind.value ? { kind: kind.value } : {}),
        })
      }
    }
    memory = {
      ...(action.value ? { action: action.value } : {}),
      ...(status.value ? { status: status.value } : {}),
      ...(audience.value ? { audience: audience.value } : {}),
      ...(recordCount.value !== undefined ? { recordCount: recordCount.value } : {}),
      ...(records ? { records } : {}),
    }
  }

  let continuation: MessageEnvelopeDetailsV1['continuation']
  if (Object.hasOwn(raw, 'continuation') && raw.continuation !== undefined) {
    const c = raw.continuation
    if (!isRecord(c)) return undefined
    const mode = readOptionalString(c, 'mode', 120)
    const sourceSessionId = readOptionalString(c, 'sourceSessionId', 256)
    const sourceRuntime = readOptionalString(c, 'sourceRuntime', 120)
    const goal = readOptionalString(c, 'goal', 512)
    const remaining = readOptionalString(c, 'remaining', 512)
    if (!mode.ok || !sourceSessionId.ok || !sourceRuntime.ok || !goal.ok || !remaining.ok) return undefined
    continuation = {
      ...(mode.value ? { mode: mode.value } : {}),
      ...(sourceSessionId.value ? { sourceSessionId: sourceSessionId.value } : {}),
      ...(sourceRuntime.value ? { sourceRuntime: sourceRuntime.value } : {}),
      ...(goal.value ? { goal: goal.value } : {}),
      ...(remaining.value ? { remaining: remaining.value } : {}),
    }
  }

  let reaction: MessageEnvelopeDetailsV1['reaction']
  if (Object.hasOwn(raw, 'reaction') && raw.reaction !== undefined) {
    const r = raw.reaction
    if (!isRecord(r) || !isSafeString(r.action, 64) || !isSafeString(r.emojiType, 120)) return undefined
    const targetMessageId = readOptionalString(r, 'targetMessageId', 256)
    const targetExcerpt = readOptionalString(r, 'targetExcerpt', 512)
    if (!targetMessageId.ok || !targetExcerpt.ok) return undefined
    reaction = {
      action: r.action,
      emojiType: r.emojiType,
      ...(targetMessageId.value ? { targetMessageId: targetMessageId.value } : {}),
      ...(targetExcerpt.value ? { targetExcerpt: targetExcerpt.value } : {}),
    }
  }

  let sections: MessageEnvelopeDetailSectionV1[] | undefined
  if (Object.hasOwn(raw, 'sections') && raw.sections !== undefined) {
    if (!Array.isArray(raw.sections) || raw.sections.length > 16) return undefined
    sections = []
    for (const sec of raw.sections) {
      if (
        !isRecord(sec) || !isSafeString(sec.id, 120) || !isSafeString(sec.title, 160)
        || !Array.isArray(sec.entries) || sec.entries.length > 32
      ) return undefined
      const entries: MessageEnvelopeDetailEntryV1[] = []
      for (const entry of sec.entries) {
        if (!isRecord(entry) || !isSafeString(entry.key, 120) || !isSafeString(entry.value, 512)) return undefined
        const mono = readOptionalBool(entry, 'mono')
        if (!mono.ok) return undefined
        entries.push({
          key: entry.key,
          value: entry.value,
          ...(mono.value !== undefined ? { mono: mono.value } : {}),
        })
      }
      sections.push({ id: sec.id, title: sec.title, entries })
    }
  }

  return {
    ...(channelConfig ? { channelConfig } : {}),
    ...(persona ? { persona } : {}),
    ...(memory ? { memory } : {}),
    ...(continuation ? { continuation } : {}),
    ...(reaction ? { reaction } : {}),
    ...(sections ? { sections } : {}),
  }
}

export function validateEnvelopeHeader(
  raw: unknown,
): { readonly header: MessageEnvelopeHeaderV1; readonly contextLength: number } | undefined {
  if (!isRecord(raw) || !validateTreeSafety(raw)) return undefined
  if (raw.v !== 1) return undefined
  if (typeof raw.kind !== 'string' || !VALID_KINDS.has(raw.kind)) return undefined
  const kind = raw.kind as MessageEnvelopeKindV1

  const customKind = readOptionalString(raw, 'customKind', 120)
  const contextLength = readOptionalNonNegInt(raw, 'contextLength')
  const operationId = readOptionalString(raw, 'operationId', 256)
  const receivedAt = readOptionalString(raw, 'receivedAt', 64)
  if (!customKind.ok || !contextLength.ok || !operationId.ok || !receivedAt.ok) return undefined

  let source: MessageEnvelopeSourceV1 | undefined
  if (Object.hasOwn(raw, 'source') && raw.source !== undefined) {
    source = validateSource(raw.source)
    if (!source) return undefined
  }

  let files: MessageEnvelopeFileV1[] | undefined
  if (Object.hasOwn(raw, 'files') && raw.files !== undefined) {
    if (!Array.isArray(raw.files) || raw.files.length > 64) return undefined
    files = []
    for (const f of raw.files) {
      if (!isRecord(f) || !isSafeString(f.name, 256) || typeof f.kind !== 'string' || !VALID_FILE_KINDS.has(f.kind)) {
        return undefined
      }
      const pathVal = readOptionalString(f, 'path', 512)
      const mediaType = readOptionalString(f, 'mediaType', 160)
      const size = readOptionalNonNegInt(f, 'size')
      if (!pathVal.ok || !mediaType.ok || !size.ok) return undefined
      let status: MessageEnvelopeFileStatus | undefined
      if (Object.hasOwn(f, 'status') && f.status !== undefined) {
        if (typeof f.status !== 'string' || !VALID_FILE_STATUS.has(f.status)) return undefined
        status = f.status as MessageEnvelopeFileStatus
      }
      files.push({
        name: f.name,
        kind: f.kind as MessageEnvelopeFileKind,
        ...(pathVal.value ? { path: pathVal.value } : {}),
        ...(mediaType.value ? { mediaType: mediaType.value } : {}),
        ...(size.value !== undefined ? { size: size.value } : {}),
        ...(status ? { status } : {}),
      })
    }
  }

  let quoted: MessageEnvelopeQuotedV1 | undefined
  if (Object.hasOwn(raw, 'quoted') && raw.quoted !== undefined) {
    const q = raw.quoted
    if (!isRecord(q)) return undefined
    const messageId = readOptionalString(q, 'messageId', 256)
    const parentId = readOptionalString(q, 'parentId', 256)
    const senderId = readOptionalString(q, 'senderId', 256)
    const senderName = readOptionalString(q, 'senderName', 256)
    const excerpt = readOptionalString(q, 'excerpt', 512)
    const sentAt = readOptionalString(q, 'sentAt', 64)
    if (!messageId.ok || !parentId.ok || !senderId.ok || !senderName.ok || !excerpt.ok || !sentAt.ok) return undefined
    quoted = {
      ...(messageId.value ? { messageId: messageId.value } : {}),
      ...(parentId.value ? { parentId: parentId.value } : {}),
      ...(senderId.value ? { senderId: senderId.value } : {}),
      ...(senderName.value ? { senderName: senderName.value } : {}),
      ...(excerpt.value ? { excerpt: excerpt.value } : {}),
      ...(sentAt.value ? { sentAt: sentAt.value } : {}),
    }
  }

  let mentions: MessageEnvelopeMentionV1[] | undefined
  if (Object.hasOwn(raw, 'mentions') && raw.mentions !== undefined) {
    if (!Array.isArray(raw.mentions) || raw.mentions.length > 64) return undefined
    mentions = []
    for (const m of raw.mentions) {
      if (!isRecord(m) || !isSafeString(m.id, 256)) return undefined
      const name = readOptionalString(m, 'name', 256)
      const key = readOptionalString(m, 'key', 120)
      if (!name.ok || !key.ok) return undefined
      mentions.push({ id: m.id, ...(name.value ? { name: name.value } : {}), ...(key.value ? { key: key.value } : {}) })
    }
  }

  let notice: MessageEnvelopeNoticeV1 | undefined
  if (Object.hasOwn(raw, 'notice') && raw.notice !== undefined) {
    const n = raw.notice
    if (!isRecord(n) || !isSafeString(n.code, 120)) return undefined
    const reminder = readOptionalNonNegInt(n, 'reminder')
    const finishSeconds = readOptionalNonNegInt(n, 'finishSeconds')
    if (!reminder.ok || !finishSeconds.ok) return undefined
    notice = {
      code: n.code,
      ...(reminder.value !== undefined ? { reminder: reminder.value } : {}),
      ...(finishSeconds.value !== undefined ? { finishSeconds: finishSeconds.value } : {}),
    }
  }

  let summary: MessageEnvelopeSummaryV1 | undefined
  if (Object.hasOwn(raw, 'summary') && raw.summary !== undefined) {
    const s = raw.summary
    if (!isRecord(s)) return undefined
    const title = readOptionalString(s, 'title', 256)
    const subtitle = readOptionalString(s, 'subtitle', 512)
    if (!title.ok || !subtitle.ok) return undefined
    let tone: MessageEnvelopeToneV1 | undefined
    if (Object.hasOwn(s, 'tone') && s.tone !== undefined) {
      if (typeof s.tone !== 'string' || !VALID_TONES.has(s.tone)) return undefined
      tone = s.tone as MessageEnvelopeToneV1
    }
    summary = {
      ...(title.value ? { title: title.value } : {}),
      ...(subtitle.value ? { subtitle: subtitle.value } : {}),
      ...(tone ? { tone } : {}),
    }
  }

  let details: MessageEnvelopeDetailsV1 | undefined
  if (Object.hasOwn(raw, 'details') && raw.details !== undefined) {
    details = validateDetails(raw.details)
    if (!details) return undefined
  }

  const ctxLen = contextLength.value ?? 0
  const header: MessageEnvelopeHeaderV1 = {
    v: 1,
    kind,
    ...(customKind.value ? { customKind: customKind.value } : {}),
    ...(ctxLen > 0 ? { contextLength: ctxLen } : {}),
    ...(operationId.value ? { operationId: operationId.value } : {}),
    ...(receivedAt.value ? { receivedAt: receivedAt.value } : {}),
    ...(source ? { source } : {}),
    ...(files ? { files } : {}),
    ...(quoted ? { quoted } : {}),
    ...(mentions ? { mentions } : {}),
    ...(notice ? { notice } : {}),
    ...(summary ? { summary } : {}),
    ...(details ? { details } : {}),
  }
  return { header, contextLength: ctxLen }
}
