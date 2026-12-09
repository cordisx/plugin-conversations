import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const { key } = await import('../src/session.ts')
const { messages } = await import('../src/locales.ts')
const { checkContinuationWorkspaceCompatibility } = await import('../src/continuation-validation.ts')
const {
  listTasksPaginated,
  parseNativeGroups,
  parseNativeProjects,
  readNativeSessionMetadata,
  readTaskPaginated,
} = await import('../src/native-session-metadata.ts')
const {
  extractSessionIdFromSearchUri,
  queryServerSearchMatches,
  toggleSearchOpenState,
} = await import('../src/overview-search.ts')
const {
  buildConversationSections,
  CUSTOM_UNGROUPED_SECTION_ID,
  emptyOrganizationState,
  isSessionPinned,
  matchesSessionSearch,
  moveSession,
  PINNED_SECTION_ID,
  setAllSectionsCollapsed,
  toggleSectionCollapsed,
  setGroupMode,
  setSessionGroup,
  toggleSessionPin,
} = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const {
  CHAT_TURNS_PAGE_LIMIT,
  CATALOG_PAGE_LIMIT,
  mergePaginatedTurns,
  readCachedCatalogSnapshot,
  readCachedSessionProjection,
  resetConversationSwrCacheForTests,
  writeCachedCatalogSnapshot,
  writeCachedSessionProjection,
} = await import('../src/session-cache.ts')

async function loadResolveDefaultExternalTarget() {
  const source = await readFile(new URL('../src/pending-target-bar.tsx', import.meta.url), 'utf8')
  const runtimeUrl = new URL('../src/runtime-targets.ts', import.meta.url).href
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
  const start = compiled.indexOf('export function resolveDefaultExternalTarget')
  const end = compiled.indexOf('export function useChatTargetState')
  const snippet = `import { isLocalRuntimeTarget, pickDefaultTarget } from '${runtimeUrl}';\n${
    compiled.slice(start, end)
  }`
  const mod = await import(`data:text/javascript;base64,${Buffer.from(snippet).toString('base64')}`)
  return mod.resolveDefaultExternalTarget
}

function createMemoryDocuments() {
  const store = new Map()
  return {
    store,
    async load(id) {
      const entry = store.get(id)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) return { status: 'conflict' }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

function createMemoryStorage() {
  const map = new Map()
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem(k) {
      map.delete(k)
    },
  }
}

const t = k => k
const makeSession = (providerId, remoteSessionId, extra = {}) => ({
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId, remoteSessionId },
  hostId: 'local-host',
  model: { providerId, modelId: 'gpt-5.4' },
  cwd: '/Users/dev/cordisxmono',
  title: remoteSessionId,
  state: 'active',
  ...extra,
})

test('native pins, user pins, persistent unpin override, native folders/projects, Recent section, and project grouping mode work seamlessly', async () => {
  const sNativePin1 = makeSession('openai', 'pin-1', {
    title: 'Codex Pinned 1',
    runtime: 'codex',
    pinned: true,
    pinnedOrder: 2,
    projectName: 'cordisxmono',
  })
  const sNativePin0 = makeSession('agy-local', 'pin-0', {
    title: 'AGY Pinned 0',
    runtime: 'agy',
    pinned: true,
    pinnedOrder: 0,
  })
  const sFolder = makeSession('openai', 'folder-1', {
    title: 'Inkra Design',
    runtime: 'codex',
    groupId: 'native-inkra',
    groupName: 'inkra',
    groupOrder: 1,
  })
  const sProject = makeSession('claude-code-local', 'proj-1', {
    title: 'Miniapp Worker',
    runtime: 'claude-code',
    projectId: 'proj-miniapp',
    projectName: 'miniappmono',
    cwd: '/Users/dev/miniappmono',
  })
  const sRecent = makeSession('acp-aiden', 'recent-1', {
    title: 'Aiden Quick Check',
    runtime: 'aiden',
    cwd: '',
  })

  const nativeGroups = parseNativeGroups([
    { id: 'native-inkra', name: 'inkra', position: 0 },
    { id: 'native-game', name: 'Game', position: 1 },
  ])
  const nativeProjects = parseNativeProjects([
    { id: 'proj-cordisx', name: 'cordisxmono', rootPath: '/Users/dev/cordisxmono', pinned: true, position: 0 },
    { id: 'proj-miniapp', name: 'miniappmono', rootPath: '/Users/dev/miniappmono', position: 1 },
  ])

  let org = emptyOrganizationState()
  assert.equal(isSessionPinned(org, sNativePin0), true)
  assert.equal(isSessionPinned(org, sRecent), false)

  let sections = buildConversationSections({
    sessions: [sNativePin1, sNativePin0, sFolder, sProject, sRecent],
    org,
    models: [],
    runtimeTargets: [],
    nativeGroups,
    nativeProjects,
    t,
  })
  assert.deepEqual(
    sections.map(s => [s.kind, s.label, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['pinned', 'group.pinned', ['pin-0', 'pin-1']],
      ['native-group', 'inkra', ['folder-1']],
      ['ungrouped', 'group.ungrouped', ['recent-1']],
      ['project-root', 'group.mode.project.short', []],
    ],
  )
  assert.deepEqual(
    sections.find(s => s.kind === 'project-root')?.children?.map(c => [
      c.kind,
      c.label,
      c.items.map(i => i.ref.remoteSessionId),
    ]),
    [['project', 'miniappmono', ['proj-1']]],
  )

  // Unpinning a natively pinned session persists `pinned: false` across OrganizationStore reload!
  const docs = createMemoryDocuments()
  const store = await OrganizationStore.open(docs)
  await store.mutate(state => toggleSessionPin(state, sNativePin0.ref, true))
  const reloaded = await OrganizationStore.open(docs)
  assert.equal(reloaded.state.sessions[key(sNativePin0.ref)]?.pinned, false)
  assert.equal(isSessionPinned(reloaded.state, sNativePin0), false)

  // Moving a native-grouped session to Recent (`setSessionGroup(..., null, true)`) opts out of its native folder.
  org = setSessionGroup(reloaded.state, sFolder.ref, null, true)
  sections = buildConversationSections({
    sessions: [sNativePin1, sNativePin0, sFolder, sProject, sRecent],
    org,
    models: [],
    runtimeTargets: [],
    nativeGroups,
    nativeProjects,
    t,
  })
  assert.deepEqual(
    sections.find(s => s.id === CUSTOM_UNGROUPED_SECTION_ID)?.items.map(i => i.ref.remoteSessionId),
    ['pin-0', 'folder-1', 'recent-1'],
  )

  // Dragging a natively pinned session out of Pinned to Recent also records persistent `pinned: false`.
  org = moveSession(org, {
    ref: sNativePin1.ref,
    sourceSectionId: PINNED_SECTION_ID,
    targetSectionId: CUSTOM_UNGROUPED_SECTION_ID,
    targetIndex: 0,
    visibleKeysInTarget: [key(sFolder.ref)],
    mode: 'custom',
  })
  assert.equal(isSessionPinned(org, sNativePin1), false)

  // Switching to `project` grouping mode groups sessions by native project / cwd basename.
  org = setGroupMode(org, 'project')
  const projectSections = buildConversationSections({
    sessions: [sNativePin1, sNativePin0, sFolder, sProject, sRecent],
    org,
    models: [],
    runtimeTargets: [],
    nativeProjects,
    t,
  })
  assert.deepEqual(
    projectSections.map(s => [s.label, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['cordisxmono', ['pin-1', 'pin-0', 'folder-1']],
      ['miniappmono', ['proj-1']],
      ['group.unknown.project', ['recent-1']],
    ],
  )

  // Collapse all & expand all use defaultCollapsed polarity so newly paginated groups also stay collapsed.
  const collapsedAll = setAllSectionsCollapsed(
    org,
    projectSections.map(s => s.id),
    true,
  )
  assert.equal(collapsedAll.defaultCollapsed, true)
  assert.deepEqual(collapsedAll.collapsedSections, {})
  const sLaterPaginated = makeSession('openai', 'paginated-later-1', {
    title: 'Paginated Later',
    runtime: 'codex',
    projectName: 'newly-paginated-repo',
    cwd: '/Users/dev/newly-paginated-repo',
  })
  const paginatedSections = buildConversationSections({
    sessions: [sNativePin1, sNativePin0, sFolder, sProject, sRecent, sLaterPaginated],
    org: collapsedAll,
    models: [],
    runtimeTargets: [],
    nativeProjects,
    t,
  })
  assert.equal(paginatedSections.every(s => s.collapsed === true), true)
  const lateSection = paginatedSections.find(s => s.label === 'newly-paginated-repo')
  assert.ok(lateSection)
  assert.equal(lateSection.collapsed, true)
  // Toggling a single group expands only that group while all others stay collapsed.
  const oneExpanded = toggleSectionCollapsed(collapsedAll, lateSection.id)
  const afterSingleToggle = buildConversationSections({
    sessions: [sNativePin1, sNativePin0, sFolder, sProject, sRecent, sLaterPaginated],
    org: oneExpanded,
    models: [],
    runtimeTargets: [],
    nativeProjects,
    t,
  })
  assert.equal(afterSingleToggle.find(s => s.id === lateSection.id)?.collapsed, false)
  assert.equal(
    afterSingleToggle.filter(s => s.id !== lateSection.id).every(s => s.collapsed === true),
    true,
  )

  const expandedAll = setAllSectionsCollapsed(
    oneExpanded,
    paginatedSections.map(s => s.id),
    false,
  )
  assert.equal(expandedAll.defaultCollapsed, undefined)
  assert.deepEqual(expandedAll.collapsedSections, {})
  const afterExpandAll = buildConversationSections({
    sessions: [sNativePin1, sNativePin0, sFolder, sProject, sRecent, sLaterPaginated],
    org: expandedAll,
    models: [],
    runtimeTargets: [],
    nativeProjects,
    t,
  })
  assert.equal(afterExpandAll.every(s => s.collapsed === false), true)
})

test('URI search extraction, metadata/preview search, and non-destructive search panel collapse work as specified', async () => {
  assert.equal(
    extractSessionIdFromSearchUri('codex://threads/01a23af7-859e-74b0-a5f1-48f2a0ffb9a4'),
    '01a23af7-859e-74b0-a5f1-48f2a0ffb9a4',
  )
  assert.equal(
    extractSessionIdFromSearchUri('conversation://c744ffe1-e17b-44b3-87c3-729b72b6a56a'),
    'c744ffe1-e17b-44b3-87c3-729b72b6a56a',
  )
  assert.equal(
    extractSessionIdFromSearchUri(
      'http://127.0.0.1:57870/manager/extensions/conversations/chat/sessions/openai/01a222ae-8954-7a72-aad3-dc0467ec7bc1',
    ),
    '01a222ae-8954-7a72-aad3-dc0467ec7bc1',
  )

  const targetSession = makeSession('aiden', '01a23af7-859e-74b0-a5f1-48f2a0ffb9a4', {
    title: 'miniapp agent',
    preview: 'Investigating sidebar hydration latency',
    projectName: 'miniapp-mono',
    groupName: 'miniappmono',
  })
  const org = emptyOrganizationState()

  assert.equal(
    matchesSessionSearch(targetSession, 'codex://threads/01a23af7-859e-74b0-a5f1-48f2a0ffb9a4', org),
    true,
  )
  assert.equal(matchesSessionSearch(targetSession, 'miniapp agent', org), true)
  assert.equal(matchesSessionSearch(targetSession, 'hydration latency', org), true)
  assert.equal(matchesSessionSearch(targetSession, 'miniapp-mono', org), true)

  // Toggling search closed preserves any active filter query instead of wiping it.
  const activeSearch = { open: true, filter: 'miniapp agent' }
  const collapsedWithFilter = toggleSearchOpenState(activeSearch, false)
  assert.deepEqual(collapsedWithFilter, { open: false, filter: 'miniapp agent' })

  // Server search falls back from pasted URI to extracted raw sessionId if needed.
  const seenSearches = []
  const platform = {
    status: () => ({ hostId: 'h1', mode: 'native', supportedCapabilities: ['tasks.catalog.read'] }),
    tasks: {
      async list(input) {
        seenSearches.push(input?.searchTerm)
        if (input?.searchTerm === '01a23af7-859e-74b0-a5f1-48f2a0ffb9a4') {
          return { ok: true, value: { sessions: [targetSession] } }
        }
        return { ok: true, value: { sessions: [] } }
      },
    },
  }
  const hitResult = await queryServerSearchMatches(
    platform,
    'codex://threads/01a23af7-859e-74b0-a5f1-48f2a0ffb9a4',
  )
  assert.equal(hitResult.ok, true)
  if (hitResult.ok) {
    assert.equal(hitResult.sessions[0]?.ref.remoteSessionId, '01a23af7-859e-74b0-a5f1-48f2a0ffb9a4')
  }
  assert.deepEqual(seenSearches, [
    'codex://threads/01a23af7-859e-74b0-a5f1-48f2a0ffb9a4',
    '01a23af7-859e-74b0-a5f1-48f2a0ffb9a4',
  ])
})

test('client SWR cache hydrates catalog and session projections in 0ms and merges paginated older turns deterministically', async () => {
  const prevStorage = globalThis.localStorage
  const memoryStorage = createMemoryStorage()
  globalThis.localStorage = memoryStorage
  resetConversationSwrCacheForTests()

  try {
    assert.equal(CATALOG_PAGE_LIMIT, 30)
    assert.equal(CHAT_TURNS_PAGE_LIMIT, 30)

    const pinnedSession = makeSession('openai', 'pin-a', { pinned: true, title: 'Pinned Chat' })
    const recentSession = makeSession('agy-local', 'rec-b', { runtime: 'agy', title: 'Recent AGY Chat' })
    writeCachedCatalogSnapshot('host-alpha', {
      sessions: [pinnedSession, recentSession],
      nextCursor: 'cursor-page-2',
      nativeGroups: [{ id: 'g1', name: 'cordisx' }],
      nativeProjects: [{ id: 'p1', name: 'cordisxmono' }],
      models: [],
      runtimeTargets: [],
      org: emptyOrganizationState(),
    })

    // Simulate cold tab reload by clearing in-memory cache while preserving localStorage.
    const savedEntries = new Map(memoryStorage.map)
    resetConversationSwrCacheForTests()
    for (const [k, v] of savedEntries) memoryStorage.setItem(k, v)

    const restoredCatalog = readCachedCatalogSnapshot('host-alpha')
    assert.ok(restoredCatalog)
    assert.deepEqual(
      restoredCatalog.sessions.map(s => s.ref.remoteSessionId),
      ['pin-a', 'rec-b'],
    )
    assert.equal(restoredCatalog.nextCursor, 'cursor-page-2')
    assert.equal(restoredCatalog.nativeGroups[0]?.name, 'cordisx')

    const olderTurns = [
      { id: 't-1', state: 'completed', items: [{ id: 'i-1', kind: 'user-message', text: 'Turn 1' }] },
      { id: 't-2', state: 'completed', items: [{ id: 'i-2', kind: 'assistant-message', text: 'Reply 2' }] },
    ]
    const latestTurns = [
      { id: 't-2', state: 'completed', items: [{ id: 'i-2', kind: 'assistant-message', text: 'Reply 2 updated' }] },
      { id: 't-3', state: 'completed', items: [{ id: 'i-3', kind: 'user-message', text: 'Turn 3' }] },
    ]
    const merged = mergePaginatedTurns(olderTurns, latestTurns)
    assert.deepEqual(merged.map(turn => [turn.id, turn.items[0]?.text]), [
      ['t-1', 'Turn 1'],
      ['t-2', 'Reply 2 updated'],
      ['t-3', 'Turn 3'],
    ])

    const ref = { providerId: 'openai', remoteSessionId: '01a222ae-8954-7a72-aad3-dc0467ec7bc1' }
    writeCachedSessionProjection('host-alpha', {
      contract: 'cordisx.platform-session/v1',
      schemaVersion: 1,
      ref,
      hostId: 'host-alpha',
      model: { providerId: 'openai', modelId: 'gpt-5.4' },
      cwd: '/Users/dev/cordisx',
      title: 'cordisx',
      state: 'active',
      turns: merged,
      hasOlderTurns: true,
      nextBeforeCursor: 'v1:996550614',
      totalTurnCount: 120,
      historySource: 'raw-transcript',
    })

    const savedProjEntries = new Map(memoryStorage.map)
    resetConversationSwrCacheForTests()
    for (const [k, v] of savedProjEntries) memoryStorage.setItem(k, v)

    const restoredProjection = readCachedSessionProjection('host-alpha', ref)
    assert.ok(restoredProjection)
    assert.equal(restoredProjection.turns.length, 3)
    assert.equal(restoredProjection.hasOlderTurns, true)
    assert.equal(restoredProjection.nextBeforeCursor, 'v1:996550614')
    assert.equal(restoredProjection.historySource, 'raw-transcript')
  } finally {
    resetConversationSwrCacheForTests()
    globalThis.localStorage = prevStorage
  }
})

test('paginated platform wrappers, beta.99 banner removal, fixed New Chat row, and raw-transcript continuation fallback meet all UX contracts', async () => {
  const zh = messages(0)
  const en = messages(1)
  assert.equal(zh['group.ungrouped'], '最近')
  assert.equal(en['group.ungrouped'], 'Recent')
  assert.equal(Object.values(zh).some(v => v.includes('beta.99')), false)
  assert.equal(Object.values(en).some(v => v.includes('beta.99')), false)

  const listSrc = await readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8')
  const toolbarSrc = await readFile(new URL('../src/list-toolbar.tsx', import.meta.url), 'utf8')
  const subcardSrc = await readFile(new URL('../src/composer-subcard.tsx', import.meta.url), 'utf8')
  const chatToolbarSrc = await readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8')
  const createMenusSrc = await readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8')
  assert.match(listSrc, /className='cx-new-chat-row'/u)
  assert.doesNotMatch(toolbarSrc, /aria-label=\{t\('group\.new'\)\}/u)
  assert.doesNotMatch(toolbarSrc, /aria-label=\{t\('new\.chat'\)\}/u)
  assert.doesNotMatch(subcardSrc, /className='cx-subcard-runtime-label'/u)
  assert.match(subcardSrc, /data-icon-only='true'/u)
  assert.match(chatToolbarSrc, /cx-trigger-icon-only/u)
  assert.match(createMenusSrc, /cx-trigger-icon-only/u)
  assert.match(chatToolbarSrc, /resolveServiceDisplayLabel/u)
  assert.match(createMenusSrc, /resolveServiceDisplayLabel/u)

  const mockPlatform = {
    tasks: {
      async list(input) {
        return {
          ok: true,
          value: {
            sessions: [makeSession('agy-local', 'agy-1', { pinned: true, preview: 'hi' })],
            nextCursor: input?.cursor ? undefined : 'c-2',
            totalCount: 4448,
            nativeGroups: [{ id: 'ng-1', name: 'cordisx', position: 0 }],
            nativeProjects: [{ id: 'np-1', name: 'cordisxmono', rootPath: '/repo' }],
          },
        }
      },
      async read(input) {
        return {
          ok: true,
          value: {
            ...makeSession(input.session.providerId, input.session.remoteSessionId),
            turns: [],
            hasOlderTurns: true,
            nextBeforeCursor: 'v1:1024',
            totalTurnCount: 88,
            historySource: 'raw-transcript',
          },
        }
      },
    },
  }
  const page = await listTasksPaginated(mockPlatform, { limit: 30, includePinned: true })
  assert.equal(page.ok, true)
  if (page.ok) {
    assert.equal(page.value.totalCount, 4448)
    assert.equal(page.value.nativeGroups[0]?.name, 'cordisx')
    assert.equal(page.value.nativeProjects[0]?.name, 'cordisxmono')
    const meta = readNativeSessionMetadata(page.value.sessions[0])
    assert.equal(meta.runtimeId, 'agy')
    assert.equal(meta.runtimeLabel, 'Antigravity')
    assert.equal(meta.pinned, true)
  }

  const readRes = await readTaskPaginated(mockPlatform, {
    session: { providerId: 'openai', remoteSessionId: '01a222ae' },
    limit: 30,
  })
  assert.equal(readRes.ok, true)
  if (readRes.ok) {
    assert.equal(readRes.value.hasOlderTurns, true)
    assert.equal(readRes.value.nextBeforeCursor, 'v1:1024')
    assert.equal(readRes.value.historySource, 'raw-transcript')
  }

  const resolveDefaultExternalTarget = await loadResolveDefaultExternalTarget()
  const availableModel = {
    hostId: 'codex-local',
    ref: { providerId: 'codex', modelId: 'gpt-5.4' },
    label: 'GPT-5.4',
    isDefault: true,
  }
  const externalProjection = {
    ...makeSession('agy-local', 'agy-ext'),
    model: { providerId: 'agy-local', modelId: 'gemini-2.5-pro' },
    turns: [],
    historySource: 'raw-transcript',
  }
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: externalProjection,
      models: [availableModel],
      runtimeTargets: [],
    }),
    {
      providerId: 'codex',
      modelId: 'gpt-5.4',
      hostId: 'codex-local',
    },
  )

  // Historical modelIds on active local services and local raw-transcript retired providers pass continuation preflight.
  const targetCatalog = [
    {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'openai',
      serviceLabel: 'Codex 官方',
      model: { hostId: 'codex-local:openai', ref: { providerId: 'openai', modelId: 'gpt-5.4' }, label: 'GPT-5.4' },
    },
    {
      runtimeId: 'claude-code',
      runtimeLabel: 'Claude Code',
      serviceId: 'native:claude-code',
      serviceLabel: 'Claude Code',
      model: {
        hostId: 'claude-code-local',
        ref: { providerId: 'claude-code-local', modelId: 'claude-sonnet-4.5' },
        label: 'Claude Sonnet 4.5',
      },
    },
  ]
  const olderModelSource = {
    ...makeSession('openai', 'old-model-chat'),
    hostId: 'codex-local:openai',
    model: { providerId: 'openai', modelId: 'gpt-5.3-codex' },
    cwd: '/Users/dev/cordisxmono',
    turns: [],
  }
  const compatOlder = checkContinuationWorkspaceCompatibility({
    sourceChat: olderModelSource,
    targetModel: targetCatalog[1].model,
    runtimeTargets: targetCatalog,
  })
  assert.equal(compatOlder.ok, true)

  const retiredRawSource = {
    ...makeSession('dyai-gateway', 'retired-raw-chat'),
    hostId: 'codex-local:dyai-gateway',
    model: { providerId: 'dyai-gateway', modelId: 'gpt-5-preview' },
    cwd: '/Users/dev/cordisxmono',
    historySource: 'raw-transcript',
    turns: [],
  }
  const compatRetiredRaw = checkContinuationWorkspaceCompatibility({
    sourceChat: retiredRawSource,
    targetModel: targetCatalog[0].model,
    runtimeTargets: targetCatalog,
  })
  assert.equal(compatRetiredRaw.ok, true)
})
