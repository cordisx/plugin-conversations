import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { diagnostic, messages } = await import('../src/locales.ts')

const makeTranslator = language => {
  const dict = messages(language)
  return key => dict[key]
}

test('separates transient adapter-unavailable copy from write-blocked adapter-read-only copy (ZH & EN)', () => {
  const zh = makeTranslator(0)
  const en = makeTranslator(1)

  const zhUnavailable = diagnostic(Error('adapter-unavailable'), zh)
  const zhReadOnly = diagnostic(Error('adapter-read-only'), zh)
  assert.equal(zhUnavailable, '当前运行时连接暂时不可用或正忙，请稍后重试。')
  assert.doesNotMatch(zhUnavailable, /写入操作/u)
  assert.match(zhReadOnly, /暂不可执行此写入操作/u)
  assert.notEqual(zhUnavailable, zhReadOnly)

  const enUnavailable = diagnostic(Error('adapter-unavailable'), en)
  const enReadOnly = diagnostic(Error('adapter-read-only'), en)
  assert.equal(enUnavailable, 'Runtime connection is temporarily busy or unavailable. Please try again.')
  assert.doesNotMatch(enUnavailable, /write action/iu)
  assert.match(enReadOnly, /cannot perform this write action right now/iu)
  assert.notEqual(enUnavailable, enReadOnly)
})
