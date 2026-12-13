import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')

async function loadMoreMenuHelpers() {
  const source = await readFile(new URL('../src/sidebar-more-menu.tsx', import.meta.url), 'utf8')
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
    .replace(/function SubmenuChevron[\s\S]*?(?=export function nextMenuItemIndex)/u, '')
    .replace(/export function SidebarMoreMenu[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(cleaned).toString('base64')}`)
}

const { GROUP_MODES, nextMenuItemIndex } = await loadMoreMenuHelpers()

test('GROUP_MODES exposes all five grouping modes with short visible labels, full accessible labels, and typed public cordisx/ui icon tokens', async () => {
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
  assert.equal(zh['group.mode.menu'], '分组模式')
  assert.equal(zh['archived.list'], '归档列表')

  const [toolbarSource, moreMenuSource, toolbarCss] = await Promise.all([
    readFile(new URL('../src/list-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/sidebar-more-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/list-toolbar.css', import.meta.url), 'utf8'),
  ])
  assert.match(moreMenuSource, /readonly icon: IconProps\['name'\]/u)
  assert.doesNotMatch(moreMenuSource, /\bas any\b|readonly icon: string/u)
  // Row 2 tab bar is completely removed; Grouping Mode submenu & Archived List live inside More menu.
  assert.doesNotMatch(toolbarSource, /cx-list-toolbar|cx-group-tabs|cx-archived-toggle-btn/u)
  assert.doesNotMatch(toolbarCss, /\.cx-list-toolbar\b|\.cx-group-tabs\b|\.cx-archived-toggle-btn\b/u)
  assert.match(moreMenuSource, /t\('group\.mode\.menu'\)/u)
  assert.match(moreMenuSource, /t\('archived\.list'\)/u)
  assert.match(moreMenuSource, /role='menuitemradio'/u)
  assert.match(moreMenuSource, /role='menuitemcheckbox'/u)
  assert.match(moreMenuSource, /event\.key === 'ArrowRight'/u)
  assert.match(moreMenuSource, /event\.key === 'ArrowLeft'/u)
  assert.match(moreMenuSource, /OverlayPortal/u)
})

test('nextMenuItemIndex supports wrapping ArrowDown, ArrowUp, Home, and End navigation', () => {
  assert.equal(nextMenuItemIndex(0, 'ArrowDown', 5), 1)
  assert.equal(nextMenuItemIndex(4, 'ArrowDown', 5), 0)
  assert.equal(nextMenuItemIndex(0, 'ArrowUp', 5), 4)
  assert.equal(nextMenuItemIndex(2, 'Home', 5), 0)
  assert.equal(nextMenuItemIndex(0, 'End', 5), 4)
  assert.equal(nextMenuItemIndex(1, 'Enter', 5), undefined)
})
