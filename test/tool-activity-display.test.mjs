import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const { parseToolActivityDisplay } = await import('../src/tool-activity-format.ts')
const { HISTORY_ACTIVITY_CONTRACT_V1, resolveActivityProjection } = await import('../src/history-activity.ts')
const { messages } = await import('../src/locales.ts')

const makeToolItem = (id, name, text, extra = {}) => ({
  id,
  kind: 'tool',
  text,
  activity: {
    contract: HISTORY_ACTIVITY_CONTRACT_V1,
    schemaVersion: 1,
    kind: 'tool',
    state: 'completed',
    name,
  },
  ...extra,
})

test('parseToolActivityDisplay parses functions / exec JSON {cmd, workdir} and output without redaction', () => {
  const item = makeToolItem(
    'fc-1',
    'functions / exec',
    '{\n  "cmd": "git status -sb",\n  "workdir": "/Users/dev/cordisx"\n}\n\noutput:\n## main\n M src/index.ts',
  )
  const projection = resolveActivityProjection(item, 'completed', false)
  const display = parseToolActivityDisplay(item, projection)

  assert.equal(display.hasDetails, true)
  assert.equal(display.summaryPreview, 'git status -sb')
  assert.equal(display.commandLine, 'git status -sb')
  assert.equal(display.workdir, '/Users/dev/cordisx')
  assert.equal(display.argsText, 'git status -sb')
  assert.equal(display.argsIsJson, false)
  assert.equal(display.outputText, '## main\n M src/index.ts')
})

test('parseToolActivityDisplay preserves full functions / exec JS script input and skips // @exec directive for collapsed preview', () => {
  const script =
    '// @exec: {"max_output_tokens": 17000}\nconst t = ALL_TOOLS.filter(x => /read_thread/.test(x.name));\ntext(t);'
  const item = makeToolItem(
    'ctc-1',
    'functions / exec',
    `${script}\n\noutput:\nScript completed\nWall time 0.0 seconds`,
  )
  const projection = resolveActivityProjection(item, 'completed', false)
  const display = parseToolActivityDisplay(item, projection)

  assert.equal(display.hasDetails, true)
  assert.equal(display.summaryPreview, 'const t = ALL_TOOLS.filter(x => /read_thread/.test(x.name));')
  assert.equal(display.argsText, script)
  assert.equal(display.argsIsJson, false)
  assert.equal(display.outputText, 'Script completed\nWall time 0.0 seconds')
})

test('parseToolActivityDisplay preserves all JSON parameters for read_file, MCP tools, and multi-field exec calls', () => {
  const readItem = makeToolItem(
    'rf-1',
    'read_file',
    JSON.stringify({ Path: '/Users/dev/app/src/main.ts', StartLine: 1, EndLine: 120 }, null, 2),
  )
  const readDisplay = parseToolActivityDisplay(readItem, resolveActivityProjection(readItem, 'completed', false))
  assert.equal(readDisplay.hasDetails, true)
  assert.equal(readDisplay.summaryPreview, '/Users/dev/app/src/main.ts')
  assert.equal(readDisplay.argsIsJson, true)
  assert.match(readDisplay.argsText ?? '', /"StartLine": 1/u)
  assert.match(readDisplay.argsText ?? '', /"EndLine": 120/u)

  const execExtraItem = makeToolItem(
    'exec-2',
    'exec_command',
    JSON.stringify({ cmd: 'npm test', workdir: '/repo', yield_time_ms: 5000 }, null, 2),
  )
  const execExtraDisplay = parseToolActivityDisplay(
    execExtraItem,
    resolveActivityProjection(execExtraItem, 'completed', false),
  )
  assert.equal(execExtraDisplay.summaryPreview, 'npm test')
  assert.equal(execExtraDisplay.workdir, '/repo')
  assert.equal(execExtraDisplay.argsIsJson, true)
  assert.match(execExtraDisplay.argsText ?? '', /"yield_time_ms": 5000/u)
})

test('parseToolActivityDisplay handles output-only tools, direct arguments/output fields, and parameterless legacy items', () => {
  const outputOnly = makeToolItem('out-1', 'list_agents', 'output:\n[{"id":"agent-1"}]')
  const outDisplay = parseToolActivityDisplay(outputOnly, resolveActivityProjection(outputOnly, 'completed', false))
  assert.equal(outDisplay.hasDetails, true)
  assert.equal(outDisplay.argsText, undefined)
  assert.equal(outDisplay.outputText, '[{"id":"agent-1"}]')
  assert.equal(outDisplay.summaryPreview, '[{"id":"agent-1"}]')

  const direct = makeToolItem('dir-1', 'mcp__demo / query', 'mcp__demo / query', {
    arguments: { sql: 'SELECT 1', limit: 10 },
    output: '1 row returned',
  })
  const directDisplay = parseToolActivityDisplay(direct, resolveActivityProjection(direct, 'completed', false))
  assert.equal(directDisplay.hasDetails, true)
  assert.match(directDisplay.argsText ?? '', /"sql": "SELECT 1"/u)
  assert.equal(directDisplay.outputText, '1 row returned')

  const legacyNameOnly = makeToolItem('leg-1', 'functions / exec', 'functions / exec')
  assert.equal(
    parseToolActivityDisplay(legacyNameOnly, resolveActivityProjection(legacyNameOnly, 'completed', false)).hasDetails,
    false,
  )

  const legacyStatusOnly = makeToolItem('leg-2', 'demo / echo', 'demo / echo · completed')
  assert.equal(
    parseToolActivityDisplay(legacyStatusOnly, resolveActivityProjection(legacyStatusOnly, 'completed', false))
      .hasDetails,
    false,
  )
})

test('tool activity UI wires unredacted preview and separated args/output sections across ActivityRunGroup and ProjectedActivity', async () => {
  const [runGroupSource, messageContentSource, bodySource] = await Promise.all([
    readFile(new URL('../src/activity-run-group.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/message-content.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/tool-activity-body.tsx', import.meta.url), 'utf8'),
  ])

  assert.match(runGroupSource, /parseToolActivityDisplay/u)
  assert.match(runGroupSource, /ToolActivityBody/u)
  assert.match(runGroupSource, /cx-activity-step-preview-code/u)

  assert.match(messageContentSource, /parseToolActivityDisplay/u)
  assert.match(messageContentSource, /ToolActivityBody/u)
  assert.match(messageContentSource, /cx-activity-preview-code/u)

  assert.match(bodySource, /activity\.tool-args/u)
  assert.match(bodySource, /activity\.tool-output/u)
  assert.match(bodySource, /activity\.tool-workdir/u)
  assert.match(bodySource, /<pre[\s\S]*<code>/u)

  const zh = messages(0)
  const en = messages(1)
  assert.equal(zh['activity.tool-args'], '参数 / 命令')
  assert.equal(zh['activity.tool-output'], '输出 / 结果')
  assert.equal(en['activity.tool-args'], 'Arguments')
  assert.equal(en['activity.tool-output'], 'Output')
})
