import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { Component, StatefulComponent } from "valdi_core/src/Component";
import { systemFont, systemMediumFont, systemSemiboldFont } from "valdi_core/src/SystemFont";
import { ActionSheet, type ActionSheetAction } from "./ActionSheet";
import { Button } from "./Button";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { ProgressBar } from "./ProgressBar";
import { SegmentedControl } from "./SegmentedControl";
import type { SidebarDockTabItem, TokenUsageMetricItem, TokenUsageWindowItem } from "./SidebarDockSurface";
import { TextField } from "./TextField";
import { Toggle } from "./Toggle";
import { themeColors, themeMetrics } from "./tokens";

// The task stream and its surrounding labels share one leading axis.
const TASK_STREAM_GUTTER = 8;
const TASK_ROW_INSET = 8;
const TASK_LABEL_INSET = TASK_STREAM_GUTTER + TASK_ROW_INSET;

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

type SidebarInternalState = {
  displayedDockIndex: number;
  filterOpen: boolean;
  accountOpen: boolean;
  usageCardVisible: boolean;
  pressedNavId: string | null;
  failedAccountAvatarUrl?: string;
};

/**
 * Unified single-root Valdi Workbench Sidebar (Plan 2):
 * - Top primary destinations (`+ New chat`, `Inbox`, `Assets` / Workbench tools)
 * - Progressive filter popover replacing the permanent `[Recent | Private]` bar
 * - Single `<scroll>` flat projected task stream with parent/child Agent tree
 * - Single shared Liquid Glass row menu (desktop) / ActionSheet (touch)
 * - Unclipped Liquid Glass `Agent limits` card + 4-icon spring Dock & Settings/Account orbs
 */
export class WorkbenchSidebarSurface extends StatefulComponent<WorkbenchSidebarProps, SidebarInternalState> {
  state: SidebarInternalState = {
    displayedDockIndex: 0,
    filterOpen: false,
    accountOpen: false,
    usageCardVisible: false,
    pressedNavId: null,
    failedAccountAvatarUrl: undefined,
  };

  private resolveDockIndex(): number {
    const dock = this.viewModel.dock;
    if (!dock || !dock.activeId) return -1;
    return dock.items.findIndex((item) => item.id === dock.activeId);
  }

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    const idx = this.resolveDockIndex();
    this.setState({
      displayedDockIndex: idx >= 0 ? idx : 0,
      usageCardVisible: Boolean(this.viewModel.usage?.open),
    });
  }

  onViewModelUpdate(previous?: Readonly<WorkbenchSidebarProps>): void {
    registerHapticHandler(this.viewModel.onHaptic);
    if (previous?.dock?.account?.avatarUrl !== this.viewModel.dock?.account?.avatarUrl && this.state.failedAccountAvatarUrl) {
      this.setState({ failedAccountAvatarUrl: undefined });
    }
    const nextIdx = this.resolveDockIndex();
    if (
      nextIdx >= 0 &&
      (!previous ||
        previous.dock?.activeId !== this.viewModel.dock?.activeId ||
        nextIdx !== this.state.displayedDockIndex)
    ) {
      if (nextIdx !== this.state.displayedDockIndex) {
        this.animate({ stiffness: 360, damping: 30, beginFromCurrentState: true }, () => {
          this.setState({ displayedDockIndex: nextIdx });
        });
      }
    }
    if (previous && previous.dismissOverlaysToken !== this.viewModel.dismissOverlaysToken) {
      if (this.state.filterOpen || this.state.accountOpen) {
        this.setState({ filterOpen: false, accountOpen: false });
        this.viewModel.onOverlayOpenChange?.(false);
      }
    }
    if (previous?.usage?.open !== this.viewModel.usage?.open) {
      const nextOpen = Boolean(this.viewModel.usage?.open);
      this.animate({ duration: 0.16, curve: AnimationCurve.EaseOut }, () => {
        this.setState({
          usageCardVisible: nextOpen,
          ...(nextOpen ? { filterOpen: false, accountOpen: false } : {}),
        });
      });
      if (nextOpen && (this.state.filterOpen || this.state.accountOpen)) {
        this.viewModel.onOverlayOpenChange?.(false);
      }
    }
    if (this.viewModel.activeMenuRowKey && (this.state.filterOpen || this.state.accountOpen)) {
      this.setState({ filterOpen: false, accountOpen: false });
      this.viewModel.onOverlayOpenChange?.(false);
    }
  }

  private selectDockItem(_index: number, id: string): void {
    triggerHaptic("selection");
    if (this.state.filterOpen || this.state.accountOpen) {
      this.setState({ filterOpen: false, accountOpen: false });
      this.viewModel.onOverlayOpenChange?.(false);
    }
    if (this.viewModel.usage?.open) {
      this.viewModel.usage.onToggleOpen();
    }
    this.viewModel.dock?.onSelectItem(id);
  }

  private toggleFilterMenu(): void {
    triggerHaptic("selection");
    if (this.viewModel.activeMenuRowKey) this.viewModel.onDismissRowMenu();
    if (this.viewModel.usage?.open) this.viewModel.usage.onToggleOpen();
    const nextFilterOpen = !this.state.filterOpen;
    this.setState({
      filterOpen: nextFilterOpen,
      accountOpen: false,
    });
    this.viewModel.onOverlayOpenChange?.(nextFilterOpen);
  }

  private toggleAccountMenu(): void {
    const account = this.viewModel.dock?.account;
    if (!account) return;
    triggerHaptic("selection");
    if (this.viewModel.activeMenuRowKey) this.viewModel.onDismissRowMenu();
    if (this.viewModel.usage?.open) this.viewModel.usage.onToggleOpen();
    if (account.directOpenOnTap) {
      this.setState({ accountOpen: false, filterOpen: false });
      this.viewModel.onOverlayOpenChange?.(false);
      account.onOpenAccount();
      return;
    }
    const nextAccountOpen = !this.state.accountOpen;
    this.setState({
      accountOpen: nextAccountOpen,
      filterOpen: false,
    });
    this.viewModel.onOverlayOpenChange?.(nextAccountOpen);
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";
    const isApplicationsMode = vm.destinationMode === "applications";
    const isSettingsMode = vm.destinationMode === "settings";
    const showDesktopDock = Boolean(!vm.mobileDrawer && vm.dock);
    const showUsageRow = Boolean(vm.usage && !isSettingsMode);
    const dockRowReserve = (showDesktopDock ? (m.touch ? 52 : 46) : 8) + (showUsageRow ? (m.touch ? 42 : 36) : 0);

    <view width="100%" height="100%" flexDirection="column" justifyContent="space-between">
      {/* MAIN BODY: Settings Categories OR Applications Catalog OR Unified Context Stream */}
      {isSettingsMode ? (
        <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="column">
          <view
            paddingLeft={14}
            paddingRight={10}
            paddingTop={8}
            paddingBottom={10}
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            gap={8}
          >
            <label
              value={vm.settingsTitle ?? vm.dock?.settingsLabel ?? ""}
              font={systemSemiboldFont(m.touch ? 17 : 14.5)}
              color={c.ink}
              flexShrink={1}
              numberOfLines={1}
            />
            {vm.onReturnToContext && vm.returnToChatLabel && (
              <view
                class="oc-ghost-button"
                accessibilityId="oc-sidebar-return-from-settings"
                accessibilityLabel={vm.returnToChatLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onReturnToContext?.();
                }}
                minHeight={m.touch ? 34 : 28}
                paddingLeft={8}
                paddingRight={8}
                borderRadius={m.radii.control}
                flexDirection="row"
                alignItems="center"
                gap={5}
              >
                <Icon name="arrowLeft" size={13.5} color={c.muted} />
                <label value={vm.returnToChatLabel} font={systemMediumFont(m.touch ? 13 : 12)} color={c.muted} />
              </view>
            )}
          </view>

          <scroll flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0}>
            <view paddingLeft={8} paddingRight={8} paddingTop={4} paddingBottom={14} gap={14}>
              {(vm.settingsGroups ?? []).forEach((group) => {
                <view key={group.id} gap={3}>
                  {group.title && (
                    <view paddingLeft={12} paddingRight={8} paddingTop={4} paddingBottom={4}>
                      <label
                        value={group.title}
                        font={systemMediumFont(m.touch ? 12.5 : 11.5)}
                        color={c.muted}
                        opacity={0.76}
                        accessibilityCategory="header"
                        numberOfLines={1}
                      />
                    </view>
                  )}
                  {group.items.forEach((item) => {
                    const active = Boolean(item.active);
                    <view
                      key={item.id}
                      class="oc-settings-row"
                      accessibilityId={`oc-sidebar-setting-${item.id}`}
                      accessibilityLabel={item.badge ? `${item.title} ${item.badge}` : item.title}
                      accessibilityCategory="button"
                      accessibilityStateSelected={active}
                      onTap={() => {
                        triggerHaptic("selection");
                        vm.onSelectSetting?.(item.id);
                      }}
                      minHeight={m.touch ? 44 : 35}
                      paddingLeft={12}
                      paddingRight={10}
                      borderRadius={10}
                      backgroundColor={active ? c.navCurrent : undefined}
                      borderWidth={active ? 0.5 : 0}
                      borderColor={active ? (dark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.055)") : undefined}
                      boxShadow={
                        active
                          ? dark
                            ? "complex 0 1 4 rgba(0, 0, 0, 0.24)"
                            : "complex 0 1 3 rgba(15, 23, 42, 0.045)"
                          : undefined
                      }
                      flexDirection="row"
                      alignItems="center"
                      gap={11}
                    >
                      <view width={20} height={20} alignItems="center" justifyContent="center">
                        <Icon name={item.icon} size={m.touch ? 18.5 : 16.5} color={active ? c.ink : c.muted} />
                      </view>
                      <label
                        value={item.title}
                        font={active ? systemMediumFont(m.touch ? 14.5 : 13) : systemFont(m.touch ? 14.5 : 13)}
                        color={c.ink}
                        flexGrow={1}
                        flexShrink={1}
                        numberOfLines={1}
                      />
                      {item.badge && (
                        <view
                          paddingLeft={6}
                          paddingRight={6}
                          minWidth={18}
                          height={18}
                          borderRadius={9}
                          backgroundColor={item.badgeTone === "accent" ? c.accent : c.trackSoft}
                          alignItems="center"
                          justifyContent="center"
                        >
                          <label
                            value={item.badge}
                            font={systemSemiboldFont(10.5)}
                            color={item.badgeTone === "accent" ? c.accentForeground : c.muted}
                          />
                        </view>
                      )}
                    </view>;
                  })}
                </view>;
              })}
            </view>
          </scroll>
        </view>
      ) : isApplicationsMode ? (
        <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="column">
          <view
            paddingLeft={12}
            paddingRight={8}
            paddingTop={6}
            paddingBottom={6}
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            gap={8}
          >
            <label
              value={vm.applicationsTitle ?? vm.dock?.label ?? ""}
              font={systemSemiboldFont(m.touch ? 14 : 13)}
              color={c.ink}
              flexShrink={1}
              numberOfLines={1}
            />
            {vm.onReturnToContext && (vm.applicationsReturnLabel ?? vm.returnToChatLabel) && (
              <view
                class="oc-ghost-button"
                accessibilityId="oc-sidebar-return-context"
                accessibilityLabel={vm.applicationsReturnLabel ?? vm.returnToChatLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onReturnToContext?.();
                }}
                minHeight={m.touch ? 34 : 26}
                paddingLeft={8}
                paddingRight={8}
                borderRadius={m.radii.control}
                flexDirection="row"
                alignItems="center"
                gap={4}
              >
                <Icon name="arrowLeft" size={13} color={c.muted} />
                <label
                  value={vm.applicationsReturnLabel ?? vm.returnToChatLabel}
                  font={systemMediumFont(12)}
                  color={c.muted}
                />
              </view>
            )}
          </view>

          <scroll flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0}>
            <view paddingLeft={8} paddingRight={8} paddingTop={2} paddingBottom={12} gap={2}>
              {(vm.applicationItems ?? []).length === 0 ? (
                <view paddingTop={36} paddingBottom={36} paddingLeft={16} paddingRight={16} alignItems="center" gap={8}>
                  <Icon name="grid" size={22} color={c.disabled} />
                  {vm.applicationsEmptyText && (
                    <label
                      value={vm.applicationsEmptyText}
                      font={m.fonts.detail}
                      color={c.muted}
                      textAlign="center"
                      numberOfLines={0}
                    />
                  )}
                </view>
              ) : (
                (vm.applicationItems ?? []).forEach((app) => {
                  <view
                    key={app.id}
                    class="oc-settings-row"
                    accessibilityId={`oc-sidebar-app-${app.id}`}
                    accessibilityLabel={app.title}
                    accessibilityCategory="button"
                    accessibilityStateSelected={app.active}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onSelectApplication?.(app.id);
                    }}
                    minHeight={m.touch ? 44 : 36}
                    paddingLeft={10}
                    paddingRight={10}
                    borderRadius={m.radii.control}
                    backgroundColor={app.active ? c.navCurrent : undefined}
                    flexDirection="row"
                    alignItems="center"
                    gap={10}
                  >
                    <view width={20} height={20} alignItems="center" justifyContent="center">
                      <Icon name={app.icon} size={m.touch ? 19 : 17} color={app.active ? c.ink : c.muted} />
                    </view>
                    <label
                      value={app.title}
                      font={app.active ? systemMediumFont(m.touch ? 14.5 : 13.5) : systemFont(m.touch ? 14.5 : 13.5)}
                      color={c.ink}
                      flexGrow={1}
                      flexShrink={1}
                      numberOfLines={1}
                    />
                    {app.badge && (
                      <view
                        paddingLeft={6}
                        paddingRight={6}
                        height={18}
                        borderRadius={9}
                        backgroundColor={app.badgeTone === "accent" ? c.accent : c.trackSoft}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <label
                          value={app.badge}
                          font={systemSemiboldFont(10.5)}
                          color={app.badgeTone === "accent" ? c.accentForeground : c.muted}
                        />
                      </view>
                    )}
                  </view>;
                })
              )}
            </view>
          </scroll>
        </view>
      ) : vm.destinationMode === "empty" ? (
        <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} />
      ) : (
        <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="column">
          {/* 1. Top Primary Navigation Entries */}
          {(vm.showNewTask || vm.topEntries.length > 0) && (
            <view paddingLeft={8} paddingRight={8} paddingTop={4} paddingBottom={6} gap={2}>
              {vm.showNewTask && (
                <view
                  class="oc-settings-row"
                  accessibilityId="oc-sidebar-new-task"
                  accessibilityLabel={vm.newTaskTitle}
                  accessibilityCategory="button"
                  onTouchStart={() => this.setState({ pressedNavId: "__new_task__" })}
                  onTouchEnd={() => {
                    if (this.state.pressedNavId === "__new_task__") {
                      this.setState({ pressedNavId: null });
                    }
                  }}
                  onTap={() => {
                    this.setState({ pressedNavId: null });
                    triggerHaptic("light");
                    vm.onNewTask();
                  }}
                  minHeight={m.touch ? 44 : 34}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={m.radii.control}
                  backgroundColor={this.state.pressedNavId === "__new_task__" ? c.trackSubtle : undefined}
                  flexDirection="row"
                  alignItems="center"
                  gap={9}
                >
                  <view width={20} height={20} alignItems="center" justifyContent="center">
                    <Icon name="compose" size={m.touch ? 18 : 16.5} color={c.muted} />
                  </view>
                  <label
                    value={vm.newTaskTitle}
                    font={systemFont(m.touch ? 14 : 13)}
                    color={c.ink}
                    flexGrow={1}
                    flexShrink={1}
                    numberOfLines={1}
                  />
                  {vm.newTaskShortcut && !m.touch && (
                    <label value={vm.newTaskShortcut} font={systemFont(11.5)} color={c.disabled} />
                  )}
                </view>
              )}

              {vm.topEntries.forEach((entry) => {
                const active = Boolean(entry.active);
                <view
                  key={entry.id}
                  class="oc-settings-row"
                  accessibilityId={`oc-sidebar-entry-${entry.id}`}
                  accessibilityLabel={entry.title}
                  accessibilityCategory="button"
                  accessibilityStateSelected={active}
                  onTap={() => {
                    triggerHaptic("selection");
                    vm.onSelectEntry(entry.id);
                  }}
                  minHeight={m.touch ? 44 : 34}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={m.radii.control}
                  backgroundColor={active ? c.navCurrent : undefined}
                  flexDirection="row"
                  alignItems="center"
                  gap={9}
                >
                  <view width={20} height={20} alignItems="center" justifyContent="center">
                    <Icon name={entry.icon} size={m.touch ? 18 : 16.5} color={active ? c.ink : c.muted} />
                  </view>
                  <view flexGrow={1} flexShrink={1} minWidth={0}>
                    <label
                      value={entry.title}
                      font={active ? systemMediumFont(m.touch ? 14 : 13) : systemFont(m.touch ? 14 : 13)}
                      color={c.ink}
                      numberOfLines={1}
                    />
                    {entry.subtitle && (
                      <label value={entry.subtitle} font={systemFont(11)} color={c.muted} numberOfLines={1} />
                    )}
                  </view>
                  {entry.badge && (
                    <view
                      paddingLeft={6}
                      paddingRight={6}
                      minWidth={18}
                      height={18}
                      borderRadius={9}
                      backgroundColor={entry.badgeTone === "accent" ? c.accent : c.trackSoft}
                      alignItems="center"
                      justifyContent="center"
                    >
                      <label
                        value={entry.badge}
                        font={systemSemiboldFont(10.5)}
                        color={entry.badgeTone === "accent" ? c.accentForeground : c.muted}
                      />
                    </view>
                  )}
                </view>;
              })}
            </view>
          )}

          <view height={0.5} backgroundColor={c.border} marginLeft={10} marginRight={10} />

          {/* 2. Quiet Task Header + Progressive Filter Trigger */}
          <view
            paddingLeft={TASK_LABEL_INSET}
            paddingRight={8}
            paddingTop={6}
            paddingBottom={4}
            flexDirection="row"
            alignItems="center"
            justifyContent="space-between"
            gap={6}
          >
            <view flexDirection="row" alignItems="center" gap={6} flexShrink={1} minWidth={0}>
              <label
                value={vm.tasksHeading}
                font={systemSemiboldFont(m.touch ? 13.5 : 12.5)}
                color={c.muted}
                numberOfLines={1}
              />
              {vm.busyCatalog && (
                <view class="oc-spin-ring" width={13} height={13} alignItems="center" justifyContent="center">
                  <Icon name="spinner" size={13} color={c.muted} />
                </view>
              )}
            </view>

            <view flexDirection="row" alignItems="center" gap={4}>
              {vm.activeFilterChip && (
                <view
                  class="oc-pill-button"
                  accessibilityId="oc-sidebar-active-filter-chip"
                  accessibilityLabel={vm.activeFilterChip}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("light");
                    if (vm.onClearActiveFilter) vm.onClearActiveFilter();
                    else this.toggleFilterMenu();
                  }}
                  height={m.touch ? 28 : 22}
                  paddingLeft={7}
                  paddingRight={6}
                  borderRadius={999}
                  backgroundColor={c.accentSoft}
                  flexDirection="row"
                  alignItems="center"
                  gap={4}
                >
                  <label value={vm.activeFilterChip} font={systemMediumFont(11)} color={c.accent} numberOfLines={1} />
                  <Icon name="close" size={10} color={c.accent} />
                </view>
              )}

              <view
                class="oc-ghost-button"
                accessibilityId="oc-sidebar-filter-trigger"
                accessibilityLabel={vm.filtersLabel}
                accessibilityCategory="button"
                accessibilityStateSelected={this.state.filterOpen || Boolean(vm.filterActive)}
                onTap={() => this.toggleFilterMenu()}
                width={m.touch ? 36 : 26}
                height={m.touch ? 36 : 26}
                borderRadius={m.radii.control - 1}
                backgroundColor={this.state.filterOpen ? c.navCurrent : undefined}
                alignItems="center"
                justifyContent="center"
              >
                <Icon
                  name="filter"
                  size={m.touch ? 16 : 14}
                  color={this.state.filterOpen || vm.filterActive ? c.accent : c.muted}
                />
              </view>
            </view>
          </view>

          {vm.showInlineSearch && (
            <view paddingLeft={8} paddingRight={8} paddingBottom={4}>
              <TextField
                id="oc-sidebar-inline-search"
                label={vm.searchPlaceholder}
                hideLabel={true}
                value={vm.searchQuery}
                placeholder={vm.searchPlaceholder}
                clearTitle={vm.clearSearchLabel}
                leadingIcon="search"
                touch={vm.touch}
                dark={dark}
                onChange={vm.onSearchChange}
              />
            </view>
          )}

          {/* 3. Single <scroll> Flat Task Stream */}
          <scroll class="oc-sidebar-task-scroll" flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0}>
            <view
              class="oc-sidebar-task-content"
              paddingLeft={TASK_STREAM_GUTTER}
              paddingRight={TASK_STREAM_GUTTER}
              paddingTop={2}
              paddingBottom={12}
              gap={8}
            >
              {vm.groupingNotice && (
                <view
                  paddingLeft={10}
                  paddingRight={10}
                  paddingTop={8}
                  paddingBottom={8}
                  borderRadius={m.radii.control}
                  backgroundColor={c.trackSubtle}
                >
                  <label value={vm.groupingNotice} font={m.fonts.detail} color={c.muted} numberOfLines={0} />
                </view>
              )}

              {vm.sections.forEach((section) => {
                <view key={section.key} class={section.id === "recent" ? "oc-sidebar-recent" : undefined} gap={2}>
                  {!section.flat && (
                    <view
                      class="oc-ghost-button"
                      accessibilityId={`oc-sidebar-section-${section.id}`}
                      accessibilityLabel={section.title}
                      accessibilityCategory="button"
                      accessibilityStateSelected={!section.collapsed}
                      onTap={() => {
                        triggerHaptic("selection");
                        vm.onToggleSection(section.key);
                      }}
                      minHeight={m.touch ? 40 : 28}
                      paddingLeft={8}
                      paddingRight={8}
                      borderRadius={m.radii.control - 1}
                      flexDirection="row"
                      alignItems="center"
                      gap={6}
                    >
                      {section.avatarSlot ? (
                        <custom-view webClass="OpenCraftNamedSlot" name={section.avatarSlot} minHeight={0} />
                      ) : (
                        <Icon name={section.icon} size={13.5} color={c.muted} />
                      )}
                      <label
                        value={section.title}
                        font={systemMediumFont(m.touch ? 13.5 : 12.5)}
                        color={c.muted}
                        flexShrink={1}
                        numberOfLines={1}
                      />
                      <Icon name={section.collapsed ? "chevronRight" : "chevronDown"} size={11.5} color={c.disabled} />
                      <view flexGrow={1} />
                      {Boolean(section.runningCount && section.runningCount > 0) && (
                        <view flexDirection="row" alignItems="center" gap={3}>
                          <view class="oc-spin-ring" width={11} height={11} alignItems="center" justifyContent="center">
                            <Icon name="spinner" size={11} color={c.accent} />
                          </view>
                          <label value={String(section.runningCount)} font={systemFont(11)} color={c.muted} />
                        </view>
                      )}
                      {Boolean(section.attentionCount && section.attentionCount > 0) && (
                        <view flexDirection="row" alignItems="center" gap={3}>
                          <view width={5.5} height={5.5} borderRadius={3} backgroundColor={c.warning} />
                          <label value={String(section.attentionCount)} font={systemFont(11)} color={c.muted} />
                        </view>
                      )}
                      {Boolean(section.unreadCount && section.unreadCount > 0) && (
                        <view flexDirection="row" alignItems="center" gap={3}>
                          <view width={5.5} height={5.5} borderRadius={3} backgroundColor={c.accent} />
                          <label value={String(section.unreadCount)} font={systemFont(11)} color={c.muted} />
                        </view>
                      )}
                    </view>
                  )}

                  {!section.collapsed &&
                    section.items.forEach((item) => {
                      if (item.kind === "subheading") {
                        <view
                          key={item.key}
                          paddingLeft={TASK_ROW_INSET}
                          paddingRight={8}
                          paddingTop={6}
                          paddingBottom={2}
                        >
                          <label
                            value={item.label}
                            font={systemMediumFont(m.touch ? 12 : 11.5)}
                            color={c.disabled}
                            accessibilityCategory="header"
                            numberOfLines={1}
                          />
                        </view>;
                        return;
                      }

                      if (item.kind === "draft") {
                        <view
                          key={item.key}
                          class="oc-settings-row oc-sidebar-row"
                          accessibilityId={`oc-sidebar-draft-${item.domId}`}
                          accessibilityLabel={item.title}
                          accessibilityCategory="button"
                          accessibilityStateSelected={item.active}
                          onTap={() => {
                            triggerHaptic("selection");
                            vm.onSelectDraft(item.draftKey);
                          }}
                          minHeight={m.touch ? 42 : 33}
                          paddingLeft={TASK_ROW_INSET}
                          paddingRight={10}
                          borderRadius={m.radii.control}
                          backgroundColor={item.active ? c.navCurrent : undefined}
                          flexDirection="row"
                          alignItems="center"
                          gap={8}
                        >
                          <Icon name="compose" size={14} color={item.active ? c.ink : c.muted} />
                          <label
                            value={item.title}
                            font={item.active ? systemMediumFont(m.touch ? 14 : 13) : systemFont(m.touch ? 14 : 13)}
                            color={c.ink}
                            flexGrow={1}
                            flexShrink={1}
                            numberOfLines={1}
                          />
                        </view>;
                        return;
                      }

                      if (item.kind === "child-overflow") {
                        <view
                          key={item.key}
                          class="oc-ghost-button"
                          accessibilityId={`oc-sidebar-overflow-${item.key}`}
                          accessibilityLabel={item.label}
                          accessibilityCategory="button"
                          onTap={() => {
                            triggerHaptic("light");
                            vm.onToggleSubtree(item.parentIdentity);
                          }}
                          minHeight={m.touch ? 36 : 26}
                          marginLeft={22}
                          paddingLeft={8}
                          paddingRight={8}
                          borderRadius={m.radii.control - 1}
                          flexDirection="row"
                          alignItems="center"
                          gap={5}
                        >
                          <Icon name={item.expanded ? "chevronDown" : "chevronRight"} size={11} color={c.muted} />
                          <label value={item.label} font={systemFont(12)} color={c.muted} numberOfLines={1} />
                        </view>;
                        return;
                      }

                      if (item.kind === "pagination") {
                        <view
                          key={item.key}
                          paddingRight={4}
                          paddingTop={2}
                          flexDirection="row"
                          alignItems="center"
                          gap={6}
                        >
                          {item.showMoreLabel && (
                            <view
                              class="oc-ghost-button"
                              accessibilityId={`oc-sidebar-more-${item.sectionId}`}
                              accessibilityLabel={item.showMoreLabel}
                              accessibilityCategory="button"
                              onTap={() => {
                                triggerHaptic("light");
                                vm.onShowMore(item.sectionId, item.projectKey);
                              }}
                              minHeight={m.touch ? 36 : 28}
                              paddingLeft={TASK_ROW_INSET}
                              paddingRight={8}
                              borderRadius={m.radii.control - 1}
                              justifyContent="center"
                            >
                              <label value={item.showMoreLabel} font={systemMediumFont(12)} color={c.muted} />
                            </view>
                          )}
                          {item.showLessLabel && (
                            <view
                              class="oc-ghost-button"
                              accessibilityId={`oc-sidebar-less-${item.sectionId}`}
                              accessibilityLabel={item.showLessLabel}
                              accessibilityCategory="button"
                              onTap={() => {
                                triggerHaptic("light");
                                vm.onShowLess(item.sectionId, item.projectKey);
                              }}
                              minHeight={m.touch ? 36 : 28}
                              paddingLeft={8}
                              paddingRight={8}
                              borderRadius={m.radii.control - 1}
                              justifyContent="center"
                            >
                              <label value={item.showLessLabel} font={systemFont(12)} color={c.disabled} />
                            </view>
                          )}
                        </view>;
                        return;
                      }

                      // Thread Row
                      const indent = Math.min(3, item.depth) * 14;
                      const menuOpen = vm.activeMenuRowKey === item.key;
                      const placement = item.badgeSlot?.placement;
                      const hasMetadataBadge = placement === "metadata";
                      const secondLine = [hasMetadataBadge ? undefined : item.stateLabel, item.subtitle]
                        .filter(Boolean).join(" · ");
                      const hasSecondLine = secondLine.length > 0;
                      const titleAccessory = placement === "title" || placement === "trailing";
                      const separateSubtitle = titleAccessory && hasSecondLine;
                      const touchActionLane = titleAccessory && m.touch;
                      const actionSize = touchActionLane ? 44 : m.touch ? 34 : 24;
                      const indicator = titleAccessory && (menuOpen || item.forking) ? "none" : item.indicator;
                      const selectThread = item.disabled ? undefined : () => {
                        triggerHaptic("selection");
                        vm.onSelectThread(item.hostId, item.threadId);
                      };

                      <view
                        key={item.key}
                        class={
                          menuOpen
                            ? "oc-settings-row oc-sidebar-row oc-row-menu-open"
                            : "oc-settings-row oc-sidebar-row"
                        }
                        marginLeft={indent}
                        minHeight={hasSecondLine ? (m.touch ? 50 : 40) : m.touch ? 42 : 33}
                        paddingLeft={TASK_ROW_INSET}
                        paddingRight={titleAccessory || item.hasActions ? 4 : 10}
                        paddingTop={hasSecondLine ? 4 : 2}
                        paddingBottom={hasSecondLine ? 4 : 2}
                        borderRadius={m.radii.control}
                        backgroundColor={item.selected || menuOpen ? c.navCurrent : undefined}
                        opacity={item.disabled ? 0.5 : 1}
                        flexDirection="row"
                        alignItems="center"
                        flexWrap={hasMetadataBadge || separateSubtitle ? "wrap" : undefined}
                        columnGap={4}
                        rowGap={0}
                      >
                        {item.badgeSlot && placement === "leading" && (
                          <custom-view webClass="OpenCraftNamedSlot" name={item.badgeSlot.name} minHeight={0} />
                        )}
                        <view
                          accessibilityId={`oc-sidebar-row-${item.domId}`}
                          accessibilityLabel={item.title}
                          accessibilityCategory="button"
                          accessibilityStateSelected={item.selected}
                          accessibilityStateDisabled={item.disabled}
                          onTap={selectThread}
                          flexGrow={1}
                          flexShrink={1}
                          flexBasis={0}
                          minWidth={0}
                          flexDirection="row"
                          alignItems="center"
                          gap={7}
                        >
                          {item.depth > 0 && <label value="↳" font={systemFont(11.5)} color={c.disabled} />}
                          {item.leadingEmoji ? (
                            <label value={item.leadingEmoji} font={systemFont(13)} color={c.ink} />
                          ) : item.leadingIcon ? (
                            <Icon
                              name={item.leadingIcon}
                              size={14}
                              color={item.leadingColor ?? (item.selected ? c.ink : c.muted)}
                            />
                          ) : item.privateScope ? (
                            <Icon name="lock" size={12.5} color={c.disabled} />
                          ) : null}

                          <view flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
                            <view flexDirection="row" alignItems="center" gap={5} minWidth={0}>
                              <label
                                value={item.title}
                                font={
                                  item.selected || item.indicator === "unread"
                                    ? systemMediumFont(m.touch ? 14 : 13)
                                    : systemFont(m.touch ? 14 : 13)
                                }
                                color={c.ink}
                                flexGrow={1}
                                flexShrink={1}
                                numberOfLines={1}
                              />
                              {item.hasSchedule && <Icon name="clock" size={12.5} color={c.muted} />}
                            </view>
                            {hasSecondLine && !separateSubtitle && (
                              <label
                                value={secondLine}
                                font={systemFont(m.touch ? 12 : 11.5)}
                                color={c.muted}
                                numberOfLines={1}
                              />
                            )}
                          </view>
                        </view>

                        {item.badgeSlot && titleAccessory && (
                          <custom-view webClass="OpenCraftNamedSlot" name={item.badgeSlot.name} minHeight={0} />
                        )}

                        <view
                          class={touchActionLane
                            ? "oc-sidebar-row-action-lane-touch"
                            : titleAccessory ? "oc-sidebar-row-action-lane" : undefined}
                          width={titleAccessory ? actionSize : undefined}
                          height={titleAccessory ? actionSize : undefined}
                          justifyContent={titleAccessory ? "center" : undefined}
                          flexDirection="row"
                          alignItems="center"
                          gap={2}
                          flexShrink={0}
                        >
                          {indicator === "running" ? (
                            <view
                              class="oc-spin-ring oc-sidebar-row-status"
                              width={16}
                              height={16}
                              alignItems="center"
                              justifyContent="center"
                            >
                              <Icon name="spinner" size={13.5} color={c.accent} />
                            </view>
                          ) : indicator === "goal" ? (
                            <view
                              class="oc-goal-pulse oc-sidebar-row-status"
                              width={16}
                              height={16}
                              alignItems="center"
                              justifyContent="center"
                            >
                              <Icon name="target" size={14} color={c.muted} />
                            </view>
                          ) : indicator === "attention" ? (
                            <view class="oc-sidebar-row-status" width={14} height={14} alignItems="center" justifyContent="center">
                              <view width={6} height={6} borderRadius={3} backgroundColor={c.warning} />
                            </view>
                          ) : indicator === "unread" ? (
                            <view class="oc-sidebar-row-status" width={14} height={14} alignItems="center" justifyContent="center">
                              <view width={6} height={6} borderRadius={3} backgroundColor={c.accent} />
                            </view>
                          ) : null}

                          {item.hasActions && !item.disabled && (
                            <view
                              class={touchActionLane || item.forking
                                ? "oc-ghost-button oc-sidebar-row-more oc-sidebar-row-more-visible"
                                : "oc-ghost-button oc-sidebar-row-more"}
                              accessibilityId={`oc-sidebar-row-more-${item.domId}`}
                              accessibilityLabel={item.title}
                              accessibilityCategory="button"
                              onTap={() => {
                                triggerHaptic("light");
                                vm.onOpenRowMenu(item.key);
                              }}
                              position={titleAccessory ? "absolute" : undefined}
                              width={actionSize}
                              height={actionSize}
                              borderRadius={6}
                              alignItems="center"
                              justifyContent="center"
                            >
                              {item.forking ? (
                                <view class="oc-spin-ring" width={13} height={13}>
                                  <Icon name="spinner" size={13} color={c.muted} />
                                </view>
                              ) : (
                                <Icon name="more" size={14} color={c.muted} />
                              )}
                            </view>
                          )}
                        </view>
                        {separateSubtitle && (
                          <label
                            value={secondLine}
                            font={systemFont(m.touch ? 12 : 11.5)}
                            color={c.muted}
                            width="100%"
                            numberOfLines={1}
                            onTap={selectThread}
                          />
                        )}
                        {item.badgeSlot && hasMetadataBadge && (
                          <view width="100%" flexDirection="row" alignItems="center" gap={4}>
                            <custom-view webClass="OpenCraftNamedSlot" name={item.badgeSlot.name} minHeight={0} />
                            {item.stateLabel && (
                              <label
                                value={item.stateLabel}
                                font={systemFont(m.touch ? 12 : 11.5)}
                                color={c.muted}
                                flexShrink={1}
                                numberOfLines={1}
                              />
                            )}
                          </view>
                        )}
                      </view>;
                    })}
                </view>;
              })}

              {vm.emptyText && (
                <view paddingTop={28} paddingBottom={24} paddingLeft={16} paddingRight={16} alignItems="center" gap={6}>
                  <Icon name={vm.accessScope === "private" ? "lock" : "sidebarEmpty"} size={20} color={c.disabled} />
                  <label
                    value={vm.emptyText}
                    font={m.fonts.detail}
                    color={c.muted}
                    textAlign="center"
                    numberOfLines={0}
                  />
                </view>
              )}

              {vm.catalogFeedbacks.forEach((fb) => {
                <view
                  key={fb.key}
                  paddingLeft={10}
                  paddingRight={10}
                  paddingTop={8}
                  paddingBottom={8}
                  borderRadius={m.radii.control}
                  backgroundColor={c.trackSubtle}
                  borderWidth={0.5}
                  borderColor={c.border}
                  flexDirection="row"
                  alignItems="center"
                  justifyContent="space-between"
                  gap={8}
                >
                  <label
                    value={fb.message}
                    font={systemFont(11.5)}
                    color={c.muted}
                    flexGrow={1}
                    flexShrink={1}
                    numberOfLines={0}
                  />
                  {fb.retryLabel && (
                    <view
                      class="oc-pill-button"
                      accessibilityId={`oc-sidebar-retry-${fb.key}`}
                      accessibilityLabel={fb.retryLabel}
                      accessibilityCategory="button"
                      onTap={() => {
                        triggerHaptic("light");
                        vm.onRetryCatalog(fb.hostId, fb.isDiscovery);
                      }}
                      paddingLeft={8}
                      paddingRight={8}
                      height={24}
                      borderRadius={6}
                      backgroundColor={c.surface}
                      borderWidth={0.5}
                      borderColor={c.border}
                      alignItems="center"
                      justifyContent="center"
                    >
                      <label value={fb.retryLabel} font={systemMediumFont(11.5)} color={c.ink} />
                    </view>
                  )}
                </view>;
              })}
            </view>
          </scroll>
        </view>
      )}

      {/* 4. UNIFIED FOOTER: Agent Usage Row + Plan 2 Spring 4-Icon Dock & Settings/Account */}
      {(showUsageRow || showDesktopDock) && (
        <view width="100%" flexShrink={0}>
          <view height={0.5} backgroundColor={c.border} />

          {showUsageRow && vm.usage && (
            <view
              paddingLeft={TASK_STREAM_GUTTER}
              paddingRight={8}
              paddingTop={4}
              paddingBottom={showDesktopDock ? 2 : 6}
            >
              <view
                class="oc-settings-row"
                accessibilityId="oc-token-usage-disclosure"
                accessibilityLabel={`${vm.usage.title} ${vm.usage.summary}`}
                accessibilityCategory="button"
                accessibilityStateSelected={vm.usage.open}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.usage?.onToggleOpen();
                }}
                width="100%"
                minHeight={m.touch ? 38 : 30}
                paddingLeft={TASK_ROW_INSET}
                paddingRight={8}
                borderRadius={m.radii.control}
                backgroundColor={vm.usage.open ? c.navCurrent : undefined}
                flexDirection="row"
                alignItems="center"
                gap={7}
              >
                <label
                  value={vm.usage.title}
                  font={systemFont(m.touch ? 13.5 : 12.5)}
                  color={vm.usage.open ? c.ink : c.muted}
                  flexGrow={1}
                  flexShrink={1}
                  numberOfLines={1}
                />
                <Icon name="gauge" size={14} color={vm.usage.open ? c.ink : c.muted} />
                <label
                  value={vm.usage.summary}
                  font={systemMediumFont(11.5)}
                  color={vm.usage.warning ? c.warning : c.muted}
                />
                <Icon name={vm.usage.open ? "chevronDown" : "chevronUp"} size={11.5} color={c.muted} />
              </view>
            </view>
          )}

          {showDesktopDock && vm.dock && (
            <view
              paddingLeft={8}
              paddingRight={8}
              paddingTop={4}
              paddingBottom={4}
              flexDirection="row"
              alignItems="center"
              justifyContent="space-between"
              gap={8}
            >
              {/* Left Spring-Sliding Dock Track (Exact 1:1 metrics with SidebarDockSurface) */}
              <view
                class="oc-dock-track"
                accessibilityId="oc-sidebar-dock"
                accessibilityLabel={vm.dock.label}
                height={m.sizes.dockHeight}
                flexDirection="row"
                alignItems="center"
                gap={8}
              >
                {vm.dock.items.length > 0 && (
                  <view
                    class="oc-dock-thumb"
                    position="absolute"
                    top={0}
                    left={0}
                    width={m.sizes.dockHeight}
                    height={m.sizes.dockHeight}
                    translationX={
                      Math.max(0, Math.min(vm.dock.items.length - 1, this.state.displayedDockIndex)) *
                      (m.sizes.dockHeight + 8)
                    }
                    borderRadius={m.sizes.dockRadius}
                    backgroundColor={c.navCurrent}
                    opacity={this.resolveDockIndex() >= 0 ? 1 : 0}
                    scaleX={this.resolveDockIndex() >= 0 ? 1 : 0.88}
                    scaleY={this.resolveDockIndex() >= 0 ? 1 : 0.88}
                    accessibilityNavigation="ignored"
                  />
                )}
                {vm.dock.items.forEach((item, index) => {
                  const selected = item.id === vm.dock?.activeId;
                  <view
                    key={item.id}
                    class="oc-dock-item"
                    accessibilityId={`oc-sidebar-dock-${item.id}`}
                    accessibilityLabel={item.title}
                    accessibilityCategory="button"
                    accessibilityStateSelected={selected}
                    onTap={() => this.selectDockItem(index, item.id)}
                    width={m.sizes.dockHeight}
                    height={m.sizes.dockHeight}
                    borderRadius={m.sizes.dockRadius}
                    justifyContent="center"
                    alignItems="center"
                  >
                    <view width={24} height={24} justifyContent="center" alignItems="center">
                      <Icon name={item.icon} size={m.touch ? 23 : 20} color={selected ? c.ink : c.muted} />
                      {item.badge && (
                        <view
                          position="absolute"
                          top={-3}
                          right={-5}
                          paddingLeft={3.5}
                          paddingRight={3.5}
                          minWidth={13}
                          height={13}
                          borderRadius={7}
                          backgroundColor={c.accent}
                          justifyContent="center"
                          alignItems="center"
                        >
                          <label value={item.badge} font={systemSemiboldFont(8.5)} color={c.accentForeground} />
                        </view>
                      )}
                    </view>
                  </view>;
                })}
              </view>

              {/* Right Companion Orbs: Updates (optional) + Settings + Account */}
              <view flexDirection="row" alignItems="center" gap={4}>
                {vm.dock.updateNoticeTitle && vm.dock.onOpenUpdates && (
                  <view
                    class="oc-dock-item"
                    accessibilityId="oc-sidebar-dock-updates"
                    accessibilityLabel={vm.dock.updateNoticeTitle}
                    accessibilityCategory="button"
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.dock?.onOpenUpdates?.();
                    }}
                    width={m.sizes.dockHeight}
                    height={m.sizes.dockHeight}
                    borderRadius={m.sizes.dockRadius}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <view width={24} height={24} alignItems="center" justifyContent="center">
                      <Icon name="refresh" size={m.touch ? 23 : 20} color={c.accent} />
                      <view
                        position="absolute"
                        top={0}
                        right={0}
                        width={6.5}
                        height={6.5}
                        borderRadius={3.5}
                        backgroundColor={c.accent}
                      />
                    </view>
                  </view>
                )}

                <view
                  class="oc-dock-item"
                  accessibilityId="oc-sidebar-dock-settings"
                  accessibilityLabel={vm.dock.settingsLabel}
                  accessibilityCategory="button"
                  accessibilityStateSelected={Boolean(vm.dock.settingsActive)}
                  onTap={() => {
                    triggerHaptic("selection");
                    this.setState({ filterOpen: false, accountOpen: false });
                    vm.dock?.onOpenSettings();
                  }}
                  width={m.sizes.dockHeight}
                  height={m.sizes.dockHeight}
                  borderRadius={m.sizes.dockRadius}
                  backgroundColor={vm.dock.settingsActive ? c.navCurrent : undefined}
                  alignItems="center"
                  justifyContent="center"
                >
                  <view width={24} height={24} alignItems="center" justifyContent="center">
                    <Icon name="gear" size={m.touch ? 23 : 20} color={vm.dock.settingsActive ? c.ink : c.muted} />
                  </view>
                </view>

                {vm.dock.account && (
                  <view
                    class="oc-dock-item"
                    accessibilityId="oc-sidebar-dock-account"
                    accessibilityLabel={vm.dock.account.label}
                    accessibilityCategory="button"
                    accessibilityStateSelected={this.state.accountOpen}
                    onTap={() => this.toggleAccountMenu()}
                    width={m.sizes.dockHeight}
                    height={m.sizes.dockHeight}
                    borderRadius={m.sizes.dockRadius}
                    backgroundColor={this.state.accountOpen ? c.navCurrent : undefined}
                    alignItems="center"
                    justifyContent="center"
                  >
                    {vm.dock.account.anonymous ? (
                      <Icon name="login" size={m.touch ? 20 : 18} color={c.muted} />
                    ) : vm.dock.account.avatarUrl &&
                      this.state.failedAccountAvatarUrl !== vm.dock.account.avatarUrl ? (
                      <image
                        src={vm.dock.account.avatarUrl}
                        width={m.touch ? 26 : 22}
                        height={m.touch ? 26 : 22}
                        borderRadius={999}
                        objectFit="cover"
                        onAssetLoad={(loaded: boolean) => {
                          const avatarUrl = vm.dock?.account?.avatarUrl;
                          if (!loaded && avatarUrl && this.state.failedAccountAvatarUrl !== avatarUrl) {
                            this.setState({ failedAccountAvatarUrl: avatarUrl });
                          }
                        }}
                      />
                    ) : (
                      <view
                        width={m.touch ? 26 : 22}
                        height={m.touch ? 26 : 22}
                        borderRadius={999}
                        backgroundColor={c.primaryButton}
                        alignItems="center"
                        justifyContent="center"
                      >
                        <label
                          value={vm.dock.account.avatarInitial || "U"}
                          font={systemSemiboldFont(m.touch ? 12 : 11)}
                          color={c.primaryButtonForeground}
                        />
                      </view>
                    )}
                  </view>
                )}
              </view>
            </view>
          )}
        </view>
      )}

      {/* =================================================================== */}
      {/* 5. SHARED SINGLE-ROOT LIQUID GLASS OVERLAYS (Zero Clipping!)        */}
      {/* =================================================================== */}

      {/* 5A. Unclipped Agent Limits Glass Card */}
      {vm.usage && vm.usage.open && (
        <view
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          zIndex={55}
          justifyContent="flex-end"
          paddingLeft={8}
          paddingRight={8}
          paddingBottom={dockRowReserve + 4}
        >
          <view
            position="absolute"
            top={0}
            left={0}
            right={0}
            bottom={0}
            onTap={() => vm.usage?.onToggleOpen()}
            accessibilityNavigation="ignored"
          />
          <glass
            class={glassClass}
            width="100%"
            borderRadius={m.radii.card - 2}
            glassStyle="regular"
            glassTintColor={c.glassTint}
            borderWidth={0.5}
            borderColor={c.glassBorder}
            boxShadow={dark ? "complex 0 10 28 rgba(0, 0, 0, 0.36)" : "complex 0 8 24 rgba(24, 24, 28, 0.12)"}
            padding={10}
            gap={9}
            opacity={this.state.usageCardVisible ? 1 : 0}
          >
            {vm.usage.machines &&
              vm.usage.machines.length > 1 &&
              vm.usage.selectedMachineId &&
              vm.usage.onSelectMachine && (
                <SegmentedControl
                  id="oc-usage-machines"
                  label={vm.usage.machineLabel ?? vm.usage.title}
                  value={vm.usage.selectedMachineId}
                  options={vm.usage.machines}
                  compact={true}
                  touch={vm.touch}
                  dark={dark}
                  onChange={(id) => vm.usage?.onSelectMachine?.(id)}
                />
              )}

            <view flexDirection="row" alignItems="center" gap={6}>
              <view flexGrow={1} flexBasis={0} minWidth={0}>
                <SegmentedControl
                  id="oc-usage-providers"
                  label={vm.usage.providerLabel}
                  value={vm.usage.selectedProviderId}
                  options={vm.usage.providers}
                  compact={true}
                  touch={vm.touch}
                  dark={dark}
                  onChange={(id) => vm.usage?.onSelectProvider(id)}
                />
              </view>
              <view
                class="oc-pill-button"
                accessibilityId="oc-usage-refresh"
                accessibilityLabel={vm.usage.refreshLabel}
                accessibilityCategory="button"
                accessibilityStateDisabled={vm.usage.refreshDisabled}
                onTap={
                  vm.usage.refreshDisabled
                    ? undefined
                    : () => {
                        triggerHaptic("light");
                        vm.usage?.onRefresh();
                      }
                }
                width={m.touch ? 32 : 28}
                height={m.touch ? 32 : 28}
                borderRadius={m.radii.control - 1}
                backgroundColor={c.trackSoft}
                borderWidth={0.5}
                borderColor={c.border}
                opacity={vm.usage.refreshDisabled ? 0.45 : 1}
                alignItems="center"
                justifyContent="center"
              >
                <Icon name="refresh" size={13} color={c.muted} />
              </view>
            </view>

            {(vm.usage.planText || vm.usage.accountText) && (
              <view
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                gap={8}
                paddingLeft={2}
                paddingRight={2}
              >
                {vm.usage.planText && (
                  <view
                    paddingLeft={6}
                    paddingRight={6}
                    height={18}
                    borderRadius={5}
                    backgroundColor={c.trackSoft}
                    alignItems="center"
                    justifyContent="center"
                  >
                    <label value={vm.usage.planText} font={systemSemiboldFont(10.5)} color={c.ink} />
                  </view>
                )}
                {vm.usage.accountText && (
                  <label
                    value={vm.usage.accountText}
                    font={systemFont(11)}
                    color={c.muted}
                    flexShrink={1}
                    numberOfLines={1}
                  />
                )}
              </view>
            )}

            {vm.usage.statusMessage && (
              <label
                value={vm.usage.statusMessage}
                font={m.fonts.detail}
                color={c.muted}
                marginLeft={2}
                marginRight={2}
                numberOfLines={0}
              />
            )}

            {vm.usage.windows.forEach((win) => {
              <view key={win.id} gap={3} paddingLeft={2} paddingRight={2}>
                <ProgressBar
                  id={`oc-usage-win-${win.id}`}
                  label={win.label}
                  progress={win.progress}
                  detail={win.percentText}
                  tone={win.warning ? "warning" : "accent"}
                  touch={vm.touch}
                  dark={dark}
                />
                <view flexDirection="row" justifyContent="space-between" gap={6}>
                  <label value={win.resetText} font={systemFont(10.5)} color={c.muted} numberOfLines={1} />
                  {win.costText && (
                    <label value={win.costText} font={systemFont(10.5)} color={c.muted} numberOfLines={1} />
                  )}
                </view>
              </view>;
            })}

            {vm.usage.conversationHeading && (
              <view
                borderRadius={m.radii.control}
                backgroundColor={c.trackSubtle}
                borderWidth={0.5}
                borderColor={c.border}
                padding={8}
                gap={5}
              >
                <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={6}>
                  <label value={vm.usage.conversationHeading} font={systemSemiboldFont(11.5)} color={c.ink} />
                  {vm.usage.conversationProvider && (
                    <label value={vm.usage.conversationProvider} font={systemFont(10.5)} color={c.muted} />
                  )}
                </view>
                {vm.usage.contextProgress !== undefined && vm.usage.contextLabel ? (
                  <ProgressBar
                    id="oc-usage-context"
                    label={vm.usage.contextLabel}
                    progress={vm.usage.contextProgress}
                    detail={vm.usage.contextDetail}
                    touch={vm.touch}
                    dark={dark}
                  />
                ) : vm.usage.conversationFallback ? (
                  <label
                    value={vm.usage.conversationFallback}
                    font={systemFont(11)}
                    color={c.muted}
                    numberOfLines={0}
                  />
                ) : null}

                {vm.usage.metrics.length > 0 && (
                  <view gap={3} marginTop={2}>
                    {vm.usage.metrics.forEach((metric) => {
                      <view key={metric.label} flexDirection="row" justifyContent="space-between" gap={8}>
                        <label value={metric.label} font={systemFont(11)} color={c.muted} />
                        <label value={metric.value} font={systemSemiboldFont(11)} color={c.ink} />
                      </view>;
                    })}
                  </view>
                )}
              </view>
            )}

            {vm.usage.observedAtText && (
              <label value={vm.usage.observedAtText} font={systemFont(10.5)} color={c.muted} marginLeft={2} />
            )}

            {vm.usage.viewAllLabel && vm.usage.onViewAll && (
              <view
                class="oc-settings-row"
                accessibilityId="oc-usage-view-all"
                accessibilityLabel={vm.usage.viewAllLabel}
                accessibilityCategory="button"
                onTap={() => {
                  triggerHaptic("selection");
                  vm.usage?.onToggleOpen();
                  vm.usage?.onViewAll?.();
                }}
                minHeight={30}
                paddingLeft={8}
                paddingRight={8}
                borderRadius={m.radii.control}
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                gap={6}
              >
                <view flexDirection="row" alignItems="center" gap={6} flexGrow={1} flexShrink={1} minWidth={0}>
                  <Icon name="gauge" size={13} color={c.accent} />
                  <label
                    value={vm.usage.viewAllLabel}
                    font={systemMediumFont(12)}
                    color={c.accent}
                    flexShrink={1}
                    numberOfLines={1}
                  />
                </view>
                <Icon name="chevronRight" size={12} color={c.accent} />
              </view>
            )}
          </glass>
        </view>
      )}

      {/* 5B. Progressive Filter Glass Popover */}
      {this.state.filterOpen && (
        <view
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          zIndex={65}
          paddingLeft={8}
          paddingRight={8}
          paddingTop={vm.topEntries.length > 0 || vm.showNewTask ? 120 : 42}
        >
          <view
            position="absolute"
            top={0}
            left={0}
            right={0}
            bottom={0}
            onTap={() => {
              this.setState({ filterOpen: false });
              this.viewModel.onOverlayOpenChange?.(this.state.accountOpen);
            }}
            accessibilityNavigation="ignored"
          />
          <glass
            class={`${glassClass} oc-sidebar-popover`}
            accessibilityId="oc-sidebar-filter-popover"
            accessibilityLabel={vm.filtersLabel}
            width="100%"
            borderRadius={m.radii.card - 2}
            glassStyle="regular"
            glassTintColor={c.glassTint}
            borderWidth={0.5}
            borderColor={c.glassBorder}
            boxShadow={dark ? "complex 0 12 30 rgba(0, 0, 0, 0.38)" : "complex 0 10 26 rgba(24, 24, 28, 0.14)"}
            padding={10}
            gap={10}
          >
            {/* Scope Segmented Control (Recent vs Private) */}
            <view gap={5}>
              <label value={vm.scopeLabel} font={systemSemiboldFont(11.5)} color={c.muted} marginLeft={2} />
              <SegmentedControl
                id="oc-sidebar-scope-segment"
                label={vm.scopeLabel}
                value={vm.accessScope}
                options={[
                  { id: "recent", title: vm.recentScopeLabel },
                  { id: "private", title: vm.privateScopeLabel },
                ]}
                compact={true}
                touch={vm.touch}
                dark={dark}
                onChange={(next) => {
                  vm.onChangeAccessScope(next === "private" ? "private" : "recent");
                }}
              />
            </view>

            {(vm.recentHistoryMoreLabel || vm.recentHistoryLessLabel) && (
              <view gap={2}>
                <view height={0.5} backgroundColor={c.border} marginBottom={3} />
                {([
                  ["more", vm.recentHistoryMoreLabel, vm.onShowMore],
                  ["less", vm.recentHistoryLessLabel, vm.onShowLess],
                ] as const).forEach(([id, label, action]) => {
                  if (!label) return;
                  <view
                    key={id}
                    class="oc-settings-row"
                    accessibilityId={`oc-sidebar-recent-${id}`}
                    accessibilityLabel={label}
                    accessibilityCategory="button"
                    onTap={() => {
                      triggerHaptic("light");
                      this.setState({ filterOpen: false });
                      action("recent");
                    }}
                    minHeight={m.touch ? 44 : 30}
                    paddingLeft={8}
                    paddingRight={8}
                    borderRadius={m.radii.control - 1}
                    justifyContent="center"
                  >
                    <label value={label} font={systemFont(12.5)} color={c.ink} />
                  </view>;
                })}
              </view>
            )}

            {/* Optional Grouping Modes & Participation Toggle */}
            {vm.groupingModes && vm.groupingModes.length > 0 && vm.onSelectGroupingMode && (
              <view gap={3}>
                <view height={0.5} backgroundColor={c.border} marginBottom={3} />
                {vm.groupingModeHeading && (
                  <label
                    value={vm.groupingModeHeading}
                    font={systemSemiboldFont(11.5)}
                    color={c.muted}
                    marginLeft={4}
                  />
                )}
                {vm.groupingModes.forEach((opt) => {
                  const checked = vm.activeGroupingMode === opt.id;
                  <view
                    key={opt.id}
                    class="oc-settings-row"
                    accessibilityId={`oc-sidebar-group-mode-${opt.id}`}
                    accessibilityLabel={opt.label}
                    accessibilityCategory="button"
                    accessibilityStateSelected={checked}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onSelectGroupingMode?.(opt.id);
                      this.setState({ filterOpen: false });
                    }}
                    minHeight={m.touch ? 36 : 30}
                    paddingLeft={8}
                    paddingRight={8}
                    borderRadius={m.radii.control - 1}
                    flexDirection="row"
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    <label value={opt.label} font={systemFont(12.5)} color={c.ink} numberOfLines={1} />
                    {checked && <Icon name="check" size={13} color={c.accent} />}
                  </view>;
                })}
              </view>
            )}

            {vm.participationFilterLabel && vm.onToggleParticipationFilter && (
              <view
                paddingLeft={4}
                paddingRight={4}
                flexDirection="row"
                alignItems="center"
                justifyContent="space-between"
                gap={8}
              >
                <label
                  value={vm.participationFilterLabel}
                  font={systemFont(12.5)}
                  color={c.ink}
                  flexShrink={1}
                  numberOfLines={1}
                />
                <Toggle
                  id="oc-sidebar-participation-toggle"
                  label={vm.participationFilterLabel}
                  value={Boolean(vm.participationFilterEnabled)}
                  touch={vm.touch}
                  dark={dark}
                  onChange={() => vm.onToggleParticipationFilter?.()}
                />
              </view>
            )}

            {/* Server Filter Radios */}
            {vm.serverOptions.length > 1 && (
              <view gap={2}>
                <view height={0.5} backgroundColor={c.border} marginBottom={4} />
                <label value={vm.serverFilterHeading} font={systemSemiboldFont(11.5)} color={c.muted} marginLeft={4} />
                {vm.serverOptions.forEach((srv) => {
                  const selected = vm.selectedServerId === srv.id;
                  <view
                    key={srv.id || "__all__"}
                    class="oc-settings-row"
                    accessibilityId={`oc-sidebar-server-${srv.id || "all"}`}
                    accessibilityLabel={srv.label}
                    accessibilityCategory="button"
                    accessibilityStateSelected={selected}
                    onTap={() => {
                      triggerHaptic("selection");
                      vm.onSelectServerFilter(srv.id);
                      this.setState({ filterOpen: false });
                    }}
                    minHeight={m.touch ? 36 : 30}
                    paddingLeft={8}
                    paddingRight={8}
                    borderRadius={m.radii.control - 1}
                    flexDirection="row"
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    <label value={srv.label} font={systemFont(12.5)} color={c.ink} flexShrink={1} numberOfLines={1} />
                    {selected && <Icon name="check" size={13} color={c.accent} />}
                  </view>;
                })}
              </view>
            )}

          </glass>
        </view>
      )}

      {/* 5C. Account / Sign-in Popover */}
      {this.state.accountOpen && vm.dock?.account && (
        <view
          position="absolute"
          top={0}
          left={0}
          right={0}
          bottom={0}
          zIndex={68}
          justifyContent="flex-end"
          paddingLeft={8}
          paddingRight={8}
          paddingBottom={(m.touch ? 56 : 50) + 4}
        >
          <view
            position="absolute"
            top={0}
            left={0}
            right={0}
            bottom={0}
            onTap={() => {
              this.setState({ accountOpen: false });
              this.viewModel.onOverlayOpenChange?.(this.state.filterOpen);
            }}
            accessibilityNavigation="ignored"
          />
          <glass
            class={`${glassClass} oc-sidebar-popover`}
            accessibilityId="oc-sidebar-account-popover"
            accessibilityLabel={vm.dock.account.label}
            width="100%"
            borderRadius={m.radii.card - 2}
            glassStyle="regular"
            glassTintColor={c.glassTint}
            borderWidth={0.5}
            borderColor={c.glassBorder}
            boxShadow={dark ? "complex 0 12 30 rgba(0, 0, 0, 0.38)" : "complex 0 10 26 rgba(24, 24, 28, 0.14)"}
            padding={8}
            gap={4}
          >
            {vm.dock.account.anonymous ? (
              <view gap={4}>
                {vm.dock.account.signInError && (
                  <view paddingLeft={8} paddingRight={8} paddingTop={4}>
                    <label
                      value={vm.dock.account.signInError}
                      font={systemFont(12)}
                      color={c.danger}
                      numberOfLines={0}
                    />
                  </view>
                )}
                {(vm.dock.account.signInOptions ?? []).length > 0 ? (
                  (vm.dock.account.signInOptions ?? []).forEach((opt) => {
                    <view
                      key={opt.id}
                      class="oc-settings-row"
                      accessibilityId={`oc-sidebar-signin-${opt.id}`}
                      accessibilityLabel={opt.label}
                      accessibilityCategory="button"
                      accessibilityStateDisabled={vm.dock?.account?.signInPending}
                      onTap={() => {
                        triggerHaptic("selection");
                        this.setState({ accountOpen: false });
                        vm.dock?.account?.onSelectSignInOption?.(opt.id);
                      }}
                      minHeight={m.touch ? 42 : 36}
                      paddingLeft={10}
                      paddingRight={10}
                      borderRadius={m.radii.control - 1}
                      justifyContent="center"
                      gap={2}
                    >
                      <label value={opt.label} font={systemMediumFont(13)} color={c.ink} />
                      {opt.description && (
                        <label value={opt.description} font={systemFont(11.5)} color={c.muted} numberOfLines={2} />
                      )}
                    </view>;
                  })
                ) : (
                  <view
                    class="oc-settings-row"
                    accessibilityId="oc-sidebar-signin-open"
                    accessibilityLabel={vm.dock.account.label}
                    accessibilityCategory="button"
                    onTap={() => {
                      triggerHaptic("selection");
                      this.setState({ accountOpen: false });
                      vm.dock?.account?.onOpenAccount();
                    }}
                    minHeight={m.touch ? 40 : 34}
                    paddingLeft={10}
                    paddingRight={10}
                    borderRadius={m.radii.control - 1}
                    flexDirection="row"
                    alignItems="center"
                    gap={8}
                  >
                    <Icon name="login" size={15} color={c.muted} />
                    <label value={vm.dock.account.label} font={systemMediumFont(13)} color={c.ink} />
                  </view>
                )}
                <view height={0.5} backgroundColor={c.border} marginTop={2} marginBottom={2} />
                <view
                  class="oc-settings-row"
                  accessibilityId="oc-sidebar-account-settings"
                  accessibilityLabel={vm.dock.account.settingsActionLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    this.setState({ accountOpen: false });
                    vm.dock?.onOpenSettings();
                  }}
                  minHeight={m.touch ? 38 : 32}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={m.radii.control - 1}
                  flexDirection="row"
                  alignItems="center"
                  gap={8}
                >
                  <Icon name="gear" size={15} color={c.muted} />
                  <label value={vm.dock.account.settingsActionLabel} font={systemFont(13)} color={c.ink} />
                </view>
              </view>
            ) : (
              <view gap={3}>
                <view
                  class="oc-settings-row"
                  accessibilityId="oc-sidebar-account-identity"
                  accessibilityLabel={vm.dock.account.label}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    this.setState({ accountOpen: false });
                    vm.dock?.account?.onOpenAccount();
                  }}
                  paddingLeft={10}
                  paddingRight={10}
                  paddingTop={8}
                  paddingBottom={8}
                  borderRadius={m.radii.control - 1}
                  flexDirection="row"
                  alignItems="center"
                  gap={10}
                >
                  {vm.dock.account.avatarUrl &&
                  this.state.failedAccountAvatarUrl !== vm.dock.account.avatarUrl ? (
                    <image
                      src={vm.dock.account.avatarUrl}
                      width={28}
                      height={28}
                      borderRadius={14}
                      objectFit="cover"
                      onAssetLoad={(loaded: boolean) => {
                        const avatarUrl = vm.dock?.account?.avatarUrl;
                        if (!loaded && avatarUrl && this.state.failedAccountAvatarUrl !== avatarUrl) {
                          this.setState({ failedAccountAvatarUrl: avatarUrl });
                        }
                      }}
                    />
                  ) : (
                    <view
                      width={28}
                      height={28}
                      borderRadius={14}
                      backgroundColor={c.primaryButton}
                      alignItems="center"
                      justifyContent="center"
                    >
                      <label
                        value={vm.dock.account.avatarInitial || "U"}
                        font={systemSemiboldFont(12.5)}
                        color={c.primaryButtonForeground}
                      />
                    </view>
                  )}
                  <view flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
                    <label
                      value={vm.dock.account.label}
                      font={systemSemiboldFont(13)}
                      color={c.ink}
                      numberOfLines={1}
                    />
                    {vm.dock.account.planLabel && (
                      <label
                        value={vm.dock.account.planLabel}
                        font={systemFont(11.5)}
                        color={c.muted}
                        numberOfLines={1}
                      />
                    )}
                  </view>
                </view>

                {vm.dock.account.usageText && (
                  <view
                    paddingLeft={10}
                    paddingRight={10}
                    paddingTop={4}
                    paddingBottom={4}
                    flexDirection="row"
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    <Icon name="gauge" size={14} color={c.muted} />
                    <label value={vm.dock.account.usageText} font={systemFont(12)} color={c.muted} />
                  </view>
                )}

                <view height={0.5} backgroundColor={c.border} marginTop={2} marginBottom={2} />

                <view
                  class="oc-settings-row"
                  accessibilityId="oc-sidebar-account-manage"
                  accessibilityLabel={vm.dock.account.accountActionLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    this.setState({ accountOpen: false });
                    vm.dock?.account?.onOpenAccount();
                  }}
                  minHeight={m.touch ? 38 : 32}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={m.radii.control - 1}
                  flexDirection="row"
                  alignItems="center"
                  gap={8}
                >
                  <Icon name="user" size={15} color={c.muted} />
                  <label value={vm.dock.account.accountActionLabel} font={systemFont(13)} color={c.ink} />
                </view>

                <view
                  class="oc-settings-row"
                  accessibilityId="oc-sidebar-account-open-settings"
                  accessibilityLabel={vm.dock.account.settingsActionLabel}
                  accessibilityCategory="button"
                  onTap={() => {
                    triggerHaptic("selection");
                    this.setState({ accountOpen: false });
                    vm.dock?.onOpenSettings();
                  }}
                  minHeight={m.touch ? 38 : 32}
                  paddingLeft={10}
                  paddingRight={10}
                  borderRadius={m.radii.control - 1}
                  flexDirection="row"
                  alignItems="center"
                  gap={8}
                >
                  <Icon name="gear" size={15} color={c.muted} />
                  <label value={vm.dock.account.settingsActionLabel} font={systemFont(13)} color={c.ink} />
                </view>

                {vm.dock.account.signOutActionLabel && vm.dock.account.onSignOut && (
                  <view
                    class="oc-settings-row"
                    accessibilityId="oc-sidebar-account-signout"
                    accessibilityLabel={vm.dock.account.signOutActionLabel}
                    accessibilityCategory="button"
                    accessibilityStateDisabled={vm.dock.account.signingOut}
                    onTap={() => {
                      triggerHaptic("medium");
                      this.setState({ accountOpen: false });
                      vm.dock?.account?.onSignOut?.();
                    }}
                    minHeight={m.touch ? 38 : 32}
                    paddingLeft={10}
                    paddingRight={10}
                    borderRadius={m.radii.control - 1}
                    flexDirection="row"
                    alignItems="center"
                    gap={8}
                  >
                    <Icon name="logout" size={15} color={c.danger} />
                    <label value={vm.dock.account.signOutActionLabel} font={systemFont(13)} color={c.danger} />
                  </view>
                )}
              </view>
            )}
          </glass>
        </view>
      )}

      {/* 5D. Shared Single-Instance Row Actions Overlay */}
      {vm.activeMenuRowKey &&
        vm.activeMenuActions &&
        vm.activeMenuActions.length > 0 &&
        (m.touch ? (
          <ActionSheet
            id="oc-sidebar-row-action-sheet"
            title={vm.activeMenuRowTitle}
            actions={vm.activeMenuActions.map((act): ActionSheetAction => ({
              id: act.id,
              title: act.title,
              destructive: act.destructive,
              disabled: act.disabled,
              onPress: () => vm.onInvokeRowAction(act.id),
            }))}
            cancelTitle={vm.cancelLabel}
            touch={true}
            dark={dark}
            onCancel={vm.onDismissRowMenu}
          />
        ) : (
          <view position="absolute" top={0} left={0} right={0} bottom={0} zIndex={75}>
            <view
              position="absolute"
              top={0}
              left={0}
              right={0}
              bottom={0}
              onTap={vm.onDismissRowMenu}
              accessibilityNavigation="ignored"
            />
            <glass
              class={`${glassClass} oc-sidebar-floating-menu`}
              accessibilityId="oc-sidebar-row-context-menu"
              accessibilityLabel={vm.activeMenuRowTitle ?? vm.tasksHeading}
              position="absolute"
              left={12}
              right={12}
              top={96}
              borderRadius={m.radii.card - 2}
              glassStyle="regular"
              glassTintColor={c.glassTint}
              borderWidth={0.5}
              borderColor={c.glassBorder}
              boxShadow={dark ? "complex 0 14 34 rgba(0, 0, 0, 0.42)" : "complex 0 10 28 rgba(24, 24, 28, 0.16)"}
              padding={5}
              gap={2}
            >
              {vm.activeMenuActions.forEach((act, idx) => {
                const prev = idx > 0 ? vm.activeMenuActions?.[idx - 1] : undefined;
                const showDivider = Boolean(prev && prev.section !== act.section);
                const tone = act.disabled ? c.disabled : act.destructive ? c.danger : c.ink;
                <view key={act.id} gap={2}>
                  {showDivider && <view height={0.5} backgroundColor={c.border} marginTop={2} marginBottom={2} />}
                  <view
                    class="oc-settings-row oc-sidebar-menu-item"
                    accessibilityId={`oc-sidebar-menu-action-${act.id}`}
                    accessibilityLabel={act.title}
                    accessibilityCategory="button"
                    accessibilityStateDisabled={act.disabled}
                    onTap={
                      act.disabled
                        ? undefined
                        : () => {
                            triggerHaptic("light");
                            vm.onInvokeRowAction(act.id);
                          }
                    }
                    minHeight={30}
                    paddingLeft={9}
                    paddingRight={9}
                    borderRadius={m.radii.control - 1}
                    flexDirection="row"
                    alignItems="center"
                    gap={8}
                  >
                    {act.icon && <Icon name={act.icon} size={14.5} color={tone} />}
                    <label
                      value={act.title}
                      font={act.destructive ? systemMediumFont(12.5) : systemFont(12.5)}
                      color={tone}
                      flexGrow={1}
                      flexShrink={1}
                      numberOfLines={1}
                    />
                  </view>
                </view>;
              })}
            </glass>
          </view>
        ))}
    </view>;
  }
}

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

/**
 * Pure Valdi Liquid Glass conversation rename sheet.
 */
export class RenameThreadModalSurface extends Component<RenameThreadModalProps> {
  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const m = themeMetrics(vm.touch);
    const glassClass = dark ? "oc-liquid-glass oc-apple-sheet oc-dark" : "oc-liquid-glass oc-apple-sheet";
    const canSubmit = vm.value.trim().length > 0 && !vm.saving;

    <view width="100%">
      <glass
        class={glassClass}
        accessibilityId="oc-rename-thread-modal-dialog"
        accessibilityLabel={vm.title}
        width="100%"
        padding={20}
        borderRadius={24}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.glassTint}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        gap={16}
      >
        <view flexDirection="row" alignItems="center" justifyContent="space-between" gap={12}>
          <label
            value={vm.title}
            font={m.fonts.sectionTitle}
            color={c.ink}
            accessibilityCategory="header"
            flexShrink={1}
            numberOfLines={1}
          />
          <view
            class="oc-ghost-button"
            accessibilityId="oc-rename-thread-modal-dialog-close"
            accessibilityLabel={vm.cancelLabel}
            accessibilityCategory="button"
            onTap={vm.saving ? undefined : vm.onCancel}
            width={28}
            height={28}
            borderRadius={14}
            alignItems="center"
            justifyContent="center"
          >
            <Icon name="close" size={14} color={c.muted} />
          </view>
        </view>

        <TextField
          id="oc-rename-thread-input"
          label={vm.fieldLabel}
          hideLabel={true}
          value={vm.value}
          placeholder={vm.placeholder}
          clearTitle={vm.clearLabel}
          disabled={vm.saving}
          touch={vm.touch}
          dark={dark}
          onChange={vm.onChange}
          onSubmit={canSubmit ? vm.onSubmit : undefined}
        />

        <view flexDirection="row" justifyContent="flex-end" gap={8}>
          <Button
            id="oc-rename-thread-modal-dialog-cancel"
            title={vm.cancelLabel}
            variant="quiet"
            disabled={vm.saving}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onCancel}
          />
          <Button
            id="oc-rename-thread-modal-dialog-confirm"
            title={vm.saveLabel}
            variant="primary"
            disabled={!canSubmit}
            touch={vm.touch}
            dark={dark}
            onPress={vm.onSubmit}
          />
        </view>
      </glass>
    </view>;
  }
}
