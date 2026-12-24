import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const {
  emptyOrganizationState,
  PINNED_SECTION_ID,
  toggleSessionPin,
} = await import('../src/organization.ts')
const {
  applyFocusViewToSections,
  buildFocusViewStorageKey,
  FOCUS_VIEW_RECENT_DAYS,
  FOCUS_VIEW_STORAGE_KEY_PREFIX,
  matchesFocusViewSession,
  readPersistedFocusView,
  writePersistedFocusView,
} = await import('../src/sidebar-focus-view.ts')

const DAY_MS = 86_400_000
const NOW_MS = Date.parse('2026-12-25T12:00:00.000Z')
const isoAgo = days => new Date(NOW_MS - days * DAY_MS).toISOString()

function makeSession(id, extra = {}) {
  const providerId = extra.providerId ?? 'openai'
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId, remoteSessionId: id },
    hostId: extra.hostId ?? 'codex-local',
    model: extra.model ?? { providerId, modelId: 'gpt-5.4' },
    cwd: extra.cwd ?? '/repo/demo',
    title: extra.title ?? `Chat ${id}`,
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

function makeMemoryStorage() {
  const map = new Map()
  return {
    map,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
    removeItem: k => {
      map.delete(k)
    },
  }
}

test('matchesFocusViewSession keeps running/waiting, pinned, and <=3d sessions and filters older idle ones', () => {
  assert.equal(FOCUS_VIEW_RECENT_DAYS, 3)
  const localPinnedOld = makeSession('pin-local-old', { updatedAt: isoAgo(30) })
  const org = toggleSessionPin(emptyOrganizationState(), localPinnedOld.ref)

  assert.equal(matchesFocusViewSession(makeSession('recent-0d', { updatedAt: isoAgo(0.2) }), org, NOW_MS), true)
  assert.equal(matchesFocusViewSession(makeSession('recent-3d', { updatedAt: isoAgo(3) }), org, NOW_MS), true)
  assert.equal(
    matchesFocusViewSession(makeSession('created-2d', { updatedAt: isoAgo(20), createdAt: isoAgo(2) }), org, NOW_MS),
    true,
  )
  assert.equal(
    matchesFocusViewSession(makeSession('running-old', { updatedAt: isoAgo(45), status: 'running' }), org, NOW_MS),
    true,
  )
  assert.equal(
    matchesFocusViewSession(makeSession('waiting-old', { updatedAt: isoAgo(45), pendingApproval: true }), org, NOW_MS),
    true,
  )
  assert.equal(matchesFocusViewSession(localPinnedOld, org, NOW_MS), true)
  assert.equal(
    matchesFocusViewSession(makeSession('native-pin-old', { pinned: true, updatedAt: isoAgo(40) }), org, NOW_MS),
    true,
  )
  assert.equal(
    matchesFocusViewSession(
      makeSession('idle-over-3d', { updatedAt: new Date(NOW_MS - 3 * DAY_MS - 1).toISOString() }),
      org,
      NOW_MS,
    ),
    false,
  )
  assert.equal(matchesFocusViewSession(makeSession('idle-15d', { updatedAt: isoAgo(15) }), org, NOW_MS), false)
  assert.equal(matchesFocusViewSession(makeSession('idle-no-ts', {}), org, NOW_MS), false)
})

test('applyFocusViewToSections handles pass-through, pinned preservation, hiddenItems removal, nested children, and org immutability', () => {
  const pinnedOld = makeSession('pin-old', { pinned: true, updatedAt: isoAgo(31) })
  const hiddenInPinned = makeSession('pin-hidden', { pinned: true, updatedAt: isoAgo(40) })
  const workRecent = makeSession('work-recent', { updatedAt: isoAgo(1) })
  const workOld = makeSession('work-old', { updatedAt: isoAgo(8) })
  const workRunOld = makeSession('work-run', { updatedAt: isoAgo(15), status: 'running' })
  const workHidden = makeSession('work-hidden', { updatedAt: isoAgo(1) })
  const staleOld = makeSession('stale-old', { updatedAt: isoAgo(20) })
  const projRecent = makeSession('proj-recent', { updatedAt: isoAgo(2) })
  const projOld = makeSession('proj-old', { updatedAt: isoAgo(12) })

  const org = {
    ...emptyOrganizationState(),
    sidebarRules: {
      mode: 'blacklist',
      rules: [
        {
          id: 'r1',
          enabled: true,
          scope: '__global__',
          target: 'activity',
          match: 'older_than_days',
          pattern: '14',
          action: 'subgroup',
        },
      ],
    },
  }
  const orgSnapshot = structuredClone(org)

  const sections = [
    makeSection(PINNED_SECTION_ID, 'pinned', [pinnedOld], { hiddenItems: [hiddenInPinned] }),
    makeSection('custom:work', 'custom', [workRecent, workOld, workRunOld], { hiddenItems: [workHidden] }),
    makeSection('custom:stale', 'custom', [staleOld], { hiddenItems: [workOld] }),
    makeSection('custom:unloaded-empty', 'custom', [], { expectedCount: 5 }),
    makeSection('__projects_root__', 'project-root', [], {
      children: [
        makeSection('project:active', 'project', [projRecent, projOld], { hiddenItems: [staleOld] }),
        makeSection('project:old', 'project', [projOld]),
      ],
    }),
  ]

  // Disabled returns original sections untouched with hiddenCount 0
  const off = applyFocusViewToSections({ sections, org, enabled: false, nowMs: NOW_MS })
  assert.equal(off.sections, sections)
  assert.equal(off.hiddenCount, 0)

  // Enabled filters sections, keeps pinned intact (dropping hiddenItems), omits empty/unloaded sections
  const on = applyFocusViewToSections({ sections, org, enabled: true, nowMs: NOW_MS })
  assert.equal(on.hiddenCount, 4) // workOld, staleOld, projOld (active), projOld (old)
  assert.deepEqual(on.sections.map(s => s.id), [PINNED_SECTION_ID, 'custom:work', '__projects_root__'])

  const pinnedOut = on.sections.find(s => s.id === PINNED_SECTION_ID)
  assert.deepEqual(pinnedOut.items.map(i => i.ref.remoteSessionId), ['pin-old'])
  assert.equal(pinnedOut.hiddenItems, undefined)

  const workOut = on.sections.find(s => s.id === 'custom:work')
  assert.deepEqual(workOut.items.map(i => i.ref.remoteSessionId), ['work-recent', 'work-run'])
  assert.equal(workOut.hiddenItems, undefined)

  const projRootOut = on.sections.find(s => s.id === '__projects_root__')
  assert.deepEqual(projRootOut.children.map(c => c.id), ['project:active'])
  assert.deepEqual(projRootOut.children[0].items.map(i => i.ref.remoteSessionId), ['proj-recent'])
  assert.equal(projRootOut.children[0].hiddenItems, undefined)

  // Org and org.sidebarRules remain completely immutable
  assert.deepEqual(org, orgSnapshot)
})

test('focus view storage helpers round-trip cleanly and tolerate errors', () => {
  assert.equal(FOCUS_VIEW_STORAGE_KEY_PREFIX, 'cordisx.conversations.focus-view.v1')
  const key = buildFocusViewStorageKey('  host-a  ')
  assert.equal(key, 'cordisx.conversations.focus-view.v1:host-a')

  const store = makeMemoryStorage()
  assert.equal(readPersistedFocusView(key, store), false)
  assert.equal(readPersistedFocusView(undefined, store), false)

  writePersistedFocusView(key, true, store)
  assert.equal(store.getItem(key), 'true')
  assert.equal(readPersistedFocusView(key, store), true)

  store.setItem(key, '1')
  assert.equal(readPersistedFocusView(key, store), true)

  store.setItem(key, 'false')
  assert.equal(readPersistedFocusView(key, store), false)

  writePersistedFocusView(key, false, store)
  assert.equal(store.map.has(key), false)
  assert.equal(readPersistedFocusView(key, store), false)

  const throwingStore = {
    getItem() {
      throw new Error('blocked')
    },
    setItem() {
      throw new Error('quota')
    },
    removeItem() {
      throw new Error('blocked')
    },
  }
  assert.equal(readPersistedFocusView(key, throwingStore), false)
  assert.doesNotThrow(() => writePersistedFocusView(key, true, throwingStore))
  assert.doesNotThrow(() => writePersistedFocusView(key, false, throwingStore))
})
