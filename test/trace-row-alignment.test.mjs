import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

function extractRuleBlock(css, selectorPattern) {
  const regex = new RegExp(`${selectorPattern}\\s*\\{([^}]*)\\}`, 'gu')
  const matches = Array.from(css.matchAll(regex))
  assert.ok(matches.length > 0, `expected CSS rule matching ${selectorPattern}`)
  return matches.map(match => match[1]).join('\n')
}

test('TraceWaterfall CSS prevents flex row squishing and aligns grid headers and row cells symmetrically', async () => {
  const wfCss = await readFile(new URL('../src/trace-waterfall.css', import.meta.url), 'utf8')

  const gridShared = extractRuleBlock(wfCss, String.raw`\.cx-wf-grid-head,\s*\.cx-wf-row`)
  assert.match(gridShared, /align-items:\s*stretch\b/u)

  const rowRule = extractRuleBlock(wfCss, String.raw`(?<!,\s*)\.cx-wf-row`)
  assert.match(rowRule, /flex-shrink:\s*0\b/u)
  const minHeightMatch = rowRule.match(/min-height:\s*(\d+)px/u)
  assert.ok(minHeightMatch, 'expected min-height on .cx-wf-row')
  assert.ok(Number(minHeightMatch[1]) >= 44, `expected .cx-wf-row min-height >= 44px, got ${minHeightMatch[1]}px`)

  // Header Size/Time columns must reset align-items: center when switching flex-direction to row.
  const headSizeTime = extractRuleBlock(
    wfCss,
    String.raw`\.cx-wf-grid-head\s+\.cx-wf-col-size,\s*\.cx-wf-grid-head\s+\.cx-wf-col-time`,
  )
  assert.match(headSizeTime, /flex-direction:\s*row\b/u)
  assert.match(headSizeTime, /align-items:\s*center\b/u)

  const headCol = extractRuleBlock(wfCss, String.raw`\.cx-wf-grid-head\s+\.cx-wf-col`)
  assert.match(headCol, /padding-block:\s*0\b/u)
  assert.match(headCol, /line-height:\s*1\b/u)

  const rowTwoLineCols = extractRuleBlock(
    wfCss,
    String.raw`\.cx-wf-row\s+\.cx-wf-col-name,\s*\.cx-wf-row\s+\.cx-wf-col-size`,
  )
  assert.match(rowTwoLineCols, /padding-block:\s*7px\b/u)

  // Explicit tight line-height on two-line text and single-line badges/labels prevents vertical sag.
  for (const selector of [String.raw`\.cx-wf-name-text`, String.raw`\.cx-wf-sublabel`]) {
    const block = extractRuleBlock(wfCss, selector)
    assert.match(block, /line-height:\s*1\.25\b/u, `expected tight line-height on ${selector}`)
  }

  for (
    const selector of [
      String.raw`\.cx-wf-filter-pill`,
      String.raw`\.cx-wf-turn-tag`,
      String.raw`\.cx-wf-status-pill`,
      String.raw`\.cx-wf-type-label`,
      String.raw`\.cx-wf-col-time`,
      String.raw`\.cx-wf-inspector-tab`,
    ]
  ) {
    const block = extractRuleBlock(wfCss, selector)
    assert.match(block, /line-height:\s*1\b/u, `expected line-height: 1 on ${selector}`)
  }
})

test('TraceAnalytics and TraceOverview CSS keep rows non-shrinking and pills centered', async () => {
  const [analyticsCss, overviewCss] = await Promise.all([
    readFile(new URL('../src/trace-analytics.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/trace-overview.css', import.meta.url), 'utf8'),
  ])

  for (
    const selector of [
      String.raw`\.cx-trace-body-inner`,
      String.raw`\.cx-trace-tool-bar-row`,
      String.raw`\.cx-trace-turn-row,\s*\.cx-trace-step-card`,
    ]
  ) {
    const block = extractRuleBlock(analyticsCss, selector)
    assert.match(block, /flex-shrink:\s*0\b/u, `expected flex-shrink: 0 on ${selector}`)
  }

  for (
    const selector of [
      String.raw`\.cx-trace-tab`,
      String.raw`\.cx-trace-turn-num`,
      String.raw`\.cx-trace-pill`,
      String.raw`\.cx-trace-link-btn,\s*\.cx-trace-filter-chip`,
    ]
  ) {
    const block = extractRuleBlock(analyticsCss, selector)
    assert.match(block, /line-height:\s*1\b/u, `expected line-height: 1 on ${selector}`)
  }

  const overviewPill = extractRuleBlock(overviewCss, String.raw`\.cx-wf-overview-pill`)
  assert.match(overviewPill, /line-height:\s*1\b/u)
  const overviewErr = extractRuleBlock(overviewCss, String.raw`\.cx-wf-overview-tooltip-err`)
  assert.match(overviewErr, /line-height:\s*1\b/u)
})
