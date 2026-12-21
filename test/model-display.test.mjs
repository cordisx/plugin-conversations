import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import './source-imports.mjs'

const {
  buildProviderModelDisplayMap,
  cleanAccountIdentifier,
  extractModelMatchHint,
  formatDescriptorModelDisplay,
  formatModelDisplay,
  formatModelTriggerLabel,
} = await import('../src/model-display.ts')
const { buildSessionStatusIndicator } = await import('../src/session-status.ts')
const { messages } = await import('../src/locales.ts')

async function loadFilterMenuItems() {
  const source = await readFile(new URL('../src/searchable-menu.tsx', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
  const cleaned = compiled
    .replace(/import[^\n]+;\n?/gu, '')
    .replace(/const HOST_SEARCHABLE_MENU_KEY[\s\S]*?return resolveHostSearchableMenu\(\) !== undefined;\n\}/u, '')
    .replace(/function DisclosureChevron[\s\S]*$/u, '')
  const mod = await import(`data:text/javascript;base64,${Buffer.from(cleaned).toString('base64')}`)
  return mod.filterMenuItems
}

const filterMenuItems = await loadFilterMenuItems()

test('formatModelDisplay parses FakeModel hash-scoped IDs into clean model name and account badge', () => {
  const aiden = formatModelDisplay({
    providerId: 'fm-aiden',
    modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
    label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
  })
  assert.equal(aiden.modelName, 'gpt-6.1-terra')
  assert.equal(aiden.account, 'fengzili-4188')
  assert.equal(aiden.rawAccount, 'aiden-fengzili-4188')
  assert.equal(aiden.channel, 'aiden')
  assert.equal(aiden.disambiguatedLabel, 'gpt-6.1-terra (fengzili-4188)')
  assert.equal(
    aiden.fullIdentity,
    'gpt-6.1-terra · fengzili-4188 (fm-aiden / fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra)',
  )

  const traex = formatModelDisplay({
    providerId: 'fm-traex',
    modelId: 'fm-1dfff787aee618c2e446c911/traex/traex-fengzili-4188/deepseek-v4-pro',
    label: 'fm-1dfff787aee618c2e446c911/traex/traex-fengzili-4188/deepseek-v4-pro',
  })
  assert.equal(traex.modelName, 'deepseek-v4-pro')
  assert.equal(traex.account, 'fengzili-4188')
  assert.equal(traex.channel, 'traex')

  const localAdmin = formatModelDisplay({
    providerId: 'fm-aiden',
    modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-sol',
    label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-sol',
  })
  assert.equal(localAdmin.modelName, 'gpt-6.1-sol')
  assert.equal(localAdmin.account, 'local:admin')
  assert.equal(localAdmin.rawAccount, 'aiden-local-fakemodel-admin')

  const ark = formatModelDisplay({
    providerId: 'fm-bytedance-ark',
    modelId: 'fm-1dfff787aee618c2e446c911/bytedance-ark/prod-project/gpt-6.1-sol',
  })
  assert.equal(ark.modelName, 'gpt-6.1-sol')
  assert.equal(ark.account, 'prod-project')

  const doubao = formatModelDisplay({
    providerId: 'fm-doubao',
    modelId: 'fm-1dfff787aee618c2e446c911/doubao/doubao-team-alpha/doubao-seed-1-6',
  })
  assert.equal(doubao.modelName, 'doubao-seed-1-6')
  assert.equal(doubao.account, 'team-alpha')

  const servicePrefixed = formatModelDisplay({
    providerId: 'fm-aiden',
    modelId: 'fm-aiden::fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
  })
  assert.equal(servicePrefixed.modelName, 'gpt-6.1-terra')
  assert.equal(servicePrefixed.account, 'fengzili-4188')
})

test('formatModelDisplay handles multi-slash models, channel-scoped IDs, and redundant provider prefixes', () => {
  // Multi-slash model under aggregator preserves upstream vendor qualification.
  const openrouter = formatModelDisplay({
    providerId: 'fm-openrouter',
    modelId: 'fm-1dfff787aee618c2e446c911/openrouter/my-acct/anthropic/claude-sonnet-4',
  })
  assert.equal(openrouter.modelName, 'anthropic/claude-sonnet-4')
  assert.equal(openrouter.account, 'my-acct')

  // Multi-slash model where inner prefix duplicates channel strips the redundant channel prefix.
  const arkDup = formatModelDisplay({
    providerId: 'fm-bytedance-ark',
    modelId: 'fm-1dfff787aee618c2e446c911/bytedance-ark/my-project/bytedance-ark/gpt-6.1-sol',
  })
  assert.equal(arkDup.modelName, 'gpt-6.1-sol')
  assert.equal(arkDup.account, 'my-project')

  // Non-hash 3-segment scoped ID `<providerType>/<account>/<model>`.
  const channelScoped = formatModelDisplay({
    providerId: 'aiden',
    modelId: 'aiden/aiden-fengzili-4188/gpt-6.1-terra',
  })
  assert.equal(channelScoped.modelName, 'gpt-6.1-terra')
  assert.equal(channelScoped.account, 'fengzili-4188')

  // 2-segment ID strips prefix only when redundant with active provider.
  const arkShort = formatModelDisplay({
    providerId: 'fm-ark',
    modelId: 'bytedance-ark/gpt-6.1-sol',
  })
  assert.equal(arkShort.modelName, 'gpt-6.1-sol')
  assert.equal(arkShort.account, undefined)

  const openrouterPlain = formatModelDisplay({
    providerId: 'openrouter',
    modelId: 'anthropic/claude-sonnet-4',
  })
  assert.equal(openrouterPlain.modelName, 'anthropic/claude-sonnet-4')
  assert.equal(openrouterPlain.account, undefined)
})

test('formatModelDisplay keeps plain model IDs and curated human labels intact', () => {
  const plainTerra = formatModelDisplay({ providerId: 'openai', modelId: 'gpt-6.1-terra' })
  assert.equal(plainTerra.modelName, 'gpt-6.1-terra')
  assert.equal(plainTerra.account, undefined)
  assert.equal(plainTerra.disambiguatedLabel, 'gpt-6.1-terra')
  assert.equal(plainTerra.fullIdentity, 'gpt-6.1-terra (openai / gpt-6.1-terra)')

  const plainGemini = formatModelDisplay({ providerId: 'gemini', modelId: 'gemini-4-neon' })
  assert.equal(plainGemini.modelName, 'gemini-4-neon')
  assert.equal(plainGemini.account, undefined)

  const curated = formatModelDisplay({
    providerId: 'openai',
    modelId: 'gpt-5.4',
    label: 'GPT-5.4',
  })
  assert.equal(curated.modelName, 'GPT-5.4')
  assert.equal(curated.account, undefined)
  assert.equal(curated.fullIdentity, 'GPT-5.4 (openai / gpt-5.4)')

  // Curated label paired with FakeModel scoped modelId keeps the curated label AND extracts account.
  const curatedScoped = formatModelDisplay({
    providerId: 'fm-aiden',
    modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
    label: 'GPT-6.1 Terra',
  })
  assert.equal(curatedScoped.modelName, 'GPT-6.1 Terra')
  assert.equal(curatedScoped.account, 'fengzili-4188')
})

test('cleanAccountIdentifier strips redundant prefixes without ever producing an empty label', () => {
  assert.equal(cleanAccountIdentifier('aiden-fengzili-4188', 'aiden', 'fm-aiden'), 'fengzili-4188')
  assert.equal(cleanAccountIdentifier('aiden-local-fakemodel-admin', 'aiden', 'fm-aiden'), 'local:admin')
  assert.equal(cleanAccountIdentifier('fakemodel-ops', 'aiden', 'fm-aiden'), 'ops')
  assert.equal(cleanAccountIdentifier('ark-team-prod', 'bytedance-ark', 'fm-bytedance-ark'), 'team-prod')
  assert.equal(cleanAccountIdentifier('aiden', 'aiden', 'fm-aiden'), 'aiden')
  assert.equal(cleanAccountIdentifier('local-fakemodel', 'aiden', 'fm-aiden'), 'local')
})

test('buildProviderModelDisplayMap disambiguates multi-account models in trigger pill while keeping unique models compact', () => {
  const models = [
    {
      hostId: 'h1',
      ref: {
        providerId: 'fm-aiden',
        modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
      },
      label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
    },
    {
      hostId: 'h1',
      ref: {
        providerId: 'fm-aiden',
        modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-terra',
      },
      label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-terra',
    },
    {
      hostId: 'h1',
      ref: {
        providerId: 'fm-aiden',
        modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
      },
      label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
    },
  ]

  const { byKey, ambiguousModelNames } = buildProviderModelDisplayMap(models)
  assert.equal(ambiguousModelNames.has('gpt-6.1-terra'), true)
  assert.equal(ambiguousModelNames.has('gpt-6.1-sol'), false)

  const terraFengzili = byKey.get(JSON.stringify(['h1', 'fm-aiden', models[0].ref.modelId]))
  const terraAdmin = byKey.get(JSON.stringify(['h1', 'fm-aiden', models[1].ref.modelId]))
  const solFengzili = byKey.get(JSON.stringify(['h1', 'fm-aiden', models[2].ref.modelId]))

  assert.equal(formatModelTriggerLabel(terraFengzili, ambiguousModelNames), 'gpt-6.1-terra (fengzili-4188)')
  assert.equal(formatModelTriggerLabel(terraAdmin, ambiguousModelNames), 'gpt-6.1-terra (local:admin)')
  // Unique model in the provider list stays compact in the trigger pill while retaining its account badge in the list.
  assert.equal(formatModelTriggerLabel(solFengzili, ambiguousModelNames), 'gpt-6.1-sol')
  assert.equal(solFengzili.account, 'fengzili-4188')
})

test('filterMenuItems matches formatted model name, cleaned account, raw account, and raw modelId', () => {
  const models = [
    {
      hostId: 'h1',
      ref: {
        providerId: 'fm-aiden',
        modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
      },
      label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
    },
    {
      hostId: 'h1',
      ref: {
        providerId: 'fm-aiden',
        modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-sol',
      },
      label: 'fm-1dfff787aee618c2e446c911/aiden/aiden-local-fakemodel-admin/gpt-6.1-sol',
    },
  ]

  const items = models.map(model => {
    const formatted = formatDescriptorModelDisplay(model)
    return {
      id: model.ref.modelId,
      label: formatted.modelName,
      description: formatted.account,
      searchText: [...formatted.searchTerms, model.hostId],
    }
  })

  assert.deepEqual(filterMenuItems(items, 'terra').map(i => i.label), ['gpt-6.1-terra'])
  assert.deepEqual(filterMenuItems(items, 'fengzili').map(i => i.label), ['gpt-6.1-terra'])
  assert.deepEqual(filterMenuItems(items, 'local:admin').map(i => i.label), ['gpt-6.1-sol'])
  assert.deepEqual(filterMenuItems(items, 'fakemodel-admin').map(i => i.label), ['gpt-6.1-sol'])
  assert.deepEqual(filterMenuItems(items, 'sol admin').map(i => i.label), ['gpt-6.1-sol'])
  assert.deepEqual(filterMenuItems(items, 'fm-1dfff787').map(i => i.label), ['gpt-6.1-terra', 'gpt-6.1-sol'])
})

test('buildSessionStatusIndicator formats FakeModel model IDs cleanly in status tooltips', () => {
  const dict = messages(0)
  const t = key => dict[key] ?? key
  const indicator = buildSessionStatusIndicator({
    session: {
      ref: { providerId: 'fm-aiden', remoteSessionId: 's1' },
      hostId: 'h1',
      state: 'active',
      title: 'Test',
      model: {
        providerId: 'fm-aiden',
        modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-terra',
      },
    },
    runtimeName: 'Codex',
    t,
  })
  assert.equal(indicator.modelId, 'gpt-6.1-terra (fengzili-4188)')
  assert.ok(indicator.titleText.includes('gpt-6.1-terra (fengzili-4188)'))
  assert.ok(!indicator.titleText.includes('fm-1dfff787'))
})

test('extractModelMatchHint extracts providerHint, channel, account, and clean model leaf', () => {
  assert.deepEqual(
    extractModelMatchHint({
      providerId: 'fakemodel_aiden_dev',
      modelId: 'fm-aiden::fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
    }),
    {
      providerHint: 'fm-aiden',
      channel: 'aiden',
      account: 'fengzili-4188',
      rawAccount: 'aiden-fengzili-4188',
      modelLeaf: 'gpt-6.1-sol',
    },
  )
  assert.deepEqual(
    extractModelMatchHint({
      providerId: 'legacy_gw',
      modelId: 'openai::gpt-5.4',
    }),
    {
      providerHint: 'openai',
      modelLeaf: 'gpt-5.4',
    },
  )
  assert.deepEqual(
    extractModelMatchHint({
      providerId: 'fm-aiden',
      modelId: 'fm-de2e6585b57af6e4463ecf59/aiden/aiden-local-fakemodel-admin/gpt-6.1-sol',
    }),
    {
      channel: 'aiden',
      account: 'local:admin',
      rawAccount: 'aiden-local-fakemodel-admin',
      modelLeaf: 'gpt-6.1-sol',
    },
  )
})

test('model/effort popover omits provider-default stop/text, displays effective default effort, and removes continuation hint', async () => {
  const [effortSrc, toolbarSrc, createMenusSrc, localesSrc, searchableSrc] = await Promise.all([
    readFile(new URL('../src/reasoning-effort.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/locales.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/searchable-menu.tsx', import.meta.url), 'utf8'),
  ])

  // Slider and header never inject synthetic provider.default copy; they display the resolved effective effort.
  assert.doesNotMatch(effortSrc, /t\('provider\.default'\)/u)
  assert.match(
    effortSrc,
    /const displayedValue = resolveDisplayedReasoningEffort\(\{ value, efforts, defaultEffort \}\)/u,
  )
  assert.match(effortSrc, /const currentLabel = displayedValue \? effortDisplayLabel\(displayedValue, t\) : undefined/u)
  assert.doesNotMatch(effortSrc, /cx-model-effort-header/u)
  assert.match(
    effortSrc,
    /const controlsTitle = currentLabel \? `\$\{t\('effort'\)\}: \$\{currentLabel\}` : t\('effort'\)/u,
  )
  assert.match(toolbarSrc, /defaultEffort=\{advertisedDefaultEffort\(selectedModel, effortPolicy\.efforts\)\}/u)
  assert.match(createMenusSrc, /defaultEffort=\{advertisedDefaultEffort\(selectedModel, efforts\)\}/u)

  // Unsolicited continuation next-send hint below slider is removed.
  assert.doesNotMatch(toolbarSrc, /effort\.continuation\.note/u)
  assert.doesNotMatch(localesSrc, /将在下次发送创建接续会话时应用/u)
  assert.doesNotMatch(localesSrc, /Applied when creating the continued chat on next send/u)

  // SearchableMenu renders account badges on both collapsed disclosure and option rows.
  assert.match(searchableSrc, /cx-model-disclosure-meta/u)
  assert.match(searchableSrc, /cx-model-option-account/u)
})
