export const optimisticSendStrings = {
  'optimistic.send.sending': ['发送中…', 'Sending…'],
  'optimistic.send.retrying': ['重试中…', 'Retrying…'],
  'optimistic.send.sent': ['已发送', 'Sent'],
  'optimistic.send.failed': [
    '消息发送失败，请重试或放回编辑。',
    'Failed to send message. Retry or edit it in the composer.',
  ],
  'optimistic.send.uncertain': [
    '发送结果未确认，请先刷新核对服务端是否已收到，再决定是否重试。',
    'Delivery could not be confirmed. Check status before retrying.',
  ],
  'optimistic.send.reconcile.not.found': [
    '未在服务端找到该消息，你可以重试发送或放回编辑。',
    'Message not found on the runtime yet. You can retry or edit it.',
  ],
  'optimistic.send.volatile.files.lost': [
    '原本地附件已不可用；重试将仅发送文本内容。',
    'Original local attachments are no longer available; retrying will send text only.',
  ],
  'optimistic.send.volatile.files.only.lost': [
    '原本地附件已不可用，无法直接重试；请放回编辑或重新选择文件。',
    'Original local attachments are no longer available; edit or reselect files to resend.',
  ],
  'optimistic.send.action.retry': ['重试', 'Retry'],
  'optimistic.send.action.edit': ['放回编辑', 'Edit in composer'],
  'optimistic.send.action.reconcile': ['刷新核对', 'Check status'],
  'optimistic.send.action.discard': ['删除', 'Discard'],
} as const
