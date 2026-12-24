import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { createGroup, emptyOrganizationState, setSessionTags } = await import('../src/organization.ts')
const { key } = await import('../src/session.ts')
const {
  applyBatchAddSessionTag,
  applyBatchCreateGroupAndMove,
  applyBatchHideSessions,
  applyBatchSetSessionGroup,
  collectVisibleSessionKeys,
  createEmptySidebarMultiSelect,
  pruneSidebarMultiSelect,
  rangeSelectSidebarMultiSelect,
  toggleSidebarMultiSelect,
} = await import('../src/sidebar-multiselect.ts')

function makeRef(id, providerId = 'openai') {
  return { providerId, remoteSessionId: id }
}

function makeSession(id, extra = {}) {
  const providerId = extra.providerId ?? 'openai'
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId: id },
    hostId: 'codex-local',
    model: { providerId, modelId: 'gpt-5.4' },
    cwd: '/repo/demo',
    title: `Chat ${id}`,
    state: 'active',
    ...extra,
  }
}

function makeSection(id, kind, items, extra = {}) {
  return {
    id,
    kind,
    label: id,
    collapsed: false,
    items,
    emptyDroppable: false,
    ...extra,
  }
}

test('toggleSidebarMultiSelect adds, removes, updates anchor, and resets when empty', () => {
  let state = createEmptySidebarMultiSelect()
  assert.equal(state.selectedKeys.size, 0)
  assert.equal(state.anchorKey, undefined)

  state = toggleSidebarMultiSelect(state, 'openai::a')
  assert.deepEqual([...state.selectedKeys], ['openai::a'])
  assert.equal(state.anchorKey, 'openai::a')

  state = toggleSidebarMultiSelect(state, 'openai::b')
  assert.deepEqual([...state.selectedKeys], ['openai::a', 'openai::b'])
  assert.equal(state.anchorKey, 'openai::b')

  // Removing the current anchor keeps remaining selection and clears anchor
  state = toggleSidebarMultiSelect(state, 'openai::b')
  assert.deepEqual([...state.selectedKeys], ['openai::a'])
  assert.equal(state.anchorKey, undefined)

  // Removing the last item resets cleanly
  state = toggleSidebarMultiSelect(state, 'openai::a')
  assert.equal(state.selectedKeys.size, 0)
  assert.equal(state.anchorKey, undefined)
})

test('rangeSelectSidebarMultiSelect selects forward, backward, with fallback anchor, and handles missing keys', () => {
  const ordered = ['k1', 'k2', 'k3', 'k4', 'k5']
  const empty = createEmptySidebarMultiSelect()

  // Fallback anchor when state has no anchor
  const fwd = rangeSelectSidebarMultiSelect(empty, 'k4', ordered, 'k2')
  assert.deepEqual([...fwd.selectedKeys].sort(), ['k2', 'k3', 'k4'])
  assert.equal(fwd.anchorKey, 'k2')

  // Backward range using existing anchor
  const bwd = rangeSelectSidebarMultiSelect(fwd, 'k1', ordered)
  assert.deepEqual([...bwd.selectedKeys].sort(), ['k1', 'k2', 'k3', 'k4'])
  assert.equal(bwd.anchorKey, 'k2')

  // Missing target falls back to selecting target and resetting anchor
  const missing = rangeSelectSidebarMultiSelect(empty, 'kX', ordered, 'k2')
  assert.deepEqual([...missing.selectedKeys], ['kX'])
  assert.equal(missing.anchorKey, 'kX')

  // Missing anchor in ordered list falls back cleanly
  const missingAnchor = rangeSelectSidebarMultiSelect({ selectedKeys: new Set(['kZ']), anchorKey: 'kZ' }, 'k3', ordered)
  assert.deepEqual([...missingAnchor.selectedKeys].sort(), ['k3', 'kZ'])
  assert.equal(missingAnchor.anchorKey, 'k3')
})

test('pruneSidebarMultiSelect drops invisible keys, clears missing anchor, and preserves identity when unchanged', () => {
  const empty = createEmptySidebarMultiSelect()
  assert.equal(pruneSidebarMultiSelect(empty, new Set(['k1'])), empty)

  const state = { selectedKeys: new Set(['k1', 'k2']), anchorKey: 'k2' }
  assert.equal(pruneSidebarMultiSelect(state, new Set(['k1', 'k2', 'k3'])), state)

  const pruned = pruneSidebarMultiSelect(state, new Set(['k1']))
  assert.deepEqual([...pruned.selectedKeys], ['k1'])
  assert.equal(pruned.anchorKey, undefined)

  const cleared = pruneSidebarMultiSelect(state, new Set(['k9']))
  assert.equal(cleared.selectedKeys.size, 0)
  assert.equal(cleared.anchorKey, undefined)
})

test('collectVisibleSessionKeys flattens flat & nested sections, dedupes, ignores hiddenItems, and respects expandedOnly', () => {
  const sections = [
    makeSection('__pinned__', 'pinned', [makeSession('p1')], { hiddenItems: [makeSession('ph')] }),
    makeSection('custom:a', 'custom', [makeSession('a1'), makeSession('p1')], {
      collapsed: true,
      hiddenItems: [makeSession('ah')],
    }),
    makeSection('__projects_root__', 'project-root', [], {
      children: [
        makeSection('project:x', 'project', [makeSession('x1'), makeSession('x2')], {
          hiddenItems: [makeSession('xh')],
        }),
        makeSection('project:y', 'project', [makeSession('y1')], { collapsed: true }),
      ],
    }),
  ]

  assert.deepEqual(collectVisibleSessionKeys(sections), [
    key(makeRef('p1')),
    key(makeRef('a1')),
    key(makeRef('x1')),
    key(makeRef('x2')),
    key(makeRef('y1')),
  ])
  assert.deepEqual(collectVisibleSessionKeys(sections, { expandedOnly: true }), [
    key(makeRef('p1')),
    key(makeRef('x1')),
    key(makeRef('x2')),
  ])
})

test('batch org mutations apply atomically with tag deduplication and full input immutability', () => {
  const r1 = makeRef('s1')
  const r2 = makeRef('s2')
  const r3 = makeRef('s3')

  const created = createGroup(emptyOrganizationState(), 'Existing', () => 'grp-existing')
  let baseOrg = created.state
  baseOrg = setSessionTags(baseOrg, r1, ['Alpha', 'Beta'])
  const snapshot = structuredClone(baseOrg)

  // Batch hide
  const hidden = applyBatchHideSessions(baseOrg, [r1, r2])
  assert.equal(hidden.sessions[key(r1)].hidden, true)
  assert.equal(hidden.sessions[key(r2)].hidden, true)
  assert.equal(hidden.sessions[key(r3)], undefined)
  assert.deepEqual(baseOrg, snapshot)

  // Batch move to existing group
  const moved = applyBatchSetSessionGroup(
    baseOrg,
    [
      { ref: r1, hasNativeBucket: false },
      { ref: r2, hasNativeBucket: true },
    ],
    'grp-existing',
  )
  assert.equal(moved.sessions[key(r1)].groupId, 'grp-existing')
  assert.equal(moved.sessions[key(r2)].groupId, 'grp-existing')

  // Unknown groupId is a safe no-op
  assert.equal(
    applyBatchSetSessionGroup(baseOrg, [{ ref: r1, hasNativeBucket: false }], 'missing-group'),
    baseOrg,
  )

  // Batch ungroup marks native-bucket sessions unassignedGroup: true
  const ungrouped = applyBatchSetSessionGroup(
    moved,
    [
      { ref: r1, hasNativeBucket: false },
      { ref: r2, hasNativeBucket: true },
    ],
    null,
  )
  assert.equal(ungrouped.sessions[key(r1)].groupId, undefined)
  assert.equal(ungrouped.sessions[key(r1)].unassignedGroup, undefined)
  assert.equal(ungrouped.sessions[key(r2)].groupId, undefined)
  assert.equal(ungrouped.sessions[key(r2)].unassignedGroup, true)

  // Batch create group & move
  const createdAndMoved = applyBatchCreateGroupAndMove(
    baseOrg,
    '  Sprint 1  ',
    [
      { ref: r1, hasNativeBucket: false },
      { ref: r3, hasNativeBucket: false },
    ],
    () => 'grp-sprint',
  )
  assert.equal(createdAndMoved.groups.some(g => g.id === 'grp-sprint' && g.name === 'Sprint 1'), true)
  assert.equal(createdAndMoved.sessions[key(r1)].groupId, 'grp-sprint')
  assert.equal(createdAndMoved.sessions[key(r3)].groupId, 'grp-sprint')
  assert.equal(applyBatchCreateGroupAndMove(baseOrg, '   ', [{ ref: r1, hasNativeBucket: false }]), baseOrg)

  // Batch add tag trims, preserves existing tags, and dedupes case-insensitively
  const tagged = applyBatchAddSessionTag(baseOrg, [r1, r2], '  beta  ')
  assert.deepEqual(tagged.sessions[key(r1)].tags, ['Alpha', 'Beta'])
  assert.deepEqual(tagged.sessions[key(r2)].tags, ['beta'])
  assert.equal(applyBatchAddSessionTag(baseOrg, [r1], '   '), baseOrg)

  // Original org remained untouched throughout
  assert.deepEqual(baseOrg, snapshot)
})
