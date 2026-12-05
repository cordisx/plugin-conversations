import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readInBackground } from '../src/background-read.ts'

const ref = { providerId: 'provider', remoteSessionId: 'session' }

test('an older Host is never polled through the prompting read method', async () => {
  let prompted = false
  const platform = {
    tasks: {
      read: async () => {
        prompted = true
      },
    },
  }
  assert.deepEqual(await readInBackground(platform, ref), { status: 'unsupported' })
  assert.equal(prompted, false)
})

test('background reads return data only when the Host authorizes the exact request', async () => {
  let input
  const chat = { ref, turns: [] }
  const platform = {
    tasks: {
      readIfAuthorized: async value => {
        input = value
        return { ok: true, value: chat }
      },
    },
  }
  assert.deepEqual(await readInBackground(platform, ref), { status: 'read', chat })
  assert.deepEqual(input, { session: ref })
  platform.tasks.readIfAuthorized = async () => ({ ok: false, error: { code: 'permission-denied' } })
  assert.deepEqual(await readInBackground(platform, ref), { status: 'unauthorized' })
})
