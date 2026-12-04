import { type MessageOriginMetadataV1, parseOriginMessage } from '@cordisx/protocol/message-origin/v1'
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

/** A provider may use the first user input as its title. Keep literal and malformed titles intact. */
export function displayTitle(title: string | undefined, fallback: string) {
  if (!title) return fallback
  const parsed = parseOriginMessage(title)
  if (!parsed.metadata) return title
  return parsed.body.split(/\r?\n/).find(line => line.trim())?.trim() || fallback
}
