import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')

function extractRelativeImports(source) {
  const specs = []
  for (const match of source.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'"]*?from\s+)?['"](\.[^'"]+)['"]/gu)) {
    specs.push(match[1])
  }
  for (const match of source.matchAll(/^\s*import\s+['"](\.[^'"]+)['"]/gmu)) {
    specs.push(match[1])
  }
  for (const match of source.matchAll(/@import\s+['"](\.[^'"]+)['"]/gu)) {
    specs.push(match[1])
  }
  return specs
}

function resolveRelative(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec)
  const candidates = [
    base,
    base.replace(/\.js$/u, '.ts'),
    base.replace(/\.js$/u, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.css`,
  ]
  return candidates.find(candidate => existsSync(candidate))
}

async function collectStaticCssGraph(entryFiles) {
  const visited = new Set()
  const cssFiles = new Set()
  const stack = entryFiles.map(file => path.join(SRC, file))
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current || visited.has(current)) continue
    visited.add(current)
    if (current.endsWith('.css')) cssFiles.add(path.relative(SRC, current))
    const text = await readFile(current, 'utf8')
    for (const spec of extractRelativeImports(text)) {
      const resolved = resolveRelative(current, spec)
      if (resolved) stack.push(resolved)
    }
  }
  return cssFiles
}

function extractDefinedClasses(cssText) {
  const classes = new Set()
  for (const match of cssText.matchAll(/\.(cx-[a-zA-Z0-9_-]+)/gu)) {
    classes.add(match[1])
  }
  return classes
}

function extractUsedClasses(tsxText) {
  const classes = new Set()
  for (const match of tsxText.matchAll(/className\s*=\s*(?:['"]([^'"]+)['"]|\{[^}]+\})/gu)) {
    const raw = match[1] ?? match[0]
    for (const cls of raw.matchAll(/\bcx-[a-zA-Z0-9_-]+\b/gu)) {
      classes.add(cls[0])
    }
  }
  return classes
}

test('base .cx-chat-stage rule lives in eager workspace-layout.css, not lazy message-history.css', async () => {
  const [conversationCss, layoutCss, historyCss] = await Promise.all([
    readFile(path.join(SRC, 'conversation.css'), 'utf8'),
    readFile(path.join(SRC, 'workspace-layout.css'), 'utf8'),
    readFile(path.join(SRC, 'message-history.css'), 'utf8'),
  ])

  assert.match(conversationCss, /^\s*@import\s+["']\.\/workspace-layout\.css["'];/u)
  const stageBlock = layoutCss.match(/\.cx-chat-stage\s*\{([^}]*)\}/u)
  assert.ok(stageBlock, 'src/workspace-layout.css must define base .cx-chat-stage rule')
  assert.match(stageBlock[1], /position\s*:\s*relative\b/u)
  assert.match(stageBlock[1], /display\s*:\s*flex\b/u)
  assert.match(stageBlock[1], /flex\s*:\s*1\b/u)
  assert.match(stageBlock[1], /min-height\s*:\s*0\b/u)
  assert.match(stageBlock[1], /min-width\s*:\s*0\b/u)
  assert.match(stageBlock[1], /overflow\s*:\s*hidden\b/u)

  assert.equal(
    /\.cx-chat-stage\s*\{/u.test(historyCss),
    false,
    'base .cx-chat-stage rule must not remain duplicated in lazy src/message-history.css',
  )
})

test('header dock indicator lives in eager chat-header.css, not lazy conversation-pane-dock.css', async () => {
  const [headerCss, dockCss] = await Promise.all([
    readFile(path.join(SRC, 'chat-header.css'), 'utf8'),
    readFile(path.join(SRC, 'conversation-pane-dock.css'), 'utf8'),
  ])

  assert.match(headerCss, /\.cx-header-dock-indicator\s*\{/u)
  assert.equal(
    /\.cx-header-dock-indicator\s*\{/u.test(dockCss),
    false,
    '.cx-header-dock-indicator must not remain duplicated in lazy src/conversation-pane-dock.css',
  )
})

test('all styled classes used by optimistic-create.tsx and overview-create-pane.tsx exist in eager CSS', async () => {
  const eagerCssFiles = await collectStaticCssGraph(['overview-page.tsx', 'overview-create-pane.tsx'])
  const allCssFiles = (await readdir(SRC)).filter(name => name.endsWith('.css'))
  const lazyCssFiles = allCssFiles.filter(name => !eagerCssFiles.has(name))

  const eagerClasses = new Set()
  for (const name of eagerCssFiles) {
    const text = await readFile(path.join(SRC, name), 'utf8')
    for (const cls of extractDefinedClasses(text)) eagerClasses.add(cls)
  }

  const lazyClasses = new Map()
  for (const name of lazyCssFiles) {
    const text = await readFile(path.join(SRC, name), 'utf8')
    for (const cls of extractDefinedClasses(text)) {
      if (!lazyClasses.has(cls)) lazyClasses.set(cls, [])
      lazyClasses.get(cls).push(name)
    }
  }

  const coreClasses = [
    'cx-chat-pane',
    'cx-chat-top',
    'cx-pane-header',
    'cx-chat-stage',
    'cx-chat-log',
    'cx-log-inner',
    'cx-turn',
    'cx-chat-message',
    'cx-message-selectable',
    'cx-user-attachment-summary',
    'cx-attachment-summary-icon',
    'cx-composer-dock',
    'cx-composer-inner',
    'cx-composer-stack',
    'cx-composer-box',
    'cx-header-dock-indicator',
  ]
  for (const cls of coreClasses) {
    assert.ok(eagerClasses.has(cls), `core class .${cls} must be defined in eagerly loaded CSS`)
  }

  for (const file of ['optimistic-create.tsx', 'overview-create-pane.tsx']) {
    const tsx = await readFile(path.join(SRC, file), 'utf8')
    const missingFromEagerOnlyInLazy = []
    for (const cls of [...extractUsedClasses(tsx)].sort()) {
      if (!eagerClasses.has(cls) && lazyClasses.has(cls)) {
        missingFromEagerOnlyInLazy.push(`.${cls} (only in ${lazyClasses.get(cls).join(', ')})`)
      }
    }
    assert.deepEqual(
      missingFromEagerOnlyInLazy,
      [],
      `${file} must not rely on classes defined only in lazy stylesheets`,
    )
  }
})
