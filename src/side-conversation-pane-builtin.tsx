import { lazy, Suspense } from 'cordisx/react'
import type { ConversationPaneProvider } from './conversation-pane-contract.js'
import { HostLoadingState } from './host-loading-state.js'

const LazySideConversationPane = lazy(async () => ({
  default: (await import('./side-conversation-pane.js')).SideConversationPane,
}))

/** Lazy-loaded built-in Side Conversation provider for `plugin-conversations.tsx` startup. */
export const LAZY_SIDE_CONVERSATION_PANE_PROVIDER: ConversationPaneProvider = {
  type: 'side-conversation',
  title: '侧边对话',
  description: '并排查看其他对话或子代理会话，并可将消息批注引用到左侧对话。',
  icon: 'host:chat',
  group: 'builtin',
  order: 10,
  keepAlive: true,
  supportsRemoteNode: false,
  supportsReviewComments: true,
  defaultScope: 'conversation',
  defaultParams: {},
  render: ctx => (
    <Suspense fallback={<HostLoadingState variant='inline' delayed fallback={null} />}>
      <LazySideConversationPane ctx={ctx} />
    </Suspense>
  ),
}
