import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentTarget, planTarget } from '../src/target-selection.ts'

const chat = {
  ref: { providerId: 'service-a', remoteSessionId: 'chat' },
  model: { providerId: 'service-a', modelId: 'one' },
  hostId: 'opaque-a',
}
const model = (providerId, modelId, hostId, features = []) => ({
  ref: { providerId, modelId },
  hostId,
  features,
})

test('an unchanged target needs no model-catalog entry or control operation', () => {
  assert.deepEqual(planTarget(chat, currentTarget(chat), [], false), { kind: 'unchanged' })
})

test('an advertised same-connection model change is staged for configuration', () => {
  const target = model('service-a', 'two', 'opaque-a', ['configure-idle-model/v1', 'reasoning-effort/high'])
  const choice = { providerId: 'service-a', modelId: 'two', hostId: 'opaque-a', effort: 'high' }
  assert.deepEqual(planTarget(chat, choice, [target], true), { kind: 'configure', model: target, effort: 'high' })
  assert.deepEqual(planTarget(chat, { ...choice, effort: 'unsupported' }, [target], true), { kind: 'unavailable' })
})

test('a different connection or a model without in-place support requires continuation', () => {
  const other = model('service-b', 'one', 'opaque-b', ['configure-idle-model/v1'])
  const choice = { providerId: 'service-b', modelId: 'one', hostId: 'opaque-b' }
  assert.deepEqual(planTarget(chat, choice, [other], true), { kind: 'continuation', model: other })
  const sameService = model('service-a', 'two', 'opaque-a')
  assert.deepEqual(
    planTarget(chat, { providerId: 'service-a', modelId: 'two', hostId: 'opaque-a' }, [sameService], true),
    { kind: 'continuation', model: sameService },
  )
})

test('a missing, stale, or ambiguous selected target never dispatches', () => {
  const target = model('service-a', 'two', 'opaque-a')
  const choice = { providerId: 'service-a', modelId: 'two', hostId: 'opaque-a' }
  assert.deepEqual(planTarget(chat, { ...choice, hostId: undefined }, [target], true), { kind: 'unavailable' })
  assert.deepEqual(planTarget(chat, choice, [], true), { kind: 'unavailable' })
  assert.deepEqual(planTarget(chat, choice, [target, target], true), { kind: 'unavailable' })
})
