import type { AppearanceSettingsProps, AppearanceThemeCardItem } from "./AppearanceSettingsSurface";
import type { ChatSettingsProps } from "./ChatSettingsSurface";
import type { ConversationSearchSurfaceProps } from "./ConversationSearchSurface";
import type { IconName } from "./Icon";
import type { MachineListRowItem, MachinesSettingsProps } from "./MachinesSettingsSurface";
import type { MobileWelcomeProps } from "./MobileWelcomeSurface";
import type { PluginCatalogItem, PluginDetailModel, PluginsSettingsProps } from "./PluginsSettingsSurface";
import type { ServerConnectionProps } from "./ServerConnectionSurface";
import type { ShortcutsSettingsProps } from "./ShortcutsSettingsSurface";
import {
  VALDI_SHELL_LOCALE_OPTIONS,
  VALDI_SHELL_MESSAGES,
  VALDI_THEME_CATALOG,
  type ValdiShellLocale,
  type ValdiThemeCatalogEntry,
} from "./shell-catalog.generated";
import type { TokenUsageDashboardProps, TokenUsageLocalSection } from "./TokenUsageDashboardSurface";
import { setValdiThemeColors, setValdiTouchDensity, type ColorTokens } from "./tokens";
import type { VoiceInputSettingsProps } from "./VoiceInputSettingsSurface";
import type {
  WorkbenchSidebarEntryItem,
  WorkbenchSidebarProps,
  WorkbenchSidebarSectionItem,
  WorkbenchSidebarSettingsGroup,
  WorkbenchSidebarTaskRowItem,
} from "./WorkbenchSidebarSurface";
import { ServerConnectionPresenter } from "./presenters/ServerConnectionPresenter";
import { syncToUnifiedPreferences } from "./presenters/HeadlessWorkbenchSessionStore";
import {
  reduceSidebarSettingsTrigger,
  resolveSidebarDockState,
  toggleApplicationsSidebarTab,
  type SidebarDestinationTab,
} from "./presenters/SidebarDockPresenter";

export type StandaloneSettingsSection =
  | "mobile-connection"
  | "chat"
  | "appearance"
  | "plugins"
  | "shortcuts"
  | "token-usage"
  | "voice-input"
  | "machines"
  | "style-lab";

export type StandaloneShellRoute =
  | { readonly kind: "welcome" }
  | { readonly kind: "conversation"; readonly hostId: string; readonly threadId: string }
  | { readonly kind: "settings"; readonly section: StandaloneSettingsSection };

export interface ValdiShellHostRecord {
  readonly hostId: string;
  readonly displayName: string;
  readonly url: string;
  readonly hostKind: "remote-control" | "cloud" | "local";
  readonly enabled: boolean;
}

export interface ValdiShellThreadSummary {
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly indicator?: "goal" | "running" | "attention" | "unread" | "none";
  readonly pinned?: boolean;
}

export interface ValdiShellPersistedState {
  readonly themePreference: "light" | "dark" | "system";
  readonly themeId: string;
  readonly localeOverride: "" | ValdiShellLocale;
  readonly touchMode: "auto" | "on" | "off";
  readonly chatImmediateFollowUp: boolean;
  readonly chatOpenPagesInRightPanel: boolean;
  readonly chatNotifyEnabled: boolean;
  readonly voiceProvider: "auto" | "hunyuan" | "system";
  readonly disabledPluginIds: readonly string[];
  readonly hosts: readonly ValdiShellHostRecord[];
}

export interface ValdiShellBootstrapPayload {
  readonly systemDark?: boolean;
  readonly systemLocale?: string;
  readonly qrAvailable?: boolean;
  readonly notificationsSupported?: boolean;
  readonly notificationsDenied?: boolean;
  readonly persisted?: Partial<ValdiShellPersistedState>;
  readonly threads?: readonly ValdiShellThreadSummary[];
  readonly localUsage?: TokenUsageLocalSection | null;
}

export type ValdiShellOutboundEvent =
  | {
      readonly type: "shell-state";
      readonly resolvedTheme: "light" | "dark";
      readonly themeTokens: ColorTokens;
      readonly touch: boolean;
      readonly canGoBack: boolean;
      readonly nativeStageActive: boolean;
      readonly activeStageKind: string | null;
      readonly modalActive: boolean;
      readonly needsWebRuntime: boolean;
      readonly activeHostId: string;
      readonly activeThreadId: string;
      readonly persisted: ValdiShellPersistedState;
    }
  | { readonly type: "scan-qr" }
  | { readonly type: "open-source-settings" }
  | { readonly type: "redeem-relay-link"; readonly rawUrl: string }
  | { readonly type: "toggle-notifications"; readonly enabled: boolean }
  | { readonly type: "test-notification" }
  | { readonly type: "toggle-sidebar" }
  | { readonly type: "dismiss-drawer" }
  | {
      readonly type: "confirm-remove-host";
      readonly hostId: string;
      readonly title: string;
      readonly message: string;
      readonly confirmLabel: string;
      readonly cancelLabel: string;
    };

interface BuiltinPluginSpec {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly icon: IconName;
  readonly canManage: boolean;
  readonly capKeys: readonly string[];
}

const BUILTIN_PLUGINS: readonly BuiltinPluginSpec[] = [
  {
    id: "opencraft.voice-input",
    name: "OpenCraft Voice Input",
    version: "0.1.0",
    icon: "mic",
    canManage: false,
    capKeys: ["settings.contributions.voiceInput", "settings.voice.web.service"],
  },
  {
    id: "opencraft.token-usage",
    name: "OpenCraft Token Usage",
    version: "0.1.0",
    icon: "gauge",
    canManage: false,
    capKeys: ["settings.tokenUsage", "tokenUsage.title"],
  },
  {
    id: "opencraft.theme-pack",
    name: "OpenCraft Theme Pack",
    version: "1.0.0",
    icon: "sunMax",
    canManage: true,
    capKeys: ["settings.appearance", "settings.theme"],
  },
  {
    id: "opencraft.assets",
    name: "OpenCraft Assets",
    version: "0.1.0",
    icon: "grid",
    canManage: false,
    capKeys: ["navigation.applications", "settings.plugins"],
  },
  {
    id: "opencraft.tasks",
    name: "OpenCraft Tasks",
    version: "0.1.0",
    icon: "check",
    canManage: false,
    capKeys: ["sidebar.tasks"],
  },
  {
    id: "opencraft.im",
    name: "OpenCraft IM Channels",
    version: "0.1.0",
    icon: "chat",
    canManage: false,
    capKeys: ["settings.chat", "settings.chat.valdiNotificationsGroup"],
  },
  {
    id: "opencraft.terminal",
    name: "OpenCraft Terminal",
    version: "0.1.0",
    icon: "terminal",
    canManage: false,
    capKeys: ["settings.machines.title"],
  },
  {
    id: "opencraft.relay-connect",
    name: "OpenCraft Cloud Relay",
    version: "0.1.0",
    icon: "link",
    canManage: false,
    capKeys: ["mobile.connection.scanQr", "mobile.connection.title"],
  },
];

const SHORTCUT_SPECS: ReadonlyArray<{ readonly id: string; readonly msgKey: string; readonly keys: string }> = [
  { id: "newChat", msgKey: "sidebar.newChat", keys: "⇧⌘O" },
  { id: "search", msgKey: "sidebar.search", keys: "⌘K" },
  { id: "settings", msgKey: "settings.title", keys: "⌘," },
  { id: "sidebar", msgKey: "shortcuts.sidebar", keys: "⌘B" },
  { id: "panel", msgKey: "shortcuts.panel", keys: "⌘J" },
  { id: "composer", msgKey: "shortcuts.composer", keys: "⌘L" },
  { id: "agentNext", msgKey: "shortcuts.agentNext", keys: "⌥⌘]" },
  { id: "agentPrevious", msgKey: "shortcuts.agentPrevious", keys: "⌥⌘[" },
  { id: "conversationPrevious", msgKey: "shortcuts.conversationPrevious", keys: "⇧⌘[" },
  { id: "conversationNext", msgKey: "shortcuts.conversationNext", keys: "⇧⌘]" },
  { id: "help", msgKey: "shortcuts.title", keys: "⌘/" },
];

const DEFAULT_PERSISTED: ValdiShellPersistedState = {
  themePreference: "system",
  themeId: "porcelain",
  localeOverride: "",
  touchMode: "auto",
  chatImmediateFollowUp: true,
  chatOpenPagesInRightPanel: true,
  chatNotifyEnabled: false,
  voiceProvider: "auto",
  disabledPluginIds: [],
  hosts: [],
};

function resolveLocale(override: string, systemLocale: string): ValdiShellLocale {
  if (override === "zh-CN" || override === "en-US" || override === "ms-MY" || override === "th-TH") {
    return override;
  }
  const lower = (systemLocale || "zh-CN").toLowerCase();
  if (lower.startsWith("zh")) return "zh-CN";
  if (lower.startsWith("ms")) return "ms-MY";
  if (lower.startsWith("th")) return "th-TH";
  return "en-US";
}

function formatTemplate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out;
}

function normalizeSectionSlug(raw: string): StandaloneSettingsSection {
  if (raw === "opencraft.token-usage.page" || raw === "token-usage") return "token-usage";
  if (
    raw === "opencraft.voice-input.web-settings" ||
    raw === "opencraft.voice-input.settings" ||
    raw === "voice-input"
  ) {
    return "voice-input";
  }
  if (raw === "valdi-ui-kit" || raw === "style-lab") return "style-lab";
  if (
    raw === "mobile-connection" ||
    raw === "chat" ||
    raw === "appearance" ||
    raw === "plugins" ||
    raw === "shortcuts" ||
    raw === "machines"
  ) {
    return raw;
  }
  return "appearance";
}

function routesEqual(a: StandaloneShellRoute, b: StandaloneShellRoute): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "settings" && b.kind === "settings") return a.section === b.section;
  if (a.kind === "conversation" && b.kind === "conversation") {
    return a.hostId === b.hostId && a.threadId === b.threadId;
  }
  return true;
}

function stageKindForRoute(route: StandaloneShellRoute): string | null {
  if (route.kind === "welcome") return "mobile-welcome";
  if (route.kind === "conversation") return null;
  switch (route.section) {
    case "mobile-connection":
      return "server-connection";
    case "appearance":
      return "appearance-settings";
    case "chat":
      return "chat-settings";
    case "plugins":
      return "plugins-settings";
    case "shortcuts":
      return "shortcuts-settings";
    case "token-usage":
      return "token-usage-dashboard";
    case "voice-input":
      return "voice-input-settings";
    case "machines":
      return "machines-settings";
    case "style-lab":
      return "style-lab";
  }
}

function resolveOriginFallbackWs(trimmed: string): string | null {
  if (!/^https:\/\//iu.test(trimmed)) return null;
  const rest = trimmed.slice("https://".length);
  if (!rest || rest.includes("/") || rest.includes("?") || rest.includes("#") || rest.includes("@")) {
    return null;
  }
  return `wss://${rest}/appserver`;
}

export class MobileStandaloneShellPresenter {
  private systemDark = false;
  private systemLocale = "zh-CN";
  private qrAvailable = true;
  private notificationsSupported = true;
  private notificationsDenied = false;
  private persisted: ValdiShellPersistedState = DEFAULT_PERSISTED;
  private threads: readonly ValdiShellThreadSummary[] = [];
  private localUsage: TokenUsageLocalSection | null = null;

  private history: StandaloneShellRoute[] = [{ kind: "welcome" }];
  private historyIndex = 0;
  private sidebarTab: SidebarDestinationTab = "context";
  private sidebarSearchQuery = "";
  private sidebarScope: "recent" | "private" = "recent";
  private selectedServerFilter = "all";
  private selectedPluginId: string | null = null;
  private searchModalOpen = false;
  private searchModalQuery = "";
  private revision = 0;

  private readonly listeners = new Set<() => void>();
  private eventSink: ((event: ValdiShellOutboundEvent) => void) | null = null;
  private hapticSink: ((style: string) => void) | undefined;
  private readonly serverConnectionPresenter: ServerConnectionPresenter;

  constructor() {
    this.serverConnectionPresenter = new ServerConnectionPresenter({
      allowInsecureLoopback: true,
      connectDirectWebSocket: async (wsUrl, displayName) => {
        const hostName = displayName || wsUrl.replace(/^wss?:\/\//iu, "").split("/")[0] || "OpenCraft Server";
        const hostId = `ws:${wsUrl.toLowerCase()}`;
        const existing = this.persisted.hosts.filter((h) => h.hostId !== hostId);
        const nextHost: ValdiShellHostRecord = {
          hostId,
          displayName: hostName,
          url: wsUrl,
          hostKind: "remote-control",
          enabled: true,
        };
        this.persisted = {
          ...this.persisted,
          hosts: [nextHost, ...existing],
        };
        this.sidebarTab = "context";
        this.pushRoute({ kind: "conversation", hostId, threadId: "" });
      },
      redeemCloudRelayLink: async (match) => {
        this.emitEvent({ type: "redeem-relay-link", rawUrl: match.rawUrl });
      },
      resolveFallbackOriginWsUrl: resolveOriginFallbackWs,
    });
    this.serverConnectionPresenter.subscribe(() => {
      this.bumpRevision(false);
    });
  }

  setEventSink(sink: ((event: ValdiShellOutboundEvent) => void) | null): void {
    this.eventSink = sink;
  }

  setHapticSink(sink: ((style: string) => void) | undefined): void {
    this.hapticSink = sink;
  }

  getHapticSink(): ((style: string) => void) | undefined {
    return this.hapticSink;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getRevision(): number {
    return this.revision;
  }

  private emitEvent(event: ValdiShellOutboundEvent): void {
    this.eventSink?.(event);
  }

  private applyEnvironmentTokens(): {
    dark: boolean;
    touch: boolean;
    tokens: ColorTokens;
    entry: ValdiThemeCatalogEntry;
  } {
    const dark =
      this.persisted.themePreference === "dark" || (this.persisted.themePreference === "system" && this.systemDark);
    const touch = this.persisted.touchMode !== "off";
    const visibleThemes = this.getVisibleThemes();
    const entry =
      visibleThemes.find((item) => item.id === this.persisted.themeId) ?? visibleThemes[0] ?? VALDI_THEME_CATALOG[0]!;
    const variant = dark ? entry.dark : entry.light;
    setValdiTouchDensity(touch);
    setValdiThemeColors(dark ? "dark" : "light", variant.tokens);
    return { dark, touch, tokens: variant.tokens, entry };
  }

  private bumpRevision(emitShellState = true): void {
    this.revision += 1;
    const env = this.applyEnvironmentTokens();
    for (const listener of this.listeners) {
      listener();
    }
    if (emitShellState) {
      const route = this.activeRoute;
      const enabledHosts = this.persisted.hosts.filter((h) => h.enabled);
      const activeHostId =
        route.kind === "conversation" && route.hostId ? route.hostId : (enabledHosts[0]?.hostId ?? "");
      const activeThreadId = route.kind === "conversation" ? route.threadId : "";
      this.emitEvent({
        type: "shell-state",
        resolvedTheme: env.dark ? "dark" : "light",
        themeTokens: env.tokens,
        touch: env.touch,
        canGoBack: this.canGoBack,
        nativeStageActive: route.kind !== "conversation",
        activeStageKind: stageKindForRoute(route),
        modalActive: this.searchModalOpen,
        needsWebRuntime: enabledHosts.length > 0,
        activeHostId,
        activeThreadId,
        persisted: this.persisted,
      });
    }
  }

  applyBootstrap(payload: ValdiShellBootstrapPayload): void {
    if (typeof payload.systemDark === "boolean") this.systemDark = payload.systemDark;
    if (typeof payload.systemLocale === "string" && payload.systemLocale) this.systemLocale = payload.systemLocale;
    if (typeof payload.qrAvailable === "boolean") this.qrAvailable = payload.qrAvailable;
    if (typeof payload.notificationsSupported === "boolean") {
      this.notificationsSupported = payload.notificationsSupported;
    }
    if (typeof payload.notificationsDenied === "boolean") {
      this.notificationsDenied = payload.notificationsDenied;
    }
    if (payload.threads) this.threads = payload.threads;
    if (payload.localUsage !== undefined) this.localUsage = payload.localUsage;
    if (payload.persisted) {
      const rawPersisted = payload.persisted as Record<string, unknown>;
      const unified = syncToUnifiedPreferences({
        nativePrefs: Array.isArray(rawPersisted.servers)
          ? {
              themeMode:
                rawPersisted.themeMode === "light" ||
                rawPersisted.themeMode === "dark" ||
                rawPersisted.themeMode === "system"
                  ? rawPersisted.themeMode
                  : undefined,
              themeId: typeof rawPersisted.themeId === "string" ? rawPersisted.themeId : undefined,
              locale: typeof rawPersisted.locale === "string" ? rawPersisted.locale : undefined,
              touchMode:
                rawPersisted.touchMode === "auto" ||
                rawPersisted.touchMode === "on" ||
                rawPersisted.touchMode === "off"
                  ? rawPersisted.touchMode
                  : undefined,
              immediateFollowUp:
                typeof rawPersisted.immediateFollowUp === "boolean"
                  ? rawPersisted.immediateFollowUp
                  : undefined,
              notifyEnabled:
                typeof rawPersisted.notifyEnabled === "boolean"
                  ? rawPersisted.notifyEnabled
                  : undefined,
              servers: (rawPersisted.servers as Array<Record<string, unknown>>)
                .filter((s) => typeof s?.id === "string" && typeof s?.url === "string")
                .map((s) => ({
                  id: String(s.id),
                  name: typeof s.name === "string" ? s.name : String(s.url),
                  url: String(s.url),
                })),
            }
          : undefined,
        shellPrefs: payload.persisted,
      });
      this.persisted = {
        ...this.persisted,
        ...payload.persisted,
        themePreference: unified.themeMode,
        themeId: unified.themeId,
        touchMode: unified.touchMode,
        chatImmediateFollowUp: unified.immediateFollowUp,
        chatNotifyEnabled: unified.notifyEnabled,
        disabledPluginIds: payload.persisted.disabledPluginIds ?? this.persisted.disabledPluginIds,
        hosts:
          payload.persisted.hosts ??
          (unified.servers.length > 0
            ? unified.servers.map((s) => ({
                hostId: s.id,
                displayName: s.name,
                url: s.url,
                hostKind: s.hostKind ?? "remote-control",
                enabled: s.enabled !== false,
              }))
            : this.persisted.hosts),
      };
    }
    const hasEnabledHost = this.persisted.hosts.some((h) => h.enabled);
    if (this.history.length === 1 && this.history[0]?.kind === "welcome" && hasEnabledHost) {
      const firstHost = this.persisted.hosts.find((h) => h.enabled)!;
      this.history = [{ kind: "conversation", hostId: firstHost.hostId, threadId: "" }];
      this.historyIndex = 0;
    } else if (this.activeRoute.kind === "conversation" && !hasEnabledHost) {
      this.history = [{ kind: "welcome" }];
      this.historyIndex = 0;
    }
    this.bumpRevision(true);
  }

  handleHostCommand(cmd: Record<string, unknown>): void {
    const type = typeof cmd.type === "string" ? cmd.type : "";
    switch (type) {
      case "bootstrap":
      case "sync-host-state":
        this.applyBootstrap(cmd as unknown as ValdiShellBootstrapPayload);
        break;
      case "navigate-settings": {
        const raw = typeof cmd.section === "string" ? cmd.section : "appearance";
        this.openSettings(normalizeSectionSlug(raw));
        break;
      }
      case "sidebar-tab": {
        const tab = cmd.tab;
        if (tab === "context" || tab === "applications" || tab === "settings") {
          this.sidebarTab = tab;
          this.bumpRevision(false);
        }
        break;
      }
      case "back":
        this.navigateBack();
        break;
      case "new-chat":
        this.openHomeOrNewChat();
        break;
      case "open-search":
        this.searchModalOpen = true;
        this.searchModalQuery = "";
        this.bumpRevision(true);
        break;
      case "close-modals":
        if (this.searchModalOpen) {
          this.searchModalOpen = false;
          this.bumpRevision(true);
        }
        break;
      case "theme-preference": {
        const pref = cmd.preference;
        if (pref === "light" || pref === "dark" || pref === "system") {
          this.persisted = { ...this.persisted, themePreference: pref };
          this.bumpRevision(true);
        }
        break;
      }
      case "pair-url": {
        const url = typeof cmd.url === "string" ? cmd.url.trim() : "";
        if (url) {
          this.openSettings("mobile-connection");
          void this.serverConnectionPresenter.prefillAndSubmit(url, "");
        }
        break;
      }
      case "confirm-remove-host-result": {
        const hostId = typeof cmd.hostId === "string" ? cmd.hostId : "";
        if (hostId && cmd.confirmed === true) {
          const remaining = this.persisted.hosts.filter((h) => h.hostId !== hostId);
          this.persisted = { ...this.persisted, hosts: remaining };
          if (!remaining.some((h) => h.enabled) && this.activeRoute.kind === "conversation") {
            this.history = [{ kind: "welcome" }];
            this.historyIndex = 0;
          }
          this.bumpRevision(true);
        }
        break;
      }
      default:
        break;
    }
  }

  get activeRoute(): StandaloneShellRoute {
    return this.history[this.historyIndex] ?? { kind: "welcome" };
  }

  get canGoBack(): boolean {
    return this.historyIndex > 0 || this.activeRoute.kind === "settings";
  }

  get isSearchModalOpen(): boolean {
    return this.searchModalOpen;
  }

  private get locale(): ValdiShellLocale {
    return resolveLocale(this.persisted.localeOverride, this.systemLocale);
  }

  private t(key: string, vars?: Record<string, string | number>): string {
    const bundle = VALDI_SHELL_MESSAGES[this.locale] ?? VALDI_SHELL_MESSAGES["en-US"];
    const fallback = VALDI_SHELL_MESSAGES["en-US"][key] ?? key;
    return formatTemplate(bundle[key] ?? fallback, vars);
  }

  private getVisibleThemes(): readonly ValdiThemeCatalogEntry[] {
    const paperDisabled = this.persisted.disabledPluginIds.includes("opencraft.theme-pack");
    return paperDisabled
      ? VALDI_THEME_CATALOG.filter((item) => item.id !== "opencraft.theme-pack.paper")
      : VALDI_THEME_CATALOG;
  }

  pushRoute(next: StandaloneShellRoute, replace = false): void {
    const current = this.activeRoute;
    if (routesEqual(current, next)) {
      this.bumpRevision(true);
      return;
    }
    const truncated = this.history.slice(0, this.historyIndex + 1);
    if (replace && truncated.length > 0) {
      truncated[truncated.length - 1] = next;
      this.history = truncated;
    } else {
      truncated.push(next);
      this.history = truncated;
      this.historyIndex = truncated.length - 1;
    }
    if (next.kind !== "settings" || next.section !== "plugins") {
      this.selectedPluginId = null;
    }
    this.bumpRevision(true);
  }

  openSettings(section: StandaloneSettingsSection = "appearance", replace = false): void {
    this.sidebarTab = "context";
    this.pushRoute({ kind: "settings", section }, replace);
    this.emitEvent({ type: "dismiss-drawer" });
  }

  openHomeOrNewChat(): void {
    this.sidebarTab = "context";
    const enabledHost = this.persisted.hosts.find((h) => h.enabled);
    if (enabledHost) {
      this.pushRoute({ kind: "conversation", hostId: enabledHost.hostId, threadId: "" });
    } else {
      this.pushRoute({ kind: "welcome" });
    }
    this.emitEvent({ type: "dismiss-drawer" });
  }

  navigateBack(): boolean {
    if (this.activeRoute.kind === "settings" && this.activeRoute.section === "plugins" && this.selectedPluginId) {
      this.selectedPluginId = null;
      this.bumpRevision(false);
      return true;
    }
    if (this.historyIndex > 0) {
      this.historyIndex -= 1;
      this.bumpRevision(true);
      return true;
    }
    if (this.activeRoute.kind === "settings") {
      this.openHomeOrNewChat();
      return true;
    }
    return false;
  }

  buildSidebarProps(): { dark: boolean; touch: boolean; collapseLabel: string; props: WorkbenchSidebarProps } {
    const { dark, touch } = this.applyEnvironmentTokens();
    const route = this.activeRoute;
    const settingsActive = route.kind === "settings";
    const activeSection = route.kind === "settings" ? route.section : null;

    const settingsGroups: readonly WorkbenchSidebarSettingsGroup[] = [
      {
        id: "application",
        title: this.t("settings.groups.application"),
        items: [
          {
            id: "mobile-connection",
            title: this.t("mobile.connection.title"),
            icon: "server",
            active: activeSection === "mobile-connection",
          },
          {
            id: "chat",
            title: this.t("settings.chat"),
            icon: "chat",
            active: activeSection === "chat",
          },
          {
            id: "appearance",
            title: this.t("settings.appearance"),
            icon: "appearance",
            active: activeSection === "appearance" || activeSection === "style-lab",
          },
          {
            id: "plugins",
            title: this.t("settings.plugins"),
            icon: "puzzle",
            active: activeSection === "plugins",
          },
          {
            id: "shortcuts",
            title: this.t("shortcuts.title"),
            icon: "keyboard",
            active: activeSection === "shortcuts",
          },
          {
            id: "token-usage",
            title: this.t("settings.tokenUsage"),
            icon: "database",
            active: activeSection === "token-usage",
          },
        ],
      },
      {
        id: "general",
        title: this.t("settings.groups.general"),
        items: [
          {
            id: "voice-input",
            title: this.t("settings.contributions.voiceInput"),
            icon: "slider",
            active: activeSection === "voice-input",
          },
        ],
      },
      {
        id: "run",
        title: this.t("settings.machines.run"),
        items: [
          {
            id: "machines",
            title: this.t("settings.machines.title"),
            icon: "server",
            active: activeSection === "machines",
            badge: String(this.persisted.hosts.length),
            badgeTone: "neutral",
          },
        ],
      },
    ];

    const applicationItems: readonly WorkbenchSidebarEntryItem[] = [];

    const queryLower = this.sidebarSearchQuery.trim().toLowerCase();
    const filteredThreads = this.threads.filter((item) => {
      if (this.selectedServerFilter !== "all" && item.hostId !== this.selectedServerFilter) return false;
      if (queryLower && !item.title.toLowerCase().includes(queryLower)) return false;
      return true;
    });

    const taskItems: readonly WorkbenchSidebarTaskRowItem[] = filteredThreads.map((item) => ({
      kind: "thread",
      key: `${item.hostId}:${item.threadId}`,
      domId: `thread-${item.threadId}`,
      conversationKey: `${item.hostId}:${item.threadId}`,
      hostId: item.hostId,
      threadId: item.threadId,
      title: item.title,
      subtitle: item.subtitle,
      depth: 0,
      indicator: item.indicator ?? "none",
      selected: route.kind === "conversation" && route.hostId === item.hostId && route.threadId === item.threadId,
      pinned: item.pinned,
    }));

    const sections: readonly WorkbenchSidebarSectionItem[] =
      taskItems.length > 0
        ? [
            {
              key: "recent",
              id: "recent",
              title: this.t("sidebar.tasks"),
              icon: "chat",
              flat: true,
              collapsed: false,
              items: taskItems,
            },
          ]
        : [];

    const serverOptions = [
      { id: "all", label: this.t("sidebar.allServers") },
      ...this.persisted.hosts.map((h) => ({ id: h.hostId, label: h.displayName })),
    ];

    const { destinationMode, dockActiveId, dockSettingsActive } = resolveSidebarDockState(
      this.sidebarTab,
      settingsActive,
    );

    const props: WorkbenchSidebarProps = {
      dark,
      touch,
      mobileDrawer: false,
      destinationMode,
      applicationsTitle: this.t("navigation.applications"),
      applicationsEmptyText: this.t("overhome.empty"),
      applicationsReturnLabel: this.t("settings.back"),
      returnToChatLabel: this.t("settings.back"),
      applicationItems,
      onSelectApplication: (id) => {
        this.openSettings(normalizeSectionSlug(id));
      },
      settingsTitle: this.t("settings.title"),
      settingsGroups,
      onSelectSetting: (id) => {
        this.openSettings(normalizeSectionSlug(id));
      },
      onReturnToContext: () => {
        this.openHomeOrNewChat();
      },
      showNewTask: true,
      newTaskTitle: this.t("sidebar.start"),
      newTaskShortcut: "⇧⌘O",
      topEntries: [],
      onNewTask: () => {
        this.openHomeOrNewChat();
      },
      onSelectEntry: (id) => {
        this.openSettings(normalizeSectionSlug(id));
      },
      tasksHeading: this.t("sidebar.tasks"),
      showInlineSearch: true,
      searchPlaceholder: this.t("sidebar.search"),
      clearSearchLabel: this.t("mobile.connection.clear"),
      searchQuery: this.sidebarSearchQuery,
      onSearchChange: (q) => {
        this.sidebarSearchQuery = q;
        this.bumpRevision(false);
      },
      filtersLabel: this.t("sidebar.filters"),
      scopeLabel: this.t("assets.env.scope"),
      recentScopeLabel: this.t("sidebar.flow.recent"),
      privateScopeLabel: this.t("sidebar.access.mine"),
      accessScope: this.sidebarScope,
      onChangeAccessScope: (scope) => {
        this.sidebarScope = scope;
        this.bumpRevision(false);
      },
      serverFilterHeading: this.t("settings.servers"),
      serverOptions,
      selectedServerId: this.selectedServerFilter,
      onSelectServerFilter: (serverId) => {
        this.selectedServerFilter = serverId;
        this.bumpRevision(false);
      },
      sections,
      emptyText: this.t("sidebar.empty"),
      catalogFeedbacks: [],
      cancelLabel: this.t("mobile.cancel"),
      onOpenRowMenu: () => {},
      onDismissRowMenu: () => {},
      onInvokeRowAction: () => {},
      onToggleSection: () => {},
      onSelectThread: (hostId, threadId) => {
        this.sidebarTab = "context";
        this.pushRoute({ kind: "conversation", hostId, threadId });
        this.emitEvent({ type: "dismiss-drawer" });
      },
      onSelectDraft: () => {},
      onToggleSubtree: () => {},
      onShowMore: () => {},
      onShowLess: () => {},
      onRetryCatalog: () => {},
      dock: {
        label: this.t("navigation.home"),
        items: [
          { id: "shell.home", title: this.t("navigation.home"), icon: "home" },
          { id: "shell.applications", title: this.t("navigation.applications"), icon: "grid" },
          ...(this.threads.length > 0
            ? [{ id: "shell.search", title: this.t("sidebar.search"), icon: "search" as const }]
            : []),
        ],
        activeId: dockActiveId,
        settingsLabel: this.t("settings.title"),
        settingsActive: dockSettingsActive,
        onSelectItem: (id) => {
          if (id === "shell.home") {
            this.openHomeOrNewChat();
          } else if (id === "shell.applications") {
            this.sidebarTab = toggleApplicationsSidebarTab(this.sidebarTab);
            this.bumpRevision(false);
          } else if (id === "shell.search") {
            this.searchModalOpen = true;
            this.searchModalQuery = "";
            this.bumpRevision(true);
          }
        },
        onOpenSettings: () => {
          const effect = reduceSidebarSettingsTrigger(this.sidebarTab, settingsActive);
          this.sidebarTab = effect.nextTab;
          if (effect.kind === "open-home") {
            this.openHomeOrNewChat();
          } else if (effect.kind === "set-tab") {
            this.bumpRevision(false);
          } else {
            this.openSettings("appearance");
          }
        },
      },
      onHaptic: this.hapticSink,
    };

    return {
      dark,
      touch,
      collapseLabel: this.t("shortcuts.sidebar"),
      props,
    };
  }

  buildWelcomeProps(dark: boolean, touch: boolean): MobileWelcomeProps {
    return {
      dark,
      touch,
      standaloneOverlay: false,
      hasSourceSettings: true,
      brandLabel: "OpenCraft",
      title: this.t("welcome.title"),
      subtitle: this.t("mobile.welcome.connectDescription"),
      connectGroupTitle: this.t("settings.groups.application"),
      scanQrTitle: this.qrAvailable ? this.t("mobile.connection.scanQr") : undefined,
      connectServerTitle: this.t("mobile.connection.title"),
      exploreOfflineTitle: this.t("mobile.welcome.explore"),
      exploreOfflineDetail: this.t("settings.appearance"),
      sourceSettingsTitle: this.t("mobile.source"),
      onScanQr: this.qrAvailable ? () => this.emitEvent({ type: "scan-qr" }) : undefined,
      onConnect: () => this.openSettings("mobile-connection"),
      onExplore: () => this.openSettings("appearance"),
      onOpenSourceSettings: () => this.emitEvent({ type: "open-source-settings" }),
      onHaptic: this.hapticSink,
    };
  }

  buildServerConnectionProps(dark: boolean, touch: boolean, compact: boolean): ServerConnectionProps {
    const vm = this.serverConnectionPresenter.buildViewModel({
      dark,
      touch,
      compact,
      qrAvailable: this.qrAvailable,
      copy: {
        badgeLabel: this.t("mobile.connection.badge"),
        title: this.t("mobile.connection.title"),
        subtitle: this.t("mobile.connection.description"),
        groupTitle: this.t("mobile.connection.group"),
        addressLabel: this.t("mobile.connection.address"),
        addressPlaceholder: this.t("mobile.connection.addressPlaceholder"),
        addressHint: this.t("mobile.connection.addressHint"),
        nameLabel: this.t("mobile.connection.nameLabel"),
        namePlaceholder: this.t("mobile.connection.namePlaceholder"),
        clearLabel: this.t("mobile.connection.clear"),
        privacyTitle: this.t("mobile.connection.privacyTitle"),
        privacyMessage: this.t("mobile.connection.privacyMessage"),
        connectLabel: this.t("mobile.connection.title"),
        connectingLabel: this.t("mobile.connection.connecting"),
        connectedLabel: this.t("mobile.connection.connected"),
        failedLabel: this.t("mobile.connection.failed"),
        scanQrLabel: this.t("mobile.connection.scanQr"),
        cancelLabel: this.t("mobile.cancel"),
      },
      onScanQr: () => this.emitEvent({ type: "scan-qr" }),
      onHaptic: this.hapticSink,
    });
    return vm as unknown as ServerConnectionProps;
  }

  buildAppearanceProps(dark: boolean, touch: boolean, narrow: boolean): AppearanceSettingsProps {
    const isZh = this.locale.startsWith("zh");
    const visibleThemes = this.getVisibleThemes();
    const activeTheme =
      visibleThemes.find((t) => t.id === this.persisted.themeId)?.id ?? visibleThemes[0]?.id ?? "porcelain";
    const themeCards: readonly AppearanceThemeCardItem[] = visibleThemes.map((theme) => {
      const variant = dark ? theme.dark : theme.light;
      return {
        id: theme.id,
        label: theme.label,
        description: isZh ? undefined : theme.description,
        sidebarBg: variant.preview.sidebarBg,
        headerBg: variant.preview.headerBg,
        canvasBg: variant.preview.canvasBg,
        pillBg: variant.preview.pillBg,
        previewBorder: variant.preview.previewBorder,
      };
    });

    return {
      dark,
      touch,
      narrow,
      title: this.t("settings.appearance"),
      subtitle: this.t("settings.appearance.description"),
      interfaceGroupTitle: this.t("settings.interface"),
      interfaceGroupDescription: this.t("settings.interface.description"),
      languageTitle: this.t("settings.language"),
      languageValue: this.persisted.localeOverride,
      languageOptions: [
        { id: "", title: this.t("settings.language.default") },
        ...VALDI_SHELL_LOCALE_OPTIONS.map((opt) => ({ id: opt.id, title: opt.label })),
      ],
      touchTitle: this.t("settings.touchFriendly"),
      touchDescription: this.t("settings.touchFriendly.description"),
      touchValue: this.persisted.touchMode,
      touchOptions: [
        { id: "auto", title: this.t("settings.touchFriendly.auto") },
        { id: "on", title: this.t("settings.touchFriendly.on") },
        { id: "off", title: this.t("settings.touchFriendly.off") },
      ],
      showMobileSource: true,
      mobileSourceTitle: this.t("mobile.source"),
      mobileSourceDescription: this.t("mobile.description"),
      mobileSourceActionLabel: this.t("mobile.source"),
      modeTitle: this.t("settings.appearance"),
      modeDescription: this.t("settings.appearance.follow"),
      modeValue: this.persisted.themePreference,
      modeOptions: [
        { id: "light", title: this.t("settings.light") },
        { id: "dark", title: this.t("settings.dark") },
        { id: "system", title: this.t("settings.system") },
      ],
      themeTitle: this.t("settings.theme"),
      themeDescription: this.t("settings.theme.description"),
      themeId: activeTheme,
      themes: themeCards,
      showUiKit: false,
      uiKitTitle: "",
      uiKitDescription: "",
      uiKitActionLabel: "",
      onChangeLanguage: (locale) => {
        const nextOverride =
          locale === "zh-CN" || locale === "en-US" || locale === "ms-MY" || locale === "th-TH" ? locale : "";
        this.persisted = { ...this.persisted, localeOverride: nextOverride };
        this.bumpRevision(true);
      },
      onChangeTouch: (value) => {
        if (value === "auto" || value === "on" || value === "off") {
          this.persisted = { ...this.persisted, touchMode: value };
          this.bumpRevision(true);
        }
      },
      onOpenMobileSource: () => this.emitEvent({ type: "open-source-settings" }),
      onChangeMode: (mode) => {
        if (mode === "light" || mode === "dark" || mode === "system") {
          this.persisted = { ...this.persisted, themePreference: mode };
          this.bumpRevision(true);
        }
      },
      onChangeTheme: (themeId) => {
        this.persisted = { ...this.persisted, themeId };
        this.bumpRevision(true);
      },
      onOpenUiKit: () => this.openSettings("style-lab"),
      onHaptic: this.hapticSink,
    };
  }

  buildChatSettingsProps(dark: boolean, touch: boolean): ChatSettingsProps {
    return {
      dark,
      touch,
      badgeLabel: this.t("settings.chat"),
      title: this.t("settings.chat"),
      subtitle: this.t("settings.chat.valdiSubtitle"),
      behaviorGroupTitle: this.t("settings.chat.valdiBehaviorGroup"),
      followUpTitle: this.t("settings.chat.immediateFollowUp"),
      followUpDescription: this.t("settings.chat.immediateFollowUp.description"),
      immediateFollowUp: this.persisted.chatImmediateFollowUp,
      rightPanelTitle: this.t("settings.chat.openPagesInRightPanel"),
      rightPanelDescription: this.t("settings.chat.openPagesInRightPanel.description"),
      openPagesInRightPanel: this.persisted.chatOpenPagesInRightPanel,
      notificationsGroupTitle: this.t("settings.chat.valdiNotificationsGroup"),
      notifyTitle: this.t("settings.chat.turnNotifications"),
      notifyDescription: this.t("settings.chat.turnNotifications.description"),
      notifyEnabled: this.persisted.chatNotifyEnabled,
      notifyDisabled: !this.notificationsSupported || this.notificationsDenied,
      showTestNotification: this.persisted.chatNotifyEnabled,
      testNotifyLabel: this.t("settings.push.testLabel"),
      testNotifyActionLabel: this.t("settings.push.test"),
      onChangeImmediateFollowUp: (enabled) => {
        this.persisted = { ...this.persisted, chatImmediateFollowUp: enabled };
        this.bumpRevision(true);
      },
      onChangeOpenPagesInRightPanel: (enabled) => {
        this.persisted = { ...this.persisted, chatOpenPagesInRightPanel: enabled };
        this.bumpRevision(true);
      },
      onChangeNotifyEnabled: (enabled) => {
        this.persisted = { ...this.persisted, chatNotifyEnabled: enabled };
        this.emitEvent({ type: "toggle-notifications", enabled });
        this.bumpRevision(true);
      },
      onTestNotification: () => {
        this.emitEvent({ type: "test-notification" });
      },
      onHaptic: this.hapticSink,
    };
  }

  buildPluginsProps(dark: boolean, touch: boolean): PluginsSettingsProps {
    const builtinLabel = this.t("settings.plugins.source.builtin");
    const activeLabel = this.t("settings.plugins.status.active");
    const disabledLabel = this.t("settings.plugins.status.disabled");

    const items: readonly PluginCatalogItem[] = BUILTIN_PLUGINS.map((plugin) => {
      const enabled = !this.persisted.disabledPluginIds.includes(plugin.id);
      const statusLabel = enabled ? activeLabel : disabledLabel;
      const capLabels = plugin.capKeys.map((k) => this.t(k));
      return {
        id: plugin.id,
        name: plugin.name,
        version: plugin.version,
        source: "builtin",
        sourceLabel: builtinLabel,
        statusTone: enabled ? "active" : "inactive",
        statusLabel,
        description: capLabels.join(" · "),
        metadata: `${builtinLabel} · ${plugin.version} · ${statusLabel}`,
        icon: plugin.icon,
        enabled,
        canManage: plugin.canManage,
        toggleLabel: `${plugin.name} (${statusLabel})`,
        openDetailLabel: plugin.name,
      };
    });

    const activeCount = items.filter((item) => item.enabled).length;
    const selectedSpec = this.selectedPluginId
      ? (BUILTIN_PLUGINS.find((p) => p.id === this.selectedPluginId) ?? null)
      : null;
    const selectedEnabled = selectedSpec ? !this.persisted.disabledPluginIds.includes(selectedSpec.id) : false;
    const detail: PluginDetailModel | undefined = selectedSpec
      ? {
          id: selectedSpec.id,
          name: selectedSpec.name,
          versionMetadata: `${selectedSpec.version} · ${builtinLabel}`,
          statusLabel: selectedEnabled ? activeLabel : disabledLabel,
          statusTone: selectedEnabled ? "active" : "inactive",
          intentLabel: selectedEnabled
            ? this.t("settings.plugins.intent.enabled")
            : this.t("settings.plugins.intent.disabled"),
          capabilitiesText: selectedSpec.capKeys.map((k) => this.t(k)).join(" · "),
          canManage: selectedSpec.canManage,
          canReload: false,
          canRemove: false,
          enabled: selectedEnabled,
          icon: selectedSpec.icon,
        }
      : undefined;

    return {
      dark,
      touch,
      showHeader: true,
      badgeLabel: this.t("settings.plugins.badge", { total: items.length, active: activeCount }),
      title: this.t("settings.plugins"),
      subtitle: this.t("settings.plugins.description"),
      searchLabel: this.t("settings.plugins.search"),
      searchPlaceholder: this.t("settings.plugins.searchPlaceholder"),
      clearLabel: this.t("mobile.connection.clear"),
      sourceFilterLabel: this.t("settings.plugins.sourceFilter"),
      sourceAllLabel: this.t("settings.plugins.source.all"),
      sourceBuiltinLabel: builtinLabel,
      sourceInstalledLabel: this.t("settings.plugins.source.installed"),
      listGroupTitle: this.t("settings.plugins.listGroup"),
      emptyTitle: this.t("settings.plugins.empty"),
      noMatchTitle: this.t("settings.plugins.noMatch"),
      backLabel: this.t("settings.plugins.backToList"),
      detailGroupTitle: this.t("settings.plugins.detailGroup"),
      statusRowTitle: this.t("settings.plugins.row.status"),
      intentRowTitle: this.t("settings.plugins.row.intent"),
      capabilitiesRowTitle: this.t("settings.plugins.row.capabilities"),
      sourceUrlRowTitle: this.t("settings.plugins.row.sourceUrl"),
      updateFailedRowTitle: this.t("settings.plugins.row.updateFailed"),
      updateFailedRowDetail: this.t("settings.plugins.row.updateFailedDetail"),
      enableActionLabel: this.t("settings.plugins.enable"),
      disableActionLabel: this.t("settings.plugins.disable"),
      reloadActionLabel: this.t("settings.plugins.reload"),
      removeActionLabel: this.t("settings.plugins.removeConfirm"),
      builtinManagedTitle: this.t("settings.plugins.builtinManagedTitle"),
      builtinManagedMessage: this.t("settings.plugins.builtinManagedMessage"),
      installGroupTitle: this.t("settings.plugins.installGroup"),
      installUrlLabel: this.t("settings.plugins.installUrlLabel"),
      installUrlPlaceholder: "https://example.com/extension.mjs",
      installActionLabel: this.t("settings.plugins.installAction"),
      confirmRemoveTitle: this.t("settings.plugins.removeConfirm"),
      confirmRemoveMessage: "",
      confirmRemoveConfirmLabel: this.t("settings.plugins.removeConfirm"),
      confirmRemoveCancelLabel: this.t("mobile.cancel"),
      alerts: [],
      items,
      detail,
      onSelectPlugin: (id) => {
        this.selectedPluginId = id;
        this.bumpRevision(false);
      },
      onTogglePlugin: (id, enabled) => {
        const set = new Set(this.persisted.disabledPluginIds);
        if (enabled) set.delete(id);
        else set.add(id);
        this.persisted = { ...this.persisted, disabledPluginIds: [...set] };
        this.bumpRevision(true);
      },
      onReloadPlugin: () => {},
      onRequestRemovePlugin: () => {},
      onInstallUrl: () => {},
      onConfirmRemove: () => {},
      onCancelRemove: () => {},
      onHaptic: this.hapticSink,
    };
  }

  buildShortcutsProps(dark: boolean, touch: boolean): ShortcutsSettingsProps {
    return {
      dark,
      touch,
      title: this.t("shortcuts.title"),
      rows: SHORTCUT_SPECS.map((spec) => ({
        id: spec.id,
        label: this.t(spec.msgKey),
        keys: spec.keys,
      })),
      aliasNote: this.t("shortcuts.aliases", { sidebar: "⌘.", panel: "⌥⌘B" }),
    };
  }

  buildTokenUsageProps(dark: boolean, touch: boolean, narrow: boolean): TokenUsageDashboardProps {
    const hasEnabledHost = this.persisted.hosts.some((h) => h.enabled);
    return {
      dark,
      touch,
      narrow,
      title: this.t("tokenUsage.title"),
      subtitle: this.t("tokenUsage.subtitleLocal"),
      refreshLabel: this.t("tokenUsage.refresh"),
      hideRefresh: !hasEnabledHost && !this.localUsage,
      localUsage: this.localUsage ?? undefined,
      emptyState:
        !hasEnabledHost && !this.localUsage
          ? {
              title: this.t("tokenUsage.noHostTitle"),
              description: this.t("tokenUsage.noHostDescription"),
              actionLabel: this.t("welcome.server.connect"),
              onAction: () => this.openSettings("mobile-connection"),
            }
          : undefined,
      onRefresh: () => {
        this.bumpRevision(false);
      },
      onHaptic: this.hapticSink,
    };
  }

  buildVoiceInputProps(dark: boolean, touch: boolean): VoiceInputSettingsProps {
    return {
      dark,
      touch,
      title: this.t("settings.contributions.voiceInput"),
      subtitle: this.t("settings.voice.web.description"),
      serviceGroupTitle: this.t("settings.voice.web.service"),
      refreshLabel: this.t("settings.voice.web.refresh"),
      methodTitle: this.t("settings.voice.web.method"),
      methodDescription: this.t("settings.voice.web.methodDescription"),
      methodValue: this.persisted.voiceProvider,
      methodOptions: [
        { id: "auto", title: this.t("settings.voice.web.provider.auto") },
        { id: "hunyuan", title: this.t("settings.voice.web.provider.hunyuan") },
        { id: "system", title: this.t("settings.voice.web.provider.browser") },
      ],
      modelTitle: this.t("settings.voice.web.model"),
      modelDescription: this.t("settings.voice.web.modelDescription"),
      modelValue: "",
      modelDisabled: true,
      modelOptions: [{ id: "", title: this.t("settings.voice.web.model.none") }],
      hunyuanTitle: this.t("settings.voice.web.provider.hunyuan"),
      hunyuanDescription: this.t("settings.voice.web.hunyuanDescription"),
      hunyuanStatus: this.t("settings.voice.web.status.unavailable"),
      hunyuanTone: "unavailable",
      durationTitle: this.t("settings.voice.web.duration"),
      durationDescription: this.t("settings.voice.web.durationDescription"),
      durationValue: this.t("settings.voice.web.durationValue"),
      onRefresh: () => this.bumpRevision(false),
      onChangeMethod: (val) => {
        if (val === "auto" || val === "hunyuan" || val === "system") {
          this.persisted = { ...this.persisted, voiceProvider: val };
          this.bumpRevision(true);
        }
      },
      onChangeModel: () => {},
      onHaptic: this.hapticSink,
    };
  }

  buildMachinesProps(dark: boolean, touch: boolean): MachinesSettingsProps {
    const serverLabel = this.t("settings.machines.server");
    const activeStatus = this.t("settings.machines.resource.active");
    const cloudMachines: readonly MachineListRowItem[] = this.persisted.hosts.map((host) => ({
      id: host.hostId,
      title: host.displayName,
      description: `${serverLabel} · ${host.url}`,
      statusLabel: activeStatus,
      statusTone: host.enabled ? "active" : "inactive",
      icon: "server",
    }));

    return {
      dark,
      touch,
      title: this.t("settings.machines.title"),
      connectServerLabel: this.t("mobile.connection.title"),
      cloudGroupTitle: serverLabel,
      emptyTitle: this.t("settings.machines.empty"),
      openLabel: this.t("settings.plugins.removeConfirm"),
      updateLabel: this.t("tokenUsage.refresh"),
      localMachines: [],
      cloudMachines,
      pendingMachines: [],
      onConnectServer: () => this.openSettings("mobile-connection"),
      onOpenMachine: (machineId) => {
        const target = this.persisted.hosts.find((h) => h.hostId === machineId);
        if (!target) return;
        this.emitEvent({
          type: "confirm-remove-host",
          hostId: target.hostId,
          title: target.displayName,
          message: target.url,
          confirmLabel: this.t("settings.plugins.removeConfirm"),
          cancelLabel: this.t("mobile.cancel"),
        });
      },
      onHaptic: this.hapticSink,
    };
  }

  buildSearchModalProps(): ConversationSearchSurfaceProps | null {
    if (!this.searchModalOpen) return null;
    const { dark, touch } = this.applyEnvironmentTokens();
    const q = this.searchModalQuery.trim().toLowerCase();
    const matched = this.threads.filter((t) => !q || t.title.toLowerCase().includes(q));
    return {
      dark,
      touch,
      placeholder: this.t("sidebar.search"),
      clearLabel: this.t("mobile.connection.clear"),
      closeLabel: this.t("mobile.cancel"),
      query: this.searchModalQuery,
      sectionHeading: this.t("sidebar.tasks"),
      scopeLabel: this.t("sidebar.allServers"),
      statusText: matched.length === 0 ? this.t("sidebar.empty") : "",
      items: matched.map((item, idx) => {
        const hostName = this.persisted.hosts.find((h) => h.hostId === item.hostId)?.displayName ?? item.hostId;
        return {
          key: `${item.hostId}:${item.threadId}`,
          index: idx,
          selectableIndex: idx,
          title: item.title,
          snippet: item.subtitle,
          serverLabel: hostName,
          icon: "chat" as const,
          selected: idx === 0,
        };
      }),
      onQueryChange: (next) => {
        this.searchModalQuery = next;
        this.bumpRevision(false);
      },
      onHoverItem: () => {},
      onSelectItem: (index) => {
        const chosen = matched[index];
        if (chosen) {
          this.searchModalOpen = false;
          this.pushRoute({ kind: "conversation", hostId: chosen.hostId, threadId: chosen.threadId });
        }
      },
      onSubmitSelected: () => {
        const chosen = matched[0];
        if (chosen) {
          this.searchModalOpen = false;
          this.pushRoute({ kind: "conversation", hostId: chosen.hostId, threadId: chosen.threadId });
        }
      },
      onClose: () => {
        this.searchModalOpen = false;
        this.bumpRevision(true);
      },
      onHaptic: this.hapticSink,
    };
  }

  buildStageState(compactLayout: boolean): {
    dark: boolean;
    touch: boolean;
    sidebarLabel: string;
    showSidebarLabel: string;
    hideSidebarLabel: string;
    backLabel: string;
    route: StandaloneShellRoute;
  } {
    void compactLayout;
    const { dark, touch } = this.applyEnvironmentTokens();
    return {
      dark,
      touch,
      sidebarLabel: this.t("shortcuts.sidebar"),
      showSidebarLabel: this.t("navigation.showSidebar"),
      hideSidebarLabel: this.t("navigation.hideSidebar"),
      backLabel: this.t("settings.back"),
      route: this.activeRoute,
    };
  }
}

export const sharedStandaloneShellStore = new MobileStandaloneShellPresenter();
