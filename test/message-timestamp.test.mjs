import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className }) => React.createElement('span', { className, 'data-icon': name })
export const Popover = ({ trigger, content, open }) => React.createElement('span', { 'data-popover': 'true' }, trigger, open ? content : null)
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
const {
  buildMessageContextMetaHeader,
  createRelativeTimeTicker,
  formatMessageTimestampDetail,
  formatMessageTimestampTitle,
  formatRelativeMessageTimestamp,
  needsLiveRelativeTick,
  RELATIVE_TIME_LIVE_WINDOW_MS,
  RELATIVE_TIME_TICK_INTERVAL_MS,
  resolveMessageTimestamp,
  resolveTimestampLocale,
} = await import('../src/message-timestamp.ts')
const { MessageTimestampBadge } = await import('../src/message-timestamp-badge.tsx')
const { MessageActionBar } = await import('../src/message-action-bar.tsx')
const { MessageContextMenu } = await import('../src/message-context-menu.tsx')

const zhCatalog = messages(0)
const enCatalog = messages(1)
const tZh = key => zhCatalog[key]
const tEn = key => enCatalog[key]

function localMs(year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
  return new Date(year, month - 1, day, hour, minute, second, ms).getTime()
}

function findElements(node, predicate, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc)
    return acc
  }
  if (predicate(node)) acc.push(node)
  if (node.props?.children !== undefined) {
    findElements(node.props.children, predicate, acc)
  }
  return acc
}

function createInteractiveBadgeHarness() {
  const states = []
  const refs = []
  let cursor = 0
  let refCursor = 0
  const effects = []
  let cleanups = []

  const fakeReactModule = {
    useState(initial) {
      const idx = cursor++
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial
      }
      const setState = next => {
        states[idx] = typeof next === 'function' ? next(states[idx]) : next
      }
      return [states[idx], setState]
    },
    useRef(initial) {
      const idx = refCursor++
      if (!(idx in refs)) refs[idx] = { current: initial }
      return refs[idx]
    },
    useEffect(fn) {
      effects.push(fn)
    },
    useLayoutEffect(fn) {
      effects.push(fn)
    },
    useId() {
      return ':msg-ts-test:'
    },
  }

  return {
    fakeReactModule,
    beginRender() {
      cursor = 0
      refCursor = 0
      effects.length = 0
    },
    flushEffects() {
      for (const cleanup of cleanups) cleanup?.()
      cleanups = []
      for (const fn of effects.splice(0)) {
        const res = fn()
        if (typeof res === 'function') cleanups.push(res)
      }
    },
    unmount() {
      for (const cleanup of cleanups) cleanup?.()
      cleanups = []
    },
  }
}

test('formatRelativeMessageTimestamp covers all 7 tiers and exact boundary transitions in ZH and EN', () => {
  // Reference "now": Wednesday, 2026-12-09 20:37:17.000 local time
  const now = localMs(2026, 12, 9, 20, 37, 17, 0)

  // Tier 1: < 60s (clamping < 1s and tiny future clock skew to 1s)
  assert.equal(formatRelativeMessageTimestamp(now + 5_000, now, 'zh'), '1 秒前')
  assert.equal(formatRelativeMessageTimestamp(now + 5_000, now, 'en'), '1s ago')
  assert.equal(formatRelativeMessageTimestamp(now, now, 'zh'), '1 秒前')
  assert.equal(formatRelativeMessageTimestamp(now - 500, now, 'zh'), '1 秒前')
  assert.equal(formatRelativeMessageTimestamp(now - 1_000, now, 'zh'), '1 秒前')
  assert.equal(formatRelativeMessageTimestamp(now - 12_000, now, 'zh'), '12 秒前')
  assert.equal(formatRelativeMessageTimestamp(now - 12_000, now, 'en'), '12s ago')
  assert.equal(formatRelativeMessageTimestamp(now - 59_000, now, 'zh'), '59 秒前')
  assert.equal(formatRelativeMessageTimestamp(now - 59_999, now, 'zh'), '59 秒前')
  assert.equal(formatRelativeMessageTimestamp(now - 59_999, now, 'en'), '59s ago')

  // Tier 2: 60s <= diff < 10min (599s -> 9 分钟前)
  assert.equal(formatRelativeMessageTimestamp(now - 60_000, now, 'zh'), '1 分钟前')
  assert.equal(formatRelativeMessageTimestamp(now - 60_000, now, 'en'), '1m ago')
  assert.equal(formatRelativeMessageTimestamp(now - 5 * 60_000, now, 'zh'), '5 分钟前')
  assert.equal(formatRelativeMessageTimestamp(now - 5 * 60_000, now, 'en'), '5m ago')
  assert.equal(formatRelativeMessageTimestamp(now - 599_000, now, 'zh'), '9 分钟前')
  assert.equal(formatRelativeMessageTimestamp(now - 599_999, now, 'en'), '9m ago')

  // Tier 3: >= 10min (600s) & same local calendar day
  assert.equal(formatRelativeMessageTimestamp(now - 600_000, now, 'zh'), '今天 20:27')
  assert.equal(formatRelativeMessageTimestamp(now - 600_000, now, 'en'), 'Today 20:27')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 9, 0, 5, 0), now, 'zh'), '今天 00:05')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 9, 0, 5, 0), now, 'en'), 'Today 00:05')

  // Tier 4: Same local Mon–Sun calendar week, earlier day
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 8, 23, 59, 59), now, 'zh'), '星期二')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 8, 23, 59, 59), now, 'en'), 'Tue')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 7, 0, 0, 0), now, 'zh'), '星期一')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 7, 0, 0, 0), now, 'en'), 'Mon')

  // Sunday now -> Saturday & Monday of same Mon–Sun week
  const sundayNow = localMs(2026, 12, 13, 18, 0, 0)
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 12, 10, 0, 0), sundayNow, 'zh'), '星期六')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 12, 10, 0, 0), sundayNow, 'en'), 'Sat')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 7, 9, 0, 0), sundayNow, 'zh'), '星期一')

  // Tier 5: Same local year & month, earlier than this Mon–Sun week
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 6, 23, 59, 59), now, 'zh'), '6号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 6, 23, 59, 59), now, 'en'), 'Dec 6')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 3, 14, 0, 0), now, 'zh'), '3号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 3, 14, 0, 0), now, 'en'), 'Dec 3')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 1, 8, 0, 0), now, 'zh'), '1号')

  // Tier 6: Same local year, earlier month
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 11, 28, 12, 0, 0), now, 'zh'), '11月28号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 11, 28, 12, 0, 0), now, 'en'), 'Nov 28')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 1, 5, 9, 0, 0), now, 'zh'), '1月5号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 1, 5, 9, 0, 0), now, 'en'), 'Jan 5')

  // Tier 7: Previous year or earlier
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 9, 20, 37, 17), now, 'zh'), '2025年12月9号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 9, 20, 37, 17), now, 'en'), '2025-12-09')
  assert.equal(formatRelativeMessageTimestamp(localMs(2024, 2, 29, 10, 0, 0), now, 'zh'), '2024年2月29号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2024, 2, 29, 10, 0, 0), now, 'en'), '2024-02-29')
})

test('formatRelativeMessageTimestamp handles midnight, month-week, leap-day, and year boundaries accurately', () => {
  // Midnight crossing at 600s: Mon 00:05 vs Sun 23:55 (earlier Mon-Sun week, same month) -> Tier 5
  const monEarly = localMs(2026, 12, 7, 0, 5, 0)
  const sunLate = localMs(2026, 12, 6, 23, 55, 0)
  assert.equal(formatRelativeMessageTimestamp(sunLate, monEarly, 'zh'), '6号')
  assert.equal(formatRelativeMessageTimestamp(sunLate, monEarly, 'en'), 'Dec 6')

  // Midnight crossing within < 10min stays Tier 2 relative minutes
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 12, 6, 23, 59, 0), monEarly, 'zh'), '6 分钟前')

  // Month boundary inside same Mon–Sun week: Wed Apr 1 vs Mon Mar 30 -> Tier 4; vs Sun Mar 29 -> Tier 6
  const apr1 = localMs(2026, 4, 1, 10, 0, 0)
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 3, 30, 15, 0, 0), apr1, 'zh'), '星期一')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 3, 29, 15, 0, 0), apr1, 'zh'), '3月29号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2026, 3, 29, 15, 0, 0), apr1, 'en'), 'Mar 29')

  // Leap year boundary: 2024-02-29 vs 2024-03-03 (same week) and vs 2024-03-04 (next week)
  assert.equal(
    formatRelativeMessageTimestamp(localMs(2024, 2, 29, 12, 0, 0), localMs(2024, 3, 3, 12, 0, 0), 'zh'),
    '星期四',
  )
  assert.equal(
    formatRelativeMessageTimestamp(localMs(2024, 2, 29, 12, 0, 0), localMs(2024, 3, 4, 12, 0, 0), 'zh'),
    '2月29号',
  )
  assert.equal(
    formatRelativeMessageTimestamp(localMs(2024, 2, 29, 12, 0, 0), localMs(2024, 3, 4, 12, 0, 0), 'en'),
    'Feb 29',
  )

  // Year boundary: Thu Jan 1 2026 vs Mon Dec 29 2025 (same Mon-Sun week) vs Sun Dec 28 2025 (prior week & year)
  const jan1 = localMs(2026, 1, 1, 10, 0, 0)
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 29, 12, 0, 0), jan1, 'zh'), '星期一')
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 28, 12, 0, 0), jan1, 'zh'), '2025年12月28号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 28, 12, 0, 0), jan1, 'en'), '2025-12-28')

  // Mon Jan 5 2026 vs Wed Dec 31 2025 (prior year, outside current Mon-Sun week) -> Tier 7
  const jan5 = localMs(2026, 1, 5, 10, 0, 0)
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 31, 23, 59, 0), jan5, 'zh'), '2025年12月31号')
  assert.equal(formatRelativeMessageTimestamp(localMs(2025, 12, 31, 23, 59, 0), jan5, 'en'), '2025-12-31')
})

test('formatMessageTimestampDetail produces exact full date/weekday/HH:mm:ss output', () => {
  const ts = localMs(2026, 12, 9, 20, 37, 17)
  assert.equal(formatMessageTimestampDetail(ts, 'zh'), '2026年12月09日 星期三 20:37:17')
  assert.equal(formatMessageTimestampDetail(ts, 'en'), '2026-12-09 (Wed) 20:37:17')

  const singleDigits = localMs(2026, 1, 4, 3, 5, 9)
  assert.equal(formatMessageTimestampDetail(singleDigits, 'zh'), '2026年01月04日 星期日 03:05:09')
  assert.equal(formatMessageTimestampDetail(singleDigits, 'en'), '2026-01-04 (Sun) 03:05:09')

  assert.equal(resolveTimestampLocale(tZh), 'zh')
  assert.equal(resolveTimestampLocale(tEn), 'en')
  assert.equal(
    formatMessageTimestampTitle({
      fullDetail: '2026年12月09日 星期三 20:37:17',
      messageId: 'msg-42',
      hint: tZh('message.time.dblclick-hint'),
    }),
    '2026年12月09日 星期三 20:37:17\nID: msg-42\n双击复制消息 ID · 右键查看详情',
  )
})

test('resolveMessageTimestamp enforces item.completedAt ?? item.startedAt ?? turn.completedAt ?? turn.startedAt', () => {
  const t1 = '2026-12-09T12:00:01.000Z'
  const t2 = '2026-12-09T12:00:02.000Z'
  const t3 = '2026-12-09T12:00:03.000Z'
  const t4 = '2026-12-09T12:00:04.000Z'

  assert.equal(
    resolveMessageTimestamp({ completedAt: t1, startedAt: t2 }, { completedAt: t3, startedAt: t4 }),
    Date.parse(t1),
  )
  assert.equal(
    resolveMessageTimestamp({ startedAt: t2 }, { completedAt: t3, startedAt: t4 }),
    Date.parse(t2),
  )
  assert.equal(
    resolveMessageTimestamp({}, { completedAt: t3, startedAt: t4 }),
    Date.parse(t3),
  )
  assert.equal(
    resolveMessageTimestamp({}, { startedAt: Date.parse(t4) }),
    Date.parse(t4),
  )
  assert.equal(resolveMessageTimestamp({ completedAt: new Date(t1) }, {}), Date.parse(t1))
  assert.equal(resolveMessageTimestamp({ completedAt: '', startedAt: 'invalid' }, { startedAt: 0 }), undefined)
  assert.equal(resolveMessageTimestamp({}, {}), undefined)
  assert.equal(resolveMessageTimestamp(undefined, undefined), undefined)
})

test('createRelativeTimeTicker shares one 15s timer only for < 10min timestamps and auto-stops', () => {
  let fakeNow = localMs(2026, 12, 9, 20, 37, 17)
  let nextHandle = 1
  const activeTimers = new Map()

  const ticker = createRelativeTimeTicker({
    now: () => fakeNow,
    setIntervalFn: (cb, ms) => {
      const id = nextHandle++
      activeTimers.set(id, { cb, ms })
      return id
    },
    clearIntervalFn: id => {
      activeTimers.delete(id)
    },
  })

  // Older than 10 minutes: zero timers allocated
  const oldTs = fakeNow - RELATIVE_TIME_LIVE_WINDOW_MS
  assert.equal(needsLiveRelativeTick(oldTs, fakeNow), false)
  const unsubOld = ticker.subscribe(oldTs, () => {
    assert.fail('old timestamp must not receive ticks')
  })
  assert.equal(ticker.isRunning(), false)
  assert.equal(activeTimers.size, 0)
  unsubOld()

  // Two fresh timestamps (< 10min) share ONE 15s interval
  const ticksA = []
  const ticksB = []
  const tsA = fakeNow - 20_000
  const tsB = fakeNow - 9 * 60_000
  const unsubA = ticker.subscribe(tsA, v => ticksA.push(v))
  const unsubB = ticker.subscribe(tsB, v => ticksB.push(v))
  assert.equal(ticker.isRunning(), true)
  assert.equal(ticker.subscriberCount(), 2)
  assert.equal(activeTimers.size, 1)
  const [{ cb, ms }] = Array.from(activeTimers.values())
  assert.equal(ms, RELATIVE_TIME_TICK_INTERVAL_MS)

  fakeNow += 15_000
  cb()
  assert.deepEqual(ticksA, [fakeNow])
  assert.deepEqual(ticksB, [fakeNow])
  assert.equal(ticker.isRunning(), true)

  // Advance past 10min for both subscribers -> timer automatically stops on tick
  fakeNow += 10 * 60_000
  cb()
  assert.equal(ticker.isRunning(), false)
  assert.equal(activeTimers.size, 0)

  unsubA()
  unsubB()
})

test('MessageActionBar places timestamp directly after More button for assistant & user messages and no-ops when absent', () => {
  const ts = localMs(2026, 12, 9, 20, 37, 17)
  const bodyWithCode = 'Result:\n```ts\nconst x = 1\n```'

  for (const role of ['assistant-message', 'user-message']) {
    const html = renderToStaticMarkup(
      React.createElement(MessageActionBar, {
        t: tZh,
        body: bodyWithCode,
        role,
        messageId: `msg-${role}`,
        timestampMs: ts,
        disabled: false,
        onCopy: () => {},
        onQuote: () => {},
        onComment: () => {},
        onEditAsDraft: role === 'user-message' ? () => {} : undefined,
      }),
    )
    const moreIdx = html.indexOf('data-icon="host:more"')
    const tsIdx = html.indexOf('cx-msg-timestamp-wrap')
    assert.ok(moreIdx > -1, `expected more button for ${role}`)
    assert.ok(tsIdx > moreIdx, `expected timestamp badge directly after more button for ${role}`)
    assert.ok(html.includes(`data-message-id="msg-${role}"`))
    assert.ok(html.includes('2026年12月09日 星期三 20:37:17'))
  }

  // Graceful no-op when timestampMs is absent
  const withoutTimestamp = renderToStaticMarkup(
    React.createElement(MessageActionBar, {
      t: tZh,
      body: bodyWithCode,
      role: 'assistant-message',
      messageId: 'msg-no-ts',
      disabled: false,
      onCopy: () => {},
      onQuote: () => {},
      onComment: () => {},
    }),
  )
  assert.equal(withoutTimestamp.includes('cx-msg-timestamp-wrap'), false)
})

test('MessageContextMenu renders read-only timestamp + message ID header row', () => {
  const now = localMs(2026, 12, 9, 20, 37, 17)
  const ts = now - 5 * 60_000
  const metaHeader = buildMessageContextMetaHeader({
    timestampMs: ts,
    nowMs: now,
    locale: 'zh',
    messageId: 'item-abc-999',
  })
  assert.ok(metaHeader)
  assert.equal(metaHeader.timestampText, '2026年12月09日 星期三 20:32:17')
  assert.equal(metaHeader.relativeText, '5 分钟前')
  assert.equal(metaHeader.messageId, 'item-abc-999')

  const html = renderToStaticMarkup(
    React.createElement(MessageContextMenu, {
      open: true,
      anchor: { x: 100, y: 120 },
      label: '助手 消息操作',
      metaHeader,
      items: [{ id: 'copy', label: '复制', onSelect: () => {} }],
      onClose: () => {},
    }),
  )
  const metaIdx = html.indexOf('cx-context-menu-meta')
  const copyIdx = html.indexOf('cx-context-menu-item')
  assert.ok(metaIdx > -1 && copyIdx > metaIdx)
  assert.ok(html.includes('2026年12月09日 星期三 20:32:17'))
  assert.ok(html.includes('5 分钟前'))
  assert.ok(html.includes('<code>item-abc-999</code>'))
})

test('MessageTimestampBadge double-click copies messageId with zero layout shift & right-click opens detail popover', async () => {
  const harness = createInteractiveBadgeHarness()
  const badgeSource = await readFile(new URL('../src/message-timestamp-badge.tsx', import.meta.url), 'utf8')
  const transpiled = ts.transpileModule(badgeSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText

  const fakeReactKey = '__msgTimestampFakeReact__'
  globalThis[fakeReactKey] = harness.fakeReactModule
  const fakeReactUrl = `data:text/javascript;base64,${
    Buffer.from(
      `const r = globalThis.${fakeReactKey}; export const useEffect = r.useEffect; export const useId = r.useId; export const useLayoutEffect = r.useLayoutEffect; export const useRef = r.useRef; export const useState = r.useState;`,
    ).toString('base64')
  }`
  const fakeTsHelperUrl = `data:text/javascript;base64,${
    Buffer.from(
      `export { formatMessageTimestampDetail, formatMessageTimestampTitle, formatRelativeMessageTimestamp, resolveTimestampLocale } from '${
        new URL('../src/message-timestamp.ts', import.meta.url).href
      }'; export const useRelativeTimeNow = () => 0;`,
    ).toString('base64')
  }`
  const jsxRuntimeUrl = import.meta.resolve('cordisx/react/jsx-runtime')
  const badgeModuleUrl = `data:text/javascript;base64,${
    Buffer.from(
      transpiled
        .replace('"cordisx/react/jsx-runtime"', `'${jsxRuntimeUrl}'`)
        .replace("'cordisx/react'", `'${fakeReactUrl}'`)
        .replace("'./brand-icons.js'", `'${new URL('../src/brand-icons.tsx', import.meta.url).href}'`)
        .replace("'./message-action-icons.js'", `'${new URL('../src/message-action-icons.tsx', import.meta.url).href}'`)
        .replace("'./message-timestamp.js'", `'${fakeTsHelperUrl}'`)
        .replace("import './message-timestamp.css'", '')
        .replace("'./message-ui-geometry.js'", `'${new URL('../src/message-ui-geometry.ts', import.meta.url).href}'`)
        .replace("'./session-menu-actions.js'", `'${new URL('../src/session-menu-actions.ts', import.meta.url).href}'`),
    ).toString('base64')
  }`

  const prevDocument = globalThis.document
  const prevWindow = globalThis.window
  const docListeners = new Map()
  globalThis.document = {
    documentElement: { clientWidth: 1280, clientHeight: 800 },
    addEventListener(type, fn) {
      docListeners.set(type, fn)
    },
    removeEventListener(type, fn) {
      if (docListeners.get(type) === fn) docListeners.delete(type)
    },
  }
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
  }

  try {
    const { MessageTimestampBadge: InteractiveBadge } = await import(badgeModuleUrl)
    const now = localMs(2026, 12, 9, 20, 37, 17)
    const ts = now - 12_000
    const copiedTexts = []
    const detailStates = []

    const renderBadge = () => {
      harness.beginRender()
      const tree = InteractiveBadge({
        t: tZh,
        timestampMs: ts,
        messageId: 'msg-copy-target-42',
        nowOverride: now,
        onCopyText: text => {
          copiedTexts.push(text)
        },
        onDetailOpenChange: open => detailStates.push(open),
      })
      harness.flushEffects()
      return tree
    }

    let tree = renderBadge()
    const btn = findElements(tree, el => el.type === 'button' && el.props?.className === 'cx-msg-timestamp-btn')[0]
    assert.ok(btn, 'expected timestamp button')
    assert.equal(btn.props['data-copied'], undefined)
    assert.equal(btn.props.title, undefined, 'timestamp button with custom tooltip must not set native title')
    assert.match(btn.props['aria-label'], /2026年12月09日/u)
    assert.equal(btn.props['aria-describedby'], undefined)

    // 1. Double-click copies exact messageId with stopPropagation & preventDefault
    let prevented = false
    let stopped = false
    btn.props.onDoubleClick({
      preventDefault: () => {
        prevented = true
      },
      stopPropagation: () => {
        stopped = true
      },
    })
    await Promise.resolve()
    assert.equal(prevented, true)
    assert.equal(stopped, true)
    assert.deepEqual(copiedTexts, ['msg-copy-target-42'])

    // Re-render reflects zero-layout-shift data-copied pulse with original <time> still intact
    tree = renderBadge()
    const copiedBtn = findElements(tree, el => el.props?.className === 'cx-msg-timestamp-btn')[0]
    assert.equal(copiedBtn.props['data-copied'], 'true')
    assert.equal(findElements(copiedBtn, el => el.type === 'time').length, 1)
    assert.equal(findElements(copiedBtn, el => el.props?.className === 'cx-msg-timestamp-copied').length, 1)

    // 2. Hover shows rich tooltip
    copiedBtn.props.onMouseEnter()
    tree = renderBadge()
    const tooltip = findElements(tree, el => el.props?.role === 'tooltip')[0]
    assert.ok(tooltip, 'expected hover tooltip')
    assert.ok(tooltip.props.id, 'expected tooltip id for aria-describedby')
    const hoveredBtn = findElements(tree, el => el.props?.className === 'cx-msg-timestamp-btn')[0]
    assert.equal(hoveredBtn.props.title, undefined)
    assert.equal(hoveredBtn.props['aria-describedby'], tooltip.props.id)

    // 3. Right-click suppresses tooltip and opens full detail popover with copy buttons
    let ctxPrevented = false
    let ctxStopped = false
    const activeBtn = findElements(tree, el => el.props?.className === 'cx-msg-timestamp-btn')[0]
    activeBtn.props.onContextMenu({
      shiftKey: false,
      clientX: 320,
      clientY: 240,
      preventDefault: () => {
        ctxPrevented = true
      },
      stopPropagation: () => {
        ctxStopped = true
      },
    })
    tree = renderBadge()
    assert.equal(ctxPrevented, true)
    assert.equal(ctxStopped, true)
    assert.equal(findElements(tree, el => el.props?.role === 'tooltip').length, 0)
    const dialog = findElements(tree, el => el.props?.role === 'dialog')[0]
    assert.ok(dialog, 'expected right-click detail popover')
    assert.equal(detailStates.at(-1), true)

    const copyTimeBtn = findElements(dialog, el => el.props?.['data-copy-action'] === 'time')[0]
    const copyIdBtn = findElements(dialog, el => el.props?.['data-copy-action'] === 'id')[0]
    assert.ok(copyTimeBtn && copyIdBtn)
    copyTimeBtn.props.onClick()
    copyIdBtn.props.onClick()
    await Promise.resolve()
    assert.deepEqual(copiedTexts, [
      'msg-copy-target-42',
      '2026年12月09日 星期三 20:37:05',
      'msg-copy-target-42',
    ])

    // 4. Escape dismisses the detail popover cleanly
    const onKeyDown = docListeners.get('keydown')
    assert.ok(onKeyDown, 'expected Escape keydown listener while popover is open')
    onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    tree = renderBadge()
    assert.equal(findElements(tree, el => el.props?.role === 'dialog').length, 0)
  } finally {
    harness.unmount()
    delete globalThis[fakeReactKey]
    if (prevDocument === undefined) delete globalThis.document
    else globalThis.document = prevDocument
    if (prevWindow === undefined) delete globalThis.window
    else globalThis.window = prevWindow
  }
})

test('timestamp stylesheet and modules comply with CSS and modularity contracts', async () => {
  const [css, tsCore, tsBadge] = await Promise.all([
    readFile(new URL('../src/message-timestamp.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-timestamp.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-timestamp-badge.tsx', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(css, /!important/u)
  assert.doesNotMatch(css, /\.cxr-/u)
  assert.match(css, /font-variant-numeric:\s*tabular-nums/u)
  assert.match(css, /user-select:\s*none/u)
  assert.match(css, /:focus-visible/u)
  assert.match(css, /prefers-reduced-motion:\s*reduce/u)

  assert.ok(css.split('\n').length <= 180, 'message-timestamp.css must stay <= 180 lines')
  assert.ok(tsCore.split('\n').length <= 280, 'message-timestamp.ts must stay <= 280 lines')
  assert.ok(tsBadge.split('\n').length <= 300, 'message-timestamp-badge.tsx must stay <= 300 lines')
})
