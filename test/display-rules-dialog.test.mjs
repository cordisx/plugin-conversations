import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import './source-imports.mjs'

const CORDISX_UI_SHIM_URL = new URL('./__cordisx-ui-display-rules-shim__.mjs', import.meta.url).href

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'cordisx/ui') return { url: CORDISX_UI_SHIM_URL, shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (url === CORDISX_UI_SHIM_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React from 'react'
          export const Dialog = ({ open, title, description, actions, width, tone, children }) =>
            open
              ? React.createElement(
                  'div',
                  { role: 'dialog', 'data-host-dialog': 'true', 'data-width': width, 'data-tone': tone },
                  React.createElement('div', { className: 'cxhd-header' },
                    React.createElement('h2', { className: 'cxhd-title' }, title),
                    description ? React.createElement('p', { className: 'cxhd-description' }, description) : null,
                  ),
                  React.createElement('div', { className: 'cxhd-body' }, children),
                  React.createElement('div', { className: 'cxhd-actions' }, actions),
                )
              : null
          export const Button = ({ children, variant, presentation, ...rest }) =>
            React.createElement('button', { type: rest.type ?? 'button', 'data-variant': variant, 'data-presentation': presentation, ...rest }, children)
          export const Icon = ({ name, ...rest }) => React.createElement('span', { 'data-icon-name': name, ...rest })
          export const SearchField = ({ value, onChange, clearable, clearLabel, ...rest }) =>
            React.createElement('input', { type: 'search', value, onChange: () => {}, ...rest })
          export const Select = ({ value, options, onChange, density, ...rest }) =>
            React.createElement('div', { role: 'combobox', 'data-select-value': value, 'data-density': density, ...rest }, options.map(o => o.label).join('|'))
          export const StatusBadge = ({ children, tone, ...rest }) =>
            React.createElement('span', { 'data-badge-tone': tone, ...rest }, children)
          export const Text = ({ as = 'span', tone, children, ...rest }) =>
            React.createElement(as, { 'data-text-tone': tone, ...rest }, children)
        `,
      }
    }
    return nextLoad(url, context)
  },
})

const { DisplayRulesDialog } = await import('../src/display-rules-dialog.tsx')
const { SidebarRulePresetsMenu } = await import('../src/display-rules-controls.tsx')
const { messages } = await import('../src/locales.ts')

const dictZh = messages(0)
const tZh = (k, params) => {
  let text = dictZh[k] ?? k
  if (params) {
    for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, String(value))
  }
  return text
}

test('DisplayRulesDialog renders compact Host Dialog with equal-width tabs, inline mode toggle, collapsed composer, and clean empty state', () => {
  const html = renderToStaticMarkup(
    React.createElement(DisplayRulesDialog, {
      t: tZh,
      open: true,
      config: { mode: 'blacklist', rules: [] },
      onChangeConfig: () => {},
      onClose: () => {},
    }),
  )

  assert.match(html, /data-host-dialog="true"/u)
  assert.match(html, /data-width="medium"/u)
  assert.match(html, /cx-rules-dialog-title-icon/u)
  assert.match(html, /data-rules-tablist="true"/u)
  assert.doesNotMatch(html, /cx-rules-tab-count/u)
  assert.match(html, /aria-selected="true"[^>]*data-rules-tab-trigger="sidebar"/u)
  assert.match(html, /aria-selected="false"[^>]*data-rules-tab-trigger="folding"/u)
  assert.match(html, /data-rules-mode-grid="true"/u)
  assert.match(html, /data-rules-mode-option="blacklist"/u)
  assert.match(html, /data-rules-mode-option="whitelist"/u)
  assert.match(html, /data-rules-add-toggle="true"/u)
  assert.doesNotMatch(html, /data-rules-composer="sidebar"/u)
  assert.match(html, /data-rules-empty="sidebar"/u)
  assert.doesNotMatch(html, /cx-rules-composer-card/u)
  assert.match(html, /data-variant="primary"[^>]*>.*完成/u)
})

test('DisplayRulesDialog renders populated sidebar rules and clean folding tab without duplicate description', () => {
  const sidebarHtml = renderToStaticMarkup(
    React.createElement(DisplayRulesDialog, {
      t: tZh,
      open: true,
      config: {
        mode: 'whitelist',
        rules: [
          { id: 'r1', enabled: true, target: 'group', action: 'only', match: 'contains', pattern: 'cordisx' },
          { id: 'r2', enabled: false, target: 'title', action: 'only', match: 'prefix', pattern: 'tmp' },
        ],
      },
      onChangeConfig: () => {},
      onClose: () => {},
    }),
  )

  assert.match(sidebarHtml, /cx-rules-list-card/u)
  assert.match(sidebarHtml, /data-rule-id="r1"/u)
  assert.match(sidebarHtml, /data-rule-enabled="false"/u)
  assert.match(sidebarHtml, /清空全部/u)

  const foldingHtml = renderToStaticMarkup(
    React.createElement(DisplayRulesDialog, {
      t: tZh,
      open: true,
      initialTab: 'folding',
      config: { mode: 'blacklist', rules: [] },
      onChangeConfig: () => {},
      onClose: () => {},
    }),
  )

  assert.match(foldingHtml, /data-rules-tab="folding"/u)
  assert.match(foldingHtml, /恢复默认/u)
  // Folding description should appear once (in Dialog header), never duplicated inside body
  const descOccurrences = foldingHtml.split(tZh('rules.folding.desc')).length - 1
  assert.equal(descOccurrences, 1)
})

test('display-rules.css enforces equal-width grids, zero !important, zero host class overrides, and explicit icon sizing', async () => {
  const css = await readFile(new URL('../src/display-rules.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /!important/iu)
  assert.doesNotMatch(css, /\.cxr-ui-|\.cxh-/u)
  assert.match(css, /\.cx-rules-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/su)
  assert.match(css, /\.cx-rules-mode-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/su)
  assert.match(css, /\.cx-rules-dialog-title-svg\s*\{[^}]*width:\s*15px;[^}]*height:\s*15px;/su)
  assert.match(css, /\.cx-rules-btn-icon\s*\{[^}]*width:\s*14px;[^}]*height:\s*14px;/su)
})

test('SidebarRulePresetsMenu groups activity and device presets cleanly', () => {
  const html = renderToStaticMarkup(
    React.createElement(SidebarRulePresetsMenu, {
      t: tZh,
      scopedRules: [],
      remotePeers: [{ nodeId: 'node_yijie', displayName: 'yijie-mac', groups: [], status: 'online', available: true }],
      disabled: false,
      onSelectPreset: () => {},
    }),
  )
  assert.match(html, /按活跃时间/u)
  assert.match(html, /按设备/u)
  assert.match(html, /隐藏 yijie-mac/u)
})
