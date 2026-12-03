import type { MobileNativeChatLabels } from "./MobileNativeChatSurface";
import type { NativeThemeId } from "./NativeAppThemes";
import { VALDI_SHELL_MESSAGES } from "./shell-catalog.generated";

export type NativeLocaleCode = "zh-CN" | "en-US" | "ms-MY" | "th-TH";

export interface NativeThemeMetaCopy {
  readonly label: string;
  readonly description: string;
}

export interface NativeAppCopy {
  readonly brandName: string;
  readonly sidebar: {
    readonly newTask: string;
    readonly inbox: string;
    readonly assistants: string;
    readonly assets: string;
    readonly usage: string;
    readonly plugins: string;
    readonly uiKit: string;
    readonly tasksHeading: string;
    readonly searchPlaceholder: string;
    readonly clearSearch: string;
    readonly filters: string;
    readonly scope: string;
    readonly recentScope: string;
    readonly privateScope: string;
    readonly serverFilterHeading: string;
    readonly allServers: string;
    readonly pinnedGroup: string;
    readonly recentGroup: string;
    readonly draftPrefix: string;
    readonly emptyThreads: string;
    readonly noServerConnected: string;
    readonly connectAction: string;
    readonly settings: string;
    readonly applications: string;
    readonly returnToChat: string;
    readonly dockLabel: string;
    readonly dockThreads: string;
    readonly dockApps: string;
    readonly dockUsage: string;
    readonly dockSettings: string;
    readonly settingsGroupGeneral: string;
    readonly settingsGroupSystem: string;
    readonly menuRename: string;
    readonly menuPin: string;
    readonly menuUnpin: string;
    readonly menuFork: string;
    readonly menuArchive: string;
    readonly menuDelete: string;
    readonly cancel: string;
    readonly save: string;
    readonly renameModalTitle: string;
    readonly renamePlaceholder: string;
    readonly deleteConfirmTitle: string;
    readonly deleteConfirmMessage: string;
    readonly deleteConfirmAction: string;
    readonly usageTitle: string;
    readonly usageReadySummary: string;
    readonly usageOfflineSummary: string;
    readonly usageProviderLabel: string;
    readonly usageRefresh: string;
    readonly usageViewAll: string;
    readonly usageSessionWindow: string;
    readonly usageWeeklyWindow: string;
    readonly usageContextLabel: string;
    readonly accountAnonymous: string;
    readonly accountConnected: string;
    readonly accountManageServer: string;
  };
  readonly welcome: {
    readonly title: string;
    readonly subtitle: string;
    readonly connectGroupTitle: string;
    readonly scanQrTitle: string;
    readonly connectServerTitle: string;
    readonly connectServerDetail: string;
    readonly exploreOfflineTitle: string;
    readonly exploreOfflineDetail: string;
    readonly sourceSettingsTitle: string;
    readonly sourceSettingsDetail: string;
    readonly openStyleLabBtn: string;
    readonly appearanceModeTitle: string;
    readonly light: string;
    readonly dark: string;
    readonly system: string;
  };
  readonly chat: {
    readonly draftTitle: string;
    readonly offlineSubtitle: string;
    readonly connectedSubtitle: string;
    readonly connectingSubtitle: string;
    readonly reconnectingSubtitle: string;
    readonly emptyHeading: string;
    readonly emptyOfflineDescription: string;
    readonly emptyConnectedDescription: string;
    readonly composerPlaceholder: string;
    readonly composerOfflinePlaceholder: string;
    readonly sendLabel: string;
    readonly stopLabel: string;
    readonly addAttachmentLabel: string;
    readonly attachFilesLabel: string;
    readonly mentionLabel: string;
    readonly permissionsLabel: string;
    readonly permissionAsk: string;
    readonly permissionAskDesc: string;
    readonly permissionAutoEdit: string;
    readonly permissionAutoEditDesc: string;
    readonly permissionFullAuto: string;
    readonly permissionFullAutoDesc: string;
    readonly offlineTurnReplyIntro: string;
    readonly offlineTurnReplyBody: string;
    readonly thinkingLabel: string;
    readonly activityHeaderWorking: string;
    readonly activityHeaderDone: string;
    readonly approveAction: string;
    readonly labels: MobileNativeChatLabels;
  };
  readonly modelPicker: {
    readonly reasoningLabel: string;
    readonly changeModelAria: string;
    readonly fastModeLabel: string;
    readonly resetEffortLabel: string;
    readonly machineSectionLabel: string;
    readonly agentSectionLabel: string;
    readonly searchLabel: string;
    readonly clearSearchLabel: string;
    readonly modelsHeading: string;
    readonly emptySearchText: string;
    readonly retryLabel: string;
    readonly configureLabel: string;
    readonly offlineNotice: string;
    readonly effortLow: string;
    readonly effortMedium: string;
    readonly effortHigh: string;
    readonly effortMax: string;
  };
  readonly search: {
    readonly placeholder: string;
    readonly clearLabel: string;
    readonly closeLabel: string;
    readonly sectionHeading: string;
    readonly scopeLabel: string;
    readonly emptyStatus: string;
    readonly matchCountSuffix: string;
  };
  readonly settings: {
    readonly navAppearance: string;
    readonly navChat: string;
    readonly navServers: string;
    readonly navMachines: string;
    readonly navPlugins: string;
    readonly navVoice: string;
    readonly navShortcuts: string;
    readonly navArchived: string;
    readonly navUsage: string;
    readonly navUiKit: string;
    readonly appearance: {
      readonly title: string;
      readonly subtitle: string;
      readonly interfaceGroupTitle: string;
      readonly interfaceGroupDescription: string;
      readonly languageTitle: string;
      readonly touchTitle: string;
      readonly touchDescription: string;
      readonly touchAuto: string;
      readonly touchOn: string;
      readonly touchOff: string;
      readonly mobileSourceTitle: string;
      readonly mobileSourceDescription: string;
      readonly mobileSourceAction: string;
      readonly modeTitle: string;
      readonly modeDescription: string;
      readonly modeLight: string;
      readonly modeDark: string;
      readonly modeSystem: string;
      readonly themeTitle: string;
      readonly themeDescription: string;
      readonly uiKitTitle: string;
      readonly uiKitDescription: string;
      readonly uiKitAction: string;
      readonly themes: Readonly<Record<NativeThemeId, NativeThemeMetaCopy>>;
    };
    readonly chat: {
      readonly badge: string;
      readonly title: string;
      readonly subtitle: string;
      readonly behaviorGroup: string;
      readonly followUpTitle: string;
      readonly followUpDescription: string;
      readonly rightPanelTitle: string;
      readonly rightPanelDescription: string;
      readonly composerEngineTitle: string;
      readonly composerEngineDescription: string;
      readonly timelineEngineTitle: string;
      readonly timelineEngineDescription: string;
      readonly engineWebLabel: string;
      readonly engineValdiLabel: string;
      readonly pureNativeTitle: string;
      readonly pureNativeDescription: string;
      readonly notificationsGroup: string;
      readonly notifyTitle: string;
      readonly notifyDescription: string;
      readonly testNotifyLabel: string;
      readonly testNotifyAction: string;
    };
    readonly server: {
      readonly badge: string;
      readonly title: string;
      readonly subtitle: string;
      readonly groupTitle: string;
      readonly addressLabel: string;
      readonly addressPlaceholder: string;
      readonly addressHint: string;
      readonly nameLabel: string;
      readonly namePlaceholder: string;
      readonly clearLabel: string;
      readonly privacyTitle: string;
      readonly privacyMessage: string;
      readonly connectLabel: string;
      readonly connectingLabel: string;
      readonly scanQrLabel: string;
      readonly connectedListTitle: string;
      readonly statusConnected: string;
      readonly statusConnecting: string;
      readonly statusDisconnected: string;
      readonly disconnectAction: string;
      readonly reconnectAction: string;
      readonly removeAction: string;
    };
    readonly machines: {
      readonly title: string;
      readonly connectServerLabel: string;
      readonly cloudGroupTitle: string;
      readonly emptyTitle: string;
      readonly openLabel: string;
      readonly updateLabel: string;
    };
    readonly shortcuts: {
      readonly title: string;
      readonly newChat: string;
      readonly search: string;
      readonly toggleSidebar: string;
      readonly openSettings: string;
      readonly sendTurn: string;
      readonly aliasNote: string;
    };
    readonly voice: {
      readonly title: string;
      readonly subtitle: string;
      readonly serviceGroup: string;
      readonly refreshLabel: string;
      readonly methodTitle: string;
      readonly methodDescription: string;
      readonly methodSystem: string;
      readonly methodWhisper: string;
      readonly modelTitle: string;
      readonly modelDescription: string;
      readonly hunyuanTitle: string;
      readonly hunyuanDescription: string;
      readonly hunyuanStatus: string;
      readonly durationTitle: string;
      readonly durationDescription: string;
      readonly durationValue: string;
    };
    readonly archived: {
      readonly title: string;
      readonly loadingText: string;
      readonly emptyText: string;
      readonly refreshLabel: string;
      readonly restoreLabel: string;
      readonly restoringLabel: string;
    };
    readonly plugins: {
      readonly badge: string;
      readonly title: string;
      readonly subtitle: string;
      readonly searchLabel: string;
      readonly searchPlaceholder: string;
      readonly clearLabel: string;
      readonly sourceFilterLabel: string;
      readonly sourceAll: string;
      readonly sourceBuiltin: string;
      readonly sourceInstalled: string;
      readonly listGroupTitle: string;
      readonly emptyTitle: string;
      readonly noMatchTitle: string;
      readonly backLabel: string;
      readonly detailGroupTitle: string;
      readonly statusRowTitle: string;
      readonly intentRowTitle: string;
      readonly capabilitiesRowTitle: string;
      readonly sourceUrlRowTitle: string;
      readonly updateFailedTitle: string;
      readonly updateFailedDetail: string;
      readonly enableLabel: string;
      readonly disableLabel: string;
      readonly reloadLabel: string;
      readonly removeLabel: string;
      readonly builtinManagedTitle: string;
      readonly builtinManagedMessage: string;
      readonly installGroupTitle: string;
      readonly installUrlLabel: string;
      readonly installUrlPlaceholder: string;
      readonly installActionLabel: string;
      readonly confirmRemoveTitle: string;
      readonly confirmRemoveMessage: string;
      readonly activeStatus: string;
      readonly disabledStatus: string;
    };
    readonly apps: {
      readonly inboxTitle: string;
      readonly inboxGroups: string;
      readonly inboxWork: string;
      readonly inboxMembers: string;
      readonly inboxEmpty: string;
      readonly assistantsTitle: string;
      readonly assistantsSubtitle: string;
      readonly assistantsMine: string;
      readonly assistantsAvailable: string;
      readonly assistantsCreate: string;
      readonly assistantsEmpty: string;
      readonly assistantsChat: string;
      readonly assistantsMemory: string;
      readonly assistantsHire: string;
      readonly assetsTitle: string;
      readonly assetsSubtitle: string;
      readonly assetsLibraries: string;
      readonly assetsEnvironments: string;
      readonly assetsConnections: string;
      readonly assetsPlatform: string;
      readonly assetsLocalTitle: string;
      readonly assetsLocalDesc: string;
      readonly assetsEmpty: string;
      readonly usageTitle: string;
      readonly usageSubtitle: string;
      readonly usageQuotaGroup: string;
      readonly usageQuotaDesc: string;
      readonly usageConvGroup: string;
      readonly usageConvFallback: string;
    };
  };
  readonly rightPanel: {
    readonly openLabel: string;
    readonly closeLabel: string;
    readonly maximizeLabel: string;
    readonly restoreLabel: string;
    readonly newTabLabel: string;
    readonly emptyHint: string;
    readonly noActionsText: string;
    readonly unavailableTitle: string;
    readonly unavailableHint: string;
    readonly changesTabTitle: string;
    readonly planTabTitle: string;
    readonly planEmptyHint: string;
  };
  readonly diffReview: {
    readonly title: string;
    readonly readOnlyLabel: string;
    readonly allFilesLabel: string;
    readonly filesNavLabel: string;
    readonly loadingLabel: string;
    readonly unavailableLabel: string;
    readonly retryLabel: string;
    readonly closeLabel: string;
  };
  readonly draftStarters: {
    readonly workspaceDefaultLabel: string;
    readonly reviewCodeLabel: string;
    readonly reviewCodePrompt: string;
    readonly writeTestsLabel: string;
    readonly writeTestsPrompt: string;
    readonly planFeatureLabel: string;
    readonly planFeaturePrompt: string;
  };
  readonly modals: {
    readonly assistantEditorTitle: string;
    readonly assistantPrivacyHint: string;
    readonly assistantNameLabel: string;
    readonly assistantDutiesLabel: string;
    readonly assistantEnvLabel: string;
    readonly assistantEnvHint: string;
    readonly assistantMemoryTitle: string;
    readonly assistantFactsTab: string;
    readonly assistantDocsTab: string;
    readonly assistantKindAll: string;
    readonly assistantMemoryEmpty: string;
    readonly assetsBackLabel: string;
    readonly assetsBasicInfo: string;
    readonly assetsEnvHeading: string;
    readonly assetsConnHeading: string;
    readonly assetsApiKeyLabel: string;
    readonly assetsApiUrlLabel: string;
  };
}

export const LANGUAGE_MENU_OPTIONS = [
  { id: "zh-CN", title: "简体中文" },
  { id: "en-US", title: "English" },
  { id: "ms-MY", title: "Bahasa Melayu" },
  { id: "th-TH", title: "ไทย" },
] as const;

const ZH_CN_COPY: NativeAppCopy = {
  brandName: "OpenCraft",
  sidebar: {
    newTask: "新建会话",
    inbox: "收件箱",
    assistants: "智能体",
    assets: "资产库",
    usage: "用量与限额",
    plugins: "扩展插件",
    uiKit: "原生组件库",
    tasksHeading: "会话",
    searchPlaceholder: "搜索会话…",
    clearSearch: "清空搜索",
    filters: "筛选",
    scope: "范围",
    recentScope: "最近",
    privateScope: "收藏",
    serverFilterHeading: "服务器",
    allServers: "全部服务器",
    pinnedGroup: "已置顶",
    recentGroup: "最近会话",
    draftPrefix: "新草稿",
    emptyThreads: "暂无会话，点击上方新建会话开始体验",
    noServerConnected: "当前处于离线原生模式，可随时连接 OpenCraft 服务器",
    connectAction: "连接服务器",
    settings: "设置",
    applications: "应用",
    returnToChat: "返回会话",
    dockLabel: "工作台导航",
    dockThreads: "会话",
    dockApps: "应用",
    dockUsage: "用量",
    dockSettings: "设置",
    settingsGroupGeneral: "偏好设置",
    settingsGroupSystem: "连接与扩展",
    menuRename: "重命名",
    menuPin: "置顶会话",
    menuUnpin: "取消置顶",
    menuFork: "创建分支会话",
    menuArchive: "归档会话",
    menuDelete: "删除会话",
    cancel: "取消",
    save: "保存",
    renameModalTitle: "重命名会话",
    renamePlaceholder: "输入会话标题",
    deleteConfirmTitle: "删除此会话？",
    deleteConfirmMessage: "删除后将无法在列表中恢复该会话。",
    deleteConfirmAction: "删除",
    usageTitle: "智能体限额",
    usageReadySummary: "实时配额正常",
    usageOfflineSummary: "连接服务器后同步配额",
    usageProviderLabel: "服务提供方",
    usageRefresh: "刷新",
    usageViewAll: "查看完整账本",
    usageSessionWindow: "5 小时窗口",
    usageWeeklyWindow: "7 天窗口",
    usageContextLabel: "当前会话上下文",
    accountAnonymous: "本机原生工作台",
    accountConnected: "已连接服务器",
    accountManageServer: "管理服务器连接",
  },
  welcome: {
    title: "欢迎使用 OpenCraft 原生工作台",
    subtitle: "零 WebView 纯原生渲染引擎。连接你的 OpenCraft 服务器，或直接离线体验 120fps 原生对话与控件。",
    connectGroupTitle: "开始使用",
    scanQrTitle: "扫码配对服务器",
    connectServerTitle: "输入服务器地址连接",
    connectServerDetail: "WebSocket",
    exploreOfflineTitle: "先离线体验原生会话",
    exploreOfflineDetail: "120fps",
    sourceSettingsTitle: "工作台来源",
    sourceSettingsDetail: "",
    openStyleLabBtn: "浏览 Valdi 原生组件实验室",
    appearanceModeTitle: "外观模式",
    light: "浅色",
    dark: "深色",
    system: "跟随系统",
  },
  chat: {
    draftTitle: "新会话",
    offlineSubtitle: "离线预览 · 纯原生渲染",
    connectedSubtitle: "已连接",
    connectingSubtitle: "正在连接…",
    reconnectingSubtitle: "正在重连…",
    emptyHeading: "今天想构建或探索什么？",
    emptyOfflineDescription:
      "当前为离线原生草稿模式。你可以直接发送消息预览原生时间线渲染，也可以点击左下角切换模型与推理强度。",
    emptyConnectedDescription: "直接输入指令、输入 @ 引用上下文或输入 / 选择技能命令。",
    composerPlaceholder: "输入任务、问题，或输入 @ 与 / 调用上下文…",
    composerOfflinePlaceholder: "输入任意内容体验 120fps 原生对话，或连接服务器执行真实任务…",
    sendLabel: "发送",
    stopLabel: "停止",
    addAttachmentLabel: "添加上下文",
    attachFilesLabel: "连接服务器后可上传附件",
    mentionLabel: "提及",
    permissionsLabel: "执行权限",
    permissionAsk: "每次询问",
    permissionAskDesc: "执行终端命令或修改文件前请求批准",
    permissionAutoEdit: "自动改文件",
    permissionAutoEditDesc: "允许文件编辑，命令执行仍需批准",
    permissionFullAuto: "全自动沙盒",
    permissionFullAutoDesc: "在受信沙盒中自动执行命令与修改",
    offlineTurnReplyIntro: "当前处于 **OpenCraft 纯原生离线草稿模式**（零 `WKWebView`）。",
    offlineTurnReplyBody:
      "你的消息已通过 `SCValdiRuntime` 原生排版引擎渲染。前往 **设置 → 服务器连接** 配对你的 OpenCraft AppServer 后，即可流式执行真实 Agent 任务、工具调用与代码变更审查。",
    thinkingLabel: "正在思考…",
    activityHeaderWorking: "正在执行工具调用",
    activityHeaderDone: "已完成工具步骤",
    approveAction: "批准执行",
    labels: {
      sidebarButton: "切换侧边栏",
      newChatButton: "新建会话",
      searchButton: "搜索会话",
      rightPanelButton: "工作台设置",
      loadOlder: "加载更早消息",
      loadingOlder: "正在加载…",
      backToLatest: "回到底部",
      copyCode: "复制代码",
      copied: "已复制",
      copyCommand: "复制命令",
      copyOutput: "复制输出",
      copyResponse: "复制回复",
      copyMessage: "复制消息",
      forkTurn: "从此轮分支",
      retryTurn: "重试本轮",
      hooksLabel: "钩子",
      hooksSummary: "执行统计",
      reviewDiff: "查看变更",
      showMoreFiles: "展开更多文件",
      showFewerFiles: "收起文件",
      writingPlan: "正在制定计划…",
      copyPlan: "复制计划",
      expandPlan: "展开计划",
      collapsePlan: "收起计划",
      denyApproval: "拒绝",
      otherOptionPlaceholder: "补充其他说明…",
      sendAnswer: "提交回答",
      closePreview: "关闭预览",
      openOriginal: "打开原图",
      cancelAction: "取消",
      quoteReply: "引用回复",
    },
  },
  modelPicker: {
    reasoningLabel: "推理强度",
    changeModelAria: "切换模型",
    fastModeLabel: "极速模式",
    resetEffortLabel: "恢复默认",
    machineSectionLabel: "执行主机",
    agentSectionLabel: "执行引擎",
    searchLabel: "搜索模型…",
    clearSearchLabel: "清空",
    modelsHeading: "可用模型",
    emptySearchText: "没有匹配的模型",
    retryLabel: "刷新模型列表",
    configureLabel: "配置服务器连接",
    offlineNotice: "当前显示内置预设模型；连接服务器后将自动拉取实时可用模型列表。",
    effortLow: "轻量",
    effortMedium: "标准",
    effortHigh: "深入",
    effortMax: "极致",
  },
  search: {
    placeholder: "搜索全部会话标题与摘要…",
    clearLabel: "清空",
    closeLabel: "关闭",
    sectionHeading: "会话结果",
    scopeLabel: "本机与已连接服务器",
    emptyStatus: "没有找到匹配的会话",
    matchCountSuffix: "个会话",
  },
  settings: {
    navAppearance: "外观与触控密度",
    navChat: "对话与通知",
    navServers: "服务器连接",
    navMachines: "执行主机",
    navPlugins: "扩展插件",
    navVoice: "语音输入",
    navShortcuts: "键盘快捷键",
    navArchived: "已归档会话",
    navUsage: "用量与限额",
    navUiKit: "原生组件实验室",
    appearance: {
      title: "外观",
      subtitle: "定制 OpenCraft 原生界面的语言、触控交互密度、深浅色与材质主题。",
      interfaceGroupTitle: "界面与交互密度",
      interfaceGroupDescription: "容器级环境属性会自动级联至所有基础控件与对话面板。",
      languageTitle: "界面语言",
      touchTitle: "触控友好密度",
      touchDescription: "自动识别 iPad 与触控屏；关闭后切换为 32pt 桌面紧凑密度以便搭配妙控键盘使用。",
      touchAuto: "自动",
      touchOn: "开启",
      touchOff: "紧凑",
      mobileSourceTitle: "工作台来源",
      mobileSourceDescription: "切换内置纯原生工作台或连接外部自托管 Web 地址。",
      mobileSourceAction: "配置来源",
      modeTitle: "色彩模式",
      modeDescription: "选择浅色、深色或跟随 iPadOS / iOS 系统外观。",
      modeLight: "浅色",
      modeDark: "深色",
      modeSystem: "系统",
      themeTitle: "主题调色板",
      themeDescription: "切换原生工作台的表面层次、侧边栏色调与强调色。",
      uiKitTitle: "Valdi 原生组件实验室",
      uiKitDescription: "实时检阅所有 L0 基础控件在双密度与深浅色下的物理回弹表现。",
      uiKitAction: "打开实验室",
      themes: {
        porcelain: { label: "白瓷 Porcelain", description: "温润白瓷光晕与半透毛玻璃侧边栏" },
        see: { label: "观海 See", description: "晴空渐入暖光的通透磨砂渐变表面" },
        longing: { label: "远空 Longing", description: "澄澈蓝调玻璃渐变与柔和景深过渡" },
        frost: { label: "凝霜 Frost", description: "冷调冰蓝雾面玻璃与高对比阅读层" },
        lavender: { label: "薰衣草 Lavender", description: "克制优雅的淡紫渐变空间与柔和控件" },
        neutral: { label: "中性 Neutral", description: "清爽明快的标准中性渐变工作台" },
        mist: { label: "雾白 Mist", description: "贴合统一的静谧灰白低反差画布" },
        canvas: { label: "画布 Canvas", description: "安静纯粹的无干扰阅读与创作画布" },
        graphite: { label: "石墨 Graphite", description: "沉稳灰阶分层与利落高对比控制表面" },
      },
    },
    chat: {
      badge: "原生对话",
      title: "对话与通知",
      subtitle: "管理消息追问行为、布局偏好与系统本地通知。",
      behaviorGroup: "对话行为",
      followUpTitle: "运行中立即发送追问",
      followUpDescription: "开启后在智能体输出期间可直接插队发送补充指令；关闭则加入待发队列。",
      rightPanelTitle: "宽屏保留常驻侧边导航",
      rightPanelDescription: "在 iPad 横屏等宽视口下保持左侧会话与导航分栏常驻。",
      composerEngineTitle: "输入框渲染引擎",
      composerEngineDescription:
        "切换 Web ProseMirror 编辑器与 Valdi 原生输入框；选择 Web 将进入混合工作台以便对比切换。",
      timelineEngineTitle: "消息时间线引擎",
      timelineEngineDescription: "切换普通 Web DOM 对话流与 Valdi 原子化消息卡片；选择 Web 将进入混合工作台。",
      engineWebLabel: "Web",
      engineValdiLabel: "Valdi",
      pureNativeTitle: "120fps 纯原生零 WebView 壳层",
      pureNativeDescription:
        "开启时整机由 SCValdiRuntime 原生渲染；关闭后进入混合工作台，可自由混搭 Web 与 Valdi 对话流和输入框。",
      notificationsGroup: "原生通知",
      notifyTitle: "后台任务完成通知",
      notifyDescription: "当会话轮次完成或需要人工审批时发送 iOS / iPadOS 原生通知。",
      testNotifyLabel: "验证当前设备的系统通知横幅与声音",
      testNotifyAction: "发送测试通知",
    },
    server: {
      badge: "AppServer",
      title: "服务器连接",
      subtitle: "通过原生 URLSessionWebSocketTask 直连你的 OpenCraft AppServer，无需经过任何浏览器容器。",
      groupTitle: "新增或更新服务器",
      addressLabel: "服务器地址",
      addressPlaceholder: "wss://craft.example.com 或 ws://127.0.0.1:4200",
      addressHint: "正式环境使用 wss:// 加密连接；本机或模拟器调试支持 ws://127.0.0.1。",
      nameLabel: "显示名称",
      namePlaceholder: "例如：Mac Studio 开发机",
      clearLabel: "清空",
      privacyTitle: "端到端原生直连",
      privacyMessage: "连接凭据与地址仅保存在当前设备的安全存储中，WebSocket 数据帧由原生网络栈直接收发。",
      connectLabel: "保存并连接",
      connectingLabel: "正在握手…",
      scanQrLabel: "扫描配对二维码",
      connectedListTitle: "已保存的服务器",
      statusConnected: "在线",
      statusConnecting: "连接中",
      statusDisconnected: "未连接",
      disconnectAction: "断开",
      reconnectAction: "重连",
      removeAction: "移除",
    },
    machines: {
      title: "执行主机",
      connectServerLabel: "添加服务器主机",
      cloudGroupTitle: "已配置的 AppServer 主机",
      emptyTitle: "尚未连接远程执行主机",
      openLabel: "进入会话",
      updateLabel: "重连",
    },
    shortcuts: {
      title: "键盘快捷键",
      newChat: "新建会话",
      search: "全局搜索会话",
      toggleSidebar: "展开 / 收起侧边栏",
      openSettings: "打开设置",
      sendTurn: "发送消息",
      aliasNote: "连接 iPad 妙控键盘或外接蓝牙键盘时可直接使用上述全局快捷键。",
    },
    voice: {
      title: "语音输入",
      subtitle: "配置在编辑器中口述指令时的识别方式。",
      serviceGroup: "识别引擎",
      refreshLabel: "刷新状态",
      methodTitle: "语音转写方式",
      methodDescription: "优先使用 iOS / iPadOS 键盘原生听写，或转发至已连接服务器的语音服务。",
      methodSystem: "iPadOS 系统原生听写",
      methodWhisper: "服务器远端语音转写",
      modelTitle: "远端识别模型",
      modelDescription: "连接包含语音插件的服务器后可选择云端模型。",
      hunyuanTitle: "服务就绪状态",
      hunyuanDescription: "系统键盘麦克风可随时直接口述输入。",
      hunyuanStatus: "系统原生听写已就绪",
      durationTitle: "单次录音上限",
      durationDescription: "防止长时间静音占用音频通道。",
      durationValue: "5 分钟",
    },
    archived: {
      title: "已归档会话",
      loadingText: "正在读取归档列表…",
      emptyText: "暂无已归档会话",
      refreshLabel: "刷新",
      restoreLabel: "恢复至列表",
      restoringLabel: "正在恢复…",
    },
    plugins: {
      badge: "Extensions",
      title: "扩展插件",
      subtitle: "查看核心内置模块与已连接服务器提供的扩展能力。",
      searchLabel: "搜索插件",
      searchPlaceholder: "按名称或能力筛选插件…",
      clearLabel: "清空",
      sourceFilterLabel: "来源筛选",
      sourceAll: "全部",
      sourceBuiltin: "内置",
      sourceInstalled: "服务器",
      listGroupTitle: "扩展目录",
      emptyTitle: "暂无扩展插件",
      noMatchTitle: "没有匹配的插件",
      backLabel: "返回列表",
      detailGroupTitle: "插件详情",
      statusRowTitle: "运行状态",
      intentRowTitle: "类型",
      capabilitiesRowTitle: "提供能力",
      sourceUrlRowTitle: "来源标识",
      updateFailedTitle: "状态异常",
      updateFailedDetail: "请检查服务器连接状态",
      enableLabel: "启用",
      disableLabel: "停用",
      reloadLabel: "重新加载",
      removeLabel: "移除",
      builtinManagedTitle: "核心内置扩展",
      builtinManagedMessage: "此模块随 OpenCraft 原生客户端一同分发并自动维护。",
      installGroupTitle: "安装服务器扩展",
      installUrlLabel: "扩展包地址",
      installUrlPlaceholder: "https://example.com/plugin.tgz",
      installActionLabel: "安装",
      confirmRemoveTitle: "移除插件？",
      confirmRemoveMessage: "移除后可随时重新安装。",
      activeStatus: "已启用",
      disabledStatus: "已停用",
    },
    apps: {
      inboxTitle: "协作收件箱",
      inboxGroups: "群组",
      inboxWork: "待办事项",
      inboxMembers: "成员",
      inboxEmpty: "连接开启协作插件的 OpenCraft 服务器后，群组讨论与任务动态会在此实时呈现。",
      assistantsTitle: "智能体名录",
      assistantsSubtitle: "管理常驻智能体职责、记忆与专属私聊会话。",
      assistantsMine: "当前可用智能体",
      assistantsAvailable: "推荐智能体模板",
      assistantsCreate: "新建会话",
      assistantsEmpty: "连接服务器后将同步你名下的常驻智能体。",
      assistantsChat: "发起对话",
      assistantsMemory: "查看设置",
      assistantsHire: "立即启用",
      assetsTitle: "工作台资产",
      assetsSubtitle: "统一查看技能库、沙盒运行环境与代码仓库连接。",
      assetsLibraries: "技能库",
      assetsEnvironments: "执行环境",
      assetsConnections: "外部连接",
      assetsPlatform: "原生与主机环境",
      assetsLocalTitle: "iPadOS 纯原生客户端",
      assetsLocalDesc: "SCValdiRuntime 原生 UIKit 视图树 · 零 WKWebView 内存开销",
      assetsEmpty: "连接服务器后可同步团队共享技能库与凭据连接。",
      usageTitle: "Token 用量与配额",
      usageSubtitle: "监控实时窗口速率限制与当前会话的上下文消耗。",
      usageQuotaGroup: "速率窗口",
      usageQuotaDesc: "数据来自已连接服务器的实时账户限额读取接口。",
      usageConvGroup: "当前活跃会话统计",
      usageConvFallback: "发送对话轮次后将在此展示上下文窗口占用。",
    },
  },
  rightPanel: {
    openLabel: "打开右侧面板",
    closeLabel: "关闭右侧面板",
    maximizeLabel: "最大化面板",
    restoreLabel: "还原面板",
    newTabLabel: "新建标签页",
    emptyHint: "选择一个工具面板查看本会话的文件变更与任务计划",
    noActionsText: "当前连接暂无可用预览。",
    unavailableTitle: "预览面板暂不可用",
    unavailableHint: "连接服务器或产生变更后可在此查看详情。",
    changesTabTitle: "文件变更",
    planTabTitle: "执行计划",
    planEmptyHint: "当前会话尚未生成结构化计划步骤。",
  },
  diffReview: {
    title: "审阅文件变更",
    readOnlyLabel: "只读变更审阅",
    allFilesLabel: "全部文件",
    filesNavLabel: "变更文件列表",
    loadingLabel: "正在加载变更详情…",
    unavailableLabel: "当前会话轮次暂无可展示的文件变更。",
    retryLabel: "重新加载",
    closeLabel: "关闭",
  },
  draftStarters: {
    workspaceDefaultLabel: "选择项目目录",
    reviewCodeLabel: "审阅近期变更",
    reviewCodePrompt: "请审阅当前工作区的最近代码修改并指出潜在风险。",
    writeTestsLabel: "补齐回归测试",
    writeTestsPrompt: "请为最近修改的核心模块补齐边界条件与回归测试。",
    planFeatureLabel: "拆解架构方案",
    planFeaturePrompt: "请先梳理相关模块边界并给出分步实施方案。",
  },
  modals: {
    assistantEditorTitle: "配置常驻智能体",
    assistantPrivacyHint: "职责说明与首选执行环境仅作用于当前工作台智能体。",
    assistantNameLabel: "显示名称",
    assistantDutiesLabel: "职责与工作准则",
    assistantEnvLabel: "默认执行环境",
    assistantEnvHint: "智能体在后台响应消息或任务时使用的沙盒主机。",
    assistantMemoryTitle: "智能体长期记忆",
    assistantFactsTab: "结构化事实",
    assistantDocsTab: "知识文档",
    assistantKindAll: "全部记忆",
    assistantMemoryEmpty: "当前智能体尚未沉淀长期记忆条目。",
    assetsBackLabel: "返回资产列表",
    assetsBasicInfo: "基础信息",
    assetsEnvHeading: "新增或编辑执行环境",
    assetsConnHeading: "新增或编辑服务连接",
    assetsApiKeyLabel: "访问密钥",
    assetsApiUrlLabel: "服务接口地址",
  },
};

const EN_US_COPY: NativeAppCopy = {
  brandName: "OpenCraft",
  sidebar: {
    newTask: "New chat",
    inbox: "Inbox",
    assistants: "Assistants",
    assets: "Assets",
    usage: "Usage & limits",
    plugins: "Plugins",
    uiKit: "Native UI Kit",
    tasksHeading: "Conversations",
    searchPlaceholder: "Filter conversations…",
    clearSearch: "Clear search",
    filters: "Filter",
    scope: "Scope",
    recentScope: "Recent",
    privateScope: "Pinned",
    serverFilterHeading: "Server",
    allServers: "All servers",
    pinnedGroup: "Pinned",
    recentGroup: "Recent",
    draftPrefix: "New draft",
    emptyThreads: "No conversations yet. Start a new chat above.",
    noServerConnected: "Running in pure native offline mode. Connect an OpenCraft server anytime.",
    connectAction: "Connect server",
    settings: "Settings",
    applications: "Apps",
    returnToChat: "Back to chat",
    dockLabel: "Workbench navigation",
    dockThreads: "Chats",
    dockApps: "Apps",
    dockUsage: "Usage",
    dockSettings: "Settings",
    settingsGroupGeneral: "Preferences",
    settingsGroupSystem: "Connections & Extensions",
    menuRename: "Rename",
    menuPin: "Pin conversation",
    menuUnpin: "Unpin",
    menuFork: "Fork conversation",
    menuArchive: "Archive",
    menuDelete: "Delete",
    cancel: "Cancel",
    save: "Save",
    renameModalTitle: "Rename conversation",
    renamePlaceholder: "Conversation title",
    deleteConfirmTitle: "Delete conversation?",
    deleteConfirmMessage: "This conversation will be removed from your list.",
    deleteConfirmAction: "Delete",
    usageTitle: "Agent limits",
    usageReadySummary: "Quota healthy",
    usageOfflineSummary: "Connect server to sync limits",
    usageProviderLabel: "Provider",
    usageRefresh: "Refresh",
    usageViewAll: "View full dashboard",
    usageSessionWindow: "5-hour window",
    usageWeeklyWindow: "7-day window",
    usageContextLabel: "Active thread context",
    accountAnonymous: "Native Workbench",
    accountConnected: "Server connected",
    accountManageServer: "Manage server connection",
  },
  welcome: {
    title: "Welcome to OpenCraft Native",
    subtitle:
      "100% pure Valdi UIKit rendering with zero WebView overhead. Connect an OpenCraft AppServer or explore offline at 120fps.",
    connectGroupTitle: "Get started",
    scanQrTitle: "Scan pairing QR code",
    connectServerTitle: "Connect to server URL",
    connectServerDetail: "WebSocket",
    exploreOfflineTitle: "Explore native chat offline",
    exploreOfflineDetail: "120fps",
    sourceSettingsTitle: "Workspace source",
    sourceSettingsDetail: "",
    openStyleLabBtn: "Open Valdi Native UI Lab",
    appearanceModeTitle: "Appearance",
    light: "Light",
    dark: "Dark",
    system: "System",
  },
  chat: {
    draftTitle: "New conversation",
    offlineSubtitle: "Offline preview · Pure native",
    connectedSubtitle: "Connected",
    connectingSubtitle: "Connecting…",
    reconnectingSubtitle: "Reconnecting…",
    emptyHeading: "What would you like to build?",
    emptyOfflineDescription:
      "You are in pure native draft mode. Send a message to preview native timeline typography, or tap the model pill below to inspect the native sheet.",
    emptyConnectedDescription: "Ask anything, type @ to reference context, or type / for commands.",
    composerPlaceholder: "Ask anything, or type @ and / for context…",
    composerOfflinePlaceholder: "Type a message to preview 120fps native chat, or connect a server…",
    sendLabel: "Send",
    stopLabel: "Stop",
    addAttachmentLabel: "Add context",
    attachFilesLabel: "Connect a server to attach files",
    mentionLabel: "Mention",
    permissionsLabel: "Permissions",
    permissionAsk: "Ask every time",
    permissionAskDesc: "Prompt before running shell commands or editing files",
    permissionAutoEdit: "Auto-edit files",
    permissionAutoEditDesc: "Allow file edits automatically; ask before shell commands",
    permissionFullAuto: "Full sandbox auto",
    permissionFullAutoDesc: "Run commands and edits automatically inside the sandbox",
    offlineTurnReplyIntro: "Running in **OpenCraft Pure Native Offline Mode** (zero `WKWebView`).",
    offlineTurnReplyBody:
      "This response is rendered directly by `SCValdiRuntime` native UIKit views. Open **Settings → Server Connection** to pair your OpenCraft AppServer for live streaming agent turns, tool execution, and diff review.",
    thinkingLabel: "Thinking…",
    activityHeaderWorking: "Running agent tools",
    activityHeaderDone: "Completed tool steps",
    approveAction: "Approve",
    labels: {
      sidebarButton: "Toggle sidebar",
      newChatButton: "New chat",
      searchButton: "Search chats",
      rightPanelButton: "Workbench settings",
      loadOlder: "Load older messages",
      loadingOlder: "Loading…",
      backToLatest: "Jump to latest",
      copyCode: "Copy code",
      copied: "Copied",
      copyCommand: "Copy command",
      copyOutput: "Copy output",
      copyResponse: "Copy response",
      copyMessage: "Copy message",
      forkTurn: "Fork from turn",
      retryTurn: "Retry turn",
      hooksLabel: "Hooks",
      hooksSummary: "Hook diagnostics",
      reviewDiff: "Review diff",
      showMoreFiles: "Show more files",
      showFewerFiles: "Show fewer files",
      writingPlan: "Writing plan…",
      copyPlan: "Copy plan",
      expandPlan: "Expand plan",
      collapsePlan: "Collapse plan",
      denyApproval: "Decline",
      otherOptionPlaceholder: "Add custom details…",
      sendAnswer: "Submit answer",
      closePreview: "Close preview",
      openOriginal: "Open original",
      cancelAction: "Cancel",
      quoteReply: "Quote reply",
    },
  },
  modelPicker: {
    reasoningLabel: "Reasoning effort",
    changeModelAria: "Change model",
    fastModeLabel: "Fast mode",
    resetEffortLabel: "Reset",
    machineSectionLabel: "Execution host",
    agentSectionLabel: "Agent harness",
    searchLabel: "Filter models…",
    clearSearchLabel: "Clear",
    modelsHeading: "Models",
    emptySearchText: "No matching models",
    retryLabel: "Refresh models",
    configureLabel: "Configure server",
    offlineNotice: "Showing built-in preset models. Connect a server to load live models.",
    effortLow: "Low",
    effortMedium: "Medium",
    effortHigh: "High",
    effortMax: "Max",
  },
  search: {
    placeholder: "Search conversations by title or snippet…",
    clearLabel: "Clear",
    closeLabel: "Close",
    sectionHeading: "Conversations",
    scopeLabel: "Local drafts & connected servers",
    emptyStatus: "No matching conversations",
    matchCountSuffix: "conversations",
  },
  settings: {
    navAppearance: "Appearance",
    navChat: "Chat & Notifications",
    navServers: "Server Connection",
    navMachines: "Machines",
    navPlugins: "Plugins",
    navVoice: "Voice Input",
    navShortcuts: "Keyboard Shortcuts",
    navArchived: "Archived Chats",
    navUsage: "Token Usage",
    navUiKit: "Native UI Lab",
    appearance: {
      title: "Appearance",
      subtitle: "Customize language, container UI density, color mode, and native surface themes.",
      interfaceGroupTitle: "Interface & UI Density",
      interfaceGroupDescription:
        "Container environment tokens cascade automatically to every control and chat surface.",
      languageTitle: "Language",
      touchTitle: "Touch-friendly interface",
      touchDescription:
        "Automatically adapts to iPad touch input; switch to Compact for 32pt desktop metrics with Magic Keyboard.",
      touchAuto: "Auto",
      touchOn: "On",
      touchOff: "Compact",
      mobileSourceTitle: "Workspace source",
      mobileSourceDescription: "Switch between the built-in pure native workbench and a self-hosted Web URL.",
      mobileSourceAction: "Configure source",
      modeTitle: "Color mode",
      modeDescription: "Choose Light, Dark, or follow your iPadOS / iOS system appearance.",
      modeLight: "Light",
      modeDark: "Dark",
      modeSystem: "System",
      themeTitle: "Theme palette",
      themeDescription: "Select surface layering, sidebar material tint, and accent color.",
      uiKitTitle: "Valdi Native UI Lab",
      uiKitDescription: "Inspect all shared L0 controls across touch/compact densities and themes.",
      uiKitAction: "Open Lab",
      themes: {
        porcelain: { label: "Porcelain", description: "Luminous white surface with frosted glass navigation" },
        see: { label: "See", description: "Sky fading into warm amber light with frosted glass" },
        longing: { label: "Longing", description: "Translucent blue glass gradient with soft depth" },
        frost: { label: "Frost", description: "Cool icy frosted glass with crisp reading contrast" },
        lavender: { label: "Lavender", description: "Soft lavender atmospheric wash and quiet controls" },
        neutral: { label: "Neutral", description: "Balanced neutral gradient across light and dark modes" },
        mist: { label: "Mist", description: "Close quiet neutral surfaces on one unified canvas" },
        canvas: { label: "Canvas", description: "Quiet distraction-free workspace canvas" },
        graphite: { label: "Graphite", description: "Crisp grayscale layers and high-contrast controls" },
      },
    },
    chat: {
      badge: "Native Chat",
      title: "Chat & Notifications",
      subtitle: "Configure follow-up submission behavior, split layout, and system notifications.",
      behaviorGroup: "Conversation behavior",
      followUpTitle: "Send follow-ups immediately while streaming",
      followUpDescription: "Steer running turns immediately instead of holding messages in the local queue.",
      rightPanelTitle: "Keep persistent split sidebar on wide screens",
      rightPanelDescription: "Keep the 288pt navigation and conversation sidebar visible on landscape iPad.",
      composerEngineTitle: "Composer editor engine",
      composerEngineDescription:
        "Switch between the Web ProseMirror editor and the Valdi composer; selecting Web enters the hybrid workbench.",
      timelineEngineTitle: "Message timeline engine",
      timelineEngineDescription:
        "Switch between Web DOM chat and atomic Valdi message surfaces; selecting Web enters the hybrid workbench.",
      engineWebLabel: "Web",
      engineValdiLabel: "Valdi",
      pureNativeTitle: "120fps pure native zero-WebView shell",
      pureNativeDescription:
        "Renders the entire app in SCValdiRuntime. Turn off to mix and match Web and Valdi chat/composer engines.",
      notificationsGroup: "System notifications",
      notifyTitle: "Turn completion & approval alerts",
      notifyDescription: "Deliver native iOS / iPadOS notifications when turns finish or await approval.",
      testNotifyLabel: "Send a sample notification banner to verify permissions",
      testNotifyAction: "Send test alert",
    },
    server: {
      badge: "AppServer",
      title: "Server Connection",
      subtitle: "Connect directly to your OpenCraft AppServer over native URLSessionWebSocketTask.",
      groupTitle: "Add or update server",
      addressLabel: "Server URL",
      addressPlaceholder: "wss://craft.example.com or ws://127.0.0.1:4200",
      addressHint: "Use wss:// for remote hosts; ws://127.0.0.1 is supported for local Simulator debugging.",
      nameLabel: "Display name",
      namePlaceholder: "e.g. Mac Studio Dev Host",
      clearLabel: "Clear",
      privacyTitle: "Direct native transport",
      privacyMessage: "Server endpoints are stored locally on-device and spoken directly over native WebSockets.",
      connectLabel: "Save & Connect",
      connectingLabel: "Connecting…",
      scanQrLabel: "Scan pairing QR",
      connectedListTitle: "Saved servers",
      statusConnected: "Connected",
      statusConnecting: "Connecting",
      statusDisconnected: "Offline",
      disconnectAction: "Disconnect",
      reconnectAction: "Reconnect",
      removeAction: "Remove",
    },
    machines: {
      title: "Machines",
      connectServerLabel: "Add server host",
      cloudGroupTitle: "Configured AppServer hosts",
      emptyTitle: "No remote execution machines connected yet",
      openLabel: "Open chat",
      updateLabel: "Reconnect",
    },
    shortcuts: {
      title: "Keyboard Shortcuts",
      newChat: "New conversation",
      search: "Search conversations",
      toggleSidebar: "Toggle sidebar",
      openSettings: "Open settings",
      sendTurn: "Send message",
      aliasNote: "Available automatically when an iPad Magic Keyboard or external Bluetooth keyboard is attached.",
    },
    voice: {
      title: "Voice Input",
      subtitle: "Configure speech dictation for the native composer.",
      serviceGroup: "Speech engine",
      refreshLabel: "Refresh",
      methodTitle: "Dictation method",
      methodDescription: "Use built-in iPadOS keyboard dictation or a connected server ASR service.",
      methodSystem: "iPadOS native dictation",
      methodWhisper: "Connected server ASR",
      modelTitle: "Remote ASR model",
      modelDescription: "Available when paired with a voice-enabled OpenCraft server.",
      hunyuanTitle: "Engine readiness",
      hunyuanDescription: "Native keyboard dictation is ready anytime.",
      hunyuanStatus: "Ready",
      durationTitle: "Max recording window",
      durationDescription: "Automatically closes idle audio sessions.",
      durationValue: "5 min",
    },
    archived: {
      title: "Archived Conversations",
      loadingText: "Loading archived conversations…",
      emptyText: "No archived conversations",
      refreshLabel: "Refresh",
      restoreLabel: "Restore",
      restoringLabel: "Restoring…",
    },
    plugins: {
      badge: "Extensions",
      title: "Plugins",
      subtitle: "Inspect built-in native modules and server-provided extensions.",
      searchLabel: "Search plugins",
      searchPlaceholder: "Filter plugins by name or capability…",
      clearLabel: "Clear",
      sourceFilterLabel: "Source",
      sourceAll: "All",
      sourceBuiltin: "Built-in",
      sourceInstalled: "Server",
      listGroupTitle: "Installed extensions",
      emptyTitle: "No extensions found",
      noMatchTitle: "No matching plugins",
      backLabel: "Back",
      detailGroupTitle: "Extension details",
      statusRowTitle: "Status",
      intentRowTitle: "Kind",
      capabilitiesRowTitle: "Capabilities",
      sourceUrlRowTitle: "Identifier",
      updateFailedTitle: "Attention",
      updateFailedDetail: "Verify server connectivity",
      enableLabel: "Enable",
      disableLabel: "Disable",
      reloadLabel: "Reload",
      removeLabel: "Remove",
      builtinManagedTitle: "Core built-in module",
      builtinManagedMessage: "Bundled and maintained directly with the native OpenCraft client.",
      installGroupTitle: "Install extension",
      installUrlLabel: "Package URL",
      installUrlPlaceholder: "https://example.com/plugin.tgz",
      installActionLabel: "Install",
      confirmRemoveTitle: "Remove plugin?",
      confirmRemoveMessage: "You can reinstall this plugin later.",
      activeStatus: "Active",
      disabledStatus: "Disabled",
    },
    apps: {
      inboxTitle: "Inbox",
      inboxGroups: "Groups",
      inboxWork: "Work items",
      inboxMembers: "Members",
      inboxEmpty: "Connect a collaboration-enabled OpenCraft server to view live group channels and shared tasks.",
      assistantsTitle: "Assistants",
      assistantsSubtitle: "Manage persistent assistant actors, duties, and direct threads.",
      assistantsMine: "Active assistants",
      assistantsAvailable: "Starter presets",
      assistantsCreate: "New chat",
      assistantsEmpty: "Connect a server to sync persistent assistant actors.",
      assistantsChat: "Start chat",
      assistantsMemory: "Settings",
      assistantsHire: "Enable",
      assetsTitle: "Assets",
      assetsSubtitle: "Browse skill libraries, sandbox environments, and repository connections.",
      assetsLibraries: "Skills",
      assetsEnvironments: "Environments",
      assetsConnections: "Connections",
      assetsPlatform: "Native & Host Runtime",
      assetsLocalTitle: "iPadOS Pure Native Runtime",
      assetsLocalDesc: "SCValdiRuntime UIKit hierarchy · Zero WKWebView overhead",
      assetsEmpty: "Connect a server to sync shared team skills and git credentials.",
      usageTitle: "Token Usage & Quotas",
      usageSubtitle: "Monitor rate-limit windows and active conversation context usage.",
      usageQuotaGroup: "Quota windows",
      usageQuotaDesc: "Synced from your connected AppServer rate-limit telemetry.",
      usageConvGroup: "Active conversation",
      usageConvFallback: "Send a turn to inspect token usage for the active thread.",
    },
  },
  rightPanel: {
    openLabel: "Open preview panel",
    closeLabel: "Close preview panel",
    maximizeLabel: "Maximize panel",
    restoreLabel: "Restore panel",
    newTabLabel: "New tab",
    emptyHint: "Open a tool to inspect changed files or plan steps",
    noActionsText: "No previews available for this connection.",
    unavailableTitle: "Preview unavailable",
    unavailableHint: "Connect a server or run a turn to inspect artifacts here.",
    changesTabTitle: "Changed files",
    planTabTitle: "Task plan",
    planEmptyHint: "No active plan steps recorded for this conversation yet.",
  },
  diffReview: {
    title: "Review changed files",
    readOnlyLabel: "Read-only review",
    allFilesLabel: "All files",
    filesNavLabel: "Changed files",
    loadingLabel: "Loading change details…",
    unavailableLabel: "No changed files recorded for this turn yet.",
    retryLabel: "Try again",
    closeLabel: "Close",
  },
  draftStarters: {
    workspaceDefaultLabel: "Choose project",
    reviewCodeLabel: "Review recent changes",
    reviewCodePrompt: "Review the latest workspace changes and highlight edge cases or risks.",
    writeTestsLabel: "Add regression tests",
    writeTestsPrompt: "Write focused unit and regression tests for the recently updated modules.",
    planFeatureLabel: "Draft architecture plan",
    planFeaturePrompt: "Inspect the relevant module boundaries and propose a step-by-step plan.",
  },
  modals: {
    assistantEditorTitle: "Configure assistant",
    assistantPrivacyHint: "Duties and execution host settings apply to this persistent assistant.",
    assistantNameLabel: "Display name",
    assistantDutiesLabel: "Duties & instructions",
    assistantEnvLabel: "Execution environment",
    assistantEnvHint: "Sandbox host used when this assistant handles tasks.",
    assistantMemoryTitle: "Assistant memory",
    assistantFactsTab: "Facts",
    assistantDocsTab: "Documents",
    assistantKindAll: "All entries",
    assistantMemoryEmpty: "No long-term memory entries stored for this assistant yet.",
    assetsBackLabel: "Back to list",
    assetsBasicInfo: "Basic information",
    assetsEnvHeading: "Configure execution environment",
    assetsConnHeading: "Configure service connection",
    assetsApiKeyLabel: "Access key",
    assetsApiUrlLabel: "API address",
  },
};

const MS_MY_COPY: NativeAppCopy = {
  ...EN_US_COPY,
  sidebar: {
    ...EN_US_COPY.sidebar,
    newTask: "Sembang baharu",
    inbox: "Peti masuk",
    assistants: "Pembantu",
    assets: "Aset",
    usage: "Penggunaan",
    plugins: "Pemalam",
    tasksHeading: "Perbualan",
    searchPlaceholder: "Cari perbualan…",
    settings: "Tetapan",
    applications: "Aplikasi",
    returnToChat: "Kembali ke sembang",
  },
  welcome: {
    ...EN_US_COPY.welcome,
    title: "Selamat datang ke OpenCraft Asli",
    subtitle: "Enjin UIKit Valdi tulen tanpa WebView. Sambung ke pelayan OpenCraft atau cuba luar talian pada 120fps.",
    connectGroupTitle: "Mulakan",
    scanQrTitle: "Imbas kod QR pasangan",
    connectServerTitle: "Sambung ke URL pelayan",
    exploreOfflineTitle: "Teroka sembang asli luar talian",
  },
  settings: {
    ...EN_US_COPY.settings,
    navAppearance: "Penampilan",
    navChat: "Sembang & Pemberitahuan",
    navServers: "Sambungan Pelayan",
    appearance: {
      ...EN_US_COPY.settings.appearance,
      title: "Penampilan",
      languageTitle: "Bahasa",
      touchTitle: "Antara muka mesra sentuhan",
      modeTitle: "Mod warna",
      themeTitle: "Palet tema",
    },
  },
};

const TH_TH_COPY: NativeAppCopy = {
  ...EN_US_COPY,
  sidebar: {
    ...EN_US_COPY.sidebar,
    newTask: "แชทใหม่",
    inbox: "กล่องข้อความ",
    assistants: "ผู้ช่วย",
    assets: "แอสเซ็ต",
    usage: "การใช้งาน",
    plugins: "ปลั๊กอิน",
    tasksHeading: "การสนทนา",
    searchPlaceholder: "ค้นหาการสนทนา…",
    settings: "การตั้งค่า",
    applications: "แอปพลิเคชัน",
    returnToChat: "กลับไปที่แชท",
  },
  welcome: {
    ...EN_US_COPY.welcome,
    title: "ยินดีต้อนรับสู่ OpenCraft เนทีฟ",
    subtitle: "เรนเดอร์ผ่าน Valdi UIKit แท้ 100% โดยไม่ใช้ WebView เชื่อมต่อเซิร์ฟเวอร์หรือทดลองใช้งานแบบออฟไลน์ที่ 120fps",
    connectGroupTitle: "เริ่มต้นใช้งาน",
    scanQrTitle: "สแกนคิวอาร์โค้ดเชื่อมต่อ",
    connectServerTitle: "เชื่อมต่อด้วย URL เซิร์ฟเวอร์",
    exploreOfflineTitle: "ทดลองแชทเนทีฟแบบออฟไลน์",
  },
  settings: {
    ...EN_US_COPY.settings,
    navAppearance: "รูปลักษณ์",
    navChat: "แชทและการแจ้งเตือน",
    navServers: "การเชื่อมต่อเซิร์ฟเวอร์",
    appearance: {
      ...EN_US_COPY.settings.appearance,
      title: "รูปลักษณ์",
      languageTitle: "ภาษา",
      touchTitle: "อินเทอร์เฟซสำหรับจอสัมผัส",
      modeTitle: "โหมดสี",
      themeTitle: "ชุดสีธีม",
    },
  },
};

function applyCanonicalCatalog(base: NativeAppCopy, code: NativeLocaleCode): NativeAppCopy {
  const m = VALDI_SHELL_MESSAGES[code] ?? VALDI_SHELL_MESSAGES["en-US"];
  const pick = (key: string, fallback: string): string => {
    const val = m[key];
    return typeof val === "string" && val.length > 0 && !val.includes("{") ? val : fallback;
  };
  return {
    ...base,
    sidebar: {
      ...base.sidebar,
      newTask: pick("sidebar.newChat", base.sidebar.newTask),
      plugins: pick("settings.plugins", base.sidebar.plugins),
      tasksHeading: pick("sidebar.conversations", base.sidebar.tasksHeading),
      searchPlaceholder: pick("sidebar.search", base.sidebar.searchPlaceholder),
      filters: pick("sidebar.filters", base.sidebar.filters),
      scope: pick("assets.env.scope", base.sidebar.scope),
      recentScope: pick("sidebar.flow.recent", base.sidebar.recentScope),
      privateScope: pick("sidebar.access.mine", base.sidebar.privateScope),
      serverFilterHeading: pick("settings.servers", base.sidebar.serverFilterHeading),
      allServers: pick("sidebar.allServers", base.sidebar.allServers),
      pinnedGroup: pick("sidebar.flow.pinned", base.sidebar.pinnedGroup),
      recentGroup: pick("sidebar.flow.recent", base.sidebar.recentGroup),
      settings: pick("settings.title", base.sidebar.settings),
      applications: pick("navigation.applications", base.sidebar.applications),
      returnToChat: pick("settings.back", base.sidebar.returnToChat),
      menuRename: pick("common.rename", base.sidebar.menuRename),
      cancel: pick("common.cancel", base.sidebar.cancel),
      save: pick("common.save", base.sidebar.save),
      usageRefresh: pick("common.refresh", base.sidebar.usageRefresh),
    },
    welcome: {
      ...base.welcome,
      connectServerTitle: pick("welcome.server.connect", base.welcome.connectServerTitle),
      sourceSettingsTitle: pick("mobile.source", base.welcome.sourceSettingsTitle),
      light: pick("settings.light", base.welcome.light),
      dark: pick("settings.dark", base.welcome.dark),
      system: pick("settings.system", base.welcome.system),
    },
    chat: {
      ...base.chat,
      emptyHeading: pick("draft.heading", base.chat.emptyHeading),
      labels: {
        ...base.chat.labels,
        sidebarButton: pick("navigation.showSidebar", base.chat.labels.sidebarButton),
        newChatButton: pick("sidebar.newChat", base.chat.labels.newChatButton),
        rightPanelButton: pick("panel.open", base.chat.labels.rightPanelButton),
        copied: pick("common.copied", base.chat.labels.copied),
        reviewDiff: pick("chat.changes.view", base.chat.labels.reviewDiff),
        cancelAction: pick("common.cancel", base.chat.labels.cancelAction ?? base.sidebar.cancel),
      },
    },
    search: {
      ...base.search,
      closeLabel: pick("common.close", base.search.closeLabel),
    },
    settings: {
      ...base.settings,
      navAppearance: pick("settings.appearance", base.settings.navAppearance),
      navChat: pick("settings.chat", base.settings.navChat),
      navServers: pick("settings.servers", base.settings.navServers),
      navMachines: pick("settings.machines.title", base.settings.navMachines),
      navPlugins: pick("settings.plugins", base.settings.navPlugins),
      navVoice: pick("settings.contributions.voiceInput", base.settings.navVoice),
      navShortcuts: pick("shortcuts.title", base.settings.navShortcuts),
      navUsage: pick("settings.tokenUsage", base.settings.navUsage),
      appearance: {
        ...base.settings.appearance,
        title: pick("settings.appearance", base.settings.appearance.title),
        subtitle: pick("settings.appearance.description", base.settings.appearance.subtitle),
        interfaceGroupTitle: pick("settings.interface", base.settings.appearance.interfaceGroupTitle),
        interfaceGroupDescription: pick(
          "settings.interface.description",
          base.settings.appearance.interfaceGroupDescription,
        ),
        languageTitle: pick("settings.language", base.settings.appearance.languageTitle),
        touchTitle: pick("settings.touchFriendly", base.settings.appearance.touchTitle),
        touchDescription: pick("settings.touchFriendly.description", base.settings.appearance.touchDescription),
        touchAuto: pick("settings.touchFriendly.auto", base.settings.appearance.touchAuto),
        touchOn: pick("settings.touchFriendly.on", base.settings.appearance.touchOn),
        touchOff: pick("settings.touchFriendly.off", base.settings.appearance.touchOff),
        mobileSourceTitle: pick("mobile.source", base.settings.appearance.mobileSourceTitle),
        modeTitle: pick("settings.appearance.mode", base.settings.appearance.modeTitle),
        modeLight: pick("settings.light", base.settings.appearance.modeLight),
        modeDark: pick("settings.dark", base.settings.appearance.modeDark),
        modeSystem: pick("settings.system", base.settings.appearance.modeSystem),
        themeTitle: pick("settings.theme", base.settings.appearance.themeTitle),
        themeDescription: pick("settings.theme.description", base.settings.appearance.themeDescription),
      },
      plugins: {
        ...base.settings.plugins,
        title: pick("settings.plugins", base.settings.plugins.title),
        subtitle: pick("settings.plugins.description", base.settings.plugins.subtitle),
        searchLabel: pick("settings.plugins.search", base.settings.plugins.searchLabel),
        searchPlaceholder: pick("settings.plugins.searchPlaceholder", base.settings.plugins.searchPlaceholder),
        sourceFilterLabel: pick("settings.plugins.sourceFilter", base.settings.plugins.sourceFilterLabel),
        sourceAll: pick("settings.plugins.source.all", base.settings.plugins.sourceAll),
        sourceBuiltin: pick("settings.plugins.source.builtin", base.settings.plugins.sourceBuiltin),
        sourceInstalled: pick("settings.plugins.source.installed", base.settings.plugins.sourceInstalled),
        listGroupTitle: pick("settings.plugins.listGroup", base.settings.plugins.listGroupTitle),
        emptyTitle: pick("settings.plugins.empty", base.settings.plugins.emptyTitle),
        noMatchTitle: pick("settings.plugins.noMatch", base.settings.plugins.noMatchTitle),
        backLabel: pick("settings.plugins.backToList", base.settings.plugins.backLabel),
        detailGroupTitle: pick("settings.plugins.detailGroup", base.settings.plugins.detailGroupTitle),
        statusRowTitle: pick("settings.plugins.row.status", base.settings.plugins.statusRowTitle),
        intentRowTitle: pick("settings.plugins.row.intent", base.settings.plugins.intentRowTitle),
        capabilitiesRowTitle: pick("settings.plugins.row.capabilities", base.settings.plugins.capabilitiesRowTitle),
        sourceUrlRowTitle: pick("settings.plugins.row.sourceUrl", base.settings.plugins.sourceUrlRowTitle),
        enableLabel: pick("settings.plugins.enable", base.settings.plugins.enableLabel),
        disableLabel: pick("settings.plugins.disable", base.settings.plugins.disableLabel),
        reloadLabel: pick("settings.plugins.reload", base.settings.plugins.reloadLabel),
        removeLabel: pick("settings.plugins.removeConfirm", base.settings.plugins.removeLabel),
        builtinManagedTitle: pick("settings.plugins.builtinManagedTitle", base.settings.plugins.builtinManagedTitle),
        builtinManagedMessage: pick(
          "settings.plugins.builtinManagedMessage",
          base.settings.plugins.builtinManagedMessage,
        ),
        installGroupTitle: pick("settings.plugins.installGroup", base.settings.plugins.installGroupTitle),
        installUrlLabel: pick("settings.plugins.installUrlLabel", base.settings.plugins.installUrlLabel),
        installActionLabel: pick("settings.plugins.installAction", base.settings.plugins.installActionLabel),
        confirmRemoveTitle: pick("settings.plugins.removeTitle", base.settings.plugins.confirmRemoveTitle),
        confirmRemoveMessage: pick("settings.plugins.removeDescription", base.settings.plugins.confirmRemoveMessage),
        activeStatus: pick("settings.plugins.status.active", base.settings.plugins.activeStatus),
        disabledStatus: pick("settings.plugins.status.disabled", base.settings.plugins.disabledStatus),
      },
    },
    rightPanel: {
      ...base.rightPanel,
      openLabel: pick("panel.open", base.rightPanel.openLabel),
      closeLabel: pick("panel.close", base.rightPanel.closeLabel),
      maximizeLabel: pick("panel.maximize", base.rightPanel.maximizeLabel),
      restoreLabel: pick("panel.restore", base.rightPanel.restoreLabel),
      newTabLabel: pick("panel.newTab", base.rightPanel.newTabLabel),
      emptyHint: pick("panel.noOpenTabs", base.rightPanel.emptyHint),
      noActionsText: pick("panel.noActions", base.rightPanel.noActionsText),
      unavailableTitle: pick("panel.unavailable", base.rightPanel.unavailableTitle),
      unavailableHint: pick("panel.unavailableHint", base.rightPanel.unavailableHint),
      changesTabTitle: pick("chat.changes.filesNav", base.rightPanel.changesTabTitle),
    },
    diffReview: {
      ...base.diffReview,
      title: pick("chat.changes.reviewTitle", base.diffReview.title),
      readOnlyLabel: pick("chat.changes.readOnly", base.diffReview.readOnlyLabel),
      allFilesLabel: pick("chat.changes.allFiles", base.diffReview.allFilesLabel),
      filesNavLabel: pick("chat.changes.filesNav", base.diffReview.filesNavLabel),
      loadingLabel: pick("chat.changes.loadingDetails", base.diffReview.loadingLabel),
      unavailableLabel: pick("chat.changes.detailsUnavailable", base.diffReview.unavailableLabel),
      retryLabel: pick("common.retry", base.diffReview.retryLabel),
      closeLabel: pick("common.close", base.diffReview.closeLabel),
    },
    draftStarters: {
      ...base.draftStarters,
      workspaceDefaultLabel: pick("draft.chooseProject", base.draftStarters.workspaceDefaultLabel),
    },
    modals: {
      ...base.modals,
      assetsBackLabel: pick("assets.back", base.modals.assetsBackLabel),
      assetsBasicInfo: pick("assets.basicInfo", base.modals.assetsBasicInfo),
      assetsApiKeyLabel: pick("assets.apiKey", base.modals.assetsApiKeyLabel),
      assetsApiUrlLabel: pick("assets.apiUrl", base.modals.assetsApiUrlLabel),
    },
  };
}

const RESOLVED_COPY_CACHE: Partial<Record<NativeLocaleCode, NativeAppCopy>> = {};

export function normalizeNativeLocale(raw: string | undefined | null): NativeLocaleCode {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (cleaned.startsWith("zh")) return "zh-CN";
  if (cleaned.startsWith("ms")) return "ms-MY";
  if (cleaned.startsWith("th")) return "th-TH";
  if (cleaned.startsWith("en")) return "en-US";
  return "zh-CN";
}

export function resolveNativeAppCopy(locale: string | undefined | null): NativeAppCopy {
  const code = normalizeNativeLocale(locale);
  const cached = RESOLVED_COPY_CACHE[code];
  if (cached) return cached;
  const base =
    code === "zh-CN"
      ? ZH_CN_COPY
      : code === "ms-MY"
        ? MS_MY_COPY
        : code === "th-TH"
          ? TH_TH_COPY
          : EN_US_COPY;
  const resolved = applyCanonicalCatalog(base, code);
  RESOLVED_COPY_CACHE[code] = resolved;
  return resolved;
}
