import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const {
  readPersistedStatusLayout,
  resetStatusLayout,
  writePersistedStatusLayout,
} = await import('../src/composer-status-layout.ts')
const {
  createComposerStatusBarRegistry,
} = await import('../src/composer-status-bar.ts')
const { BUILTIN_COMPOSER_STATUS_ITEMS } = await import('../src/composer-status-builtins.tsx')
const {
  readConversationsUiPreferences,
  resetConversationsUiPreferences,
} = await import('../src/conversations-ui-preferences.ts')
const {
  buildConversationsSettingsFields,
  ConversationsSettingsPage,
} = await import('../src/conversations-settings-page.tsx')
const {
  canProbeLayeredConversationsConfig,
  getLayeredConversationsPrefsSnapshot,
  guardLayeredOrgMutation,
  hasUserLayeredOverrides,
  hydrateLayeredConversationsPrefs,
  reconcileOrgWithLayeredPrefs,
  resetAllLayeredConversationsOverrides,
  resetLayeredConversationsPrefsForTests,
  saveLayeredConversationsPrefs,
} = await import('../src/layered-user-prefs.ts')
const { emptyOrganizationState, setGroupMode, setListCollapsed } = await import('../src/organization.ts')
const { messages } = await import('../src/locales.ts')

function makeTranslator(index) {
  const catalog = messages(index)
  return key => catalog[key] ?? `[[${key}]]`
}

function makeMemoryStorage() {
  const store = new Map()
  return {
    store,
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, v)
    },
    removeItem: k => {
      store.delete(k)
    },
    clear: () => {
      store.clear()
    },
  }
}

function makeFakeWindow({ protocol = 'https:', mode = 'account', fetchImpl }) {
  return {
    location: { protocol },
    __cordisxSessionPrincipalV1: { mode },
    fetch: fetchImpl,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
}

function withIsolatedGlobals(fn) {
  const storage = makeMemoryStorage()
  const prevStorage = globalThis.localStorage
  const prevWindow = globalThis.window
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  resetLayeredConversationsPrefsForTests()
  writePersistedStatusLayout(resetStatusLayout(), storage)
  resetConversationsUiPreferences(storage)
  return Promise.resolve()
    .then(() => fn(storage))
    .finally(() => {
      resetLayeredConversationsPrefsForTests()
      if (prevStorage === undefined) delete globalThis.localStorage
      else Object.defineProperty(globalThis, 'localStorage', { value: prevStorage, configurable: true })
      if (prevWindow === undefined) delete globalThis.window
      else Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true })
    })
}

test('layered client skips guest-readonly sessions and falls back gracefully on 404 / network errors / abort', async () => {
  await withIsolatedGlobals(async () => {
    let fetchCalls = 0
    const guestWin = makeFakeWindow({
      mode: 'guest-readonly',
      fetchImpl: async () => {
        fetchCalls += 1
        return new Response('{}', { status: 200 })
      },
    })
    assert.equal(canProbeLayeredConversationsConfig(guestWin), false)
    const guestState = await hydrateLayeredConversationsPrefs({ win: guestWin, force: true })
    assert.equal(guestState.synced, false)
    assert.equal(guestState.status, 'unavailable')
    assert.equal(fetchCalls, 0)

    // Older Host returning 404 degrades silently without throwing.
    const olderHostWin = makeFakeWindow({
      fetchImpl: async () => new Response('{"error":"UNKNOWN_NAMESPACE"}', { status: 404 }),
    })
    const olderState = await hydrateLayeredConversationsPrefs({ win: olderHostWin, force: true })
    assert.equal(olderState.synced, false)
    assert.equal(olderState.status, 'unavailable')

    // Network rejection degrades silently.
    const offlineWin = makeFakeWindow({
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    const offlineState = await hydrateLayeredConversationsPrefs({ win: offlineWin, force: true })
    assert.equal(offlineState.synced, false)
    assert.equal(offlineState.status, 'unavailable')

    // Aborted probe resolves cleanly without crashing.
    const controller = new AbortController()
    controller.abort()
    const abortWin = makeFakeWindow({
      fetchImpl: async (_url, init) => {
        if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        return new Response('{}', { status: 200 })
      },
    })
    await hydrateLayeredConversationsPrefs({ win: abortWin, signal: controller.signal, force: true })
  })
})

test('layered client hydrates conversations.ui, syncs unlocked PUT updates, enforces locks, and resets to platform defaults via DELETE', async () => {
  await withIsolatedGlobals(async storage => {
    const requests = []
    let serverEffective = {
      defaultTopCollapsed: true,
      defaultBottomCollapsed: false,
      groupMode: 'project',
      defaultCollapsed: false,
      listCollapsed: false,
      showSessionTimeline: false,
      statusDockLayout: {
        version: 2,
        hiddenIds: ['token-rate'],
        topLeftOrder: ['runtime'],
        topRightOrder: [],
        bottomLeftOrder: [],
        bottomRightOrder: [],
      },
    }
    let serverProvenance = {
      defaultTopCollapsed: 'user',
      defaultBottomCollapsed: 'default',
      groupMode: 'platform',
      defaultCollapsed: 'default',
      listCollapsed: 'default',
      showSessionTimeline: 'user',
      statusDockLayout: 'user',
    }
    const serverLocked = {
      defaultTopCollapsed: false,
      defaultBottomCollapsed: false,
      groupMode: true,
      defaultCollapsed: false,
      listCollapsed: false,
      showSessionTimeline: false,
      statusDockLayout: false,
    }

    const buildPayload = () => ({
      namespace: 'conversations.ui',
      effective: serverEffective,
      provenance: serverProvenance,
      locked: serverLocked,
      lockedKeys: ['groupMode'],
      canManagePlatform: false,
    })

    const fakeWin = makeFakeWindow({
      fetchImpl: async (url, init) => {
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        requests.push({ url: String(url), method, body })
        if (method === 'GET' && url === '/api/config/layers/conversations.ui') {
          return new Response(JSON.stringify(buildPayload()), { status: 200 })
        }
        if (method === 'PUT' && url === '/api/config/user/conversations.ui') {
          for (const [k, v] of Object.entries(body?.values ?? {})) {
            serverEffective = { ...serverEffective, [k]: v }
            serverProvenance = { ...serverProvenance, [k]: 'user' }
          }
          return new Response(JSON.stringify(buildPayload()), { status: 200 })
        }
        if (method === 'DELETE' && String(url).startsWith('/api/config/user/conversations.ui/')) {
          const key = decodeURIComponent(String(url).split('/').pop())
          const platformDefaults = {
            defaultTopCollapsed: false,
            showSessionTimeline: true,
            defaultBottomCollapsed: false,
            statusDockLayout: {
              version: 2,
              hiddenIds: [],
              topLeftOrder: [],
              topRightOrder: [],
              bottomLeftOrder: [],
              bottomRightOrder: [],
            },
          }
          if (Object.hasOwn(platformDefaults, key)) {
            serverEffective = { ...serverEffective, [key]: platformDefaults[key] }
          }
          serverProvenance = { ...serverProvenance, [key]: 'platform' }
          return new Response(JSON.stringify(buildPayload()), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      },
    })

    const hydrated = await hydrateLayeredConversationsPrefs({ win: fakeWin, force: true })
    assert.equal(hydrated.synced, true)
    assert.equal(hydrated.effective.defaultTopCollapsed, true)
    assert.equal(hydrated.effective.groupMode, 'project')
    assert.equal(hydrated.locked.groupMode, true)
    assert.equal(hasUserLayeredOverrides(hydrated), true)

    // Hydrated values mirrored cleanly into local stores.
    assert.equal(readPersistedStatusLayout(storage).defaultTopCollapsed, true)
    assert.deepEqual(readPersistedStatusLayout(storage).hiddenIds, ['token-rate'])
    assert.equal(readConversationsUiPreferences(storage).showSessionTimeline, false)

    // Guard org reconciliation & locked mutation filtering.
    const reconciledOrg = reconcileOrgWithLayeredPrefs(emptyOrganizationState(), hydrated)
    assert.equal(reconciledOrg.groupMode, 'project')
    const guarded = guardLayeredOrgMutation(
      reconciledOrg,
      setListCollapsed(setGroupMode(reconciledOrg, 'tag'), true),
      hydrated,
    )
    assert.equal(guarded.next.groupMode, 'project')
    assert.equal(guarded.next.listCollapsed, true)
    assert.deepEqual(guarded.patch, { listCollapsed: true })

    // Saving a mix of locked (`groupMode`) + unlocked (`defaultBottomCollapsed`) keys filters out locked key.
    await saveLayeredConversationsPrefs({ groupMode: 'tag', defaultBottomCollapsed: true }, fakeWin)
    const putReq = requests.find(req => req.method === 'PUT')
    assert.ok(putReq)
    assert.deepEqual(putReq.body, { values: { defaultBottomCollapsed: true } })
    assert.equal(getLayeredConversationsPrefsSnapshot().effective.defaultBottomCollapsed, true)

    // Resetting all user overrides calls DELETE for each user-overridden unlocked key and restores platform defaults.
    const reset = await resetAllLayeredConversationsOverrides(fakeWin)
    assert.equal(hasUserLayeredOverrides(reset), false)
    assert.equal(reset.effective.defaultTopCollapsed, false)
    assert.equal(reset.effective.showSessionTimeline, true)
    assert.equal(readConversationsUiPreferences(storage).showSessionTimeline, true)
    assert.equal(readPersistedStatusLayout(storage).defaultTopCollapsed, false)
    const deletedKeys = requests
      .filter(req => req.method === 'DELETE')
      .map(req => decodeURIComponent(req.url.split('/').pop()))
    assert.ok(deletedKeys.includes('defaultTopCollapsed'))
    assert.ok(deletedKeys.includes('defaultBottomCollapsed'))
    assert.ok(deletedKeys.includes('showSessionTimeline'))
    assert.ok(deletedKeys.includes('statusDockLayout'))
  })
})

test('ConversationsSettingsPage renders platform lock cues, iconless SchemaForm fields, and reset-to-platform-default action when hydrated', async () => {
  await withIsolatedGlobals(async () => {
    const fakeWin = makeFakeWindow({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            namespace: 'conversations.ui',
            effective: {
              defaultTopCollapsed: true,
              defaultBottomCollapsed: false,
              groupMode: 'project',
              defaultCollapsed: false,
              listCollapsed: true,
              showSessionTimeline: true,
              statusDockLayout: {
                version: 2,
                hiddenIds: [],
                topLeftOrder: [],
                topRightOrder: [],
                bottomLeftOrder: [],
                bottomRightOrder: [],
              },
            },
            provenance: {
              defaultTopCollapsed: 'user',
              defaultBottomCollapsed: 'default',
              groupMode: 'platform',
              defaultCollapsed: 'default',
              listCollapsed: 'user',
              showSessionTimeline: 'default',
              statusDockLayout: 'platform',
            },
            locked: {
              defaultTopCollapsed: false,
              defaultBottomCollapsed: false,
              groupMode: true,
              defaultCollapsed: false,
              listCollapsed: false,
              showSessionTimeline: false,
              statusDockLayout: true,
            },
            lockedKeys: ['groupMode', 'statusDockLayout'],
            canManagePlatform: false,
          }),
          { status: 200 },
        ),
    })

    await hydrateLayeredConversationsPrefs({ win: fakeWin, force: true })
    const tZh = makeTranslator(0)
    const registry = createComposerStatusBarRegistry({ initialItems: BUILTIN_COMPOSER_STATUS_ITEMS })

    // 1. Declarative SchemaForm mode (fallback without Host page headerActions):
    //    no full-width conversations-layered-bar banner; compact reset action lives in top-right section header actions.
    const captured = []
    const MockHostSchemaForm = Object.assign(
      props => {
        captured.push(props)
        return React.createElement(
          'div',
          { 'data-testid': 'mock-host-schema-form' },
          props.renderGroupHeaderActions?.['dock-defaults'] ?? null,
        )
      },
      { supportsDeclarativeFields: true },
    )

    const hostHtml = renderToStaticMarkup(
      React.createElement(ConversationsSettingsPage, {
        t: tZh,
        registry,
        schemaFormComponent: MockHostSchemaForm,
      }),
    )

    assert.ok(!hostHtml.includes('[['), `raw i18n key leaked: ${hostHtml}`)
    assert.ok(hostHtml.includes('data-layered-synced="true"'))
    assert.equal(hostHtml.includes('data-testid="conversations-layered-bar"'), false)
    assert.ok(captured[0].renderGroupHeaderActions?.['dock-defaults'], 'expected top-right group header action')
    assert.ok(hostHtml.includes('data-testid="reset-platform-defaults-btn"'))
    assert.ok(hostHtml.includes('恢复平台默认'))
    assert.ok(hostHtml.includes('已保存个人偏好覆盖，点击恢复平台默认'))
    assert.ok(hostHtml.includes('data-dock-layout-locked="true"'))
    assert.ok(hostHtml.includes('平台已锁定'))
    // Org unavailable note is suppressed when server layered persistence is active.
    assert.equal(hostHtml.includes('data-testid="conversations-org-unavailable-note"'), false)

    // 1b. Hosted page headerActions mode: no duplicate inline reset button or banner card in page body.
    captured.length = 0
    const hostedHeaderHtml = renderToStaticMarkup(
      React.createElement(ConversationsSettingsPage, {
        t: tZh,
        registry,
        hasHostHeaderActions: true,
        schemaFormComponent: MockHostSchemaForm,
      }),
    )
    assert.equal(hostedHeaderHtml.includes('data-testid="conversations-layered-bar"'), false)
    assert.equal(hostedHeaderHtml.includes('data-testid="reset-platform-defaults-btn"'), false)
    assert.equal(captured[0].renderGroupHeaderActions, undefined)

    const fields = captured[0].fields
    for (const field of fields) {
      assert.equal(field.icon, undefined, `unexpected icon on ${field.key}`)
    }
    const groupField = fields.find(f => f.key === 'groupMode')
    assert.equal(groupField.disabled, true)
    assert.ok(groupField.description.includes('平台已锁定'))
    // Unlocked org fields are enabled via layered user persistence even without owner documents!
    assert.equal(fields.find(f => f.key === 'listCollapsed').disabled, false)

    // 2. Fallback form mode disables locked controls and places reset action in top-right section heading without banner card.
    const fallbackHtml = renderToStaticMarkup(
      React.createElement(ConversationsSettingsPage, {
        t: tZh,
        registry,
        schemaFormComponent: null,
      }),
    )
    assert.equal(fallbackHtml.includes('data-testid="conversations-layered-bar"'), false)
    assert.ok(fallbackHtml.includes('data-testid="reset-platform-defaults-btn"'))
    assert.ok(fallbackHtml.includes('已保存个人偏好覆盖，点击恢复平台默认'))
    assert.ok(fallbackHtml.includes('data-locked-badge="true"'))
    assert.ok(fallbackHtml.includes('平台已锁定'))

    // 3. Pure buildConversationsSettingsFields with locked map works in en too.
    const enFields = buildConversationsSettingsFields(makeTranslator(1), false, {
      defaultTopCollapsed: true,
      showSessionTimeline: true,
    })
    assert.equal(enFields.find(f => f.key === 'defaultTopCollapsed')?.disabled, true)
    assert.ok(enFields.find(f => f.key === 'defaultTopCollapsed')?.description?.includes('Locked by platform'))
    assert.equal(enFields.find(f => f.key === 'showSessionTimeline')?.disabled, true)
  })
})
