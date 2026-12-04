const strings = {
  'question.native': [
    '此会话有问题无法在这里回复，请在原生界面处理。',
    'Some questions in this chat require the native interface.',
  ],
  'annotation.heading': ['用户批注', 'User annotation'],
  'handoff.heading': [
    '前一会话的文本摘录（最多 12 条，每条 1000 字符）',
    'Excerpts from the previous chat (up to 12 messages, 1,000 characters each)',
  ],
  'tool.event': ['工具活动', 'Tool activity'],
  'reasoning.event': ['模型推理', 'Model reasoning'],
  'nontext.item': [
    '此条内容没有可展示的文本，可在原生会话中查看。',
    'This item has no projected text. Check the native chat for its contents.',
  ],
  'native.approvals': [
    '如果运行时请求工具授权，请在原生界面处理。',
    'Use the native interface if the runtime requests tool approval.',
  ],
  'agy.tools': [
    'AGY 可直接读取所选目录中的文件。Host 拒绝 ACP 交互式工具授权，且不向会话传入 MCP 服务。此处不能逐项限制原生工具或网络访问。',
    'AGY can read files in the selected folder without prompting. The Host declines interactive tool approvals and supplies no MCP servers. This view cannot restrict individual built-in tools or network access.',
  ],
  'runtime': ['运行时提供方', 'Runtime provider'],
  'all.runtimes': ['全部可用提供方', 'All available providers'],
  'question.blocking': ['等待你回复的问题', 'Question awaiting your reply'],
  'question.nonblocking': ['运行中收到的问题', 'Question received during this turn'],
  'question.secret': [
    '此问题要求秘密输入。在原生界面填写，或明确跳过。',
    'This question requires secret input. Answer in the native interface or explicitly skip.',
  ],
  'question.custom': ['填写答案', 'Write an answer'],
  'question.skip': ['跳过此题', 'Skip this question'],
  'question.reply': ['提交问题回复', 'Submit answers'],
  'question.pending': [
    '回复已交给 Host 或结果待核对。刷新问题状态后可处理仍有效的问题。',
    'Check the current request before replying again.',
  ],
  'question.closed': ['问题已结束或已由其他客户端处理。', 'The question closed or another client handled it.'],
  'retry.draft': ['将上次输入放入草稿', 'Copy previous input to draft'],
  'permission-denied': ['本次操作未获授权。', 'Permission was denied.'],
  'adapter-unavailable': [
    '当前 Host 或提供方未开放此操作。已发布的 beta.99 仅支持部分会话功能。请保留草稿，连接具备相应能力的 Host 后再核对。',
    'This Host or provider cannot perform this operation. Released beta.99 supports only part of the chat workflow. Retain the draft and check the chat on a compatible Host.',
  ],
  'adapter-read-only': ['当前连接无法执行或确认此操作。', 'This connection cannot perform or confirm this operation.'],
  'adapter-failure': [
    '运行时未能确认结果，请刷新会话核对。',
    'The runtime could not confirm the outcome. Refresh the chat.',
  ],
  'permission-scope-denied': ['操作超出本次授权范围。', 'This operation is outside the authorized scope.'],
  'unverified.session': [
    '创建设置待核实，此会话暂停发送。可返回创建页保留接续草稿。',
    'Creation settings await verification. Sending is paused. The creation page retains your continuation draft.',
  ],
  'origin.source': ['来源', 'Source'],
  'origin.sender': ['发送者', 'Sender'],
  'origin.chat': ['聊天', 'Chat'],
  'move.up': ['上移', 'Move up'],
  'custom.labels': ['自定义来源字段', 'Customize source fields'],
  'resume.needed': [
    '此会话的历史可读。发送新消息前须由 Host 恢复运行时连接。',
    'History is available. The Host must resume the runtime connection to send a new message.',
  ],
  'resume.send': ['恢复连接并发送', 'Resume and send'],
  'change.model': ['在本会话切换模型', 'Change model in this chat'],
  'same.provider.model': ['同一提供方的模型', 'Model from this provider'],
  'apply.model': ['应用模型设置', 'Apply model settings'],
  'model.pending': ['模型设置结果待核对，目标模型', 'Verify the pending model change to'],
  'review.mcp': ['在 Host 中选择要禁用的服务或单项工具', 'Choose servers or individual tools to disable in Host'],
  'effort': ['推理强度', 'Reasoning effort'],
  'provider.default': ['提供方默认设置', 'Provider default'],
  'mcp.services': ['本会话的 MCP 服务', 'MCP servers in this chat'],
  'disable.configured': ['禁用创建时已配置的 MCP 服务', 'Disable MCP servers configured at creation'],
  'disable.named': ['禁用指定的服务', 'Disable named servers'],
  'server.names': [
    '已配置的服务 ID（逗号分隔，创建时核验）',
    'Configured server IDs (comma-separated, verified at creation)',
  ],
  'builtins.host': ['内置工具和执行审批沿用 Host 策略。', 'The Host controls built-in tools and execution approvals.'],
  'options.unavailable': ['提供方未提供所选会话设置。', 'The selected settings are unavailable.'],
  'invalid.names': ['请输入有效且不重复的服务 ID。', 'Enter valid, unique server IDs.'],
  'settings.unconfirmed': [
    '会话已创建，提供方未确认所选设置。请核对后再发送。',
    'The chat was created, but the provider could not confirm its settings. Review before sending.',
  ],
  'steer.received': [
    '最近一次引导已接收，尚未确认对应的历史条目。',
    'Last steering input accepted. Its history item has not been confirmed.',
  ],
  'steer.observed': ['最近一次引导已在历史记录中确认。', 'Last steering input confirmed in history.'],
  'state.active': ['活动中', 'Active'],
  'state.archived': ['已归档', 'Archived'],
  'state.deleted': ['已删除', 'Deleted'],
  'state.unknown': ['状态未知', 'Unknown'],
  'state.in.progress': ['进行中', 'In progress'],
  'state.completed': ['已完成', 'Completed'],
  'state.interrupted': ['已中断', 'Interrupted'],
  'state.failed': ['失败', 'Failed'],
  'unknown': [
    '操作未确认',
    'The operation could not be confirmed.',
  ],
  'create.pending': [
    '上次创建待核对',
    'Check the previous creation request first.',
  ],
  'wrong.model': [
    '目标模型未被 Host 确认',
    'The Host did not confirm the selected model.',
  ],
  'existing.draft': [
    '目标已包含草稿',
    'The destination already has a draft.',
  ],
  'sessions': [
    '会话',
    'Chats',
  ],
  'new.chat': [
    '新建对话',
    'New chat',
  ],
  'search': [
    '搜索会话',
    'Search chats',
  ],
  'find': [
    '查询',
    'Search',
  ],
  'more': [
    '更多会话',
    'More chats',
  ],
  'check.creation': [
    '创建结果待核对。请先查询会话列表。',
    'Creation is unconfirmed. Check the chat list before continuing.',
  ],
  'ack.creation': [
    '已核对，解除暂停',
    'I checked the list. Unlock creation',
  ],
  'model': [
    '提供方和模型',
    'Provider and model',
  ],
  'choose': [
    '请选择',
    'Choose a model',
  ],
  'directory': [
    '工作目录',
    'Working directory',
  ],
  'handoff': [
    '接续草稿（可编辑，创建后手动发送）',
    'Continuation draft (review and send after creation)',
  ],
  'create': [
    '创建会话',
    'Create chat',
  ],
  'defaults': [
    '推理强度和工具沿用提供方设置。此 Host 接口未提供会话级选择。',
    'The provider controls reasoning and tools. This Host interface offers no per-chat selection.',
  ],
  'no.connection': [
    '当前 Host 没有可用的会话连接。',
    'No chat connection is available on this Host.',
  ],
  'select.chat': [
    '选择会话以查看记录。',
    'Choose a chat to read its history.',
  ],
  'empty': [
    '当前目录中没有会话，可查询或新建对话。',
    'No chats found. Search again or create a chat.',
  ],
  'wrong.ref': [
    'Host 返回其他会话',
    'The Host returned a different chat.',
  ],
  'turn.ended': [
    '当前轮次已结束，请重新选择发送方式',
    'The turn ended. Choose how to send the message.',
  ],
  'queue.full': [
    '队列已满',
    'The queue is full.',
  ],
  'refresh': [
    '刷新记录',
    'Refresh history',
  ],
  'restore': [
    '恢复会话',
    'Restore chat',
  ],
  'continue.with': [
    '用其他模型接续',
    'Continue with another model',
  ],
  'source.order': [
    '来源显示',
    'Source labels',
  ],
  'source.first': [
    '来源 · 发送者 · 聊天',
    'Source · Sender · Chat',
  ],
  'sender.first': [
    '发送者 · 聊天 · 来源',
    'Sender · Chat · Source',
  ],
  'chat.first': [
    '聊天 · 来源 · 发送者',
    'Chat · Source · Sender',
  ],
  'hide.labels': [
    '隐藏标签',
    'Hide labels',
  ],
  'history': [
    '消息记录',
    'Messages',
  ],
  'user': [
    '用户',
    'User',
  ],
  'assistant': [
    '助手',
    'Assistant',
  ],
  'original': [
    '查看原文',
    'Show original',
  ],
  'uncertain': [
    '上次请求结果待核对，自动发送已暂停。',
    'The last request has an unknown outcome. Automatic sending is paused.',
  ],
  'matching.steer': [
    '已看到同文输入，Host 未提供逐条关联标识。',
    'Matching input is visible. The Host cannot identify which client sent it.',
  ],
  'accepted.steer': [
    'Host 已接收引导，尚未读回对应输入。',
    'The Host accepted the steering request. Its input has not been confirmed in history.',
  ],
  'accepted': [
    'Host 已接收，等待读回轮次。',
    'The Host accepted the request. Waiting for the turn to appear.',
  ],
  'review.input': [
    '核对发送内容',
    'Review submitted text',
  ],
  'ack.input': [
    '已核对记录，解除暂停',
    'I checked the history. Unlock sending',
  ],
  'action.pending': ['正在处理操作，请稍候。', 'Processing your action. Please wait.'],
  'draft.restored': ['已恢复草稿，可核对后发送或排队。', 'Draft restored. Review it before sending or queuing.'],
  'queue.paused': ['已暂停，核对后手动发送 ·', 'Paused. Review before sending manually ·'],
  'queued': [
    '待发送 ·',
    'Queued ·',
  ],
  'remove': [
    '移除',
    'Remove',
  ],
  'send.first': [
    '发送队首',
    'Send first queued message',
  ],
  'message': [
    '消息',
    'Message',
  ],
  'add.note': [
    '附加批注',
    'Attach a note',
  ],
  'note': [
    '批注',
    'Note',
  ],
  'enqueue': [
    '排到当前轮次后',
    'Queue after this turn',
  ],
  'send': [
    '发送',
    'Send',
  ],
  'steer': [
    '引导当前轮次',
    'Steer this turn',
  ],
  'changed': [
    '轮次已变化',
    'The active turn changed.',
  ],
  'stop': [
    '请求停止',
    'Request stop',
  ],
  'invalid.text': [
    '消息为空或超过长度限制',
    'The message is empty or exceeds the size limit.',
  ],
  'source.busy': [
    '原会话仍在运行或状态未知',
    'The source is still running or its status is unknown.',
  ],
  'handoff.long': [
    '接续内容超过上限，请先缩短草稿',
    'Shorten the draft before continuing.',
  ],
  'incompatible': [
    '草稿格式暂不兼容，已保留原数据',
    'This draft format is unsupported. The stored copy is intact.',
  ],
  'conflict': [
    '草稿已在另一窗口更改。请复制本窗口编辑内容后重新打开。',
    'Another window updated this draft. Copy your local edits before reopening.',
  ],
  'chat.changed': [
    '会话状态已变化，请刷新',
    'The chat changed. Refresh its history.',
  ],
  'outstanding': [
    '已有发送待核对',
    'A previous submission is awaiting confirmation.',
  ],
  'wrong.receipt': [
    '回执目标不匹配，需核对会话',
    'The receipt refers to a different target. Check the chat.',
  ],
  'receipt.conflict': [
    '发送回执发生冲突',
    'Conflicting delivery receipts require a history check.',
  ],
} as const
export type CopyKey = keyof typeof strings
export type Copy = (key: CopyKey) => string
export const messages = (language: 0 | 1) =>
  Object.fromEntries(Object.entries(strings).map(([k, v]) => [k, v[language]]))
export function diagnostic(error: unknown, t: Copy) {
  if (!(error instanceof Error)) return t('unknown')
  return Object.hasOwn(strings, error.message)
    ? t(error.message as CopyKey)
    : /^[a-z][a-z0-9.-]{0,63}$/u.test(error.message)
    ? t('unknown') + ' (' + error.message + ')'
    : t('unknown')
}

export function stateLabel(state: string, t: Copy) {
  const k = 'state.' + state.replace('-', '.')
  return Object.hasOwn(strings, k) ? t(k as CopyKey) : t('state.unknown')
}
