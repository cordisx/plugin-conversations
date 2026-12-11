import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function loadHostReasoningSlider(mockUiExportSource) {
  const uiModule = `data:text/javascript;base64,${Buffer.from(mockUiExportSource).toString('base64')}`
  const source = await readFile(new URL('../src/host-reasoning-slider.tsx', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
    .replaceAll("'cordisx/ui'", `'${uiModule}'`)
    .replace(/import[^\n]+cordisx\/react\/jsx-runtime[^\n]+;\n?/gu, '')
    .replace(/export function ComposerReasoningSlider[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

async function loadPermissionHelpers() {
  const source = await readFile(new URL('../src/execution-permission-menu.tsx', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
    .replace(/import[^\n]+;\n?/gu, '')
    .replace(/const PRESET_LABEL_KEYS[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

async function loadCreationSettings() {
  const source = await readFile(new URL('../src/create-settings.tsx', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
    .replace(/import[^\n]+;\n?/gu, '')
    .replace(/export function CreateSettings[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

async function loadHostExecutionPolicyControl(mockUiExportSource) {
  const uiModule = `data:text/javascript;base64,${Buffer.from(mockUiExportSource).toString('base64')}`
  const source = await readFile(new URL('../src/host-execution-policy.tsx', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: 'cordisx/react',
    },
  }).outputText
    .replaceAll("'cordisx/ui'", `'${uiModule}'`)
    .replace(/import[^\n]+cordisx\/react\/jsx-runtime[^\n]+;\n?/gu, '')
    .replace(/export function HostSessionExecutionPolicyControl[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

test('resolveReasoningSlider detects cordisx/ui ReasoningSlider cleanly across older and newer Hosts', async () => {
  const withoutSlider = await loadHostReasoningSlider('export const Button = () => null;')
  assert.equal(withoutSlider.resolveReasoningSlider(), undefined)

  const withSlider = await loadHostReasoningSlider('export function ReasoningSlider() { return null }')
  assert.equal(typeof withSlider.resolveReasoningSlider(), 'function')

  const withoutPolicyControl = await loadHostExecutionPolicyControl('export const Button = () => null;')
  assert.equal(withoutPolicyControl.resolveSessionExecutionPolicyControl(), undefined)

  const withPolicyControl = await loadHostExecutionPolicyControl(
    'export function SessionExecutionPolicyControl() { return null }',
  )
  assert.equal(typeof withPolicyControl.resolveSessionExecutionPolicyControl(), 'function')
})

test('execution policy validation and classification strictly separate approval from execution scope', async () => {
  const { readObservedExecutionPolicy, classifyExecutionPolicy, isObservedFullAccess } = await loadPermissionHelpers()

  // Missing or malformed policy fails closed to undefined -> unobserved (never fabricated).
  assert.equal(readObservedExecutionPolicy(undefined), undefined)
  assert.equal(readObservedExecutionPolicy({ executionPolicy: { scope: 'full-access', approval: 'never' } }), undefined)
  assert.equal(
    readObservedExecutionPolicy({
      executionPolicy: {
        contract: 'cordisx.platform-execution-policy/v1',
        schemaVersion: 1,
        access: 'writable',
        scope: 'workspace-write',
        approval: 'on-request',
      },
    }),
    undefined,
  )
  assert.equal(classifyExecutionPolicy(undefined), 'unobserved')
  assert.equal(isObservedFullAccess(undefined), false)

  // CRITICAL: approval='never' with workspace-write or read-only MUST NEVER be classified or highlighted as full-access.
  const noApprovalWorkspace = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'workspace-write',
      approval: 'never',
    },
  })
  assert.ok(noApprovalWorkspace)
  assert.equal(classifyExecutionPolicy(noApprovalWorkspace), 'custom')
  assert.equal(isObservedFullAccess(noApprovalWorkspace), false)

  const noApprovalReadOnly = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'read-only',
      approval: 'never',
    },
  })
  assert.equal(classifyExecutionPolicy(noApprovalReadOnly), 'custom')
  assert.equal(isObservedFullAccess(noApprovalReadOnly), false)

  // Full access with approval still requested stays custom, while full-access scope warning stays true.
  const fullWithApproval = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'full-access',
      approval: 'on-request',
    },
  })
  assert.equal(classifyExecutionPolicy(fullWithApproval), 'custom')
  assert.equal(isObservedFullAccess(fullWithApproval), true)

  // Full access ONLY when scope='full-access' AND approval='never' without auto-review/guardian override.
  const trueFullAccess = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'full-access',
      approval: 'never',
      networkAccess: true,
    },
  })
  assert.equal(classifyExecutionPolicy(trueFullAccess), 'full-access')
  assert.equal(isObservedFullAccess(trueFullAccess), true)

  // Auto-review / guardian within workspace scope classifies as approve-for-me.
  const approveForMe = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'workspace-write',
      approval: 'on-request',
      reviewer: 'guardian',
    },
  })
  assert.equal(classifyExecutionPolicy(approveForMe), 'approve-for-me')

  // Standard workspace-write + on-request classifies as ask.
  const askPolicy = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'workspace-write',
      approval: 'on-request',
    },
  })
  assert.equal(classifyExecutionPolicy(askPolicy), 'ask')

  // Named profile distinguishes built-in vs custom profileKind and preserves valid review observationId.
  const builtInProfile = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      review: { observationId: '11111111-1111-4111-8111-111111111111' },
      scope: 'workspace-write',
      approval: 'on-request',
      namedProfile: true,
      profileKind: 'built-in',
    },
  })
  assert.ok(builtInProfile)
  assert.equal(builtInProfile.review?.observationId, '11111111-1111-4111-8111-111111111111')
  assert.equal(classifyExecutionPolicy(builtInProfile), 'ask')

  const customProfile = readObservedExecutionPolicy({
    executionPolicy: {
      contract: 'cordisx.platform-execution-policy/v1',
      schemaVersion: 1,
      access: 'observed',
      scope: 'workspace-write',
      approval: 'on-request',
      namedProfile: true,
      profileKind: 'custom',
    },
  })
  assert.equal(classifyExecutionPolicy(customProfile), 'custom')

  // Malformed review observationId fails closed to undefined.
  assert.equal(
    readObservedExecutionPolicy({
      executionPolicy: {
        contract: 'cordisx.platform-execution-policy/v1',
        schemaVersion: 1,
        access: 'observed',
        review: { observationId: 'not-a-uuid' },
        scope: 'workspace-write',
        approval: 'on-request',
      },
    }),
    undefined,
  )
})

test('creationSettings emits v2 only when fastMode is explicitly chosen on a fast-mode/v1 model', async () => {
  const { creationSettings, defaults } = await loadCreationSettings()
  const modelWithFast = {
    features: ['creation-settings/v1', 'reasoning-effort/high', 'fast-mode/v1'],
  }
  const modelWithoutFast = {
    features: ['creation-settings/v1', 'reasoning-effort/high'],
  }

  assert.equal(creationSettings(modelWithFast, defaults), undefined)
  assert.deepEqual(creationSettings(modelWithFast, { ...defaults, effort: 'high' }), {
    contract: 'cordisx.platform-creation-settings/v1',
    schemaVersion: 1,
    reasoningEffort: 'high',
  })
  assert.deepEqual(creationSettings(modelWithFast, { ...defaults, effort: 'high', fastMode: true }), {
    contract: 'cordisx.platform-creation-settings/v2',
    schemaVersion: 2,
    fastMode: true,
    reasoningEffort: 'high',
  })
  assert.throws(
    () => creationSettings(modelWithoutFast, { ...defaults, fastMode: true }),
    /options\.unavailable/u,
  )
})

test('composer subcard, icon-only runtime switch, Codex slider, and read-only permission menu honor UI and isolation contracts', async () => {
  const [
    createComposer,
    createMenus,
    chatPane,
    chatToolbar,
    subcard,
    permissionMenu,
    reasoningEffort,
    composerCss,
    composerSettingsCss,
    archivedList,
    listCss,
    locales,
    hostPolicyControl,
  ] = await Promise.all([
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-target-menus.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-toolbar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-subcard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/execution-permission-menu.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/reasoning-effort.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-settings.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/archived-list.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/locales.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/host-execution-policy.tsx', import.meta.url), 'utf8'),
  ])

  // Archived list omits p.cx-archived-scope-note while keeping empty states and actions.
  assert.doesNotMatch(archivedList, /cx-archived-scope-note|archived\.scope\.note/u)
  assert.doesNotMatch(listCss, /\.cx-archived-scope-note/u)
  assert.match(archivedList, /archived\.empty/u)
  assert.match(archivedList, /archived\.empty\.search/u)
  assert.match(archivedList, /onRestore/u)

  // Both New Chat and Existing Chat render the tucked sub-card stack with icon-only runtime switcher.
  assert.match(createComposer, /cx-composer-stack/u)
  assert.match(createComposer, /ComposerSubcard/u)
  assert.match(createComposer, /RuntimeIconSwitcher/u)
  assert.match(chatPane, /cx-composer-stack/u)
  assert.match(chatPane, /ChatComposerSubcard/u)
  assert.match(subcard, /cx-subcard-runtime-btn/u)
  assert.match(subcard, /role='tooltip'/u)
  assert.match(subcard, /TOUCH_LONG_PRESS_MS/u)
  assert.match(subcard, /ArrowDown/u)
  // Icon-only runtime button has aria-label, aria-describedby (no duplicate title), and RuntimeGlyph.
  const runtimeTriggerMatch = subcard.match(/className='cx-subcard-runtime-btn'[\s\S]*?<\/button>/u)
  assert.ok(runtimeTriggerMatch)
  assert.match(runtimeTriggerMatch[0], /aria-label=\{accessibleLabel\}/u)
  assert.match(runtimeTriggerMatch[0], /aria-describedby=\{tooltipId\}/u)
  assert.doesNotMatch(runtimeTriggerMatch[0], /\btitle=/u)
  assert.match(runtimeTriggerMatch[0], /<RuntimeGlyph/u)
  assert.doesNotMatch(runtimeTriggerMatch[0], /cx-model-trigger-label/u)

  // Duplicate standalone ReasoningEffortTrigger and pill row are removed; slider replaces them.
  for (const source of [createMenus, chatToolbar, reasoningEffort]) {
    assert.doesNotMatch(source, /ReasoningEffortTrigger/u)
    assert.doesNotMatch(source, /cx-effort-pill/u)
  }
  assert.doesNotMatch(composerCss, /\.cx-effort-pill/u)
  assert.match(reasoningEffort, /ComposerReasoningSlider/u)

  // Both New Chat and Existing Chat render the permission entry immediately left of Send inside cx-composer-actions.
  assert.match(
    createComposer,
    /<div className='cx-composer-actions'[\s\S]*?<ExecutionPermissionMenu[\s\S]*?cx-composer-send/u,
  )
  assert.match(chatPane, /<ChatPermissionControl[\s\S]*?<ChatComposerPrimaryAction/u)
  assert.doesNotMatch(subcard, /export function ChatComposerSubcard[\s\S]*?ExecutionPermissionMenu/u)
  assert.match(subcard, /export function ChatPermissionControl/u)

  // Permission menu resolves 4-tier default/last-used presets with unified Codex labels, never displays
  // "权限未观测"/"未观测 · 只读", allows interactive selection when non-observed, and highlights full-access in warning tone.
  assert.doesNotMatch(permissionMenu, /cx-permission-note|permission\.unobserved[')]|permission\.separation\.note/u)
  assert.doesNotMatch(permissionMenu, /permission\.unobserved\.badge|permission\.unobserved\.trigger/u)
  assert.doesNotMatch(permissionMenu, /cx-permission-header|cx-permission-title|cx-permission-badge/u)
  assert.doesNotMatch(
    composerSettingsCss,
    /\.cx-permission-note|\.cx-permission-header|\.cx-permission-title|\.cx-permission-badge/u,
  )
  assert.doesNotMatch(locales, /'permission\.unobserved'|'permission\.separation\.note'/u)
  assert.match(permissionMenu, /resolveEffectiveExecutionPolicy/u)
  assert.match(permissionMenu, /writeLastExecutionPreset/u)
  assert.match(permissionMenu, /permission\.observed\.badge/u)
  assert.match(permissionMenu, /permission\.source\.last-selected/u)
  assert.match(permissionMenu, /permission\.source\.runtime-default/u)
  assert.match(permissionMenu, /permission\.source\.platform-default/u)
  assert.match(locales, /最近一次原生观察/u)
  assert.match(permissionMenu, /permission\.mode\.readonly/u)
  assert.match(permissionMenu, /permission\.mode\.ask/u)
  assert.match(permissionMenu, /permission\.mode\.approve/u)
  assert.match(permissionMenu, /permission\.mode\.full/u)
  assert.match(permissionMenu, /role='menuitemradio'/u)
  assert.match(permissionMenu, /role='listitem'/u)
  assert.match(permissionMenu, /cx-permission-option-icon/u)
  assert.match(permissionMenu, /data-full-access=\{fullAccess \? 'true' : undefined\}/u)
  assert.match(composerCss, /\[data-full-access="true"\][\s\S]*?var\(--cx-warning/u)

  // Plugin uses published cordisx/react types and public cordisx/ui trigger; never Host signing/review APIs.
  assert.doesNotMatch(subcard, /import\s*\{[^}]*PointerEvent[^}]*\}\s*from\s*'cordisx\/react'/u)
  assert.match(subcard, /HostSessionExecutionPolicyControl/u)
  assert.match(hostPolicyControl, /SessionExecutionPolicyControl/u)
  assert.match(hostPolicyControl, /Reflect\.get\(/u)
  for (
    const source of [
      createComposer,
      createMenus,
      chatPane,
      chatToolbar,
      subcard,
      permissionMenu,
      reasoningEffort,
      composerCss,
      hostPolicyControl,
    ]
  ) {
    assert.doesNotMatch(
      source,
      /model-provider-reasoning|renderer\/icons|cxmp-reasoning|registerSessionReviewPanel|registerRuntimeApprovalButton|registerContinuationReviewPresenter|requestSessionExecutionReview/u,
    )
  }
})
