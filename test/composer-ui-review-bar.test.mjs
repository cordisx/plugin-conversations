import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import IntlMessageFormat from 'intl-messageformat'
import './source-imports.mjs'

const HOOK_STATE_KEY = '__CX_REVIEW_BAR_TEST_HOOKS__'

const REACT_TEST_SHIM = `
import React from 'react'

function runtime() {
  return globalThis[${JSON.stringify(HOOK_STATE_KEY)}]
}

export * from 'react'
export default React

export function useState(initial) {
  const rt = runtime()
  const idx = rt.cursor++
  if (!(idx in rt.slots)) {
    rt.slots[idx] = typeof initial === 'function' ? initial() : initial
  }
  const setState = next => {
    const current = rt.slots[idx]
    const resolved = typeof next === 'function' ? next(current) : next
    if (!Object.is(current, resolved)) {
      rt.slots[idx] = resolved
      rt.dirty = true
    }
  }
  return [rt.slots[idx], setState]
}

export function useRef(initial) {
  const rt = runtime()
  const idx = rt.cursor++
  if (!(idx in rt.slots)) {
    rt.slots[idx] = { current: initial }
  }
  return rt.slots[idx]
}

export function useId() {
  const rt = runtime()
  const idx = rt.cursor++
  if (!(idx in rt.slots)) {
    rt.slots[idx] = ':review-bar-' + idx + ':'
  }
  return rt.slots[idx]
}

export function useEffect(fn, deps) {
  const rt = runtime()
  const idx = rt.cursor++
  const prev = rt.slots[idx]
  const changed = !prev || !deps || !prev.deps
    || deps.length !== prev.deps.length
    || deps.some((item, i) => !Object.is(item, prev.deps[i]))
  if (changed) {
    rt.pendingEffects.push({ idx, fn, deps })
  }
}

export function useCallback(fn) {
  return fn
}

export function useMemo(fn) {
  return fn()
}
`

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Button = ({ children, ...props }) => React.createElement('button', { type: 'button', ...props }, children)
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const Popover = ({ open, onOpenChange, trigger, content, placement, align, role, className, 'aria-label': ariaLabel }) =>
  React.createElement(
    'div',
    { 'data-host-popover': 'true', 'data-placement': placement, 'data-align': align, onOpenChange },
    trigger,
    open ? React.createElement('div', { className, role, 'aria-label': ariaLabel, 'data-popover-open': 'true' }, content) : null,
  )
export const Dialog = ({ open, title, description, children, actions, onClose }) =>
  open
    ? React.createElement(
      'div',
      { role: 'dialog', 'aria-label': title, 'data-host-dialog': 'true', onClose },
      description ? React.createElement('p', { 'data-dialog-desc': 'true' }, description) : null,
      children,
      actions,
    )
    : null
`

const REACT_SHIM_URL = new URL('./__cordisx-react-review-bar-shim__.mjs', import.meta.url).href
const UI_SHIM_URL = new URL('./__cordisx-ui-review-bar-shim__.mjs', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cordisx/react') {
      return { url: REACT_SHIM_URL, shortCircuit: true }
    }
    if (specifier === 'cordisx/ui') {
      return { url: UI_SHIM_URL, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url === REACT_SHIM_URL) {
      return { format: 'module', source: REACT_TEST_SHIM, shortCircuit: true }
    }
    if (url === UI_SHIM_URL) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const { ComposerUiReviewBar } = await import('../src/composer-ui-review-bar.tsx')
const { messages } = await import('../src/locales.ts')
const {
  addPendingUiReviewComment,
  clearPendingUiReviewComments,
  listPendingUiReviewComments,
  removePendingUiReviewComment,
  updatePendingUiReviewComment,
} = await import('../src/ui-review-comments.ts')

const SAMPLE_PNG_1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const SAMPLE_PNG_2 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAQAAADZc7J/AAAADklEQVR42mNk+M9QDwAEBgIApJmhgQAAAABJRU5ErkJggg=='

function createHostTranslator(language) {
  const locale = language === 0 ? 'zh-CN' : 'en'
  const dict = messages(language)
  const compiled = new Map(
    Object.entries(dict).map(([key, value]) => [
      key,
      new IntlMessageFormat(value, locale, undefined, { ignoreTag: true }),
    ]),
  )
  return (key, params) => {
    const formatter = compiled.get(key)
    if (!formatter) return `[[conversations:${key}]]`
    try {
      return String(formatter.format(params ?? {}))
    } catch {
      return `[[conversations:${key}]]`
    }
  }
}

function mountComponent(Component) {
  const prevWindow = globalThis.window
  const prevRaf = globalThis.requestAnimationFrame
  const listeners = new Map()
  globalThis.window = {
    addEventListener(type, fn) {
      listeners.set(type, fn)
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type)
    },
  }
  globalThis.requestAnimationFrame = fn => {
    fn(0)
    return 1
  }

  const rt = { slots: [], cursor: 0, pendingEffects: [], dirty: false }
  globalThis[HOOK_STATE_KEY] = rt

  function expandTree(node) {
    if (node == null || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(expandTree)
    if (typeof node.type === 'function') {
      return expandTree(node.type(node.props))
    }
    if (node.props && 'children' in node.props) {
      return {
        ...node,
        props: {
          ...node.props,
          children: expandTree(node.props.children),
        },
      }
    }
    return node
  }

  function render(props) {
    let tree = null
    for (let pass = 0; pass < 6; pass += 1) {
      rt.cursor = 0
      rt.dirty = false
      rt.pendingEffects = []
      tree = expandTree(Component(props))
      for (const eff of rt.pendingEffects) {
        const prev = rt.slots[eff.idx]
        if (typeof prev?.cleanup === 'function') prev.cleanup()
        const cleanup = eff.fn()
        rt.slots[eff.idx] = { deps: eff.deps, cleanup }
      }
      if (!rt.dirty) break
    }
    return tree
  }

  function unmount() {
    for (const slot of rt.slots) {
      if (typeof slot?.cleanup === 'function') slot.cleanup()
    }
    delete globalThis[HOOK_STATE_KEY]
    globalThis.window = prevWindow
    globalThis.requestAnimationFrame = prevRaf
  }

  return { render, unmount, listeners }
}

function findAll(node, predicate, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  if (node.props && 'children' in node.props) {
    findAll(node.props.children, predicate, out)
  }
  return out
}

function collectText(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collectText).join('')
  if (typeof node === 'object' && node.props && 'children' in node.props) {
    return collectText(node.props.children)
  }
  return ''
}

test('ComposerUiReviewBar renders compact attachment pill, opens upward popover, and supports zoom, inline edit, delete, and clear all', () => {
  const tZh = createHostTranslator(0)
  const convKey = 'codex:conv-review-bar'
  let store = {}

  const makeBinding = (key = convKey) => ({
    conversationKey: key,
    items: listPendingUiReviewComments(store, key),
    getItems: () => listPendingUiReviewComments(store, key),
    updateComment: (id, comment) => {
      store = updatePendingUiReviewComment(store, key, id, comment)
    },
    removeComment: id => {
      store = removePendingUiReviewComment(store, key, id)
    },
    clearAll: filter => {
      store = clearPendingUiReviewComments(store, key, filter)
    },
    clearSent: () => {},
    restoreItems: () => {},
  })

  const mounted = mountComponent(ComposerUiReviewBar)
  try {
    // 1. Hidden when empty.
    assert.equal(mounted.render({ t: tZh, binding: makeBinding() }), null)

    // 2. Add two comments (both with screenshots) -> slim attachment pill with monochrome CommentIcon, count & [×] only.
    store = addPendingUiReviewComment(store, convKey, {
      id: 'c1',
      paneType: 'browser-cdp',
      paneTitle: '预览页',
      sourceUrl: 'http://127.0.0.1:4173/dashboard',
      targetLabel: '顶部标题栏',
      selector: 'header.cx-pane-header',
      bounds: { x: 0, y: 0, width: 320, height: 48 },
      screenshotDataUrl: SAMPLE_PNG_1,
      comment: '标题间距偏大',
    }).state
    store = addPendingUiReviewComment(store, convKey, {
      id: 'c2',
      paneType: 'desktop-cua',
      paneTitle: '桌面窗口',
      targetLabel: 'strong#frame-num',
      selector: 'strong#frame-num',
      bounds: { x: 24, y: 80, width: 160, height: 44 },
      screenshotDataUrl: SAMPLE_PNG_2,
      comment: '边框对比度再高一点',
    }).state

    let tree = mounted.render({ t: tZh, binding: makeBinding() })
    assert.ok(tree)
    assert.equal(tree.props['data-open'], 'false')

    const popoverHost = findAll(tree, n => n.props?.['data-host-popover'] === 'true')[0]
    assert.ok(popoverHost)
    assert.equal(popoverHost.props['data-placement'], 'top')
    assert.equal(popoverHost.props['data-align'], 'start')

    const pillEl = findAll(tree, n => n.props?.className === 'cx-ui-review-pill')[0]
    assert.ok(pillEl)
    const pillIcon = findAll(pillEl, n => n.props?.className === 'cx-ui-review-pill-icon')[0]
    assert.ok(pillIcon, 'Expected monochrome CommentIcon inside pill even when comments carry screenshots')
    assert.equal(findAll(pillEl, n => n.type === 'img').length, 0, 'Pill must never render a single crop thumbnail')
    assert.equal(findAll(pillEl, n => n.props?.className === 'cx-ui-review-pill-preview').length, 0)
    const collapsedText = collectText(tree)
    assert.equal(collapsedText, '2 条界面批注')
    assert.doesNotMatch(collapsedText, /strong#frame-num/u)
    assert.doesNotMatch(collapsedText, /顶部标题栏/u)
    assert.equal(findAll(tree, n => n.props?.className === 'cx-ui-review-popover-list').length, 0)

    // 3. Click attachment pill -> opens upward Popover with header, hint, clear action, and #1..#2 cards.
    const pillTrigger = findAll(tree, n => n.props?.className === 'cx-ui-review-pill-trigger')[0]
    assert.ok(pillTrigger)
    assert.equal(pillTrigger.props['aria-label'], '2 条界面批注')
    assert.equal(pillTrigger.props.title, '2 条界面批注')
    pillTrigger.props.onClick()
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    assert.equal(tree.props['data-open'], 'true')

    const popoverText = collectText(tree)
    assert.match(popoverText, /待发送批注 \(2\)/u)
    assert.match(popoverText, /发送消息时自动拼接附带/u)
    assert.match(popoverText, /清空/u)

    const cards = findAll(tree, n => n.props?.className === 'cx-ui-review-card')
    assert.equal(cards.length, 2)
    assert.match(collectText(cards[0]), /#1/u)
    assert.match(collectText(cards[0]), /预览页/u)
    assert.match(collectText(cards[0]), /320×48/u)
    assert.match(collectText(cards[0]), /顶部标题栏/u)
    assert.match(collectText(cards[0]), /header\.cx-pane-header/u)
    assert.match(collectText(cards[0]), /标题间距偏大/u)

    const thumbs = findAll(tree, n => n.type === 'img' && n.props?.className === 'cx-ui-review-thumb-img')
    assert.equal(thumbs.length, 2)
    assert.equal(thumbs[0].props.src, SAMPLE_PNG_1)
    assert.equal(thumbs[1].props.src, SAMPLE_PNG_2)

    // Edit & Delete buttons use self-contained dark-mode-safe classes (never .cx-msg-icon-btn).
    const editActionBtn = findAll(cards[0], n => n.props?.['data-review-action'] === 'edit')[0]
    const deleteActionBtn = findAll(cards[0], n => n.props?.['data-review-action'] === 'delete')[0]
    assert.equal(editActionBtn?.props.className, 'cx-ui-review-card-action')
    assert.equal(deleteActionBtn?.props.className, 'cx-ui-review-card-action cx-ui-review-card-action-danger')

    // 4. Click crop thumbnail -> opens zoom preview HostDialog lightbox, then close it.
    const zoomBtn = findAll(cards[0], n => n.props?.['data-review-action'] === 'zoom')[0]
    assert.ok(zoomBtn)
    zoomBtn.props.onClick()
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    const dialog = findAll(tree, n => n.props?.['data-host-dialog'] === 'true')[0]
    assert.ok(dialog, 'Expected zoom preview HostDialog')
    const lightboxImg = findAll(dialog, n => n.type === 'img' && n.props?.className === 'cx-ui-review-lightbox-img')[0]
    assert.equal(lightboxImg?.props.src, SAMPLE_PNG_1)
    dialog.props.onClose('close')
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    assert.equal(findAll(tree, n => n.props?.['data-host-dialog'] === 'true').length, 0)

    // 5. Inline edit first card -> save updates store and rendered text.
    editActionBtn.props.onClick()
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    const textarea = findAll(tree, n => n.type === 'textarea')[0]
    assert.equal(textarea?.props.value, '标题间距偏大')
    textarea.props.onChange({ currentTarget: { value: '把标题上下内边距缩到 8px' } })
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    const saveBtn = findAll(tree, n => n.type === 'button' && collectText(n) === '保存')[0]
    assert.ok(saveBtn)
    saveBtn.props.onClick()
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    assert.equal(listPendingUiReviewComments(store, convKey)[0].comment, '把标题上下内边距缩到 8px')
    assert.match(collectText(tree), /把标题上下内边距缩到 8px/u)

    // 6. Single delete removes #1 and decrements count to 1.
    const deleteBtn = findAll(
      findAll(tree, n => n.props?.className === 'cx-ui-review-card')[0],
      n => n.props?.['data-review-action'] === 'delete',
    )[0]
    assert.ok(deleteBtn)
    deleteBtn.props.onClick()
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    assert.equal(listPendingUiReviewComments(store, convKey).length, 1)
    assert.match(collectText(tree), /1 条界面批注/u)
    assert.match(collectText(tree), /待发送批注 \(1\)/u)
    assert.equal(
      findAll(tree, n => n.props?.className === 'cx-ui-review-card').length,
      1,
    )

    // 7. Pill [×] clear calls stopPropagation, empties store, auto-closes popover, and hides bar completely.
    const clearBtn = findAll(tree, n => n.props?.['data-review-action'] === 'clear-all')[0]
    assert.ok(clearBtn)
    let stopped = false
    clearBtn.props.onClick({
      stopPropagation() {
        stopped = true
      },
    })
    assert.equal(stopped, true)
    tree = mounted.render({ t: tZh, binding: makeBinding() })
    assert.equal(listPendingUiReviewComments(store, convKey).length, 0)
    assert.equal(tree, null)
  } finally {
    mounted.unmount()
  }
})

test('ComposerUiReviewBar renders clean English copy via IntlMessageFormat and resets popover on conversation switch', () => {
  const tEn = createHostTranslator(1)
  let store = addPendingUiReviewComment({}, 'conv-a', {
    id: 'a1',
    paneType: 'browser-cdp',
    paneTitle: 'Preview',
    targetLabel: 'Header',
    comment: 'Align icon to 16px',
  }).state
  store = addPendingUiReviewComment(store, 'conv-b', {
    id: 'b1',
    paneType: 'browser-cdp',
    paneTitle: 'Docs',
    targetLabel: 'Footer',
    comment: 'Tighten padding',
  }).state

  const makeBinding = key => ({
    conversationKey: key,
    items: listPendingUiReviewComments(store, key),
    getItems: () => listPendingUiReviewComments(store, key),
    updateComment: () => {},
    removeComment: () => {},
    clearAll: () => {},
    clearSent: () => {},
    restoreItems: () => {},
  })

  const mounted = mountComponent(ComposerUiReviewBar)
  try {
    let tree = mounted.render({ t: tEn, binding: makeBinding('conv-a') })
    const text = collectText(tree)
    assert.equal(text, '1 UI comment')
    assert.doesNotMatch(text, /Header/u)
    assert.doesNotMatch(text, /\[\[conversations:/u)

    // Open popover in conv-a -> check English popover header, target & hint, then switch to conv-b -> resets to closed.
    findAll(tree, n => n.props?.className === 'cx-ui-review-pill-trigger')[0].props.onClick()
    tree = mounted.render({ t: tEn, binding: makeBinding('conv-a') })
    assert.equal(tree.props['data-open'], 'true')
    const openText = collectText(tree)
    assert.match(openText, /Pending comments \(1\)/u)
    assert.match(openText, /Automatically attached on send/u)
    assert.match(openText, /Header/u)
    assert.match(openText, /Clear/u)

    tree = mounted.render({ t: tEn, binding: makeBinding('conv-b') })
    assert.equal(tree.props['data-open'], 'false')
    assert.equal(collectText(tree), '1 UI comment')
    assert.doesNotMatch(collectText(tree), /Footer/u)
  } finally {
    mounted.unmount()
  }
})

test('ComposerUiReviewBar CSS owns dark-mode-safe transparent action buttons without cross-feature message-interactions dependency', async () => {
  const [tsxSrc, cssSrc] = await Promise.all([
    readFile(new URL('../src/composer-ui-review-bar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-ui-review-bar.css', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(tsxSrc, /cx-msg-icon-btn/u)
  assert.match(cssSrc, /\.cx-ui-review-card-action\s*\{[^}]*background:\s*transparent;/su)
  assert.match(cssSrc, /\.cx-ui-review-card-action\s*\{[^}]*color:\s*var\(--cx-muted/su)
  assert.match(cssSrc, /\.cx-ui-review-card-action-danger:hover:not\(:disabled\)\s*\{[^}]*var\(--cx-danger/su)
  assert.match(cssSrc, /\.cx-ui-review-popover\s*\{[^}]*z-index:\s*2147483605;/su)
  assert.match(cssSrc, /\.cx-ui-review-popover\[data-side="top"\]\s*\{[^}]*margin-top:\s*-14px;/su)
  assert.doesNotMatch(cssSrc, /\.cx-ui-review-pill-thumb\b/u)
  assert.doesNotMatch(cssSrc, /\.cx-ui-review-pill-preview\b/u)
})
