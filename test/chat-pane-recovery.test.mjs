import assert from 'node:assert/strict'
import test from 'node:test'
import './source-imports.mjs'

const { createChatRecoveryController, isTransientChatErrorMessage, isTransientChatReadError } = await import(
  '../src/use-chat-pane-recovery.ts'
)
const { messages } = await import('../src/locales.ts')
const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

function createFakeTimers() {
  let nextId = 1
  const scheduled = new Map()
  return {
    scheduled,
    timers: {
      setTimeout(fn, ms) {
        const id = nextId++
        scheduled.set(id, { fn, ms })
        return id
      },
      clearTimeout(id) {
        scheduled.delete(id)
      },
    },
    async flushNext() {
      const first = scheduled.entries().next()
      assert.ok(!first.done, 'expected a scheduled timer')
      const [id, entry] = first.value
      scheduled.delete(id)
      entry.fn()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    },
  }
}

function createFakeEventTarget() {
  const listeners = new Map()
  return {
    listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn()
    },
    count(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

test('isTransientChatReadError separates transient disconnects from terminal errors', () => {
  assert.equal(isTransientChatReadError(new Error('adapter-unavailable')), true)
  assert.equal(isTransientChatReadError(new Error('adapter-failure')), true)
  assert.equal(isTransientChatReadError(new Error('TypeError: Failed to fetch')), true)
  assert.equal(isTransientChatReadError('Request timed out (503)'), true)
  assert.equal(isTransientChatReadError('ECONNRESET'), true)

  assert.equal(isTransientChatReadError(new Error('permission-denied')), false)
  assert.equal(isTransientChatReadError(new Error('permission-scope-denied')), false)
  assert.equal(isTransientChatReadError(new Error('not-found')), false)
  assert.equal(isTransientChatReadError(new Error('invalid-request')), false)
  assert.equal(isTransientChatReadError(new Error('wrong.ref')), false)
  assert.equal(isTransientChatReadError(new Error('adapter-read-only')), false)
  assert.equal(isTransientChatReadError(new Error('unsupported')), false)
  assert.equal(isTransientChatReadError(new Error('')), false)
})

test('isTransientChatErrorMessage matches localized adapter-unavailable/failure banners and rejects terminal errors', () => {
  assert.equal(isTransientChatErrorMessage(tZh('adapter-unavailable'), tZh), true)
  assert.equal(isTransientChatErrorMessage(tEn('adapter-unavailable'), tEn), true)
  assert.equal(isTransientChatErrorMessage(tZh('adapter-failure'), tZh), true)
  assert.equal(isTransientChatErrorMessage(tEn('adapter-failure'), tEn), true)
  assert.equal(isTransientChatErrorMessage('Request timed out (503)', tZh), true)
  assert.equal(isTransientChatErrorMessage(tZh('permission-denied'), tZh), false)
  assert.equal(isTransientChatErrorMessage(tEn('permission-denied'), tEn), false)
  assert.equal(isTransientChatErrorMessage('', tZh), false)
})

test('createChatRecoveryController recovers on cordisx:reconnected even when hasChat is true and error came from external poll', async () => {
  const fakeTimers = createFakeTimers()
  const win = createFakeEventTarget()
  let hasError = true
  let attempts = 0
  const ctrl = createChatRecoveryController({
    retryDelaysMs: [100, 200],
    timers: fakeTimers.timers,
    win,
    isActive: () => true,
    hasTransientError: () => hasError,
    shouldRecoverOnReconnect: () => true,
    attempt: async () => {
      attempts += 1
      hasError = false
      return 'recovered'
    },
  })

  win.dispatch('cordisx:reconnected')
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(attempts, 1)
  assert.equal(hasError, false)
  assert.equal(fakeTimers.scheduled.size, 0)
  ctrl.dispose()
})

test('createChatRecoveryController retries with backoff and stops on recovery', async () => {
  const fakeTimers = createFakeTimers()
  let hasError = true
  let attempts = 0
  const ctrl = createChatRecoveryController({
    retryDelaysMs: [100, 200, 400],
    timers: fakeTimers.timers,
    isActive: () => true,
    hasTransientError: () => hasError,
    shouldRecoverOnReconnect: () => hasError,
    attempt: async () => {
      attempts += 1
      if (attempts === 1) return 'transient'
      hasError = false
      return 'recovered'
    },
  })

  ctrl.startBackoff()
  assert.equal(fakeTimers.scheduled.size, 1)
  assert.equal([...fakeTimers.scheduled.values()][0].ms, 100)

  await fakeTimers.flushNext()
  assert.equal(attempts, 1)
  assert.equal(fakeTimers.scheduled.size, 1)
  assert.equal([...fakeTimers.scheduled.values()][0].ms, 200)

  await fakeTimers.flushNext()
  assert.equal(attempts, 2)
  assert.equal(fakeTimers.scheduled.size, 0)
  ctrl.dispose()
})

test('createChatRecoveryController stops immediately on terminal error', async () => {
  const fakeTimers = createFakeTimers()
  let hasError = true
  let attempts = 0
  const ctrl = createChatRecoveryController({
    retryDelaysMs: [100, 200],
    timers: fakeTimers.timers,
    isActive: () => true,
    hasTransientError: () => hasError,
    shouldRecoverOnReconnect: () => hasError,
    attempt: async () => {
      attempts += 1
      hasError = false
      return 'terminal'
    },
  })

  ctrl.startBackoff()
  await fakeTimers.flushNext()
  assert.equal(attempts, 1)
  assert.equal(fakeTimers.scheduled.size, 0)
  ctrl.dispose()
})

test('createChatRecoveryController responds to cordisx:reconnected, online, visibilitychange, and cleans up on dispose', async () => {
  const fakeTimers = createFakeTimers()
  const win = createFakeEventTarget()
  const doc = { ...createFakeEventTarget(), visibilityState: 'hidden' }
  let hasError = true
  let hasChat = false
  let attempts = 0
  let reconnectSignals = 0

  const ctrl = createChatRecoveryController({
    retryDelaysMs: [100, 200],
    timers: fakeTimers.timers,
    win,
    doc,
    isActive: () => true,
    hasTransientError: () => hasError,
    shouldRecoverOnReconnect: () => hasError || !hasChat,
    onReconnectSignal: () => {
      reconnectSignals += 1
    },
    attempt: async () => {
      attempts += 1
      return 'transient'
    },
  })

  // Hidden tab defers backoff timer without firing attempt.
  ctrl.startBackoff()
  await fakeTimers.flushNext()
  assert.equal(attempts, 0)
  assert.equal(fakeTimers.scheduled.size, 1)

  // Becoming visible triggers immediate retry.
  doc.visibilityState = 'visible'
  doc.dispatch('visibilitychange')
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(attempts, 1)

  // cordisx:reconnected triggers reconnect signal + immediate retry.
  win.dispatch('cordisx:reconnected')
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(reconnectSignals, 1)
  assert.equal(attempts, 2)

  // online triggers reconnect signal + immediate retry.
  win.dispatch('online')
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(reconnectSignals, 2)
  assert.equal(attempts, 3)

  // Dispose removes all listeners and cancels pending timers.
  ctrl.dispose()
  assert.equal(fakeTimers.scheduled.size, 0)
  assert.equal(win.count('cordisx:reconnected'), 0)
  assert.equal(win.count('online'), 0)
  assert.equal(doc.count('visibilitychange'), 0)

  win.dispatch('cordisx:reconnected')
  await Promise.resolve()
  assert.equal(attempts, 3)
})

test('createChatRecoveryController retries after skipped overlapping poll when error remains transient', async () => {
  const fakeTimers = createFakeTimers()
  let attempts = 0
  const ctrl = createChatRecoveryController({
    retryDelaysMs: [50, 100],
    timers: fakeTimers.timers,
    isActive: () => true,
    hasTransientError: () => true,
    shouldRecoverOnReconnect: () => true,
    attempt: async () => {
      attempts += 1
      return attempts === 1 ? 'skipped' : 'recovered'
    },
  })

  ctrl.startBackoff()
  await fakeTimers.flushNext()
  assert.equal(attempts, 1)
  assert.equal(fakeTimers.scheduled.size, 1)
  assert.equal([...fakeTimers.scheduled.values()][0].ms, 100)

  await fakeTimers.flushNext()
  assert.equal(attempts, 2)
  assert.equal(fakeTimers.scheduled.size, 0)
  ctrl.dispose()
})
