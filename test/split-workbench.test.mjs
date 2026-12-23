import assert from 'node:assert/strict'
import { test } from 'node:test'
import './source-imports.mjs'

const {
  closeWorkbenchPane,
  computeWorkbenchDropZone,
  createSinglePaneLayout,
  findLeafByItemKey,
  focusWorkbenchPane,
  getWorkbenchFocusedItemKey,
  getWorkbenchOpenSessionKeys,
  listWorkbenchLeaves,
  moveOrSwapWorkbenchPane,
  pruneWorkbenchItems,
  replaceWorkbenchPaneItem,
  sanitizeWorkbenchLayout,
  shouldUseRightDockPaneCover,
  splitWorkbenchPane,
  WORKBENCH_CREATE_PREFIX,
} = await import('../src/conversations-workbench-model.ts')

void test('workbench tracks multi-open session keys, deduplicates sidebar clicks, and prunes removed sessions', () => {
  let layout = createSinglePaneLayout('openai::s1', 'p1')
  assert.deepEqual([...getWorkbenchOpenSessionKeys(layout)], ['openai::s1'])

  layout = splitWorkbenchPane(layout, 'p1', 'right', 'openai::s2')
  layout = splitWorkbenchPane(layout, layout.focusedPaneId, 'bottom', 'openai::s3')
  assert.equal(listWorkbenchLeaves(layout.root).length, 3)
  assert.deepEqual(
    [...getWorkbenchOpenSessionKeys(layout)].sort(),
    ['openai::s1', 'openai::s2', 'openai::s3'],
  )

  // Clicking an already-open session in sidebar focuses its existing pane instead of duplicating.
  const focusedS1 = replaceWorkbenchPaneItem(layout, layout.focusedPaneId, 'openai::s1')
  assert.equal(focusedS1.focusedPaneId, 'p1')
  assert.equal(listWorkbenchLeaves(focusedS1.root).length, 3)

  // Pruning an archived session closes only that pane and collapses its parent branch.
  const pruned = pruneWorkbenchItems(focusedS1, new Set(['openai::s3']))
  assert.equal(listWorkbenchLeaves(pruned.root).length, 2)
  assert.equal(findLeafByItemKey(pruned.root, 'openai::s3'), undefined)

  // Pruning all sessions falls back to create pane cleanly.
  const empty = pruneWorkbenchItems(pruned, new Set(['openai::s1', 'openai::s2']))
  assert.equal(listWorkbenchLeaves(empty.root).length, 1)
  assert.equal(getWorkbenchFocusedItemKey(empty), WORKBENCH_CREATE_PREFIX)
})

void test('workbench supports swap/move, close fallback, 5-zone hit testing, and safe sanitization', () => {
  let layout = createSinglePaneLayout('s1', 'p1')
  layout = splitWorkbenchPane(layout, 'p1', 'right', 's2')
  const p2 = layout.focusedPaneId
  const swapped = moveOrSwapWorkbenchPane(layout, 'p1', p2, 'center')
  assert.equal(findLeafByItemKey(swapped.root, 's2')?.id, 'p1')
  assert.equal(findLeafByItemKey(swapped.root, 's1')?.id, p2)

  const closedLast = closeWorkbenchPane(closeWorkbenchPane(swapped, p2), 'p1')
  assert.equal(getWorkbenchFocusedItemKey(closedLast), WORKBENCH_CREATE_PREFIX)

  const rect = { left: 0, top: 0, width: 500, height: 400 }
  assert.equal(computeWorkbenchDropZone(rect, 20, 200), 'left')
  assert.equal(computeWorkbenchDropZone(rect, 480, 200), 'right')
  assert.equal(computeWorkbenchDropZone(rect, 250, 20), 'top')
  assert.equal(computeWorkbenchDropZone(rect, 250, 380), 'bottom')
  assert.equal(computeWorkbenchDropZone(rect, 250, 200), 'center')
  assert.equal(computeWorkbenchDropZone(rect, -10, 200), null)

  const sanitized = sanitizeWorkbenchLayout({ invalid: true }, 's-fallback')
  assert.equal(getWorkbenchFocusedItemKey(sanitized), 's-fallback')
  assert.equal(focusWorkbenchPane(sanitized, 'nonexistent'), sanitized)
})

void test('right dock uses pane-scoped cover overlay when split pane is narrower than side-by-side threshold', () => {
  // Threshold: RIGHT_DOCK_MIN_WIDTH_PX + RIGHT_DOCK_MIN_CHAT_WIDTH_PX (e.g. 680px).
  assert.equal(shouldUseRightDockPaneCover(900, 680, false, false), false)
  assert.equal(shouldUseRightDockPaneCover(520, 680, false, false), true)
  // Mobile overlay / fullscreen take precedence over pane-cover.
  assert.equal(shouldUseRightDockPaneCover(360, 680, true, false), false)
  assert.equal(shouldUseRightDockPaneCover(520, 680, false, true), false)
  assert.equal(shouldUseRightDockPaneCover(undefined, 680, false, false), false)
})

void test('directional split zones (left/right/top/bottom) and narrow breakpoint work cleanly', () => {
  const base = createSinglePaneLayout('s1', 'p1')
  for (const zone of ['right', 'left', 'top', 'bottom']) {
    const next = splitWorkbenchPane(base, 'p1', zone, 's2')
    const leaves = listWorkbenchLeaves(next.root)
    assert.equal(leaves.length, 2)
    if (zone === 'left' || zone === 'top') {
      assert.equal(leaves[0].itemKey, 's2')
      assert.equal(leaves[1].itemKey, 's1')
    } else {
      assert.equal(leaves[0].itemKey, 's1')
      assert.equal(leaves[1].itemKey, 's2')
    }
    assert.equal(next.root.kind, 'split')
    assert.equal(next.root.direction, zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical')
  }
})

void test('workbenchStrings include 4-direction split menu labels and SplitPaneHeaderActions stays hidden in single-pane mode', async () => {
  const { workbenchStrings } = await import('../src/workbench-locales.ts')
  for (const k of ['card.split.menu', 'card.split.right', 'card.split.left', 'card.split.top', 'card.split.bottom']) {
    assert.ok(Array.isArray(workbenchStrings[k]) && workbenchStrings[k][0] && workbenchStrings[k][1], k)
  }
  const { readFile } = await import('node:fs/promises')
  const iconsSource = await readFile(new URL('../src/split-pane-icons.tsx', import.meta.url), 'utf8')
  assert.match(iconsSource, /if \(!actions\.isMultiPane\) return null/)
  const headerSource = await readFile(new URL('../src/chat-header.tsx', import.meta.url), 'utf8')
  assert.match(headerSource, /splitPaneActions\?\.isMultiPane/)
  const overviewSource = await readFile(new URL('../src/overview-page.tsx', import.meta.url), 'utf8')
  assert.match(overviewSource, /HostSplitWorkbench && !narrow && !workbench\.workbenchNarrow/)
  const listSource = await readFile(new URL('../src/conversation-list.tsx', import.meta.url), 'utf8')
  assert.match(listSource, /onOpenInSplit && selectedKey !== canonical/)
  const viteSource = await readFile(new URL('../vite.config.ts', import.meta.url), 'utf8')
  assert.match(viteSource, /'SplitWorkbench'/)
})
