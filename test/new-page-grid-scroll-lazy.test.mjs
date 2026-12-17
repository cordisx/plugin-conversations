import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-newpage-grid-shim__.mjs', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cordisx/ui') return { url: CORDISX_UI_SHIM_URL, shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url === CORDISX_UI_SHIM_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React from 'react'
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
          export const SearchField = ({ value, ...rest }) => React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { clearLaunchTargetCacheForTest, ConversationPaneNewPage } = await import(
  '../src/conversation-pane-new-page.tsx'
)
const {
  computeNextVisibleCardCount,
  formatShowMoreCardsLabel,
  INITIAL_VISIBLE_CARDS,
  LAZY_LOAD_BATCH_SIZE,
  LINKED_TASKS_GROUP_ID,
  resolveVisibleCardCount,
} = await import('../src/conversation-pane-new-page-model.ts')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const dictEn = messages(1)
const tZh = k => dictZh[k] ?? k
const tEn = k => dictEn[k] ?? k

test('New Page CSS defines container-type inline-size, 1/2/3-col responsive grid, per-group scroll, and zero !important', async () => {
  const css = await readFile(new URL('../src/conversation-pane-new-page.css', import.meta.url), 'utf8')

  assert.doesNotMatch(css, /!important/u, 'conversation-pane-new-page.css must not use !important')
  assert.match(css, /\.cx-right-dock-new-page\s*\{[^}]*container-type:\s*inline-size;/u)
  assert.match(css, /\.cx-right-dock-new-page\s*\{[^}]*container-name:\s*new-page;/u)
  assert.match(css, /\.cx-right-dock-card-grid-scroll\s*\{[^}]*max-height:\s*(?:2[6-9]\d|300)px;/u)
  assert.match(css, /\.cx-right-dock-card-grid-scroll\s*\{[^}]*overflow-y:\s*auto;/u)
  assert.match(css, /\.cx-right-dock-card-grid-scroll\s*\{[^}]*overscroll-behavior:\s*contain;/u)
  assert.match(css, /\.cx-right-dock-target-grid\s*\{[^}]*display:\s*grid;/u)
  assert.match(css, /\.cx-right-dock-target-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/u)
  assert.match(
    css,
    /@container\s+new-page\s*\(min-width:\s*500px\)\s*\{[\s\S]*?\.cx-right-dock-target-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/u,
  )
  assert.match(
    css,
    /@container\s+new-page\s*\(min-width:\s*800px\)\s*\{[\s\S]*?\.cx-right-dock-target-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/u,
  )
  assert.doesNotMatch(css, /repeat\(\s*[4-9]\s*,/u, 'New Page grid must stay capped at max 3 columns')
})

test('lazy-loading helpers cap initial visible cards at 10, increment by +10, and format zh/en fallback labels', () => {
  assert.equal(INITIAL_VISIBLE_CARDS, 10)
  assert.equal(LAZY_LOAD_BATCH_SIZE, 10)

  assert.equal(resolveVisibleCardCount(0, undefined), 0)
  assert.equal(resolveVisibleCardCount(4, undefined), 4)
  assert.equal(resolveVisibleCardCount(28, undefined), 10)
  assert.equal(resolveVisibleCardCount(28, 3), 10)
  assert.equal(resolveVisibleCardCount(28, 20), 20)
  assert.equal(resolveVisibleCardCount(28, 40), 28)

  assert.equal(computeNextVisibleCardCount(28, 10), 20)
  assert.equal(computeNextVisibleCardCount(28, 20), 28)
  assert.equal(computeNextVisibleCardCount(28, 28), 28)
  assert.equal(computeNextVisibleCardCount(7, 7), 7)

  assert.equal(formatShowMoreCardsLabel(tZh, 10, 28), '显示更多（已显示 10 / 28）')
  assert.equal(formatShowMoreCardsLabel(tEn, 10, 28), 'Show more (10 / 28)')
})

test('ConversationPaneNewPage SSR caps large groups at 10 cards with per-group scroll container and load-more sentinel', () => {
  clearLaunchTargetCacheForTest()
  const linkedTasks = Array.from({ length: 28 }, (_, idx) => ({
    ref: { providerId: 'codex', remoteSessionId: `task-${idx + 1}` },
    title: `Channel Task #${idx + 1}`,
    model: { providerId: 'codex', modelId: 'gpt-5' },
    state: 'active',
  }))

  const html = renderToStaticMarkup(
    React.createElement(ConversationPaneNewPage, {
      t: tZh,
      active: true,
      providers: [
        {
          type: 'side-conversation',
          title: '侧边对话',
          icon: 'host:chat',
          group: 'builtin',
          order: 10,
          render: () => null,
        },
      ],
      linkedChannelTasks: linkedTasks,
      onOpenProvider: () => {},
      onOpenSideBrowse: () => {},
      onOpenLaunchTarget: () => {},
      onOpenLinkedTask: () => {},
    }),
  )

  assert.ok(html.includes(`data-card-grid-scroll="${LINKED_TASKS_GROUP_ID}"`))
  assert.ok(html.includes('data-visible-count="10"'))
  assert.ok(html.includes('data-total-count="28"'))
  assert.ok(html.includes(`data-lazy-sentinel="${LINKED_TASKS_GROUP_ID}"`))
  assert.ok(html.includes(`data-lazy-load-more="${LINKED_TASKS_GROUP_ID}"`))
  assert.ok(html.includes('显示更多（已显示 10 / 28）'))

  // Card 10 is rendered initially, Card 11 is deferred until lazy load
  assert.ok(html.includes('Channel Task #10'))
  assert.equal(html.includes('Channel Task #11'), false)

  // Small conversation group (2 cards) has no lazy sentinel
  assert.ok(html.includes('data-card-grid-scroll="group:conversation"'))
  assert.equal(html.includes('data-lazy-sentinel="group:conversation"'), false)
})
