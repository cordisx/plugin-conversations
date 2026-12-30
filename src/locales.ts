import { attachmentStrings } from './locales-attachments.js'
import { channelTaskStrings } from './locales-channel-tasks.js'
import { codexCommentStrings } from './locales-codex-comments.js'
import { composerStatusStrings } from './locales-composer-status.js'
import { envelopeStrings } from './locales-envelope.js'
import { mcpAppStrings } from './locales-mcp-apps.js'
import { mentionStrings } from './locales-mentions.js'
import { meshStrings } from './locales-mesh.js'
import { modelPickerStrings } from './locales-model-picker.js'
import { multiSelectStrings } from './locales-multiselect.js'
import { organizationStrings } from './locales-organization.js'
import { queueStrings } from './locales-queue.js'
import { rightPaneStrings } from './locales-right-panes.js'
import { settingsStrings } from './locales-settings.js'
import { shareStrings } from './locales-share.js'
import { sidebarFilterStrings } from './locales-sidebar-filters.js'
import { skillStrings } from './locales-skills.js'
import { timestampStrings } from './locales-timestamp.js'
import { toolPresentationStrings } from './locales-tool-presentation.js'
import { traceTimingStrings } from './locales-trace-timing.js'
import { traceStrings } from './locales-trace.js'
import { workspaceStrings } from './locales-workspace.js'
import { workspacePickerStrings } from './locales-workspace-picker.js'

import { optimisticCreateStrings } from './optimistic-create-locales.js'
import { optimisticSendStrings } from './optimistic-send-locales.js'
import { workbenchStrings } from './workbench-locales.js'
const strings = {
  ...attachmentStrings,
  ...channelTaskStrings,
  ...codexCommentStrings,
  ...composerStatusStrings,
  ...envelopeStrings,
  ...mcpAppStrings,
  ...mentionStrings,
  ...meshStrings,
  ...modelPickerStrings,
  ...multiSelectStrings,
  ...queueStrings,
  ...rightPaneStrings,
  ...settingsStrings,
  ...shareStrings,
  ...sidebarFilterStrings,
  ...skillStrings,
  ...timestampStrings,
  ...toolPresentationStrings,
  ...traceStrings,
  ...traceTimingStrings,
  ...workspaceStrings,
  ...workspacePickerStrings,
  'card.remove.group': ['移出当前分组', 'Remove from current group'],
  'question.native': [
    '此会话有问题无法在这里回复，请在原生界面处理。',
    'Some questions in this chat require the native interface.',
  ],
  'annotation.heading': ['用户批注', 'User annotation'],
  'handoff.heading': [
    '前一会话的文本摘录（最多 12 条，每条最多 1000 字符）',
    'Excerpts from the previous chat (up to 12 messages, up to 1,000 characters each)',
  ],
  'tool.event': ['工具活动', 'Tool activity'],
  'reasoning.event': ['模型推理', 'Model reasoning'],
  'nontext.item': [
    '此条内容没有可展示的文本，可在原生会话中查看。',
    'This item has no projected text. Check the native chat for its contents.',
  ],
  'native.approvals': [
    '工具授权可在「模型服务 → 执行配置与审批」中处理。',
    'Review tool requests under Model services → Execution settings and approvals.',
  ],
  'agy.tools': [
    'AGY 的工具授权可在「模型服务 → 执行配置与审批」中处理。',
    'Review AGY tool requests under Model services → Execution settings and approvals.',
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
  'permission-denied': ['本次操作未获授权。', 'Permission was denied.'],
  'adapter-unavailable': [
    '当前运行时连接暂时不可用或正忙，请稍后重试。',
    'Runtime connection is temporarily busy or unavailable. Please try again.',
  ],
  'adapter-read-only': [
    '当前运行时连接暂不可执行此写入操作；历史记录可直接查看，如需继续对话可切换可用模型接续。',
    'This runtime connection cannot perform this write action right now; history remains readable, and you can select an available model to continue.',
  ],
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
  'turn.running.thinking': ['正在思考…', 'Thinking…'],
  'turn.running.continuing': ['正在继续处理…', 'Continuing…'],
  'state.completed': ['已完成', 'Completed'],
  'state.interrupted': ['已中断', 'Interrupted'],
  'continue.interrupted': ['继续', 'Continue'],
  'continue.interrupted.prompt': ['继续', 'Continue'],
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
    '历史加草稿超长，无法自动接续，草稿已保留',
    'History plus draft exceeds the limit. Cannot continue automatically; draft retained.',
  ],
  'target.unavailable': [
    '选择的服务或模型不可用，草稿已保留',
    'Selected provider or model is unavailable; draft retained.',
  ],
  'target.continuation-unavailable': [
    '当前 Host 暂不支持切换到所选目标后接续原会话，草稿已保留',
    'This Host does not support continuing the chat on the selected target; draft retained.',
  ],
  'continuation.effort-unsupported': [
    '当前接续接口无法确认所选推理强度会在目标会话生效，草稿已保留。',
    'Continuation cannot confirm the selected reasoning effort on the destination; draft retained.',
  ],
  'continuation.workspace-mismatch': [
    '源会话与目标运行时的工作目录或远端环境不一致，无法接续，草稿已保留。',
    'Source and destination working directories or remote environments do not match; draft retained.',
  ],
  'continuation.target-evidence-missing': [
    '当前 Host 缺少目标运行时与服务元数据，无法确认接续目标，草稿已保留。',
    'The Host lacks target runtime and service evidence to confirm continuation; draft retained.',
  ],
  'continuation.source-evidence-missing': [
    '当前源会话对应的运行时或服务已不可核验，无法安全接续，草稿已保留。',
    'The source chat runtime or service can no longer be verified; continuation cancelled and draft retained.',
  ],
  'continuation.disclosure-mismatch': [
    'Host 返回的接续披露与所选源会话、目标模型或运行时不匹配，已取消，草稿已保留。',
    'Host continuation disclosure did not match the selected source, target, or runtime; draft retained.',
  ],
  'continuation.history-scope-mismatch': [
    'Host 未授权所需的对话文本历史范围（用户与助手文本），已取消，草稿已保留。',
    'The Host did not authorize the required user and assistant text history scope; draft retained.',
  ],
  'continuation.invalid-result': [
    'Host 返回了无法核验的接续结果，自动发送已暂停，草稿已保留。',
    'The Host returned an unverifiable continuation result. Automatic sending is paused; draft retained.',
  ],
  'continuation.destination-mismatch': [
    '接续后的目标会话身份、模型或工作目录与预期不符，未发送消息，草稿已保留。',
    'The continued destination identity, model, or directory did not match expectations. Message not sent; draft retained.',
  ],
  'continuation.destination-draft-conflict': [
    '已接续到目标会话，但目标会话已有其他草稿，未覆盖任何草稿。请前往目标会话核对。',
    'Continued to the destination chat, which already has another draft. Neither draft was overwritten; review the destination chat.',
  ],
  'continuation.unknown': [
    '历史接续结果待核对，已暂停自动重试与发送，草稿已保留。',
    'Continuation outcome is unknown. Automatic retry and sending are paused; draft retained.',
  ],
  'continuation.unknown.denied': [
    '历史接续结果待核对（授权未完成或弹窗已关闭），草稿已保留；可先核对状态或点击「清除并继续发送」。',
    'Continuation outcome is unknown (confirmation was not completed). Draft retained; check status or clear and continue sending.',
  ],
  'continuation.reconcile.unknown': [
    'Host 仍返回待核对状态（未确认目标会话）；如已关闭接续弹窗，可点击「清除并继续发送」恢复发送。',
    'The Host still reports an unknown status; if you dismissed the dialog, choose "Clear and continue sending" to unlock sending.',
  ],
  'continuation.clear-and-continue': ['清除并继续发送', 'Clear and continue sending'],
  'continuation.settings-unconfirmed': [
    '已接续到目标会话，但提供方未确认所选推理强度。已暂停发送并保留草稿，请核对。',
    'Continued to the destination chat, but the provider did not confirm the selected reasoning effort. Sending is paused and your draft is retained.',
  ],
  'continuation.ready': [
    '已成功接续到目标会话，草稿已保留在目标会话，可前往核对并发送。',
    'Continued to the destination chat. Your draft is saved there for review before sending.',
  ],
  'continuation.send-failed': [
    '已成功接续到目标会话，但首条消息发送失败；草稿或发送回执已保留在目标会话。',
    'Continued to the destination chat, but sending the first message failed. Your draft or receipt is preserved there.',
  ],
  'continuation.rejected': [
    'Host 拒绝了本次历史接续，未创建目标会话，草稿已保留。',
    'The Host rejected the continuation without creating a destination; draft retained.',
  ],
  'continuation.reconcile': ['核对状态', 'Check status'],
  'continuation.open-destination': ['打开目标会话', 'Open destination chat'],
  'continuation.dismiss': ['关闭提示', 'Dismiss'],
  'continuation.history.to': ['已接续到目标会话', 'Continued to'],
  'continuation.history.from': ['接续自来源会话', 'Continued from'],
  'continuation.history.fork.to': ['已分支到新会话', 'Forked to'],
  'continuation.history.fork.from': ['分支自来源会话', 'Forked from'],
  'continuation.mode.fork': ['分支派生', 'Fork'],
  'continuation.scope.cross-runtime': ['跨运行时', 'Cross-runtime'],
  'continuation.scope.service': ['切换模型服务', 'Switched model service'],
  'continuation.scope.model': ['切换模型', 'Switched model'],
  'continuation.scope.general': ['已接续', 'Continued'],
  'continuation.history.open.destination': ['前往目标会话', 'Open destination chat'],
  'continuation.history.open.source': ['前往来源会话', 'Open source chat'],
  'continuation.history.dest.ref': ['目标标识', 'Destination'],
  'continuation.history.source.ref': ['来源标识', 'Source'],
  'continuation.history.peer.hidden': ['对端会话在当前授权范围中不可见', 'Linked session not visible in current scope'],
  'continuation.history.truncated': [
    '更早的接续记录已由 Host 省略，以下未包含完整接续历史。',
    'Older continuation records were omitted by the Host; history shown here is incomplete.',
  ],
  'continuation.history.categories': ['传递历史', 'Transferred history'],
  'continuation.history.time': ['时间', 'Time'],
  'continuation.category.user-text': ['用户文本', 'User text'],
  'continuation.category.assistant-text': ['助手文本', 'Assistant text'],
  'continuation.history.error.permission': [
    '缺少读取会话内容的权限，无法打开关联会话（接续记录已保留）。',
    'Missing permission to read chat content; cannot open the linked chat (continuation record preserved).',
  ],
  'continuation.history.error.navigation': [
    'Host 导航未能打开关联会话（接续记录已保留）。',
    'Host navigation could not open the linked chat (continuation record preserved).',
  ],
  'target.busy': [
    '运行中的对话暂不能切换目标，草稿已保留',
    'Cannot switch target while the chat is running; draft retained.',
  ],
  'handoff.incomplete': [
    '当前历史含无法转移的内容，草稿已保留',
    'Current history contains content that cannot be transferred; draft retained.',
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
  'back.sessions': ['返回会话列表', 'Back to chats'],
  'cancel': ['取消', 'Cancel'],
  'cancel.create': ['取消新建对话', 'Cancel new chat'],
  'search.placeholder': ['按标题或关键词筛选', 'Filter chats'],
  'search.clear': ['清空搜索', 'Clear search'],
  'list.empty.search': ['未找到匹配的会话。', 'No matching chats.'],
  'chat.loading': ['正在加载会话记录…', 'Loading chat history…'],
  'no.messages': ['暂无消息记录，可在下方发送消息。', 'No messages yet. Send a message below.'],
  'history.error.refresh': ['刷新核对', 'Refresh & check'],
  'history.error.dismiss': ['关闭', 'Dismiss'],
  'message.placeholder': ['输入消息…', 'Write a message…'],
  'note.placeholder': ['补充批注，将随消息一并发送', 'Add a note to send with your message'],
  'queue.heading': ['待发送队列', 'Queued'],
  'shortcut.submit': ['⌘/Ctrl + Enter 提交', '⌘/Ctrl + Enter'],
  'runtime.host': ['运行时', 'Runtime'],
  'all.hosts': ['全部运行时', 'All runtimes'],
  'provider': ['提供方', 'Provider'],
  'all.providers': ['全部提供方', 'All providers'],
  'attach.file': ['添加文件', 'Attach file'],
  'attach.unavailable': ['当前 Host 接口不支持文件附件', 'File attachments are unavailable on this Host'],
  'cwd.required': ['请输入绝对工作目录路径后再发送', 'Enter an absolute working directory before sending'],
  'workspace.local.badge': ['本地', 'Local'],
  'workspace.ssh.badge': ['SSH 远端', 'Paired SSH'],
  'workspace.ssh.directory': ['SSH 远程工作目录', 'Paired SSH working directory'],
  'workspace.ssh.invalid': [
    '当前配对远端目标未提供有效的 SSH 工作目录',
    'This paired remote target did not provide a valid SSH working directory',
  ],
  'workspace.ssh.disconnected.badge': ['SSH 已断开', 'SSH disconnected'],
  'workspace.ssh.disconnected': [
    '所选 SSH 远程工作目录已断开或不可达，请重新连接或切换工作目录',
    'The selected paired SSH workspace disconnected or is unreachable; reconnect it or choose another workspace',
  ],
  'workspace.choose': ['选择工作目录', 'Choose workspace'],
  'workspace.local.section': ['本地目录', 'Local directories'],
  'workspace.ssh.section': ['已配对 SSH 远端', 'Paired SSH remotes'],
  'workspace.local.empty': [
    '未在已有会话中找到本地目录，可在下方输入新的绝对路径。',
    'No local directories found in existing chats. Enter a new absolute path below.',
  ],
  'workspace.none': [
    '当前 Host 未提供可用的工作目录目标。',
    'No available workspace targets were provided by this Host.',
  ],
  'workspace.custom.input': ['输入新的本地绝对路径', 'Enter a new local absolute path'],
  'workspace.apply': ['使用', 'Use'],
  'create.send': ['创建并发送', 'Create and send'],
  'more.actions': ['更多操作', 'More actions'],
  'capability.missing': [
    '当前 Host 未授权创建会话或发送消息',
    'This Host lacks permission to create chats or send messages',
  ],
  'continue.new.chat': ['将在新对话中接续', 'Opens new continuation'],
  'model.change.unavailable': ['当前状态不可切换模型', 'Model change unavailable right now'],
  'switch.in.place': ['就地切换', 'Switch here'],
  'runtime.short': ['运行时', 'Runtime'],
  'runtime.unavailable': ['当前 Host 接口不支持选择运行时', 'Runtime selection is unavailable on this Host'],
  'effort.none': ['无', 'None'],
  'effort.minimal': ['极低', 'Minimal'],
  'effort.low': ['低', 'Low'],
  'effort.medium': ['中', 'Medium'],
  'effort.high': ['高', 'High'],
  'effort.xhigh': ['超高', 'Extra high'],
  'effort.max': ['最高', 'Max'],
  'effort.ultra': ['极致', 'Ultra'],
  'effort.read.only': [
    '当前会话不支持在线调整推理强度',
    'In-place reasoning effort changes are unavailable for this chat',
  ],
  'effort.continuation.unavailable': [
    '所选接续目标不支持配置推理强度',
    'Selected continuation target does not support configuring reasoning effort',
  ],
  'effort.none.advertised': [
    '所选模型未声明可配置的推理强度档位',
    'Selected model does not advertise configurable reasoning effort levels',
  ],
  'pending.target.continuation': [
    '下次发送将接续至',
    'Next send continues on',
  ],
  'pending.target.configure': [
    '下次发送将应用设置',
    'Next send applies settings',
  ],
  'pending.target.reset': [
    '恢复当前会话',
    'Reset to current chat',
  ],
  ...organizationStrings,
  'session.menu.label': ['会话操作菜单', 'Chat actions menu'],
  'session.menu.view.section': ['插件视图整理', 'View organization'],
  'session.menu.copy.section': ['链接与复制', 'Link & copy'],
  'session.menu.native.section': ['原生会话', 'Native session'],
  'session.open.new.tab': ['在新标签页打开', 'Open in new tab'],
  'session.rename.display': ['设置显示别名', 'Set display alias'],
  'session.rename.hint': [
    '仅保存在当前插件视图中的显示别名，不会修改原生会话名称。',
    'Saved as a display alias in this plugin view only; does not change the native session title.',
  ],
  'session.rename.placeholder': ['输入显示别名', 'Display alias'],
  'session.rename.reset': ['清除显示别名', 'Clear display alias'],
  'session.rename.native': ['重命名会话', 'Rename chat'],
  'session.rename.native.hint': [
    '将向原生运行时派发重命名操作，更改此会话的原生名称。',
    'Dispatches a native rename to the runtime to update this session title.',
  ],
  'session.rename.native.alias.note': [
    '原生重命名确认后将清除当前的插件显示别名，以展示最新原生标题。',
    'Confirming a native rename clears the plugin display alias so the updated native title is shown.',
  ],
  'session.rename.native.placeholder': ['输入会话名称', 'Session title'],
  'session.renamed.native': ['已重命名会话', 'Session renamed'],
  'rename.unconfirmed': [
    '原生运行时未确认新的会话名称，请核对后重试。',
    'The native runtime did not confirm the updated session title.',
  ],
  'session.action.cooldown': ['操作冷却中，请稍候再试。', 'Action is cooling down; please wait a moment.'],
  'session.fork': ['分叉会话', 'Fork chat'],
  'session.copy.link': ['复制会话链接', 'Copy deep link'],
  'session.copy.markdown': ['复制 Markdown', 'Copy Markdown'],
  'session.copy.cwd': ['复制工作目录', 'Copy working directory'],
  'session.copied.link': ['已复制会话链接', 'Copied deep link'],
  'session.copied.markdown': ['已复制 Markdown', 'Copied Markdown'],
  'session.copied.cwd': ['已复制工作目录', 'Copied working directory'],
  'session.link.unavailable': ['当前会话暂不可生成深度链接', 'Deep link is unavailable for this chat'],
  'clipboard.unavailable': ['当前环境无法写入剪贴板', 'Clipboard write is unavailable in this environment'],
  'session.delete': ['删除会话', 'Delete chat'],
  'session.delete.title': ['确认删除此会话？', 'Delete this chat?'],
  'session.delete.description': [
    '将向原生运行时派发永久删除操作，此操作不可撤销。',
    'This permanently deletes the session in its native runtime and cannot be undone.',
  ],
  'session.delete.confirm': ['确认删除', 'Delete permanently'],
  'fast.enable': ['开启 Fast 模式', 'Enable Fast mode'],
  'fast.disable': ['关闭 Fast 模式', 'Disable Fast mode'],
  'fast.enable.unknown': ['开启 Fast 模式（当前状态未知）', 'Enable Fast mode (current state unknown)'],
  'fast.pending': ['正在更新 Fast 模式…', 'Updating Fast mode…'],
  'fast.busy': ['运行中暂不可调整 Fast 模式', 'Fast mode cannot change while running'],
  'fast.switching.note': [
    '切换到所选模型后方可调整 Fast 模式',
    'Switch to the selected model before changing Fast mode',
  ],
  'fast.unconfirmed': [
    'Fast 模式已请求，但原生会话读回未确认新状态',
    'Fast mode was requested, but native session readback did not confirm the new state',
  ],
  'fast.failed': [
    'Fast 模式更新失败，当前保留原生读回状态',
    'Fast mode update failed; keeping native readback state',
  ],
  'fast.unavailable': ['当前模型或会话不支持 Fast 模式', 'Fast mode is unavailable for this model or chat'],
  'permission.menu': ['执行与审批权限', 'Execution and approval permissions'],
  'permission.host.default': ['沿用 Host 策略', 'Host policy'],
  'permission.unobserved.trigger': ['权限未观测', 'Permissions unobserved'],
  'permission.custom.full': ['自定义 · 完整访问', 'Custom · Full access'],
  'permission.mode.ask': ['请求批准', 'Ask for approval'],
  'permission.mode.ask.desc': [
    '在工作区范围内执行，需要时向你请求批准',
    'Runs in workspace scope and asks you when approval is needed',
  ],
  'permission.mode.approve': ['帮我批准', 'Approve for me'],
  'permission.mode.approve.desc': [
    '由已配置的自动审批/守护策略处理批准，非完全访问',
    'Uses configured auto-review or guardian approval; does not grant full access',
  ],
  'permission.mode.full': ['完全访问权限', 'Full access'],
  'permission.mode.full.desc': [
    '完整访问且不询问审批（高权限）',
    'Full execution access without approval prompts (elevated)',
  ],
  'permission.mode.custom': ['自定义', 'Custom'],
  'permission.mode.custom.desc': [
    '审批策略与执行范围独立组合，或使用命名配置',
    'Independent approval policy and execution scope, or a named profile',
  ],
  'permission.readonly.badge': ['只读', 'Read-only'],
  'permission.observed.badge': ['最近一次原生观察 · 只读', 'Last native observation · Read-only'],
  'permission.unobserved.badge': ['未观测 · 只读', 'Unobserved · Read-only'],
  'permission.axis.scope': ['执行范围', 'Execution scope'],
  'permission.axis.approval': ['审批策略', 'Approval policy'],
  'permission.axis.reviewer': ['审批方式', 'Approval reviewer'],
  'permission.axis.network': ['网络访问', 'Network access'],
  'permission.axis.profile': ['配置来源', 'Profile'],
  'permission.scope.read-only': ['只读', 'Read only'],
  'permission.scope.workspace-write': ['工作区可写', 'Workspace write'],
  'permission.scope.full-access': ['完整访问', 'Full access'],
  'permission.scope.custom': ['自定义', 'Custom'],
  'permission.approval.untrusted': ['不可信命令时询问', 'Ask on untrusted commands'],
  'permission.approval.on-request': ['需要时询问', 'Ask when needed'],
  'permission.approval.on-failure': ['失败时询问', 'Ask on failure'],
  'permission.approval.never': ['不询问', 'Never ask'],
  'permission.approval.custom': ['自定义', 'Custom'],
  'permission.reviewer.user': ['由你审批', 'User approval'],
  'permission.reviewer.auto-review': ['自动审查', 'Auto-review'],
  'permission.reviewer.guardian': ['Guardian 审批', 'Guardian'],
  'permission.network.allow': ['允许', 'Allowed'],
  'permission.network.deny': ['禁止', 'Denied'],
  'permission.profile.named': ['命名配置', 'Named profile'],
  'permission.profile.builtin': ['内置配置', 'Built-in profile'],
  'permission.profile.custom': ['自定义命名配置 (config.toml)', 'Custom profile (config.toml)'],
  'permission.recovery.ineligible': [
    '会话状态已变化，当前无法恢复读取权限设置；请核对会话状态。',
    'Session state changed; resuming to read permission settings is currently unavailable.',
  ],
  'permission.recovery.rejected': [
    '恢复会话并读取设置未获授权，已保留当前只读视图与草稿。',
    'Permission to resume the session and read settings was denied; keeping read-only view and draft.',
  ],
  'permission.recovery.unavailable': [
    '当前 Host 或会话不支持恢复读取权限设置，已保留当前视图与草稿。',
    'This Host or session does not support resuming to read permission settings; keeping current view and draft.',
  ],
  'permission.recovery.unconfirmed': [
    '已请求恢复会话，但尚未读回新的原生权限观察；当前仅保留历史视图，不会自动重试。',
    'Session resume was requested, but no fresh native permission observation was read back; keeping history view without automatic retry.',
  ],
  'permission.recovery.uncertain': [
    '恢复会话的结果尚不确定，已保留当前草稿且不会自动重试；请稍后刷新核对。',
    'The resume outcome is uncertain; draft preserved without automatic retry. Refresh later to verify.',
  ],
  'permission.recovery.failed': [
    '恢复会话并读取设置未完成，已保留当前视图与草稿。',
    'Could not finish resuming the session to read settings; keeping current view and draft.',
  ],
  'activity.compaction': ['上下文压缩', 'Context compaction'],
  'activity.error.event': ['错误事件', 'Error'],
  'activity.exit.code': ['退出码', 'exit'],
  'activity.status.declined': ['已拒绝', 'Declined'],
  'activity.tool-args': ['参数 / 命令', 'Arguments'],
  'activity.tool-output': ['输出 / 结果', 'Output'],
  'activity.tool-workdir': ['工作目录', 'Workdir'],
  'activity.unknown.event': ['未识别事件', 'Unrecognized event'],
  'activity.unknown.short': ['含未知事件', 'Unknown item'],
  'activity.unknown.note': [
    '此条目来自尚未支持的事件结构；已如实保留提示，可在原生客户端核对。',
    'This item comes from an unrecognized event structure and is preserved honestly; check the native client for full details.',
  ],
  'timeline.nav': ['会话历史时间线', 'Chat history timeline'],
  'timeline.title': ['时间线', 'Timeline'],
  'timeline.toggle': ['切换会话时间线', 'Toggle chat timeline'],
  'timeline.hide': ['隐藏时间线', 'Hide timeline'],
  'timeline.turn': ['轮次', 'Turn'],
  'timeline.older.available': [
    '上方还有更早的历史记录，向上滚动自动加载',
    'Older history above — scroll up to load more',
  ],
  'timeline.older.loading': ['正在加载更早的历史记录…', 'Loading older history…'],
  'timeline.turn.jump.hint': ['点击跳转并加载', 'Click to jump and load'],
  'timeline.turn.jumping': ['正在跳转到该轮次…', 'Jumping to turn…'],
  'history.loading.newer': ['正在加载更新的历史记录…', 'Loading newer history…'],
  'history.scroll.bottom': ['滚动到底部', 'Scroll to bottom'],
  'message.actions': ['消息操作', 'message actions'],
  'message.more': ['更多操作', 'More actions'],
  'message.copy': ['复制', 'Copy'],
  'message.copy.selection': ['复制选段', 'Copy selection'],
  'message.copied': ['已复制内容', 'Copied to clipboard'],
  'message.copy.code': ['复制代码', 'Copy code'],
  'message.expand': ['展开全部', 'Show more'],
  'message.collapse': ['收起', 'Show less'],
  'message.fullscreen': ['全屏查看', 'View fullscreen'],
  'message.fullscreen.close': ['关闭全屏', 'Close fullscreen'],
  'message.fullscreen.title.user': ['用户消息', 'User message'],
  'message.fullscreen.title.assistant': ['助手回复', 'Assistant reply'],
  'message.quote': ['引用', 'Quote'],
  'message.quote.selection': ['引用选段', 'Quote selection'],
  'message.comment': ['写批注', 'Comment'],
  'message.comment.selection': ['针对选段写批注', 'Comment on selection'],
  'message.comment.target': ['批注目标', 'Comment target'],
  'message.comment.clear': ['清除批注目标', 'Clear comment target'],
  'message.comment.session': ['会话', 'Chat'],
  'message.comment.message': ['消息', 'Message'],
  'message.comment.origin': ['来源（仅标识）', 'Origin (display only)'],
  'message.comment.excerpt': ['原文摘录', 'Excerpt'],
  'annotations.title': ['批注', 'Annotations'],
  'annotations.entry': ['查看与管理批注', 'View and manage annotations'],
  'annotations.add': ['添加批注', 'Add annotation'],
  'annotations.save': ['保存批注', 'Save annotation'],
  'annotations.edit': ['编辑', 'Edit'],
  'annotations.delete': ['删除', 'Delete'],
  'annotations.empty': ['暂无批注', 'No annotations'],
  'annotations.limit': ['批注内容超出 4000 字符上限，请精简后保存。', 'Annotations exceed the 4,000-character limit.'],
  'annotations.excerpt.limit': [
    '所选片段超出 800 字符上限，请缩小选区后再添加批注。',
    'Selected excerpt exceeds the 800-character limit. Narrow the selection before annotating.',
  ],
  'annotations.general': ['通用批注', 'General note'],
  'annotations.source.excerpt': ['来源选区', 'Source excerpt'],
  'provider.empty': ['暂无可用模型服务', 'No model services available'],
  'provider.search': ['搜索模型服务', 'Search model services'],
  'provider.search.empty': ['没有匹配的模型服务', 'No matching model services'],
  'model.empty': ['暂无可用模型', 'No models available'],
  'model.search': ['搜索模型', 'Search models'],
  'model.search.empty': ['没有匹配的模型', 'No matching models'],
  'message.edit.draft': ['编辑为草稿', 'Edit as draft'],
  'message.edit.draft.conflict.label': ['编辑为草稿选项', 'Edit as draft options'],
  'message.edit.draft.conflict.draft': [
    '输入框已有未发送草稿或批注。历史原消息不会被修改，请选择载入方式：',
    'The composer already has an unsent draft or note. Historical messages stay unchanged; choose how to load:',
  ],
  'message.edit.draft.conflict.files': [
    '输入框已有待发附件。为避免将附件误关联到这条历史消息，请选择保留附件追加或先移除附件：',
    'The composer has staged files. To avoid mis-attaching them to this message, append while keeping files or clear files first:',
  ],
  'message.edit.draft.append': ['追加到草稿', 'Append to draft'],
  'message.edit.draft.append.keep.files': ['追加（保留附件）', 'Append (keep files)'],
  'message.edit.draft.replace': ['替换正文（可撤销）', 'Replace text (undoable)'],
  'message.edit.draft.clear.files': ['移除附件并载入', 'Clear files & load'],
  'message.edit.draft.undo': ['撤销并恢复原草稿', 'Undo & restore draft'],
  'message.edit.draft.images.omitted': [
    '已载入消息原文至草稿；历史仅记录附带图片数量，原图片文件不会自动恢复。',
    'Loaded message text into draft; history records image count only and original image files are not restored.',
  ],
  'message.selection.actions': ['选中文本操作', 'Selected text actions'],
  'message.selection.label': ['已选片段', 'Selected'],
  'message.origin.provenance.only': [
    '仅展示消息来源元数据，不作为身份认证或授权依据。',
    'Displays message origin metadata only; never treated as authentication or authorization.',
  ],
  'message.images.one': ['1 张图片', '1 image'],
  'message.images.many': ['张图片', 'images'],
  'message.images.lightbox.close': ['关闭预览', 'Close preview'],
  'message.images.only.a11y': [
    '仅发送图片，历史仅显示数量，无原图或本地路径预览',
    'Image-only message; history shows image count only with no image preview or local path',
  ],
  'message.images.with.text.a11y': [
    '随消息附带的图片，历史仅显示数量，无原图或本地路径预览',
    'Images sent with this message; history shows image count only with no image preview or local path',
  ],
  'composer.recall.previous': ['取回上一条用户消息', 'Recall previous user message'],
  'composer.recall.restore': ['恢复原草稿', 'Restore original draft'],
  'attach.readonly': [
    '当前连接为只读模式，暂不可附加文件',
    'Connection is read-only; file attachments are unavailable',
  ],
  'attach.permission.missing': [
    '未获发送消息授权，暂不可附加文件',
    'Missing send permission; file attachments are unavailable',
  ],
  'attach.model.unsupported': [
    '当前模型未声明支持文件输入（turn-input-files/v1）',
    'Selected model does not advertise file input support (turn-input-files/v1)',
  ],
  'attach.hint.text.only': [
    'UTF-8 文本 · 最多 2 个，单文件 ≤ 128 KB',
    'UTF-8 text · up to 2 files, ≤ 128 KB each',
  ],
  'attach.hint.text.images': [
    'UTF-8 文本 / PNG / JPEG · 最多 2 个，合计 ≤ 192 KB',
    'UTF-8 text / PNG / JPEG · up to 2 files, ≤ 192 KB total',
  ],
  'attach.tray.label': ['待发送文件附件', 'Staged file attachments'],
  'attach.files.label': ['已选文件', 'Selected files'],
  'attach.files.count': ['附带文件数量', 'Attached file count'],
  'attach.remove': ['移除文件', 'Remove file'],
  'attach.memory.note': [
    '附件字节仅保留在当前会话页面内存，离开会话、刷新或卸载插件均可能丢失；不会写入 JSON 草稿文档。',
    'Attachment bytes stay in this chat view’s memory only and may be lost when leaving the chat, reloading, or unloading the plugin; never written to JSON draft documents.',
  ],
  'attach.uncertain': [
    '带附件消息的提交结果尚未确认，已暂停发送且不会自动重发；请先刷新并核对会话记录，再手动解除暂停。',
    'File submission outcome is unknown. Sending is paused without automatic retry; refresh and check history before unlocking.',
  ],
  'attach.uncertain.reloaded': [
    '上次带附件消息的提交结果仍待核实，已暂停发送。页面刷新后不会恢复内存中的文件字节；请先核对会话记录，解除暂停后如需附带文件请重新选择（不会隐蔽转为纯文本发送）。',
    'A previous file submission outcome is still unknown and sending is paused. Memory-only file bytes do not survive reload; verify history first, then reselect files if needed after unlocking (never sent silently as plain text).',
  ],
  'attach.accepted.pending': [
    'Host 已接收带附件消息，等待该轮次结果确认；已保留正文与附件，请勿重复发送。',
    'The Host accepted the message with files. Waiting for the turn outcome; draft and files are kept—do not resend.',
  ],
  'attach.turn.failed': [
    '该带附件轮次在服务端失败，已保留原正文与附件供核对和修改（不会自动重发）；核对后请手动解除暂停。',
    'This turn with files failed on the server. Original draft and files are kept for review without automatic retry; unlock manually after checking.',
  ],
  'attach.turn.failed.reloaded': [
    '该带附件轮次在服务端失败，已保留草稿供核对（不会自动重发）；页面刷新后未保留原内存附件字节，核对后请手动解除暂停并按需重新选择文件。',
    'This turn with files failed on the server. Draft is kept without automatic retry; memory-only file bytes did not survive reload—unlock after checking and reselect files if needed.',
  ],
  'attach.completed.reloaded': [
    '对应带附件轮次已完成，但页面刷新后缺少发送前内存快照；已保留当前草稿与待核对锁，请核对历史记录后手动解除暂停（不会自动重发）。',
    'The correlated turn with files completed, but the pre-send memory snapshot is unavailable after reload; draft and pending lock are kept—check history and unlock manually (no automatic retry).',
  ],
  'attach.steer.observed.running': [
    '已读回本次带附件引导，当前轮次仍在执行中；已保留正文、附件与待核对回执，等待轮次完成（不会自动重发）。',
    'This steering input with files has been read back in history, while the turn is still running; draft, files, and receipt are kept until completion (no automatic retry).',
  ],
  'attach.steer.pending': [
    'Host 已受理带附件引导，但尚未确认历史读回与模型结果；已保留正文、附件与待核对回执，不会自动重发。请核对记录后手动解除暂停。',
    'The Host accepted steering with files, but history readback and model outcome are unconfirmed; draft, files, and receipt are kept without automatic retry. Check history before unlocking.',
  ],
  'attach.steer.pending.reloaded': [
    'Host 已受理带附件引导，但尚未确认历史读回与模型结果；页面刷新后未保留原内存附件字节，已保留草稿与待核对回执（不会自动重发），请核对记录后手动解除暂停。',
    'The Host accepted steering with files, but history readback and model outcome are unconfirmed; memory-only file bytes did not survive reload. Draft and receipt are kept without automatic retry—check history before unlocking.',
  ],
  'attach.accepted.reconcile': [
    'Host 已接收带附件消息，但本地状态保存发生冲突；已保留待核实锁防止重复发送，请刷新记录核对。',
    'The Host accepted the message with files, but local state save conflicted. The pending lock stays active to prevent duplicate sends; refresh history to reconcile.',
  ],
  'attach.reselect.after.reload': [
    '已解除待核实暂停。原附件字节未随刷新保留；若要附带文件发送，请先重新选择文件，再发送下方草稿。',
    'Pending lock cleared. Original attachment bytes were not preserved across reload; reselect files before sending if you still want to attach them.',
  ],
  'attach.paste.blocked.note': [
    '粘贴的文件无法暂存，已保留原草稿并暂停发送；请先关闭此提示。',
    'Pasted file could not be staged. Original draft is preserved and sending is paused until you dismiss this notice.',
  ],
  'attach.paste.disabled': [
    '当前会话忙碌或等待确认，粘贴的文件未暂存，已保留原草稿并暂停发送。',
    'This chat is busy or awaiting confirmation. Pasted files were not staged; original draft is preserved.',
  ],
  'attach.paste.dismiss': ['知道了', 'Dismiss'],
  'attach.reject.name': [
    '文件名无效（需 1–128 字符，不含控制字符、/、\\，且不能为 . 或 ..）',
    'Invalid filename (1–128 chars, no control chars, / or \\, and not . or ..)',
  ],
  'attach.reject.empty': ['文件为空（需至少 1 字节）', 'File is empty (must be at least 1 byte)'],
  'attach.reject.size': ['单文件超过 128 KB 上限', 'File exceeds the 128 KB per-file limit'],
  'attach.reject.total': ['全部附件合计超过 192 KB 上限', 'Combined files exceed the 192 KB total limit'],
  'attach.reject.count': ['最多可同时附加 2 个文件', 'At most 2 files can be attached at once'],
  'attach.reject.type': [
    '仅支持 UTF-8 纯文本（text/plain）、PNG 或 JPEG 文件',
    'Only UTF-8 plain text (text/plain), PNG, or JPEG files are supported',
  ],
  'attach.reject.utf8': ['文本文件不是有效的 UTF-8 编码', 'Text file is not valid UTF-8'],
  'attach.reject.image': ['图片文件内容与 PNG/JPEG 格式不匹配', 'Image file contents do not match PNG or JPEG format'],
  'attach.reject.images.unsupported': [
    '当前连接仅提供文本文件传输，不能发送图片',
    'This connection provides text file transfer only and cannot send images',
  ],
  'attach.reject.read': ['无法读取所选文件内容', 'Could not read the selected file'],
  'attach.block.host': [
    '当前 Host 暂不支持附带文件发送；已保留文件与草稿，可移除文件后发送或切换至支持的 Host。',
    'This Host does not support sending with files; files and draft are kept so you can remove them or switch Hosts.',
  ],
  'attach.block.readonly': [
    '当前连接为只读模式，无法发送带附件消息；已保留文件与草稿。',
    'Connection is read-only and cannot send files; files and draft are kept.',
  ],
  'attach.block.permission': [
    '缺少发送消息授权，无法发送带附件消息；已保留文件与草稿。',
    'Missing send permission to submit files; files and draft are kept.',
  ],
  'attach.block.model': [
    '所选模型不支持文件输入（缺少 turn-input-files/v1）；已保留文件与草稿，可移除文件或切回支持的模型。',
    'Selected model does not support file inputs (missing turn-input-files/v1); files and draft are kept so you can remove them or switch models.',
  ],
  'attach.block.images': [
    '当前连接未提供图片传输，不能发送图片附件；已保留文件与草稿，可移除图片或切换提供图片传输的连接。',
    'This connection does not provide image transfer and cannot send image attachments; files and draft are kept so you can remove images or switch to a connection with image transfer.',
  ],
  'attach.block.running': [
    '当前轮次正在运行，当前连接不支持在运行中引导发送附件（也不支持带附件排队）；已保留文件与草稿，请等待完成或移除文件。',
    'A turn is currently running; this connection does not support steering with files (and queuing with files is unsupported). Files and draft are kept.',
  ],
  'attach.block.continuation': [
    '当前暂不能以附件继续；草稿和文件已保留。',
    'Cannot continue with attachments right now; draft and files are kept.',
  ],
  ...optimisticCreateStrings,
  ...optimisticSendStrings,
  ...workbenchStrings,
} as const
export type CopyKey = keyof typeof strings
export type CopyParams = Readonly<Record<string, string | number | boolean | null>>
export type Copy = (key: CopyKey, ...args: [params?: undefined] | [params: CopyParams]) => string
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
