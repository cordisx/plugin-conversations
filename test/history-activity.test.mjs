import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import './source-imports.mjs'

const {
  HISTORY_ACTIVITY_CONTRACT_V1,
  HISTORY_ACTIVITY_SCHEMA_VERSION_V1,
  parseHistoryActivity,
  parseUserAttachmentSummary,
  resolveActivityProjection,
} = await import('../src/history-activity.ts')
const { buildSessionTimeline, extractUserMessageHistory } = await import('../src/message-interactions.ts')

test('parseHistoryActivity strictly enforces platform-history-activity.v1 schema contract, version, enums, and conditional fields', () => {
  // Valid tool activities across all 5 states, including server / tool name up to 260 chars and int32 exitCode.
  const longToolName = `${'a'.repeat(128)} / ${'b'.repeat(128)}`
  for (const state of ['in-progress', 'completed', 'failed', 'declined', 'unknown']) {
    const parsed = parseHistoryActivity({
      id: 'act-tool',
      kind: 'tool',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: HISTORY_ACTIVITY_SCHEMA_VERSION_V1,
        kind: 'tool',
        state,
        name: longToolName,
        exitCode: 0,
      },
    })
    assert.deepEqual(parsed, {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state,
      name: longToolName,
      exitCode: 0,
    })
  }
  assert.deepEqual(
    parseHistoryActivity({
      id: 'act-tool-scoped',
      kind: 'tool',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: 'mcp.server_1 / run-query:v2',
      },
    }),
    {
      contract: HISTORY_ACTIVITY_CONTRACT_V1,
      schemaVersion: 1,
      kind: 'tool',
      state: 'completed',
      name: 'mcp.server_1 / run-query:v2',
    },
  )

  // Raw invalid tool names that would appear valid if sanitized/trimmed/truncated MUST fail closed.
  const invalidToolNames = [
    '',
    '  shell  ',
    'shell\nexec',
    'shell exec',
    'server/tool',
    'server / tool / extra',
    'server / ',
    ' / tool',
    'a'.repeat(129),
    `${'a'.repeat(128)} / ${'b'.repeat(129)}`,
    'run tests in workspace',
  ]
  for (const badName of invalidToolNames) {
    assert.equal(
      parseHistoryActivity({
        id: 'bad-name',
        kind: 'tool',
        activity: {
          contract: HISTORY_ACTIVITY_CONTRACT_V1,
          schemaVersion: 1,
          kind: 'tool',
          state: 'completed',
          name: badName,
        },
      }),
      undefined,
      `Expected invalid tool name to fail closed: ${JSON.stringify(badName)}`,
    )
  }

  // Unknown extra fields violate additionalProperties: false and fail closed.
  assert.equal(
    parseHistoryActivity({
      id: 'extra-prop',
      kind: 'tool',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        extra: 'unexpected',
      },
    }),
    undefined,
  )

  // Valid compaction (no name/exitCode) and valid error (state === 'failed', no name/exitCode).
  assert.deepEqual(
    parseHistoryActivity({
      id: 'act-compact',
      kind: 'unknown',
      activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'compaction', state: 'unknown' },
    }),
    { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'compaction', state: 'unknown' },
  )
  assert.deepEqual(
    parseHistoryActivity({
      id: 'act-err',
      kind: 'unknown',
      activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'error', state: 'failed' },
    }),
    { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'error', state: 'failed' },
  )

  // Missing, mismatched contract/version/enums, disallowed name/exitCode on compaction/error, or non-failed error fail closed.
  assert.equal(parseHistoryActivity({ id: '1', kind: 'tool', text: 'compacted context' }), undefined)
  assert.equal(
    parseHistoryActivity({
      id: '2',
      kind: 'tool',
      activity: {
        contract: 'cordisx.platform-history-activity/v2',
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
      },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '3',
      kind: 'tool',
      activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 2, kind: 'tool', state: 'completed' },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '4',
      kind: 'tool',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'runtime-switch',
        state: 'completed',
      },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '5',
      kind: 'tool',
      activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', state: 'accepted' },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '6',
      kind: 'tool',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'failed',
        exitCode: 1.5,
      },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '7',
      kind: 'tool',
      activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'tool', state: 'failed', name: 42 },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '8',
      kind: 'unknown',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'compaction',
        state: 'completed',
        name: 'x',
      },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '9',
      kind: 'unknown',
      activity: { contract: HISTORY_ACTIVITY_CONTRACT_V1, schemaVersion: 1, kind: 'error', state: 'completed' },
    }),
    undefined,
  )
  assert.equal(
    parseHistoryActivity({
      id: '10',
      kind: 'unknown',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'error',
        state: 'failed',
        exitCode: 1,
      },
    }),
    undefined,
  )
})

test('resolveActivityProjection distinguishes real v1 activities and never guesses compaction or runtime switch from legacy text', () => {
  const declined = resolveActivityProjection(
    {
      id: 'i1',
      kind: 'tool',
      text: 'rm -rf /tmp/test',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'declined',
        name: 'shell',
        exitCode: 126,
      },
    },
    'completed',
    false,
  )
  assert.deepEqual(declined, {
    source: 'contract-v1',
    kind: 'tool',
    state: 'declined',
    name: 'shell',
    exitCode: 126,
  })

  const compaction = resolveActivityProjection(
    {
      id: 'i2',
      kind: 'unknown',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'compaction',
        state: 'unknown',
      },
    },
    'completed',
    false,
  )
  assert.deepEqual(compaction, { source: 'contract-v1', kind: 'compaction', state: 'unknown' })

  const errorItem = resolveActivityProjection(
    {
      id: 'i3',
      kind: 'unknown',
      text: 'request failed',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'error',
        state: 'failed',
      },
    },
    'failed',
    false,
  )
  assert.deepEqual(errorItem, { source: 'contract-v1', kind: 'error', state: 'failed' })

  // Legacy or speculative fields MUST NOT infer runtime-switch, compaction, or completed status.
  const legacyTool = resolveActivityProjection(
    {
      id: 'i4',
      kind: 'tool',
      text: 'Context compacted and switched runtime to Claude',
      eventKind: 'runtime-switch',
      activityKind: 'compaction',
      status: 'completed',
    },
    'completed',
    false,
  )
  assert.deepEqual(legacyTool, { source: 'legacy', kind: 'tool' })

  // Malformed activity optional fields (e.g. unsanitized raw sentence as tool name) fall back to unknown/legacy.
  const badToolNameFallback = resolveActivityProjection(
    {
      id: 'i4b',
      kind: 'unknown',
      text: 'raw output',
      activity: {
        contract: HISTORY_ACTIVITY_CONTRACT_V1,
        schemaVersion: 1,
        kind: 'tool',
        state: 'completed',
        name: '  shell\nwith spaces  ',
      },
    },
    'completed',
    false,
  )
  assert.deepEqual(badToolNameFallback, { source: 'legacy', kind: 'unknown', state: 'unknown' })

  const legacyActiveTool = resolveActivityProjection(
    { id: 'i5', kind: 'tool', text: 'npm test' },
    'in-progress',
    true,
  )
  assert.deepEqual(legacyActiveTool, { source: 'legacy', kind: 'tool', state: 'in-progress' })

  const legacyUnknown = resolveActivityProjection(
    { id: 'i6', kind: 'unknown', text: 'unrecognized payload' },
    'completed',
    false,
  )
  assert.deepEqual(legacyUnknown, { source: 'legacy', kind: 'unknown', state: 'unknown' })
})

test('parseUserAttachmentSummary accepts only positive integer image counts on user messages and rejects corrupt or legacy items', () => {
  // Valid image-only and text+image user messages.
  assert.deepEqual(
    parseUserAttachmentSummary({ id: 'u1', kind: 'user-message', text: '', attachmentSummary: { images: 1 } }),
    { images: 1 },
  )
  assert.deepEqual(
    parseUserAttachmentSummary({
      id: 'u2',
      kind: 'user-message',
      text: 'See screenshots',
      attachmentSummary: { images: 2 },
    }),
    { images: 2 },
  )

  // Legacy items without attachmentSummary (including UTF-8 text attachments) return undefined — never assumed.
  assert.equal(
    parseUserAttachmentSummary({ id: 'u3', kind: 'user-message', text: 'File "notes.txt":\nhello' }),
    undefined,
  )
  assert.equal(parseUserAttachmentSummary({ id: 'u4', kind: 'user-message', text: '' }), undefined)

  // Corrupt counts or non-user items fail closed to undefined.
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', true, null, undefined]) {
    assert.equal(
      parseUserAttachmentSummary({ id: 'bad', kind: 'user-message', text: '', attachmentSummary: { images: bad } }),
      undefined,
    )
  }
  assert.equal(
    parseUserAttachmentSummary({ id: 'bad-obj', kind: 'user-message', text: '', attachmentSummary: null }),
    undefined,
  )
  assert.equal(
    parseUserAttachmentSummary({ id: 'bad-arr', kind: 'user-message', text: '', attachmentSummary: [1] }),
    undefined,
  )
  assert.equal(
    parseUserAttachmentSummary({
      id: 'bad-role',
      kind: 'assistant-message',
      text: '',
      attachmentSummary: { images: 1 },
    }),
    undefined,
  )
  assert.equal(
    parseUserAttachmentSummary({ id: 'bad-tool', kind: 'tool', text: '', attachmentSummary: { images: 1 } }),
    undefined,
  )
})

test('buildSessionTimeline and extractUserMessageHistory handle image-only, text+image, compaction, error, and legacy turns honestly', () => {
  const chat = {
    contract: 'cordisx.platform-session/v1',
    schemaVersion: 1,
    ref: { providerId: 'codex', remoteSessionId: 's1' },
    hostId: 'codex-local',
    model: { providerId: 'codex', modelId: 'gpt-5' },
    cwd: '/workspace',
    state: 'active',
    turns: [
      {
        id: 't-img-only',
        state: 'completed',
        items: [
          { id: 'u-img', kind: 'user-message', text: '', attachmentSummary: { images: 2 } },
          { id: 'a-img', kind: 'assistant-message', text: 'I see two diagrams.' },
        ],
      },
      {
        id: 't-text-img',
        state: 'completed',
        items: [
          { id: 'u-mix', kind: 'user-message', text: 'Explain this chart', attachmentSummary: { images: 1 } },
        ],
      },
      {
        id: 't-corrupt-empty',
        state: 'completed',
        items: [
          { id: 'u-bad', kind: 'user-message', text: '', attachmentSummary: { images: 0 } },
        ],
      },
      {
        id: 't-compact',
        state: 'completed',
        items: [
          {
            id: 'a1',
            kind: 'unknown',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'compaction',
              state: 'unknown',
            },
          },
        ],
      },
      {
        id: 't-error',
        state: 'failed',
        items: [
          {
            id: 'a2',
            kind: 'unknown',
            text: 'request failed',
            activity: {
              contract: HISTORY_ACTIVITY_CONTRACT_V1,
              schemaVersion: 1,
              kind: 'error',
              state: 'failed',
            },
          },
        ],
      },
      {
        id: 't-legacy-tool',
        state: 'completed',
        items: [{ id: 'a3', kind: 'tool', text: 'compaction complete' }],
      },
    ],
  }

  const timeline = buildSessionTimeline(chat)
  assert.deepEqual(
    timeline.map(e => ({
      turnId: e.turnId,
      labelKind: e.labelKind,
      snippet: e.snippet,
      ...(e.imageCount !== undefined ? { imageCount: e.imageCount } : {}),
    })),
    [
      { turnId: 't-img-only', labelKind: 'user', snippet: '', imageCount: 2 },
      { turnId: 't-text-img', labelKind: 'user', snippet: 'Explain this chart', imageCount: 1 },
      { turnId: 't-compact', labelKind: 'compaction', snippet: '' },
      { turnId: 't-error', labelKind: 'error', snippet: 'request failed' },
      { turnId: 't-legacy-tool', labelKind: 'tool', snippet: 'compaction complete' },
    ],
  )

  // Composer ArrowUp history recalls only non-empty text user messages (never empty image-only messages).
  assert.deepEqual(extractUserMessageHistory(chat), ['Explain this chart'])
})

test('history UI renders structured activities and user image attachments accessibly via UserMessageImages', async () => {
  const [contentSource, turnListSource, turnItemSource, userImagesSource, timelineSource, actionBarSource] =
    await Promise.all([
      readFile(new URL('../src/message-content.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/chat-turn-list.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/chat-turn-item.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/user-message-images.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/session-timeline.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../src/message-action-bar.tsx', import.meta.url), 'utf8'),
    ])
  const turnViewSource = `${turnListSource}\n${turnItemSource}`

  assert.match(contentSource, /resolveActivityProjection/u)
  assert.match(contentSource, /activity\.status\.declined/u)
  assert.match(contentSource, /activity\.error\.event/u)
  assert.match(contentSource, /activity\.exit\.code/u)
  assert.match(contentSource, /aria-label=\{accessibleName\}/u)

  assert.match(turnViewSource, /parseUserAttachmentSummary/u)
  assert.match(turnViewSource, /UserMessageImages/u)
  assert.match(turnViewSource, /message\.images\.one/u)
  assert.match(turnViewSource, /message\.images\.many/u)
  assert.doesNotMatch(turnViewSource, /<img\b|data:image/u)

  assert.match(userImagesSource, /isSafeUserImageSrc/u)
  assert.match(userImagesSource, /cx-user-attachment-summary/u)
  assert.match(userImagesSource, /tabIndex=\{0\}/u)

  assert.match(timelineSource, /entry\.imageCount/u)
  // Empty-text image-only messages do not render text-only Copy/Quote/Comment actions.
  assert.match(actionBarSource, /if \(!body\.trim\(\)\) return null/u)
})
