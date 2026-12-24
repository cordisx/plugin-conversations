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
  assert.ok(pages.some(page => page.id === 'conversations-settings' && page.contentInset === 'standard'))
  assert.ok(
    routes.some(route =>
      route.id === 'conversations-settings'
      && route.outlet === 'manager.content'
      && route.path === '/manager/extensions/conversations/settings'
    ),
  )
  assert.ok(
    slots.some(({ options, item }) =>
      options.name === 'manager.settings.navigation-items'
      && options.group === 'after-settings'
      && item.route.id === 'conversations-settings'
      && item.placement === 'settings'
      && item.settingsGroup === 'interface'
    ),
  )
  assert.ok(routes.some(route => route.id === 'chat' && route.outlet === 'main'))

  // Intermediate Hosts (<= 1.2.0) accept `placement: 'settings'` but require `CordisXLocalizedText` on `settingsGroup`.
  const localizedGroupHostSlots = []
  assert.doesNotThrow(() => {
    apply({
      i18n: { define() {} },
      pages: { register() {} },
      routes: { register() {} },
      slots: {
        register(options, item) {
          if (
            options.name === 'manager.settings.navigation-items'
            && typeof item.settingsGroup === 'string'
          ) {
            throw new Error('manager settings navigation item settingsGroup must be localized text')
          }
          localizedGroupHostSlots.push({ options, item })
        },
      },
    })
  })
  assert.ok(
    localizedGroupHostSlots.some(({ options, item }) =>
      options.name === 'manager.settings.navigation-items'
      && item.route.id === 'conversations-settings'
      && item.placement === 'settings'
      && item.settingsGroup?.key === 'settings.nav.group'
      && item.settingsGroup?.fallback === 'Interface'
    ),
  )

  // Older Hosts strictly reject unknown `placement` / `settingsGroup` keys on `manager.settings.navigation-items`.
  const legacyHostSlots = []
  assert.doesNotThrow(() => {
    apply({
      i18n: { define() {} },
      pages: { register() {} },
      routes: { register() {} },
      slots: {
        register(options, item) {
          if (
            options.name === 'manager.settings.navigation-items'
            && ('placement' in item || 'settingsGroup' in item)
          ) {
            throw new Error('manager settings navigation item has unknown key placement')
          }
          legacyHostSlots.push({ options, item })
        },
      },
    })
  })
  assert.ok(
    legacyHostSlots.some(({ options, item }) =>
      options.name === 'manager.settings.navigation-items' && item.route.id === 'web-chat'
    ),
  )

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
      id: 'focus-view',
      label: { key: 'focus.view.tooltip', fallback: 'Focus view: running, pinned, and active within 3 days' },
      icon: 'host:fit',
      command: { id: 'toggle-focus-view' },
    },
    {
      id: 'more',
      label: { key: 'more.actions', fallback: 'More actions' },
      icon: 'host:more',
      command: { id: 'toggle-more-menu' },
    },
  ])
  const modernSettings = modernPages.find(page => page.id === 'conversations-settings')
  assert.ok(modernSettings)
  assert.deepEqual(modernSettings.headerActions, [
    {
      id: 'reset-platform-defaults',
      label: { key: 'settings.layered.reset.platform', fallback: 'Reset to platform default' },
      tooltip: {
        key: 'settings.layered.reset.platform.tooltip',
        fallback: 'Personal overrides active — click to reset to platform default',
      },
      icon: 'host:refresh',
      presentation: 'text',
      command: { id: 'reset-settings-platform-defaults' },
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
        if (
          definition.headerActions?.some(action => action.icon === 'host:search' || action.presentation === 'text')
        ) {
          throw new Error('unsupported header action on legacy Host')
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
  const downgradedSettings = legacyTokenPages.find(page => page.id === 'conversations-settings')
  assert.ok(downgradedSettings)
  assert.equal(downgradedSettings.headerActions, undefined)
})

test('packed runtime manifest matches the registered entry and its distribution digest', async () => {
  const raw = await readFile(new URL('../runtime-manifest.json', import.meta.url))
  const descriptor = JSON.parse(await readFile(new URL('../cordisx-package.json', import.meta.url), 'utf8'))
  assert.equal(descriptor.canonicalSource, 'https://github.com/cordisx/plugin-conversations')
  assert.deepEqual(JSON.parse(raw), manifest)
  assert.equal(descriptor.runtimeManifest.digest, 'sha256:' + createHash('sha256').update(raw).digest('hex'))
})
