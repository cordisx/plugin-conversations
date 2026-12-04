import { useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { active, type Draft, Notebook, same } from './session.js'

import type { PlatformModelChangeV1 as Request } from '@cordisx/protocol/platform-model-change/v1'
type Outcome = { ok: false; error: { code: string } } | {
  ok: true
  value: { action: string; session: Pick<CordisXSessionProjection, 'ref' | 'model'>; effort?: string }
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
      if (!target || book.data.receipt || book.data.queue.length || book.data.modelChange) return
      await book.saveDraft(draft)
      const c = await read()
      if (!live() || active(c) || c.state !== 'active' || c.model.modelId !== chat.model.modelId) {
        throw Error('chat.changed')
      }
      const request: Request = {
        action: 'configure-model-v1',
        session: c.ref,
        modelId: target.ref.modelId,
        expectedModelId: c.model.modelId,
        ...(effort ? { effort } : {}),
      }
      await book.change(d => {
        if (d.modelChange || d.receipt || d.queue.length) throw Error('outstanding')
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
      if (observed.model.modelId !== request.modelId) throw Error('wrong.model')
      await book.change(d => {
        delete d.modelChange
      })
      if (live()) {
        select('')
        setEffort('')
      }
    })
  return (
    <details>
      <summary>{t('change.model')}</summary>
      {book.data.modelChange
        ? (
          <p role='status'>
            {t('model.pending')} {book.data.modelChange.modelId}{' '}
            <Button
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
          </p>
        )
        : (
          <>
            <label className='cx-chat-label'>
              {t('same.provider.model')}
              <select
                className='cx-chat-input'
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
                {t('effort')}
                <select
                  className='cx-chat-input'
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
            <Button
              disabled={busy || !target || !!book.data.receipt || !!book.data.queue.length}
              onClick={() => void change()}
            >
              {t('apply.model')}
            </Button>
          </>
        )}
    </details>
  )
}
