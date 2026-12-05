import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { key } from '../src/session.ts'

const orgMod = await import('../src/organization.ts')
const storeMod = await import('../src/organization-store.ts')
const {
  buildConversationSections,
  collectAllTags,
  createGroup,
  CUSTOM_UNGROUPED_SECTION_ID,
  customGroupSectionId,
  deleteGroup,
  moveSession,
  moveSessionByDelta,
  ORGANIZATION_DOC_ID,
  PINNED_SECTION_ID,
  renameGroup,
  setGroupMode,
  setListCollapsed,
  setSessionGroup,
  setSessionTags,
  TAG_UNTAGGED_SECTION_ID,
  tagSectionId,
  toggleSectionCollapsed,
  toggleSessionPin,
} = orgMod
const { OrganizationStore } = storeMod

function createMemoryDocuments(initial = new Map()) {
  const store = new Map(initial)
  return {
    store,
    async load(id) {
      const entry = store.get(id)
      if (!entry) return { status: 'missing' }
      return {
        status: 'loaded',
        snapshot: {
          schemaVersion: entry.schemaVersion,
          revision: entry.revision,
          value: structuredClone(entry.value),
        },
      }
    },
    async replace(input) {
      const current = store.get(input.documentId)
      const currentRevision = current?.revision ?? 0
      if (input.expectedRevision !== currentRevision) {
        return { status: 'conflict' }
      }
      const next = {
        schemaVersion: input.schemaVersion,
        revision: currentRevision + 1,
        value: structuredClone(input.value),
      }
      store.set(input.documentId, next)
      return {
        status: 'accepted',
        snapshot: {
          schemaVersion: next.schemaVersion,
          revision: next.revision,
          value: structuredClone(next.value),
        },
      }
    },
  }
}

const t = k => k
const makeSession = (providerId, remoteSessionId, modelId = 'gpt-5', title = remoteSessionId, hostId = 'h1') => ({
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId, remoteSessionId },
  hostId,
  model: { providerId, modelId },
  cwd: '/tmp',
  title,
  state: 'active',
})

test('OrganizationStore persists groups, membership, pins, tags, order, mode, collapsed state and full provider+session identity', async () => {
  const docs = createMemoryDocuments()
  const store = await OrganizationStore.open(docs)
  const refA = { providerId: 'openai', remoteSessionId: 'same-id' }
  const refB = { providerId: 'anthropic', remoteSessionId: 'same-id' }

  let createdGroupId = ''
  await store.mutate(state => {
    const created = createGroup(state, 'Work', () => 'grp-work')
    createdGroupId = created.group.id
    let next = setGroupMode(created.state, 'tag')
    next = setListCollapsed(next, true)
    next = setSessionGroup(next, refA, createdGroupId)
    next = toggleSessionPin(next, refA)
    next = setSessionTags(next, refA, ['urgent', 'Review', 'urgent'])
    next = setSessionTags(next, refB, ['research'])
    return next
  })

  const reopened = await OrganizationStore.open(docs)
  assert.equal(reopened.state.groupMode, 'tag')
  assert.equal(reopened.state.listCollapsed, true)
  assert.deepEqual(reopened.state.groups, [{ id: 'grp-work', name: 'Work' }])
  assert.deepEqual(reopened.state.sessions[key(refA)], {
    ref: refA,
    groupId: 'grp-work',
    pinned: true,
    tags: ['urgent', 'Review'],
  })
  // Same remoteSessionId on a different provider stays completely isolated.
  assert.deepEqual(reopened.state.sessions[key(refB)], {
    ref: refB,
    tags: ['research'],
  })
  assert.deepEqual(collectAllTags(reopened.state), ['research', 'Review', 'urgent'])
})

test('OrganizationStore preserves unknown user data and reconciles concurrent edits without data loss', async () => {
  const refA = { providerId: 'codex', remoteSessionId: 's-1' }
  const refB = { providerId: 'codex', remoteSessionId: 's-2' }
  const docs = createMemoryDocuments(
    new Map([[
      ORGANIZATION_DOC_ID,
      {
        schemaVersion: 1,
        revision: 3,
        value: {
          groupMode: 'custom',
          listCollapsed: false,
          futureSetting: { keep: true },
          groups: [{ id: 'g1', name: 'Alpha', color: 'teal' }],
          sessions: {
            [key(refA)]: { ref: refA, groupId: 'g1', customMeta: 42 },
          },
          order: {},
          collapsedSections: {},
        },
      },
    ]]),
  )

  const window1 = await OrganizationStore.open(docs)
  const window2 = await OrganizationStore.open(docs)

  // Window 2 writes first (pins refB and renames group).
  await window2.mutate(state => toggleSessionPin(renameGroup(state, 'g1', 'Alpha Prime'), refB))

  // Window 1 has a stale revision (3) and tags refA; conflict recovery rebases onto window 2's edit.
  await window1.mutate(state => setSessionTags(state, refA, ['design']))

  const stored = docs.store.get(ORGANIZATION_DOC_ID)
  assert.equal(stored.revision, 5)
  assert.deepEqual(stored.value.futureSetting, { keep: true })
  assert.equal(stored.value.groups[0].name, 'Alpha Prime')
  assert.equal(stored.value.groups[0].color, 'teal')
  assert.equal(stored.value.sessions[key(refA)].customMeta, 42)
  assert.deepEqual(stored.value.sessions[key(refA)].tags, ['design'])
  assert.equal(stored.value.sessions[key(refB)].pinned, true)
})

test('OrganizationStore refuses to overwrite unsupported future schema versions', async () => {
  const docs = createMemoryDocuments(
    new Map([[
      ORGANIZATION_DOC_ID,
      { schemaVersion: 99, revision: 1, value: { future: true } },
    ]]),
  )
  await assert.rejects(() => OrganizationStore.open(docs), /org\.incompatible/)
  assert.deepEqual(docs.store.get(ORGANIZATION_DOC_ID).value, { future: true })
})

test('buildConversationSections supports custom empty groups, ungrouped items, reorder, cross-group move and deleteGroup', () => {
  const s1 = makeSession('openai', 's1', 'gpt-5', 'First')
  const s2 = makeSession('openai', 's2', 'gpt-5', 'Second')
  const s3 = makeSession('anthropic', 's3', 'claude-4', 'Third')

  let state = orgMod.emptyOrganizationState()
  const g1 = createGroup(state, 'Backend', () => 'g-be')
  state = g1.state
  const g2 = createGroup(state, 'Empty Group', () => 'g-empty')
  state = g2.state
  state = setSessionGroup(state, s1.ref, 'g-be')
  state = setSessionGroup(state, s2.ref, 'g-be')
  state = toggleSessionPin(state, s3.ref)

  let sections = buildConversationSections({
    sessions: [s1, s2, s3],
    org: state,
    models: [],
    runtimeTargets: [],
    t,
  })
  assert.deepEqual(
    sections.map(s => [s.kind, s.label, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['pinned', 'group.pinned', ['s3']],
      ['custom', 'Backend', ['s2', 's1']],
      ['custom', 'Empty Group', []],
      ['ungrouped', 'group.ungrouped', []],
    ],
  )

  // Keyboard move down inside Backend swaps s2 and s1.
  state = moveSessionByDelta(state, {
    ref: s2.ref,
    sectionId: customGroupSectionId('g-be'),
    orderedSectionKeys: [key(s2.ref), key(s1.ref)],
    delta: 1,
  })
  sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models: [], runtimeTargets: [], t })
  assert.deepEqual(sections[1].items.map(i => i.ref.remoteSessionId), ['s1', 's2'])

  // Cross-group drag moves s1 into Empty Group.
  state = moveSession(state, {
    ref: s1.ref,
    sourceSectionId: customGroupSectionId('g-be'),
    targetSectionId: customGroupSectionId('g-empty'),
    targetIndex: 0,
    visibleKeysInTarget: [],
    mode: 'custom',
  })
  sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models: [], runtimeTargets: [], t })
  assert.deepEqual(sections[1].items.map(i => i.ref.remoteSessionId), ['s2'])
  assert.deepEqual(sections[2].items.map(i => i.ref.remoteSessionId), ['s1'])

  // Deleting Backend returns s2 to ungrouped without losing s1 in Empty Group.
  state = deleteGroup(state, 'g-be')
  sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models: [], runtimeTargets: [], t })
  assert.deepEqual(
    sections.map(s => [s.kind, s.label, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['pinned', 'group.pinned', ['s3']],
      ['custom', 'Empty Group', ['s1']],
      ['ungrouped', 'group.ungrouped', ['s2']],
    ],
  )

  // Dragging s3 out of Pinned to Ungrouped unpins it cleanly.
  state = moveSession(state, {
    ref: s3.ref,
    sourceSectionId: PINNED_SECTION_ID,
    targetSectionId: CUSTOM_UNGROUPED_SECTION_ID,
    targetIndex: 0,
    visibleKeysInTarget: [key(s2.ref)],
    mode: 'custom',
  })
  sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models: [], runtimeTargets: [], t })
  assert.deepEqual(
    sections.map(s => [s.kind, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['custom', ['s1']],
      ['ungrouped', ['s3', 's2']],
    ],
  )
})

test('buildConversationSections groups accurately by model, runtime, and tag including search and section collapse', () => {
  const s1 = makeSession('openai', 's1', 'gpt-5', 'Alpha', 'h-codex')
  const s2 = makeSession('anthropic', 's2', 'claude-4', 'Beta', 'h-claude')
  const s3 = makeSession('openai', 's3', 'gpt-5', 'Gamma', 'h-unknown')
  const runtimeTargets = [
    {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      serviceId: 'openai',
      serviceLabel: 'OpenAI',
      model: { hostId: 'h-codex', ref: { providerId: 'openai', modelId: 'gpt-5' }, label: 'GPT-5' },
    },
    {
      runtimeId: 'claude-code',
      runtimeLabel: 'Claude Code',
      serviceId: 'anthropic',
      serviceLabel: 'Anthropic',
      model: { hostId: 'h-claude', ref: { providerId: 'anthropic', modelId: 'claude-4' }, label: 'Claude 4' },
    },
  ]
  const models = runtimeTargets.map(item => item.model)

  let state = setGroupMode(orgMod.emptyOrganizationState(), 'model')
  let sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models, runtimeTargets, t })
  assert.deepEqual(
    sections.map(s => [s.label, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['GPT-5', ['s1', 's3']],
      ['Claude 4', ['s2']],
    ],
  )

  state = setGroupMode(state, 'runtime')
  sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models, runtimeTargets, t })
  assert.deepEqual(
    sections.map(s => [s.label, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['Codex', ['s1']],
      ['Claude Code', ['s2']],
      ['group.unknown.runtime', ['s3']],
    ],
  )

  state = setGroupMode(state, 'tag')
  state = setSessionTags(state, s1.ref, ['frontend', 'bug'])
  state = setSessionTags(state, s2.ref, ['frontend'])
  state = toggleSectionCollapsed(state, tagSectionId('bug'))
  sections = buildConversationSections({ sessions: [s1, s2, s3], org: state, models, runtimeTargets, t })
  assert.deepEqual(
    sections.map(s => [s.kind, s.label, s.collapsed, s.items.map(i => i.ref.remoteSessionId)]),
    [
      ['tag', 'bug', true, ['s1']],
      ['tag', 'frontend', false, ['s1', 's2']],
      ['untagged', 'group.untagged', false, ['s3']],
    ],
  )

  // Cross-tag drag from untagged into 'bug' adds the 'bug' tag.
  state = moveSession(state, {
    ref: s3.ref,
    sourceSectionId: TAG_UNTAGGED_SECTION_ID,
    targetSectionId: tagSectionId('bug'),
    targetIndex: 1,
    visibleKeysInTarget: [key(s1.ref)],
    mode: 'tag',
  })
  assert.deepEqual(state.sessions[key(s3.ref)].tags, ['bug'])

  // Search matches tag names as well as titles.
  const tagSearch = buildConversationSections({
    sessions: [s1, s2, s3],
    org: state,
    models,
    runtimeTargets,
    t,
    searchTerm: 'frontend',
  })
  assert.deepEqual(
    tagSearch.find(s => s.label === 'frontend')?.items.map(i => i.ref.remoteSessionId),
    ['s1', 's2'],
  )
})
