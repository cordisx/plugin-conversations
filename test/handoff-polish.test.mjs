import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const readSrc = rel => readFile(new URL(`../src/${rel}`, import.meta.url), 'utf8')

test('archived list and locales completely omit the removed external-archive disclaimer', async () => {
  const [localesSrc, archivedListSrc] = await Promise.all([
    readSrc('locales.ts'),
    readSrc('archived-list.tsx'),
  ])
  assert.equal(localesSrc.includes('仅显示在此界面归档的会话'), false)
  assert.equal(localesSrc.includes('archived.scope.note'), false)
  assert.equal(archivedListSrc.includes('archived.scope.note'), false)
})

test('session header and card menus restore trigger button focus and offer explicit group removal', async () => {
  const [headerMenuSrc, cardMenuSrc, localesSrc] = await Promise.all([
    readSrc('session-header-menu.tsx'),
    readSrc('conversation-card-menu.tsx'),
    readSrc('locales.ts'),
  ])
  assert.match(headerMenuSrc, /triggerWrapRef\.current\?\.closest\('button'\)\?\.focus\(\)/u)
  assert.equal(headerMenuSrc.includes('as never'), false)
  assert.match(localesSrc, /'card\.remove\.group'/u)
  assert.match(headerMenuSrc, /currentGroupId !== null \? t\('card\.remove\.group'\) : t\('group\.ungrouped'\)/u)
  assert.match(cardMenuSrc, /currentGroupId !== null \? t\('card\.remove\.group'\) : t\('group\.ungrouped'\)/u)
})

test('conversation list preserves scroll position across archive toggles and prevents hover action text overlap', async () => {
  const [listSrc, listCss] = await Promise.all([
    readSrc('conversation-list.tsx'),
    readSrc('conversation-list.css'),
  ])
  assert.match(listSrc, /savedScrollTopRef\.current = event\.currentTarget\.scrollTop/u)
  assert.match(listSrc, /container\.scrollTop = savedScrollTopRef\.current/u)
  assert.match(
    listCss,
    /\.cx-conversation-item:not\(\[data-swiped="true"\]\):is\([\s\S]*?:hover[\s\S]*?\.cx-conversation-row[\s\S]*?padding-inline-end:/u,
  )
})

test('timeline jump-to-bottom lock, bottom active-turn sync, and empty annotation Escape close are wired', async () => {
  const [turnListSrc, timelineSrc, navSrc, actionBarSrc, settingsCss] = await Promise.all([
    readSrc('chat-turn-list.tsx'),
    readSrc('continuation-timeline.ts'),
    readSrc('use-continuation-links.ts'),
    readSrc('message-action-bar.tsx'),
    readSrc('composer-settings.css'),
  ])
  assert.match(turnListSrc, /syncActiveTimelineEntry\(/u)
  assert.match(timelineSrc, /const atBottom =/u)
  assert.match(navSrc, /jumpLockUntilRef\.current = Date\.now\(\) \+/u)
  assert.match(navSrc, /block: isLast \? 'end' : 'start'/u)
  assert.match(actionBarSrc, /if \(annotations\.length === 0\) \{\s*handlePopoverOpenChange\(false\)/u)
  assert.match(settingsCss, /\.cx-conversations\[data-narrow="true"\] \.cx-composer-left/u)
})
