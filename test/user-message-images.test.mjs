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

const { dedupeIntraTurnUserMessages, reconcileHostTurns } = await import('../src/turn-reconciliation.ts')
const { extractUserMessageImageDescriptors, isSafeUserImageSrc, resolveHostAttachmentPreview } = await import(
  '../src/user-message-images.tsx'
)

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const STAGED_ID = 'a826f66a-50ea-403f-90db-5471cdd146e2-image.png'

test('dedupeIntraTurnUserMessages and reconcileHostTurns collapse intra-turn duplicate user echoes', () => {
  const rawWithTag =
    `发我一下你的白名单 deviceid <image name=[Image #1] path="/Users/x/.cordisx/attachments/default/${STAGED_ID}"> </image>`
  const turn = {
    id: '01a2a1df-b5e4-7a83-a4a2-f4c8fed8be8e',
    state: 'completed',
    items: [
      {
        id: 'msg-100',
        kind: 'user-message',
        text: rawWithTag,
        imageAttachments: [
          {
            id: `rollout:100:0`,
            rolloutImage: { sessionId: '01a27e3d-b149-7541-a0b1-900ae81ebd30', lineOffset: 100, imageIndex: 0 },
          },
        ],
      },
      {
        id: '01a2a1df-b735-7ce1-987b-b3d13483aa47',
        kind: 'user-message',
        text: '发我一下你的白名单 deviceid',
        attachmentSummary: { images: 1 },
        inputAssociation: {
          contract: 'cordisx.platform-history-input-association/v1',
          schemaVersion: 1,
          inputId: 'client-1',
        },
        imageAttachments: [
          {
            id: `staged:default/${STAGED_ID}`,
            stagedId: STAGED_ID,
            stagedProfileId: 'default',
            alt: 'image.png',
          },
        ],
      },
      {
        id: 'a1',
        kind: 'assistant-message',
        text: '722853218224871',
      },
    ],
  }

  const deduped = dedupeIntraTurnUserMessages(turn)
  const users = deduped.items.filter(item => item.kind === 'user-message')
  assert.equal(users.length, 1)
  assert.equal(users[0].id, '01a2a1df-b735-7ce1-987b-b3d13483aa47')
  assert.equal(users[0].text, '发我一下你的白名单 deviceid')
  assert.deepEqual(users[0].attachmentSummary, { images: 1 })
  assert.equal(users[0].inputAssociation?.inputId, 'client-1')
  assert.deepEqual(users[0].imageAttachments, [{
    id: 'rollout:100:0',
    stagedId: STAGED_ID,
    stagedProfileId: 'default',
    alt: 'image.png',
    rolloutImage: { sessionId: '01a27e3d-b149-7541-a0b1-900ae81ebd30', lineOffset: 100, imageIndex: 0 },
  }])

  // Works even when turns.length === 1.
  const reconciled = reconcileHostTurns([turn])
  assert.equal(reconciled.length, 1)
  assert.equal(reconciled[0].items.filter(item => item.kind === 'user-message').length, 1)
})

test('extractUserMessageImageDescriptors accepts safe imageAttachments and data URLs, rejects unsafe schemes', () => {
  const item = {
    id: 'u1',
    kind: 'user-message',
    imageAttachments: [
      { id: 'img-1', stagedId: STAGED_ID, stagedProfileId: 'default', alt: 'screen.png' },
      { id: 'img-bad', dataUrl: 'https://evil.example/tracker.png', alt: 'evil' },
    ],
  }
  const descriptors = extractUserMessageImageDescriptors(item, [
    { id: 'inline-1', dataUrl: TINY_PNG_DATA_URL, alt: 'inline.png' },
  ])
  assert.equal(descriptors.length, 2)
  assert.deepEqual(descriptors[0], {
    id: 'img-1',
    alt: 'screen.png',
    bridgeRequest: { stagedId: STAGED_ID, stagedProfileId: 'default' },
  })
  assert.deepEqual(descriptors[1], {
    id: 'inline-1',
    alt: 'inline.png',
    directSrc: TINY_PNG_DATA_URL,
  })
  assert.equal(isSafeUserImageSrc('blob:http://127.0.0.1:51971/abc'), true)
  assert.equal(isSafeUserImageSrc(TINY_PNG_DATA_URL), true)
  assert.equal(isSafeUserImageSrc('javascript:alert(1)'), false)
  assert.equal(isSafeUserImageSrc('file:///etc/passwd'), false)
  assert.equal(isSafeUserImageSrc('https://evil.example/x.png'), false)
})

test('resolveHostAttachmentPreview resolves and caches via __cordisxPlatformAttachmentPreviewV1', async () => {
  const prev = globalThis.__cordisxPlatformAttachmentPreviewV1
  let calls = 0
  globalThis.__cordisxPlatformAttachmentPreviewV1 = async () => {
    calls += 1
    return { ok: true, objectUrl: 'blob:http://127.0.0.1:51971/preview-1', mediaType: 'image/png' }
  }
  try {
    const first = await resolveHostAttachmentPreview({ stagedId: 'cache-test.png', stagedProfileId: 'default' })
    const second = await resolveHostAttachmentPreview({ stagedId: 'cache-test.png', stagedProfileId: 'default' })
    assert.equal(first, 'blob:http://127.0.0.1:51971/preview-1')
    assert.equal(second, 'blob:http://127.0.0.1:51971/preview-1')
    assert.equal(calls, 1)
  } finally {
    if (prev === undefined) delete globalThis.__cordisxPlatformAttachmentPreviewV1
    else globalThis.__cordisxPlatformAttachmentPreviewV1 = prev
  }
})

test('chat-turn-item renders UserMessageImages above selectable text bubble without below-bubble pill', async () => {
  const source = await readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8')
  const imgIdx = source.indexOf('<UserMessageImages')
  const textIdx = source.indexOf("className='cx-message-selectable'")
  assert.ok(imgIdx > 0, 'UserMessageImages should be rendered in chat-turn-item.tsx')
  assert.ok(textIdx > imgIdx, 'UserMessageImages must appear ABOVE the message text bubble')
  assert.doesNotMatch(source, /cx-user-attachment-summary/u)

  const optimistic = await readFile(new URL('../src/optimistic-create.tsx', import.meta.url), 'utf8')
  const optImgIdx = optimistic.indexOf('cx-user-attachment-summary')
  const optTextIdx = optimistic.indexOf("className='cx-message-selectable'")
  assert.ok(optImgIdx > 0 && optTextIdx > optImgIdx, 'optimistic attachment summary must appear ABOVE bubble')
})

test('user-message-images and structured comment thumbnails delegate full-screen viewing to HostResourceViewer', async () => {
  const imagesSrc = await readFile(new URL('../src/user-message-images.tsx', import.meta.url), 'utf8')
  assert.match(imagesSrc, /<HostResourceViewer\b/u)
  assert.match(imagesSrc, /activeIndex=\{viewerIndex \?\? 0\}/u)
  assert.doesNotMatch(imagesSrc, /cx-user-image-lightbox/u)

  const commentsSrc = await readFile(new URL('../src/codex-structured-comments-ui.tsx', import.meta.url), 'utf8')
  assert.match(commentsSrc, /<HostResourceViewer\b/u)
  assert.match(commentsSrc, /activeIndex=\{viewerIndex \?\? 0\}/u)

  const wrapperSrc = await readFile(new URL('../src/host-resource-viewer.tsx', import.meta.url), 'utf8')
  assert.match(wrapperSrc, /Reflect\.get\(cordisxUi, RESOURCE_VIEWER_KEY\)/u)
  assert.match(wrapperSrc, /<OverlayPortal>/u)
})
