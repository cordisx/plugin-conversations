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

/** A provider may use the first user input as its title. Unwrap valid envelopes, skip system notices, and keep literal/malformed titles intact. */
export function displayTitle(title: string | undefined, fallback: string) {
  if (!title) return fallback
  const parsed = parseMessageEnvelope(title)
  if (parsed.version === 'plain') return title
  if (isSystemNoticeEnvelope(parsed)) return fallback
  return parsed.body.split(/\r?\n/).find(line => line.trim())?.trim() || fallback
}
