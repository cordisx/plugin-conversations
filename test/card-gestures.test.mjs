import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import {
  computeDropTarget,
  createIdleGestureState,
  gestureCancel,
  gestureLongPressTimer,
  gesturePointerDown,
  gesturePointerMove,
  gesturePointerUp,
  LONG_PRESS_MS,
  shouldPreventTouchMove,
} from '../src/card-gestures.ts'

async function loadControllerModule() {
  const gesturesUrl = new URL('../src/card-gestures.ts', import.meta.url).href
  const source = await readFile(new URL('../src/card-gesture-controller.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replaceAll("'./card-gestures.js'", `'${gesturesUrl}'`)
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

const { attachCardGestureController, attachListDragController } = await loadControllerModule()

/** Real EventTarget subclass recording listener registrations and options (including passive). */
class InstrumentedEventTarget extends EventTarget {
  registrations = []

  addEventListener(type, listener, options) {
    this.registrations.push({ type, listener, options })
    super.addEventListener(type, listener, options)
  }

  removeEventListener(type, listener, options) {
    this.registrations = this.registrations.filter(entry => !(entry.type === type && entry.listener === listener))
    super.removeEventListener(type, listener, options)
  }

  count(type) {
    return type ? this.registrations.filter(e => e.type === type).length : this.registrations.length
  }
}

function makePointerEvent(type, init = {}) {
  const event = new Event(type, { cancelable: true })
  Object.assign(event, {
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'mouse',
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  })
  if (init.target !== undefined) {
    Object.defineProperty(event, 'target', { value: init.target, configurable: true })
  }
  return event
}

function makeTouchEvent(type, points = [], cancelable = true) {
  const event = new Event(type, { cancelable })
  Object.assign(event, {
    touches: points,
    changedTouches: points,
  })
  return event
}

function makeContextMenuEvent(clientX, clientY) {
  const event = new Event('contextmenu', { cancelable: true })
  Object.assign(event, { clientX, clientY })
  return event
}

function makeFakeTimers() {
  let nextId = 1
  const pending = new Map()
  return {
    schedule(fn, ms) {
      const id = nextId++
      pending.set(id, { fn, ms })
      return id
    },
    clear(id) {
      pending.delete(id)
    },
    fireAll() {
      for (const [id, entry] of [...pending]) {
        pending.delete(id)
        entry.fn()
      }
    },
    count() {
      return pending.size
    },
  }
}

test('CSS uses touch-action: manipulation at rest (not pan-y) so non-passive touchmove can arbitrate long-press vertical drag', async () => {
  const css = await readFile(new URL('../src/conversation-list.css', import.meta.url), 'utf8')
  const surfaceBlock = css.match(/(?:^|\n)\.cx-row-surface\s*\{[^}]*\}/u)?.[0] ?? ''
  assert.match(surfaceBlock, /touch-action:\s*manipulation;/u)
  assert.doesNotMatch(surfaceBlock, /touch-action:\s*pan-y;/u)
  assert.match(css, /\.cx-conversation-item\[data-long-press="true"\]\s+\.cx-row-surface[\s\S]*?touch-action:\s*none;/u)
  assert.match(css, /\.cx-conversation-item\[data-swiping="true"\]\s+\.cx-row-surface[\s\S]*?touch-action:\s*none;/u)
})

test('mouse press and small move allows normal click, while dragging past threshold starts drag and suppresses click', () => {
  let state = createIdleGestureState()
  let res = gesturePointerDown(state, {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    x: 100,
    y: 50,
    initialSwipeOffset: 0,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  state = res.state
  assert.equal(state.phase, 'pending-mouse')

  res = gesturePointerMove(state, { pointerId: 1, x: 102, y: 52, canDrag: true })
  assert.equal(res.effect.kind, 'none')

  const clickUp = gesturePointerUp(res.state, { pointerId: 1 })
  assert.equal(clickUp.state.phase, 'idle')
  assert.equal(clickUp.effect.kind, 'allow-click')

  res = gesturePointerMove(state, { pointerId: 1, x: 100, y: 60, canDrag: true })
  assert.equal(res.state.phase, 'dragging')
  assert.equal(res.effect.kind, 'start-drag')
  assert.equal(res.effect.suppressClick, true)
})

test('real DOM events: mouse drag leaving the card before crossing threshold still starts drag via window listeners and cleans up', () => {
  const surface = new InstrumentedEventTarget()
  const win = new InstrumentedEventTarget()
  const started = []
  let suppressed = 0

  const controller = attachCardGestureController({
    surface,
    win,
    getConfig: () => ({ canDrag: true, isSwipedOpen: false, maxSwipeOffset: 100 }),
    callbacks: {
      onLongPressArmedChange: () => {},
      onSwipeOffsetChange: () => {},
      onSwipeOpenChange: () => {},
      onOpenMenu: () => {},
      onStartDrag: info => started.push(info),
      onSuppressClick: () => suppressed++,
    },
  })

  // Persistent non-passive touchmove is registered immediately on mount.
  assert.equal(surface.count('touchmove'), 1)
  assert.deepEqual(surface.registrations[0].options, { passive: false })

  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 11,
    pointerType: 'mouse',
    button: 0,
    clientX: 40,
    clientY: 100,
  }))
  assert.ok(win.count('pointermove') === 1 && win.count('pointerup') === 1 && win.count('pointercancel') === 1)

  // Pointer moves only 2px while still over the card, then leaves the card onto window at y=112.
  win.dispatchEvent(makePointerEvent('pointermove', { pointerId: 11, pointerType: 'mouse', clientX: 40, clientY: 102 }))
  assert.equal(started.length, 0)
  win.dispatchEvent(makePointerEvent('pointermove', { pointerId: 11, pointerType: 'mouse', clientX: 40, clientY: 112 }))

  assert.deepEqual(started, [{ pointerId: 11, x: 40, y: 112 }])
  assert.equal(suppressed, 1)
  // Card window listeners are immediately released upon drag handoff.
  assert.equal(win.count(), 0)
  assert.equal(controller.getState().phase, 'idle')

  controller.dispose()
  assert.equal(surface.count(), 0)
})

test('real DOM events: normal touch vertical scroll is never prevented and cancels long press', () => {
  const surface = new InstrumentedEventTarget()
  const win = new InstrumentedEventTarget()
  const timers = makeFakeTimers()
  const armed = []
  const menus = []

  const controller = attachCardGestureController({
    surface,
    win,
    getConfig: () => ({ canDrag: true, isSwipedOpen: false, maxSwipeOffset: 100 }),
    callbacks: {
      onLongPressArmedChange: v => armed.push(v),
      onSwipeOffsetChange: () => {},
      onSwipeOpenChange: () => {},
      onOpenMenu: m => menus.push(m),
      onStartDrag: () => assert.fail('scroll must not start drag'),
      onSuppressClick: () => assert.fail('scroll must not suppress unrelated clicks'),
    },
    scheduleTimer: timers.schedule,
    clearScheduledTimer: timers.clear,
  })

  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 3,
    pointerType: 'touch',
    clientX: 120,
    clientY: 200,
  }))
  assert.equal(timers.count(), 1)

  // Vertical touchmove is NOT prevented so browser native scrolling runs normally.
  const scrollTouch = makeTouchEvent('touchmove', [{ clientX: 123, clientY: 220 }])
  surface.dispatchEvent(scrollTouch)
  assert.equal(scrollTouch.defaultPrevented, false)

  win.dispatchEvent(makePointerEvent('pointermove', { pointerId: 3, pointerType: 'touch', clientX: 123, clientY: 220 }))
  assert.equal(controller.getState().phase, 'scrolling')
  assert.equal(timers.count(), 0)

  win.dispatchEvent(makePointerEvent('pointerup', { pointerId: 3, pointerType: 'touch', clientX: 123, clientY: 220 }))
  assert.equal(controller.getState().phase, 'idle')
  assert.equal(win.count(), 0)
  assert.equal(menus.length, 0)
  assert.ok(!armed.includes(true))

  controller.dispose()
})

test('real DOM events: touch long press suppresses native contextmenu, prevents vertical touchmove scroll, and hands off to vertical drag', () => {
  const surface = new InstrumentedEventTarget()
  const scrollContainer = new InstrumentedEventTarget()
  const win = new InstrumentedEventTarget()
  const timers = makeFakeTimers()
  const armed = []
  const menus = []
  const dragMoves = []
  let dragCommitted = 0
  let dragCancelled = 0
  let detachDrag = null

  const controller = attachCardGestureController({
    surface,
    win,
    getConfig: () => ({ canDrag: true, isSwipedOpen: false, maxSwipeOffset: 100 }),
    callbacks: {
      onLongPressArmedChange: v => armed.push(v),
      onSwipeOffsetChange: () => {},
      onSwipeOpenChange: () => {},
      onOpenMenu: m => menus.push(m),
      onStartDrag: ({ pointerId }) => {
        detachDrag = attachListDragController({
          win,
          scrollContainer,
          pointerId,
          onMove: y => dragMoves.push(y),
          onCommit: () => dragCommitted++,
          onCancel: () => dragCancelled++,
        })
      },
      onSuppressClick: () => {},
    },
    scheduleTimer: timers.schedule,
    clearScheduledTimer: timers.clear,
  })

  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 5,
    pointerType: 'touch',
    clientX: 90,
    clientY: 160,
  }))
  timers.fireAll()
  assert.equal(controller.getState().phase, 'long-press-armed')
  assert.equal(armed.at(-1), true)

  // Android Chrome fires native contextmenu while finger is still down: must suppress
  // it without opening the menu prematurely or aborting long-press-armed.
  const nativeCtx = makeContextMenuEvent(90, 160)
  controller.handleContextMenu(nativeCtx)
  assert.equal(nativeCtx.defaultPrevented, true)
  assert.equal(menus.length, 0)
  assert.equal(controller.getState().phase, 'long-press-armed')

  // First vertical touchmove after long press MUST call preventDefault() so the
  // browser does not hijack into vertical scrolling and fire pointercancel.
  const firstVerticalTouch = makeTouchEvent('touchmove', [{ clientX: 90, clientY: 175 }])
  surface.dispatchEvent(firstVerticalTouch)
  assert.equal(firstVerticalTouch.defaultPrevented, true)

  // Corresponding pointermove transitions from long-press-armed into active list drag.
  win.dispatchEvent(makePointerEvent('pointermove', { pointerId: 5, pointerType: 'touch', clientX: 90, clientY: 175 }))
  assert.ok(detachDrag !== null)

  // Subsequent vertical touchmove across the scroll container is also prevented and moves drop target.
  const dragTouch = makeTouchEvent('touchmove', [{ clientX: 92, clientY: 260 }])
  scrollContainer.dispatchEvent(dragTouch)
  assert.equal(dragTouch.defaultPrevented, true)
  assert.equal(dragMoves.at(-1), 260)

  win.dispatchEvent(makePointerEvent('pointerup', { pointerId: 5, pointerType: 'touch', clientX: 92, clientY: 260 }))
  assert.equal(dragCommitted, 1)
  assert.equal(dragCancelled, 0)
  assert.equal(win.count(), 0)
  assert.equal(scrollContainer.count(), 0)

  controller.dispose()
})

test('real DOM events: pointercancel during active drag, swipe, or long-press cleans up completely without committing or stuck state', () => {
  const surface = new InstrumentedEventTarget()
  const scrollContainer = new InstrumentedEventTarget()
  const win = new InstrumentedEventTarget()
  const timers = makeFakeTimers()
  const swipeSettled = []
  const menus = []
  let committed = 0
  let cancelled = 0

  const controller = attachCardGestureController({
    surface,
    win,
    getConfig: () => ({ canDrag: true, isSwipedOpen: false, maxSwipeOffset: 100 }),
    callbacks: {
      onLongPressArmedChange: () => {},
      onSwipeOffsetChange: () => {},
      onSwipeOpenChange: open => swipeSettled.push(open),
      onOpenMenu: m => menus.push(m),
      onStartDrag: ({ pointerId }) => {
        attachListDragController({
          win,
          scrollContainer,
          pointerId,
          onMove: () => {},
          onCommit: () => committed++,
          onCancel: () => cancelled++,
        })
      },
      onSuppressClick: () => {},
    },
    scheduleTimer: timers.schedule,
    clearScheduledTimer: timers.clear,
  })

  // 1) pointercancel while long-press-armed: resets cleanly without opening menu.
  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 21,
    pointerType: 'touch',
    clientX: 100,
    clientY: 100,
  }))
  timers.fireAll()
  assert.equal(controller.getState().phase, 'long-press-armed')
  win.dispatchEvent(makePointerEvent('pointercancel', { pointerId: 21, pointerType: 'touch' }))
  assert.equal(controller.getState().phase, 'idle')
  assert.equal(win.count(), 0)
  assert.equal(menus.length, 0)

  // 2) pointercancel during horizontal swipe: restores closed tray and cleans up.
  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 22,
    pointerType: 'touch',
    clientX: 200,
    clientY: 100,
  }))
  const swipeTouch = makeTouchEvent('touchmove', [{ clientX: 160, clientY: 100 }])
  surface.dispatchEvent(swipeTouch)
  assert.equal(swipeTouch.defaultPrevented, true)
  win.dispatchEvent(
    makePointerEvent('pointermove', { pointerId: 22, pointerType: 'touch', clientX: 160, clientY: 100 }),
  )
  assert.equal(controller.getState().phase, 'swiping')
  win.dispatchEvent(makePointerEvent('pointercancel', { pointerId: 22, pointerType: 'touch' }))
  assert.equal(controller.getState().phase, 'idle')
  assert.equal(swipeSettled.at(-1), false)
  assert.equal(win.count(), 0)

  // 3) pointercancel during active list drag: cancels without committing and removes all listeners.
  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 23,
    pointerType: 'mouse',
    button: 0,
    clientX: 50,
    clientY: 50,
  }))
  win.dispatchEvent(makePointerEvent('pointermove', { pointerId: 23, pointerType: 'mouse', clientX: 50, clientY: 70 }))
  assert.ok(win.count('pointercancel') === 1)
  win.dispatchEvent(makePointerEvent('pointercancel', { pointerId: 23, pointerType: 'mouse' }))
  assert.equal(committed, 0)
  assert.equal(cancelled, 1)
  assert.equal(win.count(), 0)
  assert.equal(scrollContainer.count(), 0)

  // 4) Action buttons inside .cx-row-actions are ignored by card gesture arbitration.
  const actionTarget = { closest: selector => (selector === '.cx-row-actions' ? {} : null) }
  controller.handlePointerDown(makePointerEvent('pointerdown', {
    pointerId: 24,
    pointerType: 'touch',
    clientX: 250,
    clientY: 100,
    target: actionTarget,
  }))
  assert.equal(controller.getState().phase, 'idle')
  assert.equal(win.count(), 0)

  // 5) Desktop right-click while idle opens menu immediately.
  const rightClick = makeContextMenuEvent(120, 80)
  controller.handleContextMenu(rightClick)
  assert.equal(rightClick.defaultPrevented, true)
  assert.deepEqual(menus, [{ x: 120, y: 80 }])

  controller.dispose()
})

test('real DOM events: Escape or window blur cancels active drag cleanly', () => {
  const win = new InstrumentedEventTarget()
  const scrollContainer = new InstrumentedEventTarget()
  let committed = 0
  let cancelled = 0

  attachListDragController({
    win,
    scrollContainer,
    pointerId: 30,
    onMove: () => {},
    onCommit: () => committed++,
    onCancel: () => cancelled++,
  })

  const esc = new Event('keydown', { cancelable: true })
  Object.assign(esc, { key: 'Escape' })
  win.dispatchEvent(esc)
  assert.equal(esc.defaultPrevented, true)
  assert.equal(committed, 0)
  assert.equal(cancelled, 1)
  assert.equal(win.count(), 0)
  assert.equal(scrollContainer.count(), 0)

  attachListDragController({
    win,
    scrollContainer,
    pointerId: 31,
    onMove: () => {},
    onCommit: () => committed++,
    onCancel: () => cancelled++,
  })
  win.dispatchEvent(new Event('blur'))
  assert.equal(cancelled, 2)
  assert.equal(win.count(), 0)
})

test('touch vertical scroll cancels long press and never triggers swipe or drag', () => {
  let res = gesturePointerDown(createIdleGestureState(), {
    pointerId: 7,
    pointerType: 'touch',
    button: 0,
    x: 120,
    y: 200,
    initialSwipeOffset: 0,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  assert.equal(res.effect.kind, 'start-timer')
  assert.equal(res.effect.delayMs, LONG_PRESS_MS)
  assert.equal(shouldPreventTouchMove(res.state, 124, 218), false)

  res = gesturePointerMove(res.state, { pointerId: 7, x: 124, y: 218, canDrag: true })
  assert.equal(res.state.phase, 'scrolling')
  assert.equal(res.effect.kind, 'cancel-timer')

  const lateTimer = gestureLongPressTimer(res.state)
  assert.equal(lateTimer.state.phase, 'scrolling')
  assert.equal(lateTimer.effect.kind, 'none')

  const up = gesturePointerUp(res.state, { pointerId: 7 })
  assert.equal(up.state.phase, 'idle')
  assert.equal(up.effect.kind, 'none')
})

test('touch horizontal left swipe reveals actions and snaps safely without auto-archiving', () => {
  let res = gesturePointerDown(createIdleGestureState(), {
    pointerId: 2,
    pointerType: 'touch',
    button: 0,
    x: 220,
    y: 100,
    initialSwipeOffset: 0,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  assert.equal(shouldPreventTouchMove(res.state, 195, 102), true)
  res = gesturePointerMove(res.state, { pointerId: 2, x: 195, y: 102, canDrag: true })
  assert.equal(res.state.phase, 'swiping')
  assert.equal(res.effect.kind, 'swipe-move')
  assert.equal(res.effect.cancelTimer, true)
  assert.equal(res.effect.offset, 25)

  res = gesturePointerMove(res.state, { pointerId: 2, x: 20, y: 104, canDrag: true })
  assert.equal(res.effect.kind, 'swipe-move')
  assert.equal(res.effect.offset, 100)

  const settled = gesturePointerUp(res.state, { pointerId: 2 })
  assert.equal(settled.state.phase, 'idle')
  assert.deepEqual(settled.effect, { kind: 'swipe-settle', open: true, suppressClick: true })
})

test('tapping a card while its swipe tray is open closes the tray without selecting the chat', () => {
  const res = gesturePointerDown(createIdleGestureState(), {
    pointerId: 3,
    pointerType: 'touch',
    button: 0,
    x: 100,
    y: 100,
    initialSwipeOffset: 100,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  const up = gesturePointerUp(res.state, { pointerId: 3 })
  assert.equal(up.state.phase, 'idle')
  assert.deepEqual(up.effect, { kind: 'close-swipe', suppressClick: true })
})

test('stationary touch long press opens menu, while long press then move starts sorting drag', () => {
  let res = gesturePointerDown(createIdleGestureState(), {
    pointerId: 4,
    pointerType: 'touch',
    button: 0,
    x: 80,
    y: 140,
    initialSwipeOffset: 0,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  res = gestureLongPressTimer(res.state)
  assert.equal(res.state.phase, 'long-press-armed')
  assert.equal(shouldPreventTouchMove(res.state, 80, 155), true)

  const menuUp = gesturePointerUp(res.state, { pointerId: 4 })
  assert.equal(menuUp.state.phase, 'idle')
  assert.deepEqual(menuUp.effect, { kind: 'open-menu', x: 80, y: 140, suppressClick: true })

  let dragRes = gesturePointerDown(createIdleGestureState(), {
    pointerId: 5,
    pointerType: 'touch',
    button: 0,
    x: 80,
    y: 140,
    initialSwipeOffset: 0,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  dragRes = gestureLongPressTimer(dragRes.state)
  dragRes = gesturePointerMove(dragRes.state, { pointerId: 5, x: 82, y: 155, canDrag: true })
  assert.equal(dragRes.state.phase, 'dragging')
  assert.deepEqual(dragRes.effect, { kind: 'start-drag', x: 82, y: 155, suppressClick: true })
})

test('gestureCancel always resets state cleanly without stuck capture', () => {
  let res = gesturePointerDown(createIdleGestureState(), {
    pointerId: 9,
    pointerType: 'touch',
    button: 0,
    x: 150,
    y: 100,
    initialSwipeOffset: 0,
    maxSwipeOffset: 100,
    canDrag: true,
  })
  const cancelledPending = gestureCancel(res.state)
  assert.equal(cancelledPending.state.phase, 'idle')
  assert.equal(cancelledPending.effect.kind, 'cancel-timer')

  res = gesturePointerMove(res.state, { pointerId: 9, x: 110, y: 100, canDrag: true })
  const cancelledSwipe = gestureCancel(res.state)
  assert.equal(cancelledSwipe.state.phase, 'idle')
  assert.deepEqual(cancelledSwipe.effect, { kind: 'swipe-settle', open: false, suppressClick: true })
})

test('computeDropTarget resolves insertion points across populated and empty groups', () => {
  const sections = [
    { sectionId: 'custom:g1', top: 0, bottom: 120, itemCount: 2 },
    { sectionId: 'custom:empty', top: 125, bottom: 180, itemCount: 0 },
  ]
  const cards = [
    { sectionId: 'custom:g1', cardIndex: 0, top: 20, bottom: 60 },
    { sectionId: 'custom:g1', cardIndex: 1, top: 64, bottom: 104 },
  ]
  assert.deepEqual(computeDropTarget(30, sections, cards), { sectionId: 'custom:g1', index: 0 })
  assert.deepEqual(computeDropTarget(55, sections, cards), { sectionId: 'custom:g1', index: 1 })
  assert.deepEqual(computeDropTarget(100, sections, cards), { sectionId: 'custom:g1', index: 2 })
  assert.deepEqual(computeDropTarget(150, sections, cards), { sectionId: 'custom:empty', index: 0 })
})
