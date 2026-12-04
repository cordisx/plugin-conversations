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
  for (const cap of manifest.capabilities.slice(2)) assert.deepEqual(cap.scope, { runtime: 'exact-request' })
  assert.ok(inject.includes('platform') && inject.includes('documents'))
  assert.equal(typeof apply, 'function')
})

test('packed runtime manifest matches the registered entry and its distribution digest', async () => {
  const raw = await readFile(new URL('../runtime-manifest.json', import.meta.url))
  const descriptor = JSON.parse(await readFile(new URL('../cordisx-package.json', import.meta.url), 'utf8'))
  assert.equal(descriptor.canonicalSource, 'https://github.com/cordisx/plugin-conversations')
  assert.deepEqual(JSON.parse(raw), manifest)
  assert.equal(descriptor.runtimeManifest.digest, 'sha256:' + createHash('sha256').update(raw).digest('hex'))
})
