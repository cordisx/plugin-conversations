export const optimisticCreateStrings = {
  'optimistic.status.creating': ['正在创建对话…', 'Creating conversation…'],
  'optimistic.status.failed': [
    '对话创建失败，你可以直接重试或删除此草稿对话。',
    'Failed to create conversation. You can retry or delete this draft conversation.',
  ],
  'optimistic.status.uncertain': [
    '网络连接中断，无法确认服务端是否已创建此对话。可先刷新核对，或直接重试创建。',
    'Connection interrupted before creation could be confirmed. Refresh to check or retry creating.',
  ],
  'optimistic.status.reloaded': [
    '创建过程中页面刷新或连接中断，尚未确认结果。可先刷新核对，或直接重试创建。',
    'Creation was interrupted by a reload or disconnect. Refresh to check or retry creating.',
  ],
  'optimistic.action.retry': ['重试创建', 'Retry'],
  'optimistic.action.reconcile': ['刷新核对', 'Refresh & check'],
  'optimistic.action.open.created': ['打开已创建会话', 'Open created chat'],
  'optimistic.action.discard': ['删除', 'Delete'],
  'optimistic.reconcile.not.found': [
    '未在服务端找到对应会话，你可以直接重试创建。',
    'No matching session was found on the runtime yet. You can retry creating.',
  ],
  'optimistic.reconcile.matched': [
    '已找到服务端创建的会话并已切换。',
    'Found the created session on the runtime and switched to it.',
  ],
  'optimistic.volatile.files.lost': [
    '页面刷新后原本地附件未能保留；重试将仅发送文本内容。',
    'Local binary attachments did not survive reload; retrying will send the text content only.',
  ],
} as const
