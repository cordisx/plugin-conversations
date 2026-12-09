import { useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { active, type Draft, Notebook, same } from './session.js'
import { isHydratingSessionModel } from './target-selection.js'

import type { PlatformModelChangeV1 as Request } from '@cordisx/protocol/platform-model-change/v1'
type Outcome = { ok: false; error: { code: string } } | {
  ok: true
  value: { action: string; session: Pick<CordisXSessionProjection, 'ref' | 'model'>; effort?: string }
}

export async function applyIdleModelChange({
  platform,
  book,
  draft,
  chat,
  targetModelId,
  effort,
  read,
  live,
  allowQueued = false,
}: {
  platform: CordisXPlatform
  book: Notebook
  draft: Draft
  chat: CordisXSessionProjection
  targetModelId: string
  effort: string
  read: () => Promise<CordisXSessionProjection>
  live: () => boolean
  allowQueued?: boolean
}) {
  if (
    book.data.receipt
    || (!allowQueued && book.data.queue.length)
    || book.data.modelChange
    || book.data.continuation
  ) return
  if (!allowQueued) await book.saveDraft(draft, 'system')
  const c = await read()
  if (!live() || active(c) || c.state !== 'active' || c.model.modelId !== chat.model.modelId) {
    throw Error('chat.changed')
  }
  const request: Request = {
    action: 'configure-model-v1',
    session: c.ref,
    modelId: targetModelId,
    expectedModelId: c.model.modelId,
    ...(effort ? { effort } : {}),
  }
  await book.change(d => {
    if (d.modelChange || d.receipt || d.continuation || (!allowQueued && d.queue.length)) throw Error('outstanding')
    d.modelChange = { modelId: request.modelId, ...(effort ? { effort } : {}) }
  })
  if (!live()) return
  const control = platform.tasks.control as unknown as (input: Request) => Promise<Outcome>
  const r = await control(request)
  if (!r.ok) {
    if (
      [
        'invalid-model',
        'invalid-request',
        'permission-denied',
        'permission-undeclared',
        'permission-scope-denied',
        'adapter-read-only',
      ].includes(r.error.code)
    ) {
      await book.change(d => {
        delete d.modelChange
      })
    }
    throw Error(r.error.code)
  }
  if (
    r.value.action !== 'configure-model-v1' || !same(r.value.session.ref, c.ref)
    || r.value.session.model.providerId !== c.ref.providerId || r.value.session.model.modelId !== request.modelId
    || effort && r.value.effort !== effort
  ) throw Error('wrong.model')
  const observed = await read()
  if (!isHydratingSessionModel(observed.model.modelId) && observed.model.modelId !== request.modelId) {
    throw Error('wrong.model')
  }
  await book.change(d => {
    delete d.modelChange
  })
}
export function ModelChange({ t, platform, models, chat, book, draft, busy, work, read, live }: {
  t: Copy
  platform: CordisXPlatform
  models: readonly CordisXModelDescriptor[]
  chat: CordisXSessionProjection
  book: Notebook
  draft: Draft
  busy: boolean
  work: (run: () => Promise<void>) => Promise<void>
  read: () => Promise<CordisXSessionProjection>
  live: () => boolean
}) {
  const options = models.filter(m =>
    m.ref.providerId === chat.ref.providerId && m.features?.includes('configure-idle-model/v1')
  )
  const [choice, select] = useState(''), [effort, setEffort] = useState('')
  const target = options.find(m => m.ref.modelId === choice)
  if (!options.length || chat.state !== 'active' || active(chat)) return null
  const change = () =>
    work(async () => {
      if (!target) return
      await applyIdleModelChange({
        platform,
        book,
        draft,
        chat,
        targetModelId: target.ref.modelId,
        effort,
        read,
        live,
      })
      if (live()) {
        select('')
        setEffort('')
      }
    })
  return (
    <details className='cx-disclosure' open={book.data.modelChange ? true : undefined}>
      <summary className='cx-disclosure-summary'>{t('change.model')}</summary>
      <div className='cx-disclosure-panel'>
        {book.data.modelChange
          ? (
            <div className='cx-notice cx-notice-warn' role='status'>
              <span className='cx-notice-text'>
                {t('model.pending')} {book.data.modelChange.modelId}
              </span>
              <Button
                variant='secondary'
                disabled={busy}
                onClick={() =>
                  void work(async () => {
                    await read()
                    await book.change(d => {
                      delete d.modelChange
                    })
                  })}
              >
                {t('ack.input')}
              </Button>
            </div>
          )
          : (
            <div className='cx-disclosure-form'>
              <div className='cx-field-grid'>
                <label className='cx-chat-label'>
                  <span className='cx-label-text'>{t('same.provider.model')}</span>
                  <select
                    className='cx-chat-input cx-select'
                    aria-label={t('same.provider.model')}
                    value={choice}
                    onChange={e => {
                      select(e.currentTarget.value)
                      setEffort('')
                    }}
                  >
                    <option value=''>{t('choose')}</option>
                    {options.map(m => <option key={m.ref.modelId} value={m.ref.modelId}>{m.label}</option>)}
                  </select>
                </label>
                {target && (
                  <label className='cx-chat-label'>
                    <span className='cx-label-text'>{t('effort')}</span>
                    <select
                      className='cx-chat-input cx-select'
                      aria-label={t('effort')}
                      value={effort}
                      onChange={e => setEffort(e.currentTarget.value)}
                    >
                      <option value=''>{t('provider.default')}</option>
                      {target.features?.filter(f => f.startsWith('reasoning-effort/')).map(f => (
                        <option key={f} value={f.slice('reasoning-effort/'.length)}>
                          {f.slice('reasoning-effort/'.length)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className='cx-disclosure-actions'>
                <Button
                  variant='primary'
                  disabled={busy || !target || !!book.data.receipt || !!book.data.queue.length}
                  onClick={() => void change()}
                >
                  {t('apply.model')}
                </Button>
              </div>
            </div>
          )}
      </div>
    </details>
  )
}
