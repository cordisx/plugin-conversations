/**
 * Localized strings for the chat queue tray (direct send/steer, inline editing,
 * and compact paused/note cues).
 * Every key conforms to CordisX Host LOCAL_ID_PATTERN (/^[a-z0-9][a-z0-9._-]{0,95}$/).
 */
export const queueStrings = {
  'queue.send.now': ['立即发送', 'Send now'],
  'queue.steer.now': ['立即追加到当前轮次', 'Steer active turn now'],
  'queue.steer.unsupported': [
    '当前运行时不支持在运行中追加引导',
    'Current runtime does not support mid-turn steering',
  ],
  'queue.edit': ['编辑', 'Edit'],
  'queue.edit.placeholder': ['编辑待发消息…', 'Edit queued message…'],
  'queue.edit.save': ['保存修改', 'Save changes'],
  'queue.edit.cancel': ['取消编辑', 'Cancel editing'],
  'queue.paused.short': ['已暂停', 'Paused'],
  'queue.note.attached': ['含批注', 'Includes note'],
} as const
