export function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function makeControlledFile({ name, type, bytes, gate, onReadStart }) {
  let reads = 0
  return {
    name,
    type,
    size: bytes.byteLength,
    get readCalls() {
      return reads
    },
    async arrayBuffer() {
      reads += 1
      onReadStart?.()
      if (gate) await gate.promise
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    },
  }
}

export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
export const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
export const UTF8_BYTES = new TextEncoder().encode('Hello 世界\nline 2')
export const SESSION_REF = { providerId: 'codex', remoteSessionId: 'sess-files-1' }

export function makeDocsMemory() {
  const store = new Map()
  return {
    store,
    async load(documentId) {
      const entry = store.get(documentId)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: { revision: entry.revision, schemaVersion: 1, value: structuredClone(entry.value) },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRev = current?.revision ?? 0
      if (currentRev !== input.expectedRevision) return { status: 'conflict' }
      const nextRev = currentRev + 1
      store.set(input.documentId, { revision: nextRev, value: structuredClone(input.value) })
      return { status: 'accepted', snapshot: { revision: nextRev } }
    },
  }
}
