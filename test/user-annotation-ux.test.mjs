import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const { parseCodexStructuredUserMessage } = await import('../src/codex-structured-comments.ts')
const { shouldShowReceiptNotice } = await import('../src/chat-history-error.tsx')

test('parseCodexStructuredUserMessage parses real CordisX [用户批注] envelope without leaking UUIDs or metadata', () => {
  const raw = [
    '这俩个有 trace 吗？',
    '',
    '[用户批注]',
    '会话: openai/01a27e3d-b149-7541-a0b1-900ae81ebd30',
    '消息: 助手 (01a2a1f4-6f3f-79c0-8533-2f9b6f3ba5ae / msg_0a60bca7ba67348c016b2b827c1f9087d0a2b6e7129ea15dda ...始 Trace，需要区分流程遗漏和上报遗漏跟进中[...]跨会话导入 Plan 误报设计受阻将实现后的验收...)',
    '原文摘录:',
    '> Weave 修复范围变化后无法继续 缺少原始 Run 和用例编号 待核实 Simple 模式中断且未生成用例 已有会话 ID，尚未定位中断原因 待核实',
  ].join('\n')

  const parsed = parseCodexStructuredUserMessage(raw)
  assert.ok(parsed, 'expected structured annotation parse result')
  assert.equal(parsed.requestText, '这俩个有 trace 吗？')
  assert.equal(parsed.comments.length, 1)
  assert.equal(parsed.comments[0].targetBadge, '助手')
  assert.equal(
    parsed.comments[0].quotedExcerpt,
    'Weave 修复范围变化后无法继续 缺少原始 Run 和用例编号 待核实 Simple 模式中断且未生成用例 已有会话 ID，尚未定位中断原因 待核实',
  )
  assert.equal(parsed.comments[0].text, '这俩个有 trace 吗？')
  assert.doesNotMatch(parsed.requestText, /01a27e3d|msg_0a60|\[用户批注\]|会话:/u)
})

test('parseCodexStructuredUserMessage handles multi-annotation and English [User annotation] blocks', () => {
  const raw = [
    'Please check both items',
    '',
    '[User annotation]',
    'Session: openai/sess-1',
    'Message: Assistant (turn-1 / item-1)',
    'Excerpt:',
    '> First quoted line',
    '',
    'First comment body',
    '',
    '---',
    '',
    'Session: openai/sess-1',
    'Message: User (turn-2 / item-2)',
    'Excerpt:',
    '> Second quoted line',
    '',
    'Second comment body',
  ].join('\n')

  const parsed = parseCodexStructuredUserMessage(raw)
  assert.ok(parsed)
  assert.equal(parsed.requestText, 'Please check both items')
  assert.equal(parsed.comments.length, 2)
  assert.equal(parsed.comments[0].targetBadge, '助手')
  assert.equal(parsed.comments[0].quotedExcerpt, 'First quoted line')
  assert.equal(parsed.comments[0].text, 'First comment body')
  assert.equal(parsed.comments[1].targetBadge, '用户')
  assert.equal(parsed.comments[1].quotedExcerpt, 'Second quoted line')
  assert.equal(parsed.comments[1].text, 'Second comment body')

  // Plain bracket text without structured metadata stays untouched.
  assert.equal(parseCodexStructuredUserMessage('[用户批注] 普通文本消息'), undefined)
})

test('chat-history-error suppresses dispatching warning while active busy send is in flight', async () => {
  const source = await readFile(new URL('../src/chat-history-error.tsx', import.meta.url), 'utf8')
  assert.match(source, /const isActiveDispatching = receipt\?\.state === 'dispatching' && input\.busy === true/u)
  assert.match(source, /receipt: effectiveReceipt/u)
  // Crash/reload uncertain receipt (not busy) still surfaces recovery.
  assert.equal(
    shouldShowReceiptNotice(
      { id: 'r1', action: 'send', state: 'dispatching', draft: { text: 'hi', note: '' } },
      undefined,
    ),
    true,
  )
})

test('floating-selection-bar renders sender-style editor without quote header or cx-chat-input', async () => {
  const source = await readFile(new URL('../src/floating-selection-bar.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /cx-floating-annotation-quote/u)
  assert.doesNotMatch(source, /cx-floating-annotation-head/u)
  assert.doesNotMatch(source, /cx-chat-input/u)
  assert.match(source, /cx-floating-annotation-bar/u)
  assert.match(source, /cx-floating-annotation-submit/u)
})

test('use-chat-send clears annotations optimistically on dispatch start and restores only on non-uncertain failure', async () => {
  const source = await readFile(new URL('../src/use-chat-send.ts', import.meta.url), 'utf8')
  assert.match(source, /onDispatchStart:/u)
  assert.match(source, /messageAnnotations\.clearSentAnnotations\(annotationsSnapshot\)/u)
  assert.match(source, /messageAnnotations\.restoreAnnotations\(annotationsSnapshot\)/u)
  assert.match(source, /const isUncertain = errCode === 'receipt\.result-unknown'/u)
})
