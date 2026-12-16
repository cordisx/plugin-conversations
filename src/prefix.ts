import type { MessageOriginMetadataV1 } from '@cordisx/protocol/message-origin/v1'
import { isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'
export {
  MESSAGE_ORIGIN_PREFIX as marker,
  parseOriginMessage as parseMessage,
  serializeOriginMessage as serializeMessage,
} from '@cordisx/protocol/message-origin/v1'
export type Field = keyof MessageOriginMetadataV1
export type Metadata = MessageOriginMetadataV1

export function caption(metadata: Metadata, order: Field[]) {
  return order.flatMap(field => {
    const who = metadata[field]
    return who ? [who.label && who.label !== who.id ? who.label + ' (' + who.id + ')' : who.id] : []
  }).join(' · ')
}

const INHERITED_SIDE_PROMPT_PREFIX = '[侧边对话继承上下文'
const INHERITED_SIDE_PROMPT_SEP = '\n\n---\n'

function unwrapSideInheritedPromptTitle(raw: string): { readonly matched: boolean; readonly clean?: string } {
  const trimmed = raw.trim()
  if (!trimmed.startsWith(INHERITED_SIDE_PROMPT_PREFIX)) return { matched: false }
  const sepIdx = trimmed.indexOf(INHERITED_SIDE_PROMPT_SEP)
  if (sepIdx >= 0) {
    const body = trimmed.slice(sepIdx + INHERITED_SIDE_PROMPT_SEP.length)
    const firstLine = body.split(/\r?\n/u).find(line => line.trim())?.trim()
    return { matched: true, ...(firstLine ? { clean: firstLine } : {}) }
  }
  return { matched: true }
}

/** A provider may use the first user input as its title. Unwrap valid envelopes, skip system notices, and keep literal/malformed titles intact. */
export function displayTitle(title: string | undefined, fallback: string) {
  if (!title) return fallback
  const sideUnwrapped = unwrapSideInheritedPromptTitle(title)
  if (sideUnwrapped.matched) return sideUnwrapped.clean || fallback
  const parsed = parseMessageEnvelope(title)
  if (parsed.version === 'plain') return title
  if (isSystemNoticeEnvelope(parsed)) return fallback
  return parsed.body.split(/\r?\n/).find(line => line.trim())?.trim() || fallback
}

const GENERIC_DM_TITLE_RE = /^(.+?)\s*·\s*(私聊|direct(?:\s+message)?|dm)$/iu
const GENERIC_DM_NAME_RE = /^(?:私聊|direct(?:\s+message)?|dm)$/iu
const RAW_CHANNEL_ID_RE = /^(?:oc_|ou_)[A-Za-z0-9_]+$/u

function cleanDirectPeerName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const name = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 96)
  if (!name || RAW_CHANNEL_ID_RE.test(name) || GENERIC_DM_NAME_RE.test(name)) return undefined
  return name
}

export interface SessionTitleProjectionLike {
  readonly title?: string
  readonly ref: { readonly remoteSessionId: string }
  readonly turns?: readonly {
    readonly items?: readonly {
      readonly kind?: string
      readonly text?: string
    }[]
  }[]
}

/**
 * Resolve a session's native display title, upgrading generic Channel DM fallback
 * titles (e.g. `飞书 · 私聊`) to `<平台> · <对方姓名>` when an inbound DM envelope
 * carries a verified peer display name. Never overrides manual renames or group chats.
 */
export function resolveSessionDisplayTitle(chat: SessionTitleProjectionLike): string {
  const rawTitle = typeof chat.title === 'string' ? chat.title.trim() : ''
  const sideFromTitle = rawTitle ? unwrapSideInheritedPromptTitle(rawTitle) : { matched: false }
  if (sideFromTitle.matched) {
    if (sideFromTitle.clean) return sideFromTitle.clean.slice(0, 120)
    if (chat.turns?.length) {
      for (const turn of chat.turns) {
        for (const item of turn.items ?? []) {
          if (item.kind !== 'user-message' || !item.text) continue
          const fromTurn = unwrapSideInheritedPromptTitle(item.text)
          if (fromTurn.clean) return fromTurn.clean.slice(0, 120)
        }
      }
    }
    return chat.ref.remoteSessionId
  }
  const base = displayTitle(chat.title, chat.ref.remoteSessionId)
  const generic = GENERIC_DM_TITLE_RE.exec(base.trim())
  if (!generic || !chat.turns?.length) return base
  const platform = generic[1]!.trim()
  for (const turn of chat.turns) {
    for (const item of turn.items ?? []) {
      if (item.kind !== 'user-message' || !item.text) continue
      const parsed = parseMessageEnvelope(item.text)
      if (parsed.version === 'plain' || parsed.header.kind !== 'channel-incoming') continue
      const channel = parsed.header.source?.channel
      if (channel?.conversationKind !== 'direct') continue
      const peer = cleanDirectPeerName(channel.conversationName)
        ?? cleanDirectPeerName(parsed.header.source?.sender?.name)
      if (peer) return `${platform} · ${peer}`.slice(0, 120)
    }
  }
  return base
}
