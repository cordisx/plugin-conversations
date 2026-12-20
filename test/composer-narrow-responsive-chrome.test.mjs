import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build as viteBuild } from 'vite'

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url))
const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

const findChromeBinary = () => CHROME_CANDIDATES.find(candidate => existsSync(candidate))

test('composer CSS defines @container inline-size narrow icon-only collapse without forced 2-row wrapping', async () => {
  const [composerCss, settingsCss] = await Promise.all([
    readFile(new URL('../src/composer.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/composer-settings.css', import.meta.url), 'utf8'),
  ])

  assert.doesNotMatch(composerCss, /!important/u, 'composer.css must not use !important')
  assert.doesNotMatch(settingsCss, /!important/u, 'composer-settings.css must not use !important')
  assert.match(composerCss, /\.cx-composer-bar\s*\{[^}]*container-type:\s*inline-size;/u)
  assert.match(composerCss, /\.cx-composer-bar\s*\{[^}]*flex-wrap:\s*nowrap;/u)
  assert.match(composerCss, /\.cx-composer-left\s*\{[^}]*flex-wrap:\s*nowrap;/u)
  assert.match(composerCss, /\.cx-composer-actions\s*\{[^}]*flex-wrap:\s*nowrap;/u)
  assert.match(composerCss, /@container\s+composer-bar\s*\(max-width:\s*460px\)/u)
  assert.match(composerCss, /@container\s+composer-bar\s*\(max-width:\s*380px\)/u)
  assert.match(composerCss, /\.cx-permission-trigger-inline[\s\S]*?\.cxr-exec-policy-trigger-label/u)
  assert.match(composerCss, /\.cx-permission-trigger-inline[\s\S]*?\.cxr-exec-policy-caret/u)
  assert.match(composerCss, /\.cx-composer-left\s+\.cx-model-trigger-label\s*\{\s*display:\s*none;\s*\}/u)
  assert.doesNotMatch(settingsCss, /\.cx-composer-left\s*\{[^}]*flex:\s*1\s+1\s+100%/u)
})

async function buildNarrowComposerHarness(workDir) {
  const entryPath = path.join(workDir, 'harness.tsx')
  const outDir = path.join(workDir, 'dist')
  const p = rel => JSON.stringify(path.join(PROJECT_ROOT, rel))

  const uiShimPath = path.join(workDir, 'cordisx-ui-shim.tsx')
  await writeFile(
    uiShimPath,
    `import React from 'react'
const ICON_PATHS = {
  create: 'M5 3h10l4 4v14H5V3Zm2 2v14h10V8h-3V5H7Zm4 5h2v2h2v2h-2v2h-2v-2H9v-2h2v-2Z',
  folder: 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  'host:folder': 'M3 5h7l2 2h9v12H3V5Zm2 2v10h14V9h-7.83l-2-2H5Z',
  'host:key': 'M14 4a6 6 0 0 0-5.66 8H3v4h3v3h4v-3h2v-2.34A6 6 0 1 0 14 4Zm0 2a4 4 0 1 1-3.36 6.17L10.34 12H5v2h3v3h1v-3h2.2l.3-.76A4 4 0 0 1 14 6Zm2 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z',
  'host:turns-control': 'M12 2 4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3Zm0 2.18 6 2.25v4.66c0 3.92-2.55 7.57-6 8.69-3.45-1.12-6-4.77-6-8.69V6.43l6-2.25Z',
  file: 'M6 2h8l5 5v15H6V2Zm2 2v16h9V8h-4V4H8Z',
  readiness: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4-6.3 6.3Z',
  'host:review': 'm5 12 4 4L19 6l1.4 1.4L9 18.8l-5.4-5.4L5 12Z',
  'host:new': 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
  'host:plus': 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
  'host:back': 'M15.4 5.4 8.8 12l6.6 6.6-1.4 1.4L6 12l8-8 1.4 1.4Z',
  'host:sidebar-expand': 'M4 5h16v14H4V5Zm2 2v10h3V7H6Zm5 0v10h7V7h-7Z',
  'host:chat': 'M4 4h16v12H7l-3 3V4Zm2 2v8.17L7.17 13H18V6H6Z',
  'host:settings': 'M12 8.5A3.5 3.5 0 1 0 15.5 12 3.5 3.5 0 0 0 12 8.5Zm8 3.5a7.8 7.8 0 0 0-.12-1.36l2.06-1.6-2-3.46-2.46 1a7.9 7.9 0 0 0-2.36-1.36L14.74 2h-4l-.38 2.72a7.9 7.9 0 0 0-2.36 1.36l-2.46-1-2 3.46 2.06 1.6a8.2 8.2 0 0 0 0 2.72l-2.06 1.6 2 3.46 2.46-1a7.9 7.9 0 0 0 2.36 1.36L10.74 22h4l.38-2.72a7.9 7.9 0 0 0 2.36-1.36l2.46 1 2-3.46-2.06-1.6c.08-.44.12-.9.12-1.36Z',
  'host:reset': 'M12 5V2L7 6l5 4V7a5 5 0 1 1-4.9 6h-2.02A7 7 0 1 0 12 5Z',
  runtime: 'M4 5h16v14H4V5Zm2 2v10h12V7H6Zm2 2.5 2.5 2.5L8 14.5l1.1 1.1L12.7 12 9.1 8.4 8 9.5Zm5 4.5h3v1.5h-3V14Z',
}
export const Button = ({ children, variant, presentation, className, ...rest }) => (
  <button
    type='button'
    className={[presentation === 'icon' ? 'cxr-ui-icon-action' : 'cxr-ui-button', className].filter(Boolean).join(' ')}
    data-variant={variant}
    data-presentation={presentation}
    {...rest}
  >
    {children}
  </button>
)
export const Icon = ({ name, className, ...rest }) => (
  <span className={['cxr-ui-icon', className].filter(Boolean).join(' ')} data-icon-name={name} {...rest}>
    <svg viewBox='0 0 24 24' fill='currentColor' focusable='false'>
      <path d={ICON_PATHS[name] ?? 'M5 5h14v14H5V5Zm2 2v10h10V7H7Z'} />
    </svg>
  </span>
)
export const BrandIcon = ({ kind, id, className = 'cx-brand-icon', size = 16 }) => {
  const isProvider = kind === 'provider'
  const isModel = kind === 'model'
  return (
    <span
      className={['cxr-ui-icon', className].filter(Boolean).join(' ')}
      data-brand-kind={kind}
      data-brand-id={id}
      style={{ width: size, height: size }}
      aria-hidden='true'
    >
      {isProvider
        ? (
          <svg viewBox='0 0 24 24' fill='none'>
            <rect x='3' y='3' width='18' height='18' rx='5' fill='rgba(96, 165, 250, 0.18)' stroke='#60a5fa' strokeWidth='1.7' />
            <path d='M8.5 15.5L12 8.5l3.5 7M9.7 13.3h4.6' stroke='#60a5fa' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round' />
          </svg>
        )
        : isModel
        ? (
          <svg viewBox='0 0 24 24' fill='none'>
            <circle cx='12' cy='12' r='8.5' fill='rgba(167, 139, 250, 0.16)' stroke='#a78bfa' strokeWidth='1.7' />
            <path d='M12 7.5c2.2 1.8 3.2 4 3.2 6.5a3.2 3.2 0 1 1-6.4 0c0-2.5 1-4.7 3.2-6.5Z' fill='#a78bfa' />
          </svg>
        )
        : (
          <svg viewBox='0 0 24 24' fill='currentColor'>
            <path d='M4 5h16v14H4V5Zm2 2v10h12V7H6Zm2 2.5 2.5 2.5L8 14.5l1.1 1.1L12.7 12 9.1 8.4 8 9.5Zm5 4.5h3v1.5h-3V14Z' />
          </svg>
        )}
    </span>
  )
}
export const SessionExecutionPolicyControl = ({ className, policy, locale, disabled }) => {
  const fullAccess = policy?.scope === 'full-access'
  const zh = locale === 'zh-CN'
  const label = fullAccess ? (zh ? '完全访问权限' : 'Full access') : (zh ? '默认权限' : 'Ask before acting')
  const titleText = fullAccess
    ? (zh ? '执行范围: 完全访问权限 · 审批策略: 从不询问 (实时观察)' : 'Scope: Full access · Approval: Never ask (Observed)')
    : (zh ? '执行范围: 工作区可写 · 审批策略: 按需询问' : 'Scope: Workspace write · Approval: On request')
  return (
    <button
      type='button'
      className={['cxr-exec-policy-trigger', className].filter(Boolean).join(' ')}
      data-permission-preset={fullAccess ? 'full-access' : 'ask'}
      data-full-access={fullAccess ? 'true' : undefined}
      aria-label={titleText}
      title={titleText}
      aria-haspopup='menu'
      aria-expanded={false}
      disabled={disabled}
    >
      <Icon name={fullAccess ? 'host:key' : 'host:turns-control'} className='cxr-exec-policy-icon' aria-hidden='true' />
      <span className='cxr-exec-policy-trigger-label'>{label}</span>
      <svg className='cxr-exec-policy-caret' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
        <path d='M3 4.5L6 7.5L9 4.5' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round' strokeLinejoin='round' />
      </svg>
    </button>
  )
}
export const MarkdownEditor = React.forwardRef(({ value, onValueChange, placeholder, className, embedded, inlineReplacements, onInlineReplacementHover, onInlineReplacementClick, onInlineReplacementRemove, onSelectionChange, ...rest }, ref) => (
  <textarea
    ref={ref}
    className={['cx-composer-input', className].filter(Boolean).join(' ')}
    placeholder={placeholder}
    value={value}
    onChange={e => onValueChange?.(e.currentTarget.value)}
    {...rest}
  />
))
export const MarkdownViewer = ({ source }) => <div>{String(source ?? '')}</div>
export const SearchField = ({ className, value, onChange, ...rest }) => (
  <input
    {...rest}
    type='text'
    role='searchbox'
    className={className}
    value={value}
    onChange={e => onChange?.(e.currentTarget.value)}
  />
)
export const Dialog = ({ open, children }) => (open ? <div role='dialog'>{children}</div> : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => (
  <span className='cxr-ui-popover__anchor'>
    {trigger}
    {open ? <div className={className} role={role} aria-label={ariaLabel}>{content}</div> : null}
  </span>
)
`,
    'utf8',
  )

  const harnessSource = `
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ${p('src/conversation.css')}
import ${p('src/conversation-menus.css')}
import ${p('src/composer.css')}
import ${p('src/composer-settings.css')}
import ${p('src/composer-top-status-bar.css')}
import ${p('src/composer-workspace-badge.css')}
import ${p('src/workspace-picker.css')}
import { ChatToolbar } from ${p('src/chat-toolbar.tsx')}
import { ChatComposerPrimaryAction } from ${p('src/chat-composer-controls.tsx')}
import { ChatPermissionControl, ComposerSubcard, RuntimeIconSwitcher } from ${p('src/composer-subcard.tsx')}
import { ComposerWorkspaceBadge } from ${p('src/composer-workspace-badge.tsx')}
import { OverviewCreatePane } from ${p('src/overview-create-pane.tsx')}
import { modelSelectionKey } from ${p('src/create-composer.tsx')}
import { messages } from ${p('src/locales.ts')}

const dict = messages(0)
const t = key => dict[key] ?? key

const DOUBAO_MODEL = {
  contract: 'cordisx.platform-model/v1',
  schemaVersion: 1,
  ref: { providerId: 'ark', modelId: 'doubao-seed-2-1-pro' },
  hostId: 'codex-local',
  label: 'Doubao-Seed-2.1-Pro',
  isDefault: true,
  features: ['creation-settings/v1', 'reasoning-effort/medium', 'reasoning-effort/high'],
}

const RUNTIME_TARGET = {
  runtimeId: 'codex',
  runtimeLabel: 'Codex',
  serviceId: 'ark',
  serviceLabel: 'Volcengine Ark',
  model: DOUBAO_MODEL,
}

const OBSERVED_FULL_ACCESS_CHAT = {
  contract: 'cordisx.platform-session/v1',
  schemaVersion: 1,
  ref: { providerId: 'ark', remoteSessionId: 'session-narrow-1' },
  hostId: 'codex-local',
  model: { providerId: 'ark', modelId: 'doubao-seed-2-1-pro' },
  cwd: '/Users/dev/cordisx/plugin-conversations',
  state: 'active',
  turns: [],
  executionPolicy: {
    contract: 'cordisx.platform-execution-policy/v1',
    schemaVersion: 1,
    access: 'observed',
    scope: 'full-access',
    approval: 'never',
    profileKind: 'built-in',
  },
}

const DUMMY_BOOK = {
  data: {
    draft: { text: '', note: '' },
    queue: [],
    receipt: null,
    order: ['source', 'sender', 'chat'],
  },
  change: async () => {},
}

const DUMMY_FILES = {
  files: [],
  readyStagedAttachments: [],
  stagedAttachments: [],
  reading: false,
  stagedUploading: false,
  rejections: [],
  disabledPasteNames: [],
  pasteRejectionBlocked: false,
  sendEvaluation: { allowed: true, reasons: [] },
  steerEvaluation: { allowed: true, reasons: [] },
  capability: { canSelectText: true, acceptAttr: '' },
  inputRef: { current: null },
  openFilePicker: () => {},
  handleFileInputChange: () => {},
  handlePaste: () => {},
  removeFile: () => {},
  dismissNotices: () => {},
}

function ChatPaneFixture({ width, narrowAttr = false, runningWithDraft = false, showHeader = true, label }) {
  const [draftText, setDraftText] = useState(runningWithDraft ? '继续排查窄屏布局' : '')
  const [selection, setSelection] = useState({
    providerId: 'ark',
    modelId: 'doubao-seed-2-1-pro',
    hostId: 'codex-local',
    effort: 'high',
  })
  const runtimeBtnRef = React.useRef(null)

  return (
    <div
      className='cx-fixture-column'
      data-fixture='chat'
      data-fixture-width={width}
      style={{ width }}
    >
      {label && <div className='cx-fixture-caption'>{label}</div>}
      <div className='cx-conversations cx-fixture-shell' data-embedded='true' data-narrow={narrowAttr ? 'true' : undefined}>
        <section className='cx-chat-pane'>
          {showHeader && (
            <header className='cx-pane-header'>
              <div className='cx-header-main'>
                <div className='cx-header-identity'>
                  <h2 className='cx-pane-title'>多窗口分屏对话 · Composer 窄屏验证</h2>
                </div>
              </div>
            </header>
          )}
          <div className='cx-chat-log cx-fixture-log'>
            <div className='cx-log-inner'>
              <section className='cx-turn'>
                <article className='cx-chat-message' data-role='user-message'>
                  <div className='cx-chat-bubble'>窗口变窄的时候，底部工具栏调整为只展示图标、不展示文字。</div>
                </article>
                <article className='cx-chat-message' data-role='assistant-message'>
                  <div className='cx-chat-bubble'>已为 Composer 底部工具栏接入 @container 响应式折叠，窄屏下自动切换为单行等高图标，悬停保留完整 tooltip。</div>
                </article>
              </section>
            </div>
          </div>
          <div className='cx-composer-dock'>
            <div className='cx-composer-inner'>
              <div className='cx-composer-stack'>
                <div className='cx-composer-box'>
                  <textarea
                    className='cx-composer-input'
                    aria-label={t('message')}
                    placeholder={t('message.placeholder')}
                    value={draftText}
                    onChange={e => setDraftText(e.currentTarget.value)}
                  />
                  <ChatToolbar
                    t={t}
                    models={[DOUBAO_MODEL]}
                    runtimeTargets={[RUNTIME_TARGET]}
                    chat={OBSERVED_FULL_ACCESS_CHAT}
                    book={DUMMY_BOOK}
                    selection={selection}
                    appliedEffort='high'
                    onSelectionChange={setSelection}
                    busy={false}
                    running={runningWithDraft}
                    showNote={false}
                    onToggleNote={() => {}}
                    read={async () => OBSERVED_FULL_ACCESS_CHAT}
                    work={async run => { await run() }}
                  >
                    <ChatPermissionControl
                      t={t}
                      chat={OBSERVED_FULL_ACCESS_CHAT}
                      runtimeTargets={[RUNTIME_TARGET]}
                      busy={false}
                    />
                    <ChatComposerPrimaryAction
                      t={t}
                      running={runningWithDraft}
                      hasDraftContent={Boolean(draftText.trim())}
                      canSteer={true}
                      canControlTurn={true}
                      canSubmitTurn={true}
                      busy={false}
                      submitDisabled={!draftText.trim()}
                      steerDisabled={!draftText.trim()}
                      onSend={() => {}}
                      onSteer={() => {}}
                      onQueue={() => {}}
                      onStop={() => {}}
                    />
                  </ChatToolbar>
                </div>
                <ComposerSubcard
                  t={t}
                  collapsible={false}
                  left={<ComposerWorkspaceBadge t={t} session={OBSERVED_FULL_ACCESS_CHAT} runtimeTargets={[RUNTIME_TARGET]} />}
                  right={
                    <RuntimeIconSwitcher
                      t={t}
                      hasRuntimeCatalog={true}
                      runtimes={[{ id: 'codex', label: 'Codex' }]}
                      activeRuntimeId='codex'
                      activeRuntimeLabel='Codex'
                      open={false}
                      onOpenChange={() => {}}
                      onSelectRuntime={() => {}}
                      triggerRef={runtimeBtnRef}
                    />
                  }
                />
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}

function CreatePaneFixture({ width, narrowAttr = false, label }) {
  const [draft, setDraft] = useState({ text: '', note: '' })
  const [choices, setChoices] = useState({ effort: 'high', approval: 'default', sandbox: 'default', mcp: 'default', names: '' })
  const [cwd, setCwd] = useState('/Users/dev/cordisx/plugin-conversations')

  return (
    <div
      className='cx-fixture-column'
      data-fixture='create'
      data-fixture-width={width}
      style={{ width }}
    >
      {label && <div className='cx-fixture-caption'>{label}</div>}
      <div className='cx-conversations cx-fixture-shell' data-embedded='true' data-narrow={narrowAttr ? 'true' : undefined}>
        <OverviewCreatePane
          t={t}
          showExpandListButton={false}
          models={[DOUBAO_MODEL]}
          sessions={[]}
          runtimeTargets={[RUNTIME_TARGET]}
          providerFilter='ark'
          setProviderFilter={() => {}}
          chosen={modelSelectionKey(DOUBAO_MODEL)}
          setChosen={() => {}}
          selectedModel={DOUBAO_MODEL}
          choices={choices}
          setChoices={setChoices}
          cwd={cwd}
          setCwd={setCwd}
          draft={draft}
          onDraftChange={setDraft}
          filesController={DUMMY_FILES}
          busy={false}
          pending={false}
          canCreateAndSend={true}
          onExpandList={() => {}}
          onReturnToList={() => {}}
          onSend={() => {}}
        />
      </div>
    </div>
  )
}

function App() {
  const [mode, setMode] = useState('test')
  const [width, setWidth] = useState(600)
  const [narrowAttr, setNarrowAttr] = useState(false)
  const [runningWithDraft, setRunningWithDraft] = useState(false)

  useEffect(() => {
    window.__composerNarrowHarness = {
      setTheme: theme => { document.documentElement.dataset.theme = theme },
      setState: next => {
        if (next.mode !== undefined) setMode(next.mode)
        if (next.width !== undefined) setWidth(next.width)
        if (next.narrowAttr !== undefined) setNarrowAttr(next.narrowAttr)
        if (next.runningWithDraft !== undefined) setRunningWithDraft(next.runningWithDraft)
      },
    }
  }, [])

  if (mode === 'gallery') {
    return (
      <div className='cx-gallery-root'>
        <header className='cx-gallery-header'>
          <div className='cx-gallery-title'>CordisX plugin-conversations · Composer Narrow-Width Responsive Collapse</div>
          <div className='cx-gallery-sub'>Single-row @container collapse across wide (600px) &amp; narrow (420px / 340px / 280px) ChatPane &amp; OverviewCreatePane</div>
        </header>
        <div className='cx-gallery-grid'>
          <div className='cx-gallery-row'>
            <ChatPaneFixture width={600} label='ChatPane · 600px (Full labels)' />
            <ChatPaneFixture width={420} label='ChatPane · 420px (Icon-only)' />
            <ChatPaneFixture width={340} label='Side ChatPane · 340px (Icon-only)' />
          </div>
          <div className='cx-gallery-row'>
            <CreatePaneFixture width={600} label='OverviewCreatePane · 600px (Full labels)' />
            <CreatePaneFixture width={420} label='OverviewCreatePane · 420px (Icon-only)' />
            <ChatPaneFixture width={280} runningWithDraft={true} label='ChatPane · 280px + Stop/Steer' />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className='cx-test-stage'>
      <ChatPaneFixture width={width} narrowAttr={narrowAttr} runningWithDraft={runningWithDraft} />
      <CreatePaneFixture width={width} narrowAttr={narrowAttr} />
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
`
  await writeFile(entryPath, harnessSource, 'utf8')

  await viteBuild({
    root: workDir,
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: {
      alias: {
        'cordisx/react': 'react',
        'cordisx/ui': uiShimPath,
        react: path.join(PROJECT_ROOT, 'node_modules/react'),
        'react-dom': path.join(PROJECT_ROOT, 'node_modules/react-dom'),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: false,
      cssCodeSplit: false,
      lib: {
        entry: entryPath,
        formats: ['es'],
        fileName: () => 'bundle.js',
        cssFileName: 'style',
      },
    },
  })

  await writeFile(
    path.join(outDir, 'index.html'),
    `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><style>
      /* Host-injected base styles matching production cordisx/ui load order (before plugin stylesheet) */
      .cxr-ui-icon { display: inline-flex; align-items: center; justify-content: center; line-height: 0; width: 1em; height: 1em; }
      .cxr-ui-icon > svg { width: 100%; height: 100%; display: block; }
      .cxr-ui-popover__anchor { display: inline-flex; align-items: center; }
      .cxr-ui-icon-action { display: grid; width: 29px; height: 29px; place-items: center; border: 0; padding: 0; background: transparent; color: var(--cx-muted); cursor: pointer; }
      .cxr-ui-icon-action:hover:not(:disabled) { background: var(--cx-hover); color: var(--cx-text); }
      .cxr-ui-icon-action[data-variant="primary"] { background: var(--cx-text); color: var(--cx-surface); }
      .cxr-ui-icon-action[data-variant="secondary"] { border: 1px solid var(--cx-border); background: var(--cx-surface-raised); color: var(--cx-text); }
      .cxr-ui-icon-action:disabled { opacity: 0.35; cursor: not-allowed; }
      .cxr-exec-policy-trigger { display: inline-flex; align-items: center; gap: 5px; min-height: 28px; max-width: 15rem; padding: 0 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--cx-muted); font: inherit; font-size: 12px; line-height: 1.3; cursor: pointer; min-width: 0; touch-action: manipulation; transition: background-color 120ms ease, color 120ms ease; }
      .cxr-exec-policy-trigger:hover:not(:disabled), .cxr-exec-policy-trigger[aria-expanded="true"] { background: var(--cx-hover); color: var(--cx-text); }
      .cxr-exec-policy-trigger[data-full-access="true"] { color: var(--cx-warning, #e7b75b); }
      .cxr-exec-policy-trigger-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .cxr-exec-policy-icon { width: 14px; height: 14px; flex: none; }
      .cxr-exec-policy-caret { width: 12px; height: 12px; flex: none; opacity: 0.68; }
    </style><link rel="stylesheet" href="/style.css"><style>
      html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      :root {
        --cx-header-height: 48px;
        --cx-header-padding-block: 8px;
        --cx-column-inset: 14px;
        --cx-header-control-size: 32px;
      }
      :root[data-theme="dark"] {
        color-scheme: dark;
        --cx-surface: #111318;
        --cx-surface-raised: #1a1e26;
        --cx-border: rgba(255, 255, 255, 0.12);
        --cx-text: #f3f4f6;
        --cx-muted: #9ca3af;
        --cx-hover: rgba(255, 255, 255, 0.08);
        --cx-danger: #f87171;
        --cx-warning: #e7b75b;
        --cx-primary: #60a5fa;
        --cx-focus: #60a5fa;
        --cx-shadow: rgba(0, 0, 0, 0.45);
        background: #0b0d11;
        color: #f3f4f6;
      }
      :root[data-theme="light"] {
        color-scheme: light;
        --cx-surface: #ffffff;
        --cx-surface-raised: #f8fafc;
        --cx-border: rgba(15, 23, 42, 0.12);
        --cx-text: #0f172a;
        --cx-muted: #64748b;
        --cx-hover: rgba(15, 23, 42, 0.06);
        --cx-danger: #dc2626;
        --cx-warning: #d97706;
        --cx-primary: #2563eb;
        --cx-focus: #2563eb;
        --cx-shadow: rgba(15, 23, 42, 0.14);
        background: #eef2f6;
        color: #0f172a;
      }
      .cx-test-stage { display: flex; flex-direction: row; gap: 16px; padding: 16px; align-items: flex-start; }
      .cx-gallery-root { display: flex; flex-direction: column; gap: 14px; padding: 18px 22px 22px; box-sizing: border-box; min-height: 100vh; }
      .cx-gallery-header { display: flex; flex-direction: column; gap: 4px; }
      .cx-gallery-title { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
      .cx-gallery-sub { font-size: 12.5px; color: var(--cx-muted); }
      .cx-gallery-grid { display: flex; flex-direction: column; gap: 16px; }
      .cx-gallery-row { display: flex; flex-direction: row; gap: 16px; align-items: stretch; }
      .cx-fixture-column { display: flex; flex-direction: column; gap: 6px; flex: 0 0 auto; min-width: 0; }
      .cx-fixture-caption { font-size: 12px; font-weight: 600; color: var(--cx-muted); padding-inline: 2px; }
      .cx-conversations[data-embedded="true"].cx-fixture-shell { flex: 0 0 380px; height: 380px; border: 1px solid var(--cx-border); border-radius: 12px; background: var(--cx-surface); color: var(--cx-text); overflow: hidden; box-shadow: 0 6px 24px var(--cx-shadow); }
      .cx-fixture-log { padding: 14px 18px 8px; font-size: 13px; }
      .cx-composer-input { width: 100%; min-height: 36px; max-height: 72px; resize: none; border: 0; outline: 0; background: transparent; color: var(--cx-text); font: inherit; font-size: 13.5px; line-height: 1.45; box-sizing: border-box; }
    </style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>`,
    'utf8',
  )

  return outDir
}

function startStaticServer(dir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqPath = (req.url || '/').split('?')[0]
        const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/u, '')
        const full = path.join(dir, rel)
        const data = await readFile(full)
        const ct = rel.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : rel.endsWith('.js')
          ? 'application/javascript; charset=utf-8'
          : rel.endsWith('.css')
          ? 'text/css; charset=utf-8'
          : 'application/octet-stream'
        res.writeHead(200, { 'content-type': ct })
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end('Not found')
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, port: addr.port })
    })
  })
}

async function launchChromeCdp(chromeBin, profileDir) {
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      '--window-size=1480,900',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  let stderr = ''
  const wsUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new Error(`Timed out waiting for Chrome DevTools URL. stderr=${stderr}`))
    }, 15_000)

    const onChunk = chunk => {
      stderr += chunk.toString('utf8')
      const match = /DevTools listening on (ws:\/\/[^\s]+)/u.exec(stderr)
      if (match) {
        clearTimeout(timeout)
        resolve(match[1])
      }
    }
    proc.stderr.on('data', onChunk)
    proc.stdout.on('data', onChunk)
    proc.once('exit', code => {
      clearTimeout(timeout)
      reject(new Error(`Chrome exited early with code ${code}. stderr=${stderr}`))
    })
  })

  const port = new URL(wsUrl).port
  const targetsResp = await fetch(`http://127.0.0.1:${port}/json/list`)
  const targets = await targetsResp.json()
  const pageTarget = targets.find(item => item.type === 'page') ?? targets[0]
  assert.ok(pageTarget?.webSocketDebuggerUrl, 'expected a DevTools page target')

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const exceptions = []
  ws.addEventListener('message', event => {
    const msg = JSON.parse(String(event.data))
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
      else resolve(msg.result)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params?.exceptionDetails?.text || 'Runtime exception')
    }
  })

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })

  const evalJson = async expression => {
    const res = await send('Runtime.evaluate', {
      expression: `(async () => JSON.stringify(await (${expression})()))()`,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(`CDP eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    }
    return JSON.parse(res.result.value)
  }

  const close = async () => {
    try {
      ws.close()
    } catch { /* ignore */ }
    proc.kill('SIGTERM')
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        proc.kill('SIGKILL')
        resolve()
      }, 3_000)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1480,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  })

  return { send, evalJson, close, exceptions }
}

test('Real Headless Chrome 2x Retina: Composer bottom toolbar stays single-row and collapses cleanly to icon-only at narrow widths across ChatPane & OverviewCreatePane in Dark & Light themes', async tCtx => {
  const chromeBin = findChromeBinary()
  if (!chromeBin) {
    tCtx.skip('Chrome/Chromium binary not available in this environment')
    return
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'cx-composer-narrow-chrome-'))
  const profileDir = path.join(workDir, 'chrome-profile')
  let server
  let cdp

  try {
    const distDir = await buildNarrowComposerHarness(workDir)
    const started = await startStaticServer(distDir)
    server = started.server
    cdp = await launchChromeCdp(chromeBin, profileDir)

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${started.port}/` })
    await cdp.evalJson(`async () => {
      for (let i = 0; i < 60; i++) {
        if (window.__composerNarrowHarness && document.querySelectorAll('.cx-composer-bar').length === 2) return true
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error('Narrow composer harness did not mount in time')
    }`)

    const widths = [600, 480, 420, 340, 280]
    for (const theme of ['dark', 'light']) {
      for (const paneWidth of widths) {
        const narrowAttr = paneWidth <= 420
        const runningWithDraft = paneWidth === 280
        await cdp.evalJson(`async () => {
          window.__composerNarrowHarness.setTheme(${JSON.stringify(theme)})
          window.__composerNarrowHarness.setState({
            mode: 'test',
            width: ${paneWidth},
            narrowAttr: ${JSON.stringify(narrowAttr)},
            runningWithDraft: ${JSON.stringify(runningWithDraft)},
          })
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
          return true
        }`)

        const measurements = await cdp.evalJson(`async () => {
          const rect = el => {
            if (!el) return null
            const r = el.getBoundingClientRect()
            return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
          }
          return [...document.querySelectorAll('.cx-fixture-column')].map(col => {
            const kind = col.dataset.fixture
            const bar = col.querySelector('.cx-composer-bar')
            const barRect = rect(bar)
            const buttons = [...bar.querySelectorAll('button')].map(btn => {
              const r = rect(btn)
              return {
                className: btn.className,
                ariaLabel: btn.getAttribute('aria-label') || '',
                title: btn.getAttribute('title') || '',
                rect: r,
                centerY: r.top + r.height / 2,
              }
            })
            const modelLabel = bar.querySelector('.cx-model-trigger-label')
            const permLabel = bar.querySelector('.cx-subcard-trigger-label, .cxr-exec-policy-trigger-label')
            const permCaret = bar.querySelector('.cxr-exec-policy-caret')
            return {
              kind,
              barRect,
              buttons,
              modelLabelDisplay: modelLabel ? getComputedStyle(modelLabel).display : null,
              permLabelDisplay: permLabel ? getComputedStyle(permLabel).display : null,
              permCaretDisplay: permCaret ? getComputedStyle(permCaret).display : null,
            }
          })
        }`)

        assert.equal(measurements.length, 2, `Expected both ChatPane and OverviewCreatePane at ${paneWidth}px`)
        for (const m of measurements) {
          const ctx = `${theme} ${m.kind} @ ${paneWidth}px`
          assert.ok(m.barRect, `${ctx}: bar must render`)
          assert.ok(m.barRect.height <= 34, `${ctx}: bar must stay single-row (got height ${m.barRect.height}px)`)
          assert.ok(m.buttons.length >= 5, `${ctx}: expected at least 5 toolbar buttons`)

          // Strictly single-row vertical alignment, zero horizontal overlap, zero clipping.
          const baseCenterY = m.buttons[0].centerY
          for (let i = 0; i < m.buttons.length; i++) {
            const btn = m.buttons[i]
            assert.ok(
              Math.abs(btn.centerY - baseCenterY) <= 1.5,
              `${ctx}: button[${i}] (${btn.className}) centerY ${btn.centerY} misaligned with ${baseCenterY}`,
            )
            assert.ok(
              btn.rect.left >= m.barRect.left - 0.5 && btn.rect.right <= m.barRect.right + 0.5,
              `${ctx}: button[${i}] (${btn.className}) clipped outside bar bounds`,
            )
            if (i > 0) {
              assert.ok(
                btn.rect.left >= m.buttons[i - 1].rect.right - 0.5,
                `${ctx}: button[${i}] overlaps button[${i - 1}]`,
              )
            }
            assert.ok(btn.ariaLabel.length > 0, `${ctx}: button[${i}] must preserve non-empty aria-label`)
            assert.ok(btn.title.length > 0, `${ctx}: button[${i}] must preserve non-empty title tooltip`)
          }

          if (paneWidth >= 600) {
            assert.notEqual(m.modelLabelDisplay, 'none', `${ctx}: model label should be visible at 600px`)
            assert.notEqual(m.permLabelDisplay, 'none', `${ctx}: permission label should be visible at 600px`)
          } else if (paneWidth === 480) {
            // Stage 1: permission collapses to icon-only while model label stays visible.
            assert.notEqual(m.modelLabelDisplay, 'none', `${ctx}: model label should stay visible at 480px`)
            assert.equal(m.permLabelDisplay, 'none', `${ctx}: permission label must collapse to icon-only at 480px`)
            if (m.permCaretDisplay !== null) {
              assert.equal(m.permCaretDisplay, 'none', `${ctx}: Host permission caret must hide at 480px`)
            }
          } else {
            // Stage 2: both permission and model collapse cleanly to uniform 28x28 icon-only buttons.
            assert.equal(
              m.modelLabelDisplay,
              'none',
              `${ctx}: model label must collapse to icon-only at ${paneWidth}px`,
            )
            assert.equal(
              m.permLabelDisplay,
              'none',
              `${ctx}: permission label must collapse to icon-only at ${paneWidth}px`,
            )
            if (m.permCaretDisplay !== null) {
              assert.equal(m.permCaretDisplay, 'none', `${ctx}: Host permission caret must hide at ${paneWidth}px`)
            }
            for (const btn of m.buttons) {
              assert.ok(
                Math.abs(btn.rect.width - 28) <= 1 && Math.abs(btn.rect.height - 28) <= 1,
                `${ctx}: icon-only button (${btn.className}) must be uniform 28x28, got ${btn.rect.width}x${btn.rect.height}`,
              )
            }
          }
        }
      }
    }

    const screenshotDir = process.env.SAVE_NARROW_COMPOSER_SCREENSHOTS_DIR
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true })
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1460,
        height: 920,
        deviceScaleFactor: 2,
        mobile: false,
      })
      for (const theme of ['dark', 'light']) {
        await cdp.evalJson(`async () => {
          window.__composerNarrowHarness.setTheme(${JSON.stringify(theme)})
          window.__composerNarrowHarness.setState({ mode: 'gallery' })
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
          return true
        }`)
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
        const outPath = path.join(screenshotDir, `composer-narrow-${theme}-2x.png`)
        await writeFile(outPath, Buffer.from(data, 'base64'))
      }
    }

    assert.deepEqual(cdp.exceptions, [], `Unexpected browser runtime exceptions: ${cdp.exceptions.join('; ')}`)
  } finally {
    if (cdp) await cdp.close()
    if (server) await new Promise(resolve => server.close(resolve))
    await rm(workDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {})
  }
})
