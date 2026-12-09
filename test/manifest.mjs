import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const component = () => null
const noop = () => undefined
const React = new Proxy({ Fragment: Symbol('Fragment'), Suspense: component, lazy: () => component }, {
  get(target, property) {
    return Reflect.get(target, property) ?? noop
  },
})
globalThis.__cordisxSharedReactRuntime = {
  React,
  defineReactPage: page => page,
  jsxRuntime: { Fragment: React.Fragment, jsx: component, jsxs: component },
  jsxDevRuntime: { Fragment: React.Fragment, jsxDEV: component },
  ui: new Proxy({}, { get: () => component }),
}

const { apply, inject, manifest } = await import('../dist/runtime/module.js')

test('requests exact scope for every content or mutation operation', () => {
  assert.equal(manifest.id, 'conversations')
  assert.equal(manifest.schemaVersion, 13)
  for (const name of ['tasks.content.read', 'tasks.create', 'tasks.control', 'turns.submit', 'turns.control']) {
    assert.deepEqual(manifest.capabilities.find(cap => cap.name === name)?.scope, { runtime: 'exact-request' })
  }
  assert.deepEqual(manifest.capabilities.find(cap => cap.name === 'ui.extension-points.render')?.scope, {
    extensionPoints: ['manager.settings.navigation-items', 'manager.content'],
  })
  assert.ok(inject.includes('platform') && inject.includes('documents') && inject.includes('commands'))
  assert.equal(typeof apply, 'function')
})

test('registers a Manager destination alongside the native chat route with serializable headerActions and legacy fallback', () => {
  const pages = [], routes = [], slots = []
  apply({
    i18n: { define() {} },
    pages: {
      register(definition) {
        pages.push(definition)
      },
    },
    routes: {
      register(definition) {
        routes.push(definition)
      },
    },
    slots: {
      register(options, item) {
        slots.push({ options, item })
      },
    },
  })
  const fallbackWebChat = pages.find(page => page.id === 'web-chat')
  assert.ok(fallbackWebChat)
  assert.equal(fallbackWebChat.headerActions, undefined)
  assert.ok(routes.some(route => route.id === 'web-chat' && route.outlet === 'manager.content'))
  assert.ok(
    slots.some(({ options, item }) =>
      options.name === 'manager.settings.navigation-items' && item.route.id === 'web-chat'
    ),
  )
  assert.ok(routes.some(route => route.id === 'chat' && route.outlet === 'main'))

  const modernPages = []
  const registeredCommands = []
  let disposeHook
  apply({
    i18n: { define() {} },
    commands: {
      register(metadata, handler) {
        registeredCommands.push({ metadata, handler })
        return () => {}
      },
    },
    effect(setup) {
      disposeHook = setup()
    },
    pages: {
      register(definition) {
        modernPages.push(definition)
      },
    },
    routes: { register() {} },
    slots: { register() {} },
  })
  const modernWebChat = modernPages.find(page => page.id === 'web-chat')
  assert.ok(modernWebChat)
  assert.deepEqual(modernWebChat.headerActions, [
    {
      id: 'search',
      label: { key: 'search', fallback: 'Search chats' },
      icon: 'host:search',
      command: { id: 'toggle-search' },
    },
    {
      id: 'more',
      label: { key: 'more.actions', fallback: 'More actions' },
      icon: 'host:more',
      command: { id: 'toggle-more-menu' },
    },
  ])
  assert.equal(typeof disposeHook, 'function')
  assert.equal(registeredCommands.length, 0)
  disposeHook()

  const legacyTokenPages = []
  apply({
    i18n: { define() {} },
    commands: {
      register() {
        return () => {}
      },
    },
    pages: {
      register(definition) {
        if (definition.headerActions?.some(action => action.icon === 'host:search')) {
          throw new Error('unknown host icon token host:search')
        }
        legacyTokenPages.push(definition)
      },
    },
    routes: { register() {} },
    slots: { register() {} },
  })
  const downgradedWebChat = legacyTokenPages.find(page => page.id === 'web-chat')
  assert.ok(downgradedWebChat)
  assert.equal(downgradedWebChat.headerActions, undefined)
})

test('packed runtime manifest matches the registered entry and its distribution digest', async () => {
  const raw = await readFile(new URL('../runtime-manifest.json', import.meta.url))
  const descriptor = JSON.parse(await readFile(new URL('../cordisx-package.json', import.meta.url), 'utf8'))
  assert.equal(descriptor.canonicalSource, 'https://github.com/cordisx/plugin-conversations')
  assert.deepEqual(JSON.parse(raw), manifest)
  assert.equal(descriptor.runtimeManifest.digest, 'sha256:' + createHash('sha256').update(raw).digest('hex'))
})
