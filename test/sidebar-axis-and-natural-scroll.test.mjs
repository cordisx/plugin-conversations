import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('natural scroll pagination removes manual load buttons and counters while preserving scroll-anchor restoration', async () => {
  const turnListSrc = await readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8')
  const chatPaneSrc = await readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8')
  const chatHistorySrc = await readFile(new URL('../src/use-chat-history.ts', import.meta.url), 'utf8')
  const listSrc = await readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8')
  const catalogSrc = await readFile(new URL('../src/use-overview-catalog.ts', import.meta.url), 'utf8')

  // No manual "加载更早对话" button or "1 / 120" badge in message history timeline.
  assert.doesNotMatch(turnListSrc, /history\.load\.older|cx-load-older-turns|cx-load-older-count/u)
  assert.match(turnListSrc, /cx-older-turns-sentinel/u)
  assert.match(turnListSrc, /IntersectionObserver/u)
  assert.match(turnListSrc, /el\.scrollTop <= (?:120|240)/u)

  // Synchronous layout bottom stick on initial mount + synchronous scroll-anchor restoration on prepend.
  assert.match(
    chatPaneSrc,
    /useLayoutEffect\(\(\) => \{\s*if \(stickBottom\.current(?: && !history\.hasNewerTurns)? && logRef\.current\)/u,
  )
  assert.match(chatHistorySrc, /const delta = logEl\.scrollHeight - restore\.prevHeight/u)
  assert.match(chatHistorySrc, /failedBeforeCursorRef/u)

  // Sidebar session list avoids runaway auto-pagination on open and uses explicit on-demand Expand More rows.
  assert.doesNotMatch(
    listSrc,
    /t\('more'\)|cx-list-more|cx-list-scroll-sentinel|IntersectionObserver|distanceFromBottom <= 180/u,
  )
  assert.match(listSrc, /SidebarExpandMoreRow/u)
  assert.match(listSrc, /resolveVisibleSlice/u)
  assert.match(catalogSrc, /failedMoreCursorRef/u)
})

test('sidebar group headers render 16px leading icons for all section kinds, crisp 1.5px stroke trailing chevrons without counts, and indented child rows', async () => {
  const brandIconsSrc = await readFile(new URL('../src/brand-icons.tsx', import.meta.url), 'utf8')
  const listSrc = await readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8')
  const toolbarSrc = await readFile(new URL('../src/list-toolbar.tsx', import.meta.url), 'utf8')
  const groupHeaderSrc = await readFile(new URL('../src/sidebar-group-header.tsx', import.meta.url), 'utf8')
  const convCss = await readFile(new URL('../src/conversation.css', import.meta.url), 'utf8')
  const toolbarCss = await readFile(new URL('../src/list-toolbar.css', import.meta.url), 'utf8')
  const listCss = await readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8')

  // Solid triangle character and numeric group counts are gone; 1.5px rounded-stroke SectionChevron sits directly after title.
  assert.doesNotMatch(listSrc, /▾|▸|cx-group-count/u)
  assert.doesNotMatch(groupHeaderSrc, /▾|▸|cx-group-count/u)
  assert.doesNotMatch(listCss, /\.cx-group-count\b/u)
  assert.match(brandIconsSrc, /export function SectionChevron/u)
  assert.match(
    brandIconsSrc,
    /strokeWidth='1\.5'[\s\S]*?strokeLinecap='round'[\s\S]*?strokeLinejoin='round'/u,
  )
  assert.match(
    `${listSrc}\n${groupHeaderSrc}`,
    /cx-group-icon-slot[\s\S]*?cx-group-heading[\s\S]*?cx-group-title[\s\S]*?<SectionChevron/u,
  )

  // Recent / ungrouped section renders crisp 16px clock icon; every section kind renders a 16px leading icon.
  assert.match(`${listSrc}\n${groupHeaderSrc}`, /section\.kind === 'ungrouped'[\s\S]*?name='host:clock'/u)
  assert.match(`${listSrc}\n${groupHeaderSrc}`, /<RuntimeGlyph runtimeId=\{section\.runtimeId\} size=\{16\} \/>/u)
  assert.doesNotMatch(`${listSrc}\n${groupHeaderSrc}`, /renderSectionIcon[\s\S]*?return null\s*\}/u)

  // Shared vertical axis tokens align Row 1, Row 2 tab-1, Row 3 New Chat, Group headers (Axis 1), and indented children (Axis 2).
  assert.match(convCss, /--cx-sidebar-axis-start:/u)
  assert.match(convCss, /--cx-sidebar-label-start:/u)
  assert.match(toolbarSrc, /cx-sidebar-title-icon-slot/u)
  assert.match(toolbarCss, /--cx-sidebar-axis-start/u)
  assert.match(listCss, /\.cx-group-chevron\s*\{[\s\S]*?transform:\s*rotate\(90deg\)/u)
  assert.match(listCss, /\.cx-group-items\s*\{[\s\S]*?padding-inline-start:\s*calc\(\s*var\(--cx-sidebar-label-start/u)
})
