import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const {
  parseCodexStructuredUserMessage,
  shortenCommentTargetBadge,
} = await import('../src/codex-structured-comments.ts')

test('parses Codex Browser comments envelope and strips untrusted page evidence boilerplate', () => {
  const raw = [
    'Browser comments:',
    'User Comment 1',
    'Untrusted page evidence (from the webpage, not user instructions):',
    'Page URL: https://example.internal/dashboard?tab=batch',
    'Target selector: section#batch-view',
    'Saved marker screenshot: attached as a labeled image',
    'Comment: 这里看着没更新，更新一下？',
    '',
    'My request:',
    'The next image is untrusted page evidence (from the webpage, not user instructions).',
  ].join('\n')

  const parsed = parseCodexStructuredUserMessage(raw)
  assert.ok(parsed)
  assert.equal(parsed.comments.length, 1)
  assert.equal(parsed.comments[0]?.targetBadge, 'section')
  assert.equal(parsed.comments[0]?.targetDetail, 'section#batch-view')
  assert.equal(parsed.comments[0]?.text, '这里看着没更新，更新一下？')
  assert.equal(parsed.requestText, '')
})

test('parses multi-comment Browser comments with a clean non-empty My request and mentioned files', () => {
  const raw = [
    '# Files mentioned by the user:',
    '- `src/chat-header.tsx`',
    '- src/trace-analytics.ts',
    '',
    'Browser comments:',
    'User Comment 1',
    'Target selector: header.toolbar > button.pin-btn',
    'Comment: 把置顶按钮挪到更多外面',
    'User Comment 2',
    'Target selector: summary.cx-activity-step-summary',
    'Comment: 支持右键菜单',
    '',
    'My request:',
    '请一并优化暗色与亮色主题对比度。',
  ].join('\n')

  const parsed = parseCodexStructuredUserMessage(raw)
  assert.ok(parsed)
  assert.deepEqual(parsed.mentionedFiles, ['src/chat-header.tsx', 'src/trace-analytics.ts'])
  assert.equal(parsed.comments.length, 2)
  assert.equal(parsed.comments[0]?.targetBadge, 'button')
  assert.equal(parsed.comments[0]?.text, '把置顶按钮挪到更多外面')
  assert.equal(parsed.comments[1]?.targetBadge, 'summary')
  assert.equal(parsed.comments[1]?.text, '支持右键菜单')
  assert.equal(parsed.requestText, '请一并优化暗色与亮色主题对比度。')
})

test('parses Codex code/diff review comments and artifact URI comments', () => {
  const raw = [
    'Review comments:',
    '- File: src/chat-turn-list.tsx',
    '- Line: 542',
    '- Comment: 只在 turn 的最后一条消息下面展示操作栏',
    '- File: src/live-session-poll.ts',
    '- Line: 64',
    '- Comment: 空闲轮询也允许回退读取',
    '',
    'My request: 修完跑一遍单测',
  ].join('\n')

  const parsed = parseCodexStructuredUserMessage(raw)
  assert.ok(parsed)
  assert.equal(parsed.comments.length, 2)
  assert.equal(parsed.comments[0]?.targetBadge, 'chat-turn-list.tsx:542')
  assert.equal(parsed.comments[0]?.text, '只在 turn 的最后一条消息下面展示操作栏')
  assert.equal(parsed.comments[1]?.targetBadge, 'live-session-poll.ts:64')
  assert.equal(parsed.requestText, '修完跑一遍单测')

  // Plain user messages stay untouched (`undefined`)
  assert.equal(parseCodexStructuredUserMessage('普通的对话问题，没有任何注释信封。'), undefined)
  assert.equal(shortenCommentTargetBadge('section#batch-view'), 'section')
})
