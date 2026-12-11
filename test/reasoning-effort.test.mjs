import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import { mergeRuntimeTargetModels } from '../src/runtime-targets.ts'
import {
  currentTarget,
  planTarget,
  readNativeReasoningEffort,
  reconcileSelectionOnChatRead,
  resolveAppliedReasoningEffort,
  sanitizePersistedTargetSelection,
} from '../src/target-selection.ts'

async function loadReasoningHelpers() {
  const source = await readFile(new URL('../src/reasoning-effort.tsx', import.meta.url), 'utf8')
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
    .replace(/export function ReasoningEffortSection[\s\S]*$/u, '')
  return await import(`data:text/javascript;base64,${Buffer.from(cleaned).toString('base64')}`)
}

const {
  advertisedDefaultEffort,
  advertisedEfforts,
  buildReasoningSliderOptions,
  configureSessionFastMode,
  creationEfforts,
  effortDisplayLabel,
  modelTargetKey,
  modelTriggerDisplay,
  preserveCompatibleEffort,
  readNativeFastMode,
  resolveChatEffortPolicy,
  resolveChatFastPolicy,
  resolveCreateFastPolicy,
  resolveDisplayedReasoningEffort,
  restoreRememberedEffort,
} = await loadReasoningHelpers()

test('advertisedEfforts and creationEfforts only return Host-advertised levels gated on creation-settings/v1', () => {
  assert.deepEqual(advertisedEfforts(undefined), [])
  assert.deepEqual(advertisedEfforts({ features: ['creation-settings/v1'] }), [])
  const withCreation = {
    features: [
      'creation-settings/v1',
      'reasoning-effort/low',
      'reasoning-effort/high',
      'reasoning-effort/low',
      'reasoning-effort/',
    ],
  }
  assert.deepEqual(advertisedEfforts(withCreation), ['low', 'high'])
  assert.deepEqual(creationEfforts(withCreation), ['low', 'high'])
  assert.deepEqual(creationEfforts({ features: ['reasoning-effort/high'] }), [])
})

test('preserveCompatibleEffort keeps supported levels across model changes and clears unsupported ones', () => {
  const modelA = { features: ['reasoning-effort/low', 'reasoning-effort/high'] }
  const modelB = { features: ['reasoning-effort/medium'] }
  assert.equal(preserveCompatibleEffort(modelA, 'high'), 'high')
  assert.equal(preserveCompatibleEffort(modelB, 'high'), undefined)
  assert.equal(preserveCompatibleEffort(undefined, 'high'), undefined)
})

test('effortDisplayLabel localizes standard levels and preserves custom Host-advertised labels verbatim', () => {
  const t = key => ({ 'effort.high': '高', 'effort.low': '低' }[key] ?? key)
  assert.equal(effortDisplayLabel('high', t), '高')
  assert.equal(effortDisplayLabel('custom-max', t), 'custom-max')
  assert.equal(modelTriggerDisplay('GPT-5', 'high', t), 'GPT-5 · 高')
  assert.equal(modelTriggerDisplay('GPT-5', undefined, t), 'GPT-5')
})

test('resolveChatEffortPolicy gates in-place on same connection + configure-idle-model/v1 and continuation independently on creation-settings/v1', () => {
  const chat = {
    ref: { providerId: 'openai', remoteSessionId: 'c1' },
    hostId: 'h-codex',
    state: 'active',
  }
  const sameIdleModel = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    features: ['configure-idle-model/v1', 'reasoning-effort/low', 'reasoning-effort/high'],
  }
  const sameReadOnlyModel = {
    ref: { providerId: 'openai', modelId: 'gpt-5-ro' },
    hostId: 'h-codex',
    features: ['creation-settings/v1', 'reasoning-effort/high'],
  }
  const remoteCreationModel = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
    hostId: 'h-claude',
    features: ['creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
  }
  const remoteNoCreationModel = {
    ref: { providerId: 'anthropic', modelId: 'claude-haiku' },
    hostId: 'h-claude',
    features: ['reasoning-effort/high'],
  }

  // Same provider + host + configure-idle-model/v1 -> in-place configurable both when idle and while running (applies on next send).
  assert.deepEqual(
    resolveChatEffortPolicy({ chat, model: sameIdleModel, canControl: true, running: false }),
    { mode: 'in-place', efforts: ['low', 'high'], canConfigure: true },
  )
  assert.deepEqual(
    resolveChatEffortPolicy({ chat, model: sameIdleModel, canControl: true, running: true }),
    { mode: 'in-place', efforts: ['low', 'high'], canConfigure: true },
  )
  assert.deepEqual(
    resolveChatEffortPolicy({ chat, model: sameReadOnlyModel, canControl: true, running: false }),
    { mode: 'in-place', efforts: ['high'], canConfigure: false, reasonKey: 'effort.read.only' },
  )

  // Different service/runtime -> continuation mode gated independently on target creation-settings/v1 + reasoning-effort/*
  assert.deepEqual(
    resolveChatEffortPolicy({ chat, model: remoteCreationModel, canControl: false, running: false }),
    { mode: 'continuation', efforts: ['medium', 'high'], canConfigure: true },
  )
  assert.deepEqual(
    resolveChatEffortPolicy({ chat, model: remoteCreationModel, canControl: true, running: true }),
    { mode: 'continuation', efforts: ['medium', 'high'], canConfigure: true },
  )
  assert.deepEqual(
    resolveChatEffortPolicy({ chat, model: remoteNoCreationModel, canControl: true, running: false }),
    { mode: 'continuation', efforts: [], canConfigure: false, reasonKey: 'effort.continuation.unavailable' },
  )
})

test('restoreRememberedEffort and sanitizePersistedTargetSelection echo remembered effort when returning to the same target and fail closed on stale data', () => {
  const chat = {
    ref: { providerId: 'openai', remoteSessionId: 'c1' },
    model: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    state: 'active',
  }
  const targetA = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    label: 'GPT-5',
    features: ['configure-idle-model/v1', 'reasoning-effort/low', 'reasoning-effort/high'],
  }
  const targetB = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
    hostId: 'h-claude',
    label: 'Claude Sonnet 4',
    features: ['creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
  }
  const keyB = modelTargetKey({ hostId: 'h-claude', providerId: 'anthropic', modelId: 'claude-sonnet-4' })
  const targetEfforts = { [keyB]: 'high' }

  assert.equal(
    restoreRememberedEffort({ targetEfforts, model: targetB, allowedEfforts: ['medium', 'high'] }),
    'high',
  )
  assert.equal(
    restoreRememberedEffort({ targetEfforts, model: targetB, allowedEfforts: ['medium'] }),
    undefined,
  )

  // Persisted continuation target with supported effort echoes back completely.
  assert.deepEqual(
    sanitizePersistedTargetSelection({
      persisted: { providerId: 'anthropic', modelId: 'claude-sonnet-4', hostId: 'h-claude', effort: 'high' },
      chat,
      models: [targetA, targetB],
      canControl: false,
    }),
    { providerId: 'anthropic', modelId: 'claude-sonnet-4', hostId: 'h-claude', effort: 'high' },
  )

  // Persisted continuation target whose effort is no longer advertised strips stale effort cleanly.
  assert.deepEqual(
    sanitizePersistedTargetSelection({
      persisted: { providerId: 'anthropic', modelId: 'claude-sonnet-4', hostId: 'h-claude', effort: 'xhigh' },
      chat,
      models: [targetA, targetB],
      canControl: true,
    }),
    { providerId: 'anthropic', modelId: 'claude-sonnet-4', hostId: 'h-claude' },
  )

  // Persisted target removed from catalog returns undefined.
  assert.equal(
    sanitizePersistedTargetSelection({
      persisted: { providerId: 'deleted', modelId: 'm1', hostId: 'h-gone', effort: 'high' },
      chat,
      models: [targetA, targetB],
      canControl: true,
    }),
    undefined,
  )
})

test('planTarget enforces configure-idle-model/v1 for same-model effort and creation-settings/v1 for continuation effort', () => {
  const chat = {
    ref: { providerId: 'openai', remoteSessionId: 'c1' },
    model: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h1',
  }
  const model = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h1',
    features: ['configure-idle-model/v1', 'reasoning-effort/low', 'reasoning-effort/high'],
  }
  const modelNoIdle = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h1',
    features: ['creation-settings/v1', 'reasoning-effort/high'],
  }
  const remoteWithCreation = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
    hostId: 'h2',
    features: ['creation-settings/v1', 'reasoning-effort/high'],
  }
  const remoteWithoutCreation = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
    hostId: 'h2',
    features: ['reasoning-effort/high'],
  }

  assert.deepEqual(
    planTarget(chat, { providerId: 'openai', modelId: 'gpt-5', hostId: 'h1', effort: 'high' }, [model], true),
    { kind: 'configure', model, effort: 'high' },
  )
  assert.deepEqual(
    planTarget(chat, { providerId: 'openai', modelId: 'gpt-5', hostId: 'h1', effort: 'high' }, [model], true, 'high'),
    { kind: 'unchanged' },
  )
  assert.deepEqual(
    planTarget(chat, { providerId: 'openai', modelId: 'gpt-5', hostId: 'h1' }, [model], true, 'high'),
    { kind: 'configure', model },
  )
  assert.deepEqual(
    planTarget(chat, { providerId: 'openai', modelId: 'gpt-5', hostId: 'h1', effort: 'xhigh' }, [model], true),
    { kind: 'unavailable' },
  )
  // Same model without configure-idle-model/v1 must NOT fall through into continuation.
  assert.deepEqual(
    planTarget(chat, { providerId: 'openai', modelId: 'gpt-5', hostId: 'h1', effort: 'high' }, [modelNoIdle], true),
    { kind: 'unavailable' },
  )
  // Continuation with effort requires target creation-settings/v1 + reasoning-effort/*.
  assert.deepEqual(
    planTarget(
      chat,
      { providerId: 'anthropic', modelId: 'claude-sonnet-4', hostId: 'h2', effort: 'high' },
      [model, remoteWithCreation],
      false,
    ),
    { kind: 'continuation', model: remoteWithCreation, effort: 'high' },
  )
  assert.deepEqual(
    planTarget(
      chat,
      { providerId: 'anthropic', modelId: 'claude-sonnet-4', hostId: 'h2', effort: 'high' },
      [model, remoteWithoutCreation],
      true,
    ),
    { kind: 'unavailable' },
  )
})

test('mergeRuntimeTargetModels unions advertised reasoning features from runtime targets onto matching legacy models', () => {
  const legacy = {
    hostId: 'h1',
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    label: 'GPT-5',
    features: ['configure-idle-model/v1'],
  }
  const target = {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: {
      hostId: 'h1',
      ref: { providerId: 'openai', modelId: 'gpt-5' },
      label: 'GPT-5',
      features: ['creation-settings/v1', 'reasoning-effort/low', 'reasoning-effort/high'],
    },
  }
  const merged = mergeRuntimeTargetModels([legacy], [target])
  assert.equal(merged.length, 1)
  assert.deepEqual(merged[0].features, [
    'configure-idle-model/v1',
    'creation-settings/v1',
    'reasoning-effort/low',
    'reasoning-effort/high',
  ])
})

test('readNativeReasoningEffort and resolveAppliedReasoningEffort prioritize native chat.reasoningEffort without fabricating missing values', () => {
  const baseChat = {
    ref: { providerId: 'openai', remoteSessionId: 'c-reopen' },
    model: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
  }

  // Omitted / empty / invalid values return undefined (never fabricated).
  assert.equal(readNativeReasoningEffort(baseChat), undefined)
  assert.equal(readNativeReasoningEffort({ ...baseChat, reasoningEffort: '' }), undefined)
  assert.equal(readNativeReasoningEffort({ ...baseChat, reasoningEffort: '   ' }), undefined)
  assert.equal(readNativeReasoningEffort({ ...baseChat, reasoningEffort: 123 }), undefined)
  assert.equal(readNativeReasoningEffort({ ...baseChat, reasoningEffort: 'high\n' }), undefined)
  assert.equal(readNativeReasoningEffort({ ...baseChat, reasoningEffort: 'high' }), 'high')

  const confirmed = { hostId: 'h-codex', providerId: 'openai', modelId: 'gpt-5', effort: 'low' }

  // Native readback always wins over locally confirmed effort.
  assert.equal(
    resolveAppliedReasoningEffort({
      chat: { ...baseChat, reasoningEffort: 'high' },
      confirmedApplied: confirmed,
      nativeEffortObserved: true,
    }),
    'high',
  )

  // Older Host that never reported native effort keeps same-model confirmedApplied only for the exact model/host.
  assert.equal(
    resolveAppliedReasoningEffort({
      chat: baseChat,
      confirmedApplied: confirmed,
      nativeEffortObserved: false,
    }),
    'low',
  )
  assert.equal(
    resolveAppliedReasoningEffort({
      chat: { ...baseChat, model: { providerId: 'openai', modelId: 'gpt-5-mini' } },
      confirmedApplied: confirmed,
      nativeEffortObserved: false,
    }),
    undefined,
  )
  assert.equal(
    resolveAppliedReasoningEffort({
      chat: baseChat,
      confirmedApplied: undefined,
      nativeEffortObserved: false,
    }),
    undefined,
  )

  // Once a Host has reported native effort, a subsequent read omitting it clears stale local confirmation.
  assert.equal(
    resolveAppliedReasoningEffort({
      chat: baseChat,
      confirmedApplied: confirmed,
      nativeEffortObserved: true,
    }),
    undefined,
  )
})

test('reopening an existing session reflects real chat.reasoningEffort as applied and distinguishes unsent next-send choices', () => {
  const model = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    label: 'GPT-5',
    features: ['configure-idle-model/v1', 'reasoning-effort/low', 'reasoning-effort/high'],
  }
  const readOnlyModel = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    label: 'GPT-5',
    features: ['creation-settings/v1', 'reasoning-effort/high'],
  }
  const reopenedWithNative = {
    ref: { providerId: 'openai', remoteSessionId: 'c-reopen-2' },
    model: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    state: 'active',
    reasoningEffort: 'high',
  }
  const reopenedWithoutNative = {
    ref: { providerId: 'openai', remoteSessionId: 'c-reopen-3' },
    model: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    state: 'active',
  }

  // Reopen with native effort: default target carries real native effort and plans unchanged (even when read-only).
  const baseline = currentTarget(reopenedWithNative)
  assert.deepEqual(baseline, {
    providerId: 'openai',
    modelId: 'gpt-5',
    hostId: 'h-codex',
    effort: 'high',
  })
  assert.deepEqual(planTarget(reopenedWithNative, baseline, [model], true), { kind: 'unchanged' })
  assert.deepEqual(planTarget(reopenedWithNative, baseline, [readOnlyModel], false), { kind: 'unchanged' })

  // Reopen without native effort: does not fabricate an effort.
  assert.deepEqual(currentTarget(reopenedWithoutNative), {
    providerId: 'openai',
    modelId: 'gpt-5',
    hostId: 'h-codex',
  })

  // Selecting a different effort or explicit provider default schedules in-place configure for next send.
  assert.deepEqual(
    planTarget(
      reopenedWithNative,
      { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex', effort: 'low' },
      [model],
      true,
    ),
    { kind: 'configure', model, effort: 'low' },
  )
  assert.deepEqual(
    planTarget(
      reopenedWithNative,
      { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex' },
      [model],
      true,
    ),
    { kind: 'configure', model },
  )

  // Persisted explicit reset-to-default survives reopen when native effort is 'high'; matching or invalid ones clear.
  assert.deepEqual(
    sanitizePersistedTargetSelection({
      persisted: { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex' },
      chat: reopenedWithNative,
      models: [model],
      canControl: true,
    }),
    { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex' },
  )
  assert.equal(
    sanitizePersistedTargetSelection({
      persisted: { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex', effort: 'high' },
      chat: reopenedWithNative,
      models: [model],
      canControl: true,
    }),
    undefined,
  )
  assert.equal(
    sanitizePersistedTargetSelection({
      persisted: { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex', effort: 'xhigh' },
      chat: reopenedWithNative,
      models: [model],
      canControl: true,
    }),
    undefined,
  )
})

test('reconcileSelectionOnChatRead preserves unsent target and effort choices across session re-reads', () => {
  const rereadChat = {
    ref: { providerId: 'openai', remoteSessionId: 'c-poll' },
    model: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    reasoningEffort: 'high',
  }

  // Unsent cross-runtime continuation target + effort is never overwritten by re-read.
  const pendingContinuation = {
    providerId: 'anthropic',
    modelId: 'claude-sonnet-4',
    hostId: 'h-claude',
    effort: 'medium',
  }
  assert.deepEqual(
    reconcileSelectionOnChatRead({ currentSelection: pendingContinuation, nextChat: rereadChat }),
    pendingContinuation,
  )

  // Unsent different effort on the same session + model is preserved on re-read.
  const pendingLowerEffort = {
    providerId: 'openai',
    modelId: 'gpt-5',
    hostId: 'h-codex',
    effort: 'low',
  }
  assert.deepEqual(
    reconcileSelectionOnChatRead({ currentSelection: pendingLowerEffort, nextChat: rereadChat }),
    pendingLowerEffort,
  )

  // Explicit unsent reset-to-default on the same model is preserved while native readback is still 'high'.
  const pendingDefaultReset = {
    providerId: 'openai',
    modelId: 'gpt-5',
    hostId: 'h-codex',
  }
  assert.deepEqual(
    reconcileSelectionOnChatRead({ currentSelection: pendingDefaultReset, nextChat: rereadChat }),
    pendingDefaultReset,
  )

  // Only once native readback matches the user's choice is the override released cleanly.
  assert.equal(
    reconcileSelectionOnChatRead({
      currentSelection: { providerId: 'openai', modelId: 'gpt-5', hostId: 'h-codex', effort: 'high' },
      nextChat: rereadChat,
    }),
    undefined,
  )
  assert.equal(
    reconcileSelectionOnChatRead({ currentSelection: undefined, nextChat: rereadChat }),
    undefined,
  )
})

test('buildReasoningSliderOptions builds stops strictly from Host-advertised effort levels with no blank default stop', () => {
  const t = key => ({
    'provider.default': '提供方默认设置',
    'effort.low': '低',
    'effort.medium': '中',
    'effort.high': '高',
    'effort.max': '最高',
    'effort.ultra': '极致',
  }[key] ?? key)
  assert.deepEqual(buildReasoningSliderOptions([], t), [])
  const options = buildReasoningSliderOptions(['low', 'high', 'max', 'ultra', 'custom-max'], t)
  assert.deepEqual(options, [
    { value: 'low', label: '低' },
    { value: 'high', label: '高' },
    { value: 'max', label: '最高' },
    { value: 'ultra', label: '极致' },
    { value: 'custom-max', label: 'custom-max' },
  ])
  assert.equal(options.some(option => option.value === ''), false)
})

test('advertisedDefaultEffort and resolveDisplayedReasoningEffort validate Host defaults and pick sensible display fallbacks', () => {
  const sol = {
    features: [
      'creation-settings/v1',
      'reasoning-effort/low',
      'reasoning-effort/medium',
      'reasoning-effort/high',
      'default-reasoning-effort/low',
    ],
  }
  const flash = {
    features: [
      'creation-settings/v1',
      'reasoning-effort/low',
      'reasoning-effort/medium',
      'reasoning-effort/high',
      'default-reasoning-effort/high',
    ],
  }
  const invalidDefault = {
    features: [
      'creation-settings/v1',
      'reasoning-effort/low',
      'reasoning-effort/high',
      'default-reasoning-effort/xhigh',
    ],
  }
  const noDefault = {
    features: ['creation-settings/v1', 'reasoning-effort/low', 'reasoning-effort/medium', 'reasoning-effort/high'],
  }

  assert.equal(advertisedDefaultEffort(sol), 'low')
  assert.equal(advertisedDefaultEffort(flash), 'high')
  assert.equal(advertisedDefaultEffort(sol, ['medium', 'high']), undefined)
  assert.equal(advertisedDefaultEffort(invalidDefault), undefined)
  assert.equal(advertisedDefaultEffort(noDefault), undefined)
  assert.equal(advertisedDefaultEffort(undefined), undefined)

  // Explicit value always wins over advertised default.
  assert.equal(
    resolveDisplayedReasoningEffort({ value: 'high', efforts: ['low', 'medium', 'high'], defaultEffort: 'low' }),
    'high',
  )
  // Unset value uses validated defaultEffort when present.
  assert.equal(
    resolveDisplayedReasoningEffort({ value: '', efforts: ['low', 'medium', 'high'], defaultEffort: 'low' }),
    'low',
  )
  assert.equal(
    resolveDisplayedReasoningEffort({ value: undefined, efforts: ['low', 'medium', 'high'], defaultEffort: 'high' }),
    'high',
  )
  // Without defaultEffort, falls back to 'medium' if supported, otherwise first advertised effort.
  assert.equal(
    resolveDisplayedReasoningEffort({ value: '', efforts: ['low', 'medium', 'high'] }),
    'medium',
  )
  assert.equal(
    resolveDisplayedReasoningEffort({ value: '', efforts: ['low', 'high'] }),
    'low',
  )
  assert.equal(
    resolveDisplayedReasoningEffort({ value: '', efforts: [] }),
    undefined,
  )
})

test('Fast mode policy fails closed unless explicitly advertised and genuinely writable', () => {
  assert.equal(readNativeFastMode(undefined), undefined)
  assert.equal(readNativeFastMode({}), undefined)
  assert.equal(readNativeFastMode({ fastMode: 'true' }), undefined)
  assert.equal(readNativeFastMode({ fastMode: true }), true)
  assert.equal(readNativeFastMode({ fastMode: false }), false)

  // New chat creation requires both creation-settings/v1 and fast-mode/v1.
  assert.deepEqual(resolveCreateFastPolicy({ features: ['creation-settings/v1'] }), {
    status: 'unsupported',
    supported: false,
    writable: false,
    disabled: true,
  })
  assert.deepEqual(resolveCreateFastPolicy({ features: ['fast-mode/v1'] }), {
    status: 'unsupported',
    supported: false,
    writable: false,
    disabled: true,
  })
  assert.deepEqual(resolveCreateFastPolicy({ features: ['creation-settings/v1', 'fast-mode/v1'] }), {
    status: 'writable',
    supported: true,
    writable: true,
    disabled: false,
  })

  // Existing chat requires same connection + same active model + fast-mode/v1 + tasks.control.
  const chat = {
    ref: { providerId: 'openai', remoteSessionId: 'c1' },
    hostId: 'h-codex',
    state: 'active',
    model: { providerId: 'openai', modelId: 'gpt-5' },
  }
  const sameFast = {
    ref: { providerId: 'openai', modelId: 'gpt-5' },
    hostId: 'h-codex',
    features: ['fast-mode/v1'],
  }
  const switchingFast = {
    ref: { providerId: 'openai', modelId: 'gpt-5-mini' },
    hostId: 'h-codex',
    features: ['fast-mode/v1'],
  }
  const remoteFast = {
    ref: { providerId: 'anthropic', modelId: 'claude-sonnet-4' },
    hostId: 'h-claude',
    features: ['creation-settings/v1', 'fast-mode/v1'],
  }
  assert.deepEqual(resolveChatFastPolicy({ chat, model: sameFast, canControl: true, running: false }), {
    status: 'writable',
    supported: true,
    writable: true,
    disabled: false,
  })
  assert.deepEqual(resolveChatFastPolicy({ chat, model: sameFast, canControl: true, running: true }), {
    status: 'busy',
    supported: true,
    writable: true,
    disabled: true,
  })
  assert.deepEqual(resolveChatFastPolicy({ chat, model: switchingFast, canControl: true, running: false }), {
    status: 'switching',
    supported: true,
    writable: false,
    disabled: true,
  })
  assert.deepEqual(resolveChatFastPolicy({ chat, model: sameFast, canControl: false, running: false }), {
    status: 'unsupported',
    supported: true,
    writable: false,
    disabled: true,
  })
  assert.deepEqual(resolveChatFastPolicy({ chat, model: remoteFast, canControl: true, running: false }), {
    status: 'continuation',
    supported: false,
    writable: false,
    disabled: true,
  })
})

test('configureSessionFastMode confirms via real session readback and fails closed on mismatch or error', async () => {
  const baseChat = {
    ref: { providerId: 'openai', remoteSessionId: 'c1' },
    hostId: 'h-codex',
    state: 'active',
    model: { providerId: 'openai', modelId: 'gpt-5' },
  }

  // Confirmed readback: read before + control + read after returning fastMode: true.
  let reads = 0
  const calls = []
  const confirmed = await configureSessionFastMode({
    platform: {
      tasks: {
        async control(req) {
          calls.push(req)
          return { ok: true }
        },
      },
    },
    expectedModelId: 'gpt-5',
    fastMode: true,
    async read() {
      reads += 1
      return reads === 1 ? { ...baseChat, fastMode: false } : { ...baseChat, fastMode: true }
    },
  })
  assert.deepEqual(confirmed, { status: 'applied', fastMode: true })
  assert.equal(reads, 2)
  assert.deepEqual(calls, [{
    action: 'configure-fast-mode-v1',
    session: baseChat.ref,
    expectedModelId: 'gpt-5',
    fastMode: true,
  }])

  // Control ok, but subsequent readback omits fastMode -> unconfirmed (never fabricated).
  const unconfirmed = await configureSessionFastMode({
    platform: {
      tasks: {
        async control() {
          return { ok: true }
        },
      },
    },
    expectedModelId: 'gpt-5',
    fastMode: true,
    async read() {
      return { ...baseChat }
    },
  })
  assert.deepEqual(unconfirmed, { status: 'unconfirmed', observed: undefined })

  // Model switched before control -> throws chat.changed without dispatching control.
  let dispatchedOnMismatch = false
  await assert.rejects(
    () =>
      configureSessionFastMode({
        platform: {
          tasks: {
            async control() {
              dispatchedOnMismatch = true
              return { ok: true }
            },
          },
        },
        expectedModelId: 'gpt-5',
        fastMode: true,
        async read() {
          return { ...baseChat, model: { providerId: 'openai', modelId: 'gpt-5-mini' } }
        },
      }),
    /chat\.changed/u,
  )
  assert.equal(dispatchedOnMismatch, false)

  // Control failure propagates error code cleanly.
  await assert.rejects(
    () =>
      configureSessionFastMode({
        platform: {
          tasks: {
            async control() {
              return { ok: false, error: { code: 'adapter-unavailable' } }
            },
          },
        },
        expectedModelId: 'gpt-5',
        fastMode: true,
        async read() {
          return { ...baseChat, fastMode: false }
        },
      }),
    /adapter-unavailable/u,
  )
})
