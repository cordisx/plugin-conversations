import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const ARTIFACT_URL = new URL('../dist/runtime/artifact.json', import.meta.url)

async function loadL0StylesAndModules() {
  const artifact = JSON.parse(await readFile(ARTIFACT_URL, 'utf8'))
  const fileByPath = new Map(artifact.files.map(f => [f.path, f]))
  const overviewJs = artifact.files.find(
    f => f.kind === 'module' && f.path.startsWith('./chunks/overview-page-') && f.path.endsWith('.js'),
  )
  assert.ok(overviewJs, 'overview-page L0 JS chunk must exist in dist/runtime/artifact.json')

  const l0Modules = new Set()
  const l0Styles = new Set(artifact.initialStyles ?? [])
  const stack = [overviewJs.path]
  while (stack.length > 0) {
    const cur = stack.pop()
    if (!cur || l0Modules.has(cur)) continue
    l0Modules.add(cur)
    const entry = fileByPath.get(cur)
    if (!entry) continue
    for (const stylePath of entry.styles ?? []) l0Styles.add(stylePath)
    for (const dep of entry.imports ?? []) stack.push(dep)
  }

  const readRuntime = relPath =>
    readFile(new URL(`../dist/runtime/${relPath.replace(/^\.\//u, '')}`, import.meta.url), 'utf8')

  const l0CssText = (await Promise.all([...l0Styles].map(readRuntime))).join('\n')
  const allCssFiles = artifact.files.filter(f => f.kind === 'stylesheet')
  const allDefinedClasses = new Set()
  for (const cssFile of allCssFiles) {
    const css = await readRuntime(cssFile.path)
    for (const match of css.matchAll(/\.(cx-[a-zA-Z0-9_-]+)/gu)) {
      allDefinedClasses.add(match[1])
    }
  }

  return { artifact, l0Modules, l0Styles, l0CssText, allDefinedClasses, readRuntime }
}

function extractRuleBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const re = new RegExp(`(?:^|[},\\s])${escaped}\\s*\\{([^}]*)\\}`, 'gu')
  const declarations = []
  for (const match of css.matchAll(re)) {
    declarations.push(match[1])
  }
  return declarations.join(';')
}

test('L0 overview-page stylesheet defines every cx-* class used by L0 modules before chat-pane loads', async () => {
  const { l0Modules, l0CssText, allDefinedClasses, readRuntime } = await loadL0StylesAndModules()
  const l0DefinedClasses = new Set(
    [...l0CssText.matchAll(/\.(cx-[a-zA-Z0-9_-]+)/gu)].map(match => match[1]),
  )

  const missingInL0 = new Set()
  for (const modPath of l0Modules) {
    const js = await readRuntime(modPath)
    for (const match of js.matchAll(/\b(cx-[a-zA-Z0-9_-]+)\b/gu)) {
      const cls = match[1]
      if (!l0DefinedClasses.has(cls) && allDefinedClasses.has(cls)) {
        missingInL0.add(cls)
      }
    }
  }

  assert.deepEqual(
    [...missingInL0].sort(),
    [],
    `L0 overview-page modules reference classes only defined in lazy L1/L2 CSS: ${[...missingInL0].join(', ')}`,
  )
})

test('L0 built CSS resets native UA button styling on portaled sidebar-more-menu and card-menu items', async () => {
  const { l0CssText } = await loadL0StylesAndModules()

  for (const selector of ['.cx-composer-menu-item', '.cx-card-menu-item']) {
    const block = extractRuleBlock(l0CssText, selector)
    assert.ok(block.length > 0, `L0 CSS must include rule for ${selector}`)
    assert.match(block, /appearance:\s*none/u, `${selector} must disable native button appearance`)
    assert.match(block, /border:\s*0\b/u, `${selector} must reset native button border`)
    assert.match(block, /background:\s*(?:transparent|0 0|none)\b/u, `${selector} must reset native button background`)
    assert.match(block, /text-align:\s*(?:start|left)\b/u, `${selector} must align menu item text to start`)
  }

  // Shared icon/check primitives used in L0 sidebar cards and More menu must be in L0 CSS.
  assert.ok(extractRuleBlock(l0CssText, '.cx-brand-icon').length > 0, 'L0 CSS must include .cx-brand-icon')
  assert.ok(extractRuleBlock(l0CssText, '.cx-option-check').length > 0, 'L0 CSS must include .cx-option-check')
  assert.match(l0CssText, /\.cx-overlay-portal\b/u, 'L0 CSS must include defensive .cx-overlay-portal menuitem reset')
})

test('OverlayPortal forwards both --cx-* tokens and theme data attributes for light/dark parity', async () => {
  const source = await readFile(new URL('../src/overlay-portal.tsx', import.meta.url), 'utf8')
  for (const attr of ['data-theme', 'data-color-theme', 'data-color-scheme', 'data-cordisx-app-theme']) {
    assert.match(source, new RegExp(attr, 'u'), `OverlayPortal must sync ${attr}`)
  }
  assert.match(
    source,
    /themeSnapshot\.attrs/u,
    'OverlayPortal must spread synced theme data attributes onto portal root',
  )
  assert.match(
    source,
    /themeSnapshot\.style/u,
    'OverlayPortal must apply synced CSS custom properties onto portal root',
  )
})
