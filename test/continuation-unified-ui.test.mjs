import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const BrandIcon = ({ kind, id, label, className }) => React.createElement('span', {
  className,
  'data-brand-kind': kind,
  'data-brand-id': id,
  'data-brand-label': label,
})
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
)
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { messages } = await import('../src/locales.ts')
const {
  buildLinkedChainIndex,
  extractLinkedEdgesFromContinuationLinks,
  resolveLinkedChainHead,
} = await import('../src/continuation-chain.ts')
const {
  CONTINUATION_EVENTS_CONTRACT_V1,
  resolveSessionContinuationView,
} = await import('../src/continuation-history.ts')
const {
  buildStitchedContinuationSegments,
  buildStitchedSessionTimeline,
  collectSelectableStitchedMessages,
  loadLinkedContinuationAncestors,
  prepareStitchedTurnsWithMultiSelect,
  scopedSegmentItemKey,
  scopedSegmentTurnKey,
} = await import('../src/continuation-timeline.ts')
const { ContinuationEventCard } = await import('../src/continuation-event-card.tsx')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const {
  buildConversationSections,
  createGroup,
  emptyOrganizationState,
  PINNED_SECTION_ID,
  setSessionCustomTitle,
  setSessionGroup,
  setSessionTags,
  toggleSessionPin,
} = await import('../src/organization.ts')
const { key } = await import('../src/session.ts')

const zh = messages(0)
const t = k => zh[k] ?? k

const AGY_MODEL = {
  ref: { providerId: 'agy-local', modelId: 'gemini-4-neon' },
  hostId: 'agy-local',
  label: 'Gemini 4 Neon',
}
const CODEX_MODEL = {
  ref: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
  hostId: 'codex-local',
  label: 'gpt-6.1-terra',
}
const CLAUDE_MODEL = {
  ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
  hostId: 'claude-local',
  label: 'Claude Sonnet 4',
}

const RUNTIME_TARGETS = [
  {
    runtimeId: 'agy',
    runtimeLabel: 'AGY',
    serviceId: 'agy-local',
    serviceLabel: 'AGY',
    model: AGY_MODEL,
  },
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'aiden',
    serviceLabel: 'aiden',
    model: CODEX_MODEL,
  },
  {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'anthropic',
    serviceLabel: 'Anthropic',
    model: CLAUDE_MODEL,
  },
]

function makeSummary(ref, model, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref,
    hostId: model.hostId,
    model: model.ref,
    cwd: '/workspace/app',
    state: 'active',
    ...extra,
  }
}

function makeHostEvents(events) {
  return {
    contract: CONTINUATION_EVENTS_CONTRACT_V1,
    schemaVersion: 1,
    truncated: false,
    events,
  }
}

test('buildLinkedChainIndex folds A -> B and A -> B -> C linked chains into ONE sidebar conversation while keeping fork separate', () => {
  const refA = { providerId: 'agy-local', remoteSessionId: 'sess-A' }
  const refB = { providerId: 'aiden', remoteSessionId: 'sess-B' }
  const refC = { providerId: 'anthropic', remoteSessionId: 'sess-C' }
  const refFork = { providerId: 'aiden', remoteSessionId: 'sess-fork' }

  const sumA = makeSummary(refA, AGY_MODEL, {
    title: 'Initial AGY planning',
    updatedAt: '2026-12-10T10:00:00Z',
    continuationEvents: makeHostEvents([
      {
        operationId: 'op-ab',
        occurredAt: '2026-12-10T10:05:00Z',
        direction: 'outgoing',
        mode: 'linked',
        peer: refB,
        targetModel: CODEX_MODEL.ref,
      },
      {
        operationId: 'op-fork',
        occurredAt: '2026-12-10T10:06:00Z',
        direction: 'outgoing',
        mode: 'fork',
        peer: refFork,
        targetModel: CODEX_MODEL.ref,
      },
    ]),
  })
  const sumB = makeSummary(refB, CODEX_MODEL, {
    title: 'Codex implementation',
    updatedAt: '2026-12-10T10:10:00Z',
    continuationEvents: makeHostEvents([
      {
        operationId: 'op-ab',
        occurredAt: '2026-12-10T10:05:00Z',
        direction: 'incoming',
        mode: 'linked',
        peer: refA,
        targetModel: CODEX_MODEL.ref,
      },
    ]),
  })
  const sumC = makeSummary(refC, CLAUDE_MODEL, {
    title: 'Claude review',
    updatedAt: '2026-12-10T10:20:00Z',
  })
  const sumFork = makeSummary(refFork, CODEX_MODEL, {
    title: 'Fork branch',
    updatedAt: '2026-12-10T10:07:00Z',
    continuationEvents: makeHostEvents([
      {
        operationId: 'op-fork',
        occurredAt: '2026-12-10T10:06:00Z',
        direction: 'incoming',
        mode: 'fork',
        peer: refA,
        targetModel: CODEX_MODEL.ref,
      },
    ]),
  })

  // 1. Two-hop chain A -> B via Host summary continuationEvents; fork stays separate.
  const twoHop = buildLinkedChainIndex({
    sessions: [sumB, sumFork, sumA],
    org: emptyOrganizationState(),
  })
  assert.deepEqual(twoHop.sessions.map(s => s.ref.remoteSessionId), ['sess-B', 'sess-fork'])
  assert.deepEqual(resolveLinkedChainHead(twoHop, refA), refB)
  assert.deepEqual(resolveLinkedChainHead(twoHop, refB), refB)
  assert.deepEqual(resolveLinkedChainHead(twoHop, refFork), refFork)

  // 2. Three-hop chain A -> B -> C combining Host summary events (A -> B) + persisted notebook link (B -> C).
  const localLinks = extractLinkedEdgesFromContinuationLinks([
    {
      operationId: 'op-bc',
      mode: 'linked',
      scope: 'cross-runtime',
      source: {
        ref: refB,
        runtimeId: 'codex',
        runtimeLabel: 'Codex',
        serviceId: 'aiden',
        serviceLabel: 'aiden',
        modelId: 'gpt-6.1-terra',
      },
      destination: {
        ref: refC,
        runtimeId: 'claude-code',
        runtimeLabel: 'Claude Code',
        serviceId: 'anthropic',
        serviceLabel: 'Anthropic',
        modelId: 'claude-sonnet-4',
      },
      historyCategories: ['user-text', 'assistant-text'],
      occurredAt: '2026-12-10T10:15:00Z',
    },
  ])
  const threeHop = buildLinkedChainIndex({
    sessions: [sumC, sumB, sumFork, sumA],
    org: emptyOrganizationState(),
    knownLinks: localLinks,
  })
  assert.deepEqual(threeHop.sessions.map(s => s.ref.remoteSessionId), ['sess-C', 'sess-fork'])
  assert.deepEqual(resolveLinkedChainHead(threeHop, refA), refC)
  assert.deepEqual(resolveLinkedChainHead(threeHop, refB), refC)
  assert.deepEqual(resolveLinkedChainHead(threeHop, refC), refC)
  assert.deepEqual(
    threeHop.ancestorsByHeadKey.get(key(refC))?.map(s => s.ref.remoteSessionId),
    ['sess-A', 'sess-B'],
  )

  // 3. When head C is archived/absent from visible list, B remains the visible head for A -> B.
  const withoutC = buildLinkedChainIndex({
    sessions: [sumB, sumA],
    org: emptyOrganizationState(),
    knownLinks: localLinks,
  })
  assert.deepEqual(withoutC.sessions.map(s => s.ref.remoteSessionId), ['sess-B'])
  assert.deepEqual(resolveLinkedChainHead(withoutC, refA), refB)

  // 4. When middle hop B is archived/absent, A still folds into visible head C!
  const withoutB = buildLinkedChainIndex({
    sessions: [sumC, sumA],
    org: emptyOrganizationState(),
    knownLinks: localLinks,
  })
  assert.deepEqual(withoutB.sessions.map(s => s.ref.remoteSessionId), ['sess-C'])
  assert.deepEqual(resolveLinkedChainHead(withoutB, refA), refC)
})

test('buildLinkedChainIndex guards against cycles and inherits pin, custom group, tags, customTitle, and search matches', () => {
  const refA = { providerId: 'agy-local', remoteSessionId: 'cycle-A' }
  const refB = { providerId: 'aiden', remoteSessionId: 'cycle-B' }

  const sumA = makeSummary(refA, AGY_MODEL, {
    title: 'Original planning title',
    updatedAt: '2026-12-10T09:00:00Z',
  })
  const sumB = makeSummary(refB, CODEX_MODEL, {
    title: 'Latest execution title',
    updatedAt: '2026-12-10T11:00:00Z',
  })

  // Cycle A -> B -> A must NEVER collapse both sessions away; newest B stays visible.
  const cycleIndex = buildLinkedChainIndex({
    sessions: [sumB, sumA],
    org: emptyOrganizationState(),
    knownLinks: [
      { source: refA, destination: refB, occurredAt: '2026-12-10T10:00:00Z' },
      { source: refB, destination: refA, occurredAt: '2026-12-10T10:01:00Z' },
    ],
  })
  assert.equal(cycleIndex.sessions.length, 1)
  assert.equal(cycleIndex.sessions[0].ref.remoteSessionId, 'cycle-B')
  assert.deepEqual(resolveLinkedChainHead(cycleIndex, refA), refB)

  // Pin, custom folder/group, tags, and customTitle on ancestor A inherit onto head B.
  let org = emptyOrganizationState()
  const created = createGroup(org, 'Core Work', () => 'grp-work')
  org = created.state
  org = toggleSessionPin(org, refA, false)
  org = setSessionGroup(org, refA, 'grp-work', false)
  org = setSessionTags(org, refA, ['migration', 'urgent'])
  org = setSessionCustomTitle(org, refA, 'Unified Task')

  const inheritedIndex = buildLinkedChainIndex({
    sessions: [sumB, sumA],
    org,
    knownLinks: [{ source: refA, destination: refB }],
  })
  assert.equal(inheritedIndex.sessions.length, 1)
  assert.equal(inheritedIndex.org.sessions[key(refB)]?.pinned, true)
  assert.equal(inheritedIndex.org.sessions[key(refB)]?.groupId, 'grp-work')
  assert.equal(inheritedIndex.org.sessions[key(refB)]?.customTitle, 'Unified Task')
  assert.deepEqual(inheritedIndex.org.sessions[key(refB)]?.tags, ['migration', 'urgent'])
  assert.equal(inheritedIndex.inheritedPinnedHeadKeys.has(key(refB)), true)
  assert.equal(inheritedIndex.inheritedGroupHeadKeys.has(key(refB)), true)

  // Sidebar sections place B into Pinned, and searching ancestor A's title still matches unified entry B!
  const sections = buildConversationSections({
    sessions: inheritedIndex.sessions,
    org: inheritedIndex.org,
    models: [],
    runtimeTargets: RUNTIME_TARGETS,
    ancestorsByHeadKey: inheritedIndex.ancestorsByHeadKey,
    t,
    searchTerm: 'Original planning',
  })
  const pinnedSection = sections.find(s => s.id === PINNED_SECTION_ID)
  assert.ok(pinnedSection)
  assert.deepEqual(pinnedSection.items.map(item => item.ref.remoteSessionId), ['cycle-B'])

  // Explicit unpin on head B (using inheritedPinnedHeadKeys) overrides ancestor A's pin cleanly.
  const unpinnedOrg = toggleSessionPin(org, refB, inheritedIndex.inheritedPinnedHeadKeys.has(key(refB)))
  const afterUnpin = buildLinkedChainIndex({
    sessions: [sumB, sumA],
    org: unpinnedOrg,
    knownLinks: [{ source: refA, destination: refB }],
  })
  assert.equal(afterUnpin.org.sessions[key(refB)]?.pinned, false)
  assert.equal(afterUnpin.inheritedPinnedHeadKeys.has(key(refB)), false)
  const sectionsAfterUnpin = buildConversationSections({
    sessions: afterUnpin.sessions,
    org: afterUnpin.org,
    models: [],
    runtimeTargets: RUNTIME_TARGETS,
    t,
  })
  assert.equal(sectionsAfterUnpin.some(s => s.id === PINNED_SECTION_ID), false)
  const workSection = sectionsAfterUnpin.find(s => s.groupId === 'grp-work')
  assert.ok(workSection)
  assert.deepEqual(workSection.items.map(item => item.ref.remoteSessionId), ['cycle-B'])
})

test('loadLinkedContinuationAncestors and buildStitchedSessionTimeline stitch A -> B -> C with unique turn/item keys, multi-select barriers, and graceful failure', async () => {
  const refA = { providerId: 'agy-local', remoteSessionId: 'chain-A' }
  const refB = { providerId: 'aiden', remoteSessionId: 'chain-B' }
  const refC = { providerId: 'anthropic', remoteSessionId: 'chain-C' }

  // Intentionally reuse identical native turnId 'turn-1' and itemId 'u1'/'a1' across all three segments!
  const chatA = {
    ...makeSummary(refA, AGY_MODEL, { runtimeId: 'agy', runtimeLabel: 'AGY' }),
    turns: [{
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Step 1 from AGY' },
        { id: 'a1', kind: 'assistant-message', text: 'AGY reply 1' },
      ],
    }],
    continuationEvents: makeHostEvents([{
      operationId: 'op-ab',
      occurredAt: '2026-12-10T10:05:00Z',
      direction: 'outgoing',
      mode: 'linked',
      peer: refB,
      targetModel: CODEX_MODEL.ref,
    }]),
  }
  const chatB = {
    ...makeSummary(refB, CODEX_MODEL, { runtimeId: 'codex', runtimeLabel: 'Codex' }),
    turns: [{
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Step 2 from Codex' },
        { id: 'a1', kind: 'assistant-message', text: 'Codex reply 2' },
      ],
    }],
    continuationEvents: makeHostEvents([
      {
        operationId: 'op-ab',
        occurredAt: '2026-12-10T10:05:00Z',
        direction: 'incoming',
        mode: 'linked',
        peer: refA,
        targetModel: CODEX_MODEL.ref,
      },
      {
        operationId: 'op-bc',
        occurredAt: '2026-12-10T10:10:00Z',
        direction: 'outgoing',
        mode: 'linked',
        peer: refC,
        targetModel: CLAUDE_MODEL.ref,
      },
    ]),
  }
  const chatC = {
    ...makeSummary(refC, CLAUDE_MODEL, { runtimeId: 'claude-code', runtimeLabel: 'Claude Code' }),
    turns: [{
      id: 'turn-1',
      state: 'completed',
      items: [
        { id: 'u1', kind: 'user-message', text: 'Step 3 from Claude' },
        { id: 'a1', kind: 'assistant-message', text: 'Claude reply 3' },
      ],
    }],
    continuationEvents: makeHostEvents([{
      operationId: 'op-bc',
      occurredAt: '2026-12-10T10:10:00Z',
      direction: 'incoming',
      mode: 'linked',
      peer: refB,
      targetModel: CLAUDE_MODEL.ref,
    }]),
  }

  const catalogSessions = [chatC, chatB, chatA]
  const byKey = new Map([
    [key(refA), chatA],
    [key(refB), chatB],
    [key(refC), chatC],
  ])
  const platform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read'] }),
    tasks: {
      async read({ session }) {
        const found = byKey.get(key(session))
        return found ? { ok: true, value: found } : { ok: false, error: { code: 'task-not-found' } }
      },
    },
  }

  const headView = resolveSessionContinuationView({
    chat: chatC,
    book: undefined,
    catalogSessions,
    runtimeTargets: RUNTIME_TARGETS,
  })
  const ancestors = await loadLinkedContinuationAncestors({
    headChat: chatC,
    headView,
    platform,
    catalogSessions,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.ok(ancestors)
  assert.deepEqual(ancestors.map(h => h.ref.remoteSessionId), ['chain-A', 'chain-B'])

  const segments = buildStitchedContinuationSegments({
    headChat: chatC,
    headView,
    ancestors,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(segments.length, 3)

  const timeline = buildStitchedSessionTimeline(segments)
  assert.deepEqual(
    timeline.map(e => `${e.kind}:${e.entryId}`),
    [
      `turn:${scopedSegmentTurnKey(refA, 'turn-1', false)}`,
      'continuation:continuation:incoming:op-ab',
      `turn:${scopedSegmentTurnKey(refB, 'turn-1', false)}`,
      'continuation:continuation:incoming:op-bc',
      'turn:turn-1',
    ],
  )
  // Turn numbers increase monotonically 1, 2, 3 across A -> B -> C.
  assert.deepEqual(
    timeline.filter(e => e.kind === 'turn').map(e => e.index),
    [1, 2, 3],
  )
  // Every entryId is unique (zero turn ID collisions).
  assert.equal(new Set(timeline.map(e => e.entryId)).size, timeline.length)

  // Multi-select collects all 6 messages in chronological order with unique scoped IDs and divider barriers!
  const selectable = collectSelectableStitchedMessages(segments)
  assert.equal(selectable.length, 6)
  assert.equal(new Set(selectable.map(m => m.id)).size, 6)
  assert.deepEqual(
    selectable.map(m => m.text),
    ['Step 1 from AGY', 'AGY reply 1', 'Step 2 from Codex', 'Codex reply 2', 'Step 3 from Claude', 'Claude reply 3'],
  )

  const allSelectedIds = new Set(selectable.map(m => m.id))
  const { multiSelectJoinMap } = prepareStitchedTurnsWithMultiSelect({
    segments,
    multiSelectActive: true,
    selectedIds: allSelectedIds,
  })
  // Within A, u1 joins bottom -> a1, but a1 does NOT join bottom across divider A -> B into B's u1!
  assert.deepEqual(multiSelectJoinMap?.get(scopedSegmentItemKey(refA, 'u1', false)), { top: false, bottom: true })
  assert.deepEqual(multiSelectJoinMap?.get(scopedSegmentItemKey(refA, 'a1', false)), { top: true, bottom: false })
  assert.deepEqual(multiSelectJoinMap?.get(scopedSegmentItemKey(refB, 'u1', false)), { top: false, bottom: true })
  assert.deepEqual(multiSelectJoinMap?.get('u1'), { top: false, bottom: true })

  // SSR render of ChatTurnList places A turns -> divider A->B -> B turns -> divider B->C -> C turns in order!
  const html = renderToStaticMarkup(
    React.createElement(ChatTurnList, {
      t,
      chat: chatC,
      error: '',
      logRef: { current: null },
      busy: false,
      continuationView: headView,
      stitchedSegments: segments,
      onScrollStickChange: () => {},
      onCopyMessage: () => {},
      onQuoteMessage: () => {},
      onCommentMessage: () => {},
    }),
  )
  const posA = html.indexOf('Step 1 from AGY')
  const posDivAB = html.indexOf('data-continuation-id="continuation:incoming:op-ab"')
  const posB = html.indexOf('Step 2 from Codex')
  const posDivBC = html.indexOf('data-continuation-id="continuation:incoming:op-bc"')
  const posC = html.indexOf('Step 3 from Claude')
  assert.ok(posA > 0 && posA < posDivAB && posDivAB < posB && posB < posDivBC && posDivBC < posC)

  // Unreadable/deleted ancestor B fails gracefully (no throw, no error banner; divider B -> C still renders!).
  const brokenPlatform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read'] }),
    tasks: {
      async read() {
        return { ok: false, error: { code: 'task-not-found' } }
      },
    },
  }
  const failedAncestors = await loadLinkedContinuationAncestors({
    headChat: chatC,
    headView,
    platform: brokenPlatform,
    catalogSessions,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.deepEqual(failedAncestors, [])
  const fallbackSegments = buildStitchedContinuationSegments({
    headChat: chatC,
    headView,
    ancestors: failedAncestors,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(fallbackSegments.length, 1)
  assert.equal(fallbackSegments[0].leadingEvents.length, 1)
  assert.equal(fallbackSegments[0].leadingEvents[0].operationId, 'op-bc')
})

test('ContinuationEventCard renders ONE compact icon-rich divider line by default without bulky metadata clutter', async () => {
  const event = {
    eventId: 'continuation:incoming:op-compact',
    operationId: 'op-compact',
    sourceKind: 'host',
    direction: 'incoming',
    mode: 'linked',
    scope: 'cross-runtime',
    occurredAt: '2026-12-10T10:05:00.000Z',
    peerRef: { providerId: 'agy-local', remoteSessionId: 'src-session-123' },
    peerVisible: true,
    sourceEndpoint: {
      ref: { providerId: 'agy-local', remoteSessionId: 'src-session-123' },
      runtimeId: 'agy',
      runtimeLabel: 'AGY',
      serviceId: 'agy-local',
      serviceLabel: 'AGY',
      modelId: 'gemini-4-neon',
      modelLabel: 'Gemini 4 Neon',
    },
    destinationEndpoint: {
      ref: { providerId: 'aiden', remoteSessionId: 'dst-session-456' },
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'aiden',
      serviceLabel: 'aiden',
      modelId: 'gpt-6.1-terra',
      modelLabel: 'gpt-6.1-terra',
    },
    historyCategories: ['user-text', 'assistant-text'],
  }

  const html = renderToStaticMarkup(
    React.createElement(ContinuationEventCard, {
      t,
      event,
      highlighted: false,
      busy: false,
      onOpenPeer: async () => undefined,
    }),
  )

  // Single compact horizontal divider row with aria-expanded="false" and crisp icons.
  assert.match(html, /class="cx-continuation-divider-row"/u)
  assert.match(html, /class="cx-continuation-divider-trigger"[^>]*aria-expanded="false"/u)
  assert.match(html, /data-glyph-kind="runtime"/u)
  assert.match(html, /data-glyph-kind="provider"/u)
  assert.match(html, /data-glyph-kind="model"/u)
  assert.match(html, /class="cx-continuation-arrow-svg"/u)
  assert.ok(html.includes('AGY'))
  assert.ok(html.includes('Gemini 4 Neon'))
  assert.ok(html.includes('Codex · aiden'))
  assert.ok(html.includes('gpt-6.1-terra'))

  // Visible text content MUST NOT contain bulky headings, badges, buttons, refs, categories, or timestamps!
  const visibleText = html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim()
  assert.equal(html.includes('cx-continuation-details'), false)
  assert.equal(html.includes('cx-continuation-open-btn'), false)
  assert.equal(html.includes('cx-continuation-meta-row'), false)
  assert.equal(html.includes('cx-continuation-scope-badge'), false)
  assert.equal(visibleText.includes('接续自来源会话'), false)
  assert.equal(visibleText.includes('跨运行时'), false)
  assert.equal(visibleText.includes('前往来源会话'), false)
  assert.equal(visibleText.includes('来源标识'), false)
  assert.equal(visibleText.includes('传递历史'), false)
  assert.equal(visibleText.includes('2026-12-10T10:05:00.000Z'), false)
  assert.equal(visibleText.includes('src-session-123'), false)

  // Fork mode shows subtle fork icon inside the single line without bulky card rows.
  const forkHtml = renderToStaticMarkup(
    React.createElement(ContinuationEventCard, {
      t,
      event: { ...event, mode: 'fork', scope: 'general' },
      highlighted: false,
      busy: false,
    }),
  )
  const forkVisibleText = forkHtml.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim()
  assert.match(forkHtml, /data-icon="relationship"/u)
  assert.equal(forkHtml.includes('cx-continuation-details'), false)
  assert.equal(forkVisibleText.includes('分支自来源会话'), false)

  // CSS governance: continuation-event.css owns all divider rules cleanly.
  const dividerCss = await readFile(new URL('../src/continuation-event.css', import.meta.url), 'utf8')
  const historyCss = await readFile(new URL('../src/message-history.css', import.meta.url), 'utf8')
  assert.match(dividerCss, /\.cx-continuation-divider-row\b/u)
  assert.match(dividerCss, /\.cx-continuation-divider-trigger\b/u)
  assert.match(dividerCss, /:focus-visible/u)
  assert.match(dividerCss, /prefers-reduced-motion:\s*reduce/u)
  assert.doesNotMatch(dividerCss, /!important/iu)
  assert.doesNotMatch(dividerCss, /\.cxr-/u)
  assert.doesNotMatch(historyCss, /\.cx-continuation-event\b/u)
})

test('loadLinkedContinuationAncestors enforces cycle guard, 10-hop cap, and tasks.content.read capability gate', async () => {
  const chats = new Map()
  const summaries = []
  for (let i = 0; i < 14; i += 1) {
    const ref = { providerId: 'aiden', remoteSessionId: `hop-${i}` }
    const parentRef = i > 0 ? { providerId: 'aiden', remoteSessionId: `hop-${i - 1}` } : undefined
    const proj = {
      ...makeSummary(ref, CODEX_MODEL),
      turns: [{ id: 't1', state: 'completed', items: [{ id: 'u1', kind: 'user-message', text: `hop ${i}` }] }],
      ...(parentRef
        ? {
          continuationEvents: makeHostEvents([{
            operationId: `op-${i}`,
            occurredAt: `2026-12-10T10:${String(i).padStart(2, '0')}:00Z`,
            direction: 'incoming',
            mode: 'linked',
            peer: parentRef,
          }]),
        }
        : {}),
    }
    chats.set(key(ref), proj)
    summaries.push(proj)
  }

  let readCalls = 0
  const platform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.catalog.read', 'tasks.content.read'] }),
    tasks: {
      async read({ session }) {
        readCalls += 1
        const found = chats.get(key(session))
        return found ? { ok: true, value: found } : { ok: false, error: { code: 'task-not-found' } }
      },
    },
  }

  const headChat = chats.get(key({ providerId: 'aiden', remoteSessionId: 'hop-13' }))
  const headView = resolveSessionContinuationView({
    chat: headChat,
    book: undefined,
    catalogSessions: summaries,
    runtimeTargets: RUNTIME_TARGETS,
  })
  const loaded = await loadLinkedContinuationAncestors({
    headChat,
    headView,
    platform,
    catalogSessions: summaries,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(readCalls, 10)
  assert.equal(loaded?.length, 10)
  assert.equal(loaded?.[0]?.ref.remoteSessionId, 'hop-3')
  assert.equal(loaded?.[9]?.ref.remoteSessionId, 'hop-12')

  // Cycle guard: A <-> B stops cleanly after reading A once.
  const cycA = { providerId: 'aiden', remoteSessionId: 'cyc-A' }
  const cycB = { providerId: 'aiden', remoteSessionId: 'cyc-B' }
  const cycChatA = {
    ...makeSummary(cycA, CODEX_MODEL),
    turns: [],
    continuationEvents: makeHostEvents([{
      operationId: 'op-ba',
      occurredAt: '2026-12-10T10:00:00Z',
      direction: 'incoming',
      mode: 'linked',
      peer: cycB,
    }]),
  }
  const cycChatB = {
    ...makeSummary(cycB, CODEX_MODEL),
    turns: [],
    continuationEvents: makeHostEvents([{
      operationId: 'op-ab',
      occurredAt: '2026-12-10T10:01:00Z',
      direction: 'incoming',
      mode: 'linked',
      peer: cycA,
    }]),
  }
  let cycReads = 0
  const cycRes = await loadLinkedContinuationAncestors({
    headChat: cycChatB,
    headView: resolveSessionContinuationView({
      chat: cycChatB,
      book: undefined,
      catalogSessions: [cycChatB, cycChatA],
      runtimeTargets: RUNTIME_TARGETS,
    }),
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: ['tasks.content.read'] }),
      tasks: {
        async read({ session }) {
          cycReads += 1
          return { ok: true, value: session.remoteSessionId === 'cyc-A' ? cycChatA : cycChatB }
        },
      },
    },
    catalogSessions: [cycChatB, cycChatA],
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.equal(cycReads, 1)
  assert.deepEqual(cycRes?.map(h => h.ref.remoteSessionId), ['cyc-A'])

  // Missing tasks.content.read capability must not invoke tasks.read at all.
  let deniedReads = 0
  const noPerm = await loadLinkedContinuationAncestors({
    headChat,
    headView,
    platform: {
      status: () => ({ mode: 'read-only', supportedCapabilities: ['tasks.catalog.read'] }),
      tasks: {
        async read() {
          deniedReads += 1
          throw Error('must-not-read')
        },
      },
    },
    catalogSessions: summaries,
    runtimeTargets: RUNTIME_TARGETS,
  })
  assert.deepEqual(noPerm, [])
  assert.equal(deniedReads, 0)
})
