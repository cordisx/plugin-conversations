import { type Copy, diagnostic } from './locales.js'
import { useEffect, useRef, useState } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { Context } from '@deepseek-ai/cordis'
import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { ChatPane } from './chat-pane.js'
import { type Draft, key, Notebook, type Ref, same } from './session.js'
import { CreateSettings, creationSettings, defaults } from './create-settings.js'
import { displayTitle } from './prefix.js'
import './conversation.css'

type Props = { t: Copy; platform: CordisXPlatform; documents: Context['documents'] }
export function OverviewPage({ t, platform, documents }: Props) {
  const [models, setModels] = useState<readonly CordisXModelDescriptor[]>([]),
    [sessions, setSessions] = useState<readonly CordisXSessionSummary[]>([])
  const [cursor, setCursor] = useState<string>(),
    [filter, setFilter] = useState(''),
    [chosen, setChosen] = useState(''),
    [cwd, setCwd] = useState('')
  const [choices, setChoices] = useState(defaults)
  const [providerFilter, setProviderFilter] = useState('')
  const providers = [...new Set(models.map(m => m.ref.providerId))]
  const selectedModel = models.find(m => JSON.stringify(m.ref) === chosen)
  const [selected, select] = useState<Ref>(),
    [creating, createMode] = useState(false),
    [transfer, setTransfer] = useState<Draft>()
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [pending, setPending] = useState(false)
  const lock = useRef(false), live = useRef(true), journal = useRef<Notebook | undefined>(undefined)
  const status = platform.status(), caps = status.supportedCapabilities
  async function work(f: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await f()
    } catch (e) {
      if (live.current) setError(diagnostic(e, t))
    } finally {
      lock.current = false
      if (live.current) setBusy(false)
    }
  }
  const refresh = async (append = false) => {
    const m = caps.includes('models.read') ? await platform.models.list() : undefined
    if (live.current && m?.ok) setModels(m.value.models)
    const list = caps.includes('tasks.catalog.read')
      ? await platform.tasks.list({
        limit: 40,
        ...(append ? { cursor } : {}),
        ...(filter.trim() ? { searchTerm: filter.trim() } : {}),
      })
      : undefined
    if (!live.current) return
    if (list?.ok) {
      setSessions(old =>
        append ? [...new Map([...old, ...list.value.sessions].map(s => [key(s.ref), s])).values()] : list.value.sessions
      )
      setCursor(list.value.nextCursor)
    }
    if (m && !m.ok) throw Error(m.error.code)
    if (list && !list.ok) throw Error(list.error.code)
  }
  useEffect(() => {
    live.current = true
    void work(async () => {
      journal.current = await Notebook.open(documents, 'creation-v1')
      if (live.current) {
        setPending(!!journal.current.data.receipt)
        if (journal.current.data.draft.text || journal.current.data.draft.note) setTransfer(journal.current.data.draft)
        await refresh()
      }
    })
    return () => {
      live.current = false
    }
  }, [])
  async function saveDestination(ref: Ref, snapshot: Draft | undefined, confirmed: boolean) {
    if (!snapshot && confirmed) return
    const dest = await Notebook.open(documents, ref)
    await dest.change(d => {
      if (!confirmed) d.creationUnverified = true
      if (!snapshot || !confirmed) return
      if ((d.draft.text || d.draft.note) && (d.draft.text !== snapshot.text || d.draft.note !== snapshot.note)) {
        throw Error('existing.draft')
      }
      d.draft = snapshot
    })
  }
  const create = () =>
    work(async () => {
      const model = models.find(m => JSON.stringify(m.ref) === chosen), book = journal.current
      if (!book || !model || !cwd.trim() || !live.current) return
      const settings = creationSettings(model, choices)
      const snapshot = transfer
      await book.change(d => {
        if (d.receipt) throw Error('create.pending')
        d.draft = snapshot ?? { text: '', note: '' }
        d.receipt = {
          id: crypto.randomUUID(),
          state: 'dispatching',
          action: 'send',
          turn: '',
          draft: snapshot ?? { text: '', note: '' },
        }
      })
      setPending(true)
      if (!live.current) return
      const r = await platform.tasks.create({ model: model.ref, cwd: cwd.trim(), ...(settings ? { settings } : {}) })
      if (!r.ok) {
        if (
          [
            'permission-denied',
            'permission-scope-denied',
            'invalid-request',
            'invalid-model',
            'invalid-provider',
            'adapter-read-only',
            'permission-undeclared',
          ].includes(r.error.code)
        ) {
          await book.change(d => {
            d.receipt = null
          })
          setPending(false)
        }
        throw Error(r.error.code)
      }
      const s = r.value.session
      if (
        s.ref.providerId !== model.ref.providerId || s.model.modelId !== model.ref.modelId
        || s.model.providerId !== model.ref.providerId
      ) throw Error('wrong.model')
      const confirmed = !settings || ('settingsStatus' in r.value && r.value.settingsStatus === 'applied')
      await book.change(d => {
        if (!d.receipt) throw Error('receipt.conflict')
        d.receipt.createdSession = s.ref
        d.receipt.creationStatus = confirmed ? 'confirmed' : 'unconfirmed'
      })
      await saveDestination(s.ref, snapshot, confirmed)
      if (!confirmed) throw Error('settings.unconfirmed')
      await book.change(d => {
        d.receipt = null
        d.draft = { text: '', note: '' }
      })
      if (!live.current) return
      setPending(false)
      setTransfer(undefined)
      setSessions(old => [s, ...old.filter(v => key(v.ref) !== key(s.ref))])
      select(s.ref)
      createMode(false)
    })
  return (
    <div className='cx-conversations'>
      <aside className='cx-chat-list'>
        <div className='cx-chat-line'>
          <strong>{t('sessions')}</strong>
          {caps.includes('tasks.create') && (
            <Button
              disabled={busy}
              onClick={() => {
                const saved = journal.current?.data.draft
                setTransfer(saved && (saved.text || saved.note) ? saved : undefined)
                createMode(true)
              }}
            >
              {t('new.chat')}
            </Button>
          )}
        </div>
        <label className='cx-chat-label'>
          {t('search')}
          <input className='cx-chat-input' value={filter} onChange={e => setFilter(e.currentTarget.value)} />
        </label>
        <Button disabled={busy} onClick={() => void work(() => refresh())}>{t('find')}</Button>
        {sessions.map(s => (
          <button
            className='cx-conversation-row'
            key={key(s.ref)}
            aria-pressed={!creating && selected && key(s.ref) === key(selected)}
            onClick={() => {
              select(s.ref)
              createMode(false)
            }}
          >
            <strong>{displayTitle(s.title, s.ref.remoteSessionId)}</strong>
            <small className='cx-chat-caption'>{s.ref.providerId} · {s.model.modelId}</small>
          </button>
        ))}
        {cursor && <Button disabled={busy} onClick={() => void work(() => refresh(true))}>{t('more')}</Button>}
      </aside>
      <main className='cx-chat-main'>
        {error && <p role='alert'>{error}</p>}
        {pending && (
          <div role='status'>
            {t('check.creation')}
            <Button
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  await refresh()
                  const journalBook = journal.current!, receipt = journalBook.data.receipt
                  if (!receipt) return
                  const destination = receipt.createdSession
                  const confirmed = receipt.creationStatus === 'confirmed'
                  if (destination) await saveDestination(destination, receipt.draft, confirmed)
                  await journalBook.change(d => {
                    if (d.receipt?.id !== receipt.id) throw Error('receipt.conflict')
                    d.receipt = null
                    d.draft = destination && confirmed ? { text: '', note: '' } : receipt.draft
                  })
                  if (!live.current) return
                  if (destination && confirmed) {
                    select(destination)
                    createMode(false)
                  } else if (receipt.draft.text || receipt.draft.note) {
                    setTransfer(receipt.draft)
                    createMode(true)
                  }
                  setPending(false)
                })}
            >
              {t('ack.creation')}
            </Button>
          </div>
        )}
        {creating
          ? (
            <>
              <label className='cx-chat-label'>
                {t('runtime')}
                <select
                  className='cx-chat-input'
                  value={providerFilter}
                  onChange={e => {
                    setProviderFilter(e.currentTarget.value)
                    setChosen('')
                    setChoices(defaults)
                  }}
                >
                  <option value=''>{t('all.runtimes')}</option>
                  {providers.map(id => <option key={id} value={id}>{id}</option>)}
                </select>
              </label>
              <label className='cx-chat-label'>
                {t('model')}
                <select
                  className='cx-chat-input'
                  value={chosen}
                  onChange={e => {
                    setChosen(e.currentTarget.value)
                    setChoices(defaults)
                  }}
                >
                  <option value=''>{t('choose')}</option>
                  {models.filter(m => !providerFilter || m.ref.providerId === providerFilter).map(m => (
                    <option key={JSON.stringify(m.ref)} value={JSON.stringify(m.ref)}>
                      {m.ref.providerId} / {m.label} · {m.hostId}
                    </option>
                  ))}
                </select>
              </label>
              <label className='cx-chat-label'>
                {t('directory')}
                <input
                  className='cx-chat-input'
                  value={cwd}
                  onChange={e => setCwd(e.currentTarget.value)}
                  placeholder='/absolute/path'
                />
              </label>
              {selectedModel && (
                <CreateSettings
                  t={t}
                  model={selectedModel}
                  choices={choices}
                  setChoices={setChoices}
                />
              )}
              {transfer && (
                <label className='cx-chat-label'>
                  {t('handoff')}
                  <textarea
                    className='cx-chat-input cx-chat-textarea'
                    value={transfer.text}
                    onChange={e => setTransfer({ ...transfer, text: e.currentTarget.value })}
                  />
                </label>
              )}
              <Button
                variant='primary'
                disabled={busy || pending || !chosen || !cwd.trim()}
                onClick={() => void create()}
              >
                {t('create')}
              </Button>
            </>
          )
          : selected
          ? (
            <ChatPane
              t={t}
              key={key(selected)}
              target={selected}
              updateSummary={chat => {
                setSessions(rows => {
                  const current = rows.find(row => same(row.ref, chat.ref))
                  if (
                    !current || current.title === chat.title && current.model.modelId === chat.model.modelId
                      && current.model.providerId === chat.model.providerId && current.state === chat.state
                  ) return rows
                  return rows.map(row =>
                    row === current ? { ...row, title: chat.title, model: chat.model, state: chat.state } : row
                  )
                })
              }}
              models={models}
              platform={platform}
              documents={documents}
              transfer={(s, d) => {
                setCwd(s.cwd)
                setChosen('')
                setProviderFilter('')
                setChoices(defaults)
                setTransfer(d)
                createMode(true)
              }}
            />
          )
          : (
            <p>
              {status.mode === 'unavailable' ? t('no.connection') : sessions.length ? t('select.chat') : t('empty')}
            </p>
          )}
      </main>
    </div>
  )
}
