import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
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
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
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
const { messages } = await import('../src/locales.ts')
const { shareStrings } = await import('../src/locales-share.ts')
const {
  buildGuestContinueToChatUrl,
  buildInteractiveConversationPath,
  buildShareSessionCacheKey,
  cacheShareUrl,
  canManageSessionShares,
  createSessionShare,
  deriveShareJsonUrl,
  isActiveShareRecord,
  isGuestReadOnlyPrincipal,
  isLoopbackOrigin,
  listSessionShares,
  pruneCachedShareUrlsForSession,
  readCachedShareUrlMap,
  readSessionPrincipal,
  removeCachedShareUrl,
  resolveGuestScopeRef,
  resolveShareRecordJsonUrl,
  resolveShareRecordUrl,
  revokeSessionShare,
} = await import('../src/session-principal.ts')
const { formatShareExpiry } = await import('../src/session-share-popover.tsx')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { MessageActionBar } = await import('../src/message-action-bar.tsx')
const { buildMessageContextMenuItems } = await import('../src/chat-context-menu-builders.tsx')
const { OverviewPage } = await import('../src/overview-page.tsx')
const { GuestChatPane } = await import('../src/guest-chat-pane.tsx')

const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

const SESSION_REF = { providerId: 'openai', remoteSessionId: 'sess-share-01' }
const SAMPLE_CHAT = {
  ref: SESSION_REF,
  title: 'Architecture Review: Auth & Share Links',
  state: 'active',
  model: { providerId: 'openai', modelId: 'gpt-5.4' },
  hostId: 'codex-local',
  turns: [
    {
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u-1', kind: 'user-message', text: 'Summarize the guest share security boundaries.' },
        {
          id: 'a-1',
          kind: 'assistant-message',
          text: 'Guest links are scoped to a single session.\n\n```ts\nconst ok = true\n```',
        },
      ],
    },
  ],
}

test('session-principal parses owner/member/guest-readonly contracts and validates loopback origins', () => {
  assert.equal(readSessionPrincipal({}), undefined)
  assert.equal(readSessionPrincipal({ __cordisxSessionPrincipalV1: { mode: 'invalid' } }), undefined)

  const owner = readSessionPrincipal({
    __cordisxSessionPrincipalV1: {
      mode: 'owner',
      canManageShares: true,
      account: { accountId: 'acc-1', role: 'admin', displayName: 'Alice' },
    },
  })
  assert.equal(owner?.mode, 'owner')
  assert.equal(canManageSessionShares(owner), true)
  assert.equal(isGuestReadOnlyPrincipal(owner), false)
  assert.equal(resolveGuestScopeRef(owner), undefined)

  const guest = readSessionPrincipal({
    __cordisxSessionPrincipalV1: {
      mode: 'guest-readonly',
      canManageShares: false,
      shareId: 'sh-123',
      scope: { providerId: 'openai', remoteSessionId: 'sess-share-01', allowLiveStream: true },
    },
  })
  assert.equal(isGuestReadOnlyPrincipal(guest), true)
  assert.equal(canManageSessionShares(guest), false)
  assert.deepEqual(resolveGuestScopeRef(guest), SESSION_REF)

  assert.equal(isLoopbackOrigin(null, 'http://127.0.0.1:4310/chat'), true)
  assert.equal(isLoopbackOrigin('http://localhost:4310'), true)
  assert.equal(isLoopbackOrigin('https://cordisx.example.com'), false)

  const now = Date.parse('2026-12-13T12:00:00Z')
  assert.equal(
    isActiveShareRecord({
      shareId: 'sh-1',
      providerId: 'openai',
      remoteSessionId: 'sess-share-01',
      createdAt: '2026-12-13T10:00:00Z',
      expiresAt: '2026-12-20T10:00:00Z',
      revokedAt: null,
      allowLiveStream: true,
    }, now),
    true,
  )
  assert.equal(
    isActiveShareRecord({
      shareId: 'sh-2',
      providerId: 'openai',
      remoteSessionId: 'sess-share-01',
      createdAt: '2026-12-13T10:00:00Z',
      expiresAt: null,
      revokedAt: '2026-12-13T11:00:00Z',
      allowLiveStream: false,
    }, now),
    false,
  )
  assert.equal(
    isActiveShareRecord({
      shareId: 'sh-3',
      providerId: 'openai',
      remoteSessionId: 'sess-share-01',
      createdAt: '2026-12-10T10:00:00Z',
      expiresAt: '2026-12-12T10:00:00Z',
      revokedAt: null,
      allowLiveStream: true,
    }, now),
    false,
  )
})

test('share API helpers call GET / POST / DELETE /api/shares with exact Host contract', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (init?.method === 'GET') {
      return new Response(
        JSON.stringify({
          shares: [{
            shareId: 'sh-existing',
            providerId: 'openai',
            remoteSessionId: 'sess-share-01',
            createdAt: '2026-12-13T08:00:00Z',
            expiresAt: '2026-12-20T08:00:00Z',
            revokedAt: null,
            allowLiveStream: true,
            url: 'http://127.0.0.1:4310/s/existing-token',
            jsonUrl: 'http://127.0.0.1:4310/s/existing-token.json',
          }],
          publicOrigin: 'http://127.0.0.1:4310',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (init?.method === 'POST') {
      return new Response(
        JSON.stringify({
          share: {
            shareId: 'sh-created',
            providerId: 'openai',
            remoteSessionId: 'sess-share-01',
            title: 'Architecture Review',
            createdAt: '2026-12-13T12:00:00Z',
            expiresAt: null,
            revokedAt: null,
            allowLiveStream: false,
          },
          url: 'https://cordisx.example.com/s/sh-created',
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (init?.method === 'DELETE') {
      return new Response(
        JSON.stringify({ revoked: true, shareId: 'sh-created' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return new Response('Not found', { status: 404 })
  }

  const listed = await listSessionShares(SESSION_REF, fakeFetch)
  assert.equal(listed.shares.length, 1)
  assert.equal(listed.shares[0].shareId, 'sh-existing')
  assert.equal(listed.shares[0].url, 'http://127.0.0.1:4310/s/existing-token')
  assert.equal(listed.shares[0].jsonUrl, 'http://127.0.0.1:4310/s/existing-token.json')
  assert.equal(listed.publicOrigin, 'http://127.0.0.1:4310')

  const created = await createSessionShare(
    {
      providerId: SESSION_REF.providerId,
      remoteSessionId: SESSION_REF.remoteSessionId,
      title: 'Architecture Review',
      ttlSeconds: null,
      allowLiveStream: false,
    },
    fakeFetch,
  )
  assert.equal(created.url, 'https://cordisx.example.com/s/sh-created')
  assert.equal(created.share.allowLiveStream, false)

  const revoked = await revokeSessionShare('sh-created', fakeFetch)
  assert.deepEqual(revoked, { revoked: true, shareId: 'sh-created' })

  assert.equal(calls[0].url, '/api/shares?providerId=openai&remoteSessionId=sess-share-01')
  assert.equal(calls[1].url, '/api/shares')
  assert.deepEqual(calls[1].body, {
    providerId: 'openai',
    remoteSessionId: 'sess-share-01',
    title: 'Architecture Review',
    ttlSeconds: null,
    allowLiveStream: false,
  })
  assert.equal(calls[2].url, '/api/shares/sh-created')
  assert.equal(calls[2].method, 'DELETE')
})

test('formatShareExpiry formats never, days, hours, and soon in ZH and EN', () => {
  const now = Date.parse('2026-12-13T12:00:00Z')
  assert.equal(formatShareExpiry(null, tZh, now), '永不过期')
  assert.equal(formatShareExpiry(null, tEn, now), 'Never expires')
  assert.equal(formatShareExpiry('2026-12-20T12:00:00Z', tZh, now), '剩余 7 天')
  assert.equal(formatShareExpiry('2026-12-13T18:00:00Z', tZh, now), '剩余 6 小时')
  assert.equal(formatShareExpiry('2026-12-13T12:30:00Z', tZh, now), '即将过期')
})

test('ChatHeader switches between Share popover (canManageShares=true) and legacy one-click copy-link fallback (canManageShares=false)', () => {
  const baseProps = {
    t: tZh,
    platform: {},
    target: SESSION_REF,
    chat: SAMPLE_CHAT,
    supportedCapabilities: [],
    creationUnverified: false,
    hasOutstanding: false,
    busy: false,
    feedback: '',
    resolveSessionLink: async () => 'http://127.0.0.1:4310/sessions/openai/sess-share-01',
    work: async () => {},
    read: async () => SAMPLE_CHAT,
    live: () => true,
    onFeedback: () => {},
    onError: () => {},
    onToggleTrace: () => {},
  }

  const ownerHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, { ...baseProps, canManageShares: true }),
  )
  assert.match(ownerHtml, /data-header-action="copy-link"/)
  assert.match(ownerHtml, /data-share-popover="true"/)
  assert.match(ownerHtml, /aria-haspopup="dialog"/)

  const fallbackHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, { ...baseProps, canManageShares: false }),
  )
  assert.match(fallbackHtml, /data-header-action="copy-link"/)
  assert.doesNotMatch(fallbackHtml, /data-share-popover="true"/)
  assert.doesNotMatch(fallbackHtml, /aria-haspopup="dialog"/)
})

test('buildGuestContinueToChatUrl builds /api/auth/continue?next=... with JSON-encoded params and optional source', () => {
  const path = buildInteractiveConversationPath(SESSION_REF, '')
  assert.equal(
    path,
    '/manager/app/conversations%3Aopen-web/web-chat-session?p.providerId=%22openai%22&p.sessionId=%22sess-share-01%22',
  )

  const continueUrl = buildGuestContinueToChatUrl(SESSION_REF, '')
  assert.equal(
    continueUrl,
    `/api/auth/continue?next=${encodeURIComponent(path)}`,
  )

  const pathWithSource = buildInteractiveConversationPath(SESSION_REF, '?source=ssh%3Adev-box&unused=1')
  assert.equal(
    pathWithSource,
    '/manager/app/conversations%3Aopen-web/web-chat-session?p.providerId=%22openai%22&p.sessionId=%22sess-share-01%22&source=ssh%3Adev-box',
  )
  assert.equal(
    buildGuestContinueToChatUrl(SESSION_REF, '?source=ssh%3Adev-box&unused=1'),
    `/api/auth/continue?next=${encodeURIComponent(pathWithSource)}`,
  )
})

test('ChatHeader readOnly loading state renders title skeleton instead of placeholder text and GuestChatPane preloads MarkdownViewer', () => {
  const loadingHeaderHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: {},
      target: SESSION_REF,
      chat: undefined,
      supportedCapabilities: [],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      work: async () => {},
      read: async () => SAMPLE_CHAT,
      live: () => true,
      onFeedback: () => {},
      onError: () => {},
      readOnly: true,
    }),
  )
  assert.match(loadingHeaderHtml, /data-guest-title-skeleton="true"/)
  assert.match(loadingHeaderHtml, /aria-busy="true"/)
  assert.match(loadingHeaderHtml, /cx-header-title-skeleton/)
  assert.match(loadingHeaderHtml, /data-guest-readonly-badge="true"/)
  assert.doesNotMatch(loadingHeaderHtml, /<h2[^>]*class="cx-pane-title"/)

  const fakePlatform = {
    status: () => ({ mode: 'ready', hostId: 'guest-preload-host', supportedCapabilities: ['tasks.content.read'] }),
    tasks: {
      read: async () => ({ ok: true, value: SAMPLE_CHAT }),
    },
  }
  const loadingPaneHtml = renderToStaticMarkup(
    React.createElement(GuestChatPane, {
      t: tZh,
      platform: fakePlatform,
      target: SESSION_REF,
      allowLiveStream: false,
    }),
  )
  assert.match(loadingPaneHtml, /data-guest-title-skeleton="true"/)
  assert.match(loadingPaneHtml, /cx-guest-markdown-preloader/)
  assert.match(loadingPaneHtml, /aria-hidden="true"/)
  assert.match(loadingPaneHtml, /data-header-action="open-interactive-chat"/)
  assert.match(loadingPaneHtml, /class="cx-header-quick-btn"[^>]*data-header-action="open-interactive-chat"/)
  assert.match(loadingPaneHtml, /aria-label="进入对话"/)
  assert.match(loadingPaneHtml, /title="进入对话（未登录将跳转登录）"/)

  const loadingPaneEnHtml = renderToStaticMarkup(
    React.createElement(GuestChatPane, {
      t: tEn,
      platform: fakePlatform,
      target: SESSION_REF,
      allowLiveStream: false,
    }),
  )
  assert.match(loadingPaneEnHtml, /data-header-action="open-interactive-chat"/)
  assert.match(loadingPaneEnHtml, /aria-label="Open chat"/)
  assert.match(loadingPaneEnHtml, /title="Open chat \(sign in if needed\)"/)
})

test('ChatHeader readOnly mode renders 只读分享 badge and Trace toggle while hiding all owner/write controls', () => {
  const html = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: {},
      target: SESSION_REF,
      chat: SAMPLE_CHAT,
      supportedCapabilities: ['tasks.control'],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      onExpandList: () => {},
      onBack: () => {},
      resolveSessionLink: async () => 'http://127.0.0.1:4310/sessions/openai/sess-share-01',
      onTogglePin: () => {},
      work: async () => {},
      read: async () => SAMPLE_CHAT,
      live: () => true,
      onFeedback: () => {},
      onError: () => {},
      onToggleTrace: () => {},
      readOnly: true,
      canManageShares: true,
    }),
  )

  assert.match(html, /data-guest-readonly="true"/)
  assert.match(html, /data-guest-readonly-badge="true"/)
  assert.match(html, /只读分享/)
  assert.match(html, /data-header-action="trace"/)
  assert.doesNotMatch(html, /cx-expand-list-btn/)
  assert.doesNotMatch(html, /cx-back-btn/)
  assert.doesNotMatch(html, /data-header-action="pin"/)
  assert.doesNotMatch(html, /data-header-action="copy-link"/)
  assert.doesNotMatch(html, /data-header-action="more"/)
})

test('MessageActionBar and context menu in read-only mode keep Copy, Copy code, and Trace while hiding Quote/Comment/Edit/Multi-select', () => {
  const barHtml = renderToStaticMarkup(
    React.createElement(MessageActionBar, {
      t: tZh,
      body: 'Here is code:\n\n```js\nconsole.log(1)\n```',
      role: 'assistant-message',
      disabled: false,
      onCopy: () => {},
      onViewInTrace: () => {},
    }),
  )
  assert.match(barHtml, /复制 \(助手\)/)
  assert.match(barHtml, /更多操作 \(助手\)/)
  assert.doesNotMatch(barHtml, /引用/)
  assert.doesNotMatch(barHtml, /批注/)
  assert.doesNotMatch(barHtml, /编辑并重发/)

  const menuItems = buildMessageContextMenuItems({
    t: tZh,
    sessionRef: SESSION_REF,
    turnId: 'turn-1',
    itemId: 'a-1',
    role: 'assistant-message',
    body: 'Here is code:\n\n```js\nconsole.log(1)\n```',
    markdownBody: 'Here is code:\n\n```js\nconsole.log(1)\n```',
    busy: false,
    onCopy: () => {},
    onClearSelection: () => {},
    onInspectTurnInTrace: () => {},
  })
  const ids = menuItems.map(item => item.id)
  assert.deepEqual(ids, ['copy', 'copy-markdown', 'copy-code', 'view-in-trace'])
})

test('OverviewPage in guest-readonly mode renders GuestChatPane without sidebar, composer, or owner catalog/model/write calls', () => {
  const prevPrincipal = globalThis.__cordisxSessionPrincipalV1
  const forbiddenCalls = []
  const fakePlatform = {
    status: () => ({ mode: 'ready', hostId: 'guest-host', supportedCapabilities: ['tasks.content.read'] }),
    models: {
      list: async () => {
        forbiddenCalls.push('models.list')
        return { ok: false, error: { code: 'permission-denied' } }
      },
    },
    tasks: {
      list: async () => {
        forbiddenCalls.push('tasks.list')
        return { ok: false, error: { code: 'permission-denied' } }
      },
      read: async () => ({ ok: true, value: SAMPLE_CHAT }),
      control: async () => {
        forbiddenCalls.push('tasks.control')
        return { ok: false, error: { code: 'permission-denied' } }
      },
      create: async () => {
        forbiddenCalls.push('tasks.create')
        return { ok: false, error: { code: 'permission-denied' } }
      },
    },
    turns: {
      submit: async () => {
        forbiddenCalls.push('turns.submit')
        return { ok: false, error: { code: 'permission-denied' } }
      },
    },
  }
  const fakeDocuments = {
    open: async () => {
      forbiddenCalls.push('documents.open')
      throw new Error('forbidden')
    },
  }

  try {
    globalThis.__cordisxSessionPrincipalV1 = {
      mode: 'guest-readonly',
      canManageShares: false,
      shareId: 'sh-guest-01',
      scope: {
        providerId: SESSION_REF.providerId,
        remoteSessionId: SESSION_REF.remoteSessionId,
        allowLiveStream: false,
      },
    }

    const html = renderToStaticMarkup(
      React.createElement(OverviewPage, {
        t: tZh,
        platform: fakePlatform,
        documents: fakeDocuments,
        embedded: true,
      }),
    )

    assert.match(html, /data-guest-readonly="true"/)
    assert.match(html, /cx-chat-pane/)
    assert.doesNotMatch(html, /cx-chat-list/)
    assert.doesNotMatch(html, /cx-composer-dock/)
    assert.doesNotMatch(html, /cx-composer-box/)
    assert.doesNotMatch(html, /cx-empty-pane/)
    assert.deepEqual(forbiddenCalls, [])

    const guestHtmlZh = renderToStaticMarkup(
      React.createElement(GuestChatPane, {
        t: tZh,
        platform: fakePlatform,
        target: SESSION_REF,
        allowLiveStream: false,
      }),
    )
    assert.match(guestHtmlZh, /只读分享/)
    assert.doesNotMatch(guestHtmlZh, /cx-composer-dock/)

    const guestHtml = renderToStaticMarkup(
      React.createElement(GuestChatPane, {
        t: tEn,
        platform: fakePlatform,
        target: SESSION_REF,
        allowLiveStream: false,
      }),
    )
    assert.match(guestHtml, /Read-only share/)
    assert.doesNotMatch(guestHtml, /cx-composer-dock/)
  } finally {
    if (prevPrincipal === undefined) delete globalThis.__cordisxSessionPrincipalV1
    else globalThis.__cordisxSessionPrincipalV1 = prevPrincipal
  }
})

function createStrictIcuTranslator(dict) {
  return (key, params) => {
    if (!Object.hasOwn(dict, key)) return `[[conversations:${key}]]`
    const template = dict[key]
    if (typeof template !== 'string' || template.length === 0) return `[[conversations:${key}]]`
    let missingParam = false
    const formatted = template.replace(/\{([a-z][a-zA-Z0-9]*)\}/gu, (_match, name) => {
      if (!params || !Object.hasOwn(params, name) || params[name] === undefined) {
        missingParam = true
        return ''
      }
      return String(params[name])
    })
    return missingParam ? `[[conversations:${key}]]` : formatted
  }
}

test('share & guest i18n keys resolve cleanly under strict ICU formatting in both zh-CN and en without [[...]] leaks', () => {
  const strictZh = createStrictIcuTranslator(zhDict)
  const strictEn = createStrictIcuTranslator(enDict)
  const localIdPattern = /^[a-z0-9][a-z0-9._-]{0,95}$/u

  for (const key of Object.keys(shareStrings)) {
    assert.match(key, localIdPattern, `share key ${key} must conform to CordisX LOCAL_ID_PATTERN`)
    assert.equal(typeof zhDict[key], 'string', `zh-CN missing key ${key}`)
    assert.equal(typeof enDict[key], 'string', `en missing key ${key}`)
    assert.ok(zhDict[key].trim().length > 0, `zh-CN empty key ${key}`)
    assert.ok(enDict[key].trim().length > 0, `en empty key ${key}`)

    const zhPlaceholders = [...zhDict[key].matchAll(/\{([a-z][a-zA-Z0-9]*)\}/gu)].map(m => m[1]).sort()
    const enPlaceholders = [...enDict[key].matchAll(/\{([a-z][a-zA-Z0-9]*)\}/gu)].map(m => m[1]).sort()
    assert.deepEqual(zhPlaceholders, enPlaceholders, `placeholder mismatch between zh-CN and en for ${key}`)

    const sampleParams = zhPlaceholders.length > 0
      ? Object.fromEntries(zhPlaceholders.map(name => [name, 7]))
      : undefined
    const resolvedZh = strictZh(key, sampleParams)
    const resolvedEn = strictEn(key, sampleParams)
    assert.ok(!resolvedZh.includes('[['), `zh-CN leaked raw key for ${key}: ${resolvedZh}`)
    assert.ok(!resolvedEn.includes('[['), `en leaked raw key for ${key}: ${resolvedEn}`)
    assert.ok(
      !/\{[a-z][a-zA-Z0-9]*\}/u.test(resolvedZh),
      `zh-CN left uninterpolated placeholder for ${key}: ${resolvedZh}`,
    )
    assert.ok(
      !/\{[a-z][a-zA-Z0-9]*\}/u.test(resolvedEn),
      `en left uninterpolated placeholder for ${key}: ${resolvedEn}`,
    )
  }

  // Verify formatShareExpiry passes ICU params so CordisX IntlMessageFormat never falls back to [[conversations:...]].
  const now = Date.parse('2026-12-13T12:00:00Z')
  const expiryCases = [
    [null, '永不过期', 'Never expires'],
    ['2026-12-13T12:30:00Z', '即将过期', '< 1h left'],
    ['2026-12-13T17:00:00Z', '剩余 5 小时', '5h left'],
    ['2026-12-20T12:00:00Z', '剩余 7 天', '7d left'],
  ]
  for (const [expiresAt, expectedZh, expectedEn] of expiryCases) {
    const outZh = formatShareExpiry(expiresAt, strictZh, now)
    const outEn = formatShareExpiry(expiresAt, strictEn, now)
    assert.equal(outZh, expectedZh)
    assert.equal(outEn, expectedEn)
    assert.ok(!outZh.includes('[['))
    assert.ok(!outEn.includes('[['))
  }

  // Verify rendered owner/guest headers and guest pane contain zero raw [[...]] keys in both locales.
  const fakePlatform = {
    status: () => ({ hostId: 'codex-local', hostLabel: 'Codex' }),
    tasks: {
      read: async () => ({ ok: true, value: SAMPLE_CHAT }),
      control: async () => ({ ok: false, error: { code: 'permission-denied' } }),
    },
    turns: {
      submit: async () => ({ ok: false, error: { code: 'permission-denied' } }),
    },
  }
  const fakeDocuments = {
    open: async () => {
      throw new Error('unused')
    },
  }

  for (const strictT of [strictZh, strictEn]) {
    const ownerHeaderHtml = renderToStaticMarkup(
      React.createElement(ChatHeader, {
        t: strictT,
        platform: fakePlatform,
        target: SESSION_REF,
        chat: SAMPLE_CHAT,
        supportedCapabilities: ['tasks.control'],
        creationUnverified: false,
        hasOutstanding: false,
        busy: false,
        feedback: '',
        resolveSessionLink: async () => 'https://cordisx.example.com/chat',
        work: async () => {},
        read: async () => SAMPLE_CHAT,
        live: () => true,
        onFeedback: () => {},
        onError: () => {},
        canManageShares: true,
      }),
    )
    assert.ok(!ownerHeaderHtml.includes('[['), `owner header leaked i18n key: ${ownerHeaderHtml}`)

    const guestHeaderHtml = renderToStaticMarkup(
      React.createElement(ChatHeader, {
        t: strictT,
        platform: fakePlatform,
        target: SESSION_REF,
        chat: SAMPLE_CHAT,
        supportedCapabilities: [],
        creationUnverified: false,
        hasOutstanding: false,
        busy: false,
        feedback: '',
        work: async () => {},
        read: async () => SAMPLE_CHAT,
        live: () => true,
        onFeedback: () => {},
        onError: () => {},
        readOnly: true,
      }),
    )
    assert.ok(!guestHeaderHtml.includes('[['), `guest header leaked i18n key: ${guestHeaderHtml}`)

    const guestPaneHtml = renderToStaticMarkup(
      React.createElement(GuestChatPane, {
        t: strictT,
        platform: fakePlatform,
        target: SESSION_REF,
        allowLiveStream: false,
      }),
    )
    assert.ok(!guestPaneHtml.includes('[['), `guest pane leaked i18n key: ${guestPaneHtml}`)

    const prevPrincipal = globalThis.__cordisxSessionPrincipalV1
    try {
      globalThis.__cordisxSessionPrincipalV1 = {
        mode: 'guest-readonly',
        canManageShares: false,
        shareId: 'sh-missing-scope',
      }
      const missingScopeHtml = renderToStaticMarkup(
        React.createElement(OverviewPage, {
          t: strictT,
          platform: fakePlatform,
          documents: fakeDocuments,
          embedded: true,
        }),
      )
      assert.ok(!missingScopeHtml.includes('[['), `guest missing-scope view leaked i18n key: ${missingScopeHtml}`)
    } finally {
      if (prevPrincipal === undefined) delete globalThis.__cordisxSessionPrincipalV1
      else globalThis.__cordisxSessionPrincipalV1 = prevPrincipal
    }
  }
})

test('share URL localStorage cache prefers server item.url, falls back cleanly, and prunes only the active session', () => {
  const store = new Map()
  const fakeStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
  }
  const keyA = buildShareSessionCacheKey({ providerId: 'openai', remoteSessionId: 'sess-A' })
  const keyB = buildShareSessionCacheKey({ providerId: 'openai', remoteSessionId: 'sess-B' })

  cacheShareUrl('sh-a1', 'http://10.37.51.228:19646/s/a1', keyA, fakeStorage, 100)
  cacheShareUrl('sh-a2', 'http://10.37.51.228:19646/s/a2', keyA, fakeStorage, 200)
  cacheShareUrl('sh-b1', 'http://10.37.51.228:19646/s/b1', keyB, fakeStorage, 300)

  const map1 = readCachedShareUrlMap(fakeStorage)
  assert.equal(map1['sh-a1'], 'http://10.37.51.228:19646/s/a1')
  assert.equal(map1['sh-a2'], 'http://10.37.51.228:19646/s/a2')
  assert.equal(map1['sh-b1'], 'http://10.37.51.228:19646/s/b1')

  // Prefer server item.url when present; fall back to cache when absent
  assert.equal(
    resolveShareRecordUrl({ shareId: 'sh-a1', url: 'https://public.example/s/a1-server' }, map1),
    'https://public.example/s/a1-server',
  )
  assert.equal(resolveShareRecordUrl({ shareId: 'sh-a2' }, map1), 'http://10.37.51.228:19646/s/a2')
  assert.equal(resolveShareRecordUrl({ shareId: 'sh-unknown' }, map1), undefined)

  // JSON URL resolution: prefer explicit item.jsonUrl, else derive `${url}.json`, else undefined
  assert.equal(
    resolveShareRecordJsonUrl({
      shareId: 'sh-a1',
      url: 'https://public.example/s/a1-server',
      jsonUrl: 'https://public.example/s/a1-explicit.json',
    }, map1),
    'https://public.example/s/a1-explicit.json',
  )
  assert.equal(
    resolveShareRecordJsonUrl({ shareId: 'sh-a2' }, map1),
    'http://10.37.51.228:19646/s/a2.json',
  )
  assert.equal(deriveShareJsonUrl('http://10.37.51.228:19646/s/a2.json'), 'http://10.37.51.228:19646/s/a2.json')
  assert.equal(resolveShareRecordJsonUrl({ shareId: 'sh-unknown' }, map1), undefined)

  // Pruning session A removes missing sh-a2 while preserving sh-a1 AND session B's sh-b1
  const pruned = pruneCachedShareUrlsForSession(keyA, new Set(['sh-a1']), fakeStorage)
  assert.equal(pruned['sh-a1'], 'http://10.37.51.228:19646/s/a1')
  assert.equal(pruned['sh-a2'], undefined)
  assert.equal(pruned['sh-b1'], 'http://10.37.51.228:19646/s/b1')

  // Revoking sh-a1 removes it immediately
  const afterRevoke = removeCachedShareUrl('sh-a1', fakeStorage)
  assert.equal(afterRevoke['sh-a1'], undefined)
  assert.equal(afterRevoke['sh-b1'], 'http://10.37.51.228:19646/s/b1')
})
