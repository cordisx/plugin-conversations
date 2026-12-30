import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

const loaderSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'cordisx/react') return { url: 'data:text/javascript,' + encodeURIComponent('export * from "react";'), shortCircuit: true }
  if (specifier === 'cordisx/contracts') return { url: 'data:text/javascript,' + encodeURIComponent('export {}'), shortCircuit: true }
  if (specifier.endsWith('.css')) return { url: 'data:text/javascript,', shortCircuit: true }
  if (specifier.endsWith('.js') && context.parentURL?.startsWith('file:')) {
    const target = new URL(specifier.replace(/\\.js$/, '.ts'), context.parentURL)
    try { return await nextResolve(target.href, context) } catch {}
    const tsx = new URL(specifier.replace(/\\.js$/, '.tsx'), context.parentURL)
    try { return await nextResolve(tsx.href, context) } catch {}
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(loaderSource)}`)

const { rebaseStreamOverlayOntoChat } = await import('../src/live-session-stream-reducer.ts')
const {
  addOptimisticSend,
  createOptimisticSendEntry,
  getOptimisticSends,
  isOptimisticSendCoveredByDisplayedChat,
  reconcileOptimisticSendsForSession,
  resetOptimisticSendsStore,
} = await import('../src/optimistic-sends-store.ts')

const REF = { providerId: 'openai', remoteSessionId: 'sess-steer-echo-1' }

function makeProjection(turns, ref = REF) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: 'host-1',
    model: { providerId: ref.providerId, modelId: 'gpt-5.3-codex' },
    cwd: '/repo',
    state: 'active',
    turns,
  }
}

test('rebaseStreamOverlayOntoChat preserves steered user-message, tools, and longer streaming reply ahead of lagging read()', () => {
  const overlay = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First prompt' },
        { id: 'a1', kind: 'assistant-message', text: 'Working on it.' },
        { id: 't1', kind: 'tool', text: 'search_files' },
        { id: 't2', kind: 'tool', text: 'read_file' },
        { id: 'u2', kind: 'user-message', text: '不是优化过了吗？' },
        { id: 'a2', kind: 'assistant-message', text: '优化过了。我上次把已合入的改动和还没验证的效果混在了一起。' },
      ],
    },
  ])

  const laggingRead = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First prompt' },
        { id: 'a1', kind: 'assistant-message', text: 'Working on it.' },
        { id: 't1', kind: 'tool', text: 'search_files' },
        { id: 'a2', kind: 'assistant-message', text: '优化过了。' },
      ],
    },
  ])

  const rebased = rebaseStreamOverlayOntoChat(overlay, laggingRead)
  assert.ok(rebased, 'expected overlay to rebase missing steered item and longer text onto lagging read')
  const items = rebased.turns[0].items
  assert.deepEqual(items.map(item => item.id), ['u1', 'a1', 't1', 't2', 'u2', 'a2'])
  assert.equal(items[4].kind, 'user-message')
  assert.equal(items[4].text, '不是优化过了吗？')
  assert.equal(items[5].text, '优化过了。我上次把已合入的改动和还没验证的效果混在了一起。')
})

test('rebaseStreamOverlayOntoChat returns undefined when turn is terminal or read() has caught up', () => {
  const overlay = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First prompt' },
        { id: 'u2', kind: 'user-message', text: 'Steer msg' },
      ],
    },
  ])

  const terminalRead = makeProjection([
    {
      id: 'turn-1',
      state: 'completed',
      items: [{ id: 'u1', kind: 'user-message', text: 'First prompt' }],
    },
  ])
  assert.equal(rebaseStreamOverlayOntoChat(overlay, terminalRead), undefined)

  const caughtUpRead = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First prompt' },
        { id: 'u2-authoritative', kind: 'user-message', text: 'Steer msg' },
      ],
    },
  ])
  assert.equal(rebaseStreamOverlayOntoChat(overlay, caughtUpRead), undefined)

  const otherSession = makeProjection(terminalRead.turns, { providerId: 'openai', remoteSessionId: 'other' })
  assert.equal(rebaseStreamOverlayOntoChat(overlay, otherSession), undefined)
})

test('steered optimistic entry stays retained across lagging read() while duplicate bubble is hidden when displayedChat shows it', () => {
  resetOptimisticSendsStore()
  const sessionKey = `${REF.providerId}:${REF.remoteSessionId}`
  const entry = createOptimisticSendEntry({
    id: 'steer-echo-1',
    sessionKey,
    mode: 'steer',
    composedText: '不是优化过了吗？',
    turnId: 'turn-1',
    baselineTurnCount: 1,
    baselineTurnIds: ['turn-1'],
    baselineUserItemIds: ['u1'],
    snapshot: {
      editorDraft: { text: '不是优化过了吗？', note: '' },
      sourceDraft: { text: '不是优化过了吗？', note: '' },
      quotes: [],
      annotations: [],
      reviewComments: [],
      fileReferences: [],
      stagedAttachments: [],
      expectedTurnId: 'turn-1',
    },
  })
  addOptimisticSend(entry)

  const sseDisplayed = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First prompt' },
        { id: 'u2-sse', kind: 'user-message', text: '不是优化过了吗？' },
      ],
    },
  ])
  // Duplicate optimistic bubble is suppressed visually when SSE already displays the steered item.
  assert.equal(isOptimisticSendCoveredByDisplayedChat(sseDisplayed.turns, entry), true)

  // Lagging authoritative read() does NOT contain the steered item yet:
  // backing store must NOT clear it, and if SSE didn't carry it, visible bubble stays shown.
  const laggingRead = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [{ id: 'u1', kind: 'user-message', text: 'First prompt' }],
    },
  ])
  assert.deepEqual(reconcileOptimisticSendsForSession(sessionKey, laggingRead.turns), [])
  assert.equal(getOptimisticSends(sessionKey).length, 1)
  assert.equal(isOptimisticSendCoveredByDisplayedChat(laggingRead.turns, entry), false)

  // Rebased liveChat keeps the steered item visible in chronological position.
  const rebased = rebaseStreamOverlayOntoChat(sseDisplayed, laggingRead)
  assert.ok(rebased)
  assert.equal(isOptimisticSendCoveredByDisplayedChat(rebased.turns, entry), true)

  // Once authoritative read() confirms the steered item, optimistic store clears cleanly.
  const confirmedRead = makeProjection([
    {
      id: 'turn-1',
      state: 'in-progress',
      items: [
        { id: 'u1', kind: 'user-message', text: 'First prompt' },
        { id: 'u2-real', kind: 'user-message', text: '不是优化过了吗？' },
      ],
    },
  ])
  assert.deepEqual(reconcileOptimisticSendsForSession(sessionKey, confirmedRead.turns), ['steer-echo-1'])
  assert.equal(getOptimisticSends(sessionKey).length, 0)
})
