import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import './source-imports.mjs'

const CORDISX_UI_TEST_SHIM = `
import React from 'react'
const el = (tag, extra = {}) => ({ children, ...props }) => React.createElement(tag, { ...extra, ...props }, children)
export const Button = el('button', { type: 'button' })
export const Icon = ({ name, className, ...rest }) => React.createElement('span', { className, 'data-icon': name, ...rest })
export const SearchField = ({ value, placeholder }) => React.createElement('input', { value: value ?? '', placeholder, readOnly: true })
export const StatusBadge = el('span')
export const Select = el('div')
export const SelectionRail = el('div')
export const Dialog = ({ open, children }) => (open ? React.createElement('div', { role: 'dialog' }, children) : null)
export const DialogProvider = el('div')
export const Card = el('div')
export const EmptyState = el('div')
export const FieldList = el('div')
export const Disclosure = el('div')
export const Heading = el('h2')
export const HorizontalSplitPane = el('div')
export const HoverCard = el('div')
export const PanZoomCanvas = el('div')
export const FilterToolbar = el('div')
export const IdentityVisual = el('span')
export const MarkdownEditor = el('div')
export const MarkdownViewer = el('div')
export const AttachmentPlaceholder = el('div')
export const AgentAvatar = el('span')
export const Stack = el('div')
export const Text = el('span')
export const SchemaForm = el('div')
export function defineDialog(component) { return component }
export function useDialog() { return {} }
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
const { ConversationCard } = await import('../src/conversation-card.tsx')
const { ConversationList } = await import('../src/conversation-list.tsx')
const {
  ARCHIVE_CONFIRM_LEAVE_DELAY_MS,
  ARCHIVE_CONFIRM_TIMEOUT_MS,
  createInlineArchiveConfirmController,
} = await import('../src/inline-archive-confirm.ts')
const { messages } = await import('../src/locales.ts')
const { emptyOrganizationState } = await import('../src/organization.ts')

function makeT(lang = 0) {
  const dict = messages(lang)
  return key => dict[key] ?? key
}

function makeSession(id, extra = {}) {
  return {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: extra.providerId ?? 'openai', remoteSessionId: id },
    hostId: extra.hostId ?? 'codex-local',
    model: extra.model ?? { providerId: extra.providerId ?? 'openai', modelId: extra.modelId ?? 'gpt-5.4' },
    cwd: extra.cwd ?? '/Users/dev/miniapp-agent',
    title: extra.title ?? 'miniapp agent',
    state: 'active',
    supportedControlActions: ['archive', 'delete'],
    ...extra,
  }
}

function noop() {}

function createFakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    setTimer(callback, ms) {
      const id = nextId++
      timers.set(id, { at: now + ms, callback })
      return id
    },
    clearTimer(id) {
      timers.delete(id)
    },
    advance(ms) {
      const target = now + ms
      while (true) {
        let earliestId = null
        let earliest = null
        for (const [id, entry] of timers.entries()) {
          if (entry.at <= target && (earliest === null || entry.at < earliest.at)) {
            earliestId = id
            earliest = entry
          }
        }
        if (earliestId === null || earliest === null) break
        timers.delete(earliestId)
        now = earliest.at
        earliest.callback()
      }
      now = target
    },
    pendingCount() {
      return timers.size
    },
  }
}

test('hover action tray renders Archive icon button between Pin and More without any dialog', () => {
  const zhHtml = renderToStaticMarkup(
    React.createElement(ConversationCard, {
      t: makeT(0),
      session: makeSession('s-miniapp'),
      sectionId: 'ungrouped',
      cardIndex: 0,
      isSelected: false,
      isPinned: false,
      tags: [],
      isSwipedOpen: false,
      isMenuOpen: false,
      isDraggingSource: false,
      dropIndicator: null,
      canTaskControl: true,
      canDrag: true,
      canMoveUp: false,
      canMoveDown: false,
      busy: false,
      onSelect: noop,
      onTogglePin: noop,
      onArchiveOrRestore: noop,
      onSwipeOpenChange: noop,
      onOpenMenu: noop,
      onStartDrag: noop,
      onMoveDelta: noop,
    }),
  )

  assert.match(zhHtml, /data-action-count="3"/u)
  assert.match(zhHtml, /cx-row-action-archive/u)
  assert.match(zhHtml, /data-icon="host:archive"/u)
  assert.match(zhHtml, /aria-label="归档"/u)
  assert.doesNotMatch(zhHtml, /cx-row-action-confirm-label/u)
  assert.doesNotMatch(zhHtml, /role="dialog"/u)

  const pinIdx = zhHtml.indexOf('data-icon="host:pin"')
  const archiveIdx = zhHtml.indexOf('data-icon="host:archive"')
  const moreIdx = zhHtml.indexOf('data-icon="host:more"')
  assert.ok(pinIdx > 0 && archiveIdx > pinIdx && moreIdx > archiveIdx, 'order must be [Pin] [Archive] [More]')

  const enHtml = renderToStaticMarkup(
    React.createElement(ConversationCard, {
      t: makeT(1),
      session: makeSession('s-miniapp'),
      sectionId: 'ungrouped',
      cardIndex: 0,
      isSelected: false,
      isPinned: false,
      tags: [],
      isSwipedOpen: false,
      isMenuOpen: false,
      isDraggingSource: false,
      dropIndicator: null,
      canTaskControl: true,
      canDrag: true,
      canMoveUp: false,
      canMoveDown: false,
      busy: false,
      onSelect: noop,
      onTogglePin: noop,
      onArchiveOrRestore: noop,
      onSwipeOpenChange: noop,
      onOpenMenu: noop,
      onStartDrag: noop,
      onMoveDelta: noop,
    }),
  )
  assert.match(enHtml, /aria-label="Archive"/u)
})

test('ConversationList exposes hover archive button for both native-archive and local-archive fallback sessions while excluding deleted sessions', () => {
  const withArchive = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: makeT(0),
      sessions: [makeSession('s-archivable', { supportedControlActions: ['archive'] })],
      models: [],
      runtimeTargets: [],
      org: emptyOrganizationState(),
      creating: false,
      filter: '',
      busy: false,
      unavailable: false,
      hasMore: false,
      canCreate: true,
      canTaskControl: true,
      archivedOpen: false,
      onArchivedOpenChange: noop,
      onFilterChange: noop,
      onSearchSubmit: noop,
      onLoadMore: noop,
      onOpenCreate: noop,
      onSelectSession: noop,
      onArchiveOrRestore: noop,
      onGroupModeChange: noop,
      onCreateGroupAndMove: noop,
      onRenameGroup: noop,
      onDeleteGroup: noop,
      onToggleSectionCollapsed: noop,
      onTogglePin: noop,
      onSetSessionGroup: noop,
      onSetSessionTags: noop,
      onMoveSession: noop,
      onMoveSessionByDelta: noop,
    }),
  )
  assert.match(withArchive, /cx-row-action-archive/u)
  assert.match(withArchive, /data-action-count="3"/u)

  // Non-Codex / Desktop Codex / ACP-DSH runtimes without native supportedControlActions use local-archive fallback.
  const localFallback = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: makeT(0),
      sessions: [
        makeSession('s-aiden', {
          providerId: 'acp-dsh-aiden',
          hostId: 'dsh-local',
          runtimeId: 'acp-dsh-aiden',
          supportedControlActions: undefined,
        }),
      ],
      models: [],
      runtimeTargets: [],
      org: emptyOrganizationState(),
      creating: false,
      filter: '',
      busy: false,
      unavailable: false,
      hasMore: false,
      canCreate: true,
      canTaskControl: false,
      archivedOpen: false,
      onArchivedOpenChange: noop,
      onFilterChange: noop,
      onSearchSubmit: noop,
      onLoadMore: noop,
      onOpenCreate: noop,
      onSelectSession: noop,
      onArchiveOrRestore: noop,
      onGroupModeChange: noop,
      onCreateGroupAndMove: noop,
      onRenameGroup: noop,
      onDeleteGroup: noop,
      onToggleSectionCollapsed: noop,
      onTogglePin: noop,
      onSetSessionGroup: noop,
      onSetSessionTags: noop,
      onMoveSession: noop,
      onMoveSessionByDelta: noop,
    }),
  )
  assert.match(localFallback, /cx-row-action-archive/u)
  assert.match(localFallback, /data-action-count="3"/u)

  // Deleted sessions never show an archive action.
  const deletedSession = renderToStaticMarkup(
    React.createElement(ConversationList, {
      t: makeT(0),
      sessions: [makeSession('s-deleted', { state: 'deleted', supportedControlActions: undefined })],
      models: [],
      runtimeTargets: [],
      org: emptyOrganizationState(),
      creating: false,
      filter: '',
      busy: false,
      unavailable: false,
      hasMore: false,
      canCreate: true,
      canTaskControl: true,
      archivedOpen: false,
      onArchivedOpenChange: noop,
      onFilterChange: noop,
      onSearchSubmit: noop,
      onLoadMore: noop,
      onOpenCreate: noop,
      onSelectSession: noop,
      onArchiveOrRestore: noop,
      onGroupModeChange: noop,
      onCreateGroupAndMove: noop,
      onRenameGroup: noop,
      onDeleteGroup: noop,
      onToggleSectionCollapsed: noop,
      onTogglePin: noop,
      onSetSessionGroup: noop,
      onSetSessionTags: noop,
      onMoveSession: noop,
      onMoveSessionByDelta: noop,
    }),
  )
  assert.doesNotMatch(deletedSession, /cx-row-action-archive/u)
  assert.match(deletedSession, /data-action-count="2"/u)
})

test('first click arms inline confirmation without archiving; second click disarms and invokes archive', () => {
  const clock = createFakeClock()
  const armedStates = []
  let archivedCount = 0
  const ctrl = createInlineArchiveConfirmController({
    onArmedChange: armed => armedStates.push(armed),
    onConfirm: () => {
      archivedCount += 1
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })

  // Click 1: arms inline confirm, does NOT invoke archive.
  assert.equal(ctrl.press({ requiresConfirmation: true }), 'armed')
  assert.equal(ctrl.isArmed(), true)
  assert.deepEqual(armedStates, [true])
  assert.equal(archivedCount, 0)

  // Pointerdown inside the armed button keeps it armed for Click 2.
  assert.equal(ctrl.handleOutsidePointerDown(true), false)
  assert.equal(ctrl.isArmed(), true)

  // Click 2: disarms cleanly and invokes archive exactly once.
  assert.equal(ctrl.press({ requiresConfirmation: true }), 'confirmed')
  assert.equal(ctrl.isArmed(), false)
  assert.deepEqual(armedStates, [true, false])
  assert.equal(archivedCount, 1)
  assert.equal(clock.pendingCount(), 0, 'all timers must be cleared after confirmation')

  // Disabled/busy clicks are ignored.
  assert.equal(ctrl.press({ requiresConfirmation: true, disabled: true }), 'ignored')
  assert.equal(ctrl.isArmed(), false)
  assert.equal(archivedCount, 1)

  // Non-archive actions (e.g. restore) confirm immediately without arming.
  assert.equal(ctrl.press({ requiresConfirmation: false }), 'confirmed')
  assert.equal(ctrl.isArmed(), false)
  assert.equal(archivedCount, 2)
})

test('disarm logic resets armed state on Escape, outside pointerdown, blur, mouseleave, timeout, and unmount without archiving', () => {
  const clock = createFakeClock()
  const armedStates = []
  let archivedCount = 0
  const ctrl = createInlineArchiveConfirmController({
    onArmedChange: armed => armedStates.push(armed),
    onConfirm: () => {
      archivedCount += 1
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })

  // 1) Escape disarms
  ctrl.press({ requiresConfirmation: true })
  assert.equal(ctrl.handleEscape(), true)
  assert.equal(ctrl.isArmed(), false)
  assert.equal(ctrl.handleEscape(), false)
  assert.equal(archivedCount, 0)

  // 2) Outside pointerdown disarms
  ctrl.press({ requiresConfirmation: true })
  assert.equal(ctrl.handleOutsidePointerDown(false), true)
  assert.equal(ctrl.isArmed(), false)
  assert.equal(archivedCount, 0)

  // 3) Blur outside button disarms; blur inside keeps armed
  ctrl.press({ requiresConfirmation: true })
  assert.equal(ctrl.handleButtonBlur(true), false)
  assert.equal(ctrl.isArmed(), true)
  assert.equal(ctrl.handleButtonBlur(false), true)
  assert.equal(ctrl.isArmed(), false)
  assert.equal(archivedCount, 0)

  // 4) Mouseleave disarms after grace delay; mouseenter cancels grace delay
  ctrl.press({ requiresConfirmation: true })
  ctrl.handleRowMouseLeave()
  clock.advance(ARCHIVE_CONFIRM_LEAVE_DELAY_MS - 10)
  assert.equal(ctrl.isArmed(), true, 'stays armed during micro-slip grace window')
  ctrl.handleRowMouseEnter()
  clock.advance(ARCHIVE_CONFIRM_LEAVE_DELAY_MS + 100)
  assert.equal(ctrl.isArmed(), true, 'mouseenter cancels pending leave disarm')

  ctrl.handleRowMouseLeave()
  clock.advance(ARCHIVE_CONFIRM_LEAVE_DELAY_MS)
  assert.equal(ctrl.isArmed(), false, 'disarms after leaving the row')
  assert.equal(archivedCount, 0)

  // 5) Safety auto-disarm timeout (~5000ms)
  ctrl.press({ requiresConfirmation: true })
  clock.advance(ARCHIVE_CONFIRM_TIMEOUT_MS - 1)
  assert.equal(ctrl.isArmed(), true)
  clock.advance(1)
  assert.equal(ctrl.isArmed(), false)
  assert.equal(clock.pendingCount(), 0)
  assert.equal(archivedCount, 0)

  // 6) Unmount cleanup clears all pending timers without triggering callbacks
  ctrl.press({ requiresConfirmation: true })
  ctrl.handleRowMouseLeave()
  const stateCountBeforeDispose = armedStates.length
  ctrl.dispose()
  assert.equal(clock.pendingCount(), 0)
  clock.advance(ARCHIVE_CONFIRM_TIMEOUT_MS + 1000)
  assert.equal(armedStates.length, stateCountBeforeDispose)
  assert.equal(archivedCount, 0)
})

test('ConversationCard DOM contract and CSS preserve 34px row height, inline right-of-icon confirm label, and reduced-motion rules', async () => {
  const cardSource = await readFile(new URL('../src/conversation-card.tsx', import.meta.url), 'utf8')
  const cssSource = await readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8')

  // Inline confirm label is inserted immediately to the right of the archive icon inside the button.
  const iconIdx = cardSource.indexOf("name={session.state === 'archived' ? 'host:restore' : 'host:archive'}")
  const labelIdx = cardSource.indexOf("className='cx-row-action-confirm-label'")
  assert.ok(iconIdx > 0 && labelIdx > iconIdx, 'confirm label must follow the archive icon inside the button')
  assert.match(cardSource, /t\('card\.archive\.confirm'\)/u)
  assert.match(cardSource, /data-confirming=\{confirmingArchive \? 'true' : undefined\}/u)
  assert.match(cardSource, /data-confirming-archive=\{confirmingArchive \? 'true' : undefined\}/u)
  assert.doesNotMatch(cardSource, /window\.confirm|Dialog/u)

  // Locale keys provide exact ZH/EN inline labels.
  assert.equal(messages(0)['card.archive.confirm'], '确认')
  assert.equal(messages(1)['card.archive.confirm'], 'Confirm')
  assert.equal(messages(0)['card.archive.confirm.aria'], '确认归档')
  assert.equal(messages(1)['card.archive.confirm.aria'], 'Confirm archive')

  // CSS rules: no !important, preserves 26px action height, keeps row tray visible while confirming, reduced-motion covered.
  assert.doesNotMatch(cssSource, /!important/u)
  assert.match(cssSource, /\.cx-row-action-archive\s*\{[\s\S]*?height:\s*26px;/u)
  assert.match(cssSource, /\.cx-row-action-archive\[data-confirming="true"\]/u)
  assert.match(cssSource, /\.cx-row-actions\[data-confirming="true"\]/u)
  assert.match(
    cssSource,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.cx-row-action-archive[\s\S]*?\.cx-row-action-confirm-label/u,
  )
})
