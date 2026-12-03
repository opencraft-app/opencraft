import { Component } from "valdi_core/src/Component";
import { Banner } from "./Banner";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";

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

export class RightPanelLauncherSurface extends Component<RightPanelLauncherSurfaceProps> {
  onCreate(): void {
    this.syncEnv();
  }

  onViewModelUpdate(): void {
    this.syncEnv();
  }

  private syncEnv(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { touch, dark, c, m } = resolveEnvironment(this);
    const rowHeight = touch ? 42 : 34;

    if (vm.mode === "unavailable") {
      <view
        width="100%"
        height="100%"
        alignItems="center"
        justifyContent="center"
        paddingLeft={20}
        paddingRight={20}
        accessibilityId="oc-right-panel-unavailable"
      >
        <view maxWidth={300} alignItems="center" gap={6}>
          <view
            width={36}
            height={36}
            borderRadius={10}
            borderWidth={1}
            borderColor={c.border}
            backgroundColor={c.trackSoft}
            alignItems="center"
            justifyContent="center"
            marginBottom={4}
          >
            <Icon name="panelRight" size={16} color={c.muted} />
          </view>
          {vm.unavailableTitle && (
            <label
              value={vm.unavailableTitle}
              font={m.fonts.rowTitle}
              color={c.ink}
              textAlign="center"
              numberOfLines={2}
            />
          )}
          {vm.unavailableHint && (
            <label
              value={vm.unavailableHint}
              font={m.fonts.detail}
              color={c.muted}
              textAlign="center"
              numberOfLines={3}
            />
          )}
        </view>
      </view>;
      return;
    }

    const actions = vm.actions ?? [];
    <view
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent="center"
      paddingLeft={20}
      paddingRight={20}
      accessibilityId="oc-right-panel-launcher"
    >
      <view width="100%" maxWidth={440} gap={6}>
        {vm.emptyHint && (
          <label
            value={vm.emptyHint}
            font={m.fonts.body}
            color={c.muted}
            numberOfLines={0}
            marginBottom={4}
          />
        )}

        {actions.length > 0 ? (
          <view width="100%" gap={4}>
            {actions.forEach((action) => {
              <view
                key={action.id}
                class="oc-ghost-button"
                accessibilityId={`oc-right-panel-launcher-action-${action.id}`}
                accessibilityLabel={action.label}
                accessibilityCategory="button"
                width="100%"
                minHeight={rowHeight}
                flexDirection="row"
                alignItems="center"
                gap={12}
                paddingLeft={12}
                paddingRight={12}
                paddingTop={6}
                paddingBottom={6}
                borderRadius={m.radii.control}
                onTap={() => {
                  triggerHaptic("selection");
                  vm.onSelectAction?.(action.id);
                }}
              >
                <Icon name={action.icon} size={16} color={c.muted} />
                <view flexGrow={1} flexShrink={1}>
                  <label
                    value={action.creationLabel}
                    font={m.fonts.body}
                    color={c.ink}
                    numberOfLines={1}
                  />
                </view>
              </view>;
            })}
          </view>
        ) : vm.noActionsText ? (
          <label
            value={vm.noActionsText}
            font={m.fonts.body}
            color={c.muted}
            numberOfLines={0}
          />
        ) : null}

        {vm.errorText && (
          <view marginTop={6}>
            <Banner tone="danger" title={vm.errorText} dark={dark} />
          </view>
        )}
      </view>
    </view>;
  }
}

export class RightPanelHeaderSurface extends Component<RightPanelHeaderSurfaceProps> {
  onCreate(): void {
    this.syncEnv();
  }

  onViewModelUpdate(): void {
    this.syncEnv();
  }

  private syncEnv(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    if (vm.touch !== undefined || vm.dark !== undefined) {
      provideValdiEnvironment(this, { touch: vm.touch, dark: vm.dark });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { touch, c, m } = resolveEnvironment(this);
    const barHeight = touch ? 44 : 38;
    const btnSize = touch ? 36 : 28;

    <view
      width="100%"
      height={barHeight}
      flexDirection="row"
      alignItems="center"
      paddingLeft={8}
      paddingRight={8}
      gap={4}
      borderColor={c.border}
      borderWidth={0}
      backgroundColor={c.canvas}
      accessibilityId="oc-right-panel-header"
    >
      <scroll
        horizontal={true}
        showsHorizontalScrollIndicator={false}
        flexGrow={1}
        flexShrink={1}
        height="100%"
      >
        <view height="100%" flexDirection="row" alignItems="center" gap={2}>
          {vm.tabs.forEach((tab) => {
            <view
              key={tab.id}
              class="oc-dock-tab oc-ghost-button"
              accessibilityId={`oc-right-panel-tab-${tab.id}`}
              accessibilityLabel={tab.title}
              accessibilityCategory="button"
              accessibilityStateSelected={tab.active}
              height={touch ? 34 : 28}
              flexDirection="row"
              alignItems="center"
              gap={6}
              paddingLeft={10}
              paddingRight={tab.closable ? 6 : 10}
              borderRadius={m.radii.control}
              backgroundColor={tab.active ? c.navCurrent : "transparent"}
              onTap={() => {
                triggerHaptic("selection");
                vm.onActivateTab?.(tab.id);
              }}
            >
              {tab.icon && (
                <Icon name={tab.icon} size={13} color={tab.active ? c.ink : c.muted} />
              )}
              <label
                value={tab.title}
                font={tab.active ? m.fonts.control : m.fonts.detail}
                color={tab.active ? c.ink : c.muted}
                numberOfLines={1}
              />
              {tab.closable && (
                <view
                  accessibilityId={`oc-right-panel-tab-close-${tab.id}`}
                  accessibilityLabel={tab.closeLabel ?? tab.title}
                  accessibilityCategory="button"
                  width={20}
                  height={20}
                  borderRadius={5}
                  alignItems="center"
                  justifyContent="center"
                  onTap={() => {
                    triggerHaptic("selection");
                    vm.onCloseTab?.(tab.id);
                  }}
                >
                  <Icon name="close" size={11} color={c.muted} />
                </view>
              )}
            </view>;
          })}
        </view>
      </scroll>

      {vm.onOpenNewTabMenu && (
        <view
          class="oc-ghost-button"
          accessibilityId="oc-right-panel-new-tab"
          accessibilityLabel={vm.newTabLabel}
          accessibilityCategory="button"
          width={btnSize}
          height={btnSize}
          borderRadius={m.radii.control}
          alignItems="center"
          justifyContent="center"
          onTap={() => {
            triggerHaptic("selection");
            vm.onOpenNewTabMenu?.();
          }}
        >
          <Icon name="plus" size={14} color={c.muted} />
        </view>
      )}

      {vm.showMaximize && vm.onToggleFullWidth && (
        <view
          class="oc-ghost-button"
          accessibilityId="oc-right-panel-maximize"
          accessibilityLabel={vm.maximizeLabel}
          accessibilityCategory="button"
          accessibilityStateSelected={Boolean(vm.fullWidth)}
          width={btnSize}
          height={btnSize}
          borderRadius={m.radii.control}
          alignItems="center"
          justifyContent="center"
          onTap={() => {
            triggerHaptic("selection");
            vm.onToggleFullWidth?.();
          }}
        >
          <Icon name={vm.fullWidth ? "sidebarLeftOpen" : "sidebar"} size={14} color={c.muted} />
        </view>
      )}
    </view>;
  }
}
