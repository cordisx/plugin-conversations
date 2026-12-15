import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export let LoadingState = undefined
export function __setHostLoadingState(next) {
  LoadingState = next
}
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const StatusBadge = el('span')
export const BrandIcon = el('span')
export const EmptyState = ({ title, action }) => React.createElement('div', { className: 'cx-empty-state' }, title, action)
export const SearchableMenu = el('div')
export const ReasoningSlider = el('div')
export const SessionExecutionPolicyControl = el('div')
export const WorkspaceColumns = undefined
export const MarkdownEditor = el('textarea')
export const MarkdownViewer = ({ source }) => React.createElement('div', null, String(source ?? ''))
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const Popover = ({ open, trigger, content, role, 'aria-label': ariaLabel, className }) => React.createElement(
  'div',
  { className: 'cx-menu-anchor' },
  trigger,
  open ? React.createElement('div', { className, role, 'aria-label': ariaLabel }, content) : null,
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
const cordisxUi = await import('cordisx/ui')
const { messages } = await import('../src/locales.ts')
const { HostLoadingState, resolveHostLoadingState } = await import('../src/host-loading-state.tsx')
const { OverviewEmptyPane } = await import('../src/overview-empty-pane.tsx')
const { ChatPaneLoadingSkeleton } = await import('../src/overview-lazy-panes.tsx')
const { ChatTurnList } = await import('../src/chat-turn-list.tsx')
const { GuestChatPane } = await import('../src/guest-chat-pane.tsx')
const { ConversationList } = await import('../src/conversation-list.tsx')
const { ComposerSkillMenu } = await import('../src/composer-skill-menu.tsx')
const { WorkspaceMentionPopover } = await import('../src/workspace-mention-picker.tsx')
const { emptyOrganizationState } = await import('../src/organization.ts')

const zhDict = messages(0)
const enDict = messages(1)
const tZh = key => zhDict[key] ?? key
const tEn = key => enDict[key] ?? key

function createMockHostLoadingState(captured) {
  return function MockHostLoadingState(props) {
    captured.push(props)
    return React.createElement(
      'div',
      {
        'data-mock-host-loading-state': 'true',
        'data-variant': props.variant ?? 'panel',
        'data-size': props.size ?? '',
        'data-delayed': props.delayed ? 'true' : 'false',
        className: props.className,
        role: 'status',
        'aria-busy': 'true',
      },
      props.label ? React.createElement('span', { 'data-loading-label': 'true' }, props.label) : null,
      props.description ? React.createElement('span', { 'data-loading-desc': 'true' }, props.description) : null,
    )
  }
}

test('resolveHostLoadingState resolves Host LoadingState function and returns undefined on older Hosts', () => {
  assert.equal(resolveHostLoadingState({}), undefined)
  assert.equal(resolveHostLoadingState({ LoadingState: undefined }), undefined)
  assert.equal(resolveHostLoadingState({ LoadingState: 'not-a-fn' }), undefined)
  const fn = () => null
  assert.equal(resolveHostLoadingState({ LoadingState: fn }), fn)
})

test('HostLoadingState delegates full contract to Host LoadingState and falls back cleanly on older Hosts', () => {
  const captured = []
  const MockHostLoader = createMockHostLoadingState(captured)

  try {
    // 1. Host provides LoadingState via cordisx/ui
    cordisxUi.__setHostLoadingState(MockHostLoader)
    const hostHtml = renderToStaticMarkup(
      React.createElement(HostLoadingState, {
        variant: 'page',
        size: 'lg',
        label: '正在加载对话…',
        description: '请稍候',
        delayed: true,
        'data-testid': 'brand-loader',
        fallback: React.createElement('p', { className: 'legacy-fallback' }, 'Legacy'),
      }),
    )
    assert.match(hostHtml, /data-mock-host-loading-state="true"/)
    assert.match(hostHtml, /data-variant="page"/)
    assert.match(hostHtml, /data-size="lg"/)
    assert.match(hostHtml, /data-delayed="true"/)
    assert.match(hostHtml, /正在加载对话…/)
    assert.match(hostHtml, /请稍候/)
    assert.doesNotMatch(hostHtml, /legacy-fallback/)
    assert.equal(captured.length, 1)
    assert.equal(captured[0]['data-testid'], 'brand-loader')

    // 2. Older Host omits LoadingState -> renders explicit fallback
    cordisxUi.__setHostLoadingState(undefined)
    const explicitFallbackHtml = renderToStaticMarkup(
      React.createElement(HostLoadingState, {
        variant: 'panel',
        label: '正在加载对话…',
        delayed: true,
        fallback: React.createElement('p', { className: 'cx-log-empty' }, '正在加载会话记录…'),
      }),
    )
    assert.doesNotMatch(explicitFallbackHtml, /data-mock-host-loading-state/)
    assert.match(explicitFallbackHtml, /class="cx-log-empty"/)
    assert.match(explicitFallbackHtml, /正在加载会话记录…/)

    // 3. Older Host with fallback={null} renders empty string (no layout flash)
    const nullFallbackHtml = renderToStaticMarkup(
      React.createElement(HostLoadingState, {
        variant: 'page',
        delayed: true,
        fallback: null,
      }),
    )
    assert.equal(nullFallbackHtml, '')

    // 4. Older Host with no explicit fallback renders accessible default status node
    const defaultFallbackHtml = renderToStaticMarkup(
      React.createElement(HostLoadingState, {
        variant: 'panel',
        label: 'Loading…',
        description: 'Syncing state',
      }),
    )
    assert.match(defaultFallbackHtml, /role="status"/)
    assert.match(defaultFallbackHtml, /aria-busy="true"/)
    assert.match(defaultFallbackHtml, /Loading…/)
    assert.match(defaultFallbackHtml, /Syncing state/)

    // 5. Explicit loadingStateComponent={null} forces fallback even when Host exports LoadingState
    cordisxUi.__setHostLoadingState(MockHostLoader)
    const forcedFallbackHtml = renderToStaticMarkup(
      React.createElement(HostLoadingState, {
        loadingStateComponent: null,
        fallback: React.createElement('span', { className: 'forced-legacy' }, 'Fallback'),
      }),
    )
    assert.match(forcedFallbackHtml, /forced-legacy/)
    assert.doesNotMatch(forcedFallbackHtml, /data-mock-host-loading-state/)
  } finally {
    cordisxUi.__setHostLoadingState(undefined)
  }
})

test('plugin-conversations loading surfaces adopt Host LoadingState and degrade cleanly on older Hosts', () => {
  const captured = []
  const MockHostLoader = createMockHostLoadingState(captured)
  const SESSION_REF = { providerId: 'openai', remoteSessionId: 'sess-loader-1' }
  const fakePlatform = {
    status: () => ({ mode: 'ready', hostId: 'loader-test-host', supportedCapabilities: ['tasks.content.read'] }),
    tasks: {
      read: () => new Promise(() => {}),
    },
  }

  try {
    // --- New Host (LoadingState exported) ---
    cordisxUi.__setHostLoadingState(MockHostLoader)

    // OverviewEmptyPane initial catalog loading
    const emptyPaneHostHtml = renderToStaticMarkup(
      React.createElement(OverviewEmptyPane, {
        t: tZh,
        showExpandListButton: false,
        unavailable: false,
        catalogLoaded: false,
        hasSessions: false,
        canCreate: true,
        busy: false,
        onExpandList: () => {},
        onOpenCreate: () => {},
      }),
    )
    assert.match(emptyPaneHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(emptyPaneHostHtml, /data-variant="page"/)
    assert.match(emptyPaneHostHtml, /data-delayed="true"/)
    assert.match(emptyPaneHostHtml, /正在加载会话列表…/)

    // ChatPaneLoadingSkeleton lazy suspense fallback
    const skeletonHostHtml = renderToStaticMarkup(
      React.createElement(ChatPaneLoadingSkeleton, { label: tEn('chat.loading') }),
    )
    assert.match(skeletonHostHtml, /cx-pane-header/)
    assert.match(skeletonHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(skeletonHostHtml, /data-variant="panel"/)
    assert.match(skeletonHostHtml, /data-delayed="true"/)
    assert.match(skeletonHostHtml, /Loading chat history…/)
    assert.doesNotMatch(skeletonHostHtml, /cx-list-skeleton/)

    // ChatTurnList switching/loading thread (delayed=true by default)
    const turnListHostHtml = renderToStaticMarkup(
      React.createElement(ChatTurnList, {
        t: tZh,
        chat: undefined,
        error: '',
        logRef: { current: null },
        busy: false,
        onScrollStickChange: () => {},
        onCopyMessage: () => {},
      }),
    )
    assert.match(turnListHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(turnListHostHtml, /data-variant="panel"/)
    assert.match(turnListHostHtml, /data-delayed="true"/)
    assert.match(turnListHostHtml, /正在加载会话记录…/)

    // GuestChatPane initial transcript loading keeps #104 header title skeleton + uses Host LoadingState in body
    const guestHostHtml = renderToStaticMarkup(
      React.createElement(GuestChatPane, {
        t: tZh,
        platform: fakePlatform,
        target: SESSION_REF,
        allowLiveStream: false,
      }),
    )
    assert.match(guestHostHtml, /data-guest-title-skeleton="true"/)
    assert.match(guestHostHtml, /cx-guest-markdown-preloader/)
    assert.match(guestHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(guestHostHtml, /data-variant="panel"/)
    assert.match(guestHostHtml, /data-delayed="false"/)
    assert.match(guestHostHtml, /正在加载会话记录…/)

    // ConversationList initial loading
    const listHostHtml = renderToStaticMarkup(
      React.createElement(ConversationList, {
        t: tZh,
        sessions: [],
        models: [],
        runtimeTargets: [],
        org: emptyOrganizationState(),
        creating: false,
        filter: '',
        busy: false,
        catalogLoaded: false,
        unavailable: false,
        hasMore: false,
        canCreate: true,
        canTaskControl: false,
        archivedOpen: false,
        onArchivedOpenChange: () => {},
        onFilterChange: () => {},
        onSearchSubmit: () => {},
        onLoadMore: () => {},
        onOpenCreate: () => {},
        onSelectSession: () => {},
        onArchiveOrRestore: () => {},
        onGroupModeChange: () => {},
        onCreateGroupAndMove: () => {},
        onRenameGroup: () => {},
        onDeleteGroup: () => {},
        onToggleSectionCollapsed: () => {},
        onTogglePin: () => {},
        onSetSessionGroup: () => {},
        onSetSessionTags: () => {},
        onMoveSession: () => {},
        onMoveSessionByDelta: () => {},
      }),
    )
    assert.match(listHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(listHostHtml, /data-variant="panel"/)
    assert.match(listHostHtml, /data-size="sm"/)
    assert.match(listHostHtml, /data-delayed="true"/)
    assert.doesNotMatch(listHostHtml, /cx-list-skeleton/)

    // Inline popovers (Skills + Workspace Mentions)
    const skillHostHtml = renderToStaticMarkup(
      React.createElement(ComposerSkillMenu, {
        t: tZh,
        controller: {
          open: true,
          active: { trigger: '/', query: '', start: 0, end: 1 },
          loading: true,
          error: '',
          skills: [],
          highlightedIndex: 0,
          setHighlightedIndex: () => {},
          selectSkill: () => {},
          closeMenu: () => {},
        },
      }),
    )
    assert.match(skillHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(skillHostHtml, /data-variant="inline"/)
    assert.match(skillHostHtml, /data-size="sm"/)

    const mentionHostHtml = renderToStaticMarkup(
      React.createElement(WorkspaceMentionPopover, {
        t: tZh,
        controller: {
          mode: 'at',
          cwd: '/workspace/demo',
          query: 'app',
          loading: true,
          entries: [],
          references: [],
          highlightedIndex: 0,
          setHighlightedIndex: () => {},
          setBrowseQuery: () => {},
          selectEntry: () => {},
          removeReference: () => {},
          closePopover: () => {},
        },
      }),
    )
    assert.match(mentionHostHtml, /data-mock-host-loading-state="true"/)
    assert.match(mentionHostHtml, /data-variant="inline"/)
    assert.match(mentionHostHtml, /data-size="sm"/)

    // --- Older Host (LoadingState undefined) ---
    cordisxUi.__setHostLoadingState(undefined)

    const emptyPaneLegacyHtml = renderToStaticMarkup(
      React.createElement(OverviewEmptyPane, {
        t: tZh,
        showExpandListButton: false,
        unavailable: false,
        catalogLoaded: false,
        hasSessions: false,
        canCreate: true,
        busy: false,
        onExpandList: () => {},
        onOpenCreate: () => {},
      }),
    )
    assert.doesNotMatch(emptyPaneLegacyHtml, /data-mock-host-loading-state/)
    assert.match(emptyPaneLegacyHtml, /class="cx-empty-text"/)
    assert.match(emptyPaneLegacyHtml, /正在加载会话列表…/)

    const skeletonLegacyHtml = renderToStaticMarkup(
      React.createElement(ChatPaneLoadingSkeleton, { label: tZh('chat.loading') }),
    )
    assert.doesNotMatch(skeletonLegacyHtml, /data-mock-host-loading-state/)
    assert.match(skeletonLegacyHtml, /cx-list-skeleton/)

    const guestLegacyHtml = renderToStaticMarkup(
      React.createElement(GuestChatPane, {
        t: tZh,
        platform: fakePlatform,
        target: SESSION_REF,
        allowLiveStream: false,
      }),
    )
    assert.doesNotMatch(guestLegacyHtml, /data-mock-host-loading-state/)
    assert.match(guestLegacyHtml, /data-guest-title-skeleton="true"/)
    assert.match(guestLegacyHtml, /class="cx-log-empty"/)
    assert.match(guestLegacyHtml, /正在加载会话记录…/)
  } finally {
    cordisxUi.__setHostLoadingState(undefined)
  }
})
