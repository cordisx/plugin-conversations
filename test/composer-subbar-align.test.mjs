import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const readCss = name => readFile(new URL(`../src/${name}`, import.meta.url), 'utf8')

function extractRuleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'u'))
  assert.ok(match, `Expected CSS rule for selector: ${selector}`)
  return match[1]
}

function readPxProp(ruleBody, propName) {
  const escaped = propName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = ruleBody.match(new RegExp(`${escaped}\\s*:\\s*([0-9.]+)px\\s*;`, 'u'))
  assert.ok(match, `Expected px property ${propName} in rule body`)
  return Number(match[1])
}

test('composer subcard shares exact outer geometry and vertical icon axes with composer box in session and new-chat views', async () => {
  const [composerCss, badgeCss, settingsCss, topStatusCss] = await Promise.all([
    readCss('composer.css'),
    readCss('composer-workspace-badge.css'),
    readCss('composer-settings.css'),
    readCss('composer-top-status-bar.css'),
  ])

  for (
    const [name, css] of [
      ['composer.css', composerCss],
      ['composer-workspace-badge.css', badgeCss],
      ['composer-settings.css', settingsCss],
      ['composer-top-status-bar.css', topStatusCss],
    ]
  ) {
    assert.doesNotMatch(css, /!important/u, `${name} must not use !important`)
    assert.ok(css.split('\n').length <= 1000, `${name} must stay <= 1000 lines`)
  }

  // Single source of truth geometry tokens on .cx-composer-stack.
  const stackRule = extractRuleBody(composerCss, '.cx-composer-stack')
  const radius = readPxProp(stackRule, '--cx-composer-radius')
  const padStart = readPxProp(stackRule, '--cx-composer-pad-inline-start')
  const padEnd = readPxProp(stackRule, '--cx-composer-pad-inline-end')
  const subcardPadBlock = readPxProp(stackRule, '--cx-composer-subcard-pad-block')
  const controlSize = readPxProp(stackRule, '--cx-composer-control-size')
  const subcardIconSize = readPxProp(stackRule, '--cx-composer-subcard-icon-size')
  assert.equal(padStart, padEnd, 'left and right inline padding tokens must be symmetric')
  assert.equal(padStart, subcardPadBlock, 'subcard left, right, and bottom padding must match symmetrically')
  assert.equal(subcardPadBlock, 8, 'concentric corner inset = outer radius (16px) - inner control radius (8px) = 8px')
  assert.match(
    stackRule,
    /--cx-composer-subcard-trigger-pad-start:\s*calc\(\s*\(\s*var\(--cx-composer-control-size\)\s*-\s*var\(--cx-composer-subcard-icon-size\)\s*\)\s*\/\s*2\s*-\s*1px\s*\)/u,
  )

  // Both .cx-composer-box and .cx-composer-subcard span 100% width with identical inline padding and border-box sizing.
  const boxRule = extractRuleBody(composerCss, '.cx-composer-box')
  assert.match(boxRule, /box-sizing:\s*border-box;/u)
  assert.match(boxRule, /width:\s*100%;/u)
  assert.match(boxRule, /var\(--cx-composer-pad-inline-end,\s*8px\)/u)
  assert.match(boxRule, /var\(--cx-composer-pad-inline-start,\s*8px\)/u)
  assert.match(boxRule, /border-radius:\s*var\(--cx-composer-radius,\s*16px\);/u)

  const subcardRule = extractRuleBody(composerCss, '.cx-composer-subcard')
  assert.match(subcardRule, /box-sizing:\s*border-box;/u)
  assert.match(subcardRule, /width:\s*100%;/u)
  assert.match(subcardRule, /margin:\s*calc\(var\(--cx-composer-radius,\s*16px\)\s*\*\s*-1\)\s*0\s*0;/u)
  assert.match(subcardRule, /var\(--cx-composer-subcard-pad-block,\s*8px\)/u)
  assert.match(subcardRule, /var\(--cx-composer-pad-inline-end,\s*8px\)/u)
  assert.match(subcardRule, /var\(--cx-composer-pad-inline-start,\s*8px\)/u)
  assert.match(
    subcardRule,
    /border-radius:\s*0\s+0\s+var\(--cx-composer-radius,\s*16px\)\s+var\(--cx-composer-radius,\s*16px\);/u,
  )

  // Status dock zone and interactive item wrappers must not add phantom layout borders that shift subcard alignment.
  const zoneRule = extractRuleBody(topStatusCss, '.cx-top-status-zone')
  assert.match(zoneRule, /border:\s*0;/u)
  const interactiveItemRule = extractRuleBody(topStatusCss, '.cx-top-status-item[data-status-item-interactive="true"]')
  assert.match(interactiveItemRule, /border:\s*0;/u)

  // Narrow-width stylesheets must never re-introduce horizontal inset on .cx-composer-subcard.
  assert.doesNotMatch(settingsCss, /\.cx-composer-subcard\s*\{[^}]*margin-inline:\s*[1-9]/u)
  assert.doesNotMatch(composerCss, /\.cx-composer-subcard\s*\{[^}]*margin:\s*-?\d+px\s+[1-9]/u)

  // Left triggers across Session (workspace badge), New Chat (workspace picker trigger), and generic subcard trigger
  // share the exact derived inline-start padding and 14px icon box so icon center-X matches the + button above.
  const badgeRule = extractRuleBody(badgeCss, '.cx-workspace-badge')
  const badgeIconRule = extractRuleBody(badgeCss, '.cx-workspace-badge-icon')
  assert.match(badgeRule, /border:\s*1px solid transparent;/u)
  assert.match(badgeRule, /padding:\s*0\s+8px\s+0\s+var\(--cx-composer-subcard-trigger-pad-start,\s*6px\);/u)
  assert.equal(readPxProp(badgeIconRule, 'width'), subcardIconSize)

  const workspaceControlRule = extractRuleBody(settingsCss, '.cx-workspace-control')
  const workspaceTriggerRule = extractRuleBody(settingsCss, '.cx-workspace-trigger')
  const cwdIconWrapRule = extractRuleBody(settingsCss, '.cx-cwd-icon-wrap')
  const cwdIconRule = extractRuleBody(settingsCss, '.cx-cwd-icon')
  assert.match(workspaceControlRule, /box-sizing:\s*border-box;/u)
  assert.match(workspaceControlRule, /border:\s*1px solid transparent;/u)
  assert.match(workspaceTriggerRule, /box-sizing:\s*border-box;/u)
  assert.match(workspaceTriggerRule, /border:\s*0;/u)
  assert.match(
    workspaceTriggerRule,
    /padding:\s*0\s+8px\s+0\s+var\(--cx-composer-subcard-trigger-pad-start,\s*6px\);/u,
  )
  assert.match(cwdIconWrapRule, /width:\s*var\(--cx-composer-subcard-icon-size,\s*14px\);/u)
  assert.match(cwdIconRule, /width:\s*var\(--cx-composer-subcard-icon-size,\s*14px\);/u)

  const subcardTriggerRule = extractRuleBody(composerCss, '.cx-subcard-trigger')
  assert.match(subcardTriggerRule, /box-sizing:\s*border-box;/u)
  assert.match(
    subcardTriggerRule,
    /padding:\s*0\s+8px\s+0\s+var\(--cx-composer-subcard-trigger-pad-start,\s*6px\);/u,
  )

  // Right runtime icon button matches the exact 28px Send/Stop button width with 0 padding so center-X delta is 0px.
  const runtimeBtnRule = extractRuleBody(composerCss, '.cx-subcard-runtime-btn')
  assert.match(runtimeBtnRule, /box-sizing:\s*border-box;/u)
  assert.match(runtimeBtnRule, /width:\s*var\(--cx-composer-control-size,\s*28px\);/u)
  assert.match(runtimeBtnRule, /height:\s*var\(--cx-composer-control-size,\s*28px\);/u)
  assert.match(runtimeBtnRule, /padding:\s*0;/u)

  // Algebraic geometry check (border = 1px on both box and subcard; border = 1px on left triggers).
  const plusCenterX = 1 + padStart + controlSize / 2
  const triggerPadStart = (controlSize - subcardIconSize) / 2 - 1
  const subcardLeftIconCenterX = 1 + padStart + 1 + triggerPadStart + subcardIconSize / 2
  assert.equal(Math.abs(subcardLeftIconCenterX - plusCenterX), 0)

  const sendCenterFromRight = 1 + padEnd + controlSize / 2
  const runtimeCenterFromRight = 1 + padEnd + controlSize / 2
  assert.equal(Math.abs(runtimeCenterFromRight - sendCenterFromRight), 0)
  assert.equal(radius, 16)

  // Outer gap symmetry: .cx-create-stage and .cx-composer-dock share --cx-composer-outer-inset for inline and bottom padding,
  // with zero phantom padding-bottom on .cx-composer-subcard-shell and no narrow padding-inline override in composer-settings.css.
  const outerInsetPattern =
    /--cx-composer-outer-inset:\s*clamp\(\s*12px,\s*calc\(12px \+ \(100% - 300px\) \/ 14\),\s*22px\s*\);/u
  const createStageRule = extractRuleBody(composerCss, '.cx-create-stage')
  assert.match(createStageRule, outerInsetPattern)
  assert.match(
    createStageRule,
    /padding:\s*24px\s+var\(--cx-composer-outer-inset\)\s+var\(--cx-composer-outer-inset\);/u,
  )
  const dockedCreateRule = extractRuleBody(composerCss, '.cx-create-stage[data-docked="true"]')
  assert.match(
    dockedCreateRule,
    /padding:\s*0\.5rem\s+var\(--cx-composer-outer-inset\)\s+var\(--cx-composer-outer-inset\);/u,
  )
  const embeddedCreateRule = extractRuleBody(
    composerCss,
    '.cx-create-pane[data-embedded-right-dock="true"] .cx-create-stage',
  )
  assert.match(embeddedCreateRule, /padding-bottom:\s*var\(--cx-composer-outer-inset\);/u)

  const composerDockRule = extractRuleBody(composerCss, '.cx-composer-dock')
  assert.match(composerDockRule, outerInsetPattern)
  assert.match(
    composerDockRule,
    /padding:\s*0\.65rem\s+var\(--cx-composer-outer-inset\)\s+var\(--cx-composer-outer-inset\);/u,
  )

  assert.doesNotMatch(
    topStatusCss,
    /\.cx-composer-subcard-shell\s*\{[^}]*padding-bottom:\s*[1-9]/u,
    '.cx-composer-subcard-shell must not add phantom bottom padding',
  )
  assert.doesNotMatch(
    settingsCss,
    /\.cx-composer-dock,\s*\.cx-create-stage\s*\{[^}]*padding-inline:/u,
    'composer-settings.css must not override composer dock/create-stage padding-inline asymmetrically',
  )
})
