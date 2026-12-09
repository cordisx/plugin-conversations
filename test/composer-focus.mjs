import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('composers embed MarkdownEditor and suppress inner focus outlines while preserving shell and control focus', async () => {
  const [chatPane, createComposer, markdownEditor, composerCss, conversationCss] = await Promise.all([
    readFile(new URL('../src/chat-pane.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-markdown-editor.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/conversation.css', import.meta.url), 'utf8'),
  ])

  assert.match(markdownEditor, /readonly embedded\?: boolean/)
  for (const source of [chatPane, createComposer]) {
    assert.match(source, /import \{ ComposerMarkdownEditor \} from '\.\/composer-markdown-editor\.js'/)
    assert.match(source, /<ComposerMarkdownEditor\b[\s\S]*?\bembedded\b[\s\S]*?\/>/)
  }

  assert.match(composerCss, /\.cx-composer-box:focus-within\s*\{/)
  assert.match(
    composerCss,
    /\.cx-composer-textarea:focus,\s*\.cx-composer-textarea:focus-visible\s*\{\s*outline:\s*none;/,
  )
  assert.match(composerCss, /\.cx-model-trigger:focus-visible/)
  assert.match(composerCss, /\.cx-cwd-input:focus-visible/)
  assert.match(conversationCss, /\.cx-chat-input:focus-visible/)
})
