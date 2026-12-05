import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/prepare-send-target.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
const moduleText = compiled.replace(
  /from ['"]\.\/(session|target-selection)\.js['"]/gu,
  (_, name) => `from '${new URL(`../src/${name}.ts`, import.meta.url).href}'`,
)
const { prepareSendTarget } = await import(`data:text/javascript;base64,${Buffer.from(moduleText).toString('base64')}`)

const ref = { providerId: 'a', remoteSessionId: 'one' }
const chat = { ref, hostId: 'h1', model: { providerId: 'a', modelId: 'one' }, state: 'active', turns: [] }
const model = (providerId, modelId, hostId, features = []) => ({ ref: { providerId, modelId }, hostId, features })
const base = {
  chat,
  models: [],
  canControl: true,
  selection: { providerId: 'a', modelId: 'one', hostId: 'h1' },
  configure: async () => {
    throw Error('unexpected configure')
  },
}

test('the current target does not invoke a model change or create another session', async () => {
  assert.deepEqual(await prepareSendTarget(base), chat)
})

test('a supported in-place change is performed and its readback is checked before sending', async () => {
  const target = model('a', 'two', 'h1', ['configure-idle-model/v1'])
  let calls = 0
  const run = {
    ...base,
    models: [target],
    selection: { providerId: 'a', modelId: 'two', hostId: 'h1' },
    configure: async () => {
      calls++
      return { ...chat, model: target.ref }
    },
  }
  assert.equal((await prepareSendTarget(run)).model.modelId, 'two')
  assert.equal(calls, 1)
  await assert.rejects(prepareSendTarget({ ...run, configure: async () => chat }), /wrong.model/)
})

test('a different service fails closed without copying history to a new task', async () => {
  const target = model('b', 'two', 'h2')
  const prior = { ...chat, turns: [{ state: 'completed', items: [{ kind: 'user-message', text: 'prior' }] }] }
  await assert.rejects(
    prepareSendTarget({
      ...base,
      chat: prior,
      models: [target],
      selection: { providerId: 'b', modelId: 'two', hostId: 'h2' },
    }),
    /target.continuation-unavailable/,
  )
})

test('busy source history does not change the destination', async () => {
  const target = model('b', 'two', 'h2')
  const run = {
    ...base,
    models: [target],
    selection: { providerId: 'b', modelId: 'two', hostId: 'h2' },
    configure: async () => {
      throw Error('unexpected configure')
    },
  }
  await assert.rejects(
    prepareSendTarget({ ...run, chat: { ...chat, turns: [{ state: 'in-progress', items: [] }] } }),
    /target.busy/,
  )
})
