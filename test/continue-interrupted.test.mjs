import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) && specifier.endsWith('.js')
      && context.parentURL?.includes('/src/')
    ) {
      for (const ext of ['.ts', '.tsx']) {
        const candidate = specifier.slice(0, -3) + ext
        try {
          return nextResolve(candidate, context)
        } catch { /* try next */ }
      }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default ""' }
    }
    if ((url.endsWith('.ts') || url.endsWith('.tsx')) && url.includes('/src/')) {
      const source = readFileSync(new URL(url), 'utf8')
      const { outputText } = ts.transpileModule(source, {
        fileName: new URL(url).pathname,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      })
      return { format: 'module', shortCircuit: true, source: outputText }
    }
    return nextLoad(url, context)
  },
})

const { messages } = await import('../src/locales.ts')
const { ChatComposerPrimaryAction, computeChatComposerGuards, resolveComposerPrimaryAction } = await import(
  '../src/chat-composer-controls.tsx'
)

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

test('resolveComposerPrimaryAction returns continue only when idle, empty, and interrupted', () => {
  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: false,
      hasDraftContent: false,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: true,
      steerDisabled: true,
      canContinue: true,
    }),
    { mode: 'continue', disabled: false, showSecondaryStop: false },
  )

  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: false,
      hasDraftContent: true,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: true,
      busy: false,
      submitDisabled: false,
      steerDisabled: true,
      canContinue: true,
    }),
    { mode: 'send', disabled: false, showSecondaryStop: false },
  )

  assert.deepEqual(
    resolveComposerPrimaryAction({
      running: false,
      hasDraftContent: false,
      canSteer: true,
      canControlTurn: true,
      canSubmitTurn: false,
      busy: false,
      submitDisabled: true,
      steerDisabled: true,
      canContinue: true,
    }),
    { mode: 'send', disabled: true, showSecondaryStop: false },
  )
})

test('computeChatComposerGuards.canContinueInterrupted enforces all safety guards', () => {
  const baseFiles = {
    files: [],
    readyStagedAttachments: [],
    reading: false,
    stagedUploading: false,
    pasteRejectionBlocked: false,
    sendEvaluation: { allowed: true },
    steerEvaluation: { allowed: true },
  }
  const baseInput = {
    draft: { text: '', note: '' },
    book: { data: { queue: [], receipt: undefined, modelChange: undefined, continuation: undefined } },
    chat: { state: 'active', turns: [{ state: 'interrupted' }] },
    hasSelectedModel: true,
    quoteCount: 0,
    annotationCount: 0,
    fileRefCount: 0,
    files: baseFiles,
    busy: false,
    running: false,
    resumeNeeded: false,
    canControlTasks: true,
    meshPeerOffline: false,
  }
  assert.equal(computeChatComposerGuards(baseInput).canContinueInterrupted, true)
  assert.equal(
    computeChatComposerGuards({ ...baseInput, draft: { text: 'custom', note: '' } }).canContinueInterrupted,
    false,
  )
  assert.equal(computeChatComposerGuards({ ...baseInput, running: true }).canContinueInterrupted, false)
  assert.equal(computeChatComposerGuards({ ...baseInput, lastTurnState: 'completed' }).canContinueInterrupted, false)
  assert.equal(computeChatComposerGuards({ ...baseInput, meshPeerOffline: true }).canContinueInterrupted, false)
  assert.equal(
    computeChatComposerGuards({ ...baseInput, resumeNeeded: true, canControlTasks: false }).canContinueInterrupted,
    false,
  )
})

test('ChatComposerPrimaryAction renders continue button and invokes onContinue', () => {
  let continued = 0
  const element = ChatComposerPrimaryAction({
    t: makeT(0),
    running: false,
    hasDraftContent: false,
    canSteer: true,
    canControlTurn: true,
    canSubmitTurn: true,
    busy: false,
    submitDisabled: true,
    steerDisabled: true,
    canContinue: true,
    onSend: () => {},
    onSteer: () => {},
    onQueue: () => {},
    onStop: () => {},
    onContinue: () => {
      continued += 1
    },
  })
  const buttons = element.props.children.filter(Boolean)
  const primary = buttons[buttons.length - 1]
  assert.equal(primary.props['data-composer-action'], 'continue')
  assert.equal(primary.props['aria-label'], '继续')
  assert.equal(primary.props.disabled, false)
  primary.props.onClick()
  assert.equal(continued, 1)
})
