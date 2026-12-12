import test from 'node:test'
import assert from 'node:assert/strict'
import './source-imports.mjs'

const { resolveSessionDisplayTitle } = await import('../src/prefix.ts')
const { formatMessageEnvelope } = await import('../src/message-envelope.ts')

function dmEnvelope(overrides = {}) {
  return formatMessageEnvelope({
    header: {
      kind: 'channel-incoming',
      source: {
        channel: {
          adapterId: 'feishu',
          platform: '飞书',
          conversationId: 'oc_dm_1',
          conversationKind: 'direct',
          ...overrides.channel,
        },
        sender: {
          id: 'ou_peer_1',
          name: '奉自利',
          ...overrides.sender,
        },
      },
    },
    context: '',
    body: '你好',
  })
}

test('resolveSessionDisplayTitle upgrades generic Feishu DM title using inbound sender name', () => {
  const title = resolveSessionDisplayTitle({
    ref: { remoteSessionId: '01a26824-f27a-7ca3-b992-51b25721b45e' },
    title: '飞书 · 私聊',
    turns: [{ items: [{ kind: 'user-message', text: dmEnvelope() }] }],
  })
  assert.equal(title, '飞书 · 奉自利')
})

test('resolveSessionDisplayTitle prefers non-generic conversationName over sender name', () => {
  const title = resolveSessionDisplayTitle({
    ref: { remoteSessionId: 's-1' },
    title: '飞书 · Direct message',
    turns: [{
      items: [{
        kind: 'user-message',
        text: dmEnvelope({ channel: { conversationName: '奉自利（备注）' }, sender: { name: '奉自利' } }),
      }],
    }],
  })
  assert.equal(title, '飞书 · 奉自利（备注）')
})

test('resolveSessionDisplayTitle falls back to generic title when sender is raw open_id or generic', () => {
  const rawIdTitle = resolveSessionDisplayTitle({
    ref: { remoteSessionId: 's-2' },
    title: '飞书 · 私聊',
    turns: [{
      items: [{
        kind: 'user-message',
        text: dmEnvelope({ channel: { conversationName: '私聊' }, sender: { name: 'ou_123456' } }),
      }],
    }],
  })
  assert.equal(rawIdTitle, '飞书 · 私聊')
})

test('resolveSessionDisplayTitle leaves group chats and manually renamed sessions untouched', () => {
  assert.equal(
    resolveSessionDisplayTitle({
      ref: { remoteSessionId: 's-3' },
      title: '飞书 · CordisX dev 附件',
      turns: [{ items: [{ kind: 'user-message', text: dmEnvelope() }] }],
    }),
    '飞书 · CordisX dev 附件',
  )
  assert.equal(
    resolveSessionDisplayTitle({
      ref: { remoteSessionId: 's-4' },
      title: '我的自定义标题',
      turns: [{ items: [{ kind: 'user-message', text: dmEnvelope() }] }],
    }),
    '我的自定义标题',
  )
})
