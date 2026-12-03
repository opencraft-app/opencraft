export interface ValdiComponentConstructor<TViewModel = Record<string, unknown>, TContext = Record<string, unknown>> {
  new (...args: unknown[]): unknown;
  readonly __viewModelBrand?: TViewModel;
  readonly __contextBrand?: TContext;
}

export declare class ValdiWebRenderer {
  constructor(htmlRoot: HTMLElement | ShadowRoot, contextIdentifierPrefix?: string);
  renderRootComponent<TViewModel extends object>(
    componentConstructor: ValdiComponentConstructor<TViewModel>,
    props?: Record<string, unknown>,
    viewModel?: TViewModel,
    context?: Record<string, unknown>,
  ): void;
  destroy(): void;
}

export declare function registerWebViewClass(
  className: string,
  factory: (container: HTMLElement) => { changeAttribute(name: string, value: unknown): void },
): void;

export type IconName =
  | "home"
  | "inbox"
  | "gear"
  | "link"
  | "arrowLeft"
  | "chevronLeft"
  | "chevronRight"
  | "chevronUp"
  | "check"
  | "info"
  | "warning"
  | "close"
  | "sparkle"
  | "plus"
  | "minus"
  | "external"
  | "sunDim"
  | "sunMax"
  | "toggle"
  | "slider"
  | "segmented"
  | "textfield"
  | "tabbar"
  | "pagecontrol"
  | "list"
  | "sheet"
  | "sidebarLeft"
  | "sidebarLeftOpen"
  | "panelRight"
  | "panelRightOpen"
  | "server"
  | "laptop"
  | "terminal"
  | "copy"
  | "grid"
  | "search"
  | "bot"
  | "gauge"
  | "chevronDown"
  | "refresh"
  | "user"
  | "chat"
  | "bell"
  | "puzzle"
  | "key"
  | "lock"
  | "compose"
  | "folder"
  | "pin"
  | "clock"
  | "target"
  | "more"
  | "filter"
  | "edit"
  | "patch"
  | "diffFile"
  | "fork"
  | "archive"
  | "trash"
  | "layers"
  | "login"
  | "logout"
  | "spinner"
  | "keyboard"
  | "mic"
  | "shield"
  | "appearance"
  | "database"
  | "sidebar"
  | "sidebarCollapsed"
  | "sidebarEmpty"
  | "arrowUp"
  | "arrowDown"
  | "reply"
  | "forward"
  | "download"
  | "share"
  | "users"
  | "hook"
  | "stop"
  | "attachment"
  | "image"
  | "file"
  | "at"
  | "lightning"
  | "lightningOutline"
  | "lightningFilled"
  | "model"
  | "reset"
  | "cloud"
  | "brandCodex"
  | "brandClaude"
  | "brandCursor"
  | "brandCodebuddy"
  | "brandGemini"
  | "brandPi"
  | "brandOpenCraft"
  | "qrCode";

export type HapticStyle = "selection" | "light" | "medium" | "warning";

export type ColorTokens = {
  readonly canvas: string;
  readonly surface: string;
  readonly recessed: string;
  readonly border: string;
  readonly ink: string;
  readonly muted: string;
  readonly disabled: string;
  readonly accent: string;
  readonly accentForeground: string;
  readonly accentSoft: string;
  readonly primaryButton: string;
  readonly primaryButtonForeground: string;
  readonly toggleOn: string;
  readonly toggleThumb: string;
  readonly segmentThumb: string;
  readonly navCurrent: string;
  readonly info: string;
  readonly infoSurface: string;
  readonly success: string;
  readonly successSurface: string;
  readonly warning: string;
  readonly warningSurface: string;
  readonly danger: string;
  readonly dangerSurface: string;
  readonly skill: string;
  readonly skillSurface: string;
  readonly trackOff: string;
  readonly trackSoft: string;
  readonly trackSubtle: string;
  readonly glassTint: string;
  readonly glassBorder: string;
  readonly overlay: string;
  readonly alert: string;
};

export declare function setValdiThemeColors(mode: "light" | "dark", overrides?: Partial<ColorTokens> | null): void;
export declare function setValdiTouchDensity(touch: boolean): void;
export declare function valdiTouch(explicit?: boolean): boolean;

export type ValdiUiDensity = "touch" | "compact";

export interface SafeEdgeInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface SafeHeaderControlsInsets {
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

export interface WindowSafeArea {
  readonly edge: SafeEdgeInsets;
  readonly header: SafeHeaderControlsInsets;
}

export interface RawSafeAreaInput {
  readonly safeAreaTop?: number;
  readonly safeAreaRight?: number;
  readonly safeAreaBottom?: number;
  readonly safeAreaLeft?: number;
  readonly safeHeaderLeft?: number;
  readonly safeHeaderRight?: number;
  readonly safeHeaderTop?: number;
}

export interface SplitShellSafeAreaOptions {
  readonly splitSidebarVisible: boolean;
  readonly sidebarWidth?: number;
  readonly baseHeaderInsetX?: number;
  readonly headerControlClearanceGap?: number;
  readonly headerControlButtonHeight?: number;
}

export interface SplitShellSafeAreaAllocation {
  readonly sidebarTopPad: number;
  readonly sidebarBottomPad: number;
  readonly sidebarHeaderLeftPad: number;
  readonly sidebarHeaderRightPad: number;
  readonly sidebarHeaderBottomPad: number;
  readonly sidebarBodyLeftPad: number;
  readonly stageSafeArea: WindowSafeArea;
  readonly drawerTopPad: number;
  readonly drawerBottomPad: number;
  readonly drawerHeaderLeftPad: number;
  readonly drawerHeaderBottomPad: number;
  readonly drawerBodyLeftPad: number;
}

export declare const ZERO_WINDOW_SAFE_AREA: WindowSafeArea;
export declare function resolveWindowSafeArea(
  input?: RawSafeAreaInput | null,
  fallback?: WindowSafeArea,
): WindowSafeArea;
export declare function allocateSplitShellSafeArea(
  safeArea: WindowSafeArea,
  options: SplitShellSafeAreaOptions,
): SplitShellSafeAreaAllocation;
export declare function resolveStageHeaderPadding(
  safeArea: WindowSafeArea,
  options?: {
    readonly baseInsetX?: number;
    readonly baseTop?: number;
    readonly baseBottom?: number;
    readonly clearanceGap?: number;
    readonly buttonHeight?: number;
  },
): {
  readonly paddingTop: number;
  readonly paddingBottom: number;
  readonly paddingLeft: number;
  readonly paddingRight: number;
};

export interface ValdiEnvironmentState {
  readonly density: ValdiUiDensity;
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly safeArea: WindowSafeArea;
}

export interface ValdiEnvironmentPatch {
  readonly density?: ValdiUiDensity;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly reducedMotion?: boolean;
  readonly safeArea?: WindowSafeArea;
}

export interface ValdiEnvironmentContext {
  readonly __ocEnvScopeId?: string;
  readonly density?: ValdiUiDensity;
  readonly dark?: boolean;
  readonly reducedMotion?: boolean;
  readonly safeArea?: WindowSafeArea;
}

export interface ResolvedValdiEnvironment {
  readonly density: ValdiUiDensity;
  readonly touch: boolean;
  readonly dark: boolean;
  readonly reducedMotion: boolean;
  readonly safeArea: WindowSafeArea;
  readonly c: ColorTokens;
}

export type ValdiEnvironmentScopeProps = {
  readonly density?: ValdiUiDensity;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly reducedMotion?: boolean;
  readonly safeArea?: WindowSafeArea;
};

export declare const ValdiEnvironmentScope: ValdiComponentConstructor<ValdiEnvironmentScopeProps, ValdiEnvironmentContext>;
export declare function resolveRendererEnvironmentScopeId(renderer: unknown): string;
export declare function setScopeEnvironment(scopeId: string, patch: ValdiEnvironmentPatch, batchRenderer?: unknown): void;
export declare function clearScopeEnvironment(scopeId: string): void;
export declare function provideValdiEnvironment(component: unknown, patch: ValdiEnvironmentPatch): void;
export declare function resolveEnvironment(component: unknown, overrides?: ValdiEnvironmentPatch): ResolvedValdiEnvironment;

export type ActionSheetAction = {
  readonly id: string;
  readonly title: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

export type TabBarItem = {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly badge?: string;
};

export type GalleryProps = {
  readonly dark?: boolean;
  readonly locale?: string;
  readonly layoutMode?: "auto" | "split" | "compact";
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly keyboardHeight?: number;
  readonly onHaptic?: (style: string) => void;
  readonly onThemeChange?: (dark: boolean) => void;
};

export type MobileWelcomeProps = {
  readonly dark?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly themePreference?: "light" | "dark" | "system";
  readonly hasSourceSettings?: boolean;
  readonly brandLabel?: string;
  readonly heroBadge?: string;
  readonly title: string;
  readonly subtitle: string;
  readonly tabStart?: string;
  readonly tabAppearance?: string;
  readonly tabComponents?: string;
  readonly connectGroupTitle: string;
  readonly scanQrTitle?: string;
  readonly connectServerTitle: string;
  readonly connectServerDetail?: string;
  readonly exploreOfflineTitle: string;
  readonly exploreOfflineDetail?: string;
  readonly sourceSettingsTitle: string;
  readonly sourceSettingsDetail?: string;
  readonly quickActionsBtn?: string;
  readonly openStyleLabBtn?: string;
  readonly appearanceModeTitle?: string;
  readonly lightLabel?: string;
  readonly darkLabel?: string;
  readonly systemLabel?: string;
  readonly physicsGroupTitle?: string;
  readonly hapticsToggleTitle?: string;
  readonly springSliderLabel?: string;
  readonly bannerTitle?: string;
  readonly bannerMessage?: string;
  readonly cancelLabel?: string;
  readonly onScanQr?: () => void;
  readonly onConnect: () => void;
  readonly onExplore: () => void;
  readonly onOpenStyleLab?: () => void;
  readonly onOpenSourceSettings?: () => void;
  readonly onThemePreferenceChange?: (preference: "light" | "dark" | "system") => void;
  readonly onHaptic?: (style: string) => void;
};

export type ServerConnectionProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly compact?: boolean;
  readonly badgeLabel: string;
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
  readonly scanQrLabel?: string;
  readonly cancelLabel?: string;
  readonly initialUrl?: string;
  readonly initialName?: string;
  readonly pending?: boolean;
  readonly error?: string;
  readonly connectedMessage?: string;
  readonly onConnect: (url: string, displayName: string) => void;
  readonly onScanQr?: () => void;
  readonly onInputChange?: () => void;
  readonly onCancel?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export type PendingMachineSummary = {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
};

export type AddMachineProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly badgeLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly closeLabel: string;
  readonly platformLabel: string;
  readonly macosLabel: string;
  readonly linuxLabel: string;
  readonly macosHint: string;
  readonly linuxHint: string;
  readonly commandGroupTitle: string;
  readonly commandHint: string;
  readonly generatingLabel: string;
  readonly noEntranceTitle: string;
  readonly noEntranceMessage: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly regenerateLabel: string;
  readonly statusGroupTitle: string;
  readonly waitingTitle: string;
  readonly waitingDetail: string;
  readonly connectedTitle: string;
  readonly connectedMessage?: string;
  readonly doneLabel: string;
  readonly revokeLabel: string;
  readonly openDesktopLabel?: string;
  readonly openDesktopHint?: string;
  readonly command: string;
  readonly generating?: boolean;
  readonly copied?: boolean;
  readonly hasEntrance: boolean;
  readonly error?: string;
  readonly pendingMachines?: readonly PendingMachineSummary[];
  readonly connectedMachineName?: string;
  readonly onOpenDesktop?: () => void;
  readonly onCopy: () => void;
  readonly onRegenerate: () => void;
  readonly onRevoke?: (id: string) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export type RemoteAccessDirectRouteItem = {
  readonly id: string;
  readonly kindLabel: string;
  readonly url: string;
};

export type RemoteAccessPendingApprovalItem = {
  readonly shortCode: string;
  readonly label: string;
  readonly expiresLabel: string;
};

export type RemoteAccessApprovedDeviceItem = {
  readonly thumbprint: string;
  readonly label: string;
  readonly detailLabel: string;
  readonly active: boolean;
};

export type RemoteAccessActiveShareItem = {
  readonly grantId: string;
  readonly permissionLabel: string;
  readonly expiresLabel: string;
  readonly shareUrl?: string;
};

export type RemoteAccessSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly narrow?: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly errorMessage?: string;
  readonly noticeMessage?: string;
  readonly enableTitle: string;
  readonly enableDescription: string;
  readonly enabled: boolean;
  readonly busy?: boolean;
  readonly deviceNameLabel: string;
  readonly deviceNamePlaceholder: string;
  readonly deviceName: string;
  readonly scanInlinePrefix: string;
  readonly copyLinkInlineLabel: string;
  readonly copiedInlineLabel: string;
  readonly scanInlineSuffix?: string;
  readonly pairingUrl: string;
  readonly qrSvgDataUri?: string;
  readonly qrMatrix?: readonly (readonly boolean[])[];
  readonly pairingCopied?: boolean;
  readonly refreshQrLabel: string;
  readonly sleepProtectionTitle?: string;
  readonly sleepProtectionDescription?: string;
  readonly sleepProtectionStatusLabel?: string;
  readonly sleepProtectionActive?: boolean;
  readonly sleepProtectionMode?: "ac" | "always" | "off";
  readonly sleepModeAcLabel?: string;
  readonly sleepModeAlwaysLabel?: string;
  readonly sleepModeOffLabel?: string;
  readonly advancedGroupTitle: string;
  readonly statusTitle: string;
  readonly statusDetail: string;
  readonly connected: boolean;
  readonly refreshRoutesLabel: string;
  readonly directRoutesTitle: string;
  readonly directRoutesEmpty: string;
  readonly directRoutes: readonly RemoteAccessDirectRouteItem[];
  readonly customRelayTitle: string;
  readonly customRelayPlaceholder: string;
  readonly customRelayHint: string;
  readonly customRelayUrl: string;
  readonly requireApprovalTitle: string;
  readonly requireApprovalDescription: string;
  readonly requireApproval: boolean;
  readonly hubClaimed?: boolean;
  readonly hubTitle: string;
  readonly hubDescription: string;
  readonly hubActionLabel: string;
  readonly hubRebindActionLabel?: string;
  readonly claimingHub?: boolean;
  readonly approvalsGroupTitle: string;
  readonly approvalsGroupDescription: string;
  readonly approveButtonLabel: string;
  readonly pendingApprovals: readonly RemoteAccessPendingApprovalItem[];
  readonly devicesGroupTitle?: string;
  readonly devicesGroupDescription?: string;
  readonly devicesEmptyText?: string;
  readonly revokeDeviceLabel?: string;
  readonly approvedDevices?: readonly RemoteAccessApprovedDeviceItem[];
  readonly shareGroupTitle: string;
  readonly shareGroupDescription: string;
  readonly sharePermissionTitle: string;
  readonly sharePermissionDescription: string;
  readonly shareViewOnlyLabel: string;
  readonly shareAllowExecLabel: string;
  readonly shareMode: "view" | "exec";
  readonly createShareLabel: string;
  readonly creatingShare?: boolean;
  readonly latestShareUrl?: string;
  readonly copyShareLabel: string;
  readonly copiedShareLabel: string;
  readonly shareCopied?: boolean;
  readonly activeSharesEmpty: string;
  readonly revokeShareLabel: string;
  readonly activeShares: readonly RemoteAccessActiveShareItem[];
  readonly onToggleEnabled: (next: boolean, relayOriginOverride: string) => void;
  readonly onChangeDeviceName: (name: string) => void;
  readonly onSubmitDeviceName: (name: string) => void;
  readonly onChangeCustomRelayUrl: (value: string) => void;
  readonly onRefreshRoutes: () => void;
  readonly onCopyPairingUrl: () => void;
  readonly onRefreshQr: () => void;
  readonly onChangeSleepProtectionMode?: (mode: "ac" | "always" | "off") => void;
  readonly onChangeRequireApproval: (next: boolean) => void;
  readonly onApproveDevice: (shortCode: string) => void;
  readonly onRevokeDevice?: (thumbprint: string) => void;
  readonly onChangeShareMode: (mode: "view" | "exec") => void;
  readonly onCreateShare: () => void;
  readonly onCopyShareUrl: (url: string) => void;
  readonly onRevokeShare: (grantId: string) => void;
  readonly onHubAction: () => void;
  readonly onHubRebindAction?: () => void;
  readonly onDismissNotice?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export type HubThreadPreviewItem = {
  readonly threadId: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone: "active" | "waiting" | "danger" | "muted";
};

export type HubMachineDirectoryItem = {
  readonly machineId: string;
  readonly displayName: string;
  readonly online: boolean;
  readonly statusLabel: string;
  readonly connectLabel?: string;
  readonly threads: readonly HubThreadPreviewItem[];
};

export type RemoteWorkbenchWelcomeProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly narrow?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly passkeySupported?: boolean;
  readonly preferPasskeyPrimary?: boolean;
  readonly passkeyReturningHintLabel?: string;
  readonly passkeyBusy?: boolean;
  readonly hubSignedIn?: boolean;
  readonly hubSignInLabel: string;
  readonly hubCreateLabel?: string;
  readonly hubCardTitle: string;
  readonly hubCardDescription?: string;
  readonly hubMachineCountLabel?: string;
  readonly hubAddDeviceHint?: string;
  readonly hubPasteTempLinkLabel?: string;
  readonly hubRefreshLabel: string;
  readonly hubSignOutLabel: string;
  readonly backToWorkspaceLabel?: string;
  readonly hubEmptyMachinesText: string;
  readonly hubMachines?: readonly HubMachineDirectoryItem[];
  readonly claimMachineName?: string;
  readonly claimBannerTitle?: string;
  readonly claimBannerDescription?: string;
  readonly claimWithExistingPasskeyLabel?: string;
  readonly claimWithNewPasskeyLabel?: string;
  readonly claimConfirmCurrentHubLabel?: string;
  readonly claimPrivacyHint?: string;
  readonly cancelClaimLabel?: string;
  readonly orPasteLinkLabel?: string;
  readonly stepOneText?: string;
  readonly stepTwoText?: string;
  readonly linkLabel: string;
  readonly linkPlaceholder: string;
  readonly linkValue: string;
  readonly connectLinkLabel: string;
  readonly connectingLabel: string;
  readonly connectingLink?: boolean;
  readonly downloadPrefix?: string;
  readonly downloadActionLabel: string;
  readonly pendingCodeTitle?: string;
  readonly pendingCodeDetail?: string;
  readonly pendingShortCode?: string;
  readonly infoTitle?: string;
  readonly infoMessage?: string;
  readonly errorMessage?: string;
  readonly serverDisclosureTitle: string;
  readonly serverAddressLabel: string;
  readonly serverPlaceholder: string;
  readonly serverValue: string;
  readonly connectServerLabel: string;
  readonly connectingServer?: boolean;
  readonly clearLabel?: string;
  readonly onPasskeySignIn: () => void;
  readonly onPasskeyCreate: () => void;
  readonly onClaimConfirmCurrentHub?: () => void;
  readonly onDismissClaim?: () => void;
  readonly onHubRefresh?: () => void;
  readonly onHubSignOut?: () => void;
  readonly onBackToWorkspace?: () => void;
  readonly onDismissInfo?: () => void;
  readonly onConnectHubMachine?: (machineId: string) => void;
  readonly onChangeLink: (value: string) => void;
  readonly onSubmitLink: () => void;
  readonly onDownloadDesktop: () => void;
  readonly onChangeServer: (value: string) => void;
  readonly onSubmitServer: () => void;
  readonly onDismissError?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AddMachineSurface: ValdiComponentConstructor<AddMachineProps>;
export declare const RemoteAccessSettingsSurface: ValdiComponentConstructor<RemoteAccessSettingsProps>;
export declare const RemoteWorkbenchWelcomeSurface: ValdiComponentConstructor<RemoteWorkbenchWelcomeProps>;
export declare const ServerConnectionSurface: ValdiComponentConstructor<ServerConnectionProps>;

export type SidebarDockTabItem = {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly badge?: string;
};

export type SidebarDockProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly label: string;
  readonly items: readonly SidebarDockTabItem[];
  readonly activeId: string | null;
  readonly onSelect: (id: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export type SidebarOrbProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly chromeless?: boolean;
  readonly icon: IconName;
  readonly active?: boolean;
  readonly badgeDot?: boolean;
};

export type TokenUsageWindowItem = {
  readonly id: string;
  readonly label: string;
  readonly progress: number;
  readonly percentText: string;
  readonly resetText: string;
  readonly costText?: string;
  readonly warning?: boolean;
};

export type TokenUsageMetricItem = {
  readonly label: string;
  readonly value: string;
};

export type TokenUsageProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly open: boolean;
  readonly title: string;
  readonly summary: string;
  readonly machineLabel?: string;
  readonly machines?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly selectedMachineId?: string;
  readonly providerLabel: string;
  readonly providers: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly selectedProviderId: string;
  readonly planText?: string;
  readonly accountText?: string;
  readonly refreshLabel: string;
  readonly refreshDisabled?: boolean;
  readonly statusMessage?: string;
  readonly windows: readonly TokenUsageWindowItem[];
  readonly conversationHeading: string;
  readonly conversationProvider?: string;
  readonly contextLabel?: string;
  readonly contextDetail?: string;
  readonly contextProgress?: number;
  readonly conversationFallback?: string;
  readonly metrics: readonly TokenUsageMetricItem[];
  readonly observedAtText?: string;
  readonly onToggleOpen: () => void;
  readonly onSelectMachine?: (id: string) => void;
  readonly onSelectProvider: (id: string) => void;
  readonly onRefresh: () => void;
  readonly onHaptic?: (style: string) => void;
};

export type AgentReadinessProps = {
  readonly id?: string;
  readonly agentName: string;
  readonly statusTitle: string;
  readonly description: string;
  readonly icon?: IconName;
  readonly version?: string | null;
  readonly account?: string | null;
  readonly phase?: "idle" | "running" | "failed";
  readonly errorMessage?: string | null;
  readonly primaryActionTitle?: string | null;
  readonly secondaryActionTitle?: string | null;
  readonly openLinkTitle?: string | null;
  readonly userCode?: string | null;
  readonly copyCodeTitle?: string | null;
  readonly awaitingCode?: boolean;
  readonly authCodeValue?: string;
  readonly authCodePlaceholder?: string;
  readonly submitCodeTitle?: string | null;
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly onPrimaryAction?: () => void;
  readonly onSecondaryAction?: () => void;
  readonly onOpenLink?: () => void;
  readonly onCopyCode?: () => void;
  readonly onAuthCodeChange?: (value: string) => void;
  readonly onSubmitCode?: () => void;
};

export declare const AgentReadinessSurface: ValdiComponentConstructor<AgentReadinessProps>;
export declare const SidebarDockSurface: ValdiComponentConstructor<SidebarDockProps>;
export declare const SidebarOrbSurface: ValdiComponentConstructor<SidebarOrbProps>;
export declare const TokenUsageSurface: ValdiComponentConstructor<TokenUsageProps>;

export type ChatSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly badgeLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly behaviorGroupTitle: string;
  readonly followUpTitle: string;
  readonly followUpDescription: string;
  readonly immediateFollowUp: boolean;
  readonly savingFollowUp?: boolean;
  readonly rightPanelTitle: string;
  readonly rightPanelDescription: string;
  readonly openPagesInRightPanel: boolean;
  readonly savingRightPanel?: boolean;
  readonly composerEngineTitle?: string;
  readonly composerEngineDescription?: string;
  readonly composerEngineWebLabel?: string;
  readonly composerEngineValdiLabel?: string;
  readonly composerEngine?: "web" | "valdi";
  readonly savingComposerEngine?: boolean;
  readonly timelineEngineTitle?: string;
  readonly timelineEngineDescription?: string;
  readonly timelineEngineWebLabel?: string;
  readonly timelineEngineValdiLabel?: string;
  readonly timelineEngine?: "web" | "valdi";
  readonly savingTimelineEngine?: boolean;
  readonly mobileNativeChatTitle?: string;
  readonly mobileNativeChatDescription?: string;
  readonly mobileNativeChatEnabled?: boolean;
  readonly savingMobileNativeChat?: boolean;
  readonly pureNativeShellTitle?: string;
  readonly pureNativeShellDescription?: string;
  readonly pureNativeShellEnabled?: boolean;
  readonly externalNotificationsOwner?: boolean;
  readonly notificationsGroupTitle: string;
  readonly notifyTitle: string;
  readonly notifyDescription: string;
  readonly notifyEnabled: boolean;
  readonly notifyDisabled?: boolean;
  readonly notifyBusy?: boolean;
  readonly showTestNotification?: boolean;
  readonly testNotifyLabel: string;
  readonly testNotifyActionLabel: string;
  readonly connectImLabel?: string;
  readonly errorMessage?: string;
  readonly onChangeImmediateFollowUp: (enabled: boolean) => void;
  readonly onChangeOpenPagesInRightPanel: (enabled: boolean) => void;
  readonly onChangeComposerEngine?: (engine: "web" | "valdi") => void;
  readonly onChangeTimelineEngine?: (engine: "web" | "valdi") => void;
  readonly onChangeMobileNativeChat?: (enabled: boolean) => void;
  readonly onChangePureNativeShell?: (enabled: boolean) => void;
  readonly onChangeNotifyEnabled: (enabled: boolean) => void;
  readonly onTestNotification: () => void;
  readonly onOpenImSettings?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export type PluginCatalogItem = {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly source: "builtin" | "installed";
  readonly sourceLabel: string;
  readonly statusTone: "active" | "inactive" | "warning" | "danger";
  readonly statusLabel: string;
  readonly description: string;
  readonly metadata: string;
  readonly icon: IconName;
  readonly enabled: boolean;
  readonly canManage: boolean;
  readonly busy?: boolean;
  readonly error?: string;
  readonly toggleLabel: string;
  readonly openDetailLabel: string;
};

export type PluginDetailModel = {
  readonly id: string;
  readonly name: string;
  readonly versionMetadata: string;
  readonly statusLabel: string;
  readonly statusTone: "active" | "inactive" | "warning" | "danger";
  readonly statusError?: string;
  readonly intentLabel: string;
  readonly capabilitiesText: string;
  readonly sourceUrl?: string;
  readonly updateError?: string;
  readonly actionError?: string;
  readonly canManage: boolean;
  readonly canReload: boolean;
  readonly canRemove: boolean;
  readonly enabled: boolean;
  readonly busy?: boolean;
  readonly icon: IconName;
};

export type PluginsSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly showHeader?: boolean;
  readonly badgeLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly searchLabel: string;
  readonly searchPlaceholder: string;
  readonly clearLabel: string;
  readonly sourceFilterLabel: string;
  readonly sourceAllLabel: string;
  readonly sourceBuiltinLabel: string;
  readonly sourceInstalledLabel: string;
  readonly listGroupTitle: string;
  readonly emptyTitle: string;
  readonly noMatchTitle: string;
  readonly backLabel: string;
  readonly detailGroupTitle: string;
  readonly statusRowTitle: string;
  readonly intentRowTitle: string;
  readonly capabilitiesRowTitle: string;
  readonly sourceUrlRowTitle: string;
  readonly updateFailedRowTitle: string;
  readonly updateFailedRowDetail: string;
  readonly enableActionLabel: string;
  readonly disableActionLabel: string;
  readonly reloadActionLabel: string;
  readonly removeActionLabel: string;
  readonly builtinManagedTitle: string;
  readonly builtinManagedMessage: string;
  readonly developerMode?: boolean;
  readonly installGroupTitle: string;
  readonly installUrlLabel: string;
  readonly installUrlPlaceholder: string;
  readonly installActionLabel: string;
  readonly installBusy?: boolean;
  readonly installError?: string;
  readonly confirmRemoveTitle: string;
  readonly confirmRemoveMessage: string;
  readonly confirmRemoveConfirmLabel: string;
  readonly confirmRemoveCancelLabel: string;
  readonly alerts: readonly string[];
  readonly items: readonly PluginCatalogItem[];
  readonly detail?: PluginDetailModel;
  readonly onSelectPlugin: (id: string | null) => void;
  readonly onTogglePlugin: (id: string, enabled: boolean) => void;
  readonly onReloadPlugin: (id: string) => void;
  readonly onRequestRemovePlugin: (id: string) => void;
  readonly onInstallUrl: (url: string) => void;
  readonly confirmingRemoveId?: string | null;
  readonly onConfirmRemove: (id: string) => void;
  readonly onCancelRemove: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const ChatSettingsSurface: ValdiComponentConstructor<ChatSettingsProps>;

export type ComposerPrimaryActionKind = "send" | "stop" | "queue" | "steer";

export type ComposerBufferSyncCommand = {
  readonly seq: number;
  readonly text: string;
  readonly selection: readonly [number, number];
};

export type ComposerFocusCommand = {
  readonly seq: number;
  readonly focused: boolean;
};

export type ComposerInlineTokenSpan = {
  readonly start: number;
  readonly end: number;
  readonly kind: "mention" | "command" | "skill";
  readonly clickableUri?: string;
};

export type ComposerLocalQueuedItem = {
  readonly id: string;
  readonly preview: string;
  readonly statusLabel?: string;
  readonly canWithdraw?: boolean;
  readonly withdrawLabel?: string;
  readonly canRetry?: boolean;
  readonly retryLabel?: string;
  readonly canCancel?: boolean;
  readonly cancelLabel?: string;
};

export type ComposerServerQueuedItem = {
  readonly id: string;
  readonly preview: string;
  readonly senderLabel?: string;
  readonly imageUrls?: readonly string[];
  readonly extraImageCount?: number;
  readonly hasUnresolvedImages?: boolean;
  readonly deliveryStatusLabel?: string;
  readonly canRetryUnconfirmed?: boolean;
  readonly retryUnconfirmedLabel?: string;
  readonly retryBusy?: boolean;
  readonly canMoveUp?: boolean;
  readonly moveUpLabel?: string;
  readonly canMoveDown?: boolean;
  readonly moveDownLabel?: string;
  readonly editing?: boolean;
  readonly editLabel?: string;
  readonly cancelEditLabel?: string;
  readonly steerable?: boolean;
  readonly steerLabel?: string;
  readonly deletable?: boolean;
  readonly deleteLabel?: string;
};

export type ComposerContextChipItem = {
  readonly id: string;
  readonly badge?: string;
  readonly title: string;
  readonly removeLabel: string;
};

export type ComposerContextCardItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly removeLabel: string;
  readonly disabled?: boolean;
};

export type ComposerAttachmentCardItem = {
  readonly id: string;
  readonly name: string;
  readonly isImage: boolean;
  readonly previewUrl?: string;
  readonly statusLabel: string;
  readonly lifecycle: "pending" | "uploading" | "processing" | "ready" | "failed";
  readonly canRetry?: boolean;
  readonly retryLabel?: string;
  readonly removeLabel: string;
  readonly openLabel?: string;
};

export type ComposerSuggestionItem = {
  readonly id: string;
  readonly kind: "command" | "skill" | "mention";
  readonly prefix: string;
  readonly label: string;
  readonly detail?: string;
  readonly icon: IconName;
  readonly sectionHeading?: string;
};

export type ComposerSuggestionsViewModel = {
  readonly kind: "command" | "skill" | "mention";
  readonly ariaLabel: string;
  readonly heading: string;
  readonly statusText?: string;
  readonly isError?: boolean;
  readonly retryLabel?: string;
  readonly selectedIndex: number;
  readonly items: readonly ComposerSuggestionItem[];
};

export type ComposerPermissionItem = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly sectionHeading?: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly dangerous?: boolean;
};

export type ComposerReplyBannerViewModel = {
  readonly authorLabel: string;
  readonly preview: string;
  readonly cancelLabel: string;
};

export type ComposerDictationViewModel = {
  readonly phase: "starting" | "listening" | "transcribing" | "failed";
  readonly statusLabel: string;
  readonly level: number;
  readonly canSend: boolean;
  readonly cancelLabel: string;
  readonly sendLabel: string;
  readonly retryLabel?: string;
};

export type ComposerSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly compactOverlay?: boolean;
  readonly presentation?: "workbench" | "message";
  readonly value: string;
  readonly inlineSpans?: readonly ComposerInlineTokenSpan[];
  readonly composing?: boolean;
  readonly bufferSync?: ComposerBufferSyncCommand;
  readonly focusRequest?: ComposerFocusCommand;
  readonly placeholder?: string;
  readonly placeholderPending?: boolean;
  readonly inputAriaLabel?: string;
  readonly returnSubmits?: boolean;
  readonly isStreaming?: boolean;
  readonly isRecovering?: boolean;
  readonly isUnstable?: boolean;
  readonly isStopping?: boolean;
  readonly disabled?: boolean;
  readonly submissionDisabled?: boolean;
  readonly draftError?: string;
  readonly dismissErrorLabel?: string;
  readonly localQueuedItems?: readonly ComposerLocalQueuedItem[];
  readonly queuedItems?: readonly ComposerServerQueuedItem[];
  readonly queueHeaderLabel?: string;
  readonly queuePaused?: boolean;
  readonly queueResumeLabel?: string;
  readonly contextChips?: readonly ComposerContextChipItem[];
  readonly contextChipsAriaLabel?: string;
  readonly handoffCard?: ComposerContextCardItem;
  readonly contextCards?: readonly ComposerContextCardItem[];
  readonly attachments?: readonly ComposerAttachmentCardItem[];
  readonly attachmentsAriaLabel?: string;
  readonly suggestions?: ComposerSuggestionsViewModel | null;
  readonly replyBanner?: ComposerReplyBannerViewModel | null;
  readonly dictation?: ComposerDictationViewModel | null;
  readonly attachmentsEnabled?: boolean;
  readonly addLabel?: string;
  readonly addMenuOpen?: boolean;
  readonly attachFilesLabel?: string;
  readonly hasWebAddMenuSlot?: boolean;
  readonly executionHostLabel?: string;
  readonly modelDisplayOnly?: boolean;
  readonly modelLabel?: string;
  readonly effortLabel?: string;
  readonly fastActive?: boolean;
  readonly modelButtonAriaLabel?: string;
  readonly modelDisabled?: boolean;
  readonly modelPickerOpen?: boolean;
  readonly modelPickerProps?: ModelPickerSurfaceProps | null;
  readonly permissionsVisible?: boolean;
  readonly permissionLabel?: string;
  readonly permissionsAriaLabel?: string;
  readonly permissionsOpen?: boolean;
  readonly permissionItems?: readonly ComposerPermissionItem[];
  readonly permissionsStatusText?: string;
  readonly permissionsStatusError?: boolean;
  readonly mentionSuggestionsEnabled?: boolean;
  readonly mentionButtonLabel?: string;
  readonly hasWebFloatingSlot?: boolean;
  readonly hasWebHeaderSlot?: boolean;
  readonly hasWebAttachedSlot?: boolean;
  readonly hasWebLeadingEntrySlot?: boolean;
  readonly hasWebEntrySlot?: boolean;
  readonly hasWebEndSlot?: boolean;
  readonly hasWebNavigationSlot?: boolean;
  readonly stopVisible: boolean;
  readonly primaryAction: ComposerPrimaryActionKind | null;
  readonly primaryActionLabel: string;
  readonly stopLabel: string;
  readonly primaryDisabled: boolean;
  readonly onTextChange: (text: string, selectionStart: number, selectionEnd: number) => void;
  readonly onWillChangeSelection?: (selectionStart: number, selectionEnd: number) => void;
  readonly onSelectionChange?: (selectionStart: number, selectionEnd: number) => void;
  readonly onOpenInlineUri?: (uri: string) => void;
  readonly onFocusChange?: (focused: boolean) => void;
  readonly onReturnSubmit?: () => void;
  readonly onPrimaryAction: () => void;
  readonly onStopAction: () => void;
  readonly onDismissError?: () => void;
  readonly onPressAdd?: () => void;
  readonly onAttachFiles?: () => void;
  readonly onCloseOverlays?: () => void;
  readonly onToggleModelPicker?: () => void;
  readonly onTogglePermissions?: () => void;
  readonly onSelectPermission?: (id: string) => void;
  readonly onInsertMentionTrigger?: () => void;
  readonly onSelectSuggestion?: (id: string) => void;
  readonly onRetrySuggestions?: () => void;
  readonly onRemoveContext?: (id: string) => void;
  readonly onCancelHandoff?: () => void;
  readonly onOpenAttachment?: (id: string) => void;
  readonly onRetryAttachment?: (id: string) => void;
  readonly onRemoveAttachment?: (id: string) => void;
  readonly onWithdrawQueued?: (id: string) => void;
  readonly onRetryLocalQueued?: (id: string) => void;
  readonly onRetryUnconfirmedQueued?: (id: string) => void;
  readonly onMoveQueued?: (id: string, direction: -1 | 1) => void;
  readonly onDeleteQueued?: (id: string) => void;
  readonly onEditQueued?: (id: string) => void;
  readonly onCancelQueueEdit?: () => void;
  readonly onSteerQueued?: (id: string) => void;
  readonly onResumeQueue?: () => void;
  readonly onDictationCancel?: () => void;
  readonly onDictationSend?: () => void;
  readonly onDictationRetry?: () => void;
  readonly onCancelReply?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const ComposerSurface: ValdiComponentConstructor<ComposerSurfaceProps>;
export declare const PluginsSettingsSurface: ValdiComponentConstructor<PluginsSettingsProps>;

export declare const ActionSheet: ValdiComponentConstructor<{
  id: string;
  title?: string;
  message?: string;
  actions: readonly ActionSheetAction[];
  cancelTitle?: string;
  dark?: boolean;
  onCancel: () => void;
}>;
export declare const Banner: ValdiComponentConstructor<{
  id: string;
  tone?: "info" | "success" | "warning" | "danger";
  title: string;
  message?: string;
  actionTitle?: string;
  dark?: boolean;
  onAction?: () => void;
  onDismiss?: () => void;
}>;
export declare const Button: ValdiComponentConstructor<{
  id?: string;
  title: string;
  variant?: "primary" | "secondary" | "quiet" | "ghost" | "danger";
  size?: "sm" | "md";
  leadingIcon?: IconName;
  loading?: boolean;
  touch?: boolean;
  disabled?: boolean;
  dark?: boolean;
  onPress: () => void;
}>;
export declare const ConfirmDialog: ValdiComponentConstructor<{
  id: string;
  title: string;
  message: string;
  confirmTitle: string;
  cancelTitle: string;
  destructive?: boolean;
  dark?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>;
export declare const EmptyState: ValdiComponentConstructor<{
  id?: string;
  icon?: IconName;
  title: string;
  description?: string;
  actionTitle?: string;
  touch?: boolean;
  dark?: boolean;
  onAction?: () => void;
}>;
export declare const Gallery: ValdiComponentConstructor<GalleryProps>;
export declare const Icon: ValdiComponentConstructor<{
  name: IconName;
  size?: number;
  color: string;
}>;
export declare const MobileWelcomeSurface: ValdiComponentConstructor<MobileWelcomeProps>;
export declare const PageControl: ValdiComponentConstructor<{
  id: string;
  label: string;
  count: number;
  current: number;
  showBackground?: boolean;
  dark?: boolean;
  onChange?: (index: number) => void;
}>;
export declare const ProgressBar: ValdiComponentConstructor<{
  id?: string;
  label: string;
  progress: number;
  detail?: string;
  tone?: "accent" | "warning";
  dark?: boolean;
}>;
export declare const SegmentedControl: ValdiComponentConstructor<{
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ id: string; title: string; disabled?: boolean }>;
  disabled?: boolean;
  compact?: boolean;
  dark?: boolean;
  onChange: (value: string) => void;
}>;
export declare const SettingsPageHeader: ValdiComponentConstructor<{
  title: string;
  description?: string;
  touch?: boolean;
  dark?: boolean;
}>;
export declare const SettingsGroup: ValdiComponentConstructor<{
  title: string;
  description?: string;
  appearance?: "card" | "plain";
  touch?: boolean;
  dark?: boolean;
}>;
export declare const SettingsFormRow: ValdiComponentConstructor<{
  title: string;
  description?: string;
  divider?: boolean;
  stacked?: boolean;
  touch?: boolean;
  dark?: boolean;
}>;
export declare const SettingsListItem: ValdiComponentConstructor<{
  id: string;
  title: string;
  openLabel?: string;
  description?: string;
  metadata?: string;
  error?: string;
  icon?: IconName;
  avatarUrl?: string;
  statusTone?: "active" | "inactive" | "warning" | "danger";
  divider?: boolean;
  touch?: boolean;
  dark?: boolean;
  onOpen?: () => void;
}>;
export declare const SettingsRow: ValdiComponentConstructor<{
  id: string;
  title: string;
  detail?: string;
  selected?: boolean;
  disabled?: boolean;
  divider?: boolean;
  touch?: boolean;
  dark?: boolean;
  onSelect: () => void;
}>;
export declare const Slider: ValdiComponentConstructor<{
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  dark?: boolean;
  minIcon?: IconName;
  maxIcon?: IconName;
  onChange: (value: number) => void;
}>;
export declare const Stepper: ValdiComponentConstructor<{
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  dark?: boolean;
  onChange: (value: number) => void;
}>;
export declare const TabBar: ValdiComponentConstructor<{
  id: string;
  label: string;
  items: readonly TabBarItem[];
  value: string;
  dark?: boolean;
  onChange: (id: string) => void;
}>;
export declare const TextField: ValdiComponentConstructor<{
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  hint?: string;
  error?: string;
  clearTitle?: string;
  hideLabel?: boolean;
  inline?: boolean;
  disabled?: boolean;
  dark?: boolean;
  rightActionTitle?: string;
  rightActionDisabled?: boolean;
  onRightAction?: () => void;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}>;
export declare const Toggle: ValdiComponentConstructor<{
  id: string;
  label: string;
  value: boolean;
  disabled?: boolean;
  dark?: boolean;
  onChange: (value: boolean) => void;
}>;

export type SelectMenuOption = {
  readonly id: string;
  readonly title: string;
  readonly disabled?: boolean;
};

export type SelectMenuProps = {
  readonly id: string;
  readonly label: string;
  readonly triggerAccessibilityLabel?: string;
  readonly value: string;
  readonly options: readonly SelectMenuOption[];
  readonly open?: boolean;
  readonly disabled?: boolean;
  readonly minWidth?: number;
  readonly align?: "left" | "right";
  readonly touch?: boolean;
  readonly dark?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onChange: (value: string) => void;
};

export declare const SelectMenu: ValdiComponentConstructor<SelectMenuProps>;

export type AppearanceThemeCardItem = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly sidebarBg: string;
  readonly sidebarGradient?: string;
  readonly headerBg: string;
  readonly canvasBg: string;
  readonly canvasGradient?: string;
  readonly pillBg: string;
  readonly previewBorder: string;
};

export type AppearanceSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly narrow?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly errorMessage?: string;
  readonly interfaceGroupTitle: string;
  readonly interfaceGroupDescription: string;
  readonly languageTitle: string;
  readonly languageValue: string;
  readonly languageOptions: readonly SelectMenuOption[];
  readonly touchTitle: string;
  readonly touchDescription: string;
  readonly touchValue: string;
  readonly touchOptions: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly showMobileSource?: boolean;
  readonly mobileSourceTitle?: string;
  readonly mobileSourceDescription?: string;
  readonly mobileSourceActionLabel?: string;
  readonly modeTitle: string;
  readonly modeDescription: string;
  readonly modeValue: string;
  readonly modeOptions: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly themeTitle: string;
  readonly themeDescription: string;
  readonly themeId: string;
  readonly themes: readonly AppearanceThemeCardItem[];
  readonly showUiKit?: boolean;
  readonly uiKitTitle: string;
  readonly uiKitDescription: string;
  readonly uiKitActionLabel: string;
  readonly onChangeLanguage: (locale: string) => void;
  readonly onChangeTouch: (value: string) => void;
  readonly onOpenMobileSource?: () => void;
  readonly onChangeMode: (mode: string) => void;
  readonly onChangeTheme: (themeId: string) => void;
  readonly onOpenUiKit: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AppearanceSettingsSurface: ValdiComponentConstructor<AppearanceSettingsProps>;

export type TokenUsageLocalSection = {
  readonly machineLabel?: string;
  readonly machines?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly selectedMachineId?: string;
  readonly providerLabel: string;
  readonly providers: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly selectedProviderId: string;
  readonly planText?: string;
  readonly accountText?: string;
  readonly quotaGroupTitle: string;
  readonly quotaGroupDescription: string;
  readonly statusMessage?: string;
  readonly windows: readonly TokenUsageWindowItem[];
  readonly conversationGroupTitle: string;
  readonly conversationProvider?: string;
  readonly contextLabel?: string;
  readonly contextDetail?: string;
  readonly contextProgress?: number;
  readonly conversationFallback?: string;
  readonly metrics: readonly TokenUsageMetricItem[];
  readonly observedAtText?: string;
  readonly serverLedgerNote?: string;
  readonly onSelectMachine?: (id: string) => void;
  readonly onSelectProvider: (id: string) => void;
};

export type TokenUsageLedgerMetricItem = {
  readonly id: string;
  readonly value: string;
  readonly label: string;
  readonly detail: string;
};

export type TokenUsageHeatmapCell = {
  readonly date: string;
  readonly level: number;
  readonly outside: boolean;
  readonly summaryText: string;
};

export type TokenUsageHeatmapWeek = {
  readonly key: string;
  readonly monthLabel?: string;
  readonly cells: readonly TokenUsageHeatmapCell[];
};

export type TokenUsageBarItem = {
  readonly key: string;
  readonly label: string;
  readonly progress: number;
  readonly valueText: string;
};

export type TokenUsageModelCardItem = {
  readonly key: string;
  readonly label: string;
  readonly tokensText: string;
  readonly turnsText: string;
  readonly progress: number;
};

export type TokenUsageTableRowItem = {
  readonly key: string;
  readonly title: string;
  readonly tokensText: string;
  readonly turnsText: string;
  readonly interactive?: boolean;
};

export type TokenUsageTurnRowItem = {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
};

export type TokenUsageDiagnosticStatItem = {
  readonly label: string;
  readonly value: string;
};

export type TokenUsageLedgerSection = {
  readonly scopeLabel: string;
  readonly scopeValue: string;
  readonly scopeOptions: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly rangeLabel: string;
  readonly rangeValue: string;
  readonly rangeOptions: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly customRange?: {
    readonly fromLabel: string;
    readonly fromValue: string;
    readonly throughLabel: string;
    readonly throughValue: string;
    readonly onChangeFrom: (value: string) => void;
    readonly onChangeThrough: (value: string) => void;
  };
  readonly modelLabel: string;
  readonly modelValue: string;
  readonly modelOptions: readonly SelectMenuOption[];
  readonly summaryTitle?: string;
  readonly summarySubtitle?: string;
  readonly partialBadge?: string;
  readonly summaryMeta?: string;
  readonly metrics?: readonly TokenUsageLedgerMetricItem[];
  readonly activityTitle?: string;
  readonly activitySubtitle?: string;
  readonly activityMode: string;
  readonly activityModeOptions: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly weekdayLabels?: readonly string[];
  readonly heatmapWeeks?: readonly TokenUsageHeatmapWeek[];
  readonly defaultCellHint?: string;
  readonly bars?: readonly TokenUsageBarItem[];
  readonly modelSectionTitle?: string;
  readonly modelEmptyText?: string;
  readonly modelCards?: readonly TokenUsageModelCardItem[];
  readonly detailTitle?: string;
  readonly detailEmptyText?: string;
  readonly backToSummaryLabel?: string;
  readonly viewLabel?: string;
  readonly viewValue?: string;
  readonly viewOptions?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly clearActorLabel?: string;
  readonly rows?: readonly TokenUsageTableRowItem[];
  readonly turnRows?: readonly TokenUsageTurnRowItem[];
  readonly nextPageLabel?: string;
  readonly firstPageLabel?: string;
  readonly diagnosticsTitle?: string;
  readonly diagnosticsToggleLabel?: string;
  readonly collectionStatusText?: string;
  readonly collectionActionLabel?: string;
  readonly diagnosticsLines?: readonly string[];
  readonly diagnosticsPartialNotice?: string;
  readonly categoryStats?: readonly TokenUsageDiagnosticStatItem[];
  readonly onChangeScope: (value: string) => void;
  readonly onChangeRange: (value: string) => void;
  readonly onChangeModel: (value: string) => void;
  readonly onChangeActivityMode: (mode: string) => void;
  readonly onChangeView?: (view: string) => void;
  readonly onSelectRow?: (key: string) => void;
  readonly onBackToSummary?: () => void;
  readonly onClearActor?: () => void;
  readonly onNextPage?: () => void;
  readonly onFirstPage?: () => void;
  readonly onToggleCollection?: () => void;
};

export type TokenUsageGatewayRequestItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
};

export type TokenUsageGatewaySection = {
  readonly title: string;
  readonly subtitle: string;
  readonly budgetLabel?: string;
  readonly budgetDetail?: string;
  readonly budgetProgress?: number;
  readonly budgetWarning?: boolean;
  readonly statusMessage?: string;
  readonly metrics: readonly TokenUsageLedgerMetricItem[];
  readonly requestsTitle?: string;
  readonly requestsEmptyText?: string;
  readonly requests?: readonly TokenUsageGatewayRequestItem[];
  readonly manageModelsLabel?: string;
  readonly onManageModels?: () => void;
};

export type TokenUsageEmptyState = {
  readonly title: string;
  readonly description: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
};

export type TokenUsageDashboardProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly narrow?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly refreshLabel: string;
  readonly hideRefresh?: boolean;
  readonly loading?: boolean;
  readonly loadingText?: string;
  readonly errorMessage?: string;
  readonly emptyState?: TokenUsageEmptyState;
  readonly localUsage?: TokenUsageLocalSection;
  readonly gatewayBudget?: TokenUsageGatewaySection;
  readonly ledger?: TokenUsageLedgerSection;
  readonly onRefresh: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const TokenUsageDashboardSurface: ValdiComponentConstructor<TokenUsageDashboardProps>;

export type ShortcutRowItem = {
  readonly id: string;
  readonly label: string;
  readonly keys: string;
};

export type ShortcutsSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly rows: readonly ShortcutRowItem[];
  readonly aliasNote?: string;
};

export declare const ShortcutsSettingsSurface: ValdiComponentConstructor<ShortcutsSettingsProps>;

export type ArchivedThreadItem = {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly restoring?: boolean;
};

export type ArchivedThreadsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly loading?: boolean;
  readonly loadingText: string;
  readonly errorMessage?: string;
  readonly emptyText: string;
  readonly refreshLabel: string;
  readonly restoreLabel: string;
  readonly restoringLabel: string;
  readonly items: readonly ArchivedThreadItem[];
  readonly busy?: boolean;
  readonly onRefresh: () => void;
  readonly onRestore: (threadId: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const ArchivedThreadsSurface: ValdiComponentConstructor<ArchivedThreadsProps>;

export type VoiceInputSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly serviceGroupTitle: string;
  readonly refreshLabel: string;
  readonly refreshing?: boolean;
  readonly saving?: boolean;
  readonly methodTitle: string;
  readonly methodDescription: string;
  readonly methodValue: string;
  readonly methodOptions: readonly SelectMenuOption[];
  readonly modelTitle: string;
  readonly modelDescription: string;
  readonly modelValue: string;
  readonly modelDisabled?: boolean;
  readonly modelOptions: readonly SelectMenuOption[];
  readonly hunyuanTitle: string;
  readonly hunyuanDescription: string;
  readonly hunyuanStatus: string;
  readonly hunyuanTone?: "ready" | "loading" | "unavailable";
  readonly durationTitle: string;
  readonly durationDescription: string;
  readonly durationValue: string;
  readonly errorMessage?: string;
  readonly onRefresh: () => void;
  readonly onChangeMethod: (value: string) => void;
  readonly onChangeModel: (value: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const VoiceInputSettingsSurface: ValdiComponentConstructor<VoiceInputSettingsProps>;

export type AssetTabId = "libraries" | "environments" | "models" | "connections";

export type AssetLibraryItem = {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly compatibleText: string;
  readonly verifiedText: string;
};

export type AssetEnvironmentItem = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly source: "platform" | "personal";
  readonly editable?: boolean;
};

export type AssetConnectionItem = {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly kind: "git" | "cloud";
  readonly disabled?: boolean;
};

export type AssetsSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly activeTab: AssetTabId;
  readonly librariesLabel: string;
  readonly environmentsLabel: string;
  readonly modelsLabel?: string;
  readonly modelsTab?: ModelServicesSurfaceProps;
  readonly connectionsLabel: string;
  readonly refreshLabel: string;
  readonly refreshing?: boolean;
  readonly primaryActionLabel?: string;
  readonly primaryActionDisabled?: boolean;
  readonly errorMessage?: string;
  readonly noticeMessage?: string;
  readonly draftRetainedMessage?: string;
  readonly continueEditingLabel?: string;
  readonly editingHere?: boolean;
  readonly loading?: boolean;
  readonly loadingLabel: string;
  readonly searchQuery: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel?: string;
  readonly showEnvironmentSearch?: boolean;
  readonly showConnectionSearch?: boolean;
  readonly providerFilter?: string;
  readonly providerFilterOptions?: readonly SelectMenuOption[];
  readonly libraries: readonly AssetLibraryItem[];
  readonly libraryEmptyText: string;
  readonly libraryBoundaryText: string;
  readonly libraryDetailsTitle: string;
  readonly platformTitle: string;
  readonly localLabel: string;
  readonly localDescription: string;
  readonly personalEnvironmentsTitle: string;
  readonly environments: readonly AssetEnvironmentItem[];
  readonly emptyEnvironmentText: string;
  readonly noResultsText: string;
  readonly createEnvironmentLabel: string;
  readonly createEnvironmentDisabled?: boolean;
  readonly clearFiltersLabel: string;
  readonly environmentSaveHint: string;
  readonly viewAssistantsLabel: string;
  readonly connectionsTitle: string;
  readonly connections: readonly AssetConnectionItem[];
  readonly emptyConnectionsText: string;
  readonly providerAboutText: string;
  readonly addAccountLabel: string;
  readonly addAccountDisabled?: boolean;
  readonly codeAccountFooter?: string;
  readonly envVariablesTitle?: string;
  readonly envVariablesLabel?: string;
  readonly envVariablesDescription?: string;
  readonly onTabChange: (tab: AssetTabId) => void;
  readonly onRefresh: () => void;
  readonly onPrimaryAction?: () => void;
  readonly onContinueEditing?: () => void;
  readonly onSearchChange: (query: string) => void;
  readonly onProviderFilterChange?: (value: string) => void;
  readonly onClearFilters: (tab: "environments" | "connections") => void;
  readonly onOpenLibrary: (id: string) => void;
  readonly onOpenEnvironment: (id: string) => void;
  readonly onCreateEnvironment: () => void;
  readonly onViewAssistants: () => void;
  readonly onOpenConnection: (key: string) => void;
  readonly onAddAccount: () => void;
  readonly onOpenVariables?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AssetsSurface: ValdiComponentConstructor<AssetsSurfaceProps>;

export type AssetProviderChoiceItem = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly kind: "git" | "cloud";
  readonly disabled?: boolean;
};

export type AssetProviderChoiceGroup = {
  readonly id: string;
  readonly title: string;
  readonly items: readonly AssetProviderChoiceItem[];
};

export type AssetsProviderPickerProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly description?: string;
  readonly cancelLabel: string;
  readonly groups: readonly AssetProviderChoiceGroup[];
  readonly onSelectProvider: (providerId: string) => void;
  readonly onCancel: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AssetsProviderPickerSurface: ValdiComponentConstructor<AssetsProviderPickerProps>;

export type AssistantActorCardItem = {
  readonly id: string;
  readonly title: string;
  readonly badgeText?: string;
  readonly scopeText?: string;
  readonly statusText: string;
  readonly dutiesText?: string;
  readonly paused: boolean;
  readonly configRequired?: boolean;
  readonly primaryActionKind: "chat" | "choose-model" | "resume";
  readonly primaryActionLabel: string;
  readonly memoryLabel: string;
  readonly settingsLabel: string;
  readonly pauseLabel?: string;
  readonly busy?: boolean;
  readonly activeOperation?: "open" | "pause" | "hire" | null;
};

export type AssistantPresetCardItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly cardinalityLabel?: string;
  readonly hireLabel: string;
  readonly hiring?: boolean;
  readonly disabled?: boolean;
};

export type ManagedBotItem = AssistantActorCardItem;

export type AssistantsSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title?: string;
  readonly subtitle?: string;
  readonly hostNoticeText?: string;
  readonly loading?: boolean;
  readonly errorText?: string;
  readonly retryLabel: string;
  readonly myAgentsTitle: string;
  readonly myAgentsDescription?: string;
  readonly createLabel: string;
  readonly createDisabled?: boolean;
  readonly emptyMineText: string;
  readonly actors: readonly AssistantActorCardItem[];
  readonly availableTitle: string;
  readonly presets: readonly AssistantPresetCardItem[];
  readonly onCreateActor: () => void;
  readonly onRetry: () => void;
  readonly onHirePreset: (presetId: string) => void;
  readonly onPrimaryAction: (botId: string) => void;
  readonly onOpenMemory: (botId: string) => void;
  readonly onOpenSettings: (botId: string) => void;
  readonly onTogglePause: (botId: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AssistantsSurface: ValdiComponentConstructor<AssistantsSurfaceProps>;

export type InboxTabId = "groups" | "work" | "members";

export type InboxGroupItem = {
  readonly id: string;
  readonly title: string;
  readonly preview: string;
  readonly metaText?: string;
  readonly unreadText?: string;
  readonly selected?: boolean;
  readonly isAssistant?: boolean;
  readonly iconKind?: "bot" | "user" | "chat";
  readonly avatarUrl?: string;
  readonly disabled?: boolean;
};

export type InboxMemberItem = {
  readonly id: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly reachable?: boolean;
  readonly busy?: boolean;
};

export type InboxAssistantItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly memoryLabel: string;
  readonly settingsLabel?: string;
  readonly isSharedTeamBot?: boolean;
  readonly busy?: boolean;
};

export type InboxAssistantPresetItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly hireLabel: string;
  readonly hiring?: boolean;
  readonly disabled?: boolean;
};

export type InboxTeamMemberItem = {
  readonly id: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly reachable?: boolean;
  readonly busy?: boolean;
  readonly deskLabel?: string;
};

export type InboxTeamSection = {
  readonly id: string;
  readonly name: string;
  readonly countLabel: string;
  readonly manageLabel?: string;
  readonly manageShortLabel?: string;
  readonly members: readonly InboxTeamMemberItem[];
};

export type InboxWorkItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly metaText?: string;
  readonly waiting?: boolean;
  readonly busy?: boolean;
  readonly runLogLabel?: string;
};

export type InboxWorkGroup = {
  readonly id: string;
  readonly title: string;
  readonly items: readonly InboxWorkItem[];
};

export type InboxSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title?: string;
  readonly activeTab: InboxTabId;
  readonly searchQuery: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel?: string;
  readonly createGroupLabel?: string;
  readonly showCreateGroup?: boolean;
  readonly groupsLabel: string;
  readonly workLabel: string;
  readonly membersLabel: string;
  readonly loadingText: string;
  readonly retryLabel: string;
  readonly groupsLoading?: boolean;
  readonly groupsError?: string;
  readonly emptyGroupsText: string;
  readonly groups: readonly InboxGroupItem[];
  readonly workLoading?: boolean;
  readonly workError?: string;
  readonly emptyWorkText?: string;
  readonly workGroups?: readonly InboxWorkGroup[];
  readonly myAssistantsTitle?: string;
  readonly myAssistantsNote?: string;
  readonly createAssistantLabel?: string;
  readonly createAssistantDisabled?: boolean;
  readonly emptyAssistantsText?: string;
  readonly assistants?: readonly InboxAssistantItem[];
  readonly assistantPresets?: readonly InboxAssistantPresetItem[];
  readonly teamsSupported?: boolean;
  readonly activeTeamId?: string;
  readonly teams?: readonly InboxTeamSection[];
  readonly createTeamLabel?: string;
  readonly joinTeamLabel?: string;
  readonly otherMembersTitle?: string;
  readonly membersLoading?: boolean;
  readonly membersError?: string;
  readonly emptyMembersText: string;
  readonly members: readonly InboxMemberItem[];
  readonly loadMoreLabel?: string;
  readonly hasMoreMembers?: boolean;
  readonly onSearchChange: (query: string) => void;
  readonly onCreateGroup?: () => void;
  readonly onTabChange: (tab: InboxTabId) => void;
  readonly onOpenGroup: (id: string, isAssistant?: boolean) => void;
  readonly onRetryGroups: () => void;
  readonly onRetryWork?: () => void;
  readonly onOpenWorkItem?: (workId: string) => void;
  readonly onOpenWorkDesk?: (workId: string) => void;
  readonly onCreateAssistant?: () => void;
  readonly onHireAssistantPreset?: (presetId: string) => void;
  readonly onOpenAssistant?: (botId: string) => void;
  readonly onOpenAssistantMemory?: (botId: string) => void;
  readonly onOpenAssistantSettings?: (botId: string) => void;
  readonly onOpenMember: (id: string) => void;
  readonly onRetryMembers: () => void;
  readonly onLoadMoreMembers?: () => void;
  readonly onSelectTeam?: (teamId: string) => void;
  readonly onManageTeam?: (teamId: string) => void;
  readonly onOpenBotDesk?: (actorId: string) => void;
  readonly onCreateTeam?: () => void;
  readonly onJoinTeam?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const InboxSurface: ValdiComponentConstructor<InboxSurfaceProps>;

export type InboxEmptyProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly description?: string;
  readonly actionTitle?: string;
  readonly onAction?: () => void;
};

export declare const InboxEmptySurface: ValdiComponentConstructor<InboxEmptyProps>;

export type ValdiPhonebookMemberItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
};

export type ValdiPhonebookSection = {
  readonly title: string;
  readonly description: string;
  readonly emptyText: string;
  readonly members: readonly ValdiPhonebookMemberItem[];
};

export type ValdiThreadGrantSection = {
  readonly title: string;
  readonly description: string;
  readonly sourceLabel: string;
  readonly sourceValue: string;
  readonly sourceOptions: readonly SelectMenuOption[];
  readonly sourceDisabled?: boolean;
  readonly saveActionLabel?: string;
  readonly saveDisabled?: boolean;
  readonly saving?: boolean;
  readonly disableActionLabel?: string;
  readonly disableDisabled?: boolean;
  readonly moreActionLabel?: string;
  readonly moreDisabled?: boolean;
  readonly moreLoading?: boolean;
  readonly onChangeSource: (value: string) => void;
  readonly onSave?: () => void;
  readonly onDisable?: () => void;
  readonly onLoadMore?: () => void;
};

export type AssistantEditorModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly privacyHint: string;
  readonly impactHint?: string;
  readonly nameLabel: string;
  readonly nameValue: string;
  readonly dutiesLabel: string;
  readonly dutiesValue: string;
  readonly environmentLabel: string;
  readonly environmentHint: string;
  readonly environmentValue: string;
  readonly environmentOptions: readonly SelectMenuOption[];
  readonly environmentDisabled?: boolean;
  readonly modelLabel?: string;
  readonly modelHint?: string;
  readonly modelValue?: string;
  readonly modelOptions?: readonly SelectMenuOption[];
  readonly modelDisabled?: boolean;
  readonly sharingLabel?: string;
  readonly sharingHint?: string;
  readonly sharingReadOnlyText?: string;
  readonly sharingValue?: string;
  readonly sharingOptions?: readonly SelectMenuOption[];
  readonly sharingDisabled?: boolean;
  readonly e2bUnavailableText?: string;
  readonly phonebook?: ValdiPhonebookSection;
  readonly threadGrant?: ValdiThreadGrantSection;
  readonly memoryActionLabel?: string;
  readonly runLogActionLabel?: string;
  readonly pauseActionLabel?: string;
  readonly secondaryActionsDisabled?: boolean;
  readonly errorText?: string;
  readonly retryLabel?: string;
  readonly cancelLabel: string;
  readonly submitLabel: string;
  readonly submitDisabled?: boolean;
  readonly submitting?: boolean;
  readonly busy?: boolean;
  readonly onChangeName: (value: string) => void;
  readonly onChangeDuties: (value: string) => void;
  readonly onChangeEnvironment: (value: string) => void;
  readonly onChangeModel?: (value: string) => void;
  readonly onChangeSharing?: (value: string) => void;
  readonly onTogglePhonebookMember?: (actorId: string, next: boolean) => void;
  readonly onOpenMemory?: () => void;
  readonly onOpenRunLog?: () => void;
  readonly onTogglePause?: () => void;
  readonly onRetry?: () => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AssistantEditorModalSurface: ValdiComponentConstructor<AssistantEditorModalProps>;

export type ValdiMemoryRowItem = {
  readonly id: string;
  readonly kindBadge: string;
  readonly title: string;
  readonly subtitle: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
};

export type ValdiMemorySourceItem = {
  readonly id: string;
  readonly text: string;
  readonly metaText: string;
};

export type AssistantMemoryModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly privacyHint: string;
  readonly closeLabel: string;
  readonly mode: "facts" | "documents";
  readonly factsTabLabel: string;
  readonly documentsTabLabel: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel?: string;
  readonly searchQuery: string;
  readonly kindLabel: string;
  readonly kindValue: string;
  readonly kindOptions: readonly SelectMenuOption[];
  readonly refreshLabel: string;
  readonly refreshing?: boolean;
  readonly offlineHint?: string;
  readonly noticeText?: string;
  readonly newerText?: string;
  readonly errorText?: string;
  readonly retryLabel?: string;
  readonly countText?: string;
  readonly loading?: boolean;
  readonly emptyText: string;
  readonly rows: readonly ValdiMemoryRowItem[];
  readonly loadMoreLabel?: string;
  readonly hasMore?: boolean;
  readonly detailOpen?: boolean;
  readonly backLabel: string;
  readonly detailHeading?: string;
  readonly detailValue?: string;
  readonly detailMeta?: string;
  readonly originalActionLabel?: string;
  readonly sourcesActionLabel?: string;
  readonly correctActionLabel?: string;
  readonly forgetActionLabel?: string;
  readonly writable?: boolean;
  readonly saving?: boolean;
  readonly draftValue?: string;
  readonly missingDraftError?: string;
  readonly latestCompareTitle?: string;
  readonly latestCompareValue?: string;
  readonly latestCompareHint?: string;
  readonly adoptLatestLabel?: string;
  readonly saveCorrectionLabel?: string;
  readonly saveCorrectionDisabled?: boolean;
  readonly readLatestLabel?: string;
  readonly cancelEditLabel?: string;
  readonly confirmForgetPrompt?: string;
  readonly confirmForgetLabel?: string;
  readonly documentHeading?: string;
  readonly documentMeta?: string;
  readonly documentContent?: string;
  readonly documentMoreLabel?: string;
  readonly sourcesHeading?: string;
  readonly sourcesHint?: string;
  readonly sources?: readonly ValdiMemorySourceItem[];
  readonly onModeChange: (mode: "facts" | "documents") => void;
  readonly onSearchChange: (value: string) => void;
  readonly onSubmitSearch: () => void;
  readonly onKindChange: (value: string) => void;
  readonly onRefresh: () => void;
  readonly onSelectRow: (id: string) => void;
  readonly onLoadMore?: () => void;
  readonly onBackToList: () => void;
  readonly onReadOriginal?: () => void;
  readonly onReadSources?: () => void;
  readonly onStartCorrect?: () => void;
  readonly onStartForget?: () => void;
  readonly onChangeDraft?: (value: string) => void;
  readonly onAdoptLatest?: () => void;
  readonly onSaveCorrection?: () => void;
  readonly onReadLatest?: () => void;
  readonly onCancelDraft?: () => void;
  readonly onConfirmForget?: () => void;
  readonly onCancelForget?: () => void;
  readonly onLoadMoreDocument?: () => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const AssistantMemoryModalSurface: ValdiComponentConstructor<AssistantMemoryModalProps>;

export type TeamStartModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly closeLabel: string;
  readonly inputLabel: string;
  readonly inputValue: string;
  readonly inputPlaceholder?: string;
  readonly errorText?: string;
  readonly cancelLabel: string;
  readonly submitLabel: string;
  readonly submitDisabled?: boolean;
  readonly busy?: boolean;
  readonly onChangeInput: (value: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const TeamStartModalSurface: ValdiComponentConstructor<TeamStartModalProps>;

export type ValdiTeamAgentRowItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly contactsActionLabel?: string;
  readonly removeLabel: string;
  readonly busy?: boolean;
};

export type ValdiTeamCandidateRowItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly addLabel: string;
  readonly busy?: boolean;
};

export type TeamSettingsModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly doneLabel: string;
  readonly inviteTitle: string;
  readonly inviteDescription: string;
  readonly inviteCreateLabel: string;
  readonly inviteCreating?: boolean;
  readonly invitationUrl?: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly copied?: boolean;
  readonly agentsTitle: string;
  readonly agentsDescription: string;
  readonly agents: readonly ValdiTeamAgentRowItem[];
  readonly candidates: readonly ValdiTeamCandidateRowItem[];
  readonly emptyAgentsText?: string;
  readonly createTeamAssistantLabel?: string;
  readonly phonebook?: ValdiPhonebookSection;
  readonly openContactTitle: string;
  readonly openContactDescription: string;
  readonly openContactValue: boolean;
  readonly openContactDisabled?: boolean;
  readonly onCreateInvite: () => void;
  readonly onCopyInvite: () => void;
  readonly onToggleAgentContacts: (actorId: string) => void;
  readonly onRemoveAgent: (actorId: string) => void;
  readonly onAddAgent: (actorId: string) => void;
  readonly onCreateTeamAssistant?: () => void;
  readonly onTogglePhonebookMember?: (actorId: string, next: boolean) => void;
  readonly onChangeOpenContact: (next: boolean) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const TeamSettingsModalSurface: ValdiComponentConstructor<TeamSettingsModalProps>;

export type ValdiGroupOptionItem = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
};

export type ValdiGroupCandidateItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly kindLabel: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
};

export type CreateGroupModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly nameLabel: string;
  readonly nameValue: string;
  readonly namePlaceholder?: string;
  readonly options: readonly ValdiGroupOptionItem[];
  readonly selectedTitle?: string;
  readonly selectedMembers: readonly ValdiGroupCandidateItem[];
  readonly removeLabel: string;
  readonly searchLabel: string;
  readonly searchQuery: string;
  readonly clearSearchLabel?: string;
  readonly candidatesTitle: string;
  readonly candidatesLoading?: boolean;
  readonly candidatesFailed?: boolean;
  readonly candidatesEmptyText: string;
  readonly retryLabel: string;
  readonly candidates: readonly ValdiGroupCandidateItem[];
  readonly cancelLabel: string;
  readonly createLabel: string;
  readonly createDisabled?: boolean;
  readonly busy?: boolean;
  readonly onChangeName: (value: string) => void;
  readonly onToggleOption: (id: string, next: boolean) => void;
  readonly onChangeSearch: (value: string) => void;
  readonly onToggleCandidate: (actorId: string, next: boolean) => void;
  readonly onRetryCandidates: () => void;
  readonly onCancel: () => void;
  readonly onCreate: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const CreateGroupModalSurface: ValdiComponentConstructor<CreateGroupModalProps>;

export type ValdiDeskConversationItem = {
  readonly actorId: string;
  readonly displayName: string;
  readonly isBot?: boolean;
  readonly avatarUrl?: string;
  readonly selected?: boolean;
};

export type ValdiDeskTaskItem = {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
};

export type ValdiDeskMessageItem = {
  readonly id: string;
  readonly authorName: string;
  readonly isAssistant: boolean;
  readonly timeText: string;
  readonly text: string;
};

export type ValdiDeskOperationItem = {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly timeText: string;
  readonly behalfText: string;
};

export type CrewDeskModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly closeLabel: string;
  readonly environmentLabel?: string;
  readonly environmentValue?: string;
  readonly modelLabel?: string;
  readonly modelValue?: string;
  readonly contactsLabel?: string;
  readonly contactsValue?: string;
  readonly loading?: boolean;
  readonly statusMessage?: string;
  readonly isError?: boolean;
  readonly retryLabel?: string;
  readonly conversationsTitle: string;
  readonly conversations: readonly ValdiDeskConversationItem[];
  readonly operationsNavLabel?: string;
  readonly auditing?: boolean;
  readonly tasksTitle: string;
  readonly noTasksText: string;
  readonly tasks: readonly ValdiDeskTaskItem[];
  readonly operationsAbout?: string;
  readonly noOperationsText?: string;
  readonly operations?: readonly ValdiDeskOperationItem[];
  readonly messages: readonly ValdiDeskMessageItem[];
  readonly onSelectConversation: (actorId: string) => void;
  readonly onSelectOperations?: () => void;
  readonly onRetry?: () => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const CrewDeskModalSurface: ValdiComponentConstructor<CrewDeskModalProps>;

export type ModelServiceConnectionItem = {
  readonly id: string;
  readonly name: string;
  readonly scopeLabel: string;
  readonly owned: boolean;
  readonly selected?: boolean;
};

export type ModelServiceModelItem = {
  readonly id: string;
  readonly name: string;
  readonly statusLabel: string;
};

export type ModelServicesSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly hideHeader?: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly addLabel: string;
  readonly addDisabled?: boolean;
  readonly managePlatformLabel?: string;
  readonly showManagePlatform?: boolean;
  readonly loading?: boolean;
  readonly loadingText: string;
  readonly tryAgainLabel: string;
  readonly errorMessage?: string;
  readonly statusMessage?: string;
  readonly busy?: boolean;
  readonly savingText: string;
  readonly searchQuery: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel?: string;
  readonly myModelsTitle: string;
  readonly noPersonalConnectionsText: string;
  readonly platformModelsTitle: string;
  readonly personalConnections: readonly ModelServiceConnectionItem[];
  readonly platformConnections: readonly ModelServiceConnectionItem[];
  readonly adding: boolean;
  readonly addTitle: string;
  readonly subscriptionAvailable?: boolean;
  readonly connectionMethodLabel: string;
  readonly connectionType: "api-key" | "subscription";
  readonly connectionTypeOptions: readonly SelectMenuOption[];
  readonly subscriptionTitle: string;
  readonly subscriptionDescription: string;
  readonly subscriptionLoginCode?: string;
  readonly subscriptionLoginHint?: string;
  readonly signInAndConnectLabel: string;
  readonly nameLabel: string;
  readonly namePlaceholder: string;
  readonly nameValue: string;
  readonly urlRegisterMode?: boolean;
  readonly baseUrlLabel?: string;
  readonly baseUrlPlaceholder?: string;
  readonly baseUrlValue?: string;
  readonly recognizedVendorText?: string;
  readonly protocolLabel?: string;
  readonly protocolValue?: string;
  readonly protocolOptions?: readonly SelectMenuOption[];
  readonly discoverLabel?: string;
  readonly discovering?: boolean;
  readonly discoverHint?: string;
  readonly modelIdLabel?: string;
  readonly modelIdPlaceholder?: string;
  readonly modelIdValue?: string;
  readonly contextWindowLabel?: string;
  readonly contextWindowPlaceholder?: string;
  readonly contextWindowValue?: string;
  readonly serviceLabel: string;
  readonly serviceValue: string;
  readonly serviceOptions: readonly SelectMenuOption[];
  readonly modelLabel: string;
  readonly modelValue: string;
  readonly modelOptions: readonly SelectMenuOption[];
  readonly apiKeyLabel: string;
  readonly apiKeyBaseUrl?: string;
  readonly apiKeyValue: string;
  readonly availableToLabel: string;
  readonly availableToHint: string;
  readonly onlyMeLabel: string;
  readonly saveLabel: string;
  readonly saveDisabled?: boolean;
  readonly cancelLabel: string;
  readonly hasSelectedConnection: boolean;
  readonly selectedConnectionName?: string;
  readonly selectedConnectionStatus?: string;
  readonly selectedConnectionOwned?: boolean;
  readonly selectedConnectionSubscription?: boolean;
  readonly selectedConnectionScopeText?: string;
  readonly scopeOpen?: boolean;
  readonly scopeDraft?: "personal" | "team";
  readonly scopeOptions?: readonly SelectMenuOption[];
  readonly scopeConsent?: boolean;
  readonly scopeTeamWarning?: string;
  readonly scopeAllowOthersLabel?: string;
  readonly scopeSaveDisabled?: boolean;
  readonly changeLabel: string;
  readonly modelsTitle: string;
  readonly selectedModels: readonly ModelServiceModelItem[];
  readonly advancedTitle: string;
  readonly endpointLabel: string;
  readonly endpointValue?: string;
  readonly disableLabel: string;
  readonly disableDescription?: string;
  readonly disableActionLabel: string;
  readonly emptyDirectoryText: string;
  readonly usageTitle: string;
  readonly usedThisMonthLabel: string;
  readonly usedThisMonthValue: string;
  readonly heldTokensLabel: string;
  readonly heldTokensValue?: string;
  readonly usageLimitLabel: string;
  readonly usageLimitDescription: string;
  readonly usageLimitValue: string;
  readonly canEditLimit?: boolean;
  readonly limitOpen?: boolean;
  readonly limitDraft?: string;
  readonly limitMaxLabel?: string;
  readonly limitSaveLabel?: string;
  readonly limitSaveDisabled?: boolean;
  readonly onSearchChange: (query: string) => void;
  readonly onStartAdd: () => void;
  readonly onCancelAdd: () => void;
  readonly onManagePlatform?: () => void;
  readonly onRefresh: () => void;
  readonly onSelectConnection: (id: string) => void;
  readonly onConnectionTypeChange: (value: "api-key" | "subscription") => void;
  readonly onStartSubscription?: () => void;
  readonly onNameChange: (value: string) => void;
  readonly onBaseUrlChange?: (value: string) => void;
  readonly onProtocolChange?: (value: string) => void;
  readonly onDiscoverModels?: () => void;
  readonly onModelIdChange?: (value: string) => void;
  readonly onContextWindowChange?: (value: string) => void;
  readonly onBaseUrlChange?: (value: string) => void;
  readonly onProtocolChange?: (value: string) => void;
  readonly onDiscoverModels?: () => void;
  readonly onModelIdChange?: (value: string) => void;
  readonly onContextWindowChange?: (value: string) => void;
  readonly onServiceChange: (value: string) => void;
  readonly onModelChange: (value: string) => void;
  readonly onApiKeyChange: (value: string) => void;
  readonly onSaveConnection: () => void;
  readonly onToggleScope: () => void;
  readonly onScopeDraftChange: (value: "personal" | "team") => void;
  readonly onScopeConsentChange: (checked: boolean) => void;
  readonly onSaveScope: () => void;
  readonly onDisableConnection: () => void;
  readonly onToggleLimit: () => void;
  readonly onLimitDraftChange: (value: string) => void;
  readonly onSaveLimit: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const ModelServicesSurface: ValdiComponentConstructor<ModelServicesSurfaceProps>;

export type WorkbenchSidebarEntryItem = {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly active?: boolean;
  readonly badge?: string;
  readonly badgeTone?: "accent" | "neutral";
  readonly subtitle?: string;
};

export type WorkbenchSidebarSettingsGroup = {
  readonly id: string;
  readonly title?: string;
  readonly items: readonly WorkbenchSidebarEntryItem[];
};

export type WorkbenchSidebarTaskRowItem = {
  readonly kind: "thread";
  readonly key: string;
  readonly domId: string;
  readonly conversationKey: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly badgeSlot?: {
    readonly name: string;
    readonly placement: "leading" | "trailing" | "metadata" | "title";
  };
  readonly leadingEmoji?: string;
  readonly leadingIcon?: IconName;
  readonly leadingColor?: string;
  readonly depth: number;
  readonly indicator: "goal" | "running" | "attention" | "unread" | "none";
  readonly stateLabel?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
  readonly pinned?: boolean;
  readonly privateScope?: boolean;
  readonly hasSchedule?: boolean;
  readonly hasActions?: boolean;
  readonly forking?: boolean;
};

export type WorkbenchSidebarDraftRowItem = {
  readonly kind: "draft";
  readonly key: string;
  readonly domId: string;
  readonly draftKey: string;
  readonly title: string;
  readonly active: boolean;
};

export type WorkbenchSidebarSubheadingItem = {
  readonly kind: "subheading";
  readonly key: string;
  readonly label: string;
};

export type WorkbenchSidebarChildOverflowItem = {
  readonly kind: "child-overflow";
  readonly key: string;
  readonly parentIdentity: string;
  readonly label: string;
  readonly expanded: boolean;
};

export type WorkbenchSidebarPaginationItem = {
  readonly kind: "pagination";
  readonly key: string;
  readonly sectionId: string;
  readonly projectKey?: string;
  readonly showMoreLabel?: string;
  readonly showLessLabel?: string;
};

export type WorkbenchSidebarListItem =
  | WorkbenchSidebarTaskRowItem
  | WorkbenchSidebarDraftRowItem
  | WorkbenchSidebarSubheadingItem
  | WorkbenchSidebarChildOverflowItem
  | WorkbenchSidebarPaginationItem;

export type WorkbenchSidebarSectionItem = {
  readonly key: string;
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly avatarSlot?: string;
  readonly flat: boolean;
  readonly collapsed: boolean;
  readonly runningCount?: number;
  readonly attentionCount?: number;
  readonly unreadCount?: number;
  readonly items: readonly WorkbenchSidebarListItem[];
};

export type WorkbenchSidebarCatalogFeedback = {
  readonly key: string;
  readonly message: string;
  readonly retryLabel?: string;
  readonly hostId?: string;
  readonly isDiscovery?: boolean;
};

export type WorkbenchSidebarMenuActionItem = {
  readonly id: string;
  readonly title: string;
  readonly icon?: IconName;
  readonly section: "identity" | "organize" | "lifecycle";
  readonly destructive?: boolean;
  readonly disabled?: boolean;
};

export type WorkbenchSidebarFilterModeOption = {
  readonly id: string;
  readonly label: string;
};

export type WorkbenchSidebarServerOption = {
  readonly id: string;
  readonly label: string;
};

export type WorkbenchSidebarUsageModel = {
  readonly open: boolean;
  readonly title: string;
  readonly summary: string;
  readonly warning?: boolean;
  readonly offline?: boolean;
  readonly machineLabel?: string;
  readonly machines?: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly selectedMachineId?: string;
  readonly providerLabel: string;
  readonly providers: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly selectedProviderId: string;
  readonly planText?: string;
  readonly accountText?: string;
  readonly refreshLabel: string;
  readonly refreshDisabled?: boolean;
  readonly statusMessage?: string;
  readonly windows: readonly TokenUsageWindowItem[];
  readonly conversationHeading?: string;
  readonly conversationProvider?: string;
  readonly contextLabel?: string;
  readonly contextDetail?: string;
  readonly contextProgress?: number;
  readonly conversationFallback?: string;
  readonly metrics: readonly TokenUsageMetricItem[];
  readonly observedAtText?: string;
  readonly viewAllLabel?: string;
  readonly onToggleOpen: () => void;
  readonly onSelectMachine?: (id: string) => void;
  readonly onSelectProvider: (id: string) => void;
  readonly onRefresh: () => void;
  readonly onViewAll?: () => void;
};

export type WorkbenchSidebarAccountSignInOption = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
};

export type WorkbenchSidebarAccountModel = {
  readonly anonymous: boolean;
  readonly label: string;
  readonly planLabel?: string;
  readonly avatarUrl?: string;
  readonly avatarInitial?: string;
  readonly usageText?: string;
  readonly directOpenOnTap?: boolean;
  readonly signInPending?: boolean;
  readonly signInError?: string;
  readonly signInOptions?: readonly WorkbenchSidebarAccountSignInOption[];
  readonly accountActionLabel: string;
  readonly settingsActionLabel: string;
  readonly signOutActionLabel?: string;
  readonly signingOut?: boolean;
  readonly onOpenAccount: () => void;
  readonly onSelectSignInOption?: (id: string) => void;
  readonly onSignOut?: () => void;
};

export type WorkbenchSidebarDockModel = {
  readonly label: string;
  readonly items: readonly SidebarDockTabItem[];
  readonly activeId: string | null;
  readonly settingsLabel: string;
  readonly settingsActive?: boolean;
  readonly updateNoticeTitle?: string;
  readonly updateAvailable?: boolean;
  readonly account?: WorkbenchSidebarAccountModel | null;
  readonly onSelectItem: (id: string) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenUpdates?: () => void;
};

export type WorkbenchSidebarProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly mobileDrawer?: boolean;
  readonly destinationMode?: "context" | "applications" | "settings" | "empty";
  readonly applicationsTitle?: string;
  readonly applicationsReturnLabel?: string;
  readonly returnToChatLabel?: string;
  readonly dismissOverlaysToken?: number;
  readonly onOverlayOpenChange?: (open: boolean) => void;
  readonly applicationsEmptyText?: string;
  readonly applicationItems?: readonly WorkbenchSidebarEntryItem[];
  readonly onSelectApplication?: (id: string) => void;
  readonly settingsTitle?: string;
  readonly settingsGroups?: readonly WorkbenchSidebarSettingsGroup[];
  readonly onSelectSetting?: (id: string) => void;
  readonly onReturnToContext?: () => void;

  readonly showNewTask?: boolean;
  readonly newTaskTitle: string;
  readonly newTaskShortcut?: string;
  readonly topEntries: readonly WorkbenchSidebarEntryItem[];
  readonly onNewTask: () => void;
  readonly onSelectEntry: (id: string) => void;

  readonly tasksHeading: string;
  readonly busyCatalog?: boolean;
  readonly showInlineSearch?: boolean;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel: string;
  readonly searchQuery: string;
  readonly onSearchChange: (query: string) => void;

  readonly filtersLabel: string;
  readonly activeFilterChip?: string;
  readonly filterActive?: boolean;
  readonly scopeLabel: string;
  readonly recentScopeLabel: string;
  readonly privateScopeLabel: string;
  readonly accessScope: "recent" | "private";
  readonly onChangeAccessScope: (scope: "recent" | "private") => void;
  readonly groupingModeHeading?: string;
  readonly groupingModes?: readonly WorkbenchSidebarFilterModeOption[];
  readonly activeGroupingMode?: string | null;
  readonly onSelectGroupingMode?: (id: string) => void;
  readonly participationFilterLabel?: string;
  readonly participationFilterEnabled?: boolean;
  readonly onToggleParticipationFilter?: () => void;
  readonly serverFilterHeading: string;
  readonly serverOptions: readonly WorkbenchSidebarServerOption[];
  readonly selectedServerId: string;
  readonly onSelectServerFilter: (serverId: string) => void;
  readonly onClearActiveFilter?: () => void;

  readonly groupingNotice?: string;
  readonly sections: readonly WorkbenchSidebarSectionItem[];
  readonly emptyText?: string;
  readonly catalogFeedbacks: readonly WorkbenchSidebarCatalogFeedback[];

  readonly activeMenuRowKey?: string | null;
  readonly activeMenuRowTitle?: string;
  readonly activeMenuActions?: readonly WorkbenchSidebarMenuActionItem[];
  readonly cancelLabel: string;
  readonly onOpenRowMenu: (rowKey: string) => void;
  readonly onDismissRowMenu: () => void;
  readonly onInvokeRowAction: (actionId: string) => void;

  readonly onToggleSection: (sectionKey: string) => void;
  readonly onSelectThread: (hostId: string, threadId: string) => void;
  readonly onSelectDraft: (draftKey: string) => void;
  readonly onToggleSubtree: (parentIdentity: string) => void;
  readonly onShowMore: (sectionId: string, projectKey?: string) => void;
  readonly onShowLess: (sectionId: string, projectKey?: string) => void;
  readonly recentHistoryMoreLabel?: string;
  readonly recentHistoryLessLabel?: string;
  readonly onRetryCatalog: (hostId?: string, isDiscovery?: boolean) => void;

  readonly usage?: WorkbenchSidebarUsageModel | null;
  readonly dock?: WorkbenchSidebarDockModel | null;
  readonly onHaptic?: (style: string) => void;
};

export declare const WorkbenchSidebarSurface: ValdiComponentConstructor<WorkbenchSidebarProps>;

export type RenameThreadModalProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly fieldLabel: string;
  readonly placeholder?: string;
  readonly clearLabel?: string;
  readonly value: string;
  readonly cancelLabel: string;
  readonly saveLabel: string;
  readonly saving?: boolean;
  readonly onChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: () => void;
};

export declare const RenameThreadModalSurface: ValdiComponentConstructor<RenameThreadModalProps>;

export type ConversationSearchResultItem = {
  readonly key: string;
  readonly index: number;
  readonly selectableIndex: number;
  readonly title: string;
  readonly snippet?: string;
  readonly serverLabel: string;
  readonly icon?: IconName;
  readonly iconColor?: string;
  readonly selected: boolean;
  readonly disabled?: boolean;
};

export type ConversationSearchSourceRowItem = {
  readonly key: string;
  readonly text: string;
  readonly actionLabel?: string;
};

export type ConversationSearchSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly placeholder: string;
  readonly clearLabel: string;
  readonly closeLabel: string;
  readonly query: string;
  readonly sectionHeading: string;
  readonly scopeLabel: string;
  readonly statusText: string;
  readonly busy?: boolean;
  readonly items: readonly ConversationSearchResultItem[];
  readonly sourceRows?: readonly ConversationSearchSourceRowItem[];
  readonly onQueryChange: (value: string) => void;
  readonly onHoverItem: (selectableIndex: number) => void;
  readonly onSelectItem: (index: number) => void;
  readonly onSubmitSelected: () => void;
  readonly onSourceAction?: (sourceKey: string) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const ConversationSearchSurface: ValdiComponentConstructor<ConversationSearchSurfaceProps>;

export type MachineListRowItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly statusTone: "active" | "inactive" | "warning" | "danger";
  readonly icon: IconName;
  readonly showUpdate?: boolean;
  readonly updating?: boolean;
};

export type PendingPersonalMachineRowItem = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly revoking?: boolean;
};

export type PersonalMachinesSectionModel = {
  readonly title: string;
  readonly description: string;
  readonly addLabel: string;
  readonly revokeLabel: string;
  readonly noEntranceMessage?: string;
  readonly onAdd: () => void;
  readonly onRevoke: (id: string) => void;
};

export type MachinesSettingsProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly connectServerLabel: string;
  readonly cloudGroupTitle: string;
  readonly emptyTitle: string;
  readonly openLabel: string;
  readonly updateLabel: string;
  readonly busy?: boolean;
  readonly localMachines: readonly MachineListRowItem[];
  readonly cloudMachines: readonly MachineListRowItem[];
  readonly pendingMachines: readonly PendingPersonalMachineRowItem[];
  readonly personalSection?: PersonalMachinesSectionModel | null;
  readonly onConnectServer: () => void;
  readonly onOpenMachine: (machineId: string) => void;
  readonly onUpdateMachine?: (machineId: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export type ModelPickerMachineTab = {
  readonly id: string;
  readonly label: string;
  readonly badgeLabel: string;
  readonly icon: IconName;
  readonly activeTarget?: boolean;
};

export type ModelPickerAgentTab = {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly currentConversation?: boolean;
  readonly unready?: boolean;
};

export type ModelPickerFamilyItem = {
  readonly id: string;
  readonly label: string;
  readonly backupLabel?: string;
  readonly selected?: boolean;
  readonly disabled?: boolean;
};

export type ModelPickerEffortOption = {
  readonly id: string;
  readonly label: string;
};

export type ModelPickerSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly presentation?: "popover" | "sheet";
  readonly layer: "models" | "effort";
  readonly reasoningLabel: string;
  readonly activeEffortId?: string | null;
  readonly activeEffortDisplayLabel?: string;
  readonly effortOptions: readonly ModelPickerEffortOption[];
  readonly currentModelLabel: string;
  readonly changeModelAriaLabel: string;
  readonly fastModeAvailable?: boolean;
  readonly fastModeActive?: boolean;
  readonly fastModeLabel?: string;
  readonly canResetEffort?: boolean;
  readonly effortAtDefault?: boolean;
  readonly resetEffortLabel?: string;
  readonly effortDisabled?: boolean;
  readonly machineSectionLabel?: string;
  readonly machineTabs: readonly ModelPickerMachineTab[];
  readonly selectedMachineId?: string;
  readonly agentSectionLabel: string;
  readonly agentTabs: readonly ModelPickerAgentTab[];
  readonly selectedAgentId?: string;
  readonly crossMachineNotice?: string;
  readonly handoffNotice?: string;
  readonly readiness?: AgentReadinessProps;
  readonly searchLabel: string;
  readonly clearSearchLabel?: string;
  readonly query: string;
  readonly modelsHeading: string;
  readonly families: readonly ModelPickerFamilyItem[];
  readonly loading?: boolean;
  readonly loadingLabel?: string;
  readonly emptySearchText?: string;
  readonly emptyCatalogTitle?: string;
  readonly emptyCatalogHint?: string;
  readonly statusMessage?: string;
  readonly statusError?: boolean;
  readonly retryLabel?: string;
  readonly manageAgentsLabel?: string;
  readonly configureLabel?: string;
  readonly busy?: boolean;
  readonly onSwitchToModels: () => void;
  readonly onSelectEffort: (effortId: string) => void;
  readonly onToggleFastMode?: () => void;
  readonly onResetEffort?: () => void;
  readonly onSelectMachine: (machineId: string) => void;
  readonly onSelectAgent: (agentId: string) => void;
  readonly onQueryChange: (query: string) => void;
  readonly onSelectFamily: (familyId: string) => void;
  readonly onRetry?: () => void;
  readonly onManageAgents?: () => void;
  readonly onConfigure?: () => void;
  readonly onHaptic?: (style: string) => void;
};

export type SidebarValdiThreadRow = {
  readonly key: string;
  readonly hostId: string;
  readonly threadId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly dateHeading?: string;
  readonly selected?: boolean;
  readonly unread?: boolean;
  readonly statusTone?: "running" | "attention" | "error" | "idle";
  readonly pinned?: boolean;
  readonly scheduled?: boolean;
  readonly isDraft?: boolean;
  readonly depth?: number;
  readonly disabled?: boolean;
  readonly hasActions?: boolean;
};

export type SidebarValdiSection = {
  readonly id: string;
  readonly title: string;
  readonly icon?: IconName;
  readonly collapsed?: boolean;
  readonly flat?: boolean;
  readonly badgeCount?: number;
  readonly rows: readonly SidebarValdiThreadRow[];
  readonly hasMore?: boolean;
  readonly canShowLess?: boolean;
};

export type SidebarThreadsSurfaceProps = {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly headerTitle: string;
  readonly searchPlaceholder: string;
  readonly clearSearchLabel: string;
  readonly query: string;
  readonly showSearch?: boolean;
  readonly scopeValue: "recent" | "private";
  readonly recentScopeLabel: string;
  readonly privateScopeLabel: string;
  readonly filterActive?: boolean;
  readonly filterLabel?: string;
  readonly emptyTitle: string;
  readonly showMoreLabel: string;
  readonly showLessLabel: string;
  readonly moreActionsLabel: string;
  readonly busy?: boolean;
  readonly noticeText?: string;
  readonly errorBanners?: readonly { readonly id: string; readonly message: string; readonly retryLabel?: string }[];
  readonly sections: readonly SidebarValdiSection[];
  readonly onQueryChange: (query: string) => void;
  readonly onScopeChange: (scope: "recent" | "private") => void;
  readonly onOpenFilterMenu?: () => void;
  readonly onToggleSection: (sectionId: string) => void;
  readonly onSelectRow: (key: string) => void;
  readonly onOpenRowActions?: (key: string) => void;
  readonly onShowMore?: (sectionId: string) => void;
  readonly onShowLess?: (sectionId: string) => void;
  readonly onRetryCatalog?: (id: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export declare const MachinesSettingsSurface: ValdiComponentConstructor<MachinesSettingsProps>;
export declare const ModelPickerSurface: ValdiComponentConstructor<ModelPickerSurfaceProps>;
export declare const SidebarThreadsSurface: ValdiComponentConstructor<SidebarThreadsSurfaceProps>;

export type ChatValdiCodeTokenRole =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "function"
  | "property"
  | "operator"
  | "diff-add"
  | "diff-del"
  | "diff-meta";

export interface ChatValdiCodeToken {
  readonly text: string;
  readonly role: ChatValdiCodeTokenRole;
}

export interface ChatValdiRichSpan {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly strikethrough?: boolean;
  readonly code?: boolean;
  readonly linkHref?: string;
  readonly referencePath?: string;
  readonly referenceKind?: "variable" | "workspace-file";
  readonly mentionActorId?: string;
  readonly mentionSelf?: boolean;
  readonly colorSwatch?: string;
}

export interface ChatValdiListItem {
  readonly key: string;
  readonly checked: boolean | null;
  readonly blocks: readonly ChatValdiDocBlock[];
}

export type ChatValdiDocBlock =
  | {
      readonly kind: "paragraph";
      readonly key: string;
      readonly spans: readonly ChatValdiRichSpan[];
    }
  | {
      readonly kind: "heading";
      readonly key: string;
      readonly depth: 1 | 2 | 3 | 4 | 5 | 6;
      readonly spans: readonly ChatValdiRichSpan[];
    }
  | {
      readonly kind: "code-fence";
      readonly key: string;
      readonly language: string | null;
      readonly code: string;
      readonly tokens: readonly ChatValdiCodeToken[];
    }
  | {
      readonly kind: "blockquote";
      readonly key: string;
      readonly blocks: readonly ChatValdiDocBlock[];
    }
  | {
      readonly kind: "list";
      readonly key: string;
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly ChatValdiListItem[];
    }
  | {
      readonly kind: "table";
      readonly key: string;
      readonly align: readonly ("left" | "center" | "right" | null)[];
      readonly header: readonly (readonly ChatValdiRichSpan[])[];
      readonly rows: readonly (readonly (readonly ChatValdiRichSpan[])[])[];
      readonly markdownSource: string;
    }
  | {
      readonly kind: "image";
      readonly key: string;
      readonly src: string;
      readonly alt: string;
      readonly title: string | null;
    }
  | {
      readonly kind: "divider";
      readonly key: string;
    }
  | {
      readonly kind: "embed";
      readonly key: string;
      readonly embedKind: "math" | "mermaid" | "directive";
      readonly slotName: string;
      readonly rawSource: string;
      readonly label?: string;
    };

export interface ChatValdiReplyQuote {
  readonly author: string;
  readonly preview: string;
}

export interface ChatValdiMediaItem {
  readonly id: string;
  readonly src: string | null;
  readonly alt: string;
  readonly loading?: boolean;
}

export interface ChatValdiAttachmentChip {
  readonly id: string;
  readonly kind: "file" | "context" | "comment" | "mcp";
  readonly label: string;
  readonly detail?: string;
  readonly target?: string | null;
}

export type ChatCodeBlockViewProps = {
  readonly blockKey: string;
  readonly language: string | null;
  readonly code: string;
  readonly tokens: readonly ChatValdiCodeToken[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly streaming?: boolean;
  readonly copied?: boolean;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly onCopy?: (text: string, key: string) => void;
};

export type ChatQuoteCardViewProps = {
  readonly author?: string;
  readonly preview?: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly onPress?: () => void;
};

export type ChatMediaGridViewProps = {
  readonly items: readonly ChatValdiMediaItem[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly onOpenMedia?: (id: string) => void;
};

export type ChatAttachmentChipsViewProps = {
  readonly items: readonly ChatValdiAttachmentChip[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly onOpenAttachment?: (id: string, target?: string | null) => void;
};

export type ChatDocumentViewProps = {
  readonly blocks: readonly ChatValdiDocBlock[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly streaming?: boolean;
  readonly baseFontSize?: number;
  readonly copiedKey?: string | null;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly hasWebEmbedSlots?: boolean;
  readonly onOpenLink?: (href: string) => void;
  readonly onOpenReference?: (path: string) => void;
  readonly onPressMention?: (actorId: string) => void;
  readonly onCopyText?: (text: string, key: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
};

export type ChatValdiMessageAppearance =
  | "user-bubble"
  | "assistant-stream"
  | "im-incoming"
  | "im-outgoing";

export interface ChatValdiForwardedRecord {
  readonly id: string;
  readonly title: string;
  readonly summaryLines: readonly string[];
  readonly countLabel?: string;
}

export interface ChatValdiMessageMenuAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly destructive?: boolean;
}

export interface ChatValdiStatusBadge {
  readonly label: string;
  readonly tone: "neutral" | "accent" | "warning" | "danger";
}

export interface ChatMessageSurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly streaming?: boolean;
  readonly appearance: ChatValdiMessageAppearance;
  readonly timeDividerText?: string;
  readonly senderName?: string;
  readonly senderInitial?: string;
  readonly senderAvatarUrl?: string;
  readonly senderIsBot?: boolean;
  readonly showOutgoingAvatar?: boolean;
  readonly senderBadge?: string;
  readonly scheduledBadge?: string;
  readonly slashCommandName?: string;
  readonly replyQuote?: ChatValdiReplyQuote;
  readonly forwardedRecord?: ChatValdiForwardedRecord;
  readonly blocks: readonly ChatValdiDocBlock[];
  readonly collapsible?: {
    readonly collapsed: boolean;
    readonly toggleLabel: string;
  };
  readonly mediaItems?: readonly ChatValdiMediaItem[];
  readonly attachments?: readonly ChatValdiAttachmentChip[];
  readonly statusBadge?: ChatValdiStatusBadge;
  readonly statusBadges?: readonly ChatValdiStatusBadge[];
  readonly timestampText?: string;
  readonly copyText?: string;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly forkLabel?: string;
  readonly retryLabel?: string;
  readonly menuTriggerLabel?: string;
  readonly menuOpen?: boolean;
  readonly menuActions?: readonly ChatValdiMessageMenuAction[];
  readonly hasWebEmbedSlots?: boolean;
  readonly hasActionsSlot?: boolean;
  readonly onToggleCollapse?: () => void;
  readonly onCopy?: (text: string) => void;
  readonly onFork?: () => void;
  readonly onRetry?: () => void;
  readonly onToggleMenu?: (open: boolean) => void;
  readonly onSelectMenuAction?: (actionId: string) => void;
  readonly onOpenLink?: (href: string) => void;
  readonly onOpenReference?: (path: string) => void;
  readonly onPressMention?: (actorId: string) => void;
  readonly onOpenMedia?: (id: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onOpenAttachment?: (id: string, target?: string | null) => void;
  readonly onOpenForwardedRecord?: (id: string) => void;
  readonly onPressReplyQuote?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export type ChatValdiToolIcon =
  | "none"
  | "terminal"
  | "patch"
  | "wrench"
  | "search"
  | "read"
  | "files"
  | "stop"
  | "agent"
  | "image"
  | "browser"
  | "computer"
  | "thinking";

export interface ChatValdiActivityPatchFile {
  readonly key: string;
  readonly verb: string;
  readonly pathLabel: string;
  readonly targetPath: string;
  readonly additions: number;
  readonly deletions: number;
  readonly diffTokens?: readonly ChatValdiCodeToken[];
}

export interface ChatValdiSubagentMember {
  readonly key: string;
  readonly threadId: string | null;
  readonly displayName: string;
  readonly status: "waiting" | "working" | "done" | "failed" | "unknown";
}

export interface ChatValdiActivityToolImageItem {
  readonly id: string;
  readonly src: string | null;
  readonly alt: string;
}

export type ChatValdiActivityRow =
  | {
      readonly kind: "command";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly command: string;
      readonly cwd: string | null;
      readonly exitCode: number | null;
      readonly startedAtMs?: number | null;
      readonly turnInProgress?: boolean;
      readonly durationLabel: string | null;
      readonly outputPreview: string | null;
      readonly rawOutput?: string | null;
      readonly outputTokens?: readonly ChatValdiCodeToken[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "patch";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly files: readonly ChatValdiActivityPatchFile[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
    }
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly icon: ChatValdiToolIcon;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly summary: string;
      readonly detail: string | null;
      readonly durationLabel: string | null;
      readonly inputPreview: string | null;
      readonly outputPreview: string | null;
      readonly errorText: string | null;
      readonly imageItems?: readonly ChatValdiActivityToolImageItem[];
      readonly reviewBadge?: string | null;
      readonly reviewWarning?: boolean;
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "subagent";
      readonly id: string;
      readonly state: "running" | "completed" | "failed" | "interrupted";
      readonly actionLabel: string;
      readonly statusLabel: string;
      readonly prompt: string | null;
      readonly members: readonly ChatValdiSubagentMember[];
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "reasoning";
      readonly id: string;
      readonly active: boolean;
      readonly title: string;
      readonly bodyBlocks: readonly ChatValdiDocBlock[];
      readonly canExpand: boolean;
    }
  | {
      readonly kind: "worked-divider";
      readonly id: string;
      readonly label: string;
    };

export interface ChatValdiActivityGroup {
  readonly id: string;
  readonly standalone: boolean;
  readonly headerText: string | null;
  readonly icon: ChatValdiToolIcon | null;
  readonly running: boolean;
  readonly canExpand: boolean;
  readonly open: boolean;
  readonly rows: readonly ChatValdiActivityRow[];
}

export interface ChatActivitySurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly showOuterToggle: boolean;
  readonly outerOpen: boolean;
  readonly outerWorking: boolean;
  readonly outerHeaderLabel: string | null;
  readonly preToggleGroups: readonly ChatValdiActivityGroup[];
  readonly bodyGroups: readonly ChatValdiActivityGroup[];
  readonly inlineSubagentRow?: Extract<ChatValdiActivityRow, { kind: "subagent" }> | null;
  readonly expandedRowIds?: Readonly<Record<string, boolean>>;
  readonly forceExpandedRowIds?: Readonly<Record<string, boolean>>;
  readonly copyCommandLabel?: string;
  readonly copyOutputLabel?: string;
  readonly copiedLabel?: string;
  readonly onToggleOuter?: (collapsed: boolean) => void;
  readonly onToggleGroup?: (groupId: string, collapsed: boolean) => void;
  readonly onToggleRow?: (rowId: string, expanded: boolean) => void;
  readonly onOpenFile?: (path: string) => void;
  readonly onOpenSubagent?: (threadId: string, displayName: string) => void;
  readonly onInspectRow?: (rowId: string) => void;
  readonly onCopyText?: (text: string) => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ChatThinkingSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly label: string;
}

export type ChatValdiResourceCard =
  | {
      readonly kind: "turn-diff";
      readonly id: string;
      readonly headerTitle?: string;
      readonly additions: number;
      readonly deletions: number;
      readonly statsAvailable: boolean;
      readonly canReview?: boolean;
      readonly viewChangesLabel?: string;
      readonly maxVisibleFiles?: number;
      readonly showMoreFilesLabel?: string;
      readonly collapseFilesLabel?: string;
      readonly files: readonly {
        readonly path: string;
        readonly additions: number;
        readonly deletions: number;
      }[];
      readonly diffTokens?: readonly ChatValdiCodeToken[];
    }
  | {
      readonly kind: "plan";
      readonly id: string;
      readonly title: string;
      readonly completed: boolean;
      readonly rawText?: string;
      readonly isLong?: boolean;
      readonly streamingLabel?: string;
      readonly copyLabel?: string;
      readonly copiedLabel?: string;
      readonly downloadLabel?: string;
      readonly expandLabel?: string;
      readonly collapseLabel?: string;
      readonly blocks: readonly ChatValdiDocBlock[];
    }
  | {
      readonly kind: "todo";
      readonly id: string;
      readonly summaryLabel: string;
      readonly explanation: string | null;
      readonly compact?: boolean;
      readonly entries: readonly {
        readonly id: string;
        readonly text: string;
        readonly status: "pending" | "in-progress" | "complete";
      }[];
    }
  | {
      readonly kind: "compaction";
      readonly id: string;
      readonly label: string;
      readonly completed: boolean;
    }
  | {
      readonly kind: "error";
      readonly id: string;
      readonly message: string;
      readonly streamingNotice: boolean;
      readonly canRetry: boolean;
      readonly retryLabel?: string;
    }
  | {
      readonly kind: "automation";
      readonly id: string;
      readonly title: string;
      readonly subtitle: string;
      readonly canOpen: boolean;
    }
  | {
      readonly kind: "transcript";
      readonly id: string;
      readonly entries: readonly { readonly speaker: string; readonly text: string }[];
    }
  | {
      readonly kind: "image";
      readonly id: string;
      readonly src: string | null;
      readonly alt: string;
      readonly status: string;
    };

export interface ChatResourceSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly card: ChatValdiResourceCard;
  readonly diffOpen?: boolean;
  readonly onToggleDiff?: (open: boolean) => void;
  readonly allFilesOpen?: boolean;
  readonly onToggleAllFiles?: (open: boolean) => void;
  readonly planExpanded?: boolean;
  readonly onTogglePlanExpanded?: (open: boolean) => void;
  readonly todoPopupOpen?: boolean;
  readonly onToggleTodoPopup?: (open: boolean) => void;
  readonly onOpenFile?: (path: string) => void;
  readonly onReviewTurnDiff?: (path?: string) => void;
  readonly onCopyText?: (text: string) => void;
  readonly onDownloadPlan?: (rawText: string, title: string) => void;
  readonly onRetry?: () => void;
  readonly onOpenAutomation?: () => void;
  readonly onOpenImage?: (src: string, alt: string) => void;
  readonly onHaptic?: (style: string) => void;
}

export type ChatValdiInteractionModel =
  | {
      readonly kind: "approval";
      readonly id: string;
      readonly requestId: string;
      readonly identityLabel: "Terminal" | "Internet access" | "Edit files" | "Ask permission";
      readonly title: string;
      readonly commandSubtitle: string | null;
      readonly description: string | null;
      readonly details: readonly { readonly label: string; readonly value: string }[];
      readonly state: "pending" | "accepted" | "declined" | "cancelled";
      readonly disabled: boolean;
      readonly submitting: boolean;
      readonly error: string | null;
      readonly allowOnce: boolean;
      readonly allowDeny: boolean;
      readonly allowAlways: boolean;
      readonly approveLabel: string;
      readonly scopedLabel: string | null;
      readonly leadingNetworkLabel: string | null;
    }
  | {
      readonly kind: "question";
      readonly id: string;
      readonly requestId: string;
      readonly state: "pending" | "answered" | "cancelled";
      readonly stepLabel: string | null;
      readonly header: string | null;
      readonly prompt: string;
      readonly detail: string | null;
      readonly multiSelect: boolean;
      readonly options: readonly {
        readonly id: string;
        readonly label: string;
        readonly description: string | null;
        readonly selected: boolean;
      }[];
      readonly allowOther: boolean;
      readonly otherValue: string;
      readonly canGoBack: boolean;
      readonly isLastQuestion: boolean;
      readonly submitLabel: string;
      readonly disabled: boolean;
      readonly submitting: boolean;
      readonly error: string | null;
      readonly settledSummary: string | null;
    }
  | {
      readonly kind: "async-question";
      readonly id: string;
      readonly titleBlocks: readonly ChatValdiDocBlock[];
      readonly options: readonly {
        readonly index: number;
        readonly label: string;
        readonly selected: boolean;
      }[];
      readonly otherText: string;
      readonly state: "pending" | "answered" | "expired";
      readonly queued: boolean;
      readonly submitting: boolean;
      readonly answeredValue: string | null;
      readonly error: string | null;
      readonly canAnswer: boolean;
    };

export type ChatValdiApprovalDecision =
  | "approve-once"
  | "approve-scoped"
  | "approve-always"
  | "approve-network-host"
  | "decline";

export interface ChatInteractionSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly card: ChatValdiInteractionModel;
  readonly denyLabel?: string;
  readonly otherPlaceholder?: string;
  readonly customAnswerPlaceholder?: string;
  readonly sendAnswerLabel?: string;
  readonly onApprovalDecision?: (decision: ChatValdiApprovalDecision) => void;
  readonly onSelectQuestionOption?: (optionId: string) => void;
  readonly onChangeQuestionOther?: (value: string) => void;
  readonly onBackQuestion?: () => void;
  readonly onSkipQuestion?: () => void;
  readonly onSubmitQuestion?: () => void;
  readonly onSelectAsyncOption?: (index: number) => void;
  readonly onChangeAsyncOther?: (value: string) => void;
  readonly onSubmitAsyncAnswer?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export declare const ChatAttachmentChipsView: ValdiComponentConstructor<ChatAttachmentChipsViewProps>;
export declare const ChatCodeBlockView: ValdiComponentConstructor<ChatCodeBlockViewProps>;
export declare const ChatDocumentView: ValdiComponentConstructor<ChatDocumentViewProps>;
export declare const ChatMediaGridView: ValdiComponentConstructor<ChatMediaGridViewProps>;
export declare const ChatQuoteCardView: ValdiComponentConstructor<ChatQuoteCardViewProps>;
export declare const ChatMessageSurface: ValdiComponentConstructor<ChatMessageSurfaceProps>;
export declare const ChatActivitySurface: ValdiComponentConstructor<ChatActivitySurfaceProps>;
export declare const ChatThinkingSurface: ValdiComponentConstructor<ChatThinkingSurfaceProps>;
export declare const ChatResourceSurface: ValdiComponentConstructor<ChatResourceSurfaceProps>;
export declare const ChatInteractionSurface: ValdiComponentConstructor<ChatInteractionSurfaceProps>;

export interface ChatValdiHookStatRow {
  readonly id: string;
  readonly name: string;
  readonly statusLabel: string;
  readonly durationLabel?: string;
  readonly failed?: boolean;
}

export interface ChatTurnActionsSurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly visible: boolean;
  readonly reserveSpace?: boolean;
  readonly hasContributedSlot?: boolean;
  readonly canCopy?: boolean;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly showQuote?: boolean;
  readonly quoteLabel?: string;
  readonly showFork?: boolean;
  readonly forkDisabled?: boolean;
  readonly forkBusy?: boolean;
  readonly forkLabel: string;
  readonly forkError?: string | null;
  readonly showRetry?: boolean;
  readonly retryLabel: string;
  readonly showHookStats?: boolean;
  readonly hookBusy?: boolean;
  readonly hookLabel: string;
  readonly hookSummaryTitle?: string;
  readonly hookRows?: readonly ChatValdiHookStatRow[];
  readonly timestampText?: string | null;
  readonly timestampTooltip?: string;
  readonly onCopy?: () => void;
  readonly onQuote?: () => void;
  readonly onFork?: () => void;
  readonly onRetry?: () => void;
  readonly onInspectHooks?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ChatScrollToBottomSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly show: boolean;
  readonly label: string;
  readonly showWorkingDots?: boolean;
  readonly onPress: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ChatReplyBannerSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly authorLabel: string;
  readonly preview: string;
  readonly cancelLabel: string;
  readonly onCancel: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ImValdiAvatarMember {
  readonly id: string;
  readonly initial: string;
  readonly avatarUrl?: string | null;
  readonly isBot?: boolean;
}

export interface ImChannelHeaderSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly avatarMembers: readonly ImValdiAvatarMember[];
  readonly assistantOnline?: boolean;
  readonly assistantOnlineLabel?: string;
  readonly statusText?: string | null;
  readonly crewDeskLabel?: string | null;
  readonly latestMessagesLabel?: string | null;
  readonly groupMembersLabel?: string | null;
  readonly moreOptionsLabel?: string | null;
  readonly settingsMenuLabel?: string | null;
  readonly onOpenCrewDesk?: () => void;
  readonly onJumpLatestMessages?: () => void;
  readonly onOpenGroupMembers?: () => void;
  readonly onOpenAssistantSettings?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ImValdiWorkTaskItem {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
}

export interface ImDockStatusSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly unreadMentionLabel?: string | null;
  readonly unreadMentionAriaLabel?: string;
  readonly unreadMentionDisabled?: boolean;
  readonly workSummaryStatus?: string | null;
  readonly workSummaryTitle?: string | null;
  readonly workCount?: number;
  readonly workModalTitle?: string;
  readonly workEmptyLabel?: string;
  readonly workItems?: readonly ImValdiWorkTaskItem[];
  readonly notices?: readonly { readonly key: string; readonly text: string; readonly tone?: "neutral" | "warning" }[];
  readonly readonlyBannerText?: string | null;
  readonly onJumpUnreadMention?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ImChatSwitcherTriggerProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ImChatSwitcherCardItem {
  readonly id: string;
  readonly title: string;
  readonly preview: string;
  readonly dateLabel?: string;
  readonly unreadBadge?: string;
  readonly current: boolean;
  readonly isBot?: boolean;
  readonly initial: string;
  readonly avatarUrl?: string | null;
}

export interface ImChatSwitcherModalProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly searchPlaceholder: string;
  readonly query: string;
  readonly emptyText: string;
  readonly footerCountLabel: string;
  readonly doneLabel: string;
  readonly items: readonly ImChatSwitcherCardItem[];
  readonly onChangeQuery: (query: string) => void;
  readonly onSelectChat: (id: string) => void;
  readonly onClose: () => void;
  readonly onHaptic?: (style: string) => void;
}

export interface ImForwardDestinationItem {
  readonly id: string;
  readonly title: string;
  readonly initial: string;
  readonly isBot?: boolean;
  readonly selected: boolean;
}

export interface ImForwardModalProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly mode: "forward" | "share";
  readonly title: string;
  readonly description: string;
  readonly previewText: string;
  readonly destinationLabel?: string;
  readonly query?: string;
  readonly loadingText?: string;
  readonly emptyText?: string;
  readonly destinations?: readonly ImForwardDestinationItem[];
  readonly errorText?: string;
  readonly busy?: boolean;
  readonly canConfirm?: boolean;
  readonly cancelLabel: string;
  readonly confirmLabel?: string;
  readonly downloadLabel?: string;
  readonly retryLabel?: string;
  readonly onChangeQuery?: (query: string) => void;
  readonly onSelectDestination?: (id: string) => void;
  readonly onCancel: () => void;
  readonly onConfirm?: () => void;
  readonly onDownload?: () => void;
  readonly onRetry?: () => void;
  readonly onHaptic?: (style: string) => void;
}

export declare const ChatTurnActionsSurface: ValdiComponentConstructor<ChatTurnActionsSurfaceProps>;
export declare const ChatScrollToBottomSurface: ValdiComponentConstructor<ChatScrollToBottomSurfaceProps>;
export declare const ChatReplyBannerSurface: ValdiComponentConstructor<ChatReplyBannerSurfaceProps>;
export declare const ImChannelHeaderSurface: ValdiComponentConstructor<ImChannelHeaderSurfaceProps>;
export declare const ImDockStatusSurface: ValdiComponentConstructor<ImDockStatusSurfaceProps>;
export declare const ImChatSwitcherTriggerSurface: ValdiComponentConstructor<ImChatSwitcherTriggerProps>;
export declare const ImChatSwitcherModalSurface: ValdiComponentConstructor<ImChatSwitcherModalProps>;
export declare const ImForwardModalSurface: ValdiComponentConstructor<ImForwardModalProps>;

export interface MobileNativeChatLabels {
  readonly sidebarButton: string;
  readonly newChatButton: string;
  readonly searchButton: string;
  readonly rightPanelButton: string;
  readonly loadOlder: string;
  readonly loadingOlder: string;
  readonly backToLatest: string;
  readonly copyCode: string;
  readonly copied: string;
  readonly copyCommand: string;
  readonly copyOutput: string;
  readonly copyResponse: string;
  readonly copyMessage: string;
  readonly forkTurn: string;
  readonly retryTurn: string;
  readonly hooksLabel: string;
  readonly hooksSummary: string;
  readonly reviewDiff: string;
  readonly showMoreFiles: string;
  readonly showFewerFiles: string;
  readonly writingPlan: string;
  readonly copyPlan: string;
  readonly expandPlan: string;
  readonly collapsePlan: string;
  readonly denyApproval: string;
  readonly otherOptionPlaceholder: string;
  readonly sendAnswer: string;
  readonly closePreview?: string;
  readonly openOriginal?: string;
  readonly cancelAction?: string;
  readonly quoteReply?: string;
  readonly openEmbedPreview?: string;
}

export interface MobileNativeChatHeaderModel {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly isStreaming?: boolean;
  readonly isReconnecting?: boolean;
  readonly showSidebarButton?: boolean;
  readonly showSearchButton?: boolean;
  readonly showNewChatButton?: boolean;
  readonly showRightPanelButton?: boolean;
  readonly rightPanelActive?: boolean;
}

export interface MobileNativeChatEmptyModel {
  readonly heading: string;
  readonly description?: string | null;
  readonly workspaceLabel?: string | null;
  readonly hostLabel?: string | null;
}

export type MobileNativeChatTimelineItem =
  | {
      readonly kind: "user-message";
      readonly key: string;
      readonly id: string;
      readonly blocks: readonly ChatValdiDocBlock[];
      readonly attachments?: readonly ChatValdiAttachmentChip[];
      readonly mediaItems?: readonly ChatValdiMediaItem[];
      readonly replyQuote?: ChatValdiReplyQuote;
      readonly timestampText?: string;
      readonly statusBadge?: { readonly label: string; readonly tone: "neutral" | "accent" | "warning" | "danger" };
      readonly copyText?: string;
    }
  | {
      readonly kind: "activity";
      readonly key: string;
      readonly id: string;
      readonly showOuterToggle: boolean;
      readonly initialOuterOpen: boolean;
      readonly outerWorking: boolean;
      readonly outerHeaderLabel: string | null;
      readonly preToggleGroups: readonly ChatValdiActivityGroup[];
      readonly bodyGroups: readonly ChatValdiActivityGroup[];
      readonly inlineSubagentRow: Extract<ChatValdiActivityRow, { readonly kind: "subagent" }> | null;
    }
  | {
      readonly kind: "reasoning";
      readonly key: string;
      readonly id: string;
      readonly active: boolean;
      readonly header: string;
      readonly bodyBlocks: readonly ChatValdiDocBlock[];
      readonly canExpand: boolean;
      readonly initialOpen?: boolean;
    }
  | {
      readonly kind: "assistant-text";
      readonly key: string;
      readonly id: string;
      readonly blocks: readonly ChatValdiDocBlock[];
    }
  | {
      readonly kind: "resource";
      readonly key: string;
      readonly id: string;
      readonly turnId?: string;
      readonly card: ChatValdiResourceCard;
    }
  | {
      readonly kind: "interaction";
      readonly key: string;
      readonly id: string;
      readonly card: ChatValdiInteractionModel;
    }
  | {
      readonly kind: "thinking-placeholder";
      readonly key: string;
      readonly id: string;
      readonly label: string;
    }
  | {
      readonly kind: "turn-actions";
      readonly key: string;
      readonly id: string;
      readonly turnId: string;
      readonly visible: boolean;
      readonly canCopy: boolean;
      readonly copyText: string;
      readonly showFork: boolean;
      readonly forkDisabled?: boolean;
      readonly forkBusy?: boolean;
      readonly forkError?: string | null;
      readonly showRetry: boolean;
      readonly showHookStats: boolean;
      readonly hookBusy?: boolean;
      readonly hookRows?: readonly ChatValdiHookStatRow[];
      readonly timestampText?: string | null;
    };

export interface MobileNativeChatComposerData {
  readonly visible: boolean;
  readonly presentation?: "workbench" | "message";
  readonly value: string;
  readonly inlineSpans?: readonly ComposerInlineTokenSpan[];
  readonly bufferSync?: ComposerBufferSyncCommand;
  readonly focusRequest?: ComposerFocusCommand;
  readonly placeholder?: string;
  readonly placeholderPending?: boolean;
  readonly returnSubmits?: boolean;
  readonly isStreaming: boolean;
  readonly isRecovering?: boolean;
  readonly isUnstable?: boolean;
  readonly isStopping?: boolean;
  readonly disabled?: boolean;
  readonly submissionDisabled?: boolean;
  readonly draftError?: string;
  readonly dismissErrorLabel?: string;
  readonly replyBanner?: ComposerReplyBannerViewModel | null;
  readonly localQueuedItems?: readonly ComposerLocalQueuedItem[];
  readonly queuedItems?: readonly ComposerServerQueuedItem[];
  readonly queueHeaderLabel?: string;
  readonly queuePaused?: boolean;
  readonly queueResumeLabel?: string;
  readonly contextChips?: readonly ComposerContextChipItem[];
  readonly contextChipsAriaLabel?: string;
  readonly handoffCard?: ComposerSurfaceProps["handoffCard"];
  readonly contextCards?: readonly ComposerContextCardItem[];
  readonly attachments?: readonly ComposerAttachmentCardItem[];
  readonly attachmentsAriaLabel?: string;
  readonly suggestions?: ComposerSuggestionsViewModel | null;
  readonly dictation?: ComposerDictationViewModel | null;
  readonly attachmentsEnabled?: boolean;
  readonly addLabel?: string;
  readonly attachFilesLabel?: string;
  readonly executionHostLabel?: string;
  readonly modelDisplayOnly?: boolean;
  readonly modelLabel?: string;
  readonly effortLabel?: string;
  readonly fastActive?: boolean;
  readonly modelSelectionError?: boolean;
  readonly modelTriggerTitle?: string;
  readonly showPermissions?: boolean;
  readonly permissionsLabel?: string;
  readonly permissionsTitle?: string;
  readonly permissionsAriaLabel?: string;
  readonly permissionsOpen?: boolean;
  readonly permissionItems?: readonly ComposerPermissionItem[];
  readonly permissionsStatusText?: string;
  readonly permissionsStatusError?: boolean;
  readonly mentionSuggestionsEnabled?: boolean;
  readonly mentionButtonLabel?: string;
  readonly stopVisible?: boolean;
  readonly primaryAction: ComposerPrimaryActionKind;
  readonly primaryActionLabel: string;
  readonly stopLabel?: string;
  readonly primaryDisabled: boolean;
}

export interface MobileNativeChatSurfaceProps {
  readonly conversationKey: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly transparentStage?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly keyboardHeight?: number;
  readonly scrollToBottomSeq?: number;
  readonly hasOlderHistory?: boolean;
  readonly loadingOlderHistory?: boolean;
  readonly bannerMessage?: string | null;
  readonly bannerTone?: "neutral" | "warning" | "danger";
  readonly header: MobileNativeChatHeaderModel;
  readonly emptyState?: MobileNativeChatEmptyModel | null;
  readonly items: readonly MobileNativeChatTimelineItem[];
  readonly activeTodo?: ChatValdiResourceCard | null;
  readonly pendingInteraction?: ChatValdiInteractionModel | null;
  readonly composer: MobileNativeChatComposerData;
  readonly labels: MobileNativeChatLabels;
  readonly onAction?: (action: string, payloadJson: string) => void;
  readonly onHaptic?: (style: string) => void;
}

export declare const MobileNativeChatSurface: ValdiComponentConstructor<MobileNativeChatSurfaceProps>;

export interface BrandMarkProps {
  readonly size?: number;
  readonly dark?: boolean;
  readonly productName?: string;
}
export declare const BrandMark: ValdiComponentConstructor<BrandMarkProps>;

export interface EdgeFadeScrimProps {
  readonly edge: "top" | "bottom";
  readonly dark?: boolean;
  readonly tone?: "canvas" | "surface";
  readonly height: number;
  readonly offset?: number;
}
export declare const EdgeFadeScrim: ValdiComponentConstructor<EdgeFadeScrimProps>;

export interface GlassIconPillProps {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly iconSize?: number;
  readonly size?: number;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly forceSelfDrawn?: boolean;
  readonly haptic?: HapticStyle;
  readonly onPress: () => void;
}
export declare const GlassIconPill: ValdiComponentConstructor<GlassIconPillProps>;
export declare function parseIosMajorVersion(versionRaw: string | undefined | null): number;
export declare function shouldUseNativeIos26LiquidGlass(forceSelfDrawn?: boolean): boolean;
export declare function buildHollowCapsuleRingPath(
  width: number,
  height: number,
  ringThickness?: number,
): Uint8Array;

export interface GlassActionGroupItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly haptic?: HapticStyle;
  readonly onPress: () => void;
}

export interface GlassActionGroupPillProps {
  readonly id?: string;
  readonly items: readonly GlassActionGroupItem[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly height?: number;
  readonly iconSize?: number;
  readonly forceSelfDrawn?: boolean;
}
export declare const GlassActionGroupPill: ValdiComponentConstructor<GlassActionGroupPillProps>;

export interface MediaLightboxItem {
  readonly id: string;
  readonly src: string;
  readonly alt?: string;
  readonly caption?: string;
}

export interface MediaLightboxProps {
  readonly open: boolean;
  readonly items: readonly MediaLightboxItem[];
  readonly activeIndex: number;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly closeLabel: string;
  readonly previousLabel?: string;
  readonly nextLabel?: string;
  readonly openExternalLabel?: string;
  readonly onChangeIndex?: (index: number) => void;
  readonly onOpenExternal?: (src: string) => void;
  readonly onDismiss: () => void;
}
export declare const MediaLightbox: ValdiComponentConstructor<MediaLightboxProps>;

export interface PopoverMenuItem {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly icon?: IconName;
  readonly selected?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly sectionHeading?: string;
}

export interface PopoverMenuProps {
  readonly open: boolean;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title?: string;
  readonly previewText?: string;
  readonly items: readonly PopoverMenuItem[];
  readonly presentation?: "auto" | "sheet" | "anchored";
  readonly anchorX?: number;
  readonly anchorY?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly safeAreaBottom?: number;
  readonly cancelLabel?: string;
  readonly onSelect: (id: string) => void;
  readonly onDismiss: () => void;
}
export declare const PopoverMenu: ValdiComponentConstructor<PopoverMenuProps>;

export type ChatTurnSegment =
  | {
      readonly kind: "activity";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatActivitySurfaceProps;
    }
  | {
      readonly kind: "message";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatMessageSurfaceProps;
    }
  | {
      readonly kind: "resource";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatResourceSurfaceProps;
    }
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatThinkingSurfaceProps;
    }
  | {
      readonly kind: "interaction";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly props: ChatInteractionSurfaceProps;
    }
  | {
      readonly kind: "turn-actions";
      readonly key: string;
      readonly anchorId?: string;
      readonly props: ChatTurnActionsSurfaceProps;
    }
  | {
      readonly kind: "web-slot";
      readonly key: string;
      readonly anchorId?: string;
      readonly searchItemIds?: readonly string[];
      readonly slotName: string;
    };

export interface ChatTurnSurfaceProps {
  readonly id: string;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly gap?: number;
  readonly segments: readonly ChatTurnSegment[];
  readonly onHaptic?: (style: string) => void;
}
export declare const ChatTurnSurface: ValdiComponentConstructor<ChatTurnSurfaceProps>;

export declare const lightColors: ColorTokens;
export declare const darkColors: ColorTokens;
export declare const colors: ColorTokens;
export declare function themeColors(dark?: boolean): ColorTokens;
export declare const radii: { readonly group: number; readonly field: number; readonly pill: number };
export declare function registerHapticHandler(handler?: (style: HapticStyle) => void): void;
export declare function triggerHaptic(style: HapticStyle): void;

export interface AssetsEditorUsageItem {
  readonly id: string;
  readonly name: string;
  readonly providerLabel: string;
  readonly manageLabel: string;
}

export interface AssetsEditorSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly kind: "environment" | "connection" | "variables" | "git";
  readonly busy?: boolean;
  readonly navigationBusy?: boolean;
  readonly backLabel: string;
  readonly headingTitle?: string;
  readonly subtleHint?: string;
  readonly basicInfoTitle?: string;
  readonly sourceLabel?: string;
  readonly canSelectSource?: boolean;
  readonly sourceValue?: string;
  readonly sourceStaticText?: string;
  readonly sourceOptions?: readonly SelectMenuOption[];
  readonly nameLabel?: string;
  readonly nameValue?: string;
  readonly setupSectionTitle?: string;
  readonly connectionLabel?: string;
  readonly connectionDescription?: string;
  readonly chooseConnectionLabel?: string;
  readonly selectedConnectionId?: string;
  readonly connectionOptions?: readonly SelectMenuOption[];
  readonly createConnectionLabel?: string;
  readonly connectionNoticeText?: string;
  readonly connectionNoticeTone?: "info" | "warning" | "danger";
  readonly templateLabel?: string;
  readonly templateValue?: string;
  readonly apiKeyLabel?: string;
  readonly apiKeyDescription?: string;
  readonly apiKeyPlaceholder?: string;
  readonly apiKeyValue?: string;
  readonly sectionFooterHint?: string;
  readonly endpointSettingsLabel?: string;
  readonly endpointsOpen?: boolean;
  readonly endpointHintText?: string;
  readonly apiUrlLabel?: string;
  readonly apiUrlValue?: string;
  readonly sandboxUrlLabel?: string;
  readonly sandboxUrlValue?: string;
  readonly endpointsDisabled?: boolean;
  readonly environmentSaveHint?: string;
  readonly usageNotesLabel?: string;
  readonly usageNotesOpen?: boolean;
  readonly runtimeHintText?: string;
  readonly saveLabel?: string;
  readonly saveDisabled?: boolean;
  readonly cancelLabel?: string;
  readonly connectionUsageTitle?: string;
  readonly connectionUsageDescription?: string;
  readonly usageItems?: readonly AssetsEditorUsageItem[];
  readonly removeLabel?: string;
  readonly removeDisabled?: boolean;
  readonly emptyContributedTitle?: string;
  readonly onBack?: () => void;
  readonly onChangeSource?: (source: string) => void;
  readonly onChangeName?: (name: string) => void;
  readonly onSelectConnection?: (credentialId: string) => void;
  readonly onCreateConnection?: () => void;
  readonly onChangeTemplate?: (templateId: string) => void;
  readonly onChangeApiKey?: (apiKey: string) => void;
  readonly onToggleEndpoints?: (open: boolean) => void;
  readonly onChangeApiUrl?: (apiUrl: string) => void;
  readonly onChangeSandboxUrl?: (sandboxUrl: string) => void;
  readonly onToggleUsageNotes?: (open: boolean) => void;
  readonly onSave?: () => void;
  readonly onCancel?: () => void;
  readonly onManageUsageEnvironment?: (id: string) => void;
  readonly onRemove?: () => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const AssetsEditorSurface: ValdiComponentConstructor<AssetsEditorSurfaceProps>;

export interface ValdiRecycledTaskItem {
  readonly id: string;
  readonly title: string;
  readonly metadataText: string;
  readonly description?: string;
  readonly restoreLabel: string;
  readonly restoreAriaLabel: string;
  readonly disabled?: boolean;
}

export interface TasksRecycleBinSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly hintText: string;
  readonly emptyText: string;
  readonly items: readonly ValdiRecycledTaskItem[];
  readonly onRestoreTask?: (taskId: string) => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const TasksRecycleBinSurface: ValdiComponentConstructor<TasksRecycleBinSurfaceProps>;

export interface ValdiTaskCardItem {
  readonly id: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly statusTone?: "neutral" | "accent" | "success" | "warning";
  readonly assigneeLabel?: string;
  readonly priorityLabel?: string;
  readonly updatedLabel?: string;
}

export interface TasksOverviewSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly createLabel: string;
  readonly searchPlaceholder: string;
  readonly searchQuery: string;
  readonly clearSearchLabel?: string;
  readonly activeFilterId: string;
  readonly filterOptions: readonly { readonly id: string; readonly label: string }[];
  readonly emptyTitle: string;
  readonly emptyDescription?: string;
  readonly items: readonly ValdiTaskCardItem[];
  readonly onCreateTask?: () => void;
  readonly onSearchChange?: (query: string) => void;
  readonly onSelectFilter?: (filterId: string) => void;
  readonly onSelectTask?: (taskId: string) => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const TasksOverviewSurface: ValdiComponentConstructor<TasksOverviewSurfaceProps>;

export interface NewThreadStarterPromptItem {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly icon?: IconName;
}

export interface NewThreadDraftSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly heading: string;
  readonly subtitle?: string;
  readonly hostLabel?: string;
  readonly hostRole?: "local" | "server" | "cloud";
  readonly hostStatusTone?: "ready" | "connecting" | "offline";
  readonly workspaceLabel?: string;
  readonly showExecutionPills?: boolean;
  readonly disabled?: boolean;
  readonly starterPrompts?: readonly NewThreadStarterPromptItem[];
  readonly hasSetupNoticeSlot?: boolean;
  readonly hasComposerSlot?: boolean;
  readonly onTapHostPill?: () => void;
  readonly onTapWorkspacePill?: () => void;
  readonly onSelectStarter?: (prompt: string) => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const NewThreadDraftSurface: ValdiComponentConstructor<NewThreadDraftSurfaceProps>;

export interface RightPanelLauncherActionItem {
  readonly id: string;
  readonly label: string;
  readonly creationLabel: string;
  readonly icon: IconName;
}

export interface RightPanelLauncherSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly mode: "launcher" | "unavailable";
  readonly emptyHint?: string;
  readonly noActionsText?: string;
  readonly errorText?: string;
  readonly unavailableTitle?: string;
  readonly unavailableHint?: string;
  readonly actions?: readonly RightPanelLauncherActionItem[];
  readonly onSelectAction?: (id: string) => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const RightPanelLauncherSurface: ValdiComponentConstructor<RightPanelLauncherSurfaceProps>;

export interface RightPanelHeaderTabItem {
  readonly id: string;
  readonly title: string;
  readonly icon?: IconName;
  readonly active: boolean;
  readonly closable?: boolean;
  readonly preview?: boolean;
  readonly closeLabel?: string;
}

export interface RightPanelHeaderSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly tabs: readonly RightPanelHeaderTabItem[];
  readonly fullWidth?: boolean;
  readonly showMaximize?: boolean;
  readonly maximizeLabel?: string;
  readonly newTabLabel?: string;
  readonly onActivateTab?: (id: string) => void;
  readonly onCloseTab?: (id: string) => void;
  readonly onOpenNewTabMenu?: () => void;
  readonly onToggleFullWidth?: () => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const RightPanelHeaderSurface: ValdiComponentConstructor<RightPanelHeaderSurfaceProps>;

export interface TurnDiffReviewFileItem {
  readonly path: string;
  readonly additions?: number;
  readonly deletions?: number;
}

export interface TurnDiffReviewNativeLine {
  readonly key: string;
  readonly kind: "meta" | "hunk" | "add" | "del" | "ctx";
  readonly text: string;
}

export interface TurnDiffReviewSurfaceProps {
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly title: string;
  readonly readOnlyLabel: string;
  readonly filesNavLabel?: string;
  readonly allFilesLabel: string;
  readonly selectedPath: string | null;
  readonly files: readonly TurnDiffReviewFileItem[];
  readonly loading?: boolean;
  readonly loadingLabel?: string;
  readonly unavailable?: boolean;
  readonly unavailableLabel?: string;
  readonly retryLabel?: string;
  readonly canRetry?: boolean;
  readonly hasWebDiffSlot?: boolean;
  readonly nativeDiffLines?: readonly TurnDiffReviewNativeLine[];
  readonly onSelectPath?: (path: string | null) => void;
  readonly onRetry?: () => void;
  readonly onHaptic?: (style: string) => void;
}
export declare const TurnDiffReviewSurface: ValdiComponentConstructor<TurnDiffReviewSurfaceProps>;
