import './source-imports.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
export const Button = ({ children, variant, presentation, ...rest }) =>
  React.createElement('button', {
    type: 'button',
    'data-variant': variant,
    'data-presentation': presentation,
    ...rest,
  }, children)
export const Icon = ({ name, className, ...rest }) =>
  React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = ({ children, tone, ...rest }) =>
  React.createElement('span', { 'data-tone': tone, ...rest }, children)
export const SearchField = ({ value, onChange, ...rest }) =>
  React.createElement('input', { value: value ?? '', onChange: e => onChange?.(e.target.value), readOnly: true, ...rest })
export const Select = ({ value, ...rest }) => React.createElement('div', { 'data-select': value, ...rest })
export const SelectionRail = ({ value, ...rest }) => React.createElement('div', { 'data-rail': value, ...rest })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content }) =>
  React.createElement('div', null, trigger, open ? content : null)
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const MarkdownEditor = React.forwardRef(
  ({ value, onValueChange, embedded: _embedded, inlineReplacements: _inlineReplacements, ...rest }, ref) =>
    React.createElement('textarea', { ref, value: value ?? '', onChange: e => onValueChange?.(e.target.value), ...rest })
)
`

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url.endsWith('/cordisx/dist/src/ui.js')) {
      return { format: 'module', source: CORDISX_UI_TEST_SHIM, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { messages } = await import('../src/locales.ts')
const { ChatHeader } = await import('../src/chat-header.tsx')
const { OverviewCreatePane } = await import('../src/overview-create-pane.tsx')

const dictZh = messages(0)
const tZh = key => dictZh[key] ?? key

const REF = { providerId: 'aiden', remoteSessionId: 'sess-narrow-back-1' }

const PROJECTION = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: REF,
  hostId: 'codex-local',
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  model: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
  cwd: '/Users/dev/cordisxmono',
  title: '窄屏返回按钮样式检查',
  state: 'active',
  updatedAt: '2026-12-12T07:00:00.000Z',
  turns: [],
}

const MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'aiden', modelId: 'gpt-6.1-terra' },
  hostId: 'codex-local',
  label: 'gpt-6.1-terra',
  isDefault: true,
  features: [],
}

const RUNTIME_TARGETS = [
  {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'aiden',
    serviceLabel: 'Aiden',
    model: MODEL,
  },
]

const EMPTY_FILES_CONTROLLER = {
  files: [],
  readyStagedAttachments: [],
  reading: false,
  stagedUploading: false,
  pasteRejectionBlocked: false,
  sendEvaluation: { allowed: true, incompatibleFileIds: [] },
  rejections: [],
  disabledPasteNames: [],
  capability: { canSelectText: true, acceptAttr: '*/*' },
  stagingMode: 'path-based',
  inputRef: { current: null },
  handleFileInputChange: () => {},
  handlePaste: () => {},
  dropZoneProps: {},
  openFilePicker: () => {},
  removeFile: () => {},
  dismissNotices: () => {},
}

function assertBackButtonMarkup(html, label) {
  const match = html.match(/<span class="cx-back-wrap"><button\b([^>]*)>([\s\S]*?)<\/button><\/span>/u)
  assert.ok(match, `${label}: expected .cx-back-wrap containing back button`)
  const [, attrs, inner] = match
  assert.match(attrs, /data-variant="ghost"/u, `${label}: back button must use ghost variant`)
  assert.match(attrs, /data-presentation="icon"/u, `${label}: back button must use icon presentation`)
  assert.match(
    attrs,
    /class="[^"]*\bcx-header-quick-btn\b[^"]*\bcx-back-btn\b[^"]*"/u,
    `${label}: back button must share cx-header-quick-btn and cx-back-btn classes`,
  )
  assert.match(attrs, /aria-label="返回会话列表"/u, `${label}: back button must keep accessible label`)
  assert.match(attrs, /title="返回会话列表"/u, `${label}: back button must keep tooltip title`)
  assert.match(inner, /data-icon="host:back"/u, `${label}: back button must render host:back icon`)
  assert.match(inner, /class="cx-btn-icon"/u, `${label}: back button icon must use cx-btn-icon`)
}

test('ChatHeader and OverviewCreatePane render narrow back button with cx-header-quick-btn cx-back-btn ghost icon contract', () => {
  const noop = () => {}

  const chatHeaderHtml = renderToStaticMarkup(
    React.createElement(ChatHeader, {
      t: tZh,
      platform: {
        tasks: { control: async () => ({ ok: true, value: { action: 'restore', session: PROJECTION } }) },
      },
      target: REF,
      chat: PROJECTION,
      runtime: { runtimeId: 'codex', runtimeLabel: 'Codex' },
      supportedCapabilities: ['tasks.control'],
      creationUnverified: false,
      hasOutstanding: false,
      busy: false,
      feedback: '',
      onBack: noop,
      onTogglePin: noop,
      resolveSessionLink: async () => 'http://127.0.0.1/sessions/aiden/sess-narrow-back-1',
      onToggleTrace: noop,
      work: async () => {},
      read: async () => PROJECTION,
      live: () => true,
      onFeedback: noop,
      onError: noop,
    }),
  )
  assertBackButtonMarkup(chatHeaderHtml, 'ChatHeader')

  const createPaneHtml = renderToStaticMarkup(
    React.createElement(OverviewCreatePane, {
      t: tZh,
      showExpandListButton: false,
      models: [MODEL],
      sessions: [],
      runtimeTargets: RUNTIME_TARGETS,
      providerFilter: 'aiden',
      setProviderFilter: noop,
      chosen: 'aiden:gpt-6.1-terra',
      setChosen: noop,
      selectedModel: MODEL,
      choices: {},
      setChoices: noop,
      cwd: '/Users/dev/cordisxmono',
      setCwd: noop,
      draft: { text: '', note: '' },
      onDraftChange: noop,
      filesController: EMPTY_FILES_CONTROLLER,
      busy: false,
      pending: false,
      canCreateAndSend: true,
      onExpandList: noop,
      onReturnToList: noop,
      onSend: noop,
    }),
  )
  assertBackButtonMarkup(createPaneHtml, 'OverviewCreatePane')
})

test('conversation.css aligns .cx-back-btn and .cx-back-wrap > button with header quick icon buttons', async () => {
  const css = await readFile(new URL('../src/conversation.css', import.meta.url), 'utf8')
  assert.match(css, /\.cx-back-wrap\s*\{[^}]*align-items:\s*center;[^}]*justify-content:\s*center;/u)
  assert.match(
    css,
    /\.cx-back-btn,\s*\.cx-back-wrap\s*>\s*button\s*\{[^}]*width:\s*var\(--cx-header-control-size,\s*32px\);/u,
  )
  assert.match(
    css,
    /\.cx-back-btn,\s*\.cx-back-wrap\s*>\s*button\s*\{[^}]*height:\s*var\(--cx-header-control-size,\s*32px\);/u,
  )
  assert.match(
    css,
    /\.cx-back-btn,\s*\.cx-back-wrap\s*>\s*button\s*\{[^}]*border:\s*0;[^}]*border-radius:\s*8px;[^}]*background:\s*transparent;/u,
  )
  assert.match(css, /\.cx-back-btn:hover:not\(:disabled\)/u)
  assert.match(css, /\.cx-back-btn:active:not\(:disabled\)/u)
  assert.match(css, /\.cx-back-btn:focus-visible/u)
  assert.match(
    css,
    /\.cx-back-btn\s+\.cx-btn-icon[\s\S]*width:\s*16px;[\s\S]*height:\s*16px;[\s\S]*font-size:\s*16px;/u,
  )
})
