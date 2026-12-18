export const settingsStrings = {
  'settings.nav.group': ['界面', 'Interface'],
  'settings.page.title': ['对话界面', 'Conversations UI'],
  'settings.page.description': [
    '配置输入框状态栏默认状态、指标布局及对话界面偏好，修改实时生效。',
    'Configure default composer status bar behavior, indicator layout, and conversation interface preferences. Changes apply immediately.',
  ],
  'settings.dock.defaults.title': ['输入框状态栏默认状态', 'Composer dock defaults'],
  'settings.dock.defaults.description': [
    '控制打开对话时输入框上下方状态栏的默认展开或折叠状态；在对话中手动展开或折叠仍可随时切换。',
    'Choose whether the top and bottom composer status bars start collapsed when opening conversations. Manual expand/collapse inside chats continues to work.',
  ],
  'settings.dock.default.top.collapsed': ['默认折叠顶部状态栏', 'Collapse top status bar by default'],
  'settings.dock.default.top.collapsed.desc': [
    '开启后，输入框上方的速率、耗时与 Token 状态栏默认折叠为顶部细条。',
    'Start with the top rate, duration, and token bar collapsed into a slim top handle.',
  ],
  'settings.dock.default.bottom.collapsed': ['默认折叠底部状态栏', 'Collapse bottom status bar by default'],
  'settings.dock.default.bottom.collapsed.desc': [
    '开启后，输入框下方的工作区与运行时状态栏默认折叠为底部细条。',
    'Start with the bottom workspace and runtime bar collapsed into a slim bottom handle.',
  ],
  'settings.dock.items.title': ['状态栏展示项管理', 'Status dock items'],
  'settings.dock.items.description': [
    '控制内置指标与第三方扩展状态项的显示与隐藏，并指定其所在区域；更改会实时同步到对话页。',
    'Toggle built-in indicators and third-party extension items and choose which dock zone each item appears in. Updates sync live to open chats.',
  ],
  'settings.dock.items.reset': ['恢复默认布局', 'Reset default layout'],
  'settings.dock.items.empty': ['暂无已注册的状态栏展示项。', 'No composer status items are registered.'],
  'settings.dock.items.zone.label': ['所在区域', 'Dock zone'],
  'settings.dock.items.visible.label': ['显示状态项', 'Show item'],
  'settings.dock.items.extension.badge': ['扩展', 'Extension'],
  'settings.dock.zone.top.left': ['上左', 'Top left'],
  'settings.dock.zone.top.right': ['上右', 'Top right'],
  'settings.dock.zone.bottom.left': ['下左', 'Bottom left'],
  'settings.dock.zone.bottom.right': ['下右', 'Bottom right'],
  'settings.layout.title': ['对话界面偏好', 'Conversation layout & timeline'],
  'settings.layout.description': [
    '同步会话列表分组、折叠与对话时间线显示偏好。',
    'Sync sidebar grouping, collapse behavior, and turn timeline visibility preferences.',
  ],
  'settings.layout.group.mode': ['默认会话分组模式', 'Default conversation grouping'],
  'settings.layout.group.mode.desc': [
    '与对话页左侧列表的分组模式保持实时同步。',
    'Stays in sync with the grouping mode in the conversations sidebar.',
  ],
  'settings.layout.groups.collapsed': ['默认折叠会话分组', 'Collapse sidebar groups by default'],
  'settings.layout.groups.collapsed.desc': [
    '开启后，会话列表中的分组默认以折叠态展示。',
    'Keep conversation sidebar groups collapsed by default.',
  ],
  'settings.layout.list.collapsed': ['默认收起左侧会话列表', 'Collapse conversation list sidebar'],
  'settings.layout.list.collapsed.desc': [
    '在桌面端收起中间会话列表，为对话内容留出更宽空间。',
    'Collapse the middle conversation list column on desktop for a wider reading area.',
  ],
  'settings.layout.timeline.show': ['显示右侧对话时间线', 'Show right-side turn timeline'],
  'settings.layout.timeline.show.desc': [
    '在多轮对话右侧显示快速跳转时间线导轨。',
    'Display the quick-jump turn timeline rail alongside multi-turn conversations.',
  ],
  'settings.layout.right.dock.hide.btn': [
    '标签页显示「隐藏」图标按钮',
    'Show "Hide" icon button on right-dock tabs',
  ],
  'settings.layout.right.dock.hide.btn.desc': [
    '在支持保留原窗口的右侧标签页最右侧显示隐藏图标按钮，点击仅从侧边栏移出而不关闭真实浏览器窗口。',
    'Show a Hide icon button on the far right of detachable right-dock tabs to remove the tab from the sidebar without closing the real browser window.',
  ],
  'settings.workspace.default.clone.dir': ['默认自动 Clone 目录', 'Default auto-clone directory'],
  'settings.workspace.default.clone.dir.desc': [
    '将仅存在于远端的 Git 仓库切换到本地时，自动克隆到此目录下（例如 ~/Projects）。',
    'Base directory used when automatically cloning a remote-only Git repository to local (e.g. ~/Projects).',
  ],
  'settings.workspace.default.clone.dir.placeholder': ['~/Projects', '~/Projects'],
  'settings.layout.org.unavailable': [
    '当前环境未启用会话组织存储，分组与列表偏好暂不可修改。',
    'Organization document storage is unavailable in this environment; sidebar grouping preferences are read-only.',
  ],
  'settings.layered.locked.badge': ['平台已锁定', 'Locked by platform'],
  'settings.layered.reset.platform': ['恢复平台默认', 'Reset to platform default'],
  'settings.layered.reset.platform.tooltip': [
    '已保存个人偏好覆盖，点击恢复平台默认',
    'Personal overrides active — click to reset to platform default',
  ],
  'settings.layered.personal.hint': ['已保存个人偏好覆盖', 'Personal overrides active'],
} as const
