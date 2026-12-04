import type { CordisXSessionProjection } from 'cordisx/contracts'
import type { PendingQuestionV1 } from '@cordisx/protocol/platform-question/v1'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
const id = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 256 && !/[\p{Cc}]/u.test(v)
function parseRequest(value: unknown): PendingQuestionV1 | undefined {
  if (
    !record(value) || value.contract !== 'cordisx.platform-question/v1' || value.schemaVersion !== 1
    || !id(value.requestKey) || !id(value.turnId) || typeof value.blocking !== 'boolean'
    || !Array.isArray(value.questions) || !value.questions.length || value.questions.length > 16
  ) return
  const ids = new Set<string>(), questions: PendingQuestionV1['questions'][number][] = []
  for (const q of value.questions) {
    if (!record(q) || !id(q.id) || ids.has(q.id)) return
    ids.add(q.id)
    if (q.mode === 'unsupported-secret') {
      questions.push({ id: q.id, mode: q.mode, prompt: '', choices: [] })
      continue
    }
    if (
      (q.mode !== 'choice' && q.mode !== 'custom-choice' && q.mode !== 'text')
      || typeof q.prompt !== 'string' || !q.prompt.trim() || q.prompt.length > 4096
      || !Array.isArray(q.choices) || q.choices.length > 32 || !q.choices.every(c =>
        typeof c === 'string' && !!c.trim() && c.length <= 4096
      )
      || (q.mode === 'text' ? q.choices.length > 0 : !q.choices.length)
    ) return
    questions.push({ id: q.id, prompt: q.prompt, mode: q.mode, choices: q.choices })
  }
  return {
    contract: 'cordisx.platform-question/v1',
    schemaVersion: 1,
    requestKey: value.requestKey,
    turnId: value.turnId,
    blocking: value.blocking,
    questions,
  }
}
export function questionCatalog(chat: CordisXSessionProjection) {
  const raw = 'pendingQuestions' in chat ? chat.pendingQuestions : undefined
  if (raw === undefined) return { requests: [], unsupported: false }
  if (!Array.isArray(raw) || raw.length > 128) return { requests: [], unsupported: true }
  const counts = new Map<string, number>()
  for (const r of raw) if (record(r) && id(r.requestKey)) counts.set(r.requestKey, (counts.get(r.requestKey) ?? 0) + 1)
  const requests = raw.map(parseRequest).filter((r): r is PendingQuestionV1 => !!r && counts.get(r.requestKey) === 1)
  return { requests, unsupported: requests.length !== raw.length }
}
