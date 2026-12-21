import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const Popover = ({ trigger, content, open }) => React.createElement('div', null, trigger, open ? content : null)
export const SearchField = ({ value, onChange, ...rest }) => React.createElement('input', { value, onChange, ...rest })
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
const { ChatToolbar } = await import('../src/chat-toolbar.tsx')
const { CreateTargetMenus } = await import('../src/create-target-menus.tsx')
const { messages } = await import('../src/locales.ts')
const { resolveDefaultExternalTarget } = await import('../src/pending-target-bar.tsx')
const {
  advertisedDefaultEffort,
  buildReasoningSliderOptions,
  ReasoningEffortSection,
  resolveDisplayedReasoningEffort,
} = await import('../src/reasoning-effort.tsx')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const makeModel = ({
  hostId,
  providerId,
  modelId,
  label = modelId,
  isDefault = false,
  features = [
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/medium',
    'reasoning-effort/high',
  ],
}) => ({
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  hostId,
  ref: { providerId, modelId },
  label,
  isDefault,
  features,
})

const makeTarget = ({ runtimeId = 'codex', runtimeLabel = 'Codex', serviceId, serviceLabel, model }) => ({
  runtimeId,
  runtimeLabel,
  serviceId,
  serviceLabel: serviceLabel ?? serviceId,
  model,
})

const FM_AIDEN_FLASH = makeModel({
  hostId: 'codex-local:fm-aiden',
  providerId: 'fm-aiden',
  modelId: 'fm-de2e6585b57af6e4463ecf59/aiden/aiden-local-fakemodel-admin/ark-deepseek-v4.1-flash',
  label: 'ark-deepseek-v4.1-flash-1017',
  isDefault: true,
  features: [
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/medium',
    'reasoning-effort/high',
    'default-reasoning-effort/high',
  ],
})

const FM_AIDEN_SOL = makeModel({
  hostId: 'codex-local:fm-aiden',
  providerId: 'fm-aiden',
  modelId: 'fm-de2e6585b57af6e4463ecf59/aiden/aiden-local-fakemodel-admin/gpt-6.1-sol',
  label: 'gpt-6.1-sol',
  features: [
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/medium',
    'reasoning-effort/high',
    'default-reasoning-effort/low',
  ],
})

const FM_AIDEN_TERRA = makeModel({
  hostId: 'codex-local:fm-aiden',
  providerId: 'fm-aiden',
  modelId: 'fm-de2e6585b57af6e4463ecf59/aiden/aiden-local-fakemodel-admin/gpt-6.1-terra',
  label: 'gpt-6.1-terra',
  features: [
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/medium',
    'reasoning-effort/high',
    'default-reasoning-effort/medium',
  ],
})

const FM_ARK_SOL = makeModel({
  hostId: 'codex-local:fm-bytedance-ark',
  providerId: 'fm-bytedance-ark',
  modelId: 'fm-de2e6585b57af6e4463ecf59/bytedance-ark/ark-team/gpt-6.1-sol',
  label: 'gpt-6.1-sol',
})

const CLAUDE_SOL = makeModel({
  hostId: 'claude-code-local',
  providerId: 'claude-code-local',
  modelId: 'gpt-6.1-sol',
  label: 'gpt-6.1-sol',
})

const RUNTIME_TARGETS = [
  makeTarget({ serviceId: 'fm-aiden', serviceLabel: 'Aiden（fakemodel）', model: FM_AIDEN_FLASH }),
  makeTarget({ serviceId: 'fm-aiden', serviceLabel: 'Aiden（fakemodel）', model: FM_AIDEN_SOL }),
  makeTarget({ serviceId: 'fm-aiden', serviceLabel: 'Aiden（fakemodel）', model: FM_AIDEN_TERRA }),
  makeTarget({ serviceId: 'fm-bytedance-ark', serviceLabel: 'ByteDance Ark', model: FM_ARK_SOL }),
  makeTarget({
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    serviceId: 'claude-code-local',
    serviceLabel: 'Claude Code',
    model: CLAUDE_SOL,
  }),
]

const ALL_MODELS = RUNTIME_TARGETS.map(rt => rt.model)

test('resolveDefaultExternalTarget matches migrated fm-aiden::.../gpt-6.1-sol to new fm-aiden gpt-6.1-sol instead of alphabetical #0', () => {
  const migratedChat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'fakemodel_aiden_dev', remoteSessionId: '01a251d6-eeb8-7200-bd99-e81473f48d32' },
    hostId: 'codex-local:fakemodel_aiden_dev',
    runtime: 'codex',
    model: {
      providerId: 'fakemodel_aiden_dev',
      modelId: 'fm-aiden::fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
    },
    cwd: '/workspace/miniapp',
    state: 'active',
    historySource: 'raw-transcript',
    turns: [],
  }

  // Must match fm-aiden's gpt-6.1-sol (Step A), NOT ark-deepseek-v4.1-flash (#0 default) and NOT fm-bytedance-ark's gpt-6.1-sol.
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: migratedChat,
      models: ALL_MODELS,
      runtimeTargets: RUNTIME_TARGETS,
    }),
    {
      providerId: 'fm-aiden',
      modelId: FM_AIDEN_SOL.ref.modelId,
      hostId: FM_AIDEN_SOL.hostId,
    },
  )

  // Preserves compatible native chat.reasoningEffort when supported by target creationEfforts.
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: { ...migratedChat, reasoningEffort: 'high' },
      models: ALL_MODELS,
      runtimeTargets: RUNTIME_TARGETS,
    }),
    {
      providerId: 'fm-aiden',
      modelId: FM_AIDEN_SOL.ref.modelId,
      hostId: FM_AIDEN_SOL.hostId,
      effort: 'high',
    },
  )

  // Drops unsupported native chat.reasoningEffort cleanly without fabricating.
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: { ...migratedChat, reasoningEffort: 'xhigh' },
      models: ALL_MODELS,
      runtimeTargets: RUNTIME_TARGETS,
    }),
    {
      providerId: 'fm-aiden',
      modelId: FM_AIDEN_SOL.ref.modelId,
      hostId: FM_AIDEN_SOL.hostId,
    },
  )

  // Drops effort when continuation target omits creation-settings/v1 (so planTarget never fails with unavailable).
  const solWithoutCreation = makeModel({
    hostId: FM_AIDEN_SOL.hostId,
    providerId: FM_AIDEN_SOL.ref.providerId,
    modelId: FM_AIDEN_SOL.ref.modelId,
    label: FM_AIDEN_SOL.label,
    features: ['reasoning-effort/low', 'reasoning-effort/high'],
  })
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: { ...migratedChat, reasoningEffort: 'high' },
      models: [FM_AIDEN_FLASH, solWithoutCreation],
      runtimeTargets: [
        makeTarget({ serviceId: 'fm-aiden', model: FM_AIDEN_FLASH }),
        makeTarget({ serviceId: 'fm-aiden', model: solWithoutCreation }),
      ],
    }),
    {
      providerId: 'fm-aiden',
      modelId: solWithoutCreation.ref.modelId,
      hostId: solWithoutCreation.hostId,
    },
  )
})

test('resolveDefaultExternalTarget handles multi-account tie-breaking, channel fallback, Step B cross-provider match, runtime scoping, and Step C defaults', () => {
  const fmAidenSolFengzili = makeModel({
    hostId: 'codex-local:fm-aiden',
    providerId: 'fm-aiden',
    modelId: 'fm-de2e6585b57af6e4463ecf59/aiden/aiden-fengzili-4188/gpt-6.1-sol',
    label: 'gpt-6.1-sol',
  })
  const multiAccountTargets = [
    makeTarget({ serviceId: 'fm-aiden', model: FM_AIDEN_FLASH }),
    makeTarget({ serviceId: 'fm-aiden', model: FM_AIDEN_SOL }),
    makeTarget({ serviceId: 'fm-aiden', model: fmAidenSolFengzili }),
  ]

  // Multi-account tie-break prefers matching account when available.
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: {
        ref: { providerId: 'fakemodel_aiden_dev', remoteSessionId: 's-acct' },
        hostId: 'codex-local:fakemodel_aiden_dev',
        runtime: 'codex',
        model: {
          providerId: 'fakemodel_aiden_dev',
          modelId: 'fm-aiden::fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
        },
        historySource: 'raw-transcript',
      },
      models: multiAccountTargets.map(rt => rt.model),
      runtimeTargets: multiAccountTargets,
    }),
    {
      providerId: 'fm-aiden',
      modelId: fmAidenSolFengzili.ref.modelId,
      hostId: fmAidenSolFengzili.hostId,
    },
  )

  // Channel match without `::` prefix still prefers fm-aiden over fm-bytedance-ark.
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: {
        ref: { providerId: 'fakemodel_legacy', remoteSessionId: 's-channel' },
        hostId: 'codex-local:fakemodel_legacy',
        runtime: 'codex',
        model: {
          providerId: 'fakemodel_legacy',
          modelId: 'fm-1dfff787aee618c2e446c911/aiden/aiden-old-acct/gpt-6.1-sol',
        },
        historySource: 'raw-transcript',
      },
      models: [FM_ARK_SOL, FM_AIDEN_FLASH, FM_AIDEN_SOL],
      runtimeTargets: [
        makeTarget({ serviceId: 'fm-bytedance-ark', model: FM_ARK_SOL }),
        makeTarget({ serviceId: 'fm-aiden', model: FM_AIDEN_FLASH }),
        makeTarget({ serviceId: 'fm-aiden', model: FM_AIDEN_SOL }),
      ],
    }),
    {
      providerId: 'fm-aiden',
      modelId: FM_AIDEN_SOL.ref.modelId,
      hostId: FM_AIDEN_SOL.hostId,
    },
  )

  // Step B: when old provider has no match, matches clean model leaf across same-runtime localTargets.
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: {
        ref: { providerId: 'retired_gateway', remoteSessionId: 's-step-b' },
        hostId: 'codex-local:retired_gateway',
        runtime: 'codex',
        model: { providerId: 'retired_gateway', modelId: 'GPT-6.1-TERRA' },
        reasoningEffort: 'medium',
        historySource: 'raw-transcript',
      },
      models: ALL_MODELS,
      runtimeTargets: RUNTIME_TARGETS,
    }),
    {
      providerId: 'fm-aiden',
      modelId: FM_AIDEN_TERRA.ref.modelId,
      hostId: FM_AIDEN_TERRA.hostId,
      effort: 'medium',
    },
  )

  // Same-runtime scoping: a codex session does NOT jump to claude-code when codex local targets exist.
  const onlyFlashCodexAndSolClaude = [
    makeTarget({ runtimeId: 'codex', serviceId: 'fm-aiden', model: FM_AIDEN_FLASH }),
    makeTarget({ runtimeId: 'claude-code', serviceId: 'claude-code-local', model: CLAUDE_SOL }),
  ]
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: {
        ref: { providerId: 'fakemodel_aiden_dev', remoteSessionId: 's-runtime-scope' },
        hostId: 'codex-local:fakemodel_aiden_dev',
        runtime: 'codex',
        model: { providerId: 'fakemodel_aiden_dev', modelId: 'gpt-6.1-sol' },
        historySource: 'raw-transcript',
      },
      models: onlyFlashCodexAndSolClaude.map(rt => rt.model),
      runtimeTargets: onlyFlashCodexAndSolClaude,
    }),
    {
      providerId: 'fm-aiden',
      modelId: FM_AIDEN_FLASH.ref.modelId,
      hostId: FM_AIDEN_FLASH.hostId,
    },
  )

  // Step C: falls back to sameServiceDefault when model name doesn't exist anywhere in catalog.
  const sameServiceNewModel = makeModel({
    hostId: 'codex-local:openai',
    providerId: 'openai',
    modelId: 'gpt-5.4',
    label: 'GPT-5.4',
    isDefault: true,
    features: ['configure-idle-model/v1', 'reasoning-effort/low', 'reasoning-effort/high'],
  })
  assert.deepEqual(
    resolveDefaultExternalTarget({
      chat: {
        ref: { providerId: 'openai', remoteSessionId: 's-step-c' },
        hostId: 'codex-local:openai',
        runtime: 'codex',
        model: { providerId: 'openai', modelId: 'gpt-4.5-retired' },
        reasoningEffort: 'high',
      },
      models: [FM_AIDEN_FLASH, sameServiceNewModel],
      runtimeTargets: [
        makeTarget({ serviceId: 'fm-aiden', model: FM_AIDEN_FLASH }),
        makeTarget({ serviceId: 'openai', model: sameServiceNewModel }),
      ],
    }),
    {
      providerId: 'openai',
      modelId: 'gpt-5.4',
      hostId: 'codex-local:openai',
      effort: 'high',
    },
  )
})

test('ReasoningEffortSection renders real stops only and syncs effective default effort across header label and slider thumb', () => {
  assert.deepEqual(
    buildReasoningSliderOptions(['low', 'medium', 'high'], tZh),
    [
      { value: 'low', label: '低' },
      { value: 'medium', label: '中' },
      { value: 'high', label: '高' },
    ],
  )

  const renderSection = ({ efforts, defaultEffort, value = '' }) =>
    renderToStaticMarkup(
      React.createElement(ReasoningEffortSection, {
        t: tZh,
        efforts,
        defaultEffort,
        value,
        onChange: () => {},
      }),
    )

  // default-reasoning-effort/low with unset value -> thumb at index 0, no header row, controls title shows 低.
  const solHtml = renderSection({
    efforts: ['low', 'medium', 'high'],
    defaultEffort: advertisedDefaultEffort(FM_AIDEN_SOL),
    value: '',
  })
  assert.equal(solHtml.includes('cx-model-effort-header'), false)
  assert.match(solHtml, /title="推理强度: 低"/u)
  assert.match(solHtml, /min="0" max="2" step="1" value="0"/u)
  assert.match(solHtml, /aria-valuetext="低"/u)
  assert.equal(solHtml.includes('提供方默认设置'), false)

  // default-reasoning-effort/high with unset value -> thumb at index 2, controls title shows 高.
  const flashHtml = renderSection({
    efforts: ['low', 'medium', 'high'],
    defaultEffort: advertisedDefaultEffort(FM_AIDEN_FLASH),
    value: '',
  })
  assert.equal(flashHtml.includes('cx-model-effort-header'), false)
  assert.match(flashHtml, /title="推理强度: 高"/u)
  assert.match(flashHtml, /min="0" max="2" step="1" value="2"/u)
  assert.match(flashHtml, /aria-valuetext="高"/u)

  // No default feature on low/medium/high -> fallback medium (index 1, 中).
  const fallbackMediumHtml = renderSection({
    efforts: ['low', 'medium', 'high'],
    defaultEffort: undefined,
    value: '',
  })
  assert.match(fallbackMediumHtml, /title="推理强度: 中"/u)
  assert.match(fallbackMediumHtml, /min="0" max="2" step="1" value="1"/u)

  // No default feature and no medium -> fallback first effort (low, index 0, 低).
  const fallbackFirstHtml = renderSection({
    efforts: ['low', 'high'],
    defaultEffort: undefined,
    value: '',
  })
  assert.match(fallbackFirstHtml, /title="推理强度: 低"/u)
  assert.match(fallbackFirstHtml, /min="0" max="1" step="1" value="0"/u)
  assert.equal(resolveDisplayedReasoningEffort({ value: undefined, efforts: ['low', 'high'] }), 'low')
})

test('CreateTargetMenus and ChatToolbar consistently show model default effort in popover without fabricating trigger effort override', () => {
  const noopRef = { current: null }
  const createHtml = renderToStaticMarkup(
    React.createElement(CreateTargetMenus, {
      t: tZh,
      openMenu: 'model',
      setOpenMenu: () => {},
      closeMenu: () => {},
      busy: false,
      hasRuntimeCatalog: true,
      runtimeScopedTargets: RUNTIME_TARGETS.slice(0, 3),
      services: [{ id: 'fm-aiden', label: 'Aiden（fakemodel）' }],
      providers: ['fm-aiden'],
      models: [FM_AIDEN_FLASH, FM_AIDEN_SOL, FM_AIDEN_TERRA],
      filteredModels: [FM_AIDEN_FLASH, FM_AIDEN_SOL, FM_AIDEN_TERRA],
      matchedTarget: RUNTIME_TARGETS[1],
      activeRuntimeId: 'codex',
      activeServiceId: 'fm-aiden',
      activeProviderKey: 'fm-aiden',
      providerFilter: 'fm-aiden',
      setProviderFilter: () => {},
      chosen: JSON.stringify([FM_AIDEN_SOL.hostId, FM_AIDEN_SOL.ref.providerId, FM_AIDEN_SOL.ref.modelId]),
      setChosen: () => {},
      selectedModel: FM_AIDEN_SOL,
      choices: { effort: '', approval: 'default', sandbox: 'default', mcp: false },
      setChoices: () => {},
      onSelectEffort: () => {},
      onSelectFastMode: () => {},
      resolveNextEffort: () => '',
      efforts: ['low', 'medium', 'high'],
      providerBtnRef: noopRef,
      modelBtnRef: noopRef,
    }),
  )

  // Trigger keeps clean model name without fabricated override badge; popover removes header row and sets accessible controls title.
  assert.match(createHtml, /class="cx-model-trigger-label">gpt-6\.1-sol<\/span>/u)
  assert.equal(createHtml.includes('cx-model-effort-header'), false)
  assert.match(createHtml, /title="推理强度: 低"/u)
  assert.match(createHtml, /min="0" max="2" step="1" value="0"/u)

  // ChatToolbar trigger stays clean when selection.effort is undefined.
  const chatHtml = renderToStaticMarkup(
    React.createElement(ChatToolbar, {
      t: tZh,
      models: [FM_AIDEN_FLASH, FM_AIDEN_SOL, FM_AIDEN_TERRA],
      runtimeTargets: RUNTIME_TARGETS.slice(0, 3),
      chat: {
        contract: 'cordisx.platform-session/v1',
        schemaVersion: 1,
        ref: { providerId: 'fakemodel_aiden_dev', remoteSessionId: 's1' },
        hostId: 'codex-local:fakemodel_aiden_dev',
        model: {
          providerId: 'fakemodel_aiden_dev',
          modelId: 'fm-aiden::fm-1dfff787aee618c2e446c911/aiden/aiden-fengzili-4188/gpt-6.1-sol',
        },
        cwd: '/workspace/miniapp',
        state: 'active',
        turns: [],
      },
      book: { data: { draft: { text: '', note: '' }, queue: [], receipt: null, order: ['source', 'sender', 'chat'] } },
      selection: {
        providerId: 'fm-aiden',
        modelId: FM_AIDEN_SOL.ref.modelId,
        hostId: FM_AIDEN_SOL.hostId,
      },
      onSelectionChange: () => {},
      busy: false,
      showNote: false,
      onToggleNote: () => {},
      read: async () => ({}),
      work: async run => {
        await run()
      },
    }, null),
  )
  assert.match(chatHtml, /class="cx-model-trigger-label">gpt-6\.1-sol<\/span>/u)
})
