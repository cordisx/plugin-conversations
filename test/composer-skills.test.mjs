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
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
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
const {
  applySkillSelection,
  detectActiveSkillTrigger,
  fetchWorkspaceSkills,
  filterWorkspaceSkills,
  hasWorkspaceSkillsBridge,
  highlightSkillNameMatch,
  HOST_WORKSPACE_SKILLS_BRIDGE_KEY,
  inferComposerSkillRuntimeId,
  normalizeWorkspaceSkillEntry,
  readCachedWorkspaceSkills,
  resetWorkspaceSkillsCacheForTests,
  resolveSkillMenuKeyAction,
} = await import('../src/composer-skills.ts')
const { ComposerSkillMenu } = await import('../src/composer-skill-menu.tsx')
const { resolveSessionSkillRuntimeId } = await import('../src/use-composer-skills.ts')
const { messages } = await import('../src/locales.ts')
const { skillStrings } = await import('../src/locales-skills.ts')

const SAMPLE_SKILLS = [
  {
    name: 'cordisx-plugin-development',
    description: 'Assess feasibility and build or debug CordisX plugins safely.',
    scope: 'workspace',
    sourceDir: '.agents',
    relativePath: '.agents/skills/cordisx-plugin-development/SKILL.md',
  },
  {
    name: 'codex-review',
    description: 'Run structured code review checks with Codex conventions.',
    scope: 'workspace',
    sourceDir: '.codex',
    relativePath: '.codex/skills/codex-review/SKILL.md',
  },
  {
    name: 'claude-refactor',
    description: 'Refactor TypeScript modules while preserving strict invariants.',
    scope: 'user',
    sourceDir: '.claude',
    relativePath: '~/.claude/skills/claude-refactor/SKILL.md',
  },
  {
    name: 'lark-doc',
    description: 'Read, create, and edit Feishu / Lark cloud documents and wikis.',
    scope: 'user',
    sourceDir: '.claude-code',
    relativePath: '~/.claude-code/skills/lark-doc/SKILL.md',
  },
  {
    name: 'cordisx',
    description: 'Route and complete CordisX requests from one entry point.',
    scope: 'user',
    sourceDir: '.agents',
    relativePath: '~/.agents/skills/cordisx/SKILL.md',
  },
]

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

test('detectActiveSkillTrigger activates on / and $ at start-of-line or after whitespace', () => {
  // Start-of-line triggers
  assert.deepEqual(detectActiveSkillTrigger('/', 1), { trigger: '/', start: 0, end: 1, query: '' })
  assert.deepEqual(detectActiveSkillTrigger('$', 1), { trigger: '$', start: 0, end: 1, query: '' })
  assert.deepEqual(detectActiveSkillTrigger('/cor', 4), { trigger: '/', start: 0, end: 4, query: 'cor' })
  assert.deepEqual(detectActiveSkillTrigger('$lark-doc', 9), { trigger: '$', start: 0, end: 9, query: 'lark-doc' })

  // Preceded by space, newline, or tab
  assert.deepEqual(detectActiveSkillTrigger('please use /cordisx', 19), {
    trigger: '/',
    start: 11,
    end: 19,
    query: 'cordisx',
  })
  assert.deepEqual(detectActiveSkillTrigger('line1\n$codex', 12), {
    trigger: '$',
    start: 6,
    end: 12,
    query: 'codex',
  })
  assert.deepEqual(detectActiveSkillTrigger('col1\t/claude', 12), {
    trigger: '/',
    start: 5,
    end: 12,
    query: 'claude',
  })

  // Mid-sentence and mid-token caret
  assert.deepEqual(detectActiveSkillTrigger('run /cor before PR', 8), {
    trigger: '/',
    start: 4,
    end: 8,
    query: 'cor',
  })
  assert.deepEqual(detectActiveSkillTrigger('run /cordisx before PR', 8), {
    trigger: '/',
    start: 4,
    end: 12,
    query: 'cor',
  })
})

test('detectActiveSkillTrigger rejects URLs, paths, prices, inline code, and @ mentions', () => {
  // URLs
  assert.equal(detectActiveSkillTrigger('https://foo/bar', 15), undefined)
  assert.equal(detectActiveSkillTrigger('visit https://example.com/docs', 30), undefined)
  assert.equal(detectActiveSkillTrigger('https://foo/bar', 8), undefined)

  // Relative & absolute paths and comments
  assert.equal(detectActiveSkillTrigger('src/app.ts', 10), undefined)
  assert.equal(detectActiveSkillTrigger('inspect a/b', 11), undefined)
  assert.equal(detectActiveSkillTrigger('/Users/alice/repo', 17), undefined)
  assert.equal(detectActiveSkillTrigger('/Users/alice/repo', 6), undefined)
  assert.equal(detectActiveSkillTrigger('//comment', 9), undefined)

  // Prices and non-whitespace-preceded $
  assert.equal(detectActiveSkillTrigger('100$', 4), undefined)
  assert.equal(detectActiveSkillTrigger('foo$bar', 7), undefined)
  assert.equal(detectActiveSkillTrigger('costs $100', 10), undefined)
  assert.equal(detectActiveSkillTrigger('price $19.99', 12), undefined)
  assert.equal(detectActiveSkillTrigger('$$x^2$$', 7), undefined)

  // Inline code and fenced code blocks
  assert.equal(detectActiveSkillTrigger('`/cordisx`', 9), undefined)
  assert.equal(detectActiveSkillTrigger('`run /cordisx', 13), undefined)
  assert.equal(detectActiveSkillTrigger('```\n/cordisx', 12), undefined)
  // Outside closed inline code or closed fence SHOULD activate
  assert.deepEqual(detectActiveSkillTrigger('`code` /cor', 11), {
    trigger: '/',
    start: 7,
    end: 11,
    query: 'cor',
  })
  assert.deepEqual(detectActiveSkillTrigger('```\ncode\n```\n$cor', 17), {
    trigger: '$',
    start: 13,
    end: 17,
    query: 'cor',
  })

  // @ file mentions and invalid selections
  assert.equal(detectActiveSkillTrigger('@src/app.ts', 11), undefined)
  assert.equal(detectActiveSkillTrigger('@cordisx', 8), undefined)
  assert.equal(detectActiveSkillTrigger('/cor', 1, 4), undefined)
  assert.equal(detectActiveSkillTrigger('/cor next', 9), undefined)
  assert.equal(detectActiveSkillTrigger('/foo\x00bar', 8), undefined)
})

test('applySkillSelection preserves trigger character and places cursor right after trailing space', () => {
  assert.deepEqual(
    applySkillSelection('/cor', { trigger: '/', start: 0, end: 4, query: 'cor' }, { name: 'cordisx' }),
    { text: '/cordisx ', caret: 9 },
  )
  assert.deepEqual(
    applySkillSelection('please use $lark', { trigger: '$', start: 11, end: 16, query: 'lark' }, { name: 'lark-doc' }),
    { text: 'please use $lark-doc ', caret: 21 },
  )
  // Avoids double space when followed by existing space
  assert.deepEqual(
    applySkillSelection(
      'run /cor before merge',
      { trigger: '/', start: 4, end: 8, query: 'cor' },
      { name: 'cordisx' },
    ),
    { text: 'run /cordisx before merge', caret: 13 },
  )
  // Preserves following newline cleanly
  assert.deepEqual(
    applySkillSelection('use $cod\nnext line', { trigger: '$', start: 4, end: 8, query: 'cod' }, {
      name: 'codex-review',
    }),
    { text: 'use $codex-review \nnext line', caret: 18 },
  )
  // Mid-token replacement replaces whole token
  assert.deepEqual(
    applySkillSelection(
      'run /cordisx before PR',
      { trigger: '/', start: 4, end: 12, query: 'cor' },
      { name: 'cordisx-plugin-development' },
    ),
    { text: 'run /cordisx-plugin-development before PR', caret: 32 },
  )
})

test('filterWorkspaceSkills ranks workspace & exact/prefix/subsequence matches instantaneously', () => {
  // Empty query places workspace-scoped skills before user-global skills
  const all = filterWorkspaceSkills(SAMPLE_SKILLS, '')
  assert.deepEqual(
    all.map(s => `${s.scope}:${s.name}`),
    [
      'workspace:codex-review',
      'workspace:cordisx-plugin-development',
      'user:claude-refactor',
      'user:cordisx',
      'user:lark-doc',
    ],
  )

  // Exact match beats prefix match
  const exact = filterWorkspaceSkills(SAMPLE_SKILLS, 'cordisx')
  assert.equal(exact[0].name, 'cordisx')
  assert.equal(exact[1].name, 'cordisx-plugin-development')

  // Matches by sourceDir and description
  assert.deepEqual(filterWorkspaceSkills(SAMPLE_SKILLS, '.claude-code').map(s => s.name), ['lark-doc'])
  assert.deepEqual(filterWorkspaceSkills(SAMPLE_SKILLS, 'feishu').map(s => s.name), ['lark-doc'])

  // Subsequence match (`ld` -> `lark-doc`, `cpd` -> `cordisx-plugin-development`)
  assert.ok(filterWorkspaceSkills(SAMPLE_SKILLS, 'cpd').some(s => s.name === 'cordisx-plugin-development'))

  // Highlight segments
  assert.deepEqual(highlightSkillNameMatch('cordisx-plugin', 'DISX'), [
    { text: 'cor', match: false },
    { text: 'disx', match: true },
    { text: '-plugin', match: false },
  ])
})

test('resolveSkillMenuKeyAction handles ArrowUp/ArrowDown/Enter/Tab/Escape safely', () => {
  assert.deepEqual(resolveSkillMenuKeyAction({ key: 'ArrowDown', count: 3, highlightedIndex: 0 }), {
    type: 'highlight',
    index: 1,
  })
  assert.deepEqual(resolveSkillMenuKeyAction({ key: 'ArrowDown', count: 3, highlightedIndex: 2 }), {
    type: 'highlight',
    index: 0,
  })
  assert.deepEqual(resolveSkillMenuKeyAction({ key: 'ArrowUp', count: 3, highlightedIndex: 0 }), {
    type: 'highlight',
    index: 2,
  })
  assert.deepEqual(resolveSkillMenuKeyAction({ key: 'Enter', count: 3, highlightedIndex: 1 }), {
    type: 'select',
    index: 1,
  })
  assert.deepEqual(resolveSkillMenuKeyAction({ key: 'Tab', count: 3, highlightedIndex: 2 }), {
    type: 'select',
    index: 2,
  })
  assert.deepEqual(resolveSkillMenuKeyAction({ key: 'Escape', count: 3, highlightedIndex: 1 }), {
    type: 'close',
  })
  // Modifiers, IME composing, or empty list do not hijack Enter/Tab
  assert.equal(resolveSkillMenuKeyAction({ key: 'Enter', count: 3, highlightedIndex: 0, metaKey: true }), undefined)
  assert.equal(resolveSkillMenuKeyAction({ key: 'Enter', count: 3, highlightedIndex: 0, shiftKey: true }), undefined)
  assert.equal(resolveSkillMenuKeyAction({ key: 'Enter', count: 3, highlightedIndex: 0, isComposing: true }), undefined)
  assert.equal(resolveSkillMenuKeyAction({ key: 'Enter', count: 0, highlightedIndex: 0 }), undefined)
})

test('Host bridge __cordisxPlatformWorkspaceSkillsV1 degrades cleanly when missing and caches per workspacePath', async () => {
  const prev = Reflect.get(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY)
  try {
    Reflect.deleteProperty(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY)
    resetWorkspaceSkillsCacheForTests()

    // Older Host without bridge: graceful unsupported no-op
    assert.equal(hasWorkspaceSkillsBridge(), false)
    assert.deepEqual(await fetchWorkspaceSkills({ workspacePath: '/repo' }), { ok: false, reason: 'unsupported' })

    // Install mock Host bridge
    const calls = []
    Reflect.set(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY, async req => {
      calls.push(req)
      return {
        ok: true,
        skills: [
          ...SAMPLE_SKILLS,
          // Duplicate name (case-insensitive) & invalid entries should be stripped cleanly
          { ...SAMPLE_SKILLS[0], name: 'CORDISX-PLUGIN-DEVELOPMENT' },
          { name: 'bad name with spaces', scope: 'user', sourceDir: '.agents', relativePath: 'x' },
          { name: '', scope: 'user', sourceDir: '.agents', relativePath: 'x' },
        ],
      }
    })

    assert.equal(hasWorkspaceSkillsBridge(), true)
    const first = await fetchWorkspaceSkills({ workspacePath: '/repo/' })
    assert.equal(first.ok, true)
    assert.equal(first.skills.length, SAMPLE_SKILLS.length)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].workspacePath, '/repo/')

    // Normalized cache hit for same workspace path avoids redundant Host call
    const cached = readCachedWorkspaceSkills('/repo')
    assert.ok(cached && cached.fresh)
    const second = await fetchWorkspaceSkills({ workspacePath: '/repo' })
    assert.equal(second.ok, true)
    assert.equal(calls.length, 1)

    // Different workspace path fetches fresh catalog
    await fetchWorkspaceSkills({ workspacePath: '/other-repo' })
    assert.equal(calls.length, 2)
    assert.equal(calls[1].workspacePath, '/other-repo')

    // Omitting workspacePath still queries user-home skills cleanly
    await fetchWorkspaceSkills({})
    assert.equal(calls.length, 3)
    assert.equal('workspacePath' in calls[2], false)

    // Normalization helper rejects malformed records
    assert.equal(normalizeWorkspaceSkillEntry(null), undefined)
    assert.equal(
      normalizeWorkspaceSkillEntry({ name: 'ok', scope: 'invalid', sourceDir: '.agents', relativePath: 'a' }),
      undefined,
    )
  } finally {
    resetWorkspaceSkillsCacheForTests()
    if (prev === undefined) Reflect.deleteProperty(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY)
    else Reflect.set(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY, prev)
  }
})

test('runtime-aware skill discovery infers aliases, forwards runtimeId, and isolates cache on runtime switching', async () => {
  assert.equal(inferComposerSkillRuntimeId('codex'), 'codex')
  assert.equal(inferComposerSkillRuntimeId('openai'), 'codex')
  assert.equal(inferComposerSkillRuntimeId('codex-ssh'), 'codex')
  assert.equal(inferComposerSkillRuntimeId('claude'), 'claude-code')
  assert.equal(inferComposerSkillRuntimeId('claude-code'), 'claude-code')
  assert.equal(inferComposerSkillRuntimeId('claude_code'), 'claude-code')
  assert.equal(inferComposerSkillRuntimeId('agy'), 'agy')
  assert.equal(inferComposerSkillRuntimeId('Antigravity'), 'agy')
  assert.equal(inferComposerSkillRuntimeId('aiden'), 'aiden')
  assert.equal(inferComposerSkillRuntimeId('acp-aiden'), 'aiden')
  assert.equal(inferComposerSkillRuntimeId('dsh'), 'dsh')
  assert.equal(inferComposerSkillRuntimeId('deepseek-harness'), 'dsh')
  assert.equal(inferComposerSkillRuntimeId('unknown-provider'), undefined)
  assert.equal(inferComposerSkillRuntimeId(''), undefined)

  const prev = Reflect.get(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY)
  try {
    resetWorkspaceSkillsCacheForTests()
    const calls = []
    Reflect.set(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY, async req => {
      calls.push(req)
      const rt = inferComposerSkillRuntimeId(req.runtimeId) ?? 'all'
      return {
        ok: true,
        skills: [
          {
            name: `${rt}-skill`,
            description: `Skill for ${rt}`,
            scope: 'workspace',
            sourceDir: rt === 'agy' ? '.gemini/antigravity' : `.${rt}`,
            relativePath: `.${rt}/skills/${rt}-skill/SKILL.md`,
          },
          {
            name: 'shared-skill',
            scope: 'user',
            sourceDir: '.agents',
            relativePath: '~/.agents/skills/shared-skill/SKILL.md',
          },
        ],
      }
    })

    // Fetch for Codex
    const codexRes = await fetchWorkspaceSkills({ workspacePath: '/repo', runtimeId: 'codex' })
    assert.equal(codexRes.ok, true)
    assert.deepEqual(codexRes.skills.map(s => s.name), ['codex-skill', 'shared-skill'])
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0], { workspacePath: '/repo', runtimeId: 'codex', limit: 256 })

    // Switching to Claude Code on the SAME workspacePath misses Codex cache and fetches Claude skills
    const claudeRes = await fetchWorkspaceSkills({ workspacePath: '/repo', runtimeId: 'claude-code' })
    assert.equal(claudeRes.ok, true)
    assert.deepEqual(claudeRes.skills.map(s => s.name), ['claude-code-skill', 'shared-skill'])
    assert.equal(calls.length, 2)
    assert.equal(calls[1].runtimeId, 'claude-code')

    // Canonical alias (`claude`) reuses the cached `claude-code` catalog without extra Host roundtrip
    const claudeAliasCached = readCachedWorkspaceSkills('/repo', 'claude')
    assert.ok(claudeAliasCached && claudeAliasCached.fresh)
    const claudeAliasRes = await fetchWorkspaceSkills({ workspacePath: '/repo', runtimeId: 'claude' })
    assert.equal(claudeAliasRes.ok, true)
    assert.equal(calls.length, 2)

    // Switching to AGY, Aiden, and DSH each get their own isolated cache bucket
    for (const rt of ['agy', 'aiden', 'dsh']) {
      const res = await fetchWorkspaceSkills({ workspacePath: '/repo', runtimeId: rt })
      assert.equal(res.ok, true)
      assert.equal(res.skills[0].name, `${rt}-skill`)
    }
    assert.equal(calls.length, 5)
    assert.deepEqual(calls.map(c => c.runtimeId), ['codex', 'claude-code', 'agy', 'aiden', 'dsh'])

    // Switching back to Codex hits cached Codex catalog immediately
    const codexAgain = await fetchWorkspaceSkills({ workspacePath: '/repo', runtimeId: 'codex' })
    assert.equal(codexAgain.ok, true)
    assert.equal(codexAgain.skills[0].name, 'codex-skill')
    assert.equal(calls.length, 5)
  } finally {
    resetWorkspaceSkillsCacheForTests()
    if (prev === undefined) Reflect.deleteProperty(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY)
    else Reflect.set(globalThis, HOST_WORKSPACE_SKILLS_BRIDGE_KEY, prev)
  }
})

test('resolveSessionSkillRuntimeId prioritizes pending model selection over active session runtime on switch', () => {
  const runtimeTargets = [
    {
      runtimeId: 'codex',
      runtimeLabel: 'Codex',
      model: { hostId: 'host-codex', ref: { providerId: 'openai', modelId: 'gpt-5.4' } },
    },
    {
      runtimeId: 'claude-code',
      runtimeLabel: 'Claude Code',
      model: { hostId: 'host-claude', ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4-6' } },
    },
    {
      runtimeId: 'agy',
      runtimeLabel: 'Antigravity',
      model: { hostId: 'host-agy', ref: { providerId: 'agy', modelId: 'gemini-3' } },
    },
  ]
  const codexChat = {
    ref: { providerId: 'openai', remoteSessionId: 's-1' },
    hostId: 'host-codex',
    runtimeId: 'codex',
    model: { providerId: 'openai', modelId: 'gpt-5.4' },
  }

  // Without pending override, resolves active chat runtime
  assert.equal(resolveSessionSkillRuntimeId({ chat: codexChat, runtimeTargets }), 'codex')

  // Switching composer target model to Claude Code overrides active Codex session runtime immediately
  assert.equal(
    resolveSessionSkillRuntimeId({
      chat: codexChat,
      runtimeTargets,
      selection: { hostId: 'host-claude', providerId: 'anthropic', modelId: 'claude-sonnet-4-6' },
    }),
    'claude-code',
  )

  // Provider inference works even when runtimeTargets have not loaded yet
  assert.equal(
    resolveSessionSkillRuntimeId({
      chat: codexChat,
      selection: { providerId: 'antigravity', modelId: 'gemini-3' },
    }),
    'agy',
  )

  // Falls back to catalogSessions summary before full chat projection arrives
  assert.equal(
    resolveSessionSkillRuntimeId({
      target: { providerId: 'agy', remoteSessionId: 's-2' },
      catalogSessions: [
        {
          ref: { providerId: 'agy', remoteSessionId: 's-2' },
          hostId: 'host-agy',
          runtimeId: 'agy',
          model: { providerId: 'agy', modelId: 'gemini-3' },
        },
      ],
      runtimeTargets,
    }),
    'agy',
  )
})

test('ComposerSkillMenu renders / and $ skill popovers with source pills, workspace badge, and bilingual copy', () => {
  const tZh = makeT(0)
  const tEn = makeT(1)

  for (const key of Object.keys(skillStrings)) {
    assert.ok(tZh(key).length > 0 && tZh(key) !== key, `missing zh copy for ${key}`)
    assert.ok(tEn(key).length > 0 && tEn(key) !== key, `missing en copy for ${key}`)
  }

  const baseController = {
    open: true,
    active: { trigger: '/', start: 0, end: 4, query: 'cor' },
    workspacePath: '/repo',
    skills: SAMPLE_SKILLS,
    loading: false,
    error: false,
    highlightedIndex: 0,
    setHighlightedIndex: () => undefined,
    closeMenu: () => undefined,
    selectSkill: () => undefined,
    handleTextChange: () => undefined,
    handleTextareaChange: () => undefined,
    handleTextareaSelect: () => undefined,
    handleSelectionChange: () => undefined,
    handleComposerKeyDown: () => false,
  }

  const slashHtml = renderToStaticMarkup(
    React.createElement(ComposerSkillMenu, { t: tZh, controller: baseController }),
  )
  assert.match(slashHtml, /data-skill-trigger="\/"/)
  assert.match(slashHtml, /cx-skill-option-match">cor<\/span>/)
  assert.match(slashHtml, /cx-skill-scope-pill" data-scope="workspace">工作区<\/span>/)
  assert.match(slashHtml, /cx-skill-scope-pill" data-scope="user">全局<\/span>/)
  assert.match(slashHtml, /cx-skill-source-pill">\.agents<\/span>/)
  assert.match(slashHtml, /cx-skill-source-pill">\.codex<\/span>/)
  assert.match(slashHtml, /cx-skill-source-pill">\.claude<\/span>/)
  assert.match(slashHtml, /cx-skill-source-pill">\.claude-code<\/span>/)

  const dollarHtml = renderToStaticMarkup(
    React.createElement(ComposerSkillMenu, {
      t: tEn,
      controller: { ...baseController, active: { trigger: '$', start: 0, end: 1, query: '' } },
    }),
  )
  assert.match(dollarHtml, /data-skill-trigger="\$"/)
  assert.match(dollarHtml, /cx-skill-option-prefix" aria-hidden="true">\$<\/span>/)
  assert.match(dollarHtml, /cx-skill-scope-pill" data-scope="workspace">Workspace<\/span>/)
  assert.match(dollarHtml, /cx-skill-scope-pill" data-scope="user">Global<\/span>/)

  // Closed state renders nothing
  const closedHtml = renderToStaticMarkup(
    React.createElement(ComposerSkillMenu, { t: tZh, controller: { ...baseController, open: false } }),
  )
  assert.equal(closedHtml, '')

  // Empty state renders clean status row
  const emptyHtml = renderToStaticMarkup(
    React.createElement(ComposerSkillMenu, { t: tZh, controller: { ...baseController, skills: [] } }),
  )
  assert.match(emptyHtml, /未找到匹配的技能/)
})

test('ChatPane and CreateComposer both wire ComposerSkillMenu alongside @ workspace mentions', async () => {
  const [chatPaneSrc, createComposerSrc] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
  ])
  assert.match(chatPaneSrc, /ComposerSkillMenu/)
  assert.match(chatPaneSrc, /useSessionComposerSkills/)
  assert.match(chatPaneSrc, /selection:\s*activeSelection/)
  assert.match(createComposerSrc, /ComposerSkillMenu/)
  assert.match(createComposerSrc, /useComposerSkills/)
  assert.match(createComposerSrc, /runtimeId:\s*skillRuntimeId/)
  assert.match(createComposerSrc, /suppressed:\s*workspaceMentions\.mode !== 'closed'/)
})
