import { useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { questionCatalog } from './questions.js'
import { type Ref, same } from './session.js'

import type {
  AnswerQuestionV1 as Reply,
  PendingQuestionV1 as Request,
  QuestionReplyV1 as Answer,
} from '@cordisx/protocol/platform-question/v1'
type Result = { ok: false; error: { code: string } } | { ok: true; value: Omit<Reply, 'answers'> }
export function QuestionReply(
  { request, session, t, platform, busy, work, read, live }: {
    request: Request
    session: Ref
    t: Copy
    platform: CordisXPlatform
    busy: boolean
    work: (f: () => Promise<void>) => Promise<void>
    read: () => Promise<CordisXSessionProjection>
    live: () => boolean
  },
) {
  const [entries, set] = useState<Record<string, { mode: string; text: string }>>({})
  const [uncertain, setUncertain] = useState(false), locked = useRef(false)
  const answers: Answer[] = request.questions.flatMap((q): Answer[] => {
    const entry = Object.hasOwn(entries, q.id) ? entries[q.id] : undefined
    if (!entry) return []
    if (entry.mode === 'skip') return [{ questionId: q.id, skip: true }]
    if (q.mode === 'unsupported-secret') return []
    if (entry.mode === 'text') {
      return (q.mode === 'text' || q.mode === 'custom-choice') && entry.text.trim()
        ? [{ questionId: q.id, text: entry.text }]
        : []
    }
    if (!entry.mode.startsWith('option:')) return []
    const option = Number(entry.mode.slice(7))
    return q.choices[option] === undefined ? [] : [{ questionId: q.id, option }]
  })
  const submit = () =>
    work(async () => {
      if (locked.current || answers.length !== request.questions.length) return
      locked.current = true
      try {
        const c = await read()
        if (
          !live() || !same(c.ref, session)
          || !questionCatalog(c).requests.some(q => q.requestKey === request.requestKey && q.turnId === request.turnId)
        ) throw Error('question.closed')
        const control = platform.turns.control as unknown as (input: Reply) => Promise<Result>
        setUncertain(true)
        const result = await control({
          session,
          action: 'answer-question-v1',
          turnId: request.turnId,
          requestKey: request.requestKey,
          answers,
        })
        if (!result.ok) {
          if (
            ['permission-denied', 'invalid-request', 'permission-scope-denied', 'permission-undeclared'].includes(
              result.error.code,
            )
          ) setUncertain(false)
          throw Error(result.error.code)
        }
        if (
          result.value.action !== 'answer-question-v1' || !same(result.value.session, session)
          || result.value.turnId !== request.turnId || result.value.requestKey !== request.requestKey
        ) throw Error('wrong.receipt')
        await read()
      } finally {
        locked.current = false
      }
    })
  return (
    <fieldset disabled={busy} className='cx-chat-question'>
      <legend>{t(request.blocking ? 'question.blocking' : 'question.nonblocking')}</legend>
      {request.questions.map(q => (
        <div key={q.id}>
          <label className='cx-chat-label'>
            {q.mode === 'unsupported-secret' ? t('question.secret') : q.prompt}
            <select
              className='cx-chat-input'
              value={entries[q.id]?.mode ?? ''}
              onChange={e => {
                const mode = e.currentTarget.value
                set(v => ({ ...v, [q.id]: { mode, text: v[q.id]?.text ?? '' } }))
              }}
            >
              <option value=''>{t('choose')}</option>
              {q.choices.map((choice, i) => <option key={i} value={'option:' + i}>{choice}</option>)}
              {(q.mode === 'text' || q.mode === 'custom-choice') && <option value='text'>{t('question.custom')}
              </option>}
              <option value='skip'>{t('question.skip')}</option>
            </select>
          </label>
          {(q.mode === 'text' || q.mode === 'custom-choice') && entries[q.id]?.mode === 'text' && (
            <textarea
              className='cx-chat-input cx-chat-textarea'
              aria-label={q.prompt}
              maxLength={4096}
              value={entries[q.id]?.text ?? ''}
              onChange={e => {
                const text = e.currentTarget.value
                set(v => ({ ...v, [q.id]: { mode: 'text', text } }))
              }}
            />
          )}
        </div>
      ))}
      {uncertain
        ? (
          <div role='status'>
            {t('question.pending')}{' '}
            <Button
              onClick={() =>
                void work(async () => {
                  const current = await read()
                  if (live() && questionCatalog(current).requests.some(q => q.requestKey === request.requestKey)) {
                    setUncertain(false)
                  }
                })}
            >
              {t('refresh')}
            </Button>
          </div>
        )
        : (
          <Button disabled={answers.length !== request.questions.length} onClick={() => void submit()}>
            {t('question.reply')}
          </Button>
        )}
    </fieldset>
  )
}
