import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  canRecoverExecutionPolicyObservation,
  EXECUTION_POLICY_RECOVERY_MARKER,
  formatExecutionPolicyRecoveryMessage,
  hasUsableNativeExecutionPolicy,
  recoverExecutionPolicyObservation,
} = await import('../src/execution-policy-recovery.ts')
const { messages } = await import('../src/locales.ts')

const EXACT_REF = { providerId: 'codex', remoteSessionId: 'local-ended-1' }
const FULL_CAPS = ['models.read', 'tasks.catalog.read', 'tasks.content.read', 'tasks.control', 'turns.submit']
const VALID_OBSERVED_POLICY = {
  contract: 'cordisx.platform-execution-policy/v1',
  schemaVersion: 1,
  access: 'observed',
  review: { observationId: '11111111-1111-4111-8111-111111111111' },
  scope: 'read-only',
  approval: 'on-request',
  reviewer: 'user',
  networkAccess: false,
  profileKind: 'built-in',
}

function makeChat(overrides = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: EXACT_REF,
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
    connectionState: 'resume-required',
    executionPolicyRecovery: EXECUTION_POLICY_RECOVERY_MARKER,
    turns: [{ id: 'turn-1', state: 'completed', items: [] }],
    ...overrides,
  }
}

test('canRecoverExecutionPolicyObservation strictly intersects exact marker, resume-required, active, idle, unobserved, and capabilities', () => {
  // Eligible ended local Codex session after Web Host restart.
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    true,
  )

  // New chat (no chat) and old Host / SSH / ACP (no exact marker) MUST fail closed.
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: undefined,
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ executionPolicyRecovery: undefined }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ executionPolicyRecovery: 'resume-to-observe-v2' }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ executionPolicyRecovery: true }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )

  // Wrong connectionState, archived/deleted, running/unknown turn, outstanding op, unverified creation -> false.
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ connectionState: 'connected' }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ state: 'archived' }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ turns: [{ id: 't1', state: 'in-progress', items: [] }] }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ turns: [{ id: 't1', state: 'unknown', items: [] }] }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
      hasOutstandingOperation: true,
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
      creationUnverified: true,
    }),
    false,
  )

  // Already observed native policy, missing capabilities, or non-read-write Host mode -> false.
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat({ executionPolicy: VALID_OBSERVED_POLICY }),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: ['tasks.content.read'],
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: ['tasks.control'],
      platformMode: 'read-write',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'unavailable',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: FULL_CAPS,
      platformMode: 'read-only',
    }),
    false,
  )
  assert.equal(
    canRecoverExecutionPolicyObservation({
      chat: makeChat(),
      supportedCapabilities: FULL_CAPS,
    }),
    false,
  )

  // Malformed executionPolicy does not count as usable native observation.
  assert.equal(hasUsableNativeExecutionPolicy(makeChat({ executionPolicy: { access: 'observed' } })), false)
  assert.equal(hasUsableNativeExecutionPolicy(makeChat({ executionPolicy: VALID_OBSERVED_POLICY })), true)
})

test('recoverExecutionPolicyObservation verifies pre-read, invokes tasks.control continue, and requires fresh observed executionPolicy on post-read', async () => {
  const trace = []
  const reads = [
    makeChat(),
    makeChat({
      connectionState: 'connected',
      executionPolicyRecovery: undefined,
      executionPolicy: VALID_OBSERVED_POLICY,
    }),
  ]
  const platform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
    tasks: {
      control: async input => {
        trace.push(['control', input])
        return {
          ok: true,
          value: {
            action: 'continue',
            session: { ref: EXACT_REF, state: 'active' },
          },
        }
      },
    },
  }
  const outcome = await recoverExecutionPolicyObservation({
    platform,
    session: EXACT_REF,
    read: async () => {
      trace.push(['read'])
      return reads.shift()
    },
    isCurrent: () => true,
  })

  assert.equal(outcome.status, 'observed')
  assert.deepEqual(trace, [
    ['read'],
    ['control', { action: 'continue', session: EXACT_REF }],
    ['read'],
  ])
})

test('recoverExecutionPolicyObservation skips tasks.control when pre-flight read already observes fresh policy or becomes ineligible', async () => {
  let controlCalls = 0
  const platform = {
    status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
    tasks: {
      control: async () => {
        controlCalls += 1
        return { ok: true, value: { action: 'continue', session: { ref: EXACT_REF, state: 'active' } } }
      },
    },
  }

  const alreadyObserved = await recoverExecutionPolicyObservation({
    platform,
    session: EXACT_REF,
    read: async () => makeChat({ executionPolicy: VALID_OBSERVED_POLICY }),
    isCurrent: () => true,
  })
  assert.equal(alreadyObserved.status, 'observed')
  assert.equal(controlCalls, 0)

  const nowRunning = await recoverExecutionPolicyObservation({
    platform,
    session: EXACT_REF,
    read: async () => makeChat({ turns: [{ id: 't2', state: 'in-progress', items: [] }] }),
    isCurrent: () => true,
  })
  assert.deepEqual(nowRunning, { status: 'unavailable', code: 'recovery.ineligible' })
  assert.equal(controlCalls, 0)

  // Read-only or missing platform status.mode MUST fail closed without calling tasks.control even if tasks.control is listed.
  for (
    const badStatus of [{ mode: 'read-only', supportedCapabilities: FULL_CAPS }, { supportedCapabilities: FULL_CAPS }]
  ) {
    const blocked = await recoverExecutionPolicyObservation({
      platform: {
        status: () => badStatus,
        tasks: platform.tasks,
      },
      session: EXACT_REF,
      read: async () => makeChat(),
      isCurrent: () => true,
    })
    assert.deepEqual(blocked, { status: 'unavailable', code: 'recovery.ineligible' })
    assert.equal(controlCalls, 0)
  }
})

test('recoverExecutionPolicyObservation never treats history read without fresh executionPolicy as success and never auto-retries errors', async () => {
  const zhDict = messages(0)
  const enDict = messages(1)
  const tZh = key => zhDict[key]
  const tEn = key => enDict[key]

  // 1. Continue succeeds and post-read returns history, but still NO executionPolicy -> unconfirmed (NOT observed!).
  let reads = [makeChat(), makeChat({ connectionState: 'connected', executionPolicyRecovery: undefined })]
  let controlCalls = 0
  const historyOnly = await recoverExecutionPolicyObservation({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
      tasks: {
        control: async () => {
          controlCalls += 1
          return { ok: true, value: { action: 'continue', session: { ref: EXACT_REF, state: 'active' } } }
        },
      },
    },
    session: EXACT_REF,
    read: async () => reads.shift(),
    isCurrent: () => true,
  })
  assert.deepEqual(historyOnly, { status: 'unconfirmed', code: 'policy.unobserved' })
  assert.equal(controlCalls, 1)
  assert.match(formatExecutionPolicyRecoveryMessage(historyOnly, tZh), /尚未读回新的原生权限观察/u)
  assert.match(formatExecutionPolicyRecoveryMessage(historyOnly, tEn), /no fresh native permission observation/u)

  // 2. Permission denied -> rejected, single attempt only.
  controlCalls = 0
  const rejected = await recoverExecutionPolicyObservation({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
      tasks: {
        control: async () => {
          controlCalls += 1
          return { ok: false, error: { code: 'permission-denied', message: 'denied' } }
        },
      },
    },
    session: EXACT_REF,
    read: async () => makeChat(),
    isCurrent: () => true,
  })
  assert.deepEqual(rejected, { status: 'rejected', code: 'permission-denied' })
  assert.equal(controlCalls, 1)

  // 3. Timeout / uncertain -> unconfirmed, single attempt only.
  controlCalls = 0
  const timedOut = await recoverExecutionPolicyObservation({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
      tasks: {
        control: async () => {
          controlCalls += 1
          return { ok: false, error: { code: 'timeout', message: 'timed out' } }
        },
      },
    },
    session: EXACT_REF,
    read: async () => makeChat(),
    isCurrent: () => true,
  })
  assert.deepEqual(timedOut, { status: 'unconfirmed', code: 'timeout' })
  assert.equal(controlCalls, 1)

  // 4. Mismatched session identity in control response -> unconfirmed wrong.ref, no post-read.
  let readCount = 0
  const wrongRef = await recoverExecutionPolicyObservation({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
      tasks: {
        control: async () => ({
          ok: true,
          value: {
            action: 'continue',
            session: { ref: { providerId: 'codex', remoteSessionId: 'other' }, state: 'active' },
          },
        }),
      },
    },
    session: EXACT_REF,
    read: async () => {
      readCount += 1
      return makeChat()
    },
    isCurrent: () => true,
  })
  assert.deepEqual(wrongRef, { status: 'unconfirmed', code: 'wrong.ref' })
  assert.equal(readCount, 1)

  // 5. Navigating away or generation change mid-flight -> stale without invoking tasks.control.
  let current = true
  controlCalls = 0
  const stale = await recoverExecutionPolicyObservation({
    platform: {
      status: () => ({ mode: 'read-write', supportedCapabilities: FULL_CAPS }),
      tasks: {
        control: async () => {
          controlCalls += 1
          return { ok: true, value: { action: 'continue', session: { ref: EXACT_REF, state: 'active' } } }
        },
      },
    },
    session: EXACT_REF,
    read: async () => {
      current = false
      return makeChat()
    },
    isCurrent: () => current,
  })
  assert.deepEqual(stale, { status: 'stale' })
  assert.equal(controlCalls, 0)
})

test('plugin keeps recovery strictly inside HostSessionExecutionPolicyControl without header buttons, message sends, or private bridges', async () => {
  const [recoverySource, hookSource, createComposer, chatPane, subcard, hostPolicy] = await Promise.all([
    readFile(new URL('../src/execution-policy-recovery.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/use-execution-policy-recovery.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-subcard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/host-execution-policy.tsx', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(createComposer, /policyRecovery|observationRecovery|execution-policy-recovery/u)
  assert.doesNotMatch(
    recoverySource,
    /turns\.submit|requestSessionExecutionReview|registerSessionReviewPanel|renderer\/icons/u,
  )
  assert.doesNotMatch(
    hookSource,
    /turns\.submit|saveDraft|setDraft|requestSessionExecutionReview|registerSessionReviewPanel|renderer\/icons/u,
  )
  assert.match(chatPane, /useExecutionPolicyRecovery/u)
  assert.match(subcard, /observationRecovery=\{policyRecovery\}/u)
  assert.match(hostPolicy, /observationRecovery\?:/u)
})
