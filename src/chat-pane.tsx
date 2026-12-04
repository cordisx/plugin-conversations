import { type Copy, diagnostic, stateLabel } from './locales.js'
import { useEffect, useRef, useState } from 'cordisx/react'
import { SessionActions } from './session-actions.js'
import { QuestionReply } from './question-reply.js'
import { questionCatalog } from './questions.js'
import { ModelChange } from './model-change.js'
import { Button } from 'cordisx/ui'
import { MessageContent, ProjectedActivity } from './message-content.js'
import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import {
  active,
  dispatch,
  type Draft,
  handoff,
  nextQueued,
  Notebook,
  observe,
  outgoing,
  type Ref,
  releaseReviewedReceipt,
  removeQueued,
  same,
} from './session.js'
import { caption, displayTitle, type Field, parseMessage } from './prefix.js'

type Props = {
  t: Copy
  platform: CordisXPlatform
  documents: Context['documents']
  models: readonly CordisXModelDescriptor[]
  target: Ref
  updateSummary: (chat: CordisXSessionProjection) => void
  initialDraft?: Draft
  transfer: (source: CordisXSessionProjection, draft: Draft) => void
}
const fields: Field[][] = [['source', 'sender', 'chat'], ['sender', 'chat', 'source'], ['chat', 'source', 'sender'], []]
export function ChatPane({ t, platform, documents, target, models, initialDraft, updateSummary, transfer }: Props) {
  const [chat, showChat] = useState<CordisXSessionProjection>(), [book, setBook] = useState<Notebook>()
  const [restoredDraft, showRestoredDraft] = useState(false)
  const [draft, setDraft] = useState<Draft>({ text: '', note: '' }),
    [error, showError] = useState(''),
    [busy, setBusy] = useState(false)
  const [, render] = useState(0), actions = useRef(new SessionActions()), alive = useRef(false)
  const caps = platform.status().supportedCapabilities
  const sync = () => {
    if (alive.current) render(n => n + 1)
  }
  async function read() {
    const r = await platform.tasks.read({ session: target })
    if (!r.ok) throw Error(r.error.code)
    if (!same(target, r.value.ref)) throw Error('wrong.ref')
    if (alive.current) {
      showChat(r.value)
      updateSummary(r.value)
    }
    return r.value
  }
  useEffect(() => {
    let current = true
    alive.current = true
    void (async () => {
      const b = await Notebook.open(documents, target)
      if (!current) return
      if (initialDraft && b.revision === 0) {
        await b.change(d => {
          d.draft = initialDraft
        })
      }
      if (!current) return
      setBook(b)
      setDraft(b.data.draft)
      showRestoredDraft(!!(b.data.draft.text || b.data.draft.note))
      const c = await read()
      if (current) await observe(b, c)
      sync()
    })().catch(e => {
      if (current) showError(diagnostic(e, t))
    })
    return () => {
      current = false
      alive.current = false
    }
  }, [])
  async function work(run: () => Promise<void>) {
    if (!alive.current || actions.current.pending) return
    setBusy(true)
    showError('')
    try {
      await actions.current.run(async () => {
        if (alive.current) await run()
      })
    } catch (e) {
      if (alive.current) showError(diagnostic(e, t))
    } finally {
      if (alive.current) {
        setBusy(false)
        sync()
      }
    }
  }
  const edit = (d: Draft) => {
    setDraft(d)
    showRestoredDraft(false)
    if (book) {
      void book.saveDraft(d).catch(e => {
        if (alive.current) showError(diagnostic(e, t))
      })
    }
  }
  useEffect(() => {
    if (!book || !chat) return
    const wants = active(chat) || book.data.receipt?.state === 'accepted' || book.data.queue.length > 0
    if (!wants) return
    let ended = false
    const tick = async () => {
      if (ended || !alive.current || document.visibilityState === 'hidden') return
      try {
        const c = await read()
        if (ended || !alive.current) return
        await observe(book, c)
        const queued = nextQueued(book, c)
        if (queued && !ended && alive.current && !actions.current.pending) {
          await dispatch(platform, book, c, queued.draft, 'send', queued, () => alive.current)
        }
        sync()
      } catch (e) {
        if (alive.current) {
          showError(diagnostic(e, t))
          clearInterval(poll)
        }
      }
    }
    const poll = setInterval(() => {
      void actions.current.refresh(tick)
    }, 1700)
    return () => {
      ended = true
      clearInterval(poll)
    }
  }, [book, chat?.ref.remoteSessionId, chat?.turns.at(-1)?.state, book?.data.receipt?.state, book?.data.queue.length])
  const questions = chat ? questionCatalog(chat) : undefined
  const send = (mode: 'send' | 'steer' | 'queue') =>
    work(async () => {
      if (!book) return
      if (book.data.creationUnverified) throw Error('unverified.session')
      showRestoredDraft(false)
      const source = { ...draft, ...(draft.note ? { noteLabel: t('annotation.heading') } : {}) }
      outgoing(source)
      await book.saveDraft(source)
      let c = await read()
      if (!alive.current) return
      if (mode === 'send' && 'connectionState' in c && c.connectionState === 'resume-required') {
        if (!caps.includes('tasks.control')) throw Error('resume.needed')
        const resumed = await platform.tasks.control({ action: 'continue', session: target })
        if (!resumed.ok) throw Error(resumed.error.code)
        if (resumed.value.action !== 'continue' || !same(resumed.value.session.ref, target)) throw Error('wrong.ref')
        c = await read()
        if (!alive.current) return
        if ('connectionState' in c && c.connectionState === 'resume-required') throw Error('resume.needed')
      }
      if (mode === 'queue') {
        const turn = active(c)
        if (!turn) throw Error('turn.ended')
        await book.change(d => {
          if (d.queue.length >= 8) throw Error('queue.full')
          d.queue.push({ id: crypto.randomUUID(), draft: source, after: turn.id })
          d.draft = { text: '', note: '' }
        })
      } else await dispatch(platform, book, c, source, mode, undefined, () => alive.current)
      if (alive.current) {
        setDraft(book.data.draft)
        const updated = await read()
        await observe(book, updated)
      }
    })
  const resumeNeeded = chat && 'connectionState' in chat && chat.connectionState === 'resume-required'
  const run = chat && active(chat)
  const runtimeFeatures =
    models.find(m => m.ref.providerId === chat?.ref.providerId && m.ref.modelId === chat.model.modelId)?.features ?? []
  const canSteer = !runtimeFeatures.includes('interrupt-only/v1')
  const receipt = book?.data.receipt
  const uncertain = receipt?.state === 'dispatching'
  const steerPending = book?.data.receipt?.action === 'steer' && book.data.receipt.state === 'accepted'
  return (
    <section className='cx-chat-pane'>
      {error && <p role='alert'>{error}</p>}
      {chat && (
        <>
          <div className='cx-chat-line'>
            <strong>{displayTitle(chat.title, chat.ref.remoteSessionId)}</strong>
            <span>{chat.model.providerId} / {chat.model.modelId} · {stateLabel(chat.state, t)}</span>
          </div>
          <div className='cx-chat-line'>
            <Button
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  const c = await read()
                  if (book) await observe(book, c)
                })}
            >
              {t('refresh')}
            </Button>
            {chat.state === 'archived' && caps.includes('tasks.control') && (
              <Button
                disabled={busy}
                onClick={() =>
                  void work(async () => {
                    const r = await platform.tasks.control({ action: 'restore', session: target })
                    if (!r.ok) throw Error(r.error.code)
                    await read()
                  })}
              >
                {t('restore')}
              </Button>
            )}
            {!run && book && caps.includes('tasks.create') && (
              <Button
                disabled={busy || !!book.data.receipt || !!book.data.queue.length}
                onClick={() =>
                  void work(async () => {
                    await book.saveDraft(draft)
                    const c = await read()
                    if (alive.current) transfer(c, handoff(c, draft, t('handoff.heading')))
                  })}
              >
                {t('continue.with')}
              </Button>
            )}
            {book && (
              <label className='cx-chat-label'>
                {t('source.order')}
                <select
                  className='cx-chat-input'
                  value={fields.findIndex(f => f.join() === book.data.order.join())}
                  onChange={e => {
                    const order = fields[Number(e.currentTarget.value)]
                    void work(() =>
                      book.change(d => {
                        d.order = order
                      })
                    )
                  }}
                >
                  {fields.every(f => f.join() !== book.data.order.join()) && (
                    <option value={-1}>{t('custom.labels')}</option>
                  )}
                  {[t('source.first'), t('sender.first'), t('chat.first'), t('hide.labels')].map((s, i) => (
                    <option key={s} value={i}>{s}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {book && (
            <details>
              <summary>{t('custom.labels')}</summary>
              {[
                ...book.data.order,
                ...(['source', 'sender', 'chat'] as const).filter(f => !book.data.order.includes(f)),
              ].map((f, i) => (
                <div key={f} className='cx-chat-line'>
                  <label>
                    <input
                      type='checkbox'
                      checked={book.data.order.includes(f)}
                      disabled={busy}
                      onChange={() =>
                        void work(() =>
                          book.change(d => {
                            d.order = d.order.includes(f)
                              ? d.order.filter(v => v !== f)
                              : [...d.order, f]
                          })
                        )}
                    />
                    {t(f === 'source' ? 'origin.source' : f === 'sender' ? 'origin.sender' : 'origin.chat')}
                  </label>
                  {i > 0 && book.data.order.includes(f) && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void work(() =>
                          book.change(d => {
                            const at = d.order.indexOf(f)
                            if (at > 0) [d.order[at - 1], d.order[at]] = [d.order[at]!, d.order[at - 1]!]
                          })
                        )}
                    >
                      {t('move.up')}
                    </Button>
                  )}
                </div>
              ))}
            </details>
          )}
          {book && caps.includes('tasks.control') && (
            <ModelChange
              t={t}
              platform={platform}
              models={models}
              chat={chat}
              book={book}
              draft={draft}
              busy={busy}
              work={work}
              read={read}
              live={() => alive.current}
            />
          )}
          {chat.hostId === 'agy-local' && <small className='cx-chat-caption'>{t('agy.tools')}</small>}
          {book?.data.creationUnverified && <p role='status'>{t('unverified.session')}</p>}
          {resumeNeeded && <small className='cx-chat-caption'>{t('resume.needed')}</small>}
          {book && caps.includes('turns.control')
            && questions?.requests.map(q => (
              <QuestionReply
                key={q.requestKey}
                request={q}
                session={target}
                platform={platform}
                t={t}
                busy={busy}
                work={work}
                read={read}
                live={() => alive.current}
              />
            ))}
          {(questions?.unsupported || (!!questions?.requests.length && !caps.includes('turns.control'))) && (
            <p role='status'>{t('question.native')}</p>
          )}
          <div className='cx-chat-log' aria-label={t('history')}>
            {chat.turns.map(turn => (
              <section key={turn.id}>
                {turn.items.map(item => {
                  if (item.kind !== 'user-message' && item.kind !== 'assistant-message') {
                    return <ProjectedActivity key={item.id} item={item} t={t} />
                  }
                  const p = parseMessage(item.text ?? '')
                  const metadata = p.metadata
                  const shown = metadata && book ? book.data.order.filter(f => metadata[f]) : []
                  return (
                    <article className='cx-chat-message' key={item.id} data-role={item.kind}>
                      <small className='cx-chat-caption'>
                        {item.kind === 'user-message' ? t('user') : t('assistant')}
                      </small>
                      {metadata && shown.length > 0 && (
                        <div className='cx-chat-source'>
                          {shown.map(f => (
                            <span key={f} className='cx-origin-field'>
                              <small>
                                {t(f === 'source' ? 'origin.source' : f === 'sender' ? 'origin.sender' : 'origin.chat')}
                              </small>{' '}
                              <bdi>{caption(metadata, [f])}</bdi>
                            </span>
                          ))}
                        </div>
                      )}
                      <MessageContent
                        text={p.body}
                        literal={!metadata && p.raw.startsWith('@cordisx/message/')}
                        t={t}
                      />
                      {p.metadata && (
                        <details>
                          <summary>{t('original')}</summary>
                          <pre className='cx-chat-original'>{p.raw}</pre>
                        </details>
                      )}
                    </article>
                  )
                })}
                <small className='cx-chat-caption'>{stateLabel(turn.state, t)}</small>
                {turn.state === 'in-progress' && <small className='cx-chat-caption'>{t('native.approvals')}</small>}
                {(turn.state === 'failed' || turn.state === 'interrupted') && !!turn.items.findLast(i =>
                  i.kind === 'user-message'
                )?.text
                  && (
                    <Button
                      disabled={busy || !!draft.text || !!draft.note || !!book?.data.receipt}
                      onClick={() => {
                        const text = turn.items.findLast(i => i.kind === 'user-message')?.text
                        if (text) edit({ text, note: '' })
                      }}
                    >
                      {t('retry.draft')}
                    </Button>
                  )}
              </section>
            ))}
          </div>
        </>
      )}
      {book && (
        <>
          {book.data.acceptedSteers?.length
            ? (
              <small className='cx-chat-caption' role='status'>
                {book.data.acceptedSteers.at(-1)?.readBack ? t('steer.observed') : t('steer.received')}
              </small>
            )
            : null}
          {book.data.receipt && (
            <div role='status'>
              {uncertain
                ? t('uncertain')
                : steerPending
                ? (book.data.receipt?.matchingInputSeen ? t('matching.steer') : t('accepted.steer'))
                : t('accepted')}
              {(uncertain || steerPending) && (
                <details>
                  <summary>{t('review.input')}</summary>
                  <pre className='cx-chat-original'>{outgoing(book.data.receipt.draft)}</pre>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void work(async () => {
                        await read()
                        if (alive.current && receipt) await releaseReviewedReceipt(book, receipt.id)
                      })}
                  >
                    {t('ack.input')}
                  </Button>
                </details>
              )}
            </div>
          )}
          {busy && <small role='status'>{t('action.pending')}</small>}
          {restoredDraft && <small role='status'>{t('draft.restored')}</small>}
          {book.data.queue.map(q => (
            <div className='cx-chat-queued' key={q.id}>
              {q.paused ? t('queue.paused') : t('queued')}
              {q.draft.text.slice(0, 80)}{' '}
              <Button
                disabled={busy || !!book.data.receipt}
                onClick={() => void work(() => removeQueued(book, q.id))}
              >
                {t('remove')}
              </Button>
              {!run && book.data.queue[0]?.id === q.id && (
                <Button
                  disabled={busy || !!book.data.receipt}
                  onClick={() =>
                    void work(async () => {
                      const c = await read()
                      if (alive.current) await dispatch(platform, book, c, q.draft, 'send', q, () => alive.current)
                    })}
                >
                  {t('send.first')}
                </Button>
              )}
            </div>
          ))}
          <label className='cx-chat-label'>
            {t('message')}
            <textarea
              className='cx-chat-input cx-chat-textarea'
              aria-label={t('message')}
              disabled={busy}
              value={draft.text}
              maxLength={24000}
              onChange={e => edit({ ...draft, text: e.currentTarget.value })}
            />
          </label>
          <details open={draft.note ? true : undefined}>
            <summary>{t('add.note')}</summary>
            <textarea
              className='cx-chat-input cx-chat-textarea'
              aria-label={t('note')}
              disabled={busy}
              value={draft.note}
              maxLength={4000}
              onChange={e => edit({ ...draft, note: e.currentTarget.value })}
            />
          </details>
          <div className='cx-chat-line'>
            {caps.includes('turns.submit') && (
              <Button
                variant='primary'
                disabled={busy || !!book.data.creationUnverified || !draft.text.trim() || !!book.data.modelChange
                  || !chat || chat.state !== 'active'
                  || !!book.data.receipt
                  || (resumeNeeded && !caps.includes('tasks.control')) || (!run && !!book.data.queue.length)}
                onClick={() => void send(run ? 'queue' : 'send')}
              >
                {run ? t('enqueue') : resumeNeeded ? t('resume.send') : t('send')}
              </Button>
            )}
            {run && caps.includes('turns.control') && (
              <>
                {canSteer && (
                  <Button
                    disabled={busy || !!book.data.creationUnverified || !draft.text.trim() || !!book.data.receipt}
                    onClick={() => void send('steer')}
                  >
                    {t('steer')}
                  </Button>
                )}
                <Button
                  disabled={busy}
                  onClick={() =>
                    void work(async () => {
                      const c = await read()
                      if (!alive.current) return
                      if (active(c)?.id !== run.id) throw Error('changed')
                      const r = await platform.turns.control({ session: target, turnId: run.id, action: 'interrupt' })
                      if (!r.ok) throw Error(r.error.code)
                      await read()
                    })}
                >
                  {t('stop')}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  )
}
