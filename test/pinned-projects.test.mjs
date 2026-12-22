import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const {
  buildConversationSections,
  emptyOrganizationState,
  isProjectPinned,
  normalizePinnedProjectKey,
  PINNED_SECTION_ID,
  PROJECTS_ROOT_SECTION_ID,
  toggleProjectPin,
} = await import('../src/organization.ts')
const { OrganizationStore } = await import('../src/organization-store.ts')
const { applyDisplayRulesToSections } = await import('../src/sidebar-display-rules.ts')

const t = key => key

const makeSession = (id, title, projectName, opts = {}) => ({
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: opts.providerId ?? 'openai', remoteSessionId: id },
  hostId: opts.hostId ?? 'openai',
  model: { providerId: opts.providerId ?? 'openai', modelId: 'gpt-6.1-sol' },
  state: 'idle',
  title,
  cwd: `/projects/${projectName}`,
  projectName,
  ...(opts.nativePinned ? { pinned: true } : {}),
})

test('normalizePinnedProjectKey, isProjectPinned, and toggleProjectPin manage project pins cleanly', () => {
  assert.equal(normalizePinnedProjectKey('  project:CordisXMono  '), 'cordisxmono')
  assert.equal(normalizePinnedProjectKey('miniapp-mono'), 'miniapp-mono')
  assert.equal(normalizePinnedProjectKey('   '), '')

  let state = emptyOrganizationState()
  assert.equal(isProjectPinned(state, 'cordisxmono'), false)

  state = toggleProjectPin(state, 'project:CordisXMono')
  assert.deepEqual(state.pinnedProjects, ['cordisxmono'])
  assert.equal(isProjectPinned(state, 'cordisxmono'), true)
  assert.equal(isProjectPinned(state, 'project:cordisxmono'), true)

  state = toggleProjectPin(state, 'miniapp-mono')
  assert.deepEqual(state.pinnedProjects, ['miniapp-mono', 'cordisxmono'])

  state = toggleProjectPin(state, 'project:miniapp-mono')
  assert.deepEqual(state.pinnedProjects, ['cordisxmono'])

  state = toggleProjectPin(state, 'cordisxmono')
  assert.equal(Object.hasOwn(state, 'pinnedProjects'), false)
  assert.equal(isProjectPinned(state, 'cordisxmono'), false)
})

test('buildConversationSections lifts pinned projects into PINNED_SECTION_ID in custom mode', () => {
  const sessions = [
    makeSession('s1', 'Pull Latest Code', 'cordisxmono'),
    makeSession('s2', 'Miniapp Fix', 'miniapp-mono'),
    makeSession('s3', 'Other Task', 'sandbox'),
    makeSession('s4', 'Pinned Single', 'sandbox', { nativePinned: true }),
  ]
  let org = emptyOrganizationState()
  org = toggleProjectPin(org, 'project:cordisxmono')
  org = toggleProjectPin(org, 'project:miniapp-mono')

  const sections = buildConversationSections({
    sessions,
    org,
    models: [],
    t,
  })
  assert.equal(sections[0]?.id, PINNED_SECTION_ID)
  assert.deepEqual(sections[0]?.items.map(s => s.ref.remoteSessionId), ['s4'])
  assert.deepEqual(sections[0]?.children?.map(c => c.label), ['miniapp-mono', 'cordisxmono'])

  const projectsRoot = sections.find(s => s.id === PROJECTS_ROOT_SECTION_ID)
  assert.ok(projectsRoot)
  assert.deepEqual(projectsRoot.children?.map(c => c.label), ['sandbox'])

  org = toggleProjectPin(org, 'sandbox')
  const allPinned = buildConversationSections({ sessions, org, models: [], t })
  assert.equal(allPinned.find(s => s.id === PROJECTS_ROOT_SECTION_ID), undefined)
  assert.deepEqual(allPinned[0]?.children?.map(c => c.label), ['sandbox', 'miniapp-mono', 'cordisxmono'])
})

test('buildConversationSections lifts pinned projects into PINNED_SECTION_ID in project mode', () => {
  const sessions = [
    makeSession('s1', 'Pull Latest Code', 'cordisxmono'),
    makeSession('s2', 'Other Task', 'sandbox'),
  ]
  const org = toggleProjectPin({ ...emptyOrganizationState(), groupMode: 'project' }, 'cordisxmono')
  const sections = buildConversationSections({ sessions, org, models: [], t })
  assert.equal(sections[0]?.id, PINNED_SECTION_ID)
  assert.equal(sections[0]?.items.length, 0)
  assert.deepEqual(sections[0]?.children?.map(c => c.label), ['cordisxmono'])
  assert.deepEqual(sections.slice(1).map(s => s.label), ['sandbox'])
})

test('OrganizationStore round-trips pinnedProjects cleanly', async () => {
  let snapshot
  const docs = {
    async load() {
      return snapshot ? { status: 'loaded', snapshot } : { status: 'missing' }
    },
    async replace(input) {
      snapshot = {
        schemaVersion: input.schemaVersion,
        revision: (snapshot?.revision ?? 0) + 1,
        value: input.value,
      }
      return { status: 'accepted', snapshot }
    },
  }
  const store = await OrganizationStore.open(docs)
  await store.mutate(state => toggleProjectPin(toggleProjectPin(state, 'cordisxmono'), 'project:MiniApp-Mono'))
  assert.deepEqual(snapshot.value.pinnedProjects, ['miniapp-mono', 'cordisxmono'])

  const reloaded = await OrganizationStore.open(docs)
  assert.deepEqual(reloaded.state.pinnedProjects, ['miniapp-mono', 'cordisxmono'])
})

test('applyDisplayRulesToSections keeps PINNED_SECTION_ID items and children filtered independently', () => {
  const sessions = [
    makeSession('s1', 'Keep Me', 'cordisxmono'),
    makeSession('s2', 'Hide Me', 'secret-proj'),
    makeSession('s3', 'Pinned Single', 'other', { nativePinned: true }),
  ]
  let org = emptyOrganizationState()
  org = toggleProjectPin(org, 'cordisxmono')
  org = toggleProjectPin(org, 'secret-proj')

  const sections = buildConversationSections({ sessions, org, models: [], t })
  const result = applyDisplayRulesToSections({
    sections,
    rules: [{
      id: 'r1',
      target: 'group',
      action: 'hide',
      match: 'exact',
      pattern: 'secret-proj',
      enabled: true,
    }],
    mode: 'blacklist',
    org,
    runtimeTargets: [],
  })
  const pinned = result.sections.find(s => s.id === PINNED_SECTION_ID)
  assert.ok(pinned)
  assert.deepEqual(pinned.items.map(s => s.ref.remoteSessionId), ['s3'])
  assert.deepEqual(pinned.children?.map(c => c.label), ['cordisxmono'])
})
