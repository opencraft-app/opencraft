import { StatefulComponent } from "valdi_core/src/Component";
import { TouchEventState, type DragEvent } from "valdi_tsx/src/GestureEvents";
import { AppearanceSettingsSurface, type AppearanceThemeCardItem } from "./AppearanceSettingsSurface";
import { ArchivedThreadsSurface, type ArchivedThreadItem } from "./ArchivedThreadsSurface";
import { AssetsEditorSurface } from "./AssetsEditorSurface";
import {
  AssetsSurface,
  type AssetConnectionItem,
  type AssetEnvironmentItem,
  type AssetLibraryItem,
  type AssetTabId,
} from "./AssetsSurface";
import { AssistantsSurface, type AssistantActorCardItem } from "./AssistantsSurface";
import { Button } from "./Button";
import { ChatSettingsSurface } from "./ChatSettingsSurface";
import type { ChatValdiResourceCard } from "./ChatActivitySurface";
import type { ChatValdiApprovalDecision, ChatValdiInteractionModel } from "./ChatInteractionSurface";
import { ConfirmDialog } from "./ConfirmDialog";
import { ConversationSearchSurface, type ConversationSearchResultItem } from "./ConversationSearchSurface";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import {
  allocateSplitShellSafeArea,
  resolveStageHeaderPadding,
  resolveWindowSafeArea,
  type SplitShellSafeAreaAllocation,
} from "./SafeArea";
import { GlassIconPill } from "./FloatingChrome";
import { Gallery } from "./Gallery";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import {
  AssistantEditorModalSurface,
  AssistantMemoryModalSurface,
  type ValdiMemoryRowItem,
} from "./InboxModalsSurface";
import { InboxSurface, type InboxTabId } from "./InboxSurface";
import { MachinesSettingsSurface, type MachineListRowItem } from "./MachinesSettingsSurface";
import {
  MobileNativeChatSurface,
  type MobileNativeChatTimelineItem,
} from "./MobileNativeChatSurface";
import { MobileWelcomeSurface } from "./MobileWelcomeSurface";
import type { ModelPickerSurfaceProps } from "./ModelPickerSurface";
import {
  LANGUAGE_MENU_OPTIONS,
  normalizeNativeLocale,
  resolveNativeAppCopy,
  type NativeAppCopy,
} from "./NativeAppI18n";
import {
  buildComposerSuggestions,
  mapDecisionToServerApproval,
  markdownToValdiBlocks,
  parsePersistedWorkbenchState,
  PRESET_MODELS,
  projectServerTurnsToTimeline,
  type NativeHostInboundEvent,
  type NativeModelEntry,
  type NativeRateWindow,
  type NativeRoute,
  type NativeServerProfile,
  type NativeThreadRecord,
  type PersistedNativeWorkbenchState,
} from "./NativeAppServerController";
import {
  buildApprovalServerReply,
  buildUserInputQuestionServerReply,
  classifyConnectInput,
  extractForkedThreadId,
  HeadlessJsonRpcMultiplexer,
  isTurnSteerConflictError,
  parseServerInboundInteraction,
  parseThreadReadPage,
  type HeadlessQuestionItemSpec,
} from "./presenters/HeadlessWorkbenchSessionStore";
import {
  PortableSessionStateMachine,
} from "./presenters/PortableSessionStateMachine.generated";
import {
  applyNativeWorkbenchTheme,
  NATIVE_THEME_SPECS,
  normalizeNativeThemeId,
  type NativeShellMaterial,
} from "./NativeAppThemes";
import { PluginsSettingsSurface, type PluginCatalogItem } from "./PluginsSettingsSurface";
import { RightPanelHeaderSurface, RightPanelLauncherSurface } from "./RightPanelChromeSurface";
import { ServerConnectionSurface } from "./ServerConnectionSurface";
import { SettingsGroup, SettingsListItem } from "./SettingsGroup";
import { ShortcutsSettingsSurface } from "./ShortcutsSettingsSurface";
import { TextField } from "./TextField";
import { setValdiTouchDensity } from "./tokens";
import { TokenUsageDashboardSurface } from "./TokenUsageDashboardSurface";
import {
  TurnDiffReviewSurface,
  type TurnDiffReviewFileItem,
  type TurnDiffReviewNativeLine,
} from "./TurnDiffReviewSurface";
import { VoiceInputSettingsSurface } from "./VoiceInputSettingsSurface";
import {
  WorkbenchSidebarSurface,
  type WorkbenchSidebarListItem,
  type WorkbenchSidebarMenuActionItem,
  type WorkbenchSidebarSectionItem,
} from "./WorkbenchSidebarSurface";

export interface MobileNativeWorkbenchAppProps {
  readonly systemDark?: boolean;
  readonly deviceTouchCapable?: boolean;
  readonly systemLocale?: string;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly safeAreaTop?: number;
  readonly safeAreaRight?: number;
  readonly safeAreaBottom?: number;
  readonly safeAreaLeft?: number;
  readonly safeHeaderLeft?: number;
  readonly safeHeaderRight?: number;
  readonly safeHeaderTop?: number;
  readonly keyboardHeight?: number;
  readonly initialPersistedJson?: string;
  readonly initialRouteHint?: string;
  readonly pendingEventsJson?: string;
  readonly shortcutSeq?: number;
  readonly shortcutCommand?: string;
  readonly onAckEvents?: (maxSeq: number) => void;
  readonly onSavePersistedState?: (json: string) => void;
  readonly onWsConnect?: (connId: string, url: string) => void;
  readonly onWsSend?: (connId: string, payload: string) => void;
  readonly onWsClose?: (connId: string) => void;
  readonly onPresentModelPicker?: (sessionId: string, propsJson: string) => void;
  readonly onUpdateModelPicker?: (sessionId: string, propsJson: string) => void;
  readonly onDismissModelPicker?: (sessionId: string) => void;
  readonly onOpenSourceSettings?: () => void;
  readonly onOpenQrScanner?: () => void;
  readonly onOpenExternalUrl?: (url: string) => void;
  readonly onCopyText?: (text: string) => void;
  readonly onNotifyAppearance?: (resolvedTheme: string, edgeHex: string, uiDensity: string) => void;
  readonly onSwitchToWebWorkbench?: (composerEngine: string, timelineEngine: string, activeServerUrl: string) => void;
  readonly onTestNotification?: (title: string, body: string) => void;
  readonly onHaptic?: (style: string) => void;
}

interface WorkbenchState {
  prefs: PersistedNativeWorkbenchState;
  viewportWidth: number;
  route: NativeRoute;
  sidebarExpanded: boolean;
  sidebarResizing: boolean;
  sidebarDragCollapsePreview: boolean;
  liveSidebarWidth: number | null;
  mobileDrawerOpen: boolean;
  mobileDrawerDragging: boolean;
  mobileDrawerDragX: number;
  sidebarDestination: "context" | "applications" | "settings";
  sidebarSearchQuery: string;
  sidebarAccessScope: "recent" | "private";
  sidebarServerFilter: string;
  collapsedSections: Readonly<Record<string, boolean>>;
  activeRowMenuKey: string | null;
  usageOpen: boolean;
  searchModalOpen: boolean;
  searchModalQuery: string;
  searchSelectedIndex: number;
  renameTargetKey: string | null;
  renameDraftTitle: string;
  deleteTargetKey: string | null;
  servers: readonly NativeServerProfile[];
  modelsByServer: Readonly<Record<string, readonly NativeModelEntry[]>>;
  threadsByKey: Readonly<Record<string, NativeThreadRecord>>;
  threadOrder: readonly string[];
  composerDraftByKey: Readonly<Record<string, string>>;
  composerErrorByKey: Readonly<Record<string, string>>;
  composerBufferSeq: number;
  composerPermissionsOpen: boolean;
  composerReplyQuote: string | null;
  queuedPromptsByKey: Readonly<Record<string, readonly string[]>>;
  scrollToBottomSeq: number;
  modelPickerOpen: boolean;
  modelPickerLayer: "models" | "effort";
  modelPickerQuery: string;
  serverFormPending: boolean;
  serverFormError: string | undefined;
  serverFormSuccess: string | undefined;
  primaryRateWindow: NativeRateWindow | null;
  secondaryRateWindow: NativeRateWindow | null;
  inboxTab: InboxTabId;
  inboxQuery: string;
  assetsTab: AssetTabId;
  assetsQuery: string;
  selectedPluginId: string | null;
  disabledPluginIds: Readonly<Record<string, boolean>>;
  rightPanelOpen: boolean;
  rightPanelMaximized: boolean;
  rightPanelActiveTab: "changes" | "plan" | null;
  diffReviewModal: {
    readonly conversationKey: string;
    readonly turnId: string | null;
    readonly selectedPath: string | null;
  } | null;
  remotePlugins: readonly PluginCatalogItem[];
  customPlugins: readonly PluginCatalogItem[];
  pendingRemovePluginId: string | null;
  remoteSkills: readonly AssetLibraryItem[];
  remoteEnvironments: readonly AssetEnvironmentItem[];
  customConnections: readonly AssetConnectionItem[];
  assetsEditor: {
    readonly kind: "environment" | "connection";
    readonly id: string | null;
    readonly name: string;
    readonly apiUrl: string;
    readonly apiKey: string;
  } | null;
  remoteAssistants: readonly AssistantActorCardItem[];
  pausedAssistantIds: Readonly<Record<string, boolean>>;
  assistantEditor: {
    readonly id: string;
    readonly name: string;
    readonly duties: string;
    readonly envId: string;
  } | null;
  assistantMemoryModal: {
    readonly id: string;
    readonly mode: "facts" | "documents";
    readonly query: string;
    readonly kindFilter: string;
    readonly selectedRowId: string | null;
  } | null;
}

function coerceBool(val: unknown, fallback: boolean): boolean {
  if (val === undefined || val === null) return fallback;
  return Boolean(val);
}

function asObj(val: unknown): Record<string, unknown> | null {
  return typeof val === "object" && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

export class MobileNativeWorkbenchApp extends StatefulComponent<
  MobileNativeWorkbenchAppProps,
  WorkbenchState
> {
  private lastAckedSeq = 0;
  private lastShortcutSeq = -1;
  private clientSeq = 1;
  private readonly rpc = new HeadlessJsonRpcMultiplexer({
    sendFrame: (connId, frameJson) => {
      this.viewModel.onWsSend?.(connId, frameJson);
    },
    closeSocket: (connId) => {
      this.viewModel.onWsClose?.(connId);
    },
    onServerRequest: (serverId, requestId, method, params) => {
      this.handleServerInboundRequest(serverId, requestId, method, params);
    },
    onNotification: (serverId, method, params) => {
      this.handleServerNotification(serverId, method, params);
    },
  });
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly sessionKernel = new PortableSessionStateMachine();
  private pendingReprojectByKey = new Map<
    string,
    { serverId: string; threadId: string; running: boolean; activeTurnId: string | null }
  >();
  private reprojectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastProjectedAppearanceKey = "";
  private localDraftSeq = 1;
  private sidebarDragStartWidth = 288;
  private sidebarDragStartAbsX = 0;
  private drawerDragStartAbsX = 0;

  state: WorkbenchState = {
    prefs: parsePersistedWorkbenchState(undefined, undefined),
    viewportWidth: 1024,
    route: { kind: "welcome" },
    sidebarExpanded: true,
    sidebarResizing: false,
    sidebarDragCollapsePreview: false,
    liveSidebarWidth: null,
    mobileDrawerOpen: false,
    mobileDrawerDragging: false,
    mobileDrawerDragX: 0,
    sidebarDestination: "context",
    sidebarSearchQuery: "",
    sidebarAccessScope: "recent",
    sidebarServerFilter: "all",
    collapsedSections: {},
    activeRowMenuKey: null,
    usageOpen: false,
    searchModalOpen: false,
    searchModalQuery: "",
    searchSelectedIndex: 0,
    renameTargetKey: null,
    renameDraftTitle: "",
    deleteTargetKey: null,
    servers: [],
    modelsByServer: {},
    threadsByKey: {},
    threadOrder: [],
    composerDraftByKey: {},
    composerErrorByKey: {},
    composerBufferSeq: 1,
    composerPermissionsOpen: false,
    composerReplyQuote: null,
    queuedPromptsByKey: {},
    scrollToBottomSeq: 0,
    modelPickerOpen: false,
    modelPickerLayer: "models",
    modelPickerQuery: "",
    serverFormPending: false,
    serverFormError: undefined,
    serverFormSuccess: undefined,
    primaryRateWindow: null,
    secondaryRateWindow: null,
    inboxTab: "groups",
    inboxQuery: "",
    assetsTab: "environments",
    assetsQuery: "",
    selectedPluginId: null,
    disabledPluginIds: {},
    rightPanelOpen: false,
    rightPanelMaximized: false,
    rightPanelActiveTab: null,
    diffReviewModal: null,
    remotePlugins: [],
    customPlugins: [],
    pendingRemovePluginId: null,
    remoteSkills: [],
    remoteEnvironments: [],
    customConnections: [],
    assetsEditor: null,
    remoteAssistants: [],
    pausedAssistantIds: {},
    assistantEditor: null,
    assistantMemoryModal: null,
  };

  onCreate(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const prefs = parsePersistedWorkbenchState(vm.initialPersistedJson, vm.systemLocale);
    const servers: NativeServerProfile[] = prefs.servers.map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      status: "disconnected",
    }));

    const initialDraftKey = "local:draft-1";
    const copy = resolveNativeAppCopy(prefs.locale);
    const initialDraft: NativeThreadRecord = {
      key: initialDraftKey,
      hostId: prefs.activeServerId ?? "local",
      threadId: "draft-1",
      isLocalDraft: true,
      title: copy.chat.draftTitle,
      preview: "",
      updatedAtMs: Date.now(),
      items: [],
    };

    const rawHint = vm.initialRouteHint ?? "";
    const hintParts = rawHint.split("@");
    const routeHint = hintParts[0] ?? "";
    const themeHint = hintParts[1];
    const resolvedInitialPrefs: PersistedNativeWorkbenchState = themeHint
      ? { ...prefs, themeId: normalizeNativeThemeId(themeHint) }
      : prefs;

    const startInChat = resolvedInitialPrefs.onboarded || servers.length > 0;
    let initialRoute: NativeRoute = startInChat
      ? { kind: "conversation", conversationKey: initialDraftKey }
      : { kind: "welcome" };
    if (routeHint === "conversation") {
      initialRoute = { kind: "conversation", conversationKey: initialDraftKey };
    } else if (routeHint === "settings:appearance") {
      initialRoute = { kind: "settings", section: "appearance" };
    } else if (routeHint === "settings:chat") {
      initialRoute = { kind: "settings", section: "chat" };
    }
    this.state = {
      ...this.state,
      prefs: resolvedInitialPrefs,
      viewportWidth: vm.viewportWidth && vm.viewportWidth > 0 ? vm.viewportWidth : 1024,
      servers,
      sidebarDestination:
        routeHint === "settings:appearance" || routeHint === "settings:chat"
          ? "settings"
          : "context",
      threadsByKey: { [initialDraftKey]: initialDraft },
      threadOrder: [initialDraftKey],
      route: initialRoute,
    };

    this.sessionKernel.hydrateOutbox(resolvedInitialPrefs.outbox ?? []);
    this.syncEnvironmentAndTheme(resolvedInitialPrefs);
    this.consumeHostSignals();

    for (const srv of servers) {
      this.connectToServerProfile(srv.id, srv.url, srv.name, false);
    }
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    if (
      this.viewModel.viewportWidth &&
      this.viewModel.viewportWidth > 0 &&
      Math.abs(this.viewModel.viewportWidth - this.state.viewportWidth) > 1
    ) {
      this.setState({ viewportWidth: this.viewModel.viewportWidth });
    }
    this.syncEnvironmentAndTheme(this.state.prefs);
    this.consumeHostSignals();
  }

  onDestroy(): void {
    if (this.reprojectTimer !== null) {
      clearTimeout(this.reprojectTimer);
      this.reprojectTimer = null;
    }
    for (const timer of this.reconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    this.rpc.dispose();
    this.pendingReprojectByKey.clear();
  }

  private resolveDark(prefs: PersistedNativeWorkbenchState = this.state.prefs): boolean {
    if (prefs.themeMode === "dark") return true;
    if (prefs.themeMode === "light") return false;
    return coerceBool(this.viewModel.systemDark, false);
  }

  private resolveTouch(prefs: PersistedNativeWorkbenchState = this.state.prefs): boolean {
    if (prefs.touchMode === "on") return true;
    if (prefs.touchMode === "off") return false;
    return coerceBool(this.viewModel.deviceTouchCapable, true);
  }

  private hasExplicitSafeAreaProps(): boolean {
    const vm = this.viewModel;
    return (
      vm.safeAreaTop !== undefined ||
      vm.safeAreaRight !== undefined ||
      vm.safeAreaBottom !== undefined ||
      vm.safeAreaLeft !== undefined ||
      vm.safeHeaderLeft !== undefined ||
      vm.safeHeaderRight !== undefined ||
      vm.safeHeaderTop !== undefined
    );
  }

  private getSidebarMaxWidth(): number {
    return Math.max(240, Math.min(520, Math.round(this.state.viewportWidth - 360)));
  }

  private clampSidebarWidth(rawWidth: number): number {
    return Math.round(Math.max(240, Math.min(this.getSidebarMaxWidth(), rawWidth)));
  }

  private getEffectiveSidebarWidth(): number {
    if (this.state.liveSidebarWidth !== null) {
      return this.state.liveSidebarWidth;
    }
    return this.clampSidebarWidth(this.state.prefs.sidebarWidth || 288);
  }

  private handleSidebarResizeDrag = (ev: DragEvent): void => {
    const absX = typeof ev.absoluteX === "number" ? ev.absoluteX : undefined;
    if (ev.state === TouchEventState.Started) {
      this.sidebarDragStartWidth = this.getEffectiveSidebarWidth();
      this.sidebarDragStartAbsX = absX ?? 0;
      triggerHaptic("selection");
      this.setState({
        sidebarResizing: true,
        sidebarDragCollapsePreview: false,
        liveSidebarWidth: this.sidebarDragStartWidth,
      });
      return;
    }

    const dx = absX !== undefined ? absX - this.sidebarDragStartAbsX : ev.deltaX;
    const rawWidth = this.sidebarDragStartWidth + dx;
    const maxWidth = this.getSidebarMaxWidth();
    const collapseThreshold = 130;

    if (ev.state === TouchEventState.Changed) {
      const willCollapse = rawWidth < collapseThreshold;
      if (willCollapse !== this.state.sidebarDragCollapsePreview) {
        triggerHaptic("light");
      }
      const nextWidth = willCollapse
        ? Math.round(Math.max(204, 240 - (240 - rawWidth) * 0.28))
        : Math.round(Math.max(240, Math.min(maxWidth, rawWidth)));
      if (
        nextWidth !== this.state.liveSidebarWidth ||
        willCollapse !== this.state.sidebarDragCollapsePreview
      ) {
        this.setState({
          liveSidebarWidth: nextWidth,
          sidebarDragCollapsePreview: willCollapse,
        });
      }
      return;
    }

    // Ended
    const shouldCollapse =
      rawWidth < collapseThreshold || (dx < -48 && ev.velocityX < -650);
    if (shouldCollapse) {
      triggerHaptic("light");
      this.animate({ stiffness: 380, damping: 34, beginFromCurrentState: true }, () => {
        this.setState({
          sidebarExpanded: false,
          sidebarResizing: false,
          sidebarDragCollapsePreview: false,
          liveSidebarWidth: null,
        });
      });
      return;
    }

    const committedWidth = Math.round(Math.max(240, Math.min(maxWidth, rawWidth)));
    this.setState({
      sidebarResizing: false,
      sidebarDragCollapsePreview: false,
      liveSidebarWidth: null,
    });
    if (committedWidth !== this.state.prefs.sidebarWidth) {
      this.updatePrefs({ sidebarWidth: committedWidth });
    }
  };

  private handleCollapsedEdgeDrag = (ev: DragEvent): void => {
    if (ev.state === TouchEventState.Started) {
      this.drawerDragStartAbsX = typeof ev.absoluteX === "number" ? ev.absoluteX : 0;
      return;
    }
    const dx =
      typeof ev.absoluteX === "number"
        ? ev.absoluteX - this.drawerDragStartAbsX
        : ev.deltaX;
    if (this.isWideSplitLayout()) {
      if (ev.state === TouchEventState.Ended && (dx > 40 || (dx > 16 && ev.velocityX > 420))) {
        triggerHaptic("light");
        this.animate({ stiffness: 360, damping: 32, beginFromCurrentState: true }, () => {
          this.setState({ sidebarExpanded: true });
        });
      }
      return;
    }

    // Compact mobile drawer interactive drag-open
    if (ev.state === TouchEventState.Changed) {
      const clampedOffset = Math.max(-296, Math.min(0, -296 + Math.max(0, dx)));
      if (!this.state.mobileDrawerOpen && dx > 8) {
        this.setState({
          mobileDrawerOpen: true,
          mobileDrawerDragging: true,
          mobileDrawerDragX: clampedOffset,
        });
      } else if (this.state.mobileDrawerDragging) {
        this.setState({ mobileDrawerDragX: clampedOffset });
      }
      return;
    }

    if (this.state.mobileDrawerOpen) {
      const shouldKeepOpen = dx > 84 || (dx > 24 && ev.velocityX > 420);
      if (shouldKeepOpen) {
        triggerHaptic("selection");
      }
      this.animate({ stiffness: 380, damping: 34, beginFromCurrentState: true }, () => {
        this.setState({
          mobileDrawerOpen: shouldKeepOpen,
          mobileDrawerDragging: false,
          mobileDrawerDragX: 0,
        });
      });
    }
  };

  private handleMobileDrawerDrag = (ev: DragEvent): void => {
    if (ev.state === TouchEventState.Started) {
      this.drawerDragStartAbsX = typeof ev.absoluteX === "number" ? ev.absoluteX : 0;
      this.setState({ mobileDrawerDragging: true, mobileDrawerDragX: 0 });
      return;
    }
    const dx =
      typeof ev.absoluteX === "number"
        ? ev.absoluteX - this.drawerDragStartAbsX
        : ev.deltaX;
    if (ev.state === TouchEventState.Changed) {
      const nextX = Math.max(-296, Math.min(0, dx));
      if (nextX !== this.state.mobileDrawerDragX) {
        this.setState({ mobileDrawerDragX: nextX });
      }
      return;
    }
    const shouldClose = dx < -76 || (dx < -24 && ev.velocityX < -450);
    if (shouldClose) {
      triggerHaptic("light");
    }
    this.animate({ stiffness: 380, damping: 34, beginFromCurrentState: true }, () => {
      this.setState({
        mobileDrawerOpen: !shouldClose,
        mobileDrawerDragging: false,
        mobileDrawerDragX: 0,
      });
    });
  };

  private getShellSafeAreaAllocation(): SplitShellSafeAreaAllocation {
    const { touch, safeArea } = resolveEnvironment(this);
    const resolved = resolveWindowSafeArea(this.viewModel, safeArea);
    return allocateSplitShellSafeArea(resolved, {
      splitSidebarVisible: this.isWideSplitLayout() && this.state.sidebarExpanded,
      sidebarWidth: this.getEffectiveSidebarWidth(),
      baseHeaderInsetX: 12,
      headerControlClearanceGap: 6,
      headerControlButtonHeight: touch ? 42 : 32,
    });
  }

  private syncEnvironmentAndTheme(prefs: PersistedNativeWorkbenchState): {
    readonly dark: boolean;
    readonly touch: boolean;
    readonly shell: NativeShellMaterial;
    readonly sidebarBg: string;
    readonly edgeHex: string;
  } {
    const dark = this.resolveDark(prefs);
    const touch = this.resolveTouch(prefs);
    const applied = applyNativeWorkbenchTheme(prefs.themeId, dark);
    setValdiTouchDensity(touch);
    provideValdiEnvironment(this, {
      touch,
      dark,
      ...(this.hasExplicitSafeAreaProps()
        ? { safeArea: resolveWindowSafeArea(this.viewModel) }
        : {}),
    });

    const projKey = `${dark ? "dark" : "light"}|${applied.edgeBackgroundHex}|${touch ? "touch" : "compact"}`;
    if (projKey !== this.lastProjectedAppearanceKey) {
      this.lastProjectedAppearanceKey = projKey;
      this.viewModel.onNotifyAppearance?.(
        dark ? "dark" : "light",
        applied.edgeBackgroundHex,
        touch ? "touch" : "compact",
      );
    }
    return {
      dark,
      touch,
      shell: applied.shell,
      sidebarBg: applied.sidebarBg,
      edgeHex: applied.edgeBackgroundHex,
    };
  }

  private updatePrefs(patch: Partial<PersistedNativeWorkbenchState>): void {
    const nextPrefs: PersistedNativeWorkbenchState = {
      ...this.state.prefs,
      ...patch,
    };
    this.syncEnvironmentAndTheme(nextPrefs);
    this.setState({ prefs: nextPrefs });
    if (this.state.modelPickerOpen) {
      this.pushModelPickerPropsToHost();
    }
    try {
      this.viewModel.onSavePersistedState?.(JSON.stringify(nextPrefs));
    } catch {
      // Ignore serialization errors
    }
  }

  private consumeHostSignals(): void {
    const vm = this.viewModel;
    if (vm.shortcutSeq !== undefined && vm.shortcutSeq !== this.lastShortcutSeq && vm.shortcutCommand) {
      this.lastShortcutSeq = vm.shortcutSeq;
      this.handleKeyboardShortcut(vm.shortcutCommand);
    }

    if (!vm.pendingEventsJson) return;
    let events: NativeHostInboundEvent[] = [];
    try {
      const parsed = JSON.parse(vm.pendingEventsJson);
      if (Array.isArray(parsed)) {
        events = parsed as NativeHostInboundEvent[];
      }
    } catch {
      return;
    }
    if (events.length === 0) return;

    let maxSeq = this.lastAckedSeq;
    for (const ev of events) {
      if (typeof ev.seq !== "number" || ev.seq <= this.lastAckedSeq) continue;
      if (ev.seq > maxSeq) maxSeq = ev.seq;
      this.dispatchHostEvent(ev);
    }
    if (maxSeq > this.lastAckedSeq) {
      this.lastAckedSeq = maxSeq;
      vm.onAckEvents?.(maxSeq);
    }
  }

  private handleKeyboardShortcut(cmd: string): void {
    if (cmd === "new-chat") {
      this.startNewDraftConversation();
    } else if (cmd === "search") {
      this.setState({ searchModalOpen: !this.state.searchModalOpen, searchModalQuery: "", searchSelectedIndex: 0 });
    } else if (cmd === "toggle-sidebar") {
      if (this.isWideSplitLayout()) {
        this.setState({ sidebarExpanded: !this.state.sidebarExpanded });
      } else {
        this.setState({ mobileDrawerOpen: !this.state.mobileDrawerOpen });
      }
    } else if (cmd === "settings") {
      this.openSettingsSection("appearance");
    }
  }

  private dispatchHostEvent(ev: NativeHostInboundEvent): void {
    switch (ev.type) {
      case "ws-open": {
        const serverId = this.rpc.getServerId(ev.connId);
        if (!serverId) return;
        this.handleServerSocketOpen(serverId);
        break;
      }
      case "ws-message": {
        this.rpc.handleMessage(ev.connId, ev.data);
        break;
      }
      case "ws-close":
      case "ws-error": {
        const errText = ev.type === "ws-error" ? ev.message : ev.reason;
        const serverId = this.rpc.handleDisconnect(ev.connId, errText || "Socket closed");
        if (!serverId) return;
        this.setServerStatus(serverId, ev.type === "ws-error" ? "error" : "disconnected", errText);
        if (this.state.serverFormPending) {
          this.setState({
            serverFormPending: false,
            serverFormError: errText || "Connection failed",
          });
        } else {
          this.scheduleServerReconnect(serverId);
        }
        break;
      }
      case "model-picker-action": {
        this.handleModelPickerSheetAction(ev.action, ev.value ?? "");
        break;
      }
      case "model-picker-dismissed": {
        this.setState({ modelPickerOpen: false });
        break;
      }
      case "pair-server": {
        if (ev.url) {
          this.connectAndSaveServerUrl(ev.url, ev.name ?? "");
        }
        break;
      }
    }
  }

  private setServerStatus(
    serverId: string,
    status: NativeServerProfile["status"],
    lastError?: string,
  ): void {
    const nextServers = this.state.servers.map((s) =>
      s.id === serverId ? { ...s, status, lastError } : s,
    );
    this.setState({ servers: nextServers });
  }

  private scheduleServerReconnect(serverId: string): void {
    const srv = this.state.servers.find((s) => s.id === serverId);
    if (!srv || !this.viewModel.onWsConnect) return;
    const prevTimer = this.reconnectTimers.get(serverId);
    if (prevTimer) clearTimeout(prevTimer);
    const delayMs = this.rpc.nextReconnectDelayMs(serverId);
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(serverId);
      if (this.isDestroyed()) return;
      const latest = this.state.servers.find((s) => s.id === serverId);
      if (!latest || latest.status === "connected" || latest.status === "connecting") return;
      this.connectToServerProfile(latest.id, latest.url, latest.name, false);
    }, delayMs);
    this.reconnectTimers.set(serverId, timer);
  }

  private connectAndSaveServerUrl(rawUrl: string, rawName: string): void {
    const classified = classifyConnectInput(rawUrl, rawName);
    if (classified.kind === "cloud-relay") {
      this.setState({
        serverFormPending: false,
        serverFormError: undefined,
        serverFormSuccess: undefined,
      });
      if (this.viewModel.onSwitchToWebWorkbench) {
        this.viewModel.onSwitchToWebWorkbench("valdi", "valdi", classified.match.rawUrl);
      } else {
        this.viewModel.onOpenExternalUrl?.(classified.match.rawUrl);
      }
      return;
    }
    if (classified.kind === "self-hosted") {
      this.viewModel.onOpenSourceSettings?.();
      return;
    }
    if (classified.kind === "invalid") {
      this.setState({
        serverFormPending: false,
        serverFormError: classified.error,
        serverFormSuccess: undefined,
      });
      return;
    }

    const existing = this.state.servers.find((s) => s.url === classified.wsUrl);
    const serverId = existing ? existing.id : `srv-${Date.now()}`;
    const displayName = rawName.trim() || existing?.name || classified.displayName;

    const nextServerList: NativeServerProfile[] = existing
      ? this.state.servers.map((s) =>
          s.id === serverId ? { ...s, name: displayName, url: classified.wsUrl, status: "connecting", lastError: undefined } : s,
        )
      : [
          ...this.state.servers,
          { id: serverId, name: displayName, url: classified.wsUrl, status: "connecting" },
        ];

    this.setState({
      servers: nextServerList,
      serverFormPending: true,
      serverFormError: undefined,
      serverFormSuccess: undefined,
    });

    this.updatePrefs({
      onboarded: true,
      activeServerId: serverId,
      servers: nextServerList.map((s) => ({ id: s.id, name: s.name, url: s.url })),
    });

    this.connectToServerProfile(serverId, classified.wsUrl, displayName, true);
  }

  private connectToServerProfile(
    serverId: string,
    wsUrl: string,
    _name: string,
    fromUserForm: boolean,
  ): void {
    const prevTimer = this.reconnectTimers.get(serverId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.reconnectTimers.delete(serverId);
    }
    const connId = `${serverId}-${Date.now()}-${++this.clientSeq}`;
    this.sessionKernel.beginConnectionGeneration(serverId);
    this.sessionKernel.invalidateCatalogDigest(serverId);
    this.rpc.bindConnection(serverId, connId);
    this.setServerStatus(serverId, "connecting");
    if (!this.viewModel.onWsConnect) {
      if (fromUserForm) {
        this.setState({ serverFormPending: false });
      }
      return;
    }
    this.viewModel.onWsConnect(connId, wsUrl);
  }

  private sendRpcRequest(serverId: string, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.viewModel.onWsSend) {
      return Promise.reject(new Error("Socket not connected"));
    }
    return this.rpc.request(serverId, method, params);
  }

  private sendRpcNotification(serverId: string, method: string, params: Record<string, unknown>): void {
    this.rpc.notify(serverId, method, params);
  }

  private sendRpcResponse(serverId: string, requestId: string | number, result: Record<string, unknown>): void {
    this.rpc.respond(serverId, requestId, result);
  }

  private handleServerSocketOpen(serverId: string): void {
    const generation = this.sessionKernel.getConnectionGeneration(serverId);
    void this.sendRpcRequest(serverId, "initialize", {
      clientInfo: { name: "opencraft-valdi-native", version: "0.3.0" },
      capabilities: { experimentalApi: true },
    })
      .then(() => {
        if (!this.sessionKernel.isCurrentGeneration(serverId, generation)) return;
        this.rpc.markConnected(serverId);
        this.sendRpcNotification(serverId, "initialized", {});
        this.setServerStatus(serverId, "connected");
        const copy = resolveNativeAppCopy(this.state.prefs.locale);
        if (this.state.serverFormPending) {
          this.setState({
            serverFormPending: false,
            serverFormError: undefined,
            serverFormSuccess: copy.settings.server.statusConnected,
          });
        }
        this.refreshServerCatalog(serverId);
        // Auto-resume active open thread on reconnect
        if (this.state.route.kind === "conversation") {
          const openThread = this.state.threadsByKey[this.state.route.conversationKey];
          if (openThread && !openThread.isLocalDraft && openThread.hostId === serverId) {
            this.openConversationThread(serverId, openThread.threadId);
          }
        }
        // Drain durable offline outbox FIFO
        const drained = this.sessionKernel.drainOutboxForServer(serverId);
        if (drained.length > 0) {
          this.updatePrefs({ outbox: this.sessionKernel.getAllOutbox() });
          for (const entry of drained) {
            this.executePromptOnConversation(entry.conversationKey, entry.text);
          }
        }
      })
      .catch((err: unknown) => {
        if (!this.sessionKernel.isCurrentGeneration(serverId, generation)) return;
        const msg = err instanceof Error ? err.message : "Handshake failed";
        this.setServerStatus(serverId, "error", msg);
        if (this.state.serverFormPending) {
          this.setState({ serverFormPending: false, serverFormError: msg });
        }
      });
  }

  private refreshServerCatalog(serverId: string): void {
    void this.sendRpcRequest(serverId, "model/list", {}).then((res) => {
      const rec = asObj(res);
      const data = rec && Array.isArray(rec.data) ? rec.data : [];
      const parsedModels: NativeModelEntry[] = [];
      for (const item of data) {
        const m = asObj(item);
        if (!m) continue;
        const id = typeof m.model === "string" ? m.model : typeof m.id === "string" ? m.id : "";
        if (!id) continue;
        const label = typeof m.displayName === "string" && m.displayName ? m.displayName : id;
        const effortsRaw = Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : [];
        const efforts: string[] = [];
        for (const e of effortsRaw) {
          if (typeof e === "string") efforts.push(e);
          else if (asObj(e) && typeof asObj(e)!.reasoningEffort === "string") {
            efforts.push(asObj(e)!.reasoningEffort as string);
          }
        }
        parsedModels.push({
          id,
          label,
          description: typeof m.description === "string" ? m.description : undefined,
          efforts: efforts.length > 0 ? efforts : ["low", "medium", "high"],
          defaultEffort: typeof m.defaultReasoningEffort === "string" ? m.defaultReasoningEffort : "medium",
          supportsFast: true,
        });
      }
      if (parsedModels.length > 0) {
        this.setState({
          modelsByServer: {
            ...this.state.modelsByServer,
            [serverId]: parsedModels,
          },
        });
        if (this.state.modelPickerOpen) {
          this.pushModelPickerPropsToHost();
        }
      }
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "thread/list", { limit: 50 }).then((res) => {
      this.ingestThreadListResponse(serverId, res, false);
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "thread/list", { archived: true, limit: 30 }).then((res) => {
      this.ingestThreadListResponse(serverId, res, true);
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "account/rateLimits/read", {}).then((res) => {
      const rec = asObj(res);
      const limits = rec ? asObj(rec.rateLimits) ?? rec : null;
      if (!limits) return;
      const p = asObj(limits.primary);
      const s = asObj(limits.secondary);
      this.setState({
        primaryRateWindow: p && typeof p.usedPercent === "number" ? { usedPercent: p.usedPercent } : null,
        secondaryRateWindow: s && typeof s.usedPercent === "number" ? { usedPercent: s.usedPercent } : null,
      });
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "skills/list", {}).then((res) => {
      const rec = asObj(res);
      const rawData = rec && Array.isArray(rec.data) ? rec.data : [];
      const skills: AssetLibraryItem[] = [];
      for (const entry of rawData) {
        const group = asObj(entry);
        const list = group && Array.isArray(group.skills) ? group.skills : [entry];
        for (const item of list) {
          const sk = asObj(item);
          if (!sk) continue;
          const name = typeof sk.name === "string" ? sk.name : "";
          if (!name) continue;
          skills.push({
            id: typeof sk.path === "string" ? sk.path : name,
            name,
            summary: typeof sk.description === "string" ? sk.description : "",
            compatibleText: "AppServer",
            verifiedText: sk.enabled === false ? "Disabled" : "Active",
          });
        }
      }
      if (skills.length > 0) {
        this.setState({ remoteSkills: skills });
      }
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "plugin/list", {}).then((res) => {
      const copy = resolveNativeAppCopy(this.state.prefs.locale);
      const pc = copy.settings.plugins;
      const rec = asObj(res);
      const data = rec && Array.isArray(rec.data) ? rec.data : Array.isArray(res) ? res : [];
      const items: PluginCatalogItem[] = [];
      for (const raw of data) {
        const p = asObj(raw);
        if (!p || typeof p.id !== "string") continue;
        const enabled = p.enabled !== false && !this.state.disabledPluginIds[p.id];
        items.push({
          id: p.id,
          name: typeof p.name === "string" && p.name ? p.name : p.id,
          version: typeof p.version === "string" ? p.version : "1.0.0",
          source: "installed",
          sourceLabel: pc.sourceInstalled,
          statusTone: enabled ? "active" : "inactive",
          statusLabel: enabled ? pc.activeStatus : pc.disabledStatus,
          description: typeof p.description === "string" ? p.description : "",
          metadata: typeof p.sourceUrl === "string" ? p.sourceUrl : p.id,
          icon: "puzzle",
          enabled,
          canManage: true,
          toggleLabel: enabled ? pc.disableLabel : pc.enableLabel,
          openDetailLabel: pc.detailGroupTitle,
        });
      }
      if (items.length > 0) {
        this.setState({ remotePlugins: items });
      }
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "actor/list", {}).then((res) => {
      const copy = resolveNativeAppCopy(this.state.prefs.locale);
      const ac = copy.settings.apps;
      const rec = asObj(res);
      const data = rec && Array.isArray(rec.data) ? rec.data : Array.isArray(res) ? res : [];
      const actors: AssistantActorCardItem[] = [];
      for (const raw of data) {
        const a = asObj(raw);
        if (!a || typeof a.id !== "string") continue;
        const paused = Boolean(a.paused) || Boolean(this.state.pausedAssistantIds[a.id]);
        actors.push({
          id: a.id,
          title: typeof a.displayName === "string" && a.displayName ? a.displayName : typeof a.name === "string" ? a.name : a.id,
          badgeText: "Server",
          statusText: paused ? copy.settings.plugins.disabledStatus : copy.settings.server.statusConnected,
          dutiesText: typeof a.duties === "string" ? a.duties : undefined,
          paused,
          primaryActionKind: paused ? "resume" : "chat",
          primaryActionLabel: ac.assistantsChat,
          memoryLabel: ac.assistantsMemory,
          settingsLabel: copy.sidebar.settings,
        });
      }
      if (actors.length > 0) {
        this.setState({ remoteAssistants: actors });
      }
    }).catch(() => {});

    void this.sendRpcRequest(serverId, "environment/list", {}).then((res) => {
      const rec = asObj(res);
      const data = rec && Array.isArray(rec.data) ? rec.data : Array.isArray(res) ? res : [];
      const envs: AssetEnvironmentItem[] = [];
      for (const raw of data) {
        const e = asObj(raw);
        if (!e || typeof e.id !== "string") continue;
        envs.push({
          id: e.id,
          name: typeof e.name === "string" && e.name ? e.name : e.id,
          description: typeof e.description === "string" ? e.description : "",
          source: e.source === "platform" ? "platform" : "personal",
          editable: e.source !== "platform",
        });
      }
      if (envs.length > 0) {
        this.setState({ remoteEnvironments: envs });
      }
    }).catch(() => {});
  }

  private ingestThreadListResponse(serverId: string, res: unknown, archived: boolean): void {
    const rec = asObj(res);
    const data = rec && Array.isArray(rec.data) ? rec.data : [];
    if (data.length === 0) return;
    if (!this.sessionKernel.shouldIngestCatalog(serverId, archived, data)) return;

    const copy = resolveNativeAppCopy(this.state.prefs.locale);
    const nextMap: Record<string, NativeThreadRecord> = { ...this.state.threadsByKey };
    const nextOrder = [...this.state.threadOrder];

    for (const raw of data) {
      const t = asObj(raw);
      if (!t || typeof t.id !== "string") continue;
      const key = `${serverId}:${t.id}`;
      const existing = nextMap[key];
      const preview = typeof t.preview === "string" ? t.preview : existing?.preview ?? "";
      const rawTitle =
        (typeof t.name === "string" && t.name.trim()) ||
        (typeof t.title === "string" && t.title.trim()) ||
        (preview ? preview.split("\n")[0]!.slice(0, 48) : copy.chat.draftTitle);
      const updatedSec = typeof t.updatedAt === "number" ? t.updatedAt : Date.now() / 1000;
      const updatedAtMs = updatedSec > 1e12 ? updatedSec : updatedSec * 1000;

      nextMap[key] = {
        key,
        hostId: serverId,
        threadId: t.id,
        title: rawTitle,
        preview,
        updatedAtMs,
        archived,
        running: existing?.running ?? false,
        activeTurnId: existing?.activeTurnId ?? null,
        items: existing?.items ?? [],
        activeTodo: existing?.activeTodo ?? null,
        pendingInteraction: existing?.pendingInteraction ?? null,
      };
      if (!nextOrder.includes(key)) {
        nextOrder.push(key);
      }
    }

    nextOrder.sort((a, b) => (nextMap[b]?.updatedAtMs ?? 0) - (nextMap[a]?.updatedAtMs ?? 0));
    this.setState({ threadsByKey: nextMap, threadOrder: nextOrder });
  }

  private buildQuestionInteractionCard(
    requestId: string | number,
    questions: readonly HeadlessQuestionItemSpec[],
    stepIndex: number,
    drafts: Readonly<
      Record<string, { readonly selectedIds: readonly string[]; readonly otherText: string }>
    >,
    copy: NativeAppCopy,
  ): ChatValdiInteractionModel {
    const clampedIndex = Math.max(0, Math.min(questions.length - 1, stepIndex));
    const q = questions[clampedIndex]!;
    const draft = drafts[q.id] ?? { selectedIds: [], otherText: "" };
    const isLast = clampedIndex >= questions.length - 1;
    return {
      kind: "question",
      id: `question-${String(requestId)}-${q.id}`,
      requestId: String(requestId),
      state: "pending",
      stepLabel: questions.length > 1 ? `${clampedIndex + 1} / ${questions.length}` : null,
      header: q.header ?? null,
      prompt: q.prompt,
      detail: null,
      multiSelect: q.multiSelect,
      options: q.options.map((opt) => ({
        id: opt.id,
        label: opt.label,
        description: opt.description ?? null,
        selected: draft.selectedIds.includes(opt.id),
      })),
      allowOther: q.allowOther,
      otherValue: draft.otherText,
      canGoBack: clampedIndex > 0,
      isLastQuestion: isLast,
      submitLabel: copy.chat.labels.sendAnswer,
      disabled: false,
      submitting: false,
      error: null,
      settledSummary: null,
    };
  }

  private handleServerInboundRequest(
    serverId: string,
    requestId: string | number,
    method: string,
    params: Record<string, unknown>,
  ): void {
    const parsed = parseServerInboundInteraction(requestId, method, params);
    if (!parsed) return;
    const key = `${serverId}:${parsed.threadId}`;
    const thread = this.state.threadsByKey[key];
    if (!thread) return;
    const copy = resolveNativeAppCopy(this.state.prefs.locale);

    if (parsed.kind === "approval") {
      const model: ChatValdiInteractionModel = {
        kind: "approval",
        id: `approval-${String(requestId)}`,
        requestId: String(requestId),
        identityLabel: parsed.isElicitation
          ? "Ask permission"
          : parsed.isCommand
            ? "Terminal"
            : "Edit files",
        title: parsed.isElicitation
          ? copy.chat.approveAction
          : parsed.isCommand
            ? "Run command?"
            : "Apply file changes?",
        commandSubtitle: parsed.command,
        description: parsed.reason,
        details: [],
        state: "pending",
        disabled: false,
        submitting: false,
        error: null,
        allowOnce: true,
        allowDeny: true,
        allowAlways: !parsed.isElicitation,
        approveLabel: copy.chat.approveAction,
        scopedLabel: null,
        leadingNetworkLabel: null,
      };
      this.setState({
        threadsByKey: {
          ...this.state.threadsByKey,
          [key]: {
            ...thread,
            pendingInteraction: { rpcRequestId: requestId, method, model },
          },
        },
      });
      return;
    }

    if (parsed.kind === "question") {
      const drafts: Record<string, { readonly selectedIds: readonly string[]; readonly otherText: string }> = {};
      const model = this.buildQuestionInteractionCard(requestId, parsed.questions, 0, drafts, copy);
      this.setState({
        threadsByKey: {
          ...this.state.threadsByKey,
          [key]: {
            ...thread,
            pendingInteraction: {
              rpcRequestId: requestId,
              method,
              model,
              questionSpec: {
                questions: parsed.questions,
                stepIndex: 0,
                drafts,
              },
            },
          },
        },
      });
    }
  }

  private handleServerNotification(
    serverId: string,
    method: string,
    params: Record<string, unknown>,
  ): void {
    const generation = this.sessionKernel.getConnectionGeneration(serverId);
    const effect = this.sessionKernel.applyNotification(serverId, generation, method, params);
    if (effect.kind === "ignored") return;

    if (effect.kind === "rate-limits-updated") {
      this.setState({
        primaryRateWindow:
          effect.primaryUsedPercent !== null ? { usedPercent: effect.primaryUsedPercent } : this.state.primaryRateWindow,
        secondaryRateWindow:
          effect.secondaryUsedPercent !== null ? { usedPercent: effect.secondaryUsedPercent } : this.state.secondaryRateWindow,
      });
      return;
    }

    if (effect.kind === "thread-renamed") {
      const existing = this.state.threadsByKey[effect.key];
      if (existing) {
        this.setState({
          threadsByKey: {
            ...this.state.threadsByKey,
            [effect.key]: { ...existing, title: effect.title },
          },
        });
      }
      return;
    }

    if (effect.kind === "thread-updated") {
      if (effect.immediate) {
        this.reprojectThreadTurns(
          effect.key,
          serverId,
          effect.threadId,
          effect.state.running,
          effect.state.activeTurnId,
        );
        if (effect.turnCompleted) {
          this.flushNextQueuedPrompt(effect.key);
        }
      } else {
        this.scheduleReprojectThreadTurns(
          effect.key,
          serverId,
          effect.threadId,
          effect.state.running,
          effect.state.activeTurnId,
        );
      }
    }
  }

  private scheduleReprojectThreadTurns(
    key: string,
    serverId: string,
    threadId: string,
    running: boolean,
    activeTurnId: string | null,
  ): void {
    this.pendingReprojectByKey.set(key, { serverId, threadId, running, activeTurnId });
    if (this.reprojectTimer !== null) return;
    this.reprojectTimer = setTimeout(() => {
      this.reprojectTimer = null;
      if (this.isDestroyed()) return;
      const entries = Array.from(this.pendingReprojectByKey.entries());
      this.pendingReprojectByKey.clear();
      for (const [k, meta] of entries) {
        this.reprojectThreadTurns(k, meta.serverId, meta.threadId, meta.running, meta.activeTurnId);
      }
    }, 16);
  }

  private reprojectThreadTurns(
    key: string,
    serverId: string,
    threadId: string,
    running: boolean,
    activeTurnId: string | null,
  ): void {
    this.pendingReprojectByKey.delete(key);
    const copy = resolveNativeAppCopy(this.state.prefs.locale);
    const kernelState = this.sessionKernel.getThreadState(key);
    const turns = kernelState?.turns ?? [];
    const projected = projectServerTurnsToTimeline(key, turns, copy);
    const existing = this.state.threadsByKey[key];
    let activeTodo: ChatValdiResourceCard | null = existing?.activeTodo ?? null;
    if (kernelState && kernelState.planSteps.length > 0) {
      const doneCount = kernelState.planSteps.filter((i) => i.status === "complete").length;
      activeTodo = {
        kind: "todo",
        id: `${key}-todo`,
        summaryLabel: `${doneCount}/${kernelState.planSteps.length}`,
        explanation:
          kernelState.planSteps.find((i) => i.status === "in-progress")?.text ?? copy.chat.labels.writingPlan,
        compact: true,
        entries: kernelState.planSteps,
      };
    }
    const nextRecord: NativeThreadRecord = {
      key,
      hostId: serverId,
      threadId,
      title: kernelState?.titleOverride ?? existing?.title ?? copy.chat.draftTitle,
      preview: existing?.preview ?? "",
      updatedAtMs: Date.now(),
      archived: existing?.archived ?? false,
      running,
      activeTurnId,
      nextCursor: existing?.nextCursor ?? null,
      hasOlder: existing?.hasOlder ?? false,
      loadingOlder: false,
      readError: null,
      items: projected,
      activeTodo,
      pendingInteraction: running ? existing?.pendingInteraction ?? null : null,
    };
    const nextOrder = [key, ...this.state.threadOrder.filter((k) => k !== key)];
    this.setState({
      threadsByKey: { ...this.state.threadsByKey, [key]: nextRecord },
      threadOrder: nextOrder,
    });
  }

  private openConversationThread(hostId: string, threadId: string): void {
    const key = `${hostId}:${threadId}`;
    const existing = this.state.threadsByKey[key];
    this.setState({
      route: { kind: "conversation", conversationKey: key },
      mobileDrawerOpen: false,
      sidebarDestination: "context",
    });

    if (existing && !existing.isLocalDraft && this.rpc.hasConnection(hostId)) {
      const generation = this.sessionKernel.getConnectionGeneration(hostId);
      void this.sendRpcRequest(hostId, "thread/resume", { threadId }).catch(() => {});
      void this.sendRpcRequest(hostId, "thread/read", { threadId, includeTurns: true })
        .then((res) => {
          const page = parseThreadReadPage(res);
          const mergedState = this.sessionKernel.ingestAuthoritativeTurns(
            hostId,
            generation,
            threadId,
            page.turns,
          );
          if (!mergedState) return;
          const latest = this.state.threadsByKey[key];
          if (latest) {
            this.setState({
              threadsByKey: {
                ...this.state.threadsByKey,
                [key]: {
                  ...latest,
                  nextCursor: page.nextCursor,
                  hasOlder: page.hasOlder,
                  loadingOlder: false,
                },
              },
            });
          }
          this.reprojectThreadTurns(
            key,
            hostId,
            threadId,
            mergedState.running,
            mergedState.activeTurnId,
          );
        })
        .catch((err: unknown) => {
          if (!this.sessionKernel.isCurrentGeneration(hostId, generation)) return;
          const latest = this.state.threadsByKey[key];
          if (!latest) return;
          const errMsg = err instanceof Error ? err.message : "Failed to read thread";
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [key]: { ...latest, readError: errMsg },
            },
          });
        });
    }
  }

  private loadOlderThreadTurns(conversationKey: string): void {
    const thread = this.state.threadsByKey[conversationKey];
    if (
      !thread ||
      thread.isLocalDraft ||
      thread.loadingOlder ||
      !thread.hasOlder ||
      !thread.nextCursor ||
      !this.rpc.hasConnection(thread.hostId)
    ) {
      return;
    }
    const generation = this.sessionKernel.getConnectionGeneration(thread.hostId);
    this.setState({
      threadsByKey: {
        ...this.state.threadsByKey,
        [conversationKey]: { ...thread, loadingOlder: true },
      },
    });
    void this.sendRpcRequest(thread.hostId, "thread/read", {
      threadId: thread.threadId,
      includeTurns: true,
      cursor: thread.nextCursor,
    })
      .then((res) => {
        const page = parseThreadReadPage(res);
        const mergedState = this.sessionKernel.ingestAuthoritativeTurns(
          thread.hostId,
          generation,
          thread.threadId,
          page.turns,
          { prependOlder: true },
        );
        if (!mergedState) return;
        const latest = this.state.threadsByKey[conversationKey];
        if (latest) {
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: {
                ...latest,
                nextCursor: page.nextCursor,
                hasOlder: page.hasOlder,
                loadingOlder: false,
              },
            },
          });
        }
        this.reprojectThreadTurns(
          conversationKey,
          thread.hostId,
          thread.threadId,
          mergedState.running,
          mergedState.activeTurnId,
        );
      })
      .catch(() => {
        const latest = this.state.threadsByKey[conversationKey];
        if (latest) {
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: { ...latest, loadingOlder: false },
            },
          });
        }
      });
  }

  private startNewDraftConversation(): void {
    const copy = resolveNativeAppCopy(this.state.prefs.locale);
    this.localDraftSeq += 1;
    const draftId = `draft-${this.localDraftSeq}`;
    const hostId = this.getConnectedActiveServer()?.id ?? "local";
    const key = `local:${draftId}`;
    const record: NativeThreadRecord = {
      key,
      hostId,
      threadId: draftId,
      isLocalDraft: true,
      title: copy.chat.draftTitle,
      preview: "",
      updatedAtMs: Date.now(),
      items: [],
    };
    this.setState({
      threadsByKey: { ...this.state.threadsByKey, [key]: record },
      threadOrder: [key, ...this.state.threadOrder],
      route: { kind: "conversation", conversationKey: key },
      mobileDrawerOpen: false,
      sidebarDestination: "context",
      composerBufferSeq: this.state.composerBufferSeq + 1,
    });
    if (!this.state.prefs.onboarded) {
      this.updatePrefs({ onboarded: true });
    }
  }

  private openSettingsSection(
    section: Extract<NativeRoute, { readonly kind: "settings" }>["section"],
  ): void {
    this.setState({
      route: { kind: "settings", section },
      sidebarDestination: "settings",
      mobileDrawerOpen: false,
    });
  }

  private getConnectedActiveServer(): NativeServerProfile | null {
    const preferredId = this.state.prefs.activeServerId;
    if (preferredId) {
      const found = this.state.servers.find((s) => s.id === preferredId && s.status === "connected");
      if (found) return found;
    }
    return this.state.servers.find((s) => s.status === "connected") ?? null;
  }

  private getActiveModelsList(): readonly NativeModelEntry[] {
    const srv = this.getConnectedActiveServer();
    if (srv) {
      const serverModels = this.state.modelsByServer[srv.id];
      if (serverModels && serverModels.length > 0) return serverModels;
    }
    return PRESET_MODELS;
  }

  private getSelectedModel(): NativeModelEntry {
    const models = this.getActiveModelsList();
    return models.find((m) => m.id === this.state.prefs.selectedModelId) ?? models[0]!;
  }

  private buildModelPickerRawProps(): ModelPickerSurfaceProps {
    const copy = resolveNativeAppCopy(this.state.prefs.locale);
    const dark = this.resolveDark();
    const touch = this.resolveTouch();
    const models = this.getActiveModelsList();
    const activeModel = this.getSelectedModel();
    const query = this.state.modelPickerQuery.trim().toLowerCase();
    const filtered = query
      ? models.filter(
          (m) =>
            m.label.toLowerCase().includes(query) ||
            m.id.toLowerCase().includes(query) ||
            (m.description ?? "").toLowerCase().includes(query),
        )
      : models;

    const effortLabelMap: Record<string, string> = {
      low: copy.modelPicker.effortLow,
      medium: copy.modelPicker.effortMedium,
      high: copy.modelPicker.effortHigh,
      xhigh: copy.modelPicker.effortMax,
    };

    const connectedSrv = this.getConnectedActiveServer();
    const machineTabs =
      this.state.servers.length > 0
        ? this.state.servers.map((s) => ({
            id: s.id,
            label: s.name,
            badgeLabel:
              s.status === "connected"
                ? copy.settings.server.statusConnected
                : copy.settings.server.statusDisconnected,
            icon: "server" as const,
            activeTarget: s.id === (connectedSrv?.id ?? this.state.prefs.activeServerId),
          }))
        : [
            {
              id: "local",
              label: copy.sidebar.accountAnonymous,
              badgeLabel: "iPadOS",
              icon: "laptop" as const,
              activeTarget: true,
            },
          ];

    return {
      dark,
      touch,
      layer: this.state.modelPickerLayer,
      reasoningLabel: copy.modelPicker.reasoningLabel,
      activeEffortId: this.state.prefs.selectedEffortId,
      activeEffortDisplayLabel:
        effortLabelMap[this.state.prefs.selectedEffortId] ?? this.state.prefs.selectedEffortId,
      effortOptions: activeModel.efforts.map((id) => ({
        id,
        label: effortLabelMap[id] ?? id,
      })),
      currentModelLabel: activeModel.label,
      changeModelAriaLabel: copy.modelPicker.changeModelAria,
      fastModeAvailable: Boolean(activeModel.supportsFast),
      fastModeActive: this.state.prefs.fastMode,
      fastModeLabel: copy.modelPicker.fastModeLabel,
      canResetEffort: this.state.prefs.selectedEffortId !== activeModel.defaultEffort,
      resetEffortLabel: copy.modelPicker.resetEffortLabel,
      machineSectionLabel: copy.modelPicker.machineSectionLabel,
      machineTabs,
      selectedMachineId: connectedSrv?.id ?? this.state.prefs.activeServerId ?? "local",
      agentSectionLabel: copy.modelPicker.agentSectionLabel,
      agentTabs: [
        {
          id: "codex",
          label: "OpenCraft Agent",
          icon: "brandOpenCraft",
          currentConversation: true,
        },
      ],
      selectedAgentId: "codex",
      searchLabel: copy.modelPicker.searchLabel,
      clearSearchLabel: copy.modelPicker.clearSearchLabel,
      query: this.state.modelPickerQuery,
      modelsHeading: copy.modelPicker.modelsHeading,
      families: filtered.map((m) => ({
        id: m.id,
        label: m.label,
        backupLabel: m.description,
        selected: m.id === activeModel.id,
      })),
      emptySearchText: copy.modelPicker.emptySearchText,
      statusMessage: connectedSrv ? undefined : copy.modelPicker.offlineNotice,
      retryLabel: connectedSrv ? copy.modelPicker.retryLabel : undefined,
      configureLabel: connectedSrv ? undefined : copy.modelPicker.configureLabel,
      onSwitchToModels: () => {},
      onSelectEffort: () => {},
      onSelectMachine: () => {},
      onSelectAgent: () => {},
      onQueryChange: () => {},
      onSelectFamily: () => {},
    };
  }

  private openNativeModelPicker(): void {
    const nextLayer: "models" | "effort" = "models";
    this.setState({ modelPickerOpen: true, modelPickerLayer: nextLayer, modelPickerQuery: "" });
    const raw = this.buildModelPickerRawProps();
    this.viewModel.onPresentModelPicker?.("native-workbench-picker", JSON.stringify(raw));
  }

  private pushModelPickerPropsToHost(): void {
    if (!this.state.modelPickerOpen) return;
    const raw = this.buildModelPickerRawProps();
    this.viewModel.onUpdateModelPicker?.("native-workbench-picker", JSON.stringify(raw));
  }

  private handleModelPickerSheetAction(action: string, value: string): void {
    switch (action) {
      case "switch-to-models": {
        this.setState({ modelPickerLayer: "models" });
        this.pushModelPickerPropsToHost();
        break;
      }
      case "query-change": {
        this.setState({ modelPickerQuery: value });
        this.pushModelPickerPropsToHost();
        break;
      }
      case "select-family": {
        const models = this.getActiveModelsList();
        const chosen = models.find((m) => m.id === value);
        if (chosen) {
          const nextEffort = chosen.efforts.includes(this.state.prefs.selectedEffortId)
            ? this.state.prefs.selectedEffortId
            : chosen.defaultEffort;
          this.setState({ modelPickerLayer: "effort" });
          this.updatePrefs({ selectedModelId: chosen.id, selectedEffortId: nextEffort });
        }
        break;
      }
      case "select-effort": {
        if (value) {
          this.updatePrefs({ selectedEffortId: value });
          this.setState({ modelPickerOpen: false });
          this.viewModel.onDismissModelPicker?.("native-workbench-picker");
        }
        break;
      }
      case "toggle-fast-mode": {
        this.updatePrefs({ fastMode: !this.state.prefs.fastMode });
        break;
      }
      case "reset-effort": {
        const active = this.getSelectedModel();
        this.updatePrefs({ selectedEffortId: active.defaultEffort });
        break;
      }
      case "select-machine": {
        if (value && value !== "local") {
          this.updatePrefs({ activeServerId: value });
        }
        break;
      }
      case "retry": {
        const srv = this.getConnectedActiveServer();
        if (srv) this.refreshServerCatalog(srv.id);
        break;
      }
      case "configure": {
        this.setState({ modelPickerOpen: false });
        this.viewModel.onDismissModelPicker?.("native-workbench-picker");
        this.openSettingsSection("servers");
        break;
      }
    }
  }

  private setComposerError(conversationKey: string, errorText: string | null): void {
    const nextErrors = { ...this.state.composerErrorByKey };
    if (errorText) {
      nextErrors[conversationKey] = errorText;
    } else {
      delete nextErrors[conversationKey];
    }
    this.setState({ composerErrorByKey: nextErrors });
  }

  private restoreDraftOnFailure(conversationKey: string, promptText: string, errorText: string): void {
    const curDraft = (this.state.composerDraftByKey[conversationKey] ?? "").trim();
    const nextDraftMap = curDraft
      ? this.state.composerDraftByKey
      : { ...this.state.composerDraftByKey, [conversationKey]: promptText };
    const nextErrors = { ...this.state.composerErrorByKey, [conversationKey]: errorText };
    this.setState({
      composerDraftByKey: nextDraftMap,
      composerErrorByKey: nextErrors,
      composerBufferSeq: curDraft ? this.state.composerBufferSeq : this.state.composerBufferSeq + 1,
    });
  }

  private submitChatTurn(conversationKey: string): void {
    const rawDraft = (this.state.composerDraftByKey[conversationKey] ?? "").trim();
    if (!rawDraft) return;
    if (rawDraft === "/clear") {
      const nextErrors = { ...this.state.composerErrorByKey };
      delete nextErrors[conversationKey];
      this.setState({
        composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: "" },
        composerErrorByKey: nextErrors,
        composerBufferSeq: this.state.composerBufferSeq + 1,
      });
      this.startNewDraftConversation();
      return;
    }

    const existing = this.state.threadsByKey[conversationKey];
    if (!existing) return;

    const connectedSrv = this.getConnectedActiveServer();
    if (!connectedSrv) {
      const fallbackSrv =
        this.state.servers.find((s) => s.id === this.state.prefs.activeServerId) ??
        this.state.servers[0] ??
        null;
      const copy = resolveNativeAppCopy(this.state.prefs.locale);
      if (!fallbackSrv) {
        this.setComposerError(conversationKey, copy.modelPicker.offlineNotice);
        return;
      }
      // Configured server is offline/reconnecting: enqueue into durable session outbox for FIFO replay on reconnect!
      const quoteOffline = this.state.composerReplyQuote;
      const fullOfflinePrompt = quoteOffline
        ? `> ${quoteOffline.replace(/\n/g, "\n> ")}\n\n${rawDraft}`
        : rawDraft;
      const nextOutbox = this.sessionKernel.enqueueOutbox({
        id: `outbox-${Date.now()}-${++this.clientSeq}`,
        serverId: fallbackSrv.id,
        conversationKey,
        threadId: existing.threadId,
        isLocalDraft: Boolean(existing.isLocalDraft),
        text: fullOfflinePrompt,
        modelId: this.getSelectedModel().id,
        effort: this.state.prefs.selectedEffortId,
        permissionMode: this.state.prefs.permissionMode,
        createdAtMs: Date.now(),
      });
      const prevQueue = this.state.queuedPromptsByKey[conversationKey] ?? [];
      const nextErrors = { ...this.state.composerErrorByKey };
      delete nextErrors[conversationKey];
      this.setState({
        composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: "" },
        composerErrorByKey: nextErrors,
        composerBufferSeq: this.state.composerBufferSeq + 1,
        composerReplyQuote: null,
        queuedPromptsByKey: {
          ...this.state.queuedPromptsByKey,
          [conversationKey]: [...prevQueue, fullOfflinePrompt],
        },
      });
      this.updatePrefs({ outbox: nextOutbox });
      return;
    }

    const quote = this.state.composerReplyQuote;
    const fullPrompt = quote ? `> ${quote.replace(/\n/g, "\n> ")}\n\n${rawDraft}` : rawDraft;
    const nextErrors = { ...this.state.composerErrorByKey };
    delete nextErrors[conversationKey];

    this.setState({
      composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: "" },
      composerErrorByKey: nextErrors,
      composerBufferSeq: this.state.composerBufferSeq + 1,
      composerReplyQuote: null,
      scrollToBottomSeq: this.state.scrollToBottomSeq + 1,
    });

    if (existing.running && !this.state.prefs.immediateFollowUp) {
      const prevQueue = this.state.queuedPromptsByKey[conversationKey] ?? [];
      this.setState({
        queuedPromptsByKey: {
          ...this.state.queuedPromptsByKey,
          [conversationKey]: [...prevQueue, fullPrompt],
        },
      });
      return;
    }

    this.executePromptOnConversation(conversationKey, fullPrompt);
  }

  private flushNextQueuedPrompt(conversationKey: string): void {
    const queue = this.state.queuedPromptsByKey[conversationKey] ?? [];
    if (queue.length === 0) return;
    const [nextPrompt, ...rest] = queue;
    this.setState({
      queuedPromptsByKey: { ...this.state.queuedPromptsByKey, [conversationKey]: rest },
    });
    if (nextPrompt) {
      this.executePromptOnConversation(conversationKey, nextPrompt);
    }
  }

  private executePromptOnConversation(conversationKey: string, promptText: string): void {
    const thread = this.state.threadsByKey[conversationKey];
    if (!thread) return;
    const copy = resolveNativeAppCopy(this.state.prefs.locale);
    const connectedSrv = this.getConnectedActiveServer();

    if (!connectedSrv) {
      this.restoreDraftOnFailure(conversationKey, promptText, copy.modelPicker.offlineNotice);
      return;
    }

    const modelId = this.getSelectedModel().id;
    const effortId = this.state.prefs.selectedEffortId;
    const clientId = `cid-${Date.now()}-${++this.clientSeq}`;
    const approvalPolicy =
      this.state.prefs.permissionMode === "never"
        ? "never"
        : this.state.prefs.permissionMode === "auto-edit"
          ? "on-failure"
          : "on-request";

    if (thread.isLocalDraft) {
      void this.sendRpcRequest(connectedSrv.id, "thread/start", {
        model: modelId,
        approvalPolicy,
      })
        .then((res) => {
          const rec = asObj(res);
          const tObj = rec ? asObj(rec.thread) ?? rec : null;
          const newThreadId = tObj && typeof tObj.id === "string" ? tObj.id : `t-${Date.now()}`;
          const newKey = `${connectedSrv.id}:${newThreadId}`;
          const titleText = promptText.split("\n")[0]!.slice(0, 44) || copy.chat.draftTitle;
          const initTurnId = `turn-init-${Date.now()}`;
          const kernelState = this.sessionKernel.appendOptimisticUserTurn(
            connectedSrv.id,
            newThreadId,
            initTurnId,
            promptText,
          );
          const nextMap = { ...this.state.threadsByKey };
          delete nextMap[conversationKey];
          nextMap[newKey] = {
            key: newKey,
            hostId: connectedSrv.id,
            threadId: newThreadId,
            title: titleText,
            preview: promptText,
            updatedAtMs: Date.now(),
            running: true,
            activeTurnId: initTurnId,
            items: projectServerTurnsToTimeline(newKey, kernelState.turns, copy),
          };
          const nextOrder = [
            newKey,
            ...this.state.threadOrder.filter((k) => k !== conversationKey && k !== newKey),
          ];
          this.setState({
            threadsByKey: nextMap,
            threadOrder: nextOrder,
            route: { kind: "conversation", conversationKey: newKey },
          });
          return this.sendRpcRequest(connectedSrv.id, "turn/start", {
            threadId: newThreadId,
            input: [{ type: "text", text: promptText }],
            model: modelId,
            effort: effortId,
            clientId,
          }).catch((err: unknown) => {
            const errMsg = err instanceof Error ? err.message : copy.modelPicker.offlineNotice;
            this.restoreDraftOnFailure(newKey, promptText, errMsg);
          });
        })
        .catch((err: unknown) => {
          const errMsg = err instanceof Error ? err.message : copy.modelPicker.offlineNotice;
          this.restoreDraftOnFailure(conversationKey, promptText, errMsg);
        });
      return;
    }

    if (thread.running && thread.activeTurnId && this.state.prefs.immediateFollowUp) {
      const expectedTurnId = thread.activeTurnId;
      this.sessionKernel.applyNotification(
        connectedSrv.id,
        this.sessionKernel.getConnectionGeneration(connectedSrv.id),
        "item/started",
        {
          threadId: thread.threadId,
          turnId: expectedTurnId,
          item: {
            id: `u-${Date.now()}`,
            clientId,
            type: "userMessage",
            content: [{ type: "text", text: promptText }],
          },
        },
      );
      this.reprojectThreadTurns(conversationKey, connectedSrv.id, thread.threadId, true, expectedTurnId);
      void this.sendRpcRequest(connectedSrv.id, "turn/steer", {
        threadId: thread.threadId,
        expectedTurnId,
        input: [{ type: "text", text: promptText }],
        clientId,
      }).catch((steerErr: unknown) => {
        if (!isTurnSteerConflictError(steerErr)) {
          const errMsg = steerErr instanceof Error ? steerErr.message : copy.modelPicker.offlineNotice;
          this.restoreDraftOnFailure(conversationKey, promptText, errMsg);
          return;
        }
        return this.sendRpcRequest(connectedSrv.id, "turn/start", {
          threadId: thread.threadId,
          input: [{ type: "text", text: promptText }],
          model: modelId,
          effort: effortId,
          clientId,
        }).catch((err: unknown) => {
          const errMsg = err instanceof Error ? err.message : copy.modelPicker.offlineNotice;
          this.restoreDraftOnFailure(conversationKey, promptText, errMsg);
        });
      });
      return;
    }

    const tempTurnId = `turn-${Date.now()}`;
    this.sessionKernel.appendOptimisticUserTurn(
      connectedSrv.id,
      thread.threadId,
      tempTurnId,
      promptText,
    );
    this.reprojectThreadTurns(conversationKey, connectedSrv.id, thread.threadId, true, tempTurnId);
    void this.sendRpcRequest(connectedSrv.id, "turn/start", {
      threadId: thread.threadId,
      input: [{ type: "text", text: promptText }],
      model: modelId,
      effort: effortId,
      clientId,
    }).catch((err: unknown) => {
      const errMsg = err instanceof Error ? err.message : copy.modelPicker.offlineNotice;
      this.reprojectThreadTurns(conversationKey, connectedSrv.id, thread.threadId, false, null);
      this.restoreDraftOnFailure(conversationKey, promptText, errMsg);
    });
  }

  private handleNativeChatSurfaceAction(
    conversationKey: string,
    action: string,
    payloadJson: string,
  ): void {
    let payload: Record<string, unknown> = {};
    try {
      payload = asObj(JSON.parse(payloadJson)) ?? {};
    } catch {
      payload = {};
    }

    switch (action) {
      case "open-sidebar": {
        if (this.isWideSplitLayout()) {
          this.setState({ sidebarExpanded: !this.state.sidebarExpanded });
        } else {
          this.setState({ mobileDrawerOpen: true });
        }
        break;
      }
      case "new-chat": {
        this.startNewDraftConversation();
        break;
      }
      case "open-search": {
        this.setState({ searchModalOpen: true, searchModalQuery: "", searchSelectedIndex: 0 });
        break;
      }
      case "toggle-right-panel": {
        this.setState({ rightPanelOpen: !this.state.rightPanelOpen });
        break;
      }
      case "review-diff": {
        const turnId = typeof payload.turnId === "string" && payload.turnId ? payload.turnId : null;
        const selectedPath = typeof payload.path === "string" && payload.path ? payload.path : null;
        this.setState({
          diffReviewModal: {
            conversationKey,
            turnId,
            selectedPath,
          },
        });
        break;
      }
      case "open-host-picker": {
        this.openNativeModelPicker();
        break;
      }
      case "open-workspace-picker": {
        this.setState({
          route: { kind: "app", appId: "assets" },
          sidebarDestination: "applications",
        });
        break;
      }
      case "select-starter": {
        const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
        if (prompt) {
          this.setState({
            composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: prompt },
            composerBufferSeq: this.state.composerBufferSeq + 1,
          });
        }
        break;
      }
      case "composer-text-change": {
        const text = typeof payload.text === "string" ? payload.text : "";
        const nextErrors = { ...this.state.composerErrorByKey };
        if (nextErrors[conversationKey]) {
          delete nextErrors[conversationKey];
          this.setState({
            composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: text },
            composerErrorByKey: nextErrors,
          });
        } else {
          this.setState({
            composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: text },
          });
        }
        break;
      }
      case "composer-dismiss-error": {
        this.setComposerError(conversationKey, null);
        break;
      }
      case "composer-primary-action": {
        this.submitChatTurn(conversationKey);
        break;
      }
      case "composer-stop": {
        const thread = this.state.threadsByKey[conversationKey];
        if (thread && !thread.isLocalDraft && thread.activeTurnId) {
          void this.sendRpcRequest(thread.hostId, "turn/interrupt", {
            threadId: thread.threadId,
            turnId: thread.activeTurnId,
          }).catch(() => {});
        }
        if (thread) {
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: { ...thread, running: false, activeTurnId: null },
            },
          });
        }
        break;
      }
      case "composer-open-model-picker": {
        this.openNativeModelPicker();
        break;
      }
      case "composer-toggle-permissions": {
        this.setState({ composerPermissionsOpen: !this.state.composerPermissionsOpen });
        break;
      }
      case "composer-select-permission": {
        const id = typeof payload.id === "string" ? payload.id : "";
        if (id === "on-request" || id === "auto-edit" || id === "never") {
          this.setState({ composerPermissionsOpen: false });
          this.updatePrefs({ permissionMode: id });
        }
        break;
      }
      case "composer-insert-mention": {
        const cur = this.state.composerDraftByKey[conversationKey] ?? "";
        const next = cur.endsWith(" ") || cur.length === 0 ? `${cur}@` : `${cur} @`;
        this.setState({
          composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: next },
          composerBufferSeq: this.state.composerBufferSeq + 1,
        });
        break;
      }
      case "composer-select-suggestion": {
        const id = typeof payload.id === "string" ? payload.id : "";
        const cur = this.state.composerDraftByKey[conversationKey] ?? "";
        const next = id.startsWith("/")
          ? id
          : cur.replace(/(?:^|\s)@[A-Za-z0-9_./-]*$/, (m) => (m.startsWith(" ") ? ` ${id} ` : `${id} `));
        this.setState({
          composerDraftByKey: { ...this.state.composerDraftByKey, [conversationKey]: next },
          composerBufferSeq: this.state.composerBufferSeq + 1,
        });
        break;
      }
      case "composer-attach": {
        if (!this.getConnectedActiveServer()) {
          this.openSettingsSection("servers");
        }
        break;
      }
      case "composer-quote-text": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text) this.setState({ composerReplyQuote: text });
        break;
      }
      case "composer-cancel-reply": {
        this.setState({ composerReplyQuote: null });
        break;
      }
      case "composer-delete-queued":
      case "composer-withdraw-queued": {
        const id = typeof payload.id === "string" ? payload.id : "";
        const idx = Number.parseInt(id.replace(/^q-/u, ""), 10);
        const list = this.state.queuedPromptsByKey[conversationKey] ?? [];
        if (Number.isFinite(idx) && idx >= 0 && idx < list.length) {
          const targetText = list[idx] ?? "";
          const nextList = list.filter((_, i) => i !== idx);
          this.setState({
            queuedPromptsByKey: { ...this.state.queuedPromptsByKey, [conversationKey]: nextList },
            ...(action === "composer-withdraw-queued" && targetText
              ? {
                  composerDraftByKey: {
                    ...this.state.composerDraftByKey,
                    [conversationKey]: targetText,
                  },
                  composerBufferSeq: this.state.composerBufferSeq + 1,
                }
              : {}),
          });
        }
        break;
      }
      case "composer-move-queued": {
        const id = typeof payload.id === "string" ? payload.id : "";
        const dir = payload.direction === "up" ? -1 : 1;
        const idx = Number.parseInt(id.replace(/^q-/u, ""), 10);
        const list = [...(this.state.queuedPromptsByKey[conversationKey] ?? [])];
        const swapIdx = idx + dir;
        if (
          Number.isFinite(idx) &&
          idx >= 0 &&
          idx < list.length &&
          swapIdx >= 0 &&
          swapIdx < list.length
        ) {
          const tmp = list[idx]!;
          list[idx] = list[swapIdx]!;
          list[swapIdx] = tmp;
          this.setState({
            queuedPromptsByKey: { ...this.state.queuedPromptsByKey, [conversationKey]: list },
          });
        }
        break;
      }
      case "load-older": {
        this.loadOlderThreadTurns(conversationKey);
        break;
      }
      case "copy-text":
      case "turn-copy": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text) this.viewModel.onCopyText?.(text);
        break;
      }
      case "open-link": {
        const href = typeof payload.href === "string" ? payload.href : "";
        if (href) this.viewModel.onOpenExternalUrl?.(href);
        break;
      }
      case "turn-fork": {
        const turnId = typeof payload.turnId === "string" ? payload.turnId : undefined;
        this.forkConversationByKey(conversationKey, turnId);
        break;
      }
      case "continue-turn": {
        const thread = this.state.threadsByKey[conversationKey];
        const turnId = typeof payload.turnId === "string" ? payload.turnId : undefined;
        if (thread && !thread.isLocalDraft && this.rpc.hasConnection(thread.hostId)) {
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: { ...thread, running: true },
            },
          });
          void this.sendRpcRequest(thread.hostId, "turn/continue", {
            threadId: thread.threadId,
            ...(turnId ? { turnId } : {}),
          }).catch(() => {
            if (thread.preview) {
              this.executePromptOnConversation(conversationKey, thread.preview);
            }
          });
        } else if (thread && thread.preview) {
          this.executePromptOnConversation(conversationKey, thread.preview);
        }
        break;
      }
      case "interaction-approval": {
        const decision = payload.decision as ChatValdiApprovalDecision | undefined;
        const thread = this.state.threadsByKey[conversationKey];
        if (decision && thread?.pendingInteraction) {
          const mapped = mapDecisionToServerApproval(decision);
          const reply = buildApprovalServerReply(thread.pendingInteraction.method, mapped);
          this.sendRpcResponse(thread.hostId, thread.pendingInteraction.rpcRequestId, reply);
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: { ...thread, pendingInteraction: null },
            },
          });
        }
        break;
      }
      case "interaction-question-select":
      case "interaction-question-other":
      case "interaction-question-back":
      case "interaction-question-skip":
      case "interaction-question-submit": {
        const thread = this.state.threadsByKey[conversationKey];
        const pending = thread?.pendingInteraction;
        const qSpec = pending?.questionSpec;
        if (!thread || !pending || !qSpec) break;
        const copy = resolveNativeAppCopy(this.state.prefs.locale);
        const curQ = qSpec.questions[qSpec.stepIndex] ?? qSpec.questions[0];
        if (!curQ) break;

        if (action === "interaction-question-skip") {
          this.sendRpcResponse(thread.hostId, pending.rpcRequestId, { answers: {} });
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: { ...thread, pendingInteraction: null },
            },
          });
          break;
        }

        if (action === "interaction-question-back") {
          const prevStep = Math.max(0, qSpec.stepIndex - 1);
          const nextModel = this.buildQuestionInteractionCard(
            pending.rpcRequestId,
            qSpec.questions,
            prevStep,
            qSpec.drafts,
            copy,
          );
          this.setState({
            threadsByKey: {
              ...this.state.threadsByKey,
              [conversationKey]: {
                ...thread,
                pendingInteraction: {
                  ...pending,
                  model: nextModel,
                  questionSpec: { ...qSpec, stepIndex: prevStep },
                },
              },
            },
          });
          break;
        }

        if (action === "interaction-question-submit") {
          if (qSpec.stepIndex + 1 < qSpec.questions.length) {
            const nextStep = qSpec.stepIndex + 1;
            const nextModel = this.buildQuestionInteractionCard(
              pending.rpcRequestId,
              qSpec.questions,
              nextStep,
              qSpec.drafts,
              copy,
            );
            this.setState({
              threadsByKey: {
                ...this.state.threadsByKey,
                [conversationKey]: {
                  ...thread,
                  pendingInteraction: {
                    ...pending,
                    model: nextModel,
                    questionSpec: { ...qSpec, stepIndex: nextStep },
                  },
                },
              },
            });
          } else {
            const reply = buildUserInputQuestionServerReply(qSpec.questions, qSpec.drafts);
            this.sendRpcResponse(thread.hostId, pending.rpcRequestId, reply);
            this.setState({
              threadsByKey: {
                ...this.state.threadsByKey,
                [conversationKey]: { ...thread, pendingInteraction: null },
              },
            });
          }
          break;
        }

        const curDraft = qSpec.drafts[curQ.id] ?? { selectedIds: [], otherText: "" };
        let nextDraft = curDraft;
        if (action === "interaction-question-select") {
          const optionId = typeof payload.optionId === "string" ? payload.optionId : "";
          if (!optionId) break;
          if (curQ.multiSelect) {
            const exists = curDraft.selectedIds.includes(optionId);
            nextDraft = {
              ...curDraft,
              selectedIds: exists
                ? curDraft.selectedIds.filter((x) => x !== optionId)
                : [...curDraft.selectedIds, optionId],
            };
          } else {
            nextDraft = { selectedIds: [optionId], otherText: "" };
          }
        } else if (action === "interaction-question-other") {
          const val = typeof payload.value === "string" ? payload.value : "";
          nextDraft = {
            selectedIds: curQ.multiSelect ? curDraft.selectedIds : [],
            otherText: val,
          };
        }

        const nextDrafts = { ...qSpec.drafts, [curQ.id]: nextDraft };
        const nextModel = this.buildQuestionInteractionCard(
          pending.rpcRequestId,
          qSpec.questions,
          qSpec.stepIndex,
          nextDrafts,
          copy,
        );
        this.setState({
          threadsByKey: {
            ...this.state.threadsByKey,
            [conversationKey]: {
              ...thread,
              pendingInteraction: {
                ...pending,
                model: nextModel,
                questionSpec: { ...qSpec, drafts: nextDrafts },
              },
            },
          },
        });
        break;
      }
    }
  }

  private forkConversationByKey(sourceKey: string, turnId?: string): void {
    const src = this.state.threadsByKey[sourceKey];
    if (!src) return;
    if (!src.isLocalDraft && this.rpc.hasConnection(src.hostId)) {
      void this.sendRpcRequest(src.hostId, "thread/fork", {
        threadId: src.threadId,
        ...(turnId ? { turnId } : {}),
      })
        .then((res) => {
          this.refreshServerCatalog(src.hostId);
          const childId = extractForkedThreadId(res);
          if (childId) {
            this.openConversationThread(src.hostId, childId);
          }
        })
        .catch(() => {});
      return;
    }
    this.localDraftSeq += 1;
    const newId = `draft-${this.localDraftSeq}`;
    const newKey = `local:${newId}`;
    const forked: NativeThreadRecord = {
      ...src,
      key: newKey,
      threadId: newId,
      isLocalDraft: true,
      title: `${src.title} (Fork)`,
      updatedAtMs: Date.now(),
    };
    this.setState({
      threadsByKey: { ...this.state.threadsByKey, [newKey]: forked },
      threadOrder: [newKey, ...this.state.threadOrder],
      route: { kind: "conversation", conversationKey: newKey },
    });
  }

  private handleSidebarRowAction(actionId: string): void {
    const targetKey = this.state.activeRowMenuKey;
    this.setState({ activeRowMenuKey: null });
    if (!targetKey) return;
    const thread = this.state.threadsByKey[targetKey];
    if (!thread) return;

    switch (actionId) {
      case "rename": {
        this.setState({ renameTargetKey: targetKey, renameDraftTitle: thread.title });
        break;
      }
      case "pin": {
        const pinned = new Set(this.state.prefs.pinnedKeys);
        if (pinned.has(targetKey)) pinned.delete(targetKey);
        else pinned.add(targetKey);
        this.updatePrefs({ pinnedKeys: [...pinned] });
        break;
      }
      case "fork": {
        this.forkConversationByKey(targetKey);
        break;
      }
      case "archive": {
        if (!thread.isLocalDraft && this.rpc.hasConnection(thread.hostId)) {
          void this.sendRpcRequest(thread.hostId, "thread/archive", { threadId: thread.threadId }).catch(() => {});
        }
        this.setState({
          threadsByKey: {
            ...this.state.threadsByKey,
            [targetKey]: { ...thread, archived: true },
          },
        });
        break;
      }
      case "delete": {
        this.setState({ deleteTargetKey: targetKey });
        break;
      }
    }
  }

  private commitRenameThread(): void {
    const key = this.state.renameTargetKey;
    const nextTitle = this.state.renameDraftTitle.trim();
    this.setState({ renameTargetKey: null, renameDraftTitle: "" });
    if (!key || !nextTitle) return;
    const thread = this.state.threadsByKey[key];
    if (!thread) return;
    if (!thread.isLocalDraft && this.rpc.hasConnection(thread.hostId)) {
      void this.sendRpcRequest(thread.hostId, "thread/name/set", {
        threadId: thread.threadId,
        name: nextTitle,
      }).catch(() => {});
    }
    this.setState({
      threadsByKey: {
        ...this.state.threadsByKey,
        [key]: { ...thread, title: nextTitle },
      },
    });
  }

  private commitDeleteThread(): void {
    const key = this.state.deleteTargetKey;
    this.setState({ deleteTargetKey: null });
    if (!key) return;
    const thread = this.state.threadsByKey[key];
    if (thread && !thread.isLocalDraft && this.rpc.hasConnection(thread.hostId)) {
      void this.sendRpcRequest(thread.hostId, "thread/delete", { threadId: thread.threadId }).catch(() => {});
    }
    const nextMap = { ...this.state.threadsByKey };
    delete nextMap[key];
    const nextOrder = this.state.threadOrder.filter((k) => k !== key);
    this.setState({ threadsByKey: nextMap, threadOrder: nextOrder });
    if (
      this.state.route.kind === "conversation" &&
      this.state.route.conversationKey === key
    ) {
      if (nextOrder.length > 0) {
        this.setState({ route: { kind: "conversation", conversationKey: nextOrder[0]! } });
      } else {
        this.startNewDraftConversation();
      }
    }
  }

  private isWideSplitLayout(): boolean {
    return this.state.viewportWidth >= 768 && this.state.prefs.keepSplitSidebar;
  }

  private switchToWebWorkbench(composerEngine: "web" | "valdi", timelineEngine: "web" | "valdi"): void {
    const activeSrv = this.getConnectedActiveServer() ?? this.state.servers[0];
    this.viewModel.onSwitchToWebWorkbench?.(composerEngine, timelineEngine, activeSrv?.url ?? "");
  }

  private renderSidebar(copy: NativeAppCopy, mobileDrawer: boolean): void {
    const { touch, dark } = resolveEnvironment(this);
    const pinnedSet = new Set(this.state.prefs.pinnedKeys);
    const query = this.state.sidebarSearchQuery.trim().toLowerCase();
    const activeConvKey =
      this.state.route.kind === "conversation" ? this.state.route.conversationKey : "";

    const visibleThreads = this.state.threadOrder
      .map((k) => this.state.threadsByKey[k])
      .filter((t): t is NativeThreadRecord => {
        if (!t || t.archived) return false;
        if (this.state.sidebarAccessScope === "private" && !pinnedSet.has(t.key)) return false;
        if (this.state.sidebarServerFilter !== "all" && t.hostId !== this.state.sidebarServerFilter) {
          return false;
        }
        if (query && !t.title.toLowerCase().includes(query) && !t.preview.toLowerCase().includes(query)) {
          return false;
        }
        return true;
      });

    const toSidebarItem = (t: NativeThreadRecord): WorkbenchSidebarListItem => ({
      kind: "thread",
      key: t.key,
      domId: `thread-${t.key}`,
      conversationKey: t.key,
      hostId: t.hostId,
      threadId: t.threadId,
      title: t.title,
      subtitle: t.isLocalDraft ? copy.sidebar.draftPrefix : undefined,
      depth: 0,
      indicator: t.running ? "running" : t.pendingInteraction ? "attention" : "none",
      selected: t.key === activeConvKey,
      pinned: pinnedSet.has(t.key),
      hasActions: true,
    });

    const pinnedRows = visibleThreads.filter((t) => pinnedSet.has(t.key)).map(toSidebarItem);
    const recentRows = visibleThreads.filter((t) => !pinnedSet.has(t.key)).map(toSidebarItem);

    const sections: WorkbenchSidebarSectionItem[] = [];
    if (pinnedRows.length > 0) {
      sections.push({
        key: "pinned",
        id: "pinned",
        title: copy.sidebar.pinnedGroup,
        icon: "pin",
        flat: false,
        collapsed: Boolean(this.state.collapsedSections.pinned),
        items: pinnedRows,
      });
    }
    if (recentRows.length > 0) {
      sections.push({
        key: "recent",
        id: "recent",
        title: copy.sidebar.recentGroup,
        icon: "chat",
        flat: pinnedRows.length === 0,
        collapsed: Boolean(this.state.collapsedSections.recent),
        items: recentRows,
      });
    }

    const activeSettingSection =
      this.state.route.kind === "settings" ? this.state.route.section : null;
    const activeAppId = this.state.route.kind === "app" ? this.state.route.appId : null;

    const menuTarget = this.state.activeRowMenuKey
      ? this.state.threadsByKey[this.state.activeRowMenuKey]
      : undefined;
    const menuActions: WorkbenchSidebarMenuActionItem[] = menuTarget
      ? [
          { id: "rename", title: copy.sidebar.menuRename, icon: "edit", section: "identity" },
          {
            id: "pin",
            title: pinnedSet.has(menuTarget.key) ? copy.sidebar.menuUnpin : copy.sidebar.menuPin,
            icon: "pin",
            section: "organize",
          },
          { id: "fork", title: copy.sidebar.menuFork, icon: "fork", section: "organize" },
          { id: "archive", title: copy.sidebar.menuArchive, icon: "archive", section: "lifecycle" },
          {
            id: "delete",
            title: copy.sidebar.menuDelete,
            icon: "trash",
            section: "lifecycle",
            destructive: true,
          },
        ]
      : [];

    const connectedSrv = this.getConnectedActiveServer();
    const activeDockId =
      this.state.sidebarDestination === "applications"
        ? "apps"
        : this.state.usageOpen
          ? "usage"
          : "threads";

    <WorkbenchSidebarSurface
      dark={dark}
      touch={touch}
      mobileDrawer={mobileDrawer}
      destinationMode={this.state.sidebarDestination}
      applicationsTitle={copy.sidebar.applications}
      applicationsReturnLabel={copy.sidebar.returnToChat}
      returnToChatLabel={copy.sidebar.returnToChat}
      applicationItems={[
        { id: "inbox", title: copy.sidebar.inbox, icon: "inbox", active: activeAppId === "inbox" },
        { id: "assistants", title: copy.sidebar.assistants, icon: "bot", active: activeAppId === "assistants" },
        { id: "assets", title: copy.sidebar.assets, icon: "layers", active: activeAppId === "assets" },
        { id: "usage", title: copy.sidebar.usage, icon: "gauge", active: activeAppId === "usage" },
        { id: "plugins", title: copy.sidebar.plugins, icon: "puzzle", active: activeAppId === "plugins" },
        { id: "uikit", title: copy.sidebar.uiKit, icon: "sparkle", active: activeAppId === "uikit" },
      ]}
      onSelectApplication={(appId) => {
        if (
          appId === "inbox" ||
          appId === "assistants" ||
          appId === "assets" ||
          appId === "usage" ||
          appId === "plugins" ||
          appId === "uikit"
        ) {
          this.setState({ route: { kind: "app", appId }, mobileDrawerOpen: false });
        }
      }}
      settingsTitle={copy.sidebar.settings}
      settingsGroups={[
        {
          id: "general",
          title: copy.sidebar.settingsGroupGeneral,
          items: [
            { id: "appearance", title: copy.settings.navAppearance, icon: "sunMax", active: activeSettingSection === "appearance" },
            { id: "chat", title: copy.settings.navChat, icon: "bell", active: activeSettingSection === "chat" },
            { id: "voice", title: copy.settings.navVoice, icon: "mic", active: activeSettingSection === "voice" },
            { id: "shortcuts", title: copy.settings.navShortcuts, icon: "keyboard", active: activeSettingSection === "shortcuts" },
            { id: "archived", title: copy.settings.navArchived, icon: "archive", active: activeSettingSection === "archived" },
          ],
        },
        {
          id: "system",
          title: copy.sidebar.settingsGroupSystem,
          items: [
            {
              id: "servers",
              title: copy.settings.navServers,
              icon: "server",
              active: activeSettingSection === "servers",
              badge: connectedSrv ? copy.settings.server.statusConnected : undefined,
              badgeTone: "accent",
            },
            { id: "machines", title: copy.settings.navMachines, icon: "laptop", active: activeSettingSection === "machines" },
            { id: "usage", title: copy.settings.navUsage, icon: "gauge", active: activeSettingSection === "usage" },
            { id: "plugins", title: copy.settings.navPlugins, icon: "puzzle", active: activeSettingSection === "plugins" },
            { id: "uikit", title: copy.settings.navUiKit, icon: "sparkle", active: activeSettingSection === "uikit" },
          ],
        },
      ]}
      onSelectSetting={(id) => {
        if (
          id === "appearance" ||
          id === "chat" ||
          id === "servers" ||
          id === "machines" ||
          id === "plugins" ||
          id === "voice" ||
          id === "shortcuts" ||
          id === "archived" ||
          id === "usage" ||
          id === "uikit"
        ) {
          this.openSettingsSection(id);
        }
      }}
      onReturnToContext={() => {
        const fallbackKey = this.state.threadOrder[0];
        this.setState({
          sidebarDestination: "context",
          route: fallbackKey
            ? { kind: "conversation", conversationKey: fallbackKey }
            : { kind: "welcome" },
        });
      }}
      showNewTask={true}
      newTaskTitle={copy.sidebar.newTask}
      newTaskShortcut="⌘⇧O"
      topEntries={[]}
      onNewTask={() => this.startNewDraftConversation()}
      onSelectEntry={() => {}}
      tasksHeading={copy.sidebar.tasksHeading}
      showInlineSearch={true}
      searchPlaceholder={copy.sidebar.searchPlaceholder}
      clearSearchLabel={copy.sidebar.clearSearch}
      searchQuery={this.state.sidebarSearchQuery}
      onSearchChange={(q) => this.setState({ sidebarSearchQuery: q })}
      filtersLabel={copy.sidebar.filters}
      filterActive={this.state.sidebarAccessScope !== "recent" || this.state.sidebarServerFilter !== "all"}
      scopeLabel={copy.sidebar.scope}
      recentScopeLabel={copy.sidebar.recentScope}
      privateScopeLabel={copy.sidebar.privateScope}
      accessScope={this.state.sidebarAccessScope}
      onChangeAccessScope={(s) => this.setState({ sidebarAccessScope: s })}
      serverFilterHeading={copy.sidebar.serverFilterHeading}
      serverOptions={[
        { id: "all", label: copy.sidebar.allServers },
        ...this.state.servers.map((s) => ({ id: s.id, label: s.name })),
      ]}
      selectedServerId={this.state.sidebarServerFilter}
      onSelectServerFilter={(id) => this.setState({ sidebarServerFilter: id })}
      onClearActiveFilter={() =>
        this.setState({ sidebarAccessScope: "recent", sidebarServerFilter: "all" })
      }
      sections={sections}
      emptyText={sections.length === 0 ? copy.sidebar.emptyThreads : undefined}
      catalogFeedbacks={
        connectedSrv
          ? []
          : [
              {
                key: "offline-banner",
                message: copy.sidebar.noServerConnected,
                retryLabel: copy.sidebar.connectAction,
              },
            ]
      }
      activeMenuRowKey={this.state.activeRowMenuKey}
      activeMenuRowTitle={menuTarget?.title}
      activeMenuActions={menuActions}
      cancelLabel={copy.sidebar.cancel}
      onOpenRowMenu={(rowKey) => this.setState({ activeRowMenuKey: rowKey })}
      onDismissRowMenu={() => this.setState({ activeRowMenuKey: null })}
      onInvokeRowAction={(actionId) => this.handleSidebarRowAction(actionId)}
      onToggleSection={(secKey) =>
        this.setState({
          collapsedSections: {
            ...this.state.collapsedSections,
            [secKey]: !this.state.collapsedSections[secKey],
          },
        })
      }
      onSelectThread={(hostId, threadId) => {
        if (hostId === "local") {
          this.setState({
            route: { kind: "conversation", conversationKey: `local:${threadId}` },
            mobileDrawerOpen: false,
          });
        } else {
          this.openConversationThread(hostId, threadId);
        }
      }}
      onSelectDraft={(draftKey) =>
        this.setState({
          route: { kind: "conversation", conversationKey: draftKey },
          mobileDrawerOpen: false,
        })
      }
      onToggleSubtree={() => {}}
      onShowMore={() => {}}
      onShowLess={() => {}}
      onRetryCatalog={() => this.openSettingsSection("servers")}
      usage={{
        open: this.state.usageOpen,
        title: copy.sidebar.usageTitle,
        summary: connectedSrv ? copy.sidebar.usageReadySummary : copy.sidebar.usageOfflineSummary,
        offline: !connectedSrv,
        providerLabel: copy.sidebar.usageProviderLabel,
        providers: [{ id: "opencraft", title: connectedSrv?.name ?? "OpenCraft" }],
        selectedProviderId: "opencraft",
        refreshLabel: copy.sidebar.usageRefresh,
        windows: [
          ...(this.state.primaryRateWindow
            ? [
                {
                  id: "primary",
                  label: copy.sidebar.usageSessionWindow,
                  progress: this.state.primaryRateWindow.usedPercent / 100,
                  percentText: `${Math.round(this.state.primaryRateWindow.usedPercent)}%`,
                  resetText: this.state.primaryRateWindow.resetsAtText ?? "",
                },
              ]
            : []),
          ...(this.state.secondaryRateWindow
            ? [
                {
                  id: "secondary",
                  label: copy.sidebar.usageWeeklyWindow,
                  progress: this.state.secondaryRateWindow.usedPercent / 100,
                  percentText: `${Math.round(this.state.secondaryRateWindow.usedPercent)}%`,
                  resetText: this.state.secondaryRateWindow.resetsAtText ?? "",
                },
              ]
            : []),
        ],
        metrics: [],
        viewAllLabel: copy.sidebar.usageViewAll,
        onToggleOpen: () => this.setState({ usageOpen: !this.state.usageOpen }),
        onSelectProvider: () => {},
        onRefresh: () => {
          if (connectedSrv) this.refreshServerCatalog(connectedSrv.id);
        },
        onViewAll: () => {
          this.setState({ usageOpen: false });
          this.openSettingsSection("usage");
        },
      }}
      dock={{
        label: copy.sidebar.dockLabel,
        items: [
          { id: "threads", title: copy.sidebar.dockThreads, icon: "chat" },
          { id: "usage", title: copy.sidebar.dockUsage, icon: "gauge" },
        ],
        activeId: this.state.sidebarDestination === "settings" ? null : activeDockId,
        settingsLabel: copy.sidebar.dockSettings,
        settingsActive: this.state.sidebarDestination === "settings",
        account: {
          anonymous: false,
          label: connectedSrv ? connectedSrv.name : copy.sidebar.accountAnonymous,
          planLabel: connectedSrv ? copy.sidebar.accountConnected : "SCValdiRuntime",
          avatarInitial: "O",
          accountActionLabel: copy.sidebar.accountManageServer,
          settingsActionLabel: copy.sidebar.settings,
          onOpenAccount: () => this.openSettingsSection("servers"),
        },
        onSelectItem: (id) => {
          if (id === "threads") {
            const firstKey = this.state.threadOrder[0];
            this.setState({
              sidebarDestination: "context",
              usageOpen: false,
              route: firstKey
                ? { kind: "conversation", conversationKey: firstKey }
                : { kind: "welcome" },
            });
          } else if (id === "usage") {
            this.setState({ usageOpen: !this.state.usageOpen });
          }
        },
        onOpenSettings: () => {
          this.openSettingsSection("appearance");
        },
      }}
      onHaptic={this.viewModel.onHaptic}
    />;
  }

  private renderSubpageChromeHeader(title: string, copy: NativeAppCopy): void {
    const { touch, c } = resolveEnvironment(this);
    const { stageSafeArea } = this.getShellSafeAreaAllocation();
    const headerPad = resolveStageHeaderPadding(stageSafeArea, {
      baseInsetX: 18,
      baseTop: 10,
      baseBottom: 10,
      buttonHeight: touch ? 42 : 32,
    });
    const showSidebarBtn = !this.isWideSplitLayout() || !this.state.sidebarExpanded;

    <view
      width="100%"
      paddingTop={headerPad.paddingTop}
      paddingBottom={headerPad.paddingBottom}
      paddingLeft={headerPad.paddingLeft}
      paddingRight={headerPad.paddingRight}
      flexDirection="row"
      alignItems="center"
      justifyContent="space-between"
      borderColor={c.border}
      borderWidth={0}
    >
      <view flexDirection="row" alignItems="center" gap={10}>
        {showSidebarBtn && (
          <GlassIconPill
            id="oc-subpage-sidebar-btn"
            label={copy.chat.labels.sidebarButton}
            icon="sidebarLeft"
            onPress={() => {
              if (this.isWideSplitLayout()) {
                this.setState({ sidebarExpanded: true });
              } else {
                this.setState({ mobileDrawerOpen: true });
              }
            }}
          />
        )}
      </view>
      <Button
        id="oc-subpage-back-chat-btn"
        title={copy.sidebar.returnToChat}
        variant="ghost"
        size="sm"
        leadingIcon="chat"
        accessibilityLabel={title}
        onPress={() => {
          const fallbackKey = this.state.threadOrder[0];
          this.setState({
            sidebarDestination: "context",
            route: fallbackKey
              ? { kind: "conversation", conversationKey: fallbackKey }
              : { kind: "welcome" },
          });
        }}
      />
    </view>;
  }

  private renderSettingsStage(
    section: Extract<NativeRoute, { readonly kind: "settings" }>["section"],
    copy: NativeAppCopy,
  ): void {
    const { touch, dark } = resolveEnvironment(this);
    const safeBottom = this.viewModel.safeAreaBottom ?? 0;

    if (section === "uikit") {
      <view width="100%" height="100%">
        {this.renderSubpageChromeHeader(copy.settings.navUiKit, copy)}
        <view flexGrow={1} flexBasis={0} minHeight={0} width="100%">
          <Gallery
            dark={dark}
            locale={this.state.prefs.locale}
            layoutMode={this.state.viewportWidth >= 820 ? "split" : "compact"}
            safeAreaTop={0}
            safeAreaBottom={safeBottom}
            keyboardHeight={this.viewModel.keyboardHeight}
            onHaptic={this.viewModel.onHaptic}
          />
        </view>
      </view>;
      return;
    }

    <view width="100%" height="100%">
      {this.renderSubpageChromeHeader(copy.sidebar.settings, copy)}
      <scroll flexGrow={1} flexBasis={0} minHeight={0} width="100%" bounces={true} dismissKeyboardOnDrag={true}>
        <view
          width="100%"
          maxWidth={720}
          alignSelf="center"
          paddingLeft={24}
          paddingRight={24}
          paddingTop={12}
          paddingBottom={Math.max(40, safeBottom + 24)}
          gap={28}
        >
          {section === "appearance" && this.renderAppearanceSettingsContent(copy)}
          {section === "chat" && (
            <ChatSettingsSurface
              dark={dark}
              touch={touch}
              badgeLabel={copy.settings.chat.badge}
              title={copy.settings.chat.title}
              subtitle={copy.settings.chat.subtitle}
              behaviorGroupTitle={copy.settings.chat.behaviorGroup}
              followUpTitle={copy.settings.chat.followUpTitle}
              followUpDescription={copy.settings.chat.followUpDescription}
              immediateFollowUp={this.state.prefs.immediateFollowUp}
              rightPanelTitle={copy.settings.chat.rightPanelTitle}
              rightPanelDescription={copy.settings.chat.rightPanelDescription}
              openPagesInRightPanel={this.state.prefs.keepSplitSidebar}
              composerEngineTitle={copy.settings.chat.composerEngineTitle}
              composerEngineDescription={copy.settings.chat.composerEngineDescription}
              composerEngineWebLabel={copy.settings.chat.engineWebLabel}
              composerEngineValdiLabel={copy.settings.chat.engineValdiLabel}
              composerEngine="valdi"
              timelineEngineTitle={copy.settings.chat.timelineEngineTitle}
              timelineEngineDescription={copy.settings.chat.timelineEngineDescription}
              timelineEngineWebLabel={copy.settings.chat.engineWebLabel}
              timelineEngineValdiLabel={copy.settings.chat.engineValdiLabel}
              timelineEngine="valdi"
              pureNativeShellTitle={copy.settings.chat.pureNativeTitle}
              pureNativeShellDescription={copy.settings.chat.pureNativeDescription}
              pureNativeShellEnabled={true}
              notificationsGroupTitle={copy.settings.chat.notificationsGroup}
              notifyTitle={copy.settings.chat.notifyTitle}
              notifyDescription={copy.settings.chat.notifyDescription}
              notifyEnabled={this.state.prefs.notifyEnabled}
              showTestNotification={true}
              testNotifyLabel={copy.settings.chat.testNotifyLabel}
              testNotifyActionLabel={copy.settings.chat.testNotifyAction}
              onChangeImmediateFollowUp={(next) => this.updatePrefs({ immediateFollowUp: next })}
              onChangeOpenPagesInRightPanel={(next) => this.updatePrefs({ keepSplitSidebar: next })}
              onChangeComposerEngine={(eng) => {
                if (eng === "web") {
                  this.switchToWebWorkbench("web", "valdi");
                }
              }}
              onChangeTimelineEngine={(eng) => {
                if (eng === "web") {
                  this.switchToWebWorkbench("valdi", "web");
                }
              }}
              onChangePureNativeShell={(enabled) => {
                if (!enabled) {
                  this.switchToWebWorkbench("web", "web");
                }
              }}
              onChangeNotifyEnabled={(next) => this.updatePrefs({ notifyEnabled: next })}
              onTestNotification={() => {
                this.viewModel.onTestNotification?.(copy.brandName, copy.settings.chat.testNotifyLabel);
              }}
              onHaptic={this.viewModel.onHaptic}
            />
          )}
          {section === "servers" && this.renderServersSettingsContent(copy)}
          {section === "machines" && this.renderMachinesSettingsContent(copy)}
          {section === "voice" && (
            <VoiceInputSettingsSurface
              dark={dark}
              touch={touch}
              title={copy.settings.voice.title}
              subtitle={copy.settings.voice.subtitle}
              serviceGroupTitle={copy.settings.voice.serviceGroup}
              refreshLabel={copy.settings.voice.refreshLabel}
              methodTitle={copy.settings.voice.methodTitle}
              methodDescription={copy.settings.voice.methodDescription}
              methodValue={this.state.prefs.voiceMethod}
              methodOptions={[
                { id: "system", title: copy.settings.voice.methodSystem },
                { id: "whisper", title: copy.settings.voice.methodWhisper },
              ]}
              modelTitle={copy.settings.voice.modelTitle}
              modelDescription={copy.settings.voice.modelDescription}
              modelValue={this.state.prefs.voiceModel}
              modelDisabled={this.state.prefs.voiceMethod === "system"}
              modelOptions={[{ id: "whisper-1", title: "Whisper Large v3" }]}
              hunyuanTitle={copy.settings.voice.hunyuanTitle}
              hunyuanDescription={copy.settings.voice.hunyuanDescription}
              hunyuanStatus={copy.settings.voice.hunyuanStatus}
              hunyuanTone="ready"
              durationTitle={copy.settings.voice.durationTitle}
              durationDescription={copy.settings.voice.durationDescription}
              durationValue={copy.settings.voice.durationValue}
              onRefresh={() => triggerHaptic("light")}
              onChangeMethod={(v) =>
                this.updatePrefs({ voiceMethod: v === "whisper" ? "whisper" : "system" })
              }
              onChangeModel={(v) => this.updatePrefs({ voiceModel: v })}
              onHaptic={this.viewModel.onHaptic}
            />
          )}
          {section === "shortcuts" && (
            <ShortcutsSettingsSurface
              dark={dark}
              touch={touch}
              title={copy.settings.shortcuts.title}
              rows={[
                { id: "new", label: copy.settings.shortcuts.newChat, keys: "⌘ ⇧ O" },
                { id: "search", label: copy.settings.shortcuts.search, keys: "⌘ K" },
                { id: "sidebar", label: copy.settings.shortcuts.toggleSidebar, keys: "⌘ B" },
                { id: "settings", label: copy.settings.shortcuts.openSettings, keys: "⌘ ," },
                { id: "send", label: copy.settings.shortcuts.sendTurn, keys: "↩" },
              ]}
              aliasNote={copy.settings.shortcuts.aliasNote}
            />
          )}
          {section === "archived" && this.renderArchivedSettingsContent(copy)}
          {section === "plugins" && this.renderPluginsContent(copy)}
          {section === "usage" && this.renderUsageDashboardContent(copy)}
        </view>
      </scroll>
    </view>;
  }

  private renderAppearanceSettingsContent(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const ac = copy.settings.appearance;
    const themeCards: AppearanceThemeCardItem[] = NATIVE_THEME_SPECS.map((spec) => {
      const sw = dark ? spec.previewDark : spec.previewLight;
      const meta = ac.themes[spec.id];
      return {
        id: spec.id,
        label: meta.label,
        description: meta.description,
        sidebarBg: sw.sidebarBg,
        sidebarGradient: sw.sidebarGradient,
        headerBg: sw.headerBg,
        canvasBg: sw.canvasBg,
        canvasGradient: sw.canvasGradient,
        pillBg: sw.pillBg,
        previewBorder: sw.previewBorder,
      };
    });

    <AppearanceSettingsSurface
      dark={dark}
      touch={touch}
      narrow={this.state.viewportWidth < 640}
      title={ac.title}
      subtitle={ac.subtitle}
      interfaceGroupTitle={ac.interfaceGroupTitle}
      interfaceGroupDescription={ac.interfaceGroupDescription}
      languageTitle={ac.languageTitle}
      languageValue={this.state.prefs.locale}
      languageOptions={LANGUAGE_MENU_OPTIONS}
      touchTitle={ac.touchTitle}
      touchDescription={ac.touchDescription}
      touchValue={this.state.prefs.touchMode}
      touchOptions={[
        { id: "auto", title: ac.touchAuto },
        { id: "on", title: ac.touchOn },
        { id: "off", title: ac.touchOff },
      ]}
      showMobileSource={Boolean(this.viewModel.onOpenSourceSettings)}
      mobileSourceTitle={ac.mobileSourceTitle}
      mobileSourceDescription={ac.mobileSourceDescription}
      mobileSourceActionLabel={ac.mobileSourceAction}
      modeTitle={ac.modeTitle}
      modeDescription={ac.modeDescription}
      modeValue={this.state.prefs.themeMode}
      modeOptions={[
        { id: "light", title: ac.modeLight },
        { id: "dark", title: ac.modeDark },
        { id: "system", title: ac.modeSystem },
      ]}
      themeTitle={ac.themeTitle}
      themeDescription={ac.themeDescription}
      themeId={this.state.prefs.themeId}
      themes={themeCards}
      showUiKit={true}
      uiKitTitle={ac.uiKitTitle}
      uiKitDescription={ac.uiKitDescription}
      uiKitActionLabel={ac.uiKitAction}
      onChangeLanguage={(loc) => this.updatePrefs({ locale: normalizeNativeLocale(loc) })}
      onChangeTouch={(val) => {
        if (val === "auto" || val === "on" || val === "off") {
          this.updatePrefs({ touchMode: val });
        }
      }}
      onOpenMobileSource={this.viewModel.onOpenSourceSettings}
      onChangeMode={(mode) => {
        if (mode === "light" || mode === "dark" || mode === "system") {
          this.updatePrefs({ themeMode: mode });
        }
      }}
      onChangeTheme={(themeId) => {
        this.updatePrefs({ themeId: normalizeNativeThemeId(themeId) });
      }}
      onOpenUiKit={() => this.openSettingsSection("uikit")}
      onHaptic={this.viewModel.onHaptic}
    />;
  }

  private renderServersSettingsContent(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const sc = copy.settings.server;
    const activeSrv =
      this.state.servers.find((s) => s.id === this.state.prefs.activeServerId) ??
      this.state.servers[0];

    <view width="100%" gap={28}>
      <ServerConnectionSurface
        dark={dark}
        touch={touch}
        badgeLabel={sc.badge}
        title={sc.title}
        subtitle={sc.subtitle}
        groupTitle={sc.groupTitle}
        addressLabel={sc.addressLabel}
        addressPlaceholder={sc.addressPlaceholder}
        addressHint={sc.addressHint}
        nameLabel={sc.nameLabel}
        namePlaceholder={sc.namePlaceholder}
        clearLabel={sc.clearLabel}
        privacyTitle={sc.privacyTitle}
        privacyMessage={sc.privacyMessage}
        connectLabel={sc.connectLabel}
        connectingLabel={sc.connectingLabel}
        scanQrLabel={this.viewModel.onOpenQrScanner ? sc.scanQrLabel : undefined}
        initialUrl={activeSrv?.url}
        initialName={activeSrv?.name}
        pending={this.state.serverFormPending}
        error={this.state.serverFormError}
        connectedMessage={this.state.serverFormSuccess}
        onConnect={(url, name) => this.connectAndSaveServerUrl(url, name)}
        onScanQr={this.viewModel.onOpenQrScanner}
        onInputChange={() => {
          if (this.state.serverFormError || this.state.serverFormSuccess) {
            this.setState({ serverFormError: undefined, serverFormSuccess: undefined });
          }
        }}
        onHaptic={this.viewModel.onHaptic}
      />

      {this.state.servers.length > 0 && (
        <SettingsGroup title={sc.connectedListTitle} touch={touch} dark={dark}>
          {this.state.servers.forEach((srv, idx) => {
            const isConn = srv.status === "connected";
            const statusText =
              srv.status === "connected"
                ? sc.statusConnected
                : srv.status === "connecting"
                  ? sc.statusConnecting
                  : sc.statusDisconnected;
            <SettingsListItem
              key={srv.id}
              id={`oc-saved-server-${srv.id}`}
              title={srv.name}
              description={srv.url}
              metadata={statusText}
              error={srv.lastError}
              icon="server"
              statusTone={isConn ? "active" : srv.status === "error" ? "danger" : "inactive"}
              divider={idx > 0}
              touch={touch}
              dark={dark}
            >
              <view flexDirection="row" alignItems="center" gap={8}>
                <Button
                  id={`oc-srv-toggle-${srv.id}`}
                  title={isConn ? sc.disconnectAction : sc.reconnectAction}
                  variant="secondary"
                  size="sm"
                  touch={touch}
                  dark={dark}
                  onPress={() => {
                    if (isConn) {
                      const cId = this.rpc.getConnectionId(srv.id);
                      if (cId) {
                        this.rpc.handleDisconnect(cId, "Disconnected by user");
                        this.viewModel.onWsClose?.(cId);
                      }
                      this.setServerStatus(srv.id, "disconnected");
                    } else {
                      this.connectToServerProfile(srv.id, srv.url, srv.name, false);
                    }
                  }}
                />
                <Button
                  id={`oc-srv-remove-${srv.id}`}
                  title={sc.removeAction}
                  variant="ghost"
                  size="sm"
                  touch={touch}
                  dark={dark}
                  onPress={() => {
                    const cId = this.rpc.getConnectionId(srv.id);
                    if (cId) {
                      this.rpc.handleDisconnect(cId, "Server removed");
                      this.viewModel.onWsClose?.(cId);
                    }
                    const remaining = this.state.servers.filter((x) => x.id !== srv.id);
                    this.setState({ servers: remaining });
                    this.updatePrefs({
                      servers: remaining.map((x) => ({ id: x.id, name: x.name, url: x.url })),
                      activeServerId: remaining[0]?.id ?? null,
                    });
                  }}
                />
              </view>
            </SettingsListItem>;
          })}
        </SettingsGroup>
      )}
    </view>;
  }

  private renderMachinesSettingsContent(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const mc = copy.settings.machines;
    const rows: MachineListRowItem[] = this.state.servers.map((srv) => ({
      id: srv.id,
      title: srv.name,
      description: srv.url,
      statusLabel:
        srv.status === "connected"
          ? copy.settings.server.statusConnected
          : copy.settings.server.statusDisconnected,
      statusTone: srv.status === "connected" ? "active" : "inactive",
      icon: "server",
      showUpdate: srv.status !== "connected",
    }));

    <MachinesSettingsSurface
      dark={dark}
      touch={touch}
      title={mc.title}
      connectServerLabel={mc.connectServerLabel}
      cloudGroupTitle={mc.cloudGroupTitle}
      emptyTitle={mc.emptyTitle}
      openLabel={mc.openLabel}
      updateLabel={mc.updateLabel}
      localMachines={[]}
      cloudMachines={rows}
      pendingMachines={[]}
      onConnectServer={() => this.openSettingsSection("servers")}
      onOpenMachine={(machineId) => {
        this.updatePrefs({ activeServerId: machineId });
        this.startNewDraftConversation();
      }}
      onUpdateMachine={(machineId) => {
        const srv = this.state.servers.find((s) => s.id === machineId);
        if (srv) this.connectToServerProfile(srv.id, srv.url, srv.name, false);
      }}
      onHaptic={this.viewModel.onHaptic}
    />;
  }

  private renderArchivedSettingsContent(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const ac = copy.settings.archived;
    const archivedItems: ArchivedThreadItem[] = Object.values(this.state.threadsByKey)
      .filter((t) => Boolean(t.archived))
      .map((t) => ({
        id: t.key,
        title: t.title,
        description: t.preview || undefined,
      }));

    <ArchivedThreadsSurface
      dark={dark}
      touch={touch}
      title={ac.title}
      loadingText={ac.loadingText}
      emptyText={ac.emptyText}
      refreshLabel={ac.refreshLabel}
      restoreLabel={ac.restoreLabel}
      restoringLabel={ac.restoringLabel}
      items={archivedItems}
      onRefresh={() => {
        const srv = this.getConnectedActiveServer();
        if (srv) this.refreshServerCatalog(srv.id);
      }}
      onRestore={(threadKey) => {
        const t = this.state.threadsByKey[threadKey];
        if (!t) return;
        if (!t.isLocalDraft && this.rpc.hasConnection(t.hostId)) {
          void this.sendRpcRequest(t.hostId, "thread/unarchive", { threadId: t.threadId }).catch(() => {});
        }
        this.setState({
          threadsByKey: {
            ...this.state.threadsByKey,
            [threadKey]: { ...t, archived: false },
          },
        });
      }}
      onHaptic={this.viewModel.onHaptic}
    />;
  }

  private renderPluginsContent(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const pc = copy.settings.plugins;
    const catalog: PluginCatalogItem[] = [
      {
        id: "opencraft.native-chat",
        name: "Valdi Native Chat Engine",
        version: "0.3.0",
        source: "builtin",
        sourceLabel: pc.sourceBuiltin,
        statusTone: "active",
        statusLabel: pc.activeStatus,
        description: "120fps native UIKit timeline, code syntax highlighting, and glass composer.",
        metadata: "SCValdiRuntime · Built-in",
        icon: "chat",
        enabled: true,
        canManage: false,
        toggleLabel: pc.disableLabel,
        openDetailLabel: pc.detailGroupTitle,
      },
      {
        id: "opencraft.token-usage",
        name: "Token Usage & Quota Telemetry",
        version: "0.3.0",
        source: "builtin",
        sourceLabel: pc.sourceBuiltin,
        statusTone: this.state.disabledPluginIds["opencraft.token-usage"] ? "inactive" : "active",
        statusLabel: this.state.disabledPluginIds["opencraft.token-usage"] ? pc.disabledStatus : pc.activeStatus,
        description: "Real-time 5-hour and 7-day quota window tracking for AppServer accounts.",
        metadata: "opencraft.token-usage",
        icon: "gauge",
        enabled: !this.state.disabledPluginIds["opencraft.token-usage"],
        canManage: true,
        toggleLabel: pc.enableLabel,
        openDetailLabel: pc.detailGroupTitle,
      },
      {
        id: "opencraft.voice-input",
        name: "Native Dictation & Speech",
        version: "0.3.0",
        source: "builtin",
        sourceLabel: pc.sourceBuiltin,
        statusTone: "active",
        statusLabel: pc.activeStatus,
        description: "iPadOS native dictation and server speech-to-text integration.",
        metadata: "opencraft.voice-input",
        icon: "mic",
        enabled: true,
        canManage: false,
        toggleLabel: pc.enableLabel,
        openDetailLabel: pc.detailGroupTitle,
      },
    ];

    const allPlugins = [...catalog, ...this.state.remotePlugins, ...this.state.customPlugins];
    const selected = this.state.selectedPluginId
      ? allPlugins.find((x) => x.id === this.state.selectedPluginId)
      : undefined;

    <PluginsSettingsSurface
      dark={dark}
      touch={touch}
      showHeader={true}
      badgeLabel={pc.badge}
      title={pc.title}
      subtitle={pc.subtitle}
      searchLabel={pc.searchLabel}
      searchPlaceholder={pc.searchPlaceholder}
      clearLabel={pc.clearLabel}
      sourceFilterLabel={pc.sourceFilterLabel}
      sourceAllLabel={pc.sourceAll}
      sourceBuiltinLabel={pc.sourceBuiltin}
      sourceInstalledLabel={pc.sourceInstalled}
      listGroupTitle={pc.listGroupTitle}
      emptyTitle={pc.emptyTitle}
      noMatchTitle={pc.noMatchTitle}
      backLabel={pc.backLabel}
      detailGroupTitle={pc.detailGroupTitle}
      statusRowTitle={pc.statusRowTitle}
      intentRowTitle={pc.intentRowTitle}
      capabilitiesRowTitle={pc.capabilitiesRowTitle}
      sourceUrlRowTitle={pc.sourceUrlRowTitle}
      updateFailedRowTitle={pc.updateFailedTitle}
      updateFailedRowDetail={pc.updateFailedDetail}
      enableActionLabel={pc.enableLabel}
      disableActionLabel={pc.disableLabel}
      reloadActionLabel={pc.reloadLabel}
      removeActionLabel={pc.removeLabel}
      builtinManagedTitle={pc.builtinManagedTitle}
      builtinManagedMessage={pc.builtinManagedMessage}
      installGroupTitle={pc.installGroupTitle}
      installUrlLabel={pc.installUrlLabel}
      installUrlPlaceholder={pc.installUrlPlaceholder}
      installActionLabel={pc.installActionLabel}
      confirmRemoveTitle={pc.confirmRemoveTitle}
      confirmRemoveMessage={pc.confirmRemoveMessage}
      confirmRemoveConfirmLabel={pc.removeLabel}
      confirmRemoveCancelLabel={copy.sidebar.cancel}
      alerts={[]}
      items={[...catalog, ...this.state.remotePlugins, ...this.state.customPlugins]}
      detail={
        selected
          ? {
              id: selected.id,
              name: selected.name,
              versionMetadata: `v${selected.version}`,
              statusLabel: selected.statusLabel,
              statusTone: selected.statusTone,
              intentLabel: selected.sourceLabel,
              capabilitiesText: selected.description,
              sourceUrl: selected.metadata,
              canManage: selected.canManage,
              canReload: selected.source === "installed",
              canRemove: selected.source === "installed",
              enabled: selected.enabled,
              icon: selected.icon,
            }
          : undefined
      }
      onSelectPlugin={(id) => {
        const merged = [...catalog, ...this.state.remotePlugins, ...this.state.customPlugins];
        this.setState({ selectedPluginId: id && merged.some((x) => x.id === id) ? id : null });
      }}
      onTogglePlugin={(id, enabled) => {
        const srv = this.getConnectedActiveServer();
        if (srv) {
          void this.sendRpcRequest(srv.id, enabled ? "plugin/enable" : "plugin/disable", { pluginId: id }).catch(() => {});
        }
        this.setState({
          disabledPluginIds: { ...this.state.disabledPluginIds, [id]: !enabled },
        });
      }}
      onReloadPlugin={() => {
        const srv = this.getConnectedActiveServer();
        if (srv) this.refreshServerCatalog(srv.id);
      }}
      onRequestRemovePlugin={(id) => this.setState({ pendingRemovePluginId: id })}
      onInstallUrl={(rawUrl) => {
        const trimmed = rawUrl.trim();
        if (!trimmed) return;
        const srv = this.getConnectedActiveServer();
        if (srv) {
          void this.sendRpcRequest(srv.id, "plugin/install", { url: trimmed })
            .then(() => this.refreshServerCatalog(srv.id))
            .catch(() => {});
        }
        const slug = trimmed.split("/").pop()?.replace(/[^A-Za-z0-9._-]/g, "") || `plugin-${Date.now()}`;
        const customItem: PluginCatalogItem = {
          id: `installed:${slug}`,
          name: slug,
          version: "1.0.0",
          source: "installed",
          sourceLabel: pc.sourceInstalled,
          statusTone: "active",
          statusLabel: pc.activeStatus,
          description: trimmed,
          metadata: trimmed,
          icon: "puzzle",
          enabled: true,
          canManage: true,
          toggleLabel: pc.disableLabel,
          openDetailLabel: pc.detailGroupTitle,
        };
        this.setState({
          customPlugins: [...this.state.customPlugins.filter((p) => p.id !== customItem.id), customItem],
          selectedPluginId: customItem.id,
        });
      }}
      onConfirmRemove={() => {
        const targetId = this.state.pendingRemovePluginId ?? this.state.selectedPluginId;
        if (!targetId) return;
        const srv = this.getConnectedActiveServer();
        if (srv) {
          void this.sendRpcRequest(srv.id, "plugin/uninstall", { pluginId: targetId }).catch(() => {});
        }
        this.setState({
          pendingRemovePluginId: null,
          selectedPluginId: null,
          remotePlugins: this.state.remotePlugins.filter((p) => p.id !== targetId),
          customPlugins: this.state.customPlugins.filter((p) => p.id !== targetId),
        });
      }}
      onCancelRemove={() => this.setState({ pendingRemovePluginId: null })}
      onHaptic={this.viewModel.onHaptic}
    />;
  }

  private renderUsageDashboardContent(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const uc = copy.settings.apps;
    const connectedSrv = this.getConnectedActiveServer();

    <TokenUsageDashboardSurface
      dark={dark}
      touch={touch}
      narrow={this.state.viewportWidth < 680}
      title={uc.usageTitle}
      subtitle={uc.usageSubtitle}
      refreshLabel={copy.sidebar.usageRefresh}
      localUsage={{
        providerLabel: copy.sidebar.usageProviderLabel,
        providers: [{ id: "opencraft", title: connectedSrv?.name ?? "OpenCraft" }],
        selectedProviderId: "opencraft",
        quotaGroupTitle: uc.usageQuotaGroup,
        quotaGroupDescription: uc.usageQuotaDesc,
        windows: [
          ...(this.state.primaryRateWindow
            ? [
                {
                  id: "w5h",
                  label: copy.sidebar.usageSessionWindow,
                  progress: this.state.primaryRateWindow.usedPercent / 100,
                  percentText: `${Math.round(this.state.primaryRateWindow.usedPercent)}%`,
                  resetText: this.state.primaryRateWindow.resetsAtText ?? "",
                },
              ]
            : []),
          ...(this.state.secondaryRateWindow
            ? [
                {
                  id: "w7d",
                  label: copy.sidebar.usageWeeklyWindow,
                  progress: this.state.secondaryRateWindow.usedPercent / 100,
                  percentText: `${Math.round(this.state.secondaryRateWindow.usedPercent)}%`,
                  resetText: this.state.secondaryRateWindow.resetsAtText ?? "",
                },
              ]
            : []),
        ],
        conversationGroupTitle: uc.usageConvGroup,
        conversationFallback: uc.usageConvFallback,
        metrics: [],
        onSelectProvider: () => {},
      }}
      onRefresh={() => {
        if (connectedSrv) this.refreshServerCatalog(connectedSrv.id);
      }}
      onHaptic={this.viewModel.onHaptic}
    />;
  }

  private renderApplicationStage(
    appId: Extract<NativeRoute, { readonly kind: "app" }>["appId"],
    copy: NativeAppCopy,
  ): void {
    if (appId === "usage" || appId === "plugins" || appId === "uikit") {
      this.renderSettingsStage(appId, copy);
      return;
    }

    const { touch, dark } = resolveEnvironment(this);
    const safeBottom = this.viewModel.safeAreaBottom ?? 0;
    const ac = copy.settings.apps;

    <view width="100%" height="100%">
      {this.renderSubpageChromeHeader(copy.sidebar.applications, copy)}
      <scroll flexGrow={1} flexBasis={0} minHeight={0} width="100%" bounces={true}>
        <view
          width="100%"
          maxWidth={760}
          alignSelf="center"
          paddingLeft={24}
          paddingRight={24}
          paddingTop={12}
          paddingBottom={Math.max(40, safeBottom + 24)}
        >
          {appId === "inbox" && (
            <InboxSurface
              dark={dark}
              touch={touch}
              title={ac.inboxTitle}
              activeTab={this.state.inboxTab}
              searchQuery={this.state.inboxQuery}
              searchPlaceholder={copy.sidebar.searchPlaceholder}
              clearSearchLabel={copy.sidebar.clearSearch}
              groupsLabel={ac.inboxGroups}
              workLabel={ac.inboxWork}
              membersLabel={ac.inboxMembers}
              loadingText={copy.settings.archived.loadingText}
              retryLabel={copy.sidebar.connectAction}
              emptyGroupsText={ac.inboxEmpty}
              emptyWorkText={ac.inboxEmpty}
              emptyMembersText={ac.inboxEmpty}
              groups={[]}
              workGroups={[]}
              members={[]}
              onTabChange={(tab) => this.setState({ inboxTab: tab })}
              onSearchChange={(q) => this.setState({ inboxQuery: q })}
              onOpenGroup={() => {}}
              onRetryGroups={() => this.openSettingsSection("servers")}
              onOpenMember={() => {}}
              onRetryMembers={() => this.openSettingsSection("servers")}
              onHaptic={this.viewModel.onHaptic}
            />
          )}
          {appId === "assistants" && (
            <AssistantsSurface
              dark={dark}
              touch={touch}
              title={ac.assistantsTitle}
              subtitle={ac.assistantsSubtitle}
              retryLabel={copy.sidebar.usageRefresh}
              myAgentsTitle={ac.assistantsMine}
              createLabel={ac.assistantsCreate}
              emptyMineText={ac.assistantsEmpty}
              actors={[
                {
                  id: "native-codex",
                  title: "OpenCraft Coding Agent",
                  badgeText: "Native",
                  statusText: this.state.pausedAssistantIds["native-codex"]
                    ? copy.settings.plugins.disabledStatus
                    : this.getConnectedActiveServer()
                      ? copy.settings.server.statusConnected
                      : copy.chat.offlineSubtitle,
                  paused: Boolean(this.state.pausedAssistantIds["native-codex"]),
                  primaryActionKind: this.state.pausedAssistantIds["native-codex"] ? "resume" : "chat",
                  primaryActionLabel: ac.assistantsChat,
                  memoryLabel: ac.assistantsMemory,
                  settingsLabel: copy.sidebar.settings,
                },
                ...this.state.remoteAssistants.map((a) => {
                  const paused = Boolean(this.state.pausedAssistantIds[a.id] ?? a.paused);
                  return {
                    ...a,
                    paused,
                    statusText: paused ? copy.settings.plugins.disabledStatus : a.statusText,
                    primaryActionKind: paused ? ("resume" as const) : a.primaryActionKind,
                  };
                }),
              ]}
              availableTitle={ac.assistantsAvailable}
              presets={[]}
              onCreateActor={() =>
                this.setState({
                  assistantEditor: {
                    id: `actor-${Date.now()}`,
                    name: "",
                    duties: "",
                    envId: this.getConnectedActiveServer()?.id ?? "local",
                  },
                })
              }
              onRetry={() => {
                const srv = this.getConnectedActiveServer();
                if (srv) this.refreshServerCatalog(srv.id);
              }}
              onHirePreset={() => {}}
              onPrimaryAction={(botId) => {
                if (this.state.pausedAssistantIds[botId]) {
                  this.setState({
                    pausedAssistantIds: { ...this.state.pausedAssistantIds, [botId]: false },
                  });
                  return;
                }
                this.startNewDraftConversation();
              }}
              onOpenMemory={(botId) =>
                this.setState({
                  assistantMemoryModal: {
                    id: botId,
                    mode: "facts",
                    query: "",
                    kindFilter: "all",
                    selectedRowId: null,
                  },
                })
              }
              onOpenSettings={(botId) => {
                const existing = this.state.remoteAssistants.find((a) => a.id === botId);
                this.setState({
                  assistantEditor: {
                    id: botId,
                    name: existing?.title ?? (botId === "native-codex" ? "OpenCraft Coding Agent" : botId),
                    duties: existing?.dutiesText ?? "",
                    envId: this.getConnectedActiveServer()?.id ?? "local",
                  },
                });
              }}
              onTogglePause={(botId) => {
                const nextPaused = !this.state.pausedAssistantIds[botId];
                const srv = this.getConnectedActiveServer();
                if (srv && botId !== "native-codex") {
                  void this.sendRpcRequest(srv.id, nextPaused ? "actor/pause" : "actor/resume", {
                    actorId: botId,
                  }).catch(() => {});
                }
                this.setState({
                  pausedAssistantIds: { ...this.state.pausedAssistantIds, [botId]: nextPaused },
                });
              }}
              onHaptic={this.viewModel.onHaptic}
            />
          )}
          {appId === "assets" &&
            (this.state.assetsEditor ? (
              <AssetsEditorSurface
                dark={dark}
                touch={touch}
                kind={this.state.assetsEditor.kind}
                backLabel={copy.modals.assetsBackLabel}
                headingTitle={
                  this.state.assetsEditor.kind === "environment"
                    ? copy.modals.assetsEnvHeading
                    : copy.modals.assetsConnHeading
                }
                basicInfoTitle={copy.modals.assetsBasicInfo}
                nameLabel={copy.settings.server.nameLabel}
                nameValue={this.state.assetsEditor.name}
                apiUrlLabel={copy.modals.assetsApiUrlLabel}
                apiUrlValue={this.state.assetsEditor.apiUrl}
                apiKeyLabel={copy.modals.assetsApiKeyLabel}
                apiKeyValue={this.state.assetsEditor.apiKey}
                endpointsOpen={true}
                endpointSettingsLabel={copy.modals.assetsApiUrlLabel}
                saveLabel={copy.sidebar.save}
                saveDisabled={this.state.assetsEditor.name.trim().length === 0}
                cancelLabel={copy.sidebar.cancel}
                onBack={() => this.setState({ assetsEditor: null })}
                onCancel={() => this.setState({ assetsEditor: null })}
                onChangeName={(name) =>
                  this.state.assetsEditor &&
                  this.setState({ assetsEditor: { ...this.state.assetsEditor, name } })
                }
                onChangeApiUrl={(apiUrl) =>
                  this.state.assetsEditor &&
                  this.setState({ assetsEditor: { ...this.state.assetsEditor, apiUrl } })
                }
                onChangeApiKey={(apiKey) =>
                  this.state.assetsEditor &&
                  this.setState({ assetsEditor: { ...this.state.assetsEditor, apiKey } })
                }
                onSave={() => {
                  const ed = this.state.assetsEditor;
                  if (!ed || !ed.name.trim()) return;
                  if (ed.kind === "environment") {
                    const id = ed.id ?? `env-${Date.now()}`;
                    const nextEnv: AssetEnvironmentItem = {
                      id,
                      name: ed.name.trim(),
                      description: ed.apiUrl.trim() || ac.assetsLocalDesc,
                      source: "personal",
                      editable: true,
                    };
                    this.setState({
                      remoteEnvironments: [
                        ...this.state.remoteEnvironments.filter((e) => e.id !== id),
                        nextEnv,
                      ],
                      assetsEditor: null,
                    });
                  } else {
                    const id = ed.id ?? `conn-${Date.now()}`;
                    const nextConn: AssetConnectionItem = {
                      id,
                      key: id,
                      name: ed.name.trim(),
                      description: ed.apiUrl.trim() || copy.modals.assetsApiKeyLabel,
                      kind: "cloud",
                    };
                    this.setState({
                      customConnections: [
                        ...this.state.customConnections.filter((c) => c.id !== id),
                        nextConn,
                      ],
                      assetsEditor: null,
                    });
                  }
                }}
                onHaptic={this.viewModel.onHaptic}
              />
            ) : (
              <AssetsSurface
                dark={dark}
                touch={touch}
                title={ac.assetsTitle}
                subtitle={ac.assetsSubtitle}
                activeTab={this.state.assetsTab}
                librariesLabel={ac.assetsLibraries}
                environmentsLabel={ac.assetsEnvironments}
                connectionsLabel={ac.assetsConnections}
                refreshLabel={copy.sidebar.usageRefresh}
                loadingLabel={copy.settings.archived.loadingText}
                searchQuery={this.state.assetsQuery}
                searchPlaceholder={copy.sidebar.searchPlaceholder}
                libraries={this.state.remoteSkills}
                libraryEmptyText={ac.assetsEmpty}
                libraryBoundaryText={ac.assetsLocalDesc}
                libraryDetailsTitle={ac.assetsLibraries}
                platformTitle={ac.assetsPlatform}
                localLabel={ac.assetsLocalTitle}
                localDescription={ac.assetsLocalDesc}
                personalEnvironmentsTitle={ac.assetsEnvironments}
                environments={[
                  ...this.state.servers.map((s) => ({
                    id: s.id,
                    name: s.name,
                    description: s.url,
                    source: "personal" as const,
                    editable: true,
                  })),
                  ...this.state.remoteEnvironments,
                ]}
                emptyEnvironmentText={ac.assetsEmpty}
                noResultsText={copy.search.emptyStatus}
                createEnvironmentLabel={copy.modals.assetsEnvHeading}
                clearFiltersLabel={copy.sidebar.clearSearch}
                environmentSaveHint={ac.assetsLocalDesc}
                viewAssistantsLabel={copy.sidebar.assistants}
                connectionsTitle={ac.assetsConnections}
                connections={this.state.customConnections}
                emptyConnectionsText={ac.assetsEmpty}
                providerAboutText={ac.assetsLocalDesc}
                addAccountLabel={copy.modals.assetsConnHeading}
                onTabChange={(tab) => this.setState({ assetsTab: tab })}
                onRefresh={() => {
                  const srv = this.getConnectedActiveServer();
                  if (srv) this.refreshServerCatalog(srv.id);
                }}
                onSearchChange={(q) => this.setState({ assetsQuery: q })}
                onClearFilters={() => this.setState({ assetsQuery: "" })}
                onOpenLibrary={() => {}}
                onOpenEnvironment={(id) => {
                  const srv = this.state.servers.find((s) => s.id === id);
                  if (srv) {
                    this.openSettingsSection("servers");
                    return;
                  }
                  const env = this.state.remoteEnvironments.find((e) => e.id === id);
                  if (env) {
                    this.setState({
                      assetsEditor: {
                        kind: "environment",
                        id: env.id,
                        name: env.name,
                        apiUrl: env.description,
                        apiKey: "",
                      },
                    });
                  }
                }}
                onCreateEnvironment={() =>
                  this.setState({
                    assetsEditor: {
                      kind: "environment",
                      id: null,
                      name: "",
                      apiUrl: "",
                      apiKey: "",
                    },
                  })
                }
                onViewAssistants={() => this.setState({ route: { kind: "app", appId: "assistants" } })}
                onOpenConnection={(id) => {
                  const conn = this.state.customConnections.find((c) => c.id === id);
                  if (conn) {
                    this.setState({
                      assetsEditor: {
                        kind: "connection",
                        id: conn.id,
                        name: conn.name,
                        apiUrl: conn.description,
                        apiKey: "",
                      },
                    });
                  }
                }}
                onAddAccount={() =>
                  this.setState({
                    assetsEditor: {
                      kind: "connection",
                      id: null,
                      name: "",
                      apiUrl: "",
                      apiKey: "",
                    },
                  })
                }
                onHaptic={this.viewModel.onHaptic}
              />
            ))}
        </view>
      </scroll>
    </view>;
  }

  private resolveConversationDiffData(
    conversationKey: string,
    turnIdHint: string | null,
    selectedPath: string | null,
  ): {
    readonly files: readonly TurnDiffReviewFileItem[];
    readonly lines: readonly TurnDiffReviewNativeLine[];
  } {
    const kernelState = this.sessionKernel.getThreadState(conversationKey);
    const diffsMap = kernelState?.diffsByTurnId ?? {};
    const diffKeys = Object.keys(diffsMap);
    const activeRecord =
      (turnIdHint && diffsMap[turnIdHint]) ||
      (diffKeys.length > 0 ? diffsMap[diffKeys[diffKeys.length - 1]!] : undefined);

    let rawDiff = activeRecord?.unifiedDiff ?? "";
    let files: readonly TurnDiffReviewFileItem[] = activeRecord?.files ?? [];

    if (!rawDiff && files.length === 0) {
      const thread = this.state.threadsByKey[conversationKey];
      for (const item of thread?.items ?? []) {
        if (item.kind === "resource" && item.card.kind === "turn-diff") {
          rawDiff = item.card.diffTokens ? item.card.diffTokens.map((t) => t.text).join("") : "";
          files = item.card.files.map((f) => ({
            path: f.path,
            additions: f.additions,
            deletions: f.deletions,
          }));
        }
      }
    }

    if (!rawDiff) {
      return { files, lines: [] };
    }

    const lines: TurnDiffReviewNativeLine[] = [];
    const rawLines = rawDiff.split("\n");
    let currentPath: string | null = null;
    for (let idx = 0; idx < rawLines.length; idx += 1) {
      const line = rawLines[idx]!;
      if (line.startsWith("diff --git a/")) {
        const sep = line.lastIndexOf(" b/");
        if (sep > 13 && sep + 3 < line.length) {
          currentPath = line.slice(sep + 3).trim();
        }
      } else if (line.startsWith("+++ ")) {
        const cleaned = line
          .slice(4)
          .trim()
          .replace(/^b\//, "");
        if (cleaned && cleaned !== "/dev/null") {
          currentPath = cleaned;
        }
      }
      if (selectedPath !== null && currentPath !== null && currentPath !== selectedPath) {
        continue;
      }
      const kind: TurnDiffReviewNativeLine["kind"] =
        line.startsWith("diff --git") || line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("index ")
          ? "meta"
          : line.startsWith("@@")
            ? "hunk"
            : line.startsWith("+")
              ? "add"
              : line.startsWith("-")
                ? "del"
                : "ctx";
      lines.push({
        key: `dl-${idx}`,
        kind,
        text: line,
      });
    }
    return { files, lines };
  }

  private renderRightPanelContent(
    conversationKey: string,
    thread: NativeThreadRecord,
    copy: NativeAppCopy,
  ): void {
    const { touch, dark, c, m } = resolveEnvironment(this);
    const activeTab = this.state.rightPanelActiveTab;
    const diffData = this.resolveConversationDiffData(conversationKey, null, null);
    const planSteps = thread.activeTodo?.kind === "todo" ? thread.activeTodo.entries : [];

    <view width="100%" height="100%" flexDirection="column" accessibilityId="oc-native-right-panel">
      <RightPanelHeaderSurface
        dark={dark}
        touch={touch}
        fullWidth={this.state.rightPanelMaximized}
        showMaximize={this.state.viewportWidth >= 960}
        maximizeLabel={
          this.state.rightPanelMaximized ? copy.rightPanel.restoreLabel : copy.rightPanel.maximizeLabel
        }
        newTabLabel={copy.rightPanel.newTabLabel}
        tabs={
          activeTab === null
            ? []
            : [
                {
                  id: activeTab,
                  title:
                    activeTab === "changes"
                      ? copy.rightPanel.changesTabTitle
                      : copy.rightPanel.planTabTitle,
                  icon: activeTab === "changes" ? "diffFile" : "check",
                  active: true,
                  closable: true,
                  closeLabel: copy.rightPanel.closeLabel,
                },
              ]
        }
        onActivateTab={(id) => {
          if (id === "changes" || id === "plan") {
            this.setState({ rightPanelActiveTab: id });
          }
        }}
        onCloseTab={() => this.setState({ rightPanelActiveTab: null })}
        onOpenNewTabMenu={() => this.setState({ rightPanelActiveTab: null })}
        onToggleFullWidth={() =>
          this.setState({ rightPanelMaximized: !this.state.rightPanelMaximized })
        }
        onHaptic={this.viewModel.onHaptic}
      />
      <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} width="100%">
        {activeTab === null && (
          <RightPanelLauncherSurface
            dark={dark}
            touch={touch}
            mode="launcher"
            emptyHint={copy.rightPanel.emptyHint}
            noActionsText={copy.rightPanel.noActionsText}
            actions={[
              {
                id: "changes",
                label: copy.rightPanel.changesTabTitle,
                creationLabel: copy.rightPanel.changesTabTitle,
                icon: "diffFile",
              },
              {
                id: "plan",
                label: copy.rightPanel.planTabTitle,
                creationLabel: copy.rightPanel.planTabTitle,
                icon: "check",
              },
            ]}
            onSelectAction={(id) => {
              if (id === "changes" || id === "plan") {
                this.setState({ rightPanelActiveTab: id });
              }
            }}
            onHaptic={this.viewModel.onHaptic}
          />
        )}
        {activeTab === "changes" && (
          <TurnDiffReviewSurface
            dark={dark}
            touch={touch}
            title={copy.diffReview.title}
            readOnlyLabel={copy.diffReview.readOnlyLabel}
            allFilesLabel={copy.diffReview.allFilesLabel}
            filesNavLabel={copy.diffReview.filesNavLabel}
            selectedPath={null}
            files={diffData.files}
            unavailable={diffData.files.length === 0 && diffData.lines.length === 0}
            unavailableLabel={copy.diffReview.unavailableLabel}
            nativeDiffLines={diffData.lines}
            onSelectPath={(path) =>
              this.setState({
                diffReviewModal: {
                  conversationKey,
                  turnId: null,
                  selectedPath: path,
                },
              })
            }
            onHaptic={this.viewModel.onHaptic}
          />
        )}
        {activeTab === "plan" && (
          <scroll width="100%" height="100%" bounces={true}>
            <view width="100%" padding={18} gap={10}>
              <label
                value={copy.rightPanel.planTabTitle}
                font={m.fonts.sectionTitle}
                color={c.ink}
                accessibilityCategory="header"
              />
              {planSteps.length === 0 ? (
                <label value={copy.rightPanel.planEmptyHint} font={m.fonts.detail} color={c.muted} numberOfLines={3} />
              ) : (
                planSteps.map((step, idx) => (
                  <view
                    key={`plan-step-${idx}`}
                    flexDirection="row"
                    alignItems="center"
                    gap={10}
                    paddingTop={8}
                    paddingBottom={8}
                    paddingLeft={12}
                    paddingRight={12}
                    borderRadius={10}
                    backgroundColor={c.surface}
                    borderWidth={0.5}
                    borderColor={c.border}
                  >
                    <Icon
                      name={step.status === "complete" ? "check" : "clock"}
                      size={14}
                      color={step.status === "complete" ? c.success : step.status === "in-progress" ? c.accent : c.muted}
                    />
                    <label value={step.text} font={m.fonts.body} color={c.ink} flexShrink={1} numberOfLines={3} />
                  </view>
                ))
              )}
            </view>
          </scroll>
        )}
      </view>
    </view>;
  }

  private renderConversationStage(conversationKey: string, copy: NativeAppCopy): void {
    const { touch, dark, c } = resolveEnvironment(this);
    const thread = this.state.threadsByKey[conversationKey];
    if (!thread) {
      this.renderWelcomeStage(copy);
      return;
    }

    const connectedSrv = this.getConnectedActiveServer();
    const activeModel = this.getSelectedModel();
    const draftValue = this.state.composerDraftByKey[conversationKey] ?? "";
    const models = this.getActiveModelsList();
    const suggestions = buildComposerSuggestions(draftValue, models);
    const queuedList = this.state.queuedPromptsByKey[conversationKey] ?? [];

    const effortLabelMap: Record<string, string> = {
      low: copy.modelPicker.effortLow,
      medium: copy.modelPicker.effortMedium,
      high: copy.modelPicker.effortHigh,
      xhigh: copy.modelPicker.effortMax,
    };

    const permLabel =
      this.state.prefs.permissionMode === "never"
        ? copy.chat.permissionFullAuto
        : this.state.prefs.permissionMode === "auto-edit"
          ? copy.chat.permissionAutoEdit
          : copy.chat.permissionAsk;

    const { stageSafeArea } = this.getShellSafeAreaAllocation();
    const wideRightSplit = this.state.viewportWidth >= 960;

    <view width="100%" height="100%" flexDirection="row" position="relative">
      <view flexGrow={1} flexShrink={1} flexBasis={0} minWidth={0} height="100%">
        <MobileNativeChatSurface
          conversationKey={conversationKey}
          dark={dark}
          touch={touch}
          transparentStage={true}
          safeAreaTop={stageSafeArea.edge.top}
          safeAreaRight={this.state.rightPanelOpen && wideRightSplit ? 0 : stageSafeArea.edge.right}
          safeAreaBottom={stageSafeArea.edge.bottom}
          safeAreaLeft={stageSafeArea.edge.left}
          safeHeaderLeft={stageSafeArea.header.left}
          safeHeaderRight={this.state.rightPanelOpen && wideRightSplit ? 12 : stageSafeArea.header.right}
          safeHeaderTop={stageSafeArea.header.top}
          keyboardHeight={this.viewModel.keyboardHeight ?? 0}
          scrollToBottomSeq={this.state.scrollToBottomSeq}
          hasOlderHistory={Boolean(thread.hasOlder)}
          loadingOlderHistory={Boolean(thread.loadingOlder)}
          bannerMessage={thread.readError ?? null}
          bannerTone={thread.readError ? "warning" : undefined}
          header={{
            title: thread.title || copy.chat.draftTitle,
            subtitle: connectedSrv ? connectedSrv.name : copy.chat.offlineSubtitle,
            isStreaming: Boolean(thread.running),
            showSidebarButton: !this.isWideSplitLayout() || !this.state.sidebarExpanded,
            showSearchButton: true,
            showNewChatButton: true,
            showRightPanelButton: true,
            rightPanelActive: this.state.rightPanelOpen,
          }}
          emptyState={{
            heading: copy.chat.emptyHeading,
            description: connectedSrv
              ? copy.chat.emptyConnectedDescription
              : copy.chat.emptyOfflineDescription,
            hostLabel: connectedSrv ? connectedSrv.name : copy.sidebar.accountAnonymous,
            hostRole: connectedSrv ? "server" : "local",
            hostStatusTone: connectedSrv ? "ready" : "offline",
            workspaceLabel: copy.draftStarters.workspaceDefaultLabel,
            starterPrompts: [
              {
                id: "review",
                label: copy.draftStarters.reviewCodeLabel,
                prompt: copy.draftStarters.reviewCodePrompt,
                icon: "diffFile",
              },
              {
                id: "tests",
                label: copy.draftStarters.writeTestsLabel,
                prompt: copy.draftStarters.writeTestsPrompt,
                icon: "check",
              },
              {
                id: "plan",
                label: copy.draftStarters.planFeatureLabel,
                prompt: copy.draftStarters.planFeaturePrompt,
                icon: "sparkle",
              },
            ],
          }}
          items={thread.items}
          activeTodo={thread.activeTodo ?? null}
          pendingInteraction={thread.pendingInteraction?.model ?? null}
          composer={{
            visible: true,
            presentation: "workbench",
            value: draftValue,
            bufferSync: {
              seq: this.state.composerBufferSeq,
              text: draftValue,
              selection: [draftValue.length, draftValue.length],
            },
            placeholder: connectedSrv
              ? copy.chat.composerPlaceholder
              : copy.chat.composerOfflinePlaceholder,
            returnSubmits: !touch,
            isStreaming: Boolean(thread.running),
            draftError: this.state.composerErrorByKey[conversationKey],
            dismissErrorLabel: copy.sidebar.cancel,
            replyBanner: this.state.composerReplyQuote
              ? {
                  authorLabel: copy.chat.labels.quoteReply ?? copy.brandName,
                  preview: this.state.composerReplyQuote,
                  cancelLabel: copy.sidebar.cancel,
                }
              : null,
            localQueuedItems: queuedList.map((txt, idx) => ({
              id: `q-${idx}`,
              preview: txt,
              statusLabel: "Queued",
            })),
            suggestions,
            attachmentsEnabled: true,
            addLabel: copy.chat.addAttachmentLabel,
            attachFilesLabel: copy.chat.attachFilesLabel,
            modelLabel: activeModel.label,
            effortLabel: effortLabelMap[this.state.prefs.selectedEffortId] ?? this.state.prefs.selectedEffortId,
            fastActive: this.state.prefs.fastMode,
            modelTriggerTitle: copy.modelPicker.changeModelAria,
            showPermissions: true,
            permissionsLabel: permLabel,
            permissionsAriaLabel: copy.chat.permissionsLabel,
            permissionsOpen: this.state.composerPermissionsOpen,
            permissionItems: [
              {
                id: "on-request",
                label: copy.chat.permissionAsk,
                description: copy.chat.permissionAskDesc,
                selected: this.state.prefs.permissionMode === "on-request",
              },
              {
                id: "auto-edit",
                label: copy.chat.permissionAutoEdit,
                description: copy.chat.permissionAutoEditDesc,
                selected: this.state.prefs.permissionMode === "auto-edit",
              },
              {
                id: "never",
                label: copy.chat.permissionFullAuto,
                description: copy.chat.permissionFullAutoDesc,
                selected: this.state.prefs.permissionMode === "never",
              },
            ],
            mentionSuggestionsEnabled: true,
            mentionButtonLabel: copy.chat.mentionLabel,
            stopVisible: Boolean(thread.running),
            primaryAction: "send",
            primaryActionLabel: copy.chat.sendLabel,
            stopLabel: copy.chat.stopLabel,
            primaryDisabled: draftValue.trim().length === 0,
          }}
          labels={copy.chat.labels}
          onAction={(action, payloadJson) =>
            this.handleNativeChatSurfaceAction(conversationKey, action, payloadJson)
          }
          onHaptic={this.viewModel.onHaptic}
        />
      </view>

      {this.state.rightPanelOpen && wideRightSplit && (
        <view
          width={this.state.rightPanelMaximized ? "50%" : 368}
          height="100%"
          borderWidth="0 0 0 0.5"
          borderColor={c.border}
          backgroundColor={c.canvas}
          paddingTop={stageSafeArea.edge.top}
          paddingBottom={stageSafeArea.edge.bottom}
          paddingRight={stageSafeArea.edge.right}
        >
          {this.renderRightPanelContent(conversationKey, thread, copy)}
        </view>
      )}

      {this.state.rightPanelOpen && !wideRightSplit && (
        <view
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          zIndex={55}
          flexDirection="row"
        >
          <view
            flexGrow={1}
            height="100%"
            backgroundColor={c.overlay}
            onTap={() => this.setState({ rightPanelOpen: false })}
          />
          <glass
            width={Math.min(368, Math.max(280, this.state.viewportWidth - 36))}
            height="100%"
            glassStyle="regular"
            backgroundColor={c.alert}
            glassTintColor={c.glassTint}
            borderWidth="0 0 0 0.5"
            borderColor={c.glassBorder}
            paddingTop={stageSafeArea.edge.top}
            paddingBottom={stageSafeArea.edge.bottom}
            paddingRight={stageSafeArea.edge.right}
          >
            {this.renderRightPanelContent(conversationKey, thread, copy)}
          </glass>
        </view>
      )}
    </view>;
  }

  private renderWelcomeStage(copy: NativeAppCopy): void {
    const { touch, dark } = resolveEnvironment(this);
    const wc = copy.welcome;
    const showSidebarBtn = !this.isWideSplitLayout() || !this.state.sidebarExpanded;
    const { stageSafeArea } = this.getShellSafeAreaAllocation();
    const welcomeHeaderPad = resolveStageHeaderPadding(stageSafeArea, {
      baseInsetX: 18,
      baseTop: 10,
      baseBottom: 8,
      buttonHeight: touch ? 42 : 32,
    });

    <view width="100%" height="100%" position="relative">
      <MobileWelcomeSurface
        dark={dark}
        touch={touch}
        safeAreaTop={stageSafeArea.edge.top}
        safeAreaRight={stageSafeArea.edge.right}
        safeAreaBottom={stageSafeArea.edge.bottom}
        safeAreaLeft={stageSafeArea.edge.left}
        safeHeaderTop={stageSafeArea.header.top}
        themePreference={this.state.prefs.themeMode}
        hasSourceSettings={Boolean(this.viewModel.onOpenSourceSettings)}
        brandLabel={copy.brandName}
        title={wc.title}
        subtitle={wc.subtitle}
        connectGroupTitle={wc.connectGroupTitle}
        scanQrTitle={this.viewModel.onOpenQrScanner ? wc.scanQrTitle : undefined}
        connectServerTitle={wc.connectServerTitle}
        connectServerDetail={wc.connectServerDetail}
        exploreOfflineTitle={wc.exploreOfflineTitle}
        exploreOfflineDetail={wc.exploreOfflineDetail}
        sourceSettingsTitle={wc.sourceSettingsTitle}
        sourceSettingsDetail={wc.sourceSettingsDetail}
        openStyleLabBtn={wc.openStyleLabBtn}
        appearanceModeTitle={wc.appearanceModeTitle}
        lightLabel={wc.light}
        darkLabel={wc.dark}
        systemLabel={wc.system}
        onScanQr={this.viewModel.onOpenQrScanner}
        onConnect={() => this.openSettingsSection("servers")}
        onExplore={() => {
          const firstKey = this.state.threadOrder[0];
          this.updatePrefs({ onboarded: true });
          if (firstKey) {
            this.setState({ route: { kind: "conversation", conversationKey: firstKey } });
          } else {
            this.startNewDraftConversation();
          }
        }}
        onOpenStyleLab={() => this.openSettingsSection("uikit")}
        onOpenSourceSettings={this.viewModel.onOpenSourceSettings}
        onThemePreferenceChange={(pref) => this.updatePrefs({ themeMode: pref })}
        onHaptic={this.viewModel.onHaptic}
      />

      {showSidebarBtn && (
        <layout
          position="absolute"
          top={welcomeHeaderPad.paddingTop}
          left={welcomeHeaderPad.paddingLeft}
          zIndex={20}
        >
          <GlassIconPill
            id="oc-welcome-sidebar-btn"
            label={copy.chat.labels.sidebarButton}
            icon="sidebarLeft"
            onPress={() => {
              if (this.isWideSplitLayout()) {
                this.setState({ sidebarExpanded: true });
              } else {
                this.setState({ mobileDrawerOpen: true });
              }
            }}
          />
        </layout>
      )}
    </view>;
  }

  private renderSearchModal(copy: NativeAppCopy): void {
    if (!this.state.searchModalOpen) return;
    const { touch, dark, c } = resolveEnvironment(this);
    const sc = copy.search;
    const q = this.state.searchModalQuery.trim().toLowerCase();
    const matched = this.state.threadOrder
      .map((k) => this.state.threadsByKey[k])
      .filter((t): t is NativeThreadRecord => {
        if (!t || t.archived) return false;
        if (!q) return true;
        return t.title.toLowerCase().includes(q) || t.preview.toLowerCase().includes(q);
      });

    const items: ConversationSearchResultItem[] = matched.map((t, idx) => {
      const srv = this.state.servers.find((s) => s.id === t.hostId);
      return {
        key: t.key,
        index: idx,
        selectableIndex: idx,
        title: t.title,
        snippet: t.preview || undefined,
        serverLabel: srv ? srv.name : copy.sidebar.accountAnonymous,
        icon: t.isLocalDraft ? "compose" : "chat",
        selected: idx === this.state.searchSelectedIndex,
      };
    });

    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      zIndex={80}
      backgroundColor={c.overlay}
      paddingTop={Math.max(48, (this.viewModel.safeAreaTop ?? 0) + 32)}
      paddingLeft={20}
      paddingRight={20}
      alignItems="center"
      onTap={() => this.setState({ searchModalOpen: false })}
    >
      <view width="100%" maxWidth={600} onTap={() => {}}>
        <ConversationSearchSurface
          dark={dark}
          touch={touch}
          placeholder={sc.placeholder}
          clearLabel={sc.clearLabel}
          closeLabel={sc.closeLabel}
          query={this.state.searchModalQuery}
          sectionHeading={sc.sectionHeading}
          scopeLabel={sc.scopeLabel}
          statusText={
            items.length === 0 ? sc.emptyStatus : `${items.length} ${sc.matchCountSuffix}`
          }
          items={items}
          onQueryChange={(val) =>
            this.setState({ searchModalQuery: val, searchSelectedIndex: 0 })
          }
          onHoverItem={(idx) => this.setState({ searchSelectedIndex: idx })}
          onSelectItem={(idx) => {
            const chosen = matched[idx];
            if (chosen) {
              this.setState({ searchModalOpen: false });
              if (chosen.isLocalDraft) {
                this.setState({ route: { kind: "conversation", conversationKey: chosen.key } });
              } else {
                this.openConversationThread(chosen.hostId, chosen.threadId);
              }
            }
          }}
          onSubmitSelected={() => {
            const chosen = matched[this.state.searchSelectedIndex];
            if (chosen) {
              this.setState({ searchModalOpen: false });
              if (chosen.isLocalDraft) {
                this.setState({ route: { kind: "conversation", conversationKey: chosen.key } });
              } else {
                this.openConversationThread(chosen.hostId, chosen.threadId);
              }
            }
          }}
          onClose={() => this.setState({ searchModalOpen: false })}
          onHaptic={this.viewModel.onHaptic}
        />
      </view>
    </view>;
  }

  private renderRenameModal(copy: NativeAppCopy): void {
    if (!this.state.renameTargetKey) return;
    const { touch, dark, c, m } = resolveEnvironment(this);

    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      zIndex={85}
      backgroundColor={c.overlay}
      alignItems="center"
      justifyContent="center"
      paddingLeft={20}
      paddingRight={20}
      onTap={() => this.setState({ renameTargetKey: null, renameDraftTitle: "" })}
    >
      <view
        width="100%"
        maxWidth={400}
        padding={20}
        borderRadius={m.radii.modal}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        gap={16}
        onTap={() => {}}
      >
        <label
          value={copy.sidebar.renameModalTitle}
          font={m.fonts.sectionTitle}
          color={c.ink}
        />
        <TextField
          id="oc-rename-thread-input"
          label={copy.sidebar.renameModalTitle}
          value={this.state.renameDraftTitle}
          placeholder={copy.sidebar.renamePlaceholder}
          clearTitle={copy.sidebar.clearSearch}
          touch={touch}
          dark={dark}
          onChange={(v) => this.setState({ renameDraftTitle: v })}
          onSubmit={() => this.commitRenameThread()}
        />
        <view flexDirection="row" justifyContent="flex-end" gap={10}>
          <Button
            id="oc-rename-cancel"
            title={copy.sidebar.cancel}
            variant="secondary"
            size="sm"
            touch={touch}
            dark={dark}
            onPress={() => this.setState({ renameTargetKey: null, renameDraftTitle: "" })}
          />
          <Button
            id="oc-rename-save"
            title={copy.sidebar.save}
            variant="primary"
            size="sm"
            touch={touch}
            dark={dark}
            disabled={this.state.renameDraftTitle.trim().length === 0}
            onPress={() => this.commitRenameThread()}
          />
        </view>
      </view>
    </view>;
  }

  private renderDiffReviewModal(copy: NativeAppCopy): void {
    const modal = this.state.diffReviewModal;
    if (!modal) return;
    const { touch, dark, c, m } = resolveEnvironment(this);
    const diffData = this.resolveConversationDiffData(
      modal.conversationKey,
      modal.turnId,
      modal.selectedPath,
    );

    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      zIndex={88}
      backgroundColor={c.overlay}
      alignItems="center"
      justifyContent="center"
      paddingTop={Math.max(28, (this.viewModel.safeAreaTop ?? 0) + 12)}
      paddingBottom={Math.max(24, (this.viewModel.safeAreaBottom ?? 0) + 12)}
      paddingLeft={16}
      paddingRight={16}
      onTap={() => this.setState({ diffReviewModal: null })}
      accessibilityId="oc-diff-review-modal-backdrop"
    >
      <view
        width="100%"
        maxWidth={820}
        height="86%"
        borderRadius={m.radii.modal}
        backgroundColor={c.surface}
        borderWidth={0.5}
        borderColor={c.border}
        position="relative"
        slowClipping={true}
        onTap={() => {}}
      >
        <TurnDiffReviewSurface
          dark={dark}
          touch={touch}
          title={copy.diffReview.title}
          readOnlyLabel={copy.diffReview.readOnlyLabel}
          allFilesLabel={copy.diffReview.allFilesLabel}
          filesNavLabel={copy.diffReview.filesNavLabel}
          selectedPath={modal.selectedPath}
          files={diffData.files}
          unavailable={diffData.files.length === 0 && diffData.lines.length === 0}
          unavailableLabel={copy.diffReview.unavailableLabel}
          nativeDiffLines={diffData.lines}
          onSelectPath={(path) =>
            this.setState({
              diffReviewModal: {
                ...modal,
                selectedPath: path,
              },
            })
          }
          onHaptic={this.viewModel.onHaptic}
        />
        <layout position="absolute" top={12} right={14} zIndex={10}>
          <GlassIconPill
            id="oc-diff-review-close"
            label={copy.diffReview.closeLabel}
            icon="close"
            onPress={() => this.setState({ diffReviewModal: null })}
          />
        </layout>
      </view>
    </view>;
  }

  private renderAssistantModals(copy: NativeAppCopy): void {
    const { touch, dark, c } = resolveEnvironment(this);
    const editor = this.state.assistantEditor;
    const mem = this.state.assistantMemoryModal;

    if (editor) {
      const envOptions = [
        { id: "local", title: copy.sidebar.accountAnonymous },
        ...this.state.servers.map((s) => ({ id: s.id, title: s.name })),
        ...this.state.remoteEnvironments.map((e) => ({ id: e.id, title: e.name })),
      ];
      <view
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        zIndex={89}
        backgroundColor={c.overlay}
        alignItems="center"
        justifyContent="center"
        paddingLeft={16}
        paddingRight={16}
        onTap={() => this.setState({ assistantEditor: null })}
      >
        <view width="100%" maxWidth={540} onTap={() => {}}>
          <AssistantEditorModalSurface
            dark={dark}
            touch={touch}
            title={copy.modals.assistantEditorTitle}
            closeLabel={copy.diffReview.closeLabel}
            privacyHint={copy.modals.assistantPrivacyHint}
            nameLabel={copy.modals.assistantNameLabel}
            nameValue={editor.name}
            dutiesLabel={copy.modals.assistantDutiesLabel}
            dutiesValue={editor.duties}
            environmentLabel={copy.modals.assistantEnvLabel}
            environmentHint={copy.modals.assistantEnvHint}
            environmentValue={editor.envId}
            environmentOptions={envOptions}
            cancelLabel={copy.sidebar.cancel}
            submitLabel={copy.sidebar.save}
            submitDisabled={editor.name.trim().length === 0}
            onChangeName={(name) =>
              this.state.assistantEditor &&
              this.setState({ assistantEditor: { ...this.state.assistantEditor, name } })
            }
            onChangeDuties={(duties) =>
              this.state.assistantEditor &&
              this.setState({ assistantEditor: { ...this.state.assistantEditor, duties } })
            }
            onChangeEnvironment={(envId) =>
              this.state.assistantEditor &&
              this.setState({ assistantEditor: { ...this.state.assistantEditor, envId } })
            }
            onCancel={() => this.setState({ assistantEditor: null })}
            onSubmit={() => {
              const cur = this.state.assistantEditor;
              if (!cur || !cur.name.trim()) return;
              const srv = this.getConnectedActiveServer();
              if (srv) {
                void this.sendRpcRequest(srv.id, "actor/upsert", {
                  id: cur.id,
                  displayName: cur.name.trim(),
                  duties: cur.duties.trim(),
                  environmentId: cur.envId,
                }).catch(() => {});
              }
              const nextActor: AssistantActorCardItem = {
                id: cur.id,
                title: cur.name.trim(),
                badgeText: "Native",
                statusText: srv ? copy.settings.server.statusConnected : copy.chat.offlineSubtitle,
                dutiesText: cur.duties.trim() || undefined,
                paused: Boolean(this.state.pausedAssistantIds[cur.id]),
                primaryActionKind: "chat",
                primaryActionLabel: copy.settings.apps.assistantsChat,
                memoryLabel: copy.settings.apps.assistantsMemory,
                settingsLabel: copy.sidebar.settings,
              };
              if (cur.id !== "native-codex") {
                this.setState({
                  remoteAssistants: [
                    ...this.state.remoteAssistants.filter((a) => a.id !== cur.id),
                    nextActor,
                  ],
                  assistantEditor: null,
                });
              } else {
                this.setState({ assistantEditor: null });
              }
            }}
            onHaptic={this.viewModel.onHaptic}
          />
        </view>
      </view>;
    }

    if (mem) {
      const memRows: ValdiMemoryRowItem[] = [];
      <view
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        zIndex={90}
        backgroundColor={c.overlay}
        alignItems="center"
        justifyContent="center"
        paddingLeft={16}
        paddingRight={16}
        onTap={() => this.setState({ assistantMemoryModal: null })}
      >
        <view width="100%" maxWidth={620} onTap={() => {}}>
          <AssistantMemoryModalSurface
            dark={dark}
            touch={touch}
            title={copy.modals.assistantMemoryTitle}
            privacyHint={copy.modals.assistantPrivacyHint}
            closeLabel={copy.diffReview.closeLabel}
            mode={mem.mode}
            factsTabLabel={copy.modals.assistantFactsTab}
            documentsTabLabel={copy.modals.assistantDocsTab}
            searchPlaceholder={copy.sidebar.searchPlaceholder}
            clearSearchLabel={copy.sidebar.clearSearch}
            searchQuery={mem.query}
            kindLabel={copy.sidebar.filters}
            kindValue={mem.kindFilter}
            kindOptions={[{ id: "all", title: copy.modals.assistantKindAll }]}
            refreshLabel={copy.sidebar.usageRefresh}
            emptyText={copy.modals.assistantMemoryEmpty}
            rows={memRows}
            detailOpen={mem.selectedRowId !== null}
            backLabel={copy.modals.assetsBackLabel}
            onModeChange={(mode) =>
              this.state.assistantMemoryModal &&
              this.setState({ assistantMemoryModal: { ...this.state.assistantMemoryModal, mode } })
            }
            onSearchChange={(query) =>
              this.state.assistantMemoryModal &&
              this.setState({ assistantMemoryModal: { ...this.state.assistantMemoryModal, query } })
            }
            onSubmitSearch={() => {}}
            onKindChange={(kindFilter) =>
              this.state.assistantMemoryModal &&
              this.setState({ assistantMemoryModal: { ...this.state.assistantMemoryModal, kindFilter } })
            }
            onRefresh={() => {}}
            onSelectRow={(selectedRowId) =>
              this.state.assistantMemoryModal &&
              this.setState({
                assistantMemoryModal: { ...this.state.assistantMemoryModal, selectedRowId },
              })
            }
            onBackToList={() =>
              this.state.assistantMemoryModal &&
              this.setState({
                assistantMemoryModal: { ...this.state.assistantMemoryModal, selectedRowId: null },
              })
            }
            onClose={() => this.setState({ assistantMemoryModal: null })}
            onHaptic={this.viewModel.onHaptic}
          />
        </view>
      </view>;
    }
  }

  onRender(): void {
    const env = this.syncEnvironmentAndTheme(this.state.prefs);
    const { c } = resolveEnvironment(this);
    const copy = resolveNativeAppCopy(this.state.prefs.locale);
    const wideSplit = this.isWideSplitLayout();
    const splitSidebarVisible = wideSplit && this.state.sidebarExpanded;
    const effectiveSidebarWidth = this.getEffectiveSidebarWidth();
    const safeAlloc = this.getShellSafeAreaAllocation();
    const shell = env.shell;
    const stageRadius =
      splitSidebarVisible && shell.stageCornerRadius > 0
        ? `${shell.stageCornerRadius} 0 0 ${shell.stageCornerRadius}`
        : 0;

    <view
      width="100%"
      height="100%"
      position="relative"
      background={shell.windowGradient}
      backgroundColor={c.canvas}
      accessibilityId="oc-pure-native-workbench-root"
      onLayout={(frame) => {
        if (frame.width > 0 && Math.abs(frame.width - this.state.viewportWidth) > 1) {
          this.setState({ viewportWidth: frame.width });
        }
      }}
    >
      {/* Atmospheric top-left window highlight matching OpenCraft theme-engine windowHighlight */}
      {shell.ambientGlow && (
        <view
          position="absolute"
          top={-160}
          left={-120}
          width={680}
          height={520}
          background={shell.ambientGlow}
          touchEnabled={false}
          accessibilityNavigation="ignored"
        />
      )}

      {/* Unified Window Base Plane:
          Covers 100% of the window behind BOTH the sidebar and the rounded corner spandrels
          of the Main Stage, matching OpenCraft Web's `.app-shell-root` single-plane architecture.
          Never use a narrow `<glass>` column here (which creates iOS 26 rounded-corner notches
          and a vertical color-block discontinuity at x = sidebarWidth). */}
      <view
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        backgroundColor={shell.sidebarTint}
        touchEnabled={false}
        accessibilityId="oc-native-shell-base-plane"
        accessibilityNavigation="ignored"
      />

      <view width="100%" height="100%" flexDirection="row">
        {splitSidebarVisible && (
          <view
            width={effectiveSidebarWidth}
            height="100%"
            flexShrink={0}
            opacity={this.state.sidebarDragCollapsePreview ? 0.68 : 1}
            paddingTop={safeAlloc.sidebarTopPad}
            paddingBottom={safeAlloc.sidebarBottomPad}
            flexDirection="column"
            accessibilityId="oc-native-split-sidebar"
          >
            <view
              width="100%"
              paddingLeft={safeAlloc.sidebarHeaderLeftPad}
              paddingRight={safeAlloc.sidebarHeaderRightPad}
              paddingBottom={safeAlloc.sidebarHeaderBottomPad}
              flexShrink={0}
            >
              <GlassIconPill
                id="oc-shell-sidebar-toggle"
                label={copy.chat.labels.sidebarButton}
                icon="sidebarLeft"
                onPress={() => {
                  this.animate({ stiffness: 360, damping: 32, beginFromCurrentState: true }, () => {
                    this.setState({ sidebarExpanded: false });
                  });
                }}
              />
            </view>
            <view
              flexGrow={1}
              flexShrink={1}
              flexBasis={0}
              minHeight={0}
              width="100%"
              paddingLeft={safeAlloc.sidebarBodyLeftPad}
            >
              {this.renderSidebar(copy, false)}
            </view>
          </view>
        )}

        {/* Elevated Main Content Surface:
            1. Outer wrapper (`oc-native-stage-wrapper`) is UNCLIPPED (`slowClipping: false`) and sits above sidebar (`zIndex: 10`).
            2. `oc-native-stage-shadow-host` uses an opaque backing inset by 0.5pt + uniform `borderRadius` (shifted right by `-r`)
               so `CALayer.shadowPath` follows the exact 16pt top-left and bottom-left rounded corners smoothly with zero corner steps.
            3. Inner frame owns `slowClipping` + `stageGradient` + neutral hairline border. */}
        <view
          flexGrow={1}
          flexBasis={0}
          minWidth={0}
          height="100%"
          position="relative"
          zIndex={10}
          accessibilityId="oc-native-stage-wrapper"
        >
          {splitSidebarVisible && (
            <view
              position="absolute"
              top={0.5}
              left={0.5}
              right={shell.stageCornerRadius > 0 ? -shell.stageCornerRadius : 0}
              bottom={0.5}
              borderRadius={shell.stageCornerRadius}
              backgroundColor={env.dark ? "#18191d" : "#ffffff"}
              boxShadow={shell.stageShadow}
              touchEnabled={false}
              accessibilityId="oc-native-stage-shadow-host"
              accessibilityNavigation="ignored"
            />
          )}

          <view
            width="100%"
            height="100%"
            position="relative"
            background={shell.stageGradient}
            borderRadius={stageRadius}
            borderWidth={splitSidebarVisible ? 0.5 : 0}
            borderColor={splitSidebarVisible ? shell.stageBorderColor : undefined}
            slowClipping={splitSidebarVisible && shell.stageCornerRadius > 0}
          >
            <view
              position="absolute"
              top={-90}
              left="16%"
              right="16%"
              height={220}
              background={
                env.dark
                  ? "radial-gradient(rgba(255, 255, 255, 0.038) 0%, rgba(255, 255, 255, 0) 100%)"
                  : "radial-gradient(rgba(255, 255, 255, 0.78) 0%, rgba(255, 255, 255, 0) 100%)"
              }
              touchEnabled={false}
              accessibilityNavigation="ignored"
            />
            {this.state.route.kind === "welcome" && this.renderWelcomeStage(copy)}
            {this.state.route.kind === "conversation" &&
              this.renderConversationStage(this.state.route.conversationKey, copy)}
            {this.state.route.kind === "settings" &&
              this.renderSettingsStage(this.state.route.section, copy)}
            {this.state.route.kind === "app" &&
              this.renderApplicationStage(this.state.route.appId, copy)}
          </view>
        </view>
      </view>

      {/* Interactive Split-Sidebar Resize & Collapse Handle (matches Web SidebarResizeHandle) */}
      {splitSidebarVisible && (
        <view
          class="oc-sidebar-resize-handle"
          position="absolute"
          top={0}
          bottom={0}
          left={effectiveSidebarWidth - 8}
          width={22}
          zIndex={45}
          alignItems="center"
          justifyContent="center"
          accessibilityId="oc-sidebar-resize-handle"
          accessibilityLabel={copy.chat.labels.sidebarButton}
          onDragPredicate={(ev) => Math.abs(ev.deltaX) >= Math.abs(ev.deltaY)}
          onDrag={this.handleSidebarResizeDrag}
          onDoubleTap={() => {
            triggerHaptic("selection");
            this.animate({ stiffness: 380, damping: 34, beginFromCurrentState: true }, () => {
              this.setState({ liveSidebarWidth: null });
              this.updatePrefs({ sidebarWidth: 288 });
            });
          }}
        >
          {this.state.sidebarResizing && (
            <view
              width={3.5}
              height={38}
              borderRadius={2}
              backgroundColor={this.state.sidebarDragCollapsePreview ? c.accent : c.muted}
              opacity={this.state.sidebarDragCollapsePreview ? 0.85 : 0.45}
              touchEnabled={false}
              accessibilityNavigation="ignored"
            />
          )}
        </view>
      )}

      {/* Left-edge horizontal swipe rail to re-open collapsed split sidebar or compact drawer */}
      {((wideSplit && !this.state.sidebarExpanded) ||
        (!wideSplit && !this.state.mobileDrawerOpen)) && (
        <view
          position="absolute"
          top={64}
          bottom={0}
          left={0}
          width={22}
          zIndex={45}
          accessibilityId="oc-sidebar-edge-expand-rail"
          accessibilityNavigation="ignored"
          onDragPredicate={(ev) => ev.deltaX > 4 && Math.abs(ev.deltaX) >= Math.abs(ev.deltaY)}
          onDrag={this.handleCollapsedEdgeDrag}
        />
      )}

      {!wideSplit && this.state.mobileDrawerOpen && (
        <view
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          zIndex={60}
          flexDirection="row"
          onDragPredicate={(ev) => Math.abs(ev.deltaX) >= Math.abs(ev.deltaY)}
          onDrag={this.handleMobileDrawerDrag}
        >
          <glass
            width={296}
            height="100%"
            borderRadius="0 20 20 0"
            translationX={this.state.mobileDrawerDragX}
            glassStyle="regular"
            glassTintColor={shell.sidebarTint}
            boxShadow={env.dark ? "complex 12 0 36 rgba(0, 0, 0, 0.48)" : "complex 10 0 32 rgba(15, 23, 42, 0.14)"}
            paddingTop={safeAlloc.drawerTopPad}
            paddingBottom={safeAlloc.drawerBottomPad}
            flexDirection="column"
            accessibilityId="oc-native-drawer-sidebar"
          >
            <view
              width="100%"
              paddingLeft={safeAlloc.drawerHeaderLeftPad}
              paddingRight={safeAlloc.sidebarHeaderRightPad}
              paddingBottom={safeAlloc.drawerHeaderBottomPad}
              flexShrink={0}
            >
              <GlassIconPill
                id="oc-drawer-sidebar-close"
                label={copy.chat.labels.sidebarButton}
                icon="sidebarLeft"
                onPress={() => {
                  this.animate({ stiffness: 380, damping: 34, beginFromCurrentState: true }, () => {
                    this.setState({ mobileDrawerOpen: false, mobileDrawerDragX: 0 });
                  });
                }}
              />
            </view>
            <view
              flexGrow={1}
              flexShrink={1}
              flexBasis={0}
              minHeight={0}
              width="100%"
              paddingLeft={safeAlloc.drawerBodyLeftPad}
            >
              {this.renderSidebar(copy, true)}
            </view>
          </glass>
          <view
            flexGrow={1}
            height="100%"
            backgroundColor={c.overlay}
            opacity={Math.max(0, Math.min(1, 1 + this.state.mobileDrawerDragX / 296))}
            onTap={() => {
              this.animate({ stiffness: 380, damping: 34, beginFromCurrentState: true }, () => {
                this.setState({ mobileDrawerOpen: false, mobileDrawerDragX: 0 });
              });
            }}
          />
        </view>
      )}

      {this.renderSearchModal(copy)}
      {this.renderRenameModal(copy)}
      {this.renderDiffReviewModal(copy)}
      {this.renderAssistantModals(copy)}

      {this.state.deleteTargetKey !== null && (
        <ConfirmDialog
          id="oc-delete-thread-confirm"
          title={copy.sidebar.deleteConfirmTitle}
          message={copy.sidebar.deleteConfirmMessage}
          confirmTitle={copy.sidebar.deleteConfirmAction}
          cancelTitle={copy.sidebar.cancel}
          destructive={true}
          touch={env.touch}
          dark={env.dark}
          onConfirm={() => this.commitDeleteThread()}
          onCancel={() => this.setState({ deleteTargetKey: null })}
        />
      )}
    </view>;
  }
}
