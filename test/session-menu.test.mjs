import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

async function loadTsModule(relativePath, rewrites = {}) {
  const url = new URL(relativePath, import.meta.url)
  const source = await readFile(url, 'utf8')
  let compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  for (const [specifier, replacement] of Object.entries(rewrites)) {
    compiled = compiled.replaceAll(specifier, replacement)
  }
  return `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
}

const sessionUrl = new URL('../src/session.ts', import.meta.url).href
const prefixUrl = new URL('../src/prefix.ts', import.meta.url).href
const runtimeTargetsUrl = new URL('../src/runtime-targets.ts', import.meta.url).href

const actionsUrl = await loadTsModule('../src/session-menu-actions.ts', {
  "'./prefix.js'": `'${prefixUrl}'`,
  "'./runtime-targets.js'": `'${runtimeTargetsUrl}'`,
  "'./session.js'": `'${sessionUrl}'`,
})
const archivedUrl = await loadTsModule('../src/archived-sessions.ts', {
  "'./background-read.js'": `'${new URL('../src/background-read.ts', import.meta.url).href}'`,
  "'./session-menu-actions.js'": `'${actionsUrl}'`,
  "'./session.js'": `'${sessionUrl}'`,
})
const orgUrl = await loadTsModule('../src/organization.ts', {
  "'./session.js'": `'${sessionUrl}'`,
  "'./prefix.js'": `'${prefixUrl}'`,
  "'./runtime-targets.js'": `'${runtimeTargetsUrl}'`,
})
const orgStoreUrl = await loadTsModule('../src/organization-store.ts', {
  "'./organization.js'": `'${orgUrl}'`,
  "'./session-menu-actions.js'": `'${actionsUrl}'`,
  "'./session.js'": `'${sessionUrl}'`,
})

const {
  createActionCooldownGate,
  deleteNativeSession,
  forkNativeSession,
  formatSessionAsMarkdown,
  RENAME_CONTROL_ACTION_V1,
  renameNativeSession,
  resolveSessionControlCapabilities,
  validateSameOriginSessionUrl,
  writeTextToClipboard,
} = await import(actionsUrl)
const {
  archivedRecordFromSummary,
  patchSessionSummaryList,
  projectionToSummary,
  summaryFromArchivedRecord,
} = await import(archivedUrl)
const {
  emptyOrganizationState,
  matchesSessionSearch,
  setSessionCustomTitle,
} = await import(orgUrl)
const { OrganizationStore } = await import(orgStoreUrl)
const { serializeMessage } = await import(prefixUrl)

test('resolveSessionControlCapabilities fails closed without supportedControlActions and never guesses from model, hostId, runtimeId, or global tasks.control', () => {
  const baseSession = {
    ref: { providerId: 'openai', remoteSessionId: 's-1' },
    hostId: 'local-codex',
    runtimeId: 'codex',
    model: { providerId: 'openai', modelId: 'gpt-5' },
    state: 'active',
  }

  // Omitted supportedControlActions -> hide ALL native mutations even with global tasks.control & codex metadata.
  assert.deepEqual(
    resolveSessionControlCapabilities({
      supportedCapabilities: ['tasks.control'],
      session: baseSession,
    }),
    { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false },
  )

  // Explicit advertised set enables only matching actions for active idle session.
  assert.deepEqual(
    resolveSessionControlCapabilities({
      supportedCapabilities: ['tasks.control'],
      session: {
        ...baseSession,
        supportedControlActions: ['fork', 'archive', 'delete', 'rename-v1'],
      },
    }),
    { canFork: true, canArchive: true, canRestore: false, canDelete: true, canRenameNative: true },
  )

  // Partial set (e.g., SSH without fork/rename-v1) exposes only explicitly advertised actions.
  assert.deepEqual(
    resolveSessionControlCapabilities({
      supportedCapabilities: ['tasks.control'],
      session: {
        ...baseSession,
        supportedControlActions: ['archive', 'delete'],
      },
    }),
    { canFork: false, canArchive: true, canRestore: false, canDelete: true, canRenameNative: false },
  )

  // Archived session exposes restore/delete/rename-v1 only when explicitly advertised.
  assert.deepEqual(
    resolveSessionControlCapabilities({
      supportedCapabilities: ['tasks.control'],
      session: {
        ...baseSession,
        state: 'archived',
        supportedControlActions: ['restore', 'delete', 'rename-v1', 'fork', 'archive'],
      },
    }),
    { canFork: false, canArchive: false, canRestore: true, canDelete: true, canRenameNative: true },
  )

  // Active turn or outstanding operation blocks native mutations.
  assert.deepEqual(
    resolveSessionControlCapabilities({
      supportedCapabilities: ['tasks.control'],
      session: {
        ...baseSession,
        supportedControlActions: ['fork', 'archive', 'delete', 'rename-v1'],
      },
      activeTurn: true,
    }),
    { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false },
  )

  // Missing global tasks.control disables all actions even if session advertises them.
  assert.deepEqual(
    resolveSessionControlCapabilities({
      supportedCapabilities: ['tasks.content.read'],
      session: {
        ...baseSession,
        supportedControlActions: ['fork', 'archive', 'restore', 'delete', 'rename-v1'],
      },
    }),
    { canFork: false, canArchive: false, canRestore: false, canDelete: false, canRenameNative: false },
  )
})

test('renameNativeSession dispatches rename-v1 through tasks.control and strictly verifies action, ref, and confirmed title', async () => {
  const ref = { providerId: 'openai', remoteSessionId: 's-rename-native' }
  let seenInput
  const updated = await renameNativeSession(
    {
      tasks: {
        async control(input) {
          seenInput = input
          return {
            ok: true,
            value: {
              action: RENAME_CONTROL_ACTION_V1,
              session: {
                contract: 'cordisx.platform-session/v1',
                schemaVersion: 1,
                ref,
                hostId: 'h',
                model: { providerId: 'openai', modelId: 'gpt-5' },
                cwd: '/workspace',
                title: 'Release Checklist',
                state: 'active',
                supportedControlActions: ['rename-v1', 'archive'],
              },
            },
          }
        },
      },
    },
    ref,
    '  Release   Checklist  ',
  )
  assert.deepEqual(seenInput, { action: 'rename-v1', session: ref, title: 'Release Checklist' })
  assert.equal(updated.title, 'Release Checklist')

  // Rejects mismatched action, mismatched ref, or unconfirmed title.
  await assert.rejects(
    renameNativeSession(
      {
        tasks: {
          async control() {
            return { ok: true, value: { action: 'continue', session: { ref, title: 'Release Checklist' } } }
          },
        },
      },
      ref,
      'Release Checklist',
    ),
    /wrong\.ref/,
  )
  await assert.rejects(
    renameNativeSession(
      {
        tasks: {
          async control() {
            return {
              ok: true,
              value: {
                action: 'rename-v1',
                session: { ref: { providerId: 'openai', remoteSessionId: 'other' }, title: 'Release Checklist' },
              },
            }
          },
        },
      },
      ref,
      'Release Checklist',
    ),
    /wrong\.ref/,
  )
  await assert.rejects(
    renameNativeSession(
      {
        tasks: {
          async control() {
            return { ok: true, value: { action: 'rename-v1', session: { ref, title: 'Old Unchanged Title' } } }
          },
        },
      },
      ref,
      'Release Checklist',
    ),
    /rename\.unconfirmed/,
  )
  await assert.rejects(
    renameNativeSession(
      {
        tasks: {
          async control() {
            throw Error('should-not-call')
          },
        },
      },
      ref,
      '   ',
    ),
    /invalid-request/,
  )
})

test('validateSameOriginSessionUrl accepts only same-origin http(s) links and rejects cross-origin or unsafe schemes', () => {
  const origin = 'http://127.0.0.1:56804'
  assert.equal(
    validateSameOriginSessionUrl('http://127.0.0.1:56804/conversations/openai/s-1?view=full', origin),
    'http://127.0.0.1:56804/conversations/openai/s-1?view=full',
  )
  assert.equal(
    validateSameOriginSessionUrl('/conversations/openai/s-1', origin),
    'http://127.0.0.1:56804/conversations/openai/s-1',
  )
  assert.equal(validateSameOriginSessionUrl('https://evil.invalid/conversations/openai/s-1', origin), undefined)
  assert.equal(validateSameOriginSessionUrl('javascript:alert(1)', origin), undefined)
  assert.equal(validateSameOriginSessionUrl('data:text/html,<script>1</script>', origin), undefined)
  assert.equal(validateSameOriginSessionUrl('http://127.0.0.1:56804/bad\nline', origin), undefined)
  assert.equal(validateSameOriginSessionUrl('', origin), undefined)
  assert.equal(validateSameOriginSessionUrl('/ok', 'null'), undefined)
})

test('formatSessionAsMarkdown preserves all user/assistant line breaks, structured origin metadata, and literal unparsed messages', () => {
  const originUserText = serializeMessage(
    {
      source: { id: 'lark', label: 'Feishu' },
      sender: { id: 'u-1', label: 'Alice' },
      chat: { id: 'c-9', label: 'Release Room' },
    },
    'Line 1\n\n  - nested bullet\n\n```ts\nconst x = 1\n```',
  )
  const malformedLiteral = '@cordisx/message/v1 broken\nsecond line'
  const md = formatSessionAsMarkdown(
    {
      ref: { providerId: 'openai', remoteSessionId: 's-1' },
      title: 'Native Title',
      turns: [
        {
          id: 't1',
          state: 'completed',
          items: [
            { id: 'u1', kind: 'user-message', text: originUserText },
            { id: 'tool1', kind: 'tool', text: 'internal tool output' },
            { id: 'a1', kind: 'assistant-message', text: 'First paragraph\n\nSecond paragraph\nLine 3' },
            { id: 'u2', kind: 'user-message', text: malformedLiteral },
          ],
        },
      ],
    },
    'Local Alias',
  )
  assert.equal(
    md,
    [
      '# Local Alias',
      '> Native title: Native Title',
      '## User\n\n> Source: Feishu (lark)\n> Sender: Alice (u-1)\n> Chat: Release Room (c-9)\n\nLine 1\n\n  - nested bullet\n\n```ts\nconst x = 1\n```',
      '## Assistant\n\nFirst paragraph\n\nSecond paragraph\nLine 3',
      '## User\n\n@cordisx/message/v1 broken\nsecond line',
    ].join('\n\n'),
  )
})

test('createActionCooldownGate blocks overlapping calls and rapid re-triggers until cooldown expires', async () => {
  let clock = 1000
  const gate = createActionCooldownGate(500, () => clock)
  let releaseFirst
  const firstPending = new Promise(resolve => {
    releaseFirst = resolve
  })
  let calls = 0
  const p1 = gate.run(async () => {
    calls += 1
    await firstPending
    return 'done-1'
  })
  assert.equal(gate.isLocked(), true)
  const overlap = await gate.run(async () => {
    calls += 1
    return 'should-skip'
  })
  assert.deepEqual(overlap, { skipped: true })
  releaseFirst()
  assert.deepEqual(await p1, { skipped: false, value: 'done-1' })

  // Still inside cooldown at t=1200ms
  clock = 1200
  assert.equal(gate.isLocked(), true)
  assert.deepEqual(await gate.run(async () => 'too-soon'), { skipped: true })

  // Cooldown expired at t=1500ms
  clock = 1500
  assert.equal(gate.isLocked(), false)
  assert.deepEqual(await gate.run(async () => 'allowed'), { skipped: false, value: 'allowed' })
  assert.equal(calls, 1)
})

test('writeTextToClipboard is write-only and fails cleanly when unavailable', async () => {
  let written = ''
  let readCalled = false
  await writeTextToClipboard('http://127.0.0.1:56804/chat/1', {
    async writeText(value) {
      written = value
    },
    async readText() {
      readCalled = true
      return 'forbidden'
    },
  })
  assert.equal(written, 'http://127.0.0.1:56804/chat/1')
  assert.equal(readCalled, false)
  await assert.rejects(writeTextToClipboard('x', undefined), /clipboard\.unavailable/)
})

test('forkNativeSession and deleteNativeSession verify exact session scope and Host response contracts', async () => {
  const sourceRef = { providerId: 'openai', remoteSessionId: 's-orig' }
  const forkedRef = { providerId: 'openai', remoteSessionId: 's-fork' }

  const forked = await forkNativeSession(
    {
      tasks: {
        async control(input) {
          assert.deepEqual(input, { action: 'fork', session: sourceRef })
          return {
            ok: true,
            value: {
              action: 'fork',
              session: {
                contract: 'cordisx.platform-session/v1',
                schemaVersion: 1,
                ref: forkedRef,
                hostId: 'local-codex',
                model: { providerId: 'openai', modelId: 'gpt-5' },
                cwd: '/workspace',
                state: 'active',
                supportedControlActions: ['fork', 'archive', 'delete'],
              },
            },
          }
        },
      },
    },
    sourceRef,
  )
  assert.deepEqual(forked.ref, forkedRef)

  let deletedInput
  await deleteNativeSession(
    {
      tasks: {
        async control(input) {
          deletedInput = input
          return { ok: true, value: { action: 'delete', session: sourceRef, deleted: true } }
        },
      },
    },
    sourceRef,
  )
  assert.deepEqual(deletedInput, { action: 'delete', session: sourceRef })
})

test('supportedControlActions and plugin display alias round-trip through OrganizationStore, archived records, and list patches', async () => {
  const rows = new Map()
  const docs = {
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
  const ref = { providerId: 'openai', remoteSessionId: 's-roundtrip' }
  const summary = projectionToSummary({
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'h1',
    model: { providerId: 'openai', modelId: 'gpt-5' },
    cwd: '/workspace',
    title: 'Native Title',
    state: 'archived',
    supportedControlActions: ['restore', 'delete'],
  })
  assert.deepEqual(summary.supportedControlActions, ['restore', 'delete'])

  const patched = patchSessionSummaryList(
    [{ ...summary, state: 'active', supportedControlActions: undefined }],
    { ...summary, state: 'active', supportedControlActions: ['archive', 'rename-v1'] },
    false,
  )
  assert.deepEqual(patched[0].supportedControlActions, ['archive', 'rename-v1'])

  const store = await OrganizationStore.open(docs)
  await store.mutate(s => ({
    ...setSessionCustomTitle(s, ref, '  Sprint   Review  '),
    archivedSessions: {
      [JSON.stringify([ref.providerId, ref.remoteSessionId])]: archivedRecordFromSummary(summary),
    },
  }))

  const reloaded = await OrganizationStore.open(docs)
  const archivedRec = Object.values(reloaded.state.archivedSessions)[0]
  assert.deepEqual(summaryFromArchivedRecord(archivedRec).supportedControlActions, ['restore', 'delete'])
  assert.equal(Object.values(reloaded.state.sessions)[0]?.customTitle, 'Sprint Review')
  assert.equal(matchesSessionSearch(summary, 'sprint', reloaded.state, []), true)

  await reloaded.mutate(s => ({ ...setSessionCustomTitle(s, ref, ''), archivedSessions: {} }))
  const cleared = await OrganizationStore.open(docs)
  assert.deepEqual(cleared.state.sessions, emptyOrganizationState().sessions)
})

test('header menu, card menu, and archived list share unified supportedControlActions policy, safe new-tab links, and async delete confirmation', async () => {
  const actionsSource = await readFile(new URL('../src/session-menu-actions.ts', import.meta.url), 'utf8')
  const headerMenuSource = await readFile(new URL('../src/session-header-menu.tsx', import.meta.url), 'utf8')
  const cardMenuSource = await readFile(new URL('../src/conversation-card-menu.tsx', import.meta.url), 'utf8')
  const archivedListSource = await readFile(new URL('../src/archived-list.tsx', import.meta.url), 'utf8')
  const overviewSource = await readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8')

  // No guessing by runtimeId/hostId/model features in session-menu-actions.ts.
  assert.doesNotMatch(
    actionsSource.replace(/\/\*[\s\S]*?\*\//gu, ''),
    /codex-ssh|agy-local|interrupt-only\/v1|runtimeId/u,
  )
  assert.match(actionsSource, /supportedControlActions/u)
  assert.match(actionsSource, /rename-v1/u)

  // All 3 surfaces wire unified capabilities, safe new-tab links with noopener noreferrer, and shared DeleteSessionDialog.
  assert.match(headerMenuSource, /rel='noopener noreferrer'/u)
  assert.match(headerMenuSource, /DeleteSessionDialog/u)
  assert.match(headerMenuSource, /createActionCooldownGate/u)
  assert.match(cardMenuSource, /rel='noopener noreferrer'/u)
  assert.match(archivedListSource, /resolveSessionControlCapabilities/u)
  assert.match(overviewSource, /resolveSessionLink \?\? route\?\.resolveSessionLink/u)

  // Never reads clipboard or fabricates file pickers.
  assert.doesNotMatch(headerMenuSource, /readText|clipboard\.read|webkitdirectory|showDirectoryPicker/u)
  assert.doesNotMatch(cardMenuSource, /readText|clipboard\.read|webkitdirectory|showDirectoryPicker/u)
})
