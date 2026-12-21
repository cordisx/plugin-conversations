import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import './source-imports.mjs'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    return nextLoad(url, context)
  },
})

const React = await import('cordisx/react')
const { renderToStaticMarkup } = await import('react-dom/server')
const {
  fetchQuotaSnapshotCached,
  formatQuotaBalanceShort,
  matchQuotaEntry,
  ModelQuotaFooter,
  quotaEntryTargetPath,
  quotaRemainingTone,
  remainingPercentOf,
  resetQuotaFooterCache,
  stripMeshProviderPrefix,
} = await import('../src/model-quota-footer.tsx')

const snapshot = {
  fetchedAt: '2026-12-22T06:00:00Z',
  entries: [
    {
      id: 'runtime:codex:default',
      kind: 'runtime-subscription',
      runtime: 'codex',
      profileId: 'default',
      displayName: 'Codex (Default)',
      status: 'ok',
      windows: [
        {
          id: 'primary-5h',
          label: '5h',
          usedPercent: 14,
          remainingPercent: 86,
          resetAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
        },
        {
          id: 'secondary-7d',
          label: '7d',
          usedPercent: 8,
          remainingPercent: 92,
          resetAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
        },
        {
          id: 'tertiary-30d',
          label: '30d',
          usedPercent: 5,
          remainingPercent: 95,
        },
      ],
    },
    {
      id: 'runtime:claude-code:default',
      kind: 'runtime-subscription',
      runtime: 'claude-code',
      profileId: 'default',
      displayName: 'Claude Code',
      status: 'warning',
      windows: [
        { id: 'five-hour', label: '5h', usedPercent: 82, remainingPercent: 18 },
      ],
    },
    {
      id: 'runtime:agy:default',
      kind: 'runtime-subscription',
      runtime: 'agy',
      profileId: 'default',
      displayName: 'AGY',
      status: 'ok',
      windows: [
        { id: 'gemini-7d', label: 'Gemini · 7d', usedPercent: 90, remainingPercent: 10 },
      ],
    },
    {
      id: 'runtime:dsh:default',
      kind: 'runtime-subscription',
      runtime: 'dsh',
      profileId: 'default',
      displayName: 'DSH',
      status: 'ok',
      windows: [
        { id: 'daily', label: '24h', usedPercent: 0, remainingPercent: 100 },
      ],
    },
    {
      id: 'provider:deepseek',
      kind: 'model-service',
      providerId: 'deepseek',
      displayName: 'DeepSeek',
      status: 'ok',
      windows: [],
      balance: { amount: 66.5, currency: 'CNY' },
    },
    {
      id: 'provider:opencode-go',
      kind: 'model-service',
      providerId: 'opencode-go',
      displayName: 'OpenCode Go',
      status: 'ok',
      windows: [
        { id: 'rolling-5h', label: '5h', usedPercent: 0, remainingPercent: 100 },
      ],
    },
    {
      id: 'provider:empty-svc',
      kind: 'model-service',
      providerId: 'empty-svc',
      displayName: 'Empty',
      status: 'unsupported',
      windows: [],
    },
  ],
}

test('stripMeshProviderPrefix and matchQuotaEntry normalize runtime aliases and prefer exact service entries', () => {
  assert.equal(stripMeshProviderPrefix('mesh:node-1:deepseek'), 'deepseek')
  assert.equal(stripMeshProviderPrefix('opencode-go'), 'opencode-go')
  assert.equal(stripMeshProviderPrefix(undefined), undefined)

  assert.equal(matchQuotaEntry(snapshot, { runtimeId: 'codex' })?.id, 'runtime:codex:default')
  assert.equal(matchQuotaEntry(snapshot, { providerId: 'openai' })?.id, 'runtime:codex:default')
  assert.equal(matchQuotaEntry(snapshot, { runtimeId: 'claude' })?.id, 'runtime:claude-code:default')
  assert.equal(matchQuotaEntry(snapshot, { runtimeId: 'antigravity' })?.id, 'runtime:agy:default')
  assert.equal(matchQuotaEntry(snapshot, { runtimeId: 'dsh' })?.id, 'runtime:dsh:default')
  assert.equal(
    matchQuotaEntry(snapshot, { runtimeId: 'codex', serviceId: 'opencode-go' })?.id,
    'provider:opencode-go',
  )
  assert.equal(
    matchQuotaEntry(snapshot, { runtimeId: 'codex', providerId: 'mesh:home-mac:deepseek' })?.id,
    'provider:deepseek',
  )
  assert.equal(matchQuotaEntry(snapshot, { serviceId: 'empty-svc' }), undefined)
})

test('remainingPercentOf, tone thresholds, balance formatting, and navigation URLs match remaining-% contract', () => {
  assert.equal(remainingPercentOf({ usedPercent: 14, remainingPercent: 86 }), 86)
  assert.equal(remainingPercentOf({ usedPercent: 25 }), 75)
  assert.equal(remainingPercentOf({ usedPercent: 120 }), 0)

  assert.equal(quotaRemainingTone(100), 'ok')
  assert.equal(quotaRemainingTone(30), 'ok')
  assert.equal(quotaRemainingTone(29), 'warning')
  assert.equal(quotaRemainingTone(16), 'warning')
  assert.equal(quotaRemainingTone(15), 'danger')
  assert.equal(quotaRemainingTone(0), 'danger')

  assert.equal(formatQuotaBalanceShort({ amount: 66.5, currency: 'CNY' }), '¥66.50')
  assert.equal(formatQuotaBalanceShort({ amount: 12.3, currency: 'USD' }), '$12.30')

  assert.equal(
    quotaEntryTargetPath(snapshot.entries[0]),
    '/manager/model-services?subscription=codex%3Adefault',
  )
  assert.equal(
    quotaEntryTargetPath(snapshot.entries[4]),
    '/manager/model-services/deepseek',
  )
})

test('ModelQuotaFooter renders at most 2 remaining-% progress rows, balance-only readout, or null when empty', () => {
  const codexHtml = renderToStaticMarkup(
    React.createElement(ModelQuotaFooter, {
      runtimeId: 'codex',
      zh: true,
      open: true,
      snapshotOverride: snapshot,
    }),
  )
  assert.match(codexHtml, /data-model-quota-footer="runtime:codex:default"/u)
  assert.match(codexHtml, /data-quota-target="\/manager\/model-services\?subscription=codex%3Adefault"/u)
  assert.match(codexHtml, /剩余 86%/u)
  assert.match(codexHtml, /剩余 92%/u)
  assert.equal(codexHtml.includes('tertiary-30d'), false)
  assert.match(codexHtml, /data-tone="ok"/u)
  assert.match(codexHtml, /style="width:86%"/u)

  const agyEnHtml = renderToStaticMarkup(
    React.createElement(ModelQuotaFooter, {
      runtimeId: 'antigravity',
      zh: false,
      open: true,
      snapshotOverride: snapshot,
    }),
  )
  assert.match(agyEnHtml, /10% left/u)
  assert.match(agyEnHtml, /data-tone="danger"/u)

  const claudeHtml = renderToStaticMarkup(
    React.createElement(ModelQuotaFooter, {
      runtimeId: 'claude',
      zh: false,
      open: true,
      snapshotOverride: snapshot,
    }),
  )
  assert.match(claudeHtml, /18% left/u)
  assert.match(claudeHtml, /data-tone="warning"/u)

  const deepseekHtml = renderToStaticMarkup(
    React.createElement(ModelQuotaFooter, {
      serviceId: 'deepseek',
      zh: true,
      open: true,
      snapshotOverride: snapshot,
    }),
  )
  assert.match(deepseekHtml, /¥66\.50/u)
  assert.match(deepseekHtml, /data-quota-target="\/manager\/model-services\/deepseek"/u)

  const emptyHtml = renderToStaticMarkup(
    React.createElement(ModelQuotaFooter, {
      serviceId: 'empty-svc',
      zh: true,
      open: true,
      snapshotOverride: snapshot,
    }),
  )
  assert.equal(emptyHtml, '')
})

test('fetchQuotaSnapshotCached caches successful responses and fails silently on HTTP errors', async () => {
  resetQuotaFooterCache()
  let calls = 0
  const okFetch = async () => {
    calls += 1
    return new Response(JSON.stringify(snapshot), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const first = await fetchQuotaSnapshotCached(okFetch)
  const second = await fetchQuotaSnapshotCached(okFetch)
  assert.equal(calls, 1)
  assert.equal(first?.entries.length, snapshot.entries.length)
  assert.equal(second?.entries.length, snapshot.entries.length)

  resetQuotaFooterCache()
  const errFetch = async () => new Response('unauthorized', { status: 401 })
  const failed = await fetchQuotaSnapshotCached(errFetch)
  assert.equal(failed, null)
  resetQuotaFooterCache()
})
