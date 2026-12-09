import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { messages } = await import('../src/locales.ts')

// Mirrors CordisX Host `LOCAL_ID_PATTERN` in `packages/cli/src/renderer/validation.ts`.
const HOST_LOCALE_KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/

test('every exported locale message key conforms to CordisX Host LOCAL_ID_PATTERN', () => {
  const zh = messages(0)
  const en = messages(1)
  const zhKeys = Object.keys(zh)
  const enKeys = Object.keys(en)

  assert.ok(zhKeys.length > 0, 'locale catalog must not be empty')
  assert.deepEqual(zhKeys, enKeys, 'zh and en locale catalogs must expose identical keys')

  const invalid = zhKeys.filter(key => !HOST_LOCALE_KEY_PATTERN.test(key))
  assert.deepEqual(invalid, [], `invalid CordisX Host locale message keys: ${invalid.join(', ')}`)

  for (const key of zhKeys) {
    assert.equal(typeof zh[key], 'string', `zh value for ${key} must be a string`)
    assert.equal(typeof en[key], 'string', `en value for ${key} must be a string`)
  }
})
