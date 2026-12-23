import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js')
      && context.parentURL?.includes('/src/')
    ) {
      for (const ext of ['.ts', '.tsx']) {
        const candidate = specifier.slice(0, -3) + ext
        try {
          return nextResolve(candidate, context)
        } catch { /* try next */ }
      }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default ""' }
    }
    if ((url.endsWith('.ts') || url.endsWith('.tsx')) && url.includes('/src/')) {
      const source = readFileSync(new URL(url), 'utf8')
      const { outputText } = ts.transpileModule(source, {
        fileName: new URL(url).pathname,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      })
      return { format: 'module', shortCircuit: true, source: outputText }
    }
    return nextLoad(url, context)
  },
})

const { stripInlineCodexImageTags, parseCodexStructuredUserMessage } = await import(
  '../src/codex-structured-comments.ts'
)
const { normalizeTurnPromptText, reconcileHostTurns } = await import('../src/turn-reconciliation.ts')
const { extractHistoricalDraftCandidate } = await import('../src/edit-as-draft.ts')
const { buildSessionTimeline } = await import('../src/message-interactions.ts')

test('stripInlineCodexImageTags strips closed and unclosed Codex image tags cleanly', () => {
  const closed =
    '发我一下你的白名单 deviceid <image name=[Image #1] path="/Users/bytedance/.cordisx/attachments/default/a826f66a-50ea-403f-90db-5471cdd146e2-image.png"> </image>'
  assert.deepEqual(stripInlineCodexImageTags(closed), {
    text: '发我一下你的白名单 deviceid',
    imageCount: 1,
  })

  const unclosed =
    '发我一下你的白名单 deviceid <image name=[Image #1] path="/Users/bytedance/.cordisx/attachments/default/a826f66a-50ea-403f-90db-5471cdd146e2-image.png">'
  assert.deepEqual(stripInlineCodexImageTags(unclosed), {
    text: '发我一下你的白名单 deviceid',
    imageCount: 1,
  })

  const imageOnly = '<image name=[Image #1] path="/tmp/a.png"> </image>'
  assert.deepEqual(stripInlineCodexImageTags(imageOnly), {
    text: '',
    imageCount: 1,
  })

  const betweenText = '前半段 <image name=[Image #1] path="/tmp/a.png"> </image> 后半段'
  assert.deepEqual(stripInlineCodexImageTags(betweenText), {
    text: '前半段 后半段',
    imageCount: 1,
  })
})

test('stripInlineCodexImageTags preserves code spans and fenced code blocks verbatim', () => {
  const inlineCode = '示例 `<image name=[Image #1] path="/tmp/a.png"></image>` 保留'
  assert.deepEqual(stripInlineCodexImageTags(inlineCode), {
    text: inlineCode,
    imageCount: 0,
  })

  const fenced = '```html\n<image name=[Image #1] path="/tmp/a.png"> </image>\n```'
  assert.deepEqual(stripInlineCodexImageTags(fenced), {
    text: fenced,
    imageCount: 0,
  })

  const unclosedInProse = '看 <image name=[Image #1] path="/tmp/a.png"> 这里保留 </image>'
  assert.deepEqual(stripInlineCodexImageTags(unclosedInProse), {
    text: '看 这里保留 </image>',
    imageCount: 1,
  })
})

test('normalizeTurnPromptText and reconcileHostTurns collapse echoed user turn with inline image tag', () => {
  const rawWithTag =
    '发我一下你的白名单 deviceid <image name=[Image #1] path="/Users/bytedance/.cordisx/attachments/default/a826f66a-50ea-403f-90db-5471cdd146e2-image.png"> </image>'
  const plain = '发我一下你的白名单 deviceid'

  assert.equal(normalizeTurnPromptText(rawWithTag), plain)
  assert.equal(normalizeTurnPromptText(plain), plain)

  const turns = [
    {
      id: 'turn-stub',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: rawWithTag },
      ],
    },
    {
      id: '01a2a1df-b5e4-7a83-a4a2-f4c8fed8be8e',
      state: 'completed',
      items: [
        { id: 'u2', kind: 'user-message', text: plain, attachmentSummary: { images: 1 } },
        { id: 'a1', kind: 'assistant-message', text: '`722853218224871`' },
      ],
    },
  ]
  const reconciled = reconcileHostTurns(turns)
  assert.equal(reconciled.length, 1)
  assert.equal(reconciled[0].id, '01a2a1df-b5e4-7a83-a4a2-f4c8fed8be8e')
})

test('edit-as-draft, timeline, and structured parser strip inline image tags and report imageCount', () => {
  const rawWithTag =
    '发我一下你的白名单 deviceid <image name=[Image #1] path="/Users/bytedance/.cordisx/attachments/default/a826f66a-50ea-403f-90db-5471cdd146e2-image.png"> </image>'
  const chat = {
    ref: { providerId: 'openai', remoteSessionId: 's1' },
    turns: [
      {
        id: 't1',
        state: 'completed',
        items: [
          { id: 'u1', kind: 'user-message', text: rawWithTag },
          { id: 'a1', kind: 'assistant-message', text: '722853218224871' },
        ],
      },
    ],
  }

  const candidate = extractHistoricalDraftCandidate({
    chat,
    turn: chat.turns[0],
    item: chat.turns[0].items[0],
  })
  assert.equal(candidate?.text, '发我一下你的白名单 deviceid')
  assert.equal(candidate?.omittedImageCount, 1)

  const timeline = buildSessionTimeline(chat)
  assert.equal(timeline.length, 1)
  assert.equal(timeline[0].snippet, '发我一下你的白名单 deviceid')
  assert.equal(timeline[0].imageCount, 1)

  const structured = parseCodexStructuredUserMessage(
    `# Files mentioned by the user:\n- foo.ts\n\n${rawWithTag}`,
  )
  assert.equal(structured?.requestText, '发我一下你的白名单 deviceid')
})
