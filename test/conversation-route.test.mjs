import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function loadConversationRoute() {
  const source = await readFile(new URL('../src/conversation-route.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

test('conversationRoute parses list, create, session, and legacy mounts across outlets', async () => {
  const { conversationRoute } = await loadConversationRoute()
  const navigated = []
  const navigation = {
    navigate: async ref => {
      navigated.push(ref)
      return { status: 'accepted' }
    },
    resolveLink: async ref => ({
      status: 'accepted',
      url: `https://local.test/${ref.id}/${ref.params?.providerId ?? ''}/${ref.params?.sessionId ?? ''}`,
    }),
  }

  // Legacy Host or minimal test mount without route context
  assert.equal(conversationRoute({ outlet: 'manager.content', navigation: undefined }), undefined)
  assert.equal(conversationRoute({ outlet: 'manager.content', navigation }), undefined)

  // manager.content list / create / session
  const listRoute = conversationRoute({ outlet: 'manager.content', routeDefinitionId: 'web-chat', navigation })
  assert.deepEqual(listRoute.view, { kind: 'list' })

  const createRoute = conversationRoute({
    outlet: 'manager.content',
    routeId: 'conversations:web-chat-new',
    navigation,
  })
  assert.deepEqual(createRoute.view, { kind: 'create' })

  const sessionRoute = conversationRoute({
    outlet: 'manager.content',
    routeDefinitionId: 'web-chat-session',
    params: { providerId: 'codex-local', sessionId: 'sess-1' },
    navigation,
  })
  assert.deepEqual(sessionRoute.view, {
    kind: 'session',
    ref: { providerId: 'codex-local', remoteSessionId: 'sess-1' },
  })
  await sessionRoute.navigate({ kind: 'session', ref: { providerId: 'codex-local', remoteSessionId: 'sess-2' } })
  assert.deepEqual(navigated[0], {
    id: 'web-chat-session',
    params: { providerId: 'codex-local', sessionId: 'sess-2' },
  })
  const link = await sessionRoute.resolveSessionLink({ providerId: 'codex-local', remoteSessionId: 'sess-2' })
  assert.equal(link, 'https://local.test/web-chat-session/codex-local/sess-2')

  // main outlet uses chat* route ids
  const mainSession = conversationRoute({
    outlet: 'main',
    routeDefinitionId: 'chat-session',
    params: { providerId: 'p1', sessionId: 's1' },
    navigation,
  })
  assert.deepEqual(mainSession.view, { kind: 'session', ref: { providerId: 'p1', remoteSessionId: 's1' } })

  // Invalid route fails closed
  assert.throws(
    () =>
      conversationRoute({
        outlet: 'manager.content',
        routeDefinitionId: 'web-chat-session',
        params: { providerId: 'p1', sessionId: '' },
        navigation,
      }),
    /invalid-route/u,
  )
})

test('same-page route state transitions keep selection, create cancel target, narrow back, and back/forward consistent', async () => {
  const { conversationViewKey, initialRouteViewState, transitionRouteViewState } = await loadConversationRoute()

  const s1 = { providerId: 'codex', remoteSessionId: 'a' }
  const s2 = { providerId: 'codex', remoteSessionId: 'b' }

  // Initial undefined or list mount starts with the mobile drawer closed
  assert.deepEqual(initialRouteViewState(undefined), { selected: undefined, creating: false, mobileList: false })
  let state = initialRouteViewState({ kind: 'list' })
  assert.deepEqual(state, { selected: undefined, creating: false, mobileList: false })
  assert.equal(conversationViewKey({ kind: 'list' }), 'list')

  // Select session A
  state = transitionRouteViewState(state, { kind: 'session', ref: s1 })
  assert.deepEqual(state, { selected: s1, creating: false, mobileList: false })

  // Re-delivering the same session preserves object identity
  const sameRefState = transitionRouteViewState(state, {
    kind: 'session',
    ref: { providerId: 'codex', remoteSessionId: 'a' },
  })
  assert.equal(sameRefState.selected, s1)

  // Switch to session B
  state = transitionRouteViewState(state, { kind: 'session', ref: s2 })
  assert.deepEqual(state, { selected: s2, creating: false, mobileList: false })
  assert.notEqual(
    conversationViewKey({ kind: 'session', ref: s1 }),
    conversationViewKey({ kind: 'session', ref: s2 }),
  )

  // Open create from session B: preserves selected B so Cancel can return to it
  state = transitionRouteViewState(state, { kind: 'create' })
  assert.deepEqual(state, { selected: s2, creating: true, mobileList: false })

  // Browser back to session B
  state = transitionRouteViewState(state, { kind: 'session', ref: s2 })
  assert.deepEqual(state, { selected: s2, creating: false, mobileList: false })

  // Browser back or route reset to list keeps the mobile drawer closed
  state = transitionRouteViewState(state, { kind: 'list' })
  assert.deepEqual(state, { selected: undefined, creating: false, mobileList: false })

  // Browser forward to session A
  state = transitionRouteViewState(state, { kind: 'session', ref: s1 })
  assert.deepEqual(state, { selected: s1, creating: false, mobileList: false })
})

test('startup restore guard never overwrites user navigation or same-page route updates', async () => {
  const { shouldApplyStartupRestore } = await loadConversationRoute()

  assert.equal(
    shouldApplyStartupRestore({
      live: true,
      userInteracted: false,
      initialRouteKey: 'list',
      currentRouteKey: 'list',
    }),
    true,
  )
  assert.equal(
    shouldApplyStartupRestore({
      live: true,
      userInteracted: true,
      initialRouteKey: 'list',
      currentRouteKey: 'list',
    }),
    false,
  )
  assert.equal(
    shouldApplyStartupRestore({
      live: true,
      userInteracted: false,
      initialRouteKey: 'list',
      currentRouteKey: 'session:["codex","s1"]',
    }),
    false,
  )
  assert.equal(
    shouldApplyStartupRestore({
      live: false,
      userInteracted: false,
      initialRouteKey: 'list',
      currentRouteKey: 'list',
    }),
    false,
  )
})

test('shouldDefaultToCreatePane lands on New Conversation whenever no valid thread is selected and creation is allowed', async () => {
  const { shouldDefaultToCreatePane } = await loadConversationRoute()
  const active = { providerId: 'codex', remoteSessionId: 's-1' }

  // Initial visit / list route / after archiving or deleting the open thread
  assert.equal(
    shouldDefaultToCreatePane({ creating: false, selected: undefined, unavailable: false, canCreate: true }),
    true,
  )
  // Explicit create route always shows create pane
  assert.equal(
    shouldDefaultToCreatePane({ creating: true, selected: active, unavailable: false, canCreate: true }),
    true,
  )
  // Explicit thread route / clicked thread shows ChatPane
  assert.equal(
    shouldDefaultToCreatePane({ creating: false, selected: active, unavailable: false, canCreate: true }),
    false,
  )
  // Disconnected or read-only without tasks.create falls back to OverviewEmptyPane
  assert.equal(
    shouldDefaultToCreatePane({ creating: false, selected: undefined, unavailable: true, canCreate: true }),
    false,
  )
  assert.equal(
    shouldDefaultToCreatePane({ creating: false, selected: undefined, unavailable: false, canCreate: false }),
    false,
  )
})

test('plugin opts into same-page/v1 route updates without remounting list or reopening documents on route change', async () => {
  const pluginSource = await readFile(new URL('../src/plugin-conversations.tsx', import.meta.url), 'utf8')
  const overviewSource = await readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8')
  const startupSource = await readFile(new URL('../src/use-overview-startup.ts', import.meta.url), 'utf8')
  const routeSource = await readFile(new URL('../src/conversation-route.ts', import.meta.url), 'utf8')
  const combinedOverview = `${overviewSource}\n${startupSource}`

  assert.match(pluginSource, /routeUpdates:\s*'same-page\/v1'/u)
  assert.equal((pluginSource.match(/samePageRouteUpdates/gu) ?? []).length >= 3, true)
  assert.doesNotMatch(pluginSource, /\bas\s+any\b/u)
  assert.doesNotMatch(routeSource, /\bas\s+any\b/u)
  assert.doesNotMatch(pluginSource, /window\.history/u)
  assert.doesNotMatch(overviewSource, /window\.history/u)

  // OverviewPage reacts to authoritative routeKey updates, keeps startup mount effect independent,
  // and protects pre-open org edits and create drafts from async startup overwrites.
  assert.match(overviewSource, /transitionRouteViewState/u)
  assert.match(
    overviewSource,
    /const returnToList = \(\) => \{\s*userInteractedRef\.current = true\s*setMobileList\(true\)\s*\}/u,
  )
  assert.match(overviewSource, /const showingDetail = !mobileList\b/u)
  assert.match(combinedOverview, /shouldApplyStartupRestore/u)
  assert.match(overviewSource, /pendingOrgEditsRef/u)
  assert.match(combinedOverview, /!latestRef\.current\.createDraft\.text && !latestRef\.current\.createDraft\.note/u)
  assert.match(
    combinedOverview,
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?Notebook\.open[\s\S]*?OrganizationStore\.open[\s\S]*?\},\s*\[\]\)/u,
  )
})
