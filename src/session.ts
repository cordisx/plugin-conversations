import type { Context } from '@deepseek-ai/cordis'
import type { CordisXPlatform, CordisXPlatformSessionRef, CordisXSessionProjection } from 'cordisx/contracts'
import type { Field } from './prefix.js'

export type Ref = CordisXPlatformSessionRef
export const key = (r: Ref) => JSON.stringify([r.providerId, r.remoteSessionId])
export const same = (a: Ref, b: Ref) => key(a) === key(b)
export const active = (chat: CordisXSessionProjection) => chat.turns.findLast(t => t.state === 'in-progress')
export type Draft = { text: string; note: string; noteLabel?: string }
type Entry = { id: string; draft: Draft; after: string; paused?: boolean }
type Receipt = {
  id: string
  draft: Draft
  state: 'dispatching' | 'accepted'
  action: 'send' | 'steer'
  turn: string
  createdSession?: { providerId: string; remoteSessionId: string }
  creationStatus?: 'confirmed' | 'unconfirmed'
  previousItems?: string[]
  matchingInputSeen?: boolean
}
type AcceptedInput = {
  id: string
  turn: string
  expectedItemId?: string
  readBack: boolean
}

function inputEvidence(
  value: unknown,
  session: Ref,
  turnId: string,
  action: 'submit' | 'steer',
): AcceptedInput | undefined {
  if (!value || typeof value !== 'object') return
  const r = value as Record<string, unknown>, ref = r.session as Partial<Ref> | undefined
  if (
    r.contract !== 'cordisx.platform-input-receipt/v1' || r.schemaVersion !== 1 || r.status !== 'accepted'
    || r.action !== action || r.turnId !== turnId || ref?.providerId !== session.providerId
    || ref?.remoteSessionId !== session.remoteSessionId || typeof r.inputId !== 'string'
    || !r.inputId || r.inputId.length > 512 || (r.expectedItemId !== undefined
      && (typeof r.expectedItemId !== 'string' || !r.expectedItemId || r.expectedItemId.length > 512))
  ) return
  return {
    id: r.inputId,
    turn: turnId,
    readBack: false,
    ...(typeof r.expectedItemId === 'string' ? { expectedItemId: r.expectedItemId } : {}),
  }
}
export type RecordData = {
  draft: Draft
  queue: Entry[]
  receipt: Receipt | null
  creationUnverified?: boolean
  modelChange?: { modelId: string; effort?: string }
  acceptedSteers?: AcceptedInput[]
  order: Field[]
}
const empty = (): RecordData => ({
  draft: { text: '', note: '' },
  queue: [],
  receipt: null,
  order: ['source', 'sender', 'chat'],
})
const draftIs = (v: unknown): v is Draft =>
  !!v && typeof v === 'object' && 'text' in v && typeof v.text === 'string' && 'note' in v && typeof v.note === 'string'
  && (!('noteLabel' in v) || v.noteLabel === undefined
    || typeof v.noteLabel === 'string' && v.noteLabel.length <= 64 && !/[\p{Cc}\p{Cf}]/u.test(v.noteLabel))
const valid = (v: unknown): v is RecordData => {
  if (!v || typeof v !== 'object') return false
  const d = v as RecordData
  return draftIs(d.draft) && Array.isArray(d.queue)
    && d.queue.every(q => q && typeof q.id === 'string' && typeof q.after === 'string' && draftIs(q.draft))
    && (d.acceptedSteers === undefined || Array.isArray(d.acceptedSteers) && d.acceptedSteers.length <= 32
        && d.acceptedSteers.every(it =>
          it && typeof it.id === 'string' && typeof it.turn === 'string'
          && typeof it.readBack === 'boolean'
          && (it.expectedItemId === undefined || typeof it.expectedItemId === 'string')
        ))
    && Array.isArray(d.order) && d.order.every(f => ['source', 'sender', 'chat'].includes(f))
    && (d.receipt === null
      || !!d.receipt && typeof d.receipt.id === 'string' && ['dispatching', 'accepted'].includes(d.receipt.state)
        && ['send', 'steer'].includes(d.receipt.action) && typeof d.receipt.turn === 'string'
        && draftIs(d.receipt.draft))
}
export function outgoing(draft: Draft) {
  if (!draft.text.trim() || draft.text.length > 24000 || draft.note.length > 4000) throw Error('invalid.text')
  return draft.note ? draft.text + '\n\n[' + (draft.noteLabel ?? '用户批注') + ']\n' + draft.note : draft.text
}
export function handoff(
  chat: CordisXSessionProjection,
  draft: Draft,
  heading = '前一会话的文本摘录（最多 12 条，每条 1000 字符）',
) {
  if (active(chat) || chat.turns.some(t => t.state === 'unknown')) throw Error('source.busy')
  const rows = chat.turns.filter(t => t.state === 'completed').flatMap(t => t.items)
    .filter(i => (i.kind === 'user-message' || i.kind === 'assistant-message') && i.text)
    .slice(-12).map(i => ({ role: i.kind, text: i.text!.slice(0, 1000) }))
  const text = rows.length
    ? heading + '\n' + JSON.stringify(rows) + '\n\n' + draft.text
    : draft.text
  if (text.length > 24000) throw Error('handoff.long')
  return { ...draft, text }
}

const activeDrafts = new WeakMap<Context['documents'], Map<string, Promise<void>>>()
export class Notebook {
  revision = 0
  data = empty()
  private writes = Promise.resolve()
  private latestDraft?: Draft
  private draftWrite?: Promise<void>
  readonly docs: Context['documents']
  readonly id: string
  private constructor(docs: Context['documents'], id: string) {
    this.docs = docs
    this.id = id
  }
  static async open(docs: Context['documents'], ref: Ref | string) {
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(typeof ref === 'string' ? ref : key(ref)),
    )
    const id = 'chat-' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
    const book = new Notebook(docs, id)
    await activeDrafts.get(docs)?.get(id)?.catch(() => {})
    const result = await docs.load(id)
    if (result.status === 'unavailable') throw Error(result.code)
    if (result.status === 'loaded') {
      if (result.snapshot.schemaVersion !== 1 || !valid(result.snapshot.value)) throw Error('incompatible')
      book.revision = result.snapshot.revision
      book.data = result.snapshot.value
    }
    return book
  }
  saveDraft(draft: Draft): Promise<void> {
    this.latestDraft = { ...draft }
    if (this.draftWrite) return this.draftWrite
    let byId = activeDrafts.get(this.docs)
    if (!byId) {
      byId = new Map()
      activeDrafts.set(this.docs, byId)
    }
    const writes = byId
    const operation = Promise.resolve().then(async () => {
      try {
        while (this.latestDraft) {
          const snapshot = this.latestDraft
          this.latestDraft = undefined
          if (snapshot.text === this.data.draft.text && snapshot.note === this.data.draft.note) continue
          try {
            await this.change(d => {
              d.draft = snapshot
            })
          } catch (error) {
            this.latestDraft ??= snapshot
            throw error
          }
        }
      } finally {
        if (writes.get(this.id) === operation) writes.delete(this.id)
        this.draftWrite = undefined
      }
    })
    this.draftWrite = operation
    writes.set(this.id, operation)
    return operation
  }

  change(edit: (record: RecordData) => void) {
    const next = this.writes.then(async () => {
      const data = structuredClone(this.data)
      edit(data)
      const result = await this.docs.replace({
        contract: 'cordisx.owner-documents/v1',
        documentId: this.id,
        expectedRevision: this.revision,
        schemaVersion: 1,
        value: data,
      })
      if (result.status !== 'accepted') throw Error(result.status === 'conflict' ? 'conflict' : result.code)
      this.revision = result.snapshot.revision
      this.data = data
    })
    this.writes = next.catch(() => {})
    return next
  }
}

function definite(code: string) {
  return [
    'permission-undeclared',
    'permission-denied',
    'permission-scope-denied',
    'invalid-request',
    'invalid-model',
    'invalid-provider',
    'adapter-read-only',
    'turn-not-found',
    'task-not-found',
  ].includes(code)
}
export async function dispatch(
  platform: CordisXPlatform,
  book: Notebook,
  chat: CordisXSessionProjection,
  draft: Draft,
  mode: 'send' | 'steer',
  queued?: Entry,
  live: () => boolean = () => true,
) {
  const run = active(chat), ref = chat.ref, message = outgoing(draft)
  if (chat.state !== 'active' || chat.turns.some(t => t.state === 'unknown') || (mode === 'steer' ? !run : !!run)) {
    throw Error('chat.changed')
  }
  const id = queued?.id ?? crypto.randomUUID()
  await book.change(d => {
    if (d.creationUnverified) throw Error('unverified.session')
    if (d.receipt || d.modelChange || (queued && d.queue[0]?.id !== id)) throw Error('outstanding')
    d.receipt = {
      id,
      draft,
      state: 'dispatching',
      action: mode,
      turn: run?.id ?? '',
      ...(run ? { previousItems: run.items.filter(i => i.kind === 'user-message').map(i => i.id) } : {}),
    }
  })
  if (!live()) {
    await book.change(d => {
      if (d.receipt?.id === id) d.receipt = null
    })
    return
  }
  const result = mode === 'send'
    ? await platform.turns.submit({ session: ref, message })
    : await platform.turns.control({ action: 'steer', session: ref, turnId: run!.id, message })
  if (!result.ok) {
    if (definite(result.error.code)) {
      await book.change(d => {
        if (d.receipt?.id === id) {
          d.receipt = null
          if (queued && d.queue[0]?.id === id) d.queue[0].paused = true
        }
      })
    }
    throw Error(result.error.code)
  }
  if (!same(ref, result.value.session) || !result.value.turnId || (run && result.value.turnId !== run.id)) {
    throw Error('wrong.receipt')
  }
  const turn = result.value.turnId
  const evidence = 'inputReceipt' in result.value
    ? inputEvidence(result.value.inputReceipt, ref, turn, mode === 'steer' ? 'steer' : 'submit')
    : undefined
  if ('inputReceipt' in result.value && !evidence) throw Error('wrong.receipt')
  await book.change(d => {
    if (d.receipt?.id !== id) throw Error('receipt.conflict')
    if (mode === 'steer' && evidence) {
      d.acceptedSteers = [...(d.acceptedSteers ?? []), evidence].slice(-32)
      d.receipt = null
    } else d.receipt = { ...d.receipt, state: 'accepted', turn }
    if (queued) {
      d.queue = d.queue.filter(q => q.id !== id)
      if (d.queue[0]) d.queue[0].after = turn
    } else if (d.draft.text === draft.text && d.draft.note === draft.note) d.draft = { text: '', note: '' }
  })
}
export async function observe(book: Notebook, chat: CordisXSessionProjection) {
  const found = book.data.acceptedSteers?.filter(s =>
    !s.readBack && s.expectedItemId
    && chat.turns.some(t =>
      t.id === s.turn && t.items.some(i => i.kind === 'user-message' && i.id === s.expectedItemId)
    )
  )
  if (found?.length) {
    await book.change(d => {
      for (const item of d.acceptedSteers ?? []) {
        if (found.some(f => f.id === item.id && f.turn === item.turn)) item.readBack = true
      }
    })
  }
  const receipt = book.data.receipt
  if (receipt?.state !== 'accepted') return
  const turn = chat.turns.find(t => t.id === receipt.turn)
  if (!turn) return
  const observed = receipt.action === 'send'
    || (receipt.previousItems
      && turn.items.some(i =>
        i.kind === 'user-message' && !receipt.previousItems!.includes(i.id) && i.text === outgoing(receipt.draft)
      ))
  if (receipt.action === 'steer') {
    if (observed && !receipt.matchingInputSeen) {
      await book.change(d => {
        if (d.receipt?.id === receipt.id) d.receipt.matchingInputSeen = true
      })
    }
    return
  }
  if (observed) {
    await book.change(d => {
      if (d.receipt?.id === receipt.id) d.receipt = null
    })
  }
}
export function releaseReviewedReceipt(book: Notebook, receiptId: string) {
  return book.change(d => {
    if (d.receipt?.id !== receiptId) throw Error('receipt.conflict')
    const head = d.queue[0]
    if (head?.id === receiptId) head.paused = true
    d.receipt = null
  })
}

export function removeQueued(book: Notebook, id: string) {
  return book.change(d => {
    if (d.receipt) throw Error('outstanding')
    const pausedHead = d.queue[0]?.id === id && d.queue[0].paused
    d.queue = d.queue.filter(entry => entry.id !== id)
    if (pausedHead && d.queue[0]) d.queue[0].paused = true
  })
}

export function nextQueued(book: Notebook, chat: CordisXSessionProjection) {
  const first = book.data.queue[0]
  if (
    !first || book.data.creationUnverified || first.paused || book.data.modelChange || book.data.receipt || active(chat)
    || chat.state !== 'active'
  ) {
    return
  }
  // A stopped, missing or failed predecessor requires a user's decision.
  if (chat.turns.at(-1)?.id === first.after && chat.turns.at(-1)?.state === 'completed') return first
}
