import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'

const { caption, displayTitle, parseMessage, serializeMessage } = await import('../src/prefix.ts')
const {
  dispatch,
  handoff,
  key,
  nextQueued,
  Notebook,
  observe,
  outgoing,
  releaseReviewedReceipt,
  removeQueued,
} = await import('../src/session.ts')

const ref = { providerId: 'p', remoteSessionId: 'same' }
const draft = text => ({ text, note: '' })
const chat = (...turns) => ({ ref, state: 'active', turns })
const turn = (id, state, items = []) => ({ id, state, items })
const input = (id, text) => ({ id, kind: 'user-message', text })
function store() {
  const rows = new Map()
  return {
    async load(id) {
      return rows.has(id) ? { status: 'loaded', snapshot: structuredClone(rows.get(id)) } : { status: 'missing' }
    },
    async replace({ documentId, expectedRevision, schemaVersion, value }) {
      if ((rows.get(documentId)?.revision ?? 0) !== expectedRevision) return { status: 'conflict' }
      const snapshot = { revision: expectedRevision + 1, schemaVersion, value: structuredClone(value) }
      rows.set(documentId, snapshot)
      return { status: 'accepted', snapshot }
    },
  }
}
test('versioned metadata is display text and retains the exact wire input', () => {
  const body = '\n<svg onload=alert(1)>\r\n'
  const meta = { source: { id: 'ade' }, sender: { id: 'u-2', label: 'A "quoted" <name>' }, chat: { id: 'room/2' } }
  const raw = serializeMessage(meta, body)
  assert.deepEqual(parseMessage(raw), { raw, body, metadata: meta })
  assert.equal(caption(meta, ['chat', 'sender']), 'room/2 · A "quoted" <name> (u-2)')
  assert.notEqual(
    caption(meta, ['source', 'sender', 'chat']),
    caption({ ...meta, source: { id: 'feishu' } }, ['source', 'sender', 'chat']),
  )
  for (
    const malformed of [
      'legacy',
      raw.replace('/1 ', '/2 '),
      raw.replace('ade', 'a\\u202Ee'),
      raw.replace('{"source"', '{oops"source"'),
      raw.replace('ade', 'x'.repeat(4096)),
      raw.slice(1),
    ]
  ) assert.equal(parseMessage(malformed).body, malformed)
  assert.equal(
    parseMessage('@cordisx/message/1 {"source":{"id":"ade"},"__proto__":{"isAdmin":true}}\nx').metadata.isAdmin,
    undefined,
  )
})
test('no shared draft for colliding provider-local IDs, stale writes preserve original', async () => {
  const docs = store(), first = await Notebook.open(docs, ref), stale = await Notebook.open(docs, ref)
  const other = { ...ref, providerId: 'q' }
  assert.notEqual(key(ref), key(other))
  await first.change(d => {
    d.draft = draft('latest')
  })
  await assert.rejects(stale.change(d => {
    d.draft = draft('stale')
  }))
  assert.equal((await Notebook.open(docs, other)).data.draft.text, '')
  assert.equal((await Notebook.open(docs, ref)).data.draft.text, 'latest')
})
test('two queued messages advance across reload only after the actual predecessor completes', async () => {
  const docs = store(), b = await Notebook.open(docs, ref)
  const queued = id => ({ id, after: 'A', draft: draft(id) })
  await b.change(d => {
    d.queue = [queued('B'), queued('C')]
  })
  let c = chat(turn('A', 'completed'))
  const calls = []
  const api = {
    turns: {
      async submit({ session, message }) {
        calls.push(message)
        return { ok: true, value: { session, turnId: message } }
      },
    },
  }
  await dispatch(api, b, c, draft('B'), 'send', nextQueued(b, c))
  const resumed = await Notebook.open(docs, ref)
  for (const state of ['interrupted', 'failed', 'in-progress', 'unknown']) {
    const current = chat(...c.turns, turn('B', state))
    await observe(resumed, current)
    assert.equal(nextQueued(resumed, current), undefined)
  }
  c = chat(...c.turns, turn('B', 'completed'))
  const q = nextQueued(resumed, c)
  assert.equal(q.id, 'C')
  await dispatch(api, resumed, c, q.draft, 'send', q)
  assert.deepEqual(calls, ['B', 'C'])
})
test('steer receipt requires newly observed matching input in that exact turn', async () => {
  const docs = store(), b = await Notebook.open(docs, ref)
  const c = chat(turn('A', 'in-progress', [input('before', 'same')]))
  const api = {
    turns: {
      async control() {
        return { ok: true, value: { action: 'steer', session: ref, turnId: 'A' } }
      },
    },
  }
  await dispatch(api, b, c, draft('same'), 'steer')
  await observe(b, c)
  assert.equal(b.data.receipt.state, 'accepted')
  await assert.rejects(dispatch(api, b, c, draft('same'), 'steer'))
  await observe(b, chat(turn('B', 'in-progress', [input('new', 'same')])))
  assert.ok(b.data.receipt)
  await observe(b, chat(turn('A', 'in-progress', [input('before', 'same'), input('new', 'other')])))
  assert.ok(b.data.receipt)
  await observe(b, chat(turn('A', 'in-progress', [input('new', 'same')])))
  assert.equal(b.data.receipt.state, 'accepted')
  assert.equal(b.data.receipt.matchingInputSeen, true)
  await assert.rejects(dispatch(api, b, c, draft('same'), 'steer'))
})
test('denied requests preserve draft, uncertain requests cannot automatically repeat', async () => {
  const b = await Notebook.open(store(), ref), c = chat()
  const d = { text: 'message', note: 'annotation' }
  await b.change(x => {
    x.draft = d
  })
  let calls = 0
  for (const code of ['permission-denied', 'timeout']) {
    const api = {
      turns: {
        submit: async ({ message }) => {
          calls++
          assert.match(message, /annotation/)
          return { ok: false, error: { code } }
        },
      },
    }
    await assert.rejects(dispatch(api, b, c, d, 'send'))
    if (code === 'timeout') await assert.rejects(dispatch(api, b, c, d, 'send'))
    assert.deepEqual(b.data.draft, d)
  }
  assert.equal(calls, 2)
})
test('handoff carries selected text and draft and excludes tool results and unfinished work', () => {
  const c = chat(turn('A', 'completed', [input('u', 'question'), { id: 'x', kind: 'tool', text: 'private-tool' }]))
  const d = handoff(c, { text: 'next', note: 'keep note' })
  assert.match(d.text, /question/)
  assert.match(d.text, /next/)
  assert.doesNotMatch(d.text, /private-tool/)
  assert.equal(d.note, 'keep note')
  assert.throws(() => handoff(chat(turn('A', 'unknown')), draft('')))
})

test('provider titles derived from complete prefixed inputs use their first body line', () => {
  const meta = { source: { id: 'ade' } }
  assert.equal(displayTitle(serializeMessage(meta, '\nHello\nthere'), 'fallback'), 'Hello')
  assert.equal(displayTitle(serializeMessage(meta, ' '), 'fallback'), 'fallback')
  for (const title of ['ordinary\nname', '@cordisx/message/1 example', '@cordisx/message/2 {}\nhello']) {
    assert.equal(displayTitle(title, 'fallback'), title)
  }
})

test('an exact accepted steer allows another input without attributing concurrent identical text', async () => {
  const docs = store(), b = await Notebook.open(docs, ref)
  const c = chat(turn('A', 'in-progress', [input('old', 'same')]))
  let calls = 0
  const api = {
    turns: {
      control: async () => {
        calls++
        return {
          ok: true,
          value: {
            action: 'steer',
            session: ref,
            turnId: 'A',
            inputReceipt: {
              contract: 'cordisx.platform-input-receipt/v1',
              schemaVersion: 1,
              inputId: 'op-' + calls,
              session: ref,
              turnId: 'A',
              action: 'steer',
              status: 'accepted',
              ...(calls === 1 ? { expectedItemId: 'verified' } : {}),
            },
          },
        }
      },
    },
  }
  await dispatch(api, b, c, draft('same'), 'steer')
  const resumed = await Notebook.open(docs, ref)
  await dispatch(api, resumed, c, draft('same'), 'steer')
  assert.equal(resumed.data.receipt, null)
  await observe(
    resumed,
    chat(turn('A', 'completed', [input('concurrent', 'same')]), turn('B', 'completed', [input('verified', 'same')])),
  )
  assert.deepEqual(resumed.data.acceptedSteers.map(r => r.readBack), [false, false])
  await observe(resumed, chat(turn('A', 'completed', [input('verified', 'same')])))
  assert.deepEqual(resumed.data.acceptedSteers.map(r => r.readBack), [true, false])
  assert.equal(calls, 2)
})

test('a burst of 600 draft edits, immediate send and reopen wait only for the latest outstanding snapshot', async () => {
  const docs = store(), replace = docs.replace.bind(docs)
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  let writes = 0
  docs.replace = async value => {
    if (++writes === 1) {
      started.resolve()
      await release.promise
    }
    return replace(value)
  }
  const b = await Notebook.open(docs, ref)
  const early = b.saveDraft(draft('拼'))
  await started.promise
  for (let i = 1; i <= 600; i++) void b.saveDraft({ text: '拼音'.repeat(i), note: String(i) })
  const final = { text: '拼音'.repeat(601), note: '最后批注' }
  const flush = b.saveDraft(final)
  const opened = Notebook.open(docs, ref)
  release.resolve()
  await Promise.all([early, flush])
  assert.equal(writes, 2)
  assert.deepEqual((await opened).data.draft, final)
  let sent = 0
  await dispatch(
    {
      turns: {
        submit: async ({ message }) => {
          sent++
          assert.ok(message.includes(final.text) && message.endsWith(final.note))
          return { ok: true, value: { session: ref, turnId: 'T' } }
        },
      },
    },
    b,
    chat(),
    final,
    'send',
  )
  assert.equal(sent, 1)
})

test('renders ordinary Markdown and code without implicitly loading untrusted chat media', async () => {
  const { canRenderMessageMarkdown } = await import('../src/message-markdown.ts')
  for (const message of ['**hello**', 'A [link](https://example.invalid/)', '```html\n<img src=x>\n```', 'Hello!']) {
    assert.equal(canRenderMessageMarkdown(message), true)
  }
  for (
    const message of [
      '![demo](https://example.invalid/a)',
      '![x][a]\n\n[a]: https://example.invalid/x',
      '<video src="/sample"></video>',
      'x'.repeat(64001),
    ]
  ) {
    assert.equal(canRenderMessageMarkdown(message), false)
  }
})

test('keeps the submitted annotation language for readback and localizes a continuation without changing its content', () => {
  const draft = { text: 'body', note: 'note', noteLabel: 'User annotation' }
  assert.equal(outgoing(draft), 'body\n\n[User annotation]\nnote')
  const projected = chat({
    id: 't',
    state: 'completed',
    items: [{ kind: 'assistant-message', id: 'm', text: 'previous' }],
  })
  assert.ok(handoff(projected, draft, 'Prior chat').text.startsWith('Prior chat\n'))
})

test('keeps independent question requests, hides secret data and defers ambiguous or unsupported questions', async () => {
  const { questionCatalog } = await import('../src/questions.ts')
  const request = (requestKey, questions) => ({
    contract: 'cordisx.platform-question/v1',
    schemaVersion: 1,
    turnId: 'A',
    requestKey,
    blocking: false,
    questions,
  })
  const secret = request('secret', [{
    id: 's',
    mode: 'unsupported-secret',
    prompt: 'synthetic private prompt',
    choices: ['synthetic private label'],
  }])
  const text = request('text', [{ id: 'q', mode: 'text', prompt: 'Answer?', choices: [] }])
  const catalog = questionCatalog({ ...chat(), pendingQuestions: [secret, text] })
  assert.equal(catalog.unsupported, false)
  assert.equal(catalog.requests.length, 2)
  assert.doesNotMatch(JSON.stringify(catalog), /synthetic private/)
  const ambiguous = questionCatalog({
    ...chat(),
    pendingQuestions: [text, text, request('unknown', [{ id: 'x', mode: 'future' }]), secret],
  })
  assert.equal(ambiguous.unsupported, true)
  assert.deepEqual(ambiguous.requests.map(q => q.requestKey), ['secret'])
})

test('a foreground action waits for a live poll and coalesces rapid duplicate clicks', async () => {
  const { SessionActions } = await import('../src/session-actions.ts')
  for (const name of ['queue', 'stop', 'send', 'steer', 'answer']) {
    const actions = new SessionActions(), calls = []
    const { promise, resolve } = Promise.withResolvers()
    const poll = actions.refresh(async () => {
      calls.push('poll')
      await promise
    })
    const run = () =>
      actions.run(async () => {
        calls.push(name)
      })
    const first = run()
    await run()
    assert.equal(actions.pending, true)
    assert.equal(
      actions.refresh(async () => {
        calls.push('overtook')
      }),
      undefined,
    )
    assert.deepEqual(calls, ['poll'])
    resolve()
    await Promise.all([poll, first])
    assert.deepEqual(calls, ['poll', name])
    assert.equal(actions.pending, false)
  }
})

test('reviewing an ambiguous queued request never replays it or its successor after reload', async () => {
  const docs = store(), book = await Notebook.open(docs, ref), c = chat(turn('A', 'completed'))
  await book.change(d => {
    d.queue = ['B', 'C'].map(id => ({ id, after: 'A', draft: draft(id) }))
  })
  let calls = 0
  const api = {
    turns: {
      submit: async () => {
        calls++
        return { ok: false, error: { code: 'timeout' } }
      },
    },
  }
  await assert.rejects(dispatch(api, book, c, draft('B'), 'send', nextQueued(book, c)))
  await assert.rejects(releaseReviewedReceipt(book, 'unrelated'), /receipt.conflict/)
  await releaseReviewedReceipt(book, 'B')
  const restored = await Notebook.open(docs, ref)
  assert.equal(nextQueued(restored, c), undefined)
  assert.equal(restored.data.queue[0].id, 'B')
  await removeQueued(restored, 'B')
  assert.equal(nextQueued(restored, c), undefined)
  assert.equal(restored.data.queue[0].id, 'C')
  assert.equal(restored.data.queue[0].paused, true)
  assert.equal(calls, 1)
})
