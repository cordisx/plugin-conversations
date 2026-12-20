import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = el('span')
export const BrandIcon = el('span')
export const SearchableMenu = el('div')
export const ReasoningSlider = el('div')
export const SessionExecutionPolicyControl = el('div')
export const WorkspaceColumns = undefined
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { type: 'search', value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
)
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { ArchivedMutationTracker } = await import('../src/archived-sessions.ts')
const { HISTORY_ACTIVITY_CONTRACT_V1 } = await import('../src/history-activity.ts')
const { messages } = await import('../src/locales.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')
const { createFallbackMeshDeviceFilterContribution } = await import('../src/mesh-sidebar-filter-fallback.ts')
const { buildMeshNodeCatalog } = await import('../src/mesh-peer-meta.ts')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { analyzeSessionTrace } = await import('../src/trace-analytics.ts')
const { buildTraceContextTimeline } = await import('../src/trace-context-model.ts')
const { enrichCompactionChunk } = await import('../src/trace-context-compaction.ts')
const { TraceContextDetail } = await import('../src/trace-context-detail.tsx')
const { buildIntraTurnStepEntries, TraceContextIntraTurnTimeline } = await import(
  '../src/trace-context-intra-turn.tsx'
)
const { TraceContextInspector } = await import('../src/trace-context-inspector.tsx')

const zhDict = messages(0)
const tZh = (key, params) => {
  let text = zhDict[key] ?? key
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v ?? ''))
    }
  }
  return text
}

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 10))
}

function makeTarget(providerId, modelId, extra = {}) {
  return {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: providerId,
    serviceLabel: providerId,
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      ref: { providerId, modelId },
      hostId: providerId,
      label: modelId,
      features: ['text'],
      ...extra,
    },
  }
}

function makeSession(providerId, remoteSessionId, title, extra = {}) {
  return {
    ref: { providerId, remoteSessionId },
    title,
    state: 'active',
    model: { providerId, modelId: 'gpt-5.4' },
    hostId: providerId,
    cwd: '/workspace',
    updatedAt: '2026-12-20T00:00:00Z',
    ...extra,
  }
}

async function loadUseOverviewCatalogHook() {
  const runtimeKey = `__cxV21CatalogHook_${Math.random().toString(36).slice(2)}`
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]))

  let cursor = 0
  let rendering = false
  let dirty = false
  const slots = []
  const pendingEffects = []
  let onStateChange = () => {}

  const runtime = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { value: typeof initial === 'function' ? initial() : initial }
      const setState = next => {
        const prev = slots[idx].value
        const resolved = typeof next === 'function' ? next(prev) : next
        if (!Object.is(prev, resolved)) {
          slots[idx].value = resolved
          if (rendering) dirty = true
          else onStateChange()
        }
      }
      return [slots[idx].value, setState]
    },
    useRef(initial) {
      const idx = cursor++
      if (!(idx in slots)) slots[idx] = { current: initial }
      return slots[idx]
    },
    useEffect(effect, deps) {
      const idx = cursor++
      if (!slots[idx] || depsChanged(slots[idx].deps, deps)) pendingEffects.push({ idx, effect, deps })
    },
    render(fn) {
      rendering = true
      let out
      try {
        do {
          dirty = false
          cursor = 0
          out = fn()
          while (pendingEffects.length > 0) {
            const next = pendingEffects.shift()
            slots[next.idx]?.cleanup?.()
            slots[next.idx] = { deps: next.deps, cleanup: undefined }
            const cleanup = next.effect()
            slots[next.idx].cleanup = typeof cleanup === 'function' ? cleanup : undefined
          }
        } while (dirty)
      } finally {
        rendering = false
      }
      return out
    },
    unmount() {
      for (const slot of slots) {
        const fn = slot?.cleanup
        if (slot) slot.cleanup = undefined
        fn?.()
      }
    },
    setOnStateChange(fn) {
      onStateChange = fn
    },
  }

  globalThis[runtimeKey] = runtime
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8')
  const rewritten = source.replace(
    /from\s+'cordisx\/react'/gu,
    `from 'data:text/javascript,export const { useState, useRef, useEffect } = globalThis.${runtimeKey}'`,
  ).replace(
    /from\s+'\.\/live-session-stream\.js'/gu,
    `from 'data:text/javascript,export const useLiveSidebarStatusStream = () => ({ statusStreamConnected: false })'`,
  ).replace(
    /from\s+'\.\/([^']+)\.js'/gu,
    (_, rel) => `from '${new URL(`../src/${rel}.ts`, import.meta.url).href}'`,
  )
  const { outputText } = ts.transpileModule(rewritten, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  })
  const modUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
  const mod = await import(modUrl)
  return { useOverviewCatalog: mod.useOverviewCatalog, runtime, cleanup: () => delete globalThis[runtimeKey] }
}

// ---------------------------------------------------------------------------
// (a) Mesh device filter `toServerQuery` & catalog fetch on device selection
// ---------------------------------------------------------------------------

test('mesh:device fallback toServerQuery resolves local, node, and group providerIds cleanly', () => {
  const models = [
    {
      ref: { providerId: 'openai', modelId: 'gpt-5.4' },
      hostId: 'local',
      label: 'GPT-5.4',
    },
    {
      ref: { providerId: 'claude-code-local', modelId: 'claude-4' },
      hostId: 'local',
      label: 'Claude 4',
    },
    {
      ref: { providerId: 'mesh:node-gear:openai', modelId: 'gpt-5.4' },
      hostId: 'mesh-node-gear',
      label: 'miniapp-gear',
      mesh: { nodeId: 'node-gear', displayName: 'miniapp-gear', groups: ['gpu', 'office'], status: 'online' },
    },
    {
      ref: { providerId: 'mesh:node-gear:codex', modelId: 'gpt-5.4' },
      hostId: 'mesh-node-gear',
      label: 'miniapp-gear',
      mesh: { nodeId: 'node-gear', displayName: 'miniapp-gear', groups: ['gpu', 'office'], status: 'online' },
    },
    {
      ref: { providerId: 'mesh:node-lab:openai', modelId: 'gpt-5.4' },
      hostId: 'mesh-node-lab',
      label: 'lab-box',
      mesh: { nodeId: 'node-lab', displayName: 'lab-box', groups: ['lab'], status: 'online' },
    },
  ]
  const runtimeTargets = [
    makeTarget('openai', 'gpt-5.4'),
    makeTarget('mesh:node-gear:openai', 'gpt-5.4', {
      mesh: { nodeId: 'node-gear', displayName: 'miniapp-gear', groups: ['gpu', 'office'], status: 'online' },
    }),
  ]
  const sessions = [makeSession('openai', 's-local', 'Local')]
  const catalog = buildMeshNodeCatalog({ targets: runtimeTargets, models, sessions })
  const contrib = createFallbackMeshDeviceFilterContribution(catalog)
  const ctx = { locale: 'zh-CN', sessions, models, runtimeTargets, searchTerm: '' }

  assert.deepEqual(contrib.toServerQuery([], ctx), {})
  assert.deepEqual(contrib.toServerQuery(['local'], ctx), {
    providerIds: ['claude-code-local', 'openai'],
  })
  assert.deepEqual(contrib.toServerQuery(['node:node-gear'], ctx), {
    providerIds: ['mesh:node-gear:codex', 'mesh:node-gear:openai'],
  })
  assert.deepEqual(contrib.toServerQuery(['group:gpu'], ctx), {
    providerIds: ['mesh:node-gear:codex', 'mesh:node-gear:openai'],
  })
  assert.deepEqual(contrib.toServerQuery(['node:node-lab', 'local'], ctx), {
    providerIds: ['claude-code-local', 'mesh:node-lab:openai', 'openai'],
  })
  assert.deepEqual(contrib.toServerQuery(['node:missing-node'], ctx), {})
})

test('useOverviewCatalog syncServerFilterQuery fetches, deduplicates, merges, and cancels stale requests', async () => {
  const { useOverviewCatalog, runtime, cleanup } = await loadUseOverviewCatalogHook()
  const calls = []
  const deferreds = []
  const platform = {
    tasks: {
      list(input) {
        const d = createDeferred()
        calls.push(input)
        deferreds.push(d)
        return d.promise
      },
    },
    models: { list: async () => ({ ok: true, value: { models: [] } }) },
  }
  const liveRef = { current: true }
  const orgStoreRef = { current: undefined }
  const archiveGuardRef = { current: new ArchivedMutationTracker() }

  let latest
  const render = () => {
    latest = runtime.render(() =>
      useOverviewCatalog({
        t: tZh,
        platform,
        hostId: 'host-v21',
        caps: ['tasks.catalog.read'],
        liveRef,
        orgStoreRef,
        archiveGuardRef,
        getChosenModel: () => '',
        chooseModel: () => {},
        setProviderFilter: () => {},
        mutateOrg: () => {},
        setError: () => {},
      })
    )
  }
  runtime.setOnStateChange(render)
  try {
    render()
    // Seed an existing local session
    latest.setSessions([makeSession('openai', 's-local', 'Local Chat')])
    await flushMicrotasks()

    // First filter request: node-a
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-a:openai'] })
    render()
    assert.equal(latest.loadingServerFilter, true)
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].providerIds, ['mesh:node-a:openai'])

    // Second filter request supersedes node-a before it resolves
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-b:openai', 'mesh:node-b:openai'] })
    render()
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1].providerIds, ['mesh:node-b:openai'])

    // Resolve stale node-a response: must be ignored
    deferreds[0].resolve({
      ok: true,
      value: {
        sessions: [makeSession('mesh:node-a:openai', 'stale-1', 'Stale Node A')],
        snapshotId: 'snap-1',
        query: {},
      },
    })
    await flushMicrotasks()
    assert.equal(latest.loadingServerFilter, true)
    assert.ok(!latest.sessions.some(s => s.ref.remoteSessionId === 'stale-1'))

    // Resolve active node-b response with duplicate local session + new remote session
    deferreds[1].resolve({
      ok: true,
      value: {
        sessions: [
          makeSession('openai', 's-local', 'Local Chat'),
          makeSession('mesh:node-b:openai', 'remote-b-1', 'Remote Node B'),
        ],
        snapshotId: 'snap-2',
        query: {},
      },
    })
    await flushMicrotasks()
    assert.equal(latest.loadingServerFilter, false)
    assert.equal(latest.sessions.length, 2)
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'remote-b-1'))

    // Clearing filter cancels/resets cleanly, drops remote-only overlay sessions, and re-selecting re-fetches
    latest.syncServerFilterQuery({})
    render()
    assert.equal(latest.loadingServerFilter, false)
    assert.equal(latest.sessions.length, 1)
    assert.ok(!latest.sessions.some(s => s.ref.remoteSessionId === 'remote-b-1'))
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-b:openai'] })
    render()
    assert.equal(calls.length, 3)
  } finally {
    runtime.unmount()
    cleanup()
  }
})

test('useOverviewCatalog preserves active server filter overlay across unfiltered refresh before or after', async () => {
  const { useOverviewCatalog, runtime, cleanup } = await loadUseOverviewCatalogHook()
  const deferreds = []
  const platform = {
    tasks: {
      list(input) {
        const d = createDeferred()
        deferreds.push({ input, d })
        return d.promise
      },
    },
    models: { list: async () => ({ ok: true, value: { models: [] } }) },
  }
  const liveRef = { current: true }
  const orgStoreRef = { current: undefined }
  const archiveGuardRef = { current: new ArchivedMutationTracker() }

  let latest
  const render = () => {
    latest = runtime.render(() =>
      useOverviewCatalog({
        t: tZh,
        platform,
        hostId: 'host-v21-overlay',
        caps: ['tasks.catalog.read'],
        liveRef,
        orgStoreRef,
        archiveGuardRef,
        getChosenModel: () => '',
        chooseModel: () => {},
        setProviderFilter: () => {},
        mutateOrg: () => {},
        setError: () => {},
      })
    )
  }
  runtime.setOnStateChange(render)
  try {
    render()
    latest.setSessions([makeSession('openai', 's-local-init', 'Initial Open Session')])
    render()

    // Kick off unfiltered refresh AND server filter fetch concurrently
    const refreshAfterPromise = latest.refresh(false)
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-gear:openai'] })
    render()
    assert.equal(deferreds.length, 2)
    assert.equal(latest.loadingServerFilter, true)

    // Case 1: Server filter resolves FIRST with 30 remote sessions
    const gearSessions = Array.from(
      { length: 30 },
      (_, i) =>
        makeSession('mesh:node-gear:openai', `gear-${i}`, `Gear ${i}`, {
          hostId: 'node-gear',
        }),
    )
    deferreds[1].d.resolve({
      ok: true,
      value: { sessions: gearSessions, snapshotId: 'snap-gear', query: {} },
    })
    await flushMicrotasks()
    assert.equal(latest.loadingServerFilter, false)
    assert.equal(latest.sessions.filter(s => s.ref.providerId === 'mesh:node-gear:openai').length, 30)

    // Unfiltered applyCatalogPage(append=false) finishes AFTER syncServerFilterQuery -> MUST NOT wipe overlay
    const localSessions = Array.from({ length: 41 }, (_, i) => makeSession('openai', `local-${i}`, `Local ${i}`))
    deferreds[0].d.resolve({
      ok: true,
      value: { sessions: localSessions, snapshotId: 'snap-local-1', query: {} },
    })
    await refreshAfterPromise
    await flushMicrotasks()
    assert.equal(latest.sessions.filter(s => s.ref.providerId === 'mesh:node-gear:openai').length, 30)
    assert.equal(latest.sessions.filter(s => s.ref.providerId === 'openai').length, 41)

    // Functional setSessions updater (e.g. delete/archive) also removes remote session from overlay
    latest.setSessions(old => old.filter(s => s.ref.remoteSessionId !== 'gear-0'))
    render()
    assert.equal(latest.sessions.filter(s => s.ref.providerId === 'mesh:node-gear:openai').length, 29)
    assert.ok(!latest.sessions.some(s => s.ref.remoteSessionId === 'gear-0'))

    // Case 2: Switch filter to node-lab, unfiltered refresh completes BEFORE syncServerFilterQuery resolves
    latest.syncServerFilterQuery({ providerIds: ['mesh:node-lab:openai'] })
    const refreshBeforePromise = latest.refresh(false)
    render()
    // Switching filters immediately drops stale node-gear overlay
    assert.equal(latest.sessions.filter(s => s.ref.providerId === 'mesh:node-gear:openai').length, 0)
    assert.equal(latest.loadingServerFilter, true)

    deferreds[3].d.resolve({
      ok: true,
      value: { sessions: localSessions.slice(0, 10), snapshotId: 'snap-local-2', query: {} },
    })
    await refreshBeforePromise
    await flushMicrotasks()
    assert.equal(latest.loadingServerFilter, true)
    assert.equal(latest.sessions.length, 10)

    deferreds[2].d.resolve({
      ok: true,
      value: {
        sessions: [makeSession('mesh:node-lab:openai', 'lab-1', 'Lab 1', { hostId: 'node-lab' })],
        snapshotId: 'snap-lab',
        query: {},
      },
    })
    await flushMicrotasks()
    assert.equal(latest.loadingServerFilter, false)
    assert.equal(latest.sessions.length, 11)
    assert.ok(latest.sessions.some(s => s.ref.remoteSessionId === 'lab-1'))

    // Clearing the filter drops overlay and resets loadingServerFilter
    latest.syncServerFilterQuery({})
    render()
    assert.equal(latest.loadingServerFilter, false)
    assert.equal(latest.sessions.length, 10)
    assert.ok(!latest.sessions.some(s => s.ref.remoteSessionId === 'lab-1'))
  } finally {
    runtime.unmount()
    cleanup()
  }
})

test('ConversationList shows loading skeleton instead of empty-filter message while loadingServerFilter is true', () => {
  const models = [
    {
      ref: { providerId: 'mesh:node-gear:openai', modelId: 'gpt-5.4' },
      hostId: 'mesh-node-gear',
      label: 'miniapp-gear',
      mesh: { nodeId: 'node-gear', displayName: 'miniapp-gear', status: 'online' },
    },
  ]
  const baseProps = {
    t: tZh,
    sessions: [makeSession('openai', 's1', 'Local Chat')],
    models,
    runtimeTargets: [],
    org: emptyOrganizationState(),
    creating: false,
    filter: '',
    meshNodeFilter: { kind: 'node', nodeId: 'node-gear' },
    busy: false,
    catalogLoaded: true,
    loadingServerFilter: true,
    unavailable: false,
    hasMore: false,
    canCreate: true,
    canTaskControl: true,
    archivedOpen: false,
    onArchivedOpenChange: () => {},
    onFilterChange: () => {},
    onSearchSubmit: () => {},
    onLoadMore: () => {},
    onOpenCreate: () => {},
    onSelectSession: () => {},
    onArchiveOrRestore: () => {},
    onGroupModeChange: () => {},
    onCreateGroupAndMove: () => {},
    onRenameGroup: () => {},
    onDeleteGroup: () => {},
    onToggleSectionCollapsed: () => {},
    onTogglePin: () => {},
    onSetSessionGroup: () => {},
    onSetSessionTags: () => {},
    onMoveSession: () => {},
    onMoveSessionByDelta: () => {},
  }

  const loadingHtml = renderToStaticMarkup(React.createElement(ConversationList, baseProps))
  assert.match(loadingHtml, /cx-list-skeleton|正在加载会话列表/u)
  assert.doesNotMatch(loadingHtml, /当前筛选条件下暂无会话/u)

  const settledHtml = renderToStaticMarkup(
    React.createElement(ConversationList, { ...baseProps, loadingServerFilter: false }),
  )
  assert.match(settledHtml, /当前筛选条件下暂无会话/u)
})

// ---------------------------------------------------------------------------
// (b) Compaction chunk enrichment & detail drawer sub-sources
// ---------------------------------------------------------------------------

test('enrichCompactionChunk parses enriched Markdown sections and correlates sessionSources without double-counting', () => {
  const enrichedText = [
    'Compaction window: #8',
    'Compaction ID: cmp_abc12345',
    'Retained items: 322 items',
    'Pre → post tokens: 245,000 → 38,000 tok',
    '',
    '## Encrypted Summary',
    'Encrypted size: 126976 bytes',
    'Opaque server-side summary blob cmp_abc12345',
    '',
    '## Retained User Messages',
    '- Fix sidebar mesh device filter',
    '- Enrich compaction drawer breakdown',
    '',
    '## Retained Assistant Messages',
    '- Updated mesh-sidebar-filter-fallback.ts',
    '',
    '## Sender Deliveries',
    '- Subagent delivered schema verification notes',
    '',
    '## Replacement History',
    '- 322 items kept in replacement context',
    '',
    '## Latest Token Usage',
    '245,000 → 38,000 tok',
  ].join('\n')

  const result = enrichCompactionChunk({
    chunkId: 'ctx:t8:cmp-1',
    rawText: enrichedText,
    sessionCompactedSources: [
      {
        id: 'src-cmp-enc',
        category: 'compacted-history',
        label: 'Encrypted summary',
        detail: 'cmp_abc12345 encrypted blob',
        byteSize: 126_976,
        estTokens: 33_415,
      },
    ],
    fallbackTokens: 512,
    fallbackLabel: '压缩',
    labels: {
      compactionEncrypted: '加密摘要',
      compactionRetainedUser: '保留用户消息',
      compactionRetainedAssistant: '保留助手与子代理',
      compactionEncryptedNotice: 'OpenAI / Codex 服务端加密摘要（本地不可解密）',
      compactionWindowPrefix: 'Window',
      compactionRetainedPrefix: '保留',
      compactionRetainedUnit: '项',
      compactionEncryptedBytes: '密文',
      compactionDeliveries: '子代理投递',
      compactionReplacementHistory: '保留历史',
    },
  })

  assert.equal(result.tokenAttribution, 'parsed')
  assert.ok(result.byteSize >= 126_976, `expected byteSize >= 126976, got ${result.byteSize}`)
  assert.ok(result.originDetail?.includes('Window #8'))
  assert.ok(result.originDetail?.includes('124'))
  assert.ok(result.originDetail?.includes('322'))

  const encryptedSubs = result.subSources.filter(s => s.kind === 'compaction-encrypted')
  assert.equal(encryptedSubs.length, 1, 'should correlate encrypted sessionSource without duplicating')
  assert.ok(encryptedSubs[0].detail?.includes('OpenAI / Codex 服务端加密摘要（本地不可解密）'))
  assert.ok(encryptedSubs[0].detail?.includes('cmp_abc12345'))
  assert.ok(encryptedSubs[0].detail?.includes('245,000 → 38,000') || encryptedSubs[0].detail?.includes('245k → 38k'))
  assert.ok(result.subSources.some(s => s.kind === 'compaction-retained-user' && s.count === 2))
  assert.ok(result.subSources.some(s => s.kind === 'compaction-retained-assistant'))
})

test('enrichCompactionChunk falls back cleanly for non-encrypted plaintext payload.message', () => {
  const jsonPayload = JSON.stringify({
    id: 'cmp_plain_99',
    window: 3,
    payload: {
      message: 'Summary of earlier work: implemented sidebar filter and verified tests.',
      replacement_history: [
        { role: 'system', content: 'Always follow repo rules.' },
        { role: 'user', content: 'Check PR CI status' },
        { role: 'assistant', content: 'CI passed on main.' },
        { role: 'tool', type: 'function_call_output', output: 'ok: 120 tests passed' },
      ],
    },
  })

  const result = enrichCompactionChunk({
    chunkId: 'ctx:t3:cmp-plain',
    rawText: jsonPayload,
    sessionCompactedSources: [],
    fallbackTokens: 512,
    fallbackLabel: '压缩',
  })

  assert.equal(result.tokenAttribution, 'parsed')
  assert.ok(result.subSources.some(s => s.kind === 'compaction-summary' && s.content?.includes('verified tests')))
  assert.ok(result.subSources.some(s => s.kind === 'compaction-retained-system' && s.count === 1))
  assert.ok(result.subSources.some(s => s.kind === 'compaction-retained-user' && s.count === 1))
  assert.ok(result.subSources.some(s => s.kind === 'compaction-retained-assistant' && s.count === 1))
  assert.ok(result.subSources.some(s => s.kind === 'compaction-retained-tool' && s.count === 1))
})

test('TraceContextDetail defaults compaction items with subSources to breakdown tab with encrypted notice and tab icons', () => {
  const compactionItem = {
    id: 'ctx:t8:cmp-1',
    orderIndex: 1,
    stepId: 'cmp-1',
    turnId: 't8',
    turnNumber: 8,
    category: 'compaction',
    sourceLabel: '#8 · 压缩',
    originDetail: 'Window #8 · 密文 124 KB · 保留 322 项',
    tokens: 33_500,
    byteSize: 127_500,
    sharePct: 80,
    preview: 'Window #8 · 密文 124 KB · 保留 322 项',
    fullText: 'Compaction window: #8',
    tokenAttribution: 'parsed',
    subSources: [
      {
        id: 'ctx:t8:cmp-1:enc',
        kind: 'compaction-encrypted',
        label: '加密摘要',
        detail: 'OpenAI / Codex 服务端加密摘要（本地不可解密） · Window #8 · cmp_abc12345 · 密文 124 KB',
        byteSize: 126_976,
        tokens: 33_415,
        sharePct: 99.7,
        source: 'parsed',
      },
      {
        id: 'ctx:t8:cmp-1:user',
        kind: 'compaction-retained-user',
        label: '保留用户消息',
        detail: 'Fix sidebar filter',
        byteSize: 524,
        tokens: 85,
        sharePct: 0.3,
        count: 2,
        source: 'parsed',
      },
    ],
  }
  const snapshot = {
    point: {
      index: 0,
      id: 'pt:t8:cmp-1',
      turnId: 't8',
      turnNumber: 8,
      label: '#8 · 压缩',
      shortLabel: '#8',
      category: 'compaction',
      activeTokens: 42_000,
      activeItemCount: 2,
      deltaTokens: -150_000,
      isCompaction: true,
      isTurnEnd: false,
      isPeak: false,
      categoryTotals: { system: 8500, user: 0, assistant: 0, tool: 0, reasoning: 0, compaction: 33500 },
    },
    activeTokens: 42_000,
    visibleContentTokens: 33_500,
    systemOverheadTokens: 8_500,
    tokenSource: 'mixed',
    compactionCountUpToPoint: 1,
    categoryBreakdown: [],
    items: [compactionItem],
  }

  const html = renderToStaticMarkup(
    React.createElement(TraceContextDetail, {
      t: tZh,
      item: compactionItem,
      snapshot,
      onClose: () => {},
    }),
  )
  assert.match(html, /data-active-tab="breakdown"/u)
  assert.match(html, /data-ctx-encrypted-notice="true"/u)
  assert.match(html, /OpenAI \/ Codex 服务端加密摘要（本地不可解密）/u)
  // Every tab button renders an SVG icon before its label span
  const tabMatches = html.match(/<button[^>]*role="tab"[^>]*>.*?<\/button>/gu) ?? []
  assert.equal(tabMatches.length, 4)
  for (const tabHtml of tabMatches) {
    assert.match(tabHtml, /<svg[\s\S]*?<\/svg><span>/u)
  }
})

// ---------------------------------------------------------------------------
// (c) Intra-turn step timeline points, mid-turn compaction & measured usage
// ---------------------------------------------------------------------------

test('buildTraceContextTimeline surfaces measured per-step usage, enriches mid-turn compaction, and renders intra-turn timeline', () => {
  const session = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'openai', remoteSessionId: 'sess-intraturn-1' },
    hostId: 'codex-local',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
    cwd: '/workspace/cordisx',
    title: 'Intra-Turn Test',
    state: 'active',
    turns: [
      {
        id: 'turn-1',
        state: 'completed',
        usage: { inputTokens: 48_000, outputTokens: 1_200, cachedInputTokens: 32_000, contextWindow: 200_000 },
        items: [
          {
            id: 'u-1',
            kind: 'user-message',
            text: 'Inspect repo and run tests.',
            createdAt: '2026-12-20T01:00:00Z',
            usage: { inputTokens: 12_000, cachedInputTokens: 4_000, outputTokens: 80 },
          },
          {
            id: 'tool-1',
            kind: 'tool',
            text: 'exec\nnpm test\noutput:\npassed 10',
            createdAt: '2026-12-20T01:00:05Z',
            usage: { inputTokens: 28_000, cachedInputTokens: 20_000, outputTokens: 220 },
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'exec',
              exitCode: 0,
            },
          },
          {
            id: 'cmp-1',
            kind: 'compaction',
            text:
              'Compaction window: #2\n## Encrypted Summary\nEncrypted size: 65536 bytes\n## Retained User Messages\n- Inspect repo',
            createdAt: '2026-12-20T01:00:10Z',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'compaction',
              state: 'completed',
            },
          },
          {
            id: 'tool-2',
            kind: 'tool',
            text: 'read_file\nsrc/index.ts\nexport const ok = true',
            createdAt: '2026-12-20T01:00:12Z',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'tool',
              state: 'completed',
              name: 'read_file',
              exitCode: 0,
            },
          },
          {
            id: 'a-1',
            kind: 'assistant-message',
            text: 'All done.',
            createdAt: '2026-12-20T01:00:15Z',
            usage: { inputTokens: 18_000, cachedInputTokens: 12_000, outputTokens: 150 },
          },
        ],
      },
    ],
  }

  const analytics = analyzeSessionTrace(session)
  const timeline = buildTraceContextTimeline(session, analytics, {
    userMessage: '用户消息',
    assistantMessage: '助手回复',
    compaction: '压缩',
    toolPrefix: '工具',
  })

  assert.equal(timeline.points.length, 5)
  assert.equal(timeline.points[0].measuredStepInputTokens, 12_000)
  assert.equal(timeline.points[0].measuredStepCachedTokens, 4_000)
  assert.equal(timeline.points[0].measuredStepOutputTokens, 80)
  assert.equal(timeline.points[1].measuredStepInputTokens, 28_000)
  assert.equal(timeline.points[2].isCompaction, true)
  // Step without `usage` gracefully falls back to cumulative activeTokens
  assert.equal(timeline.points[3].measuredStepInputTokens, undefined)
  assert.ok(timeline.points[3].activeTokens > 0)

  const cmpSnapshot = timeline.snapshotAt(2)
  const cmpItem = cmpSnapshot.items.find(i => i.category === 'compaction')
  assert.ok(cmpItem)
  assert.ok(cmpItem.byteSize >= 65_536)
  assert.ok(cmpItem.subSources?.some(s => s.kind === 'compaction-encrypted'))

  const stepEntries = buildIntraTurnStepEntries(timeline.points, '调用')
  assert.deepEqual(
    stepEntries.map(e => e.callLabel),
    ['用户消息', '调用 1 · exec', '压缩', '调用 2 · read_file', '助手回复'],
  )
  assert.equal(stepEntries[1].displayTokens, 28_000)
  assert.equal(stepEntries[1].isMeasured, true)
  assert.equal(stepEntries[3].displayTokens, timeline.points[3].activeTokens)
  assert.equal(stepEntries[3].isMeasured, false)

  const stripHtml = renderToStaticMarkup(
    React.createElement(TraceContextIntraTurnTimeline, {
      t: tZh,
      turnPoints: timeline.points,
      activePointIndex: 2,
      onSelectPointIndex: () => {},
    }),
  )
  assert.match(stripHtml, /本轮调用时间线/u)
  assert.match(stripHtml, /data-compaction="true"/u)
  assert.match(stripHtml, /第 3\/5 步/u)

  // Full inspector renders intra-turn timeline and badges the current step item
  const inspectorHtml = renderToStaticMarkup(
    React.createElement(TraceContextInspector, {
      t: tZh,
      session,
      analytics,
      narrow: false,
    }),
  )
  assert.match(inspectorHtml, /data-ctx-intraturn="true"/u)
  assert.match(inspectorHtml, /data-ctx-current-step-badge="true"/u)
  assert.match(inspectorHtml, /当前调用/u)
})
