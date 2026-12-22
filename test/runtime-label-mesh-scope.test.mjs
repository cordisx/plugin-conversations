import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'
import { collectRuntimeOptions, scopeRuntimeTargetsToSession } from '../src/runtime-targets.ts'

const target = (runtimeId, runtimeLabel, providerId, modelId = 'm1', serviceId = providerId) => ({
  runtimeId,
  runtimeLabel,
  serviceId,
  serviceLabel: runtimeLabel,
  model: {
    contract: 'cordisx.platform-model/v1',
    schemaVersion: 1,
    ref: { providerId, modelId },
    hostId: providerId,
    label: modelId,
  },
})

test('collectRuntimeOptions never lets legacy Mesh displayName prefixes overwrite local runtime labels', () => {
  const targets = [
    target('codex', 'Codex', 'openai', 'gpt-6.3-astra'),
    target('agy', 'AGY', 'agy-local', 'gemini-4-neon'),
    target('claude-code', 'Claude Code', 'claude-code-local', 'claude-opus'),
    target('aiden', 'Aiden', 'acp-aiden', 'gpt-6.1-sol'),
    target('dsh', 'DSH', 'acp-dsh-deepseek', 'deepseek-flash'),
    // Legacy Mesh targets appended after local targets with peer prefix in runtimeLabel:
    target('codex', 'miniapp-gear · openai', 'mesh:node_gear:openai', 'gpt-6.2-sol'),
    target('agy', 'miniapp-gear · AGY', 'mesh:node_gear:acp-agy-fm-aiden', 'gemini-4-neon'),
    target('claude-code', 'miniapp-gear · Claude Code', 'mesh:node_gear:claude-code-local', 'default'),
    target('dsh', 'miniapp-gear · DSH', 'mesh:node_gear:acp-dsh-agent-plan', 'ark-code-latest'),
  ]

  const options = collectRuntimeOptions(targets)
  assert.deepEqual(options, [
    { id: 'codex', label: 'Codex' },
    { id: 'agy', label: 'Antigravity' },
    { id: 'claude-code', label: 'Claude Code' },
    { id: 'aiden', label: 'Aiden' },
    { id: 'dsh', label: 'DSH' },
  ])
  for (const option of options) {
    assert.equal(option.label.includes('miniapp-gear'), false)
    assert.equal(option.label.includes(' · '), false)
  }
})

test('collectRuntimeOptions strips peer prefix even when only legacy Mesh targets are present', () => {
  const targets = [
    target('codex', 'miniapp-gear · openai', 'mesh:node_gear:openai'),
    target('agy', 'miniapp-gear · AGY', 'mesh:node_gear:acp-agy-fm-aiden'),
    target('claude-code', 'miniapp-gear · Claude Code', 'mesh:node_gear:claude-code-local'),
    target('dsh', 'miniapp-gear · DSH', 'mesh:node_gear:acp-dsh-agent-plan'),
  ]
  assert.deepEqual(collectRuntimeOptions(targets), [
    { id: 'codex', label: 'Codex' },
    { id: 'agy', label: 'Antigravity' },
    { id: 'claude-code', label: 'Claude Code' },
    { id: 'dsh', label: 'DSH' },
  ])
})

test('scopeRuntimeTargetsToSession keeps local sessions on local targets and Mesh sessions on their node', () => {
  const targets = [
    target('codex', 'Codex', 'openai'),
    target('agy', 'AGY', 'acp-agy-fm-aiden'),
    target('codex', 'Codex', 'mesh:node_a:openai'),
    target('dsh', 'DSH', 'mesh:node_a:acp-dsh-agent-plan'),
    target('codex', 'Codex', 'mesh:node_b:openai'),
  ]

  assert.deepEqual(
    scopeRuntimeTargetsToSession(targets, 'acp-agy-fm-aiden').map(t => t.model.ref.providerId),
    ['openai', 'acp-agy-fm-aiden'],
  )
  assert.deepEqual(
    scopeRuntimeTargetsToSession(targets, 'mesh:node_a:openai').map(t => t.model.ref.providerId),
    ['mesh:node_a:openai', 'mesh:node_a:acp-dsh-agent-plan'],
  )
  assert.deepEqual(
    scopeRuntimeTargetsToSession(targets, 'mesh:node_b:openai').map(t => t.model.ref.providerId),
    ['mesh:node_b:openai'],
  )
})
