import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')

async function loadListToolbarHelpers() {
  const source = await readFile(new URL('../src/list-toolbar.tsx', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
  const cleaned = compiled
    .replace(/import[^\n]+;\n?/gu, '')
    .replace(/export function ListToolbar[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(cleaned).toString('base64')}`)
}

const { GROUP_MODES, nextGroupTabIndex, shouldUseCompactGroupTabs } = await loadListToolbarHelpers()

test('GROUP_MODES exposes all five grouping tabs with short visible labels, full accessible labels, and typed public cordisx/ui icon tokens', async () => {
  assert.deepEqual(
    GROUP_MODES.map(item => [item.mode, item.icon, item.labelKey, item.shortLabelKey]),
    [
      ['custom', 'host:layers', 'group.mode.custom', 'group.mode.custom.short'],
      ['project', 'host:folder', 'group.mode.project', 'group.mode.project.short'],
      ['runtime', 'runtime', 'group.mode.runtime', 'group.mode.runtime.short'],
      ['model', 'host:chat', 'group.mode.model', 'group.mode.model.short'],
      ['tag', 'host:tags', 'group.mode.tag', 'group.mode.tag.short'],
    ],
  )
  const zh = messages(0)
  const en = messages(1)
  assert.deepEqual(
    GROUP_MODES.map(item => zh[item.shortLabelKey]),
    ['自定义', '项目', '运行时', '模型', '标签'],
  )
  assert.deepEqual(
    GROUP_MODES.map(item => zh[item.labelKey]),
    ['自定义分组', '按项目', '按运行时', '按模型', '按标签'],
  )
  assert.deepEqual(
    GROUP_MODES.map(item => en[item.shortLabelKey]),
    ['Custom', 'Project', 'Runtime', 'Model', 'Tag'],
  )
  const source = await readFile(new URL('../src/list-toolbar.tsx', import.meta.url), 'utf8')
  assert.match(source, /readonly icon: IconProps\['name'\]/u)
  assert.match(source, /cx-group-tabs-measure[\s\S]*t\(item\.shortLabelKey\)/u)
  assert.match(source, /aria-label=\{fullLabel\}[\s\S]*title=\{fullLabel\}[\s\S]*\{visibleLabel\}/u)
  assert.doesNotMatch(source, /\bas any\b|readonly icon: string/u)
})

test('shouldUseCompactGroupTabs switches all tabs uniformly based on real toolbar container width', () => {
  // Narrow 280px middle column with 24px inline padding + 66px actions + 6px gap => 184px available < 292px full tabs.
  assert.equal(
    shouldUseCompactGroupTabs({
      toolbarWidth: 280,
      paddingInline: 24,
      actionsWidth: 66,
      tabsFullWidth: 292,
      gap: 6,
    }),
    true,
  )

  // Wide 420px middle column => 324px available >= 292px full tabs -> show icon + label uniformly.
  assert.equal(
    shouldUseCompactGroupTabs({
      toolbarWidth: 420,
      paddingInline: 24,
      actionsWidth: 66,
      tabsFullWidth: 292,
      gap: 6,
    }),
    false,
  )

  // Boundary exact fit (available === 292) keeps icon + label; 1px tighter switches uniformly to icon-only.
  assert.equal(
    shouldUseCompactGroupTabs({
      toolbarWidth: 388,
      paddingInline: 24,
      actionsWidth: 66,
      tabsFullWidth: 292,
      gap: 6,
    }),
    false,
  )
  assert.equal(
    shouldUseCompactGroupTabs({
      toolbarWidth: 387,
      paddingInline: 24,
      actionsWidth: 66,
      tabsFullWidth: 292,
      gap: 6,
    }),
    true,
  )

  // Unmeasured zero-width container fails safe to compact icon-only.
  assert.equal(
    shouldUseCompactGroupTabs({
      toolbarWidth: 0,
      paddingInline: 24,
      actionsWidth: 0,
      tabsFullWidth: 292,
      gap: 6,
    }),
    true,
  )
})

test('nextGroupTabIndex supports wrapping ArrowLeft, ArrowRight, Home, and End navigation', () => {
  assert.equal(nextGroupTabIndex(0, 'ArrowRight', 5), 1)
  assert.equal(nextGroupTabIndex(4, 'ArrowRight', 5), 0)
  assert.equal(nextGroupTabIndex(0, 'ArrowLeft', 5), 4)
  assert.equal(nextGroupTabIndex(2, 'Home', 5), 0)
  assert.equal(nextGroupTabIndex(0, 'End', 5), 4)
  assert.equal(nextGroupTabIndex(1, 'Enter', 5), undefined)
})
