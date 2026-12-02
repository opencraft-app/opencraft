import { StatefulComponent } from "valdi_core/src/Component";
import { AppearanceSettingsSurface } from "./AppearanceSettingsSurface";
import { ChatSettingsSurface } from "./ChatSettingsSurface";
import { ConversationSearchSurface } from "./ConversationSearchSurface";
import { Gallery } from "./Gallery";
import { registerHapticHandler, triggerHaptic } from "./haptics";
import { Icon } from "./Icon";
import { MachinesSettingsSurface } from "./MachinesSettingsSurface";
import { MobileWelcomeSurface } from "./MobileWelcomeSurface";
import { PluginsSettingsSurface } from "./PluginsSettingsSurface";
import { ServerConnectionSurface } from "./ServerConnectionSurface";
import { ShortcutsSettingsSurface } from "./ShortcutsSettingsSurface";
import { TokenUsageDashboardSurface } from "./TokenUsageDashboardSurface";
import { VoiceInputSettingsSurface } from "./VoiceInputSettingsSurface";
import { WorkbenchSidebarSurface } from "./WorkbenchSidebarSurface";
import { sharedStandaloneShellStore, type StandaloneSettingsSection } from "./MobileStandaloneShellPresenter";
import { themeColors, themeMetrics } from "./tokens";

export type MobileNativeSidebarHostProps = {
  readonly commandJson?: string;
  readonly commandSeq?: number;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly safeAreaLeft?: number;
  readonly onShellEvent?: (eventJson: string) => void;
  readonly onHaptic?: (style: string) => void;
};

export type MobileNativeStageHostProps = {
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly safeAreaLeft?: number;
  readonly safeAreaRight?: number;
  readonly keyboardHeight?: number;
  readonly compactLayout?: boolean;
  readonly onHaptic?: (style: string) => void;
};

export type MobileNativeModalHostProps = {
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly keyboardHeight?: number;
  readonly onHaptic?: (style: string) => void;
};

export type MobileNativeChromeHostProps = {
  readonly sidebarOpen?: boolean;
  readonly showBackButton?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaLeft?: number;
  readonly onToggleSidebar?: () => void;
  readonly onHaptic?: (style: string) => void;
};

function parseJsonSafe<T>(raw?: string): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Pure native UIView Sidebar Host (iPad SplitView column + iPhone Slide-Over Drawer).
 * Runs 100% inside SCValdiRuntime JSCore via sharedStandaloneShellStore.
 */
export class MobileNativeSidebarHost extends StatefulComponent<MobileNativeSidebarHostProps, { rev: number }> {
  state = { rev: 0 };
  private unsubscribeStore: (() => void) | null = null;
  private lastCommandSeq = -1;

  onCreate(): void {
    this.syncHostCommands();
    this.unsubscribeStore = sharedStandaloneShellStore.subscribe(() => {
      this.setState({ rev: sharedStandaloneShellStore.getRevision() });
    });
  }

  onViewModelUpdate(): void {
    this.syncHostCommands();
  }

  onDestroy(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
  }

  private syncHostCommands(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    sharedStandaloneShellStore.setHapticSink(vm.onHaptic);
    sharedStandaloneShellStore.setEventSink((ev) => {
      this.viewModel.onShellEvent?.(JSON.stringify(ev));
    });
    if (typeof vm.commandSeq === "number" && vm.commandSeq !== this.lastCommandSeq && vm.commandJson) {
      this.lastCommandSeq = vm.commandSeq;
      const parsed = parseJsonSafe<Record<string, unknown>>(vm.commandJson);
      if (parsed) {
        sharedStandaloneShellStore.handleHostCommand(parsed);
      }
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { dark, touch, props: sidebarProps } = sharedStandaloneShellStore.buildSidebarProps();
    const c = themeColors(dark);
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const safeLeft = vm.safeAreaLeft ?? 0;

    <view width="100%" height="100%" backgroundColor={c.canvas} paddingLeft={safeLeft}>
      <view
        position="absolute"
        top={0}
        right={0}
        bottom={0}
        width={0.5}
        backgroundColor={c.border}
        accessibilityNavigation="ignored"
      />
      <view height={safeTop + (touch ? 52 : 46)} accessibilityNavigation="ignored" />
      <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} paddingBottom={Math.max(6, safeBottom)}>
        <WorkbenchSidebarSurface
          {...sidebarProps}
          mobileDrawer={false}
          dark={dark}
          touch={touch}
          onHaptic={vm.onHaptic}
        />
      </view>
    </view>;
  }
}

/**
 * Pure native UIView Stage Host for Welcome & all Settings surfaces in SCValdiRuntime JSCore.
 */
export class MobileNativeStageHost extends StatefulComponent<MobileNativeStageHostProps, { rev: number }> {
  state = { rev: 0 };
  private unsubscribeStore: (() => void) | null = null;

  onCreate(): void {
    this.unsubscribeStore = sharedStandaloneShellStore.subscribe(() => {
      this.setState({ rev: sharedStandaloneShellStore.getRevision() });
    });
  }

  onDestroy(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
  }

  private renderSettings(
    section: StandaloneSettingsSection,
    dark: boolean,
    touch: boolean,
    compactLayout: boolean,
  ): void {
    switch (section) {
      case "mobile-connection":
        <ServerConnectionSurface
          {...sharedStandaloneShellStore.buildServerConnectionProps(dark, touch, compactLayout)}
        />;
        break;
      case "appearance":
        <AppearanceSettingsSurface {...sharedStandaloneShellStore.buildAppearanceProps(dark, touch, compactLayout)} />;
        break;
      case "chat":
        <ChatSettingsSurface {...sharedStandaloneShellStore.buildChatSettingsProps(dark, touch)} />;
        break;
      case "plugins":
        <PluginsSettingsSurface {...sharedStandaloneShellStore.buildPluginsProps(dark, touch)} />;
        break;
      case "shortcuts":
        <ShortcutsSettingsSurface {...sharedStandaloneShellStore.buildShortcutsProps(dark, touch)} />;
        break;
      case "token-usage":
        <TokenUsageDashboardSurface {...sharedStandaloneShellStore.buildTokenUsageProps(dark, touch, compactLayout)} />;
        break;
      case "voice-input":
        <VoiceInputSettingsSurface {...sharedStandaloneShellStore.buildVoiceInputProps(dark, touch)} />;
        break;
      case "machines":
        <MachinesSettingsSurface {...sharedStandaloneShellStore.buildMachinesProps(dark, touch)} />;
        break;
      case "style-lab":
        <Gallery dark={dark} onHaptic={this.viewModel.onHaptic} />;
        break;
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const compactLayout = vm.compactLayout ?? false;
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const safeLeft = vm.safeAreaLeft ?? 0;
    const safeRight = vm.safeAreaRight ?? 0;
    const keyboard = vm.keyboardHeight ?? 0;
    const { dark, touch, route } = sharedStandaloneShellStore.buildStageState(compactLayout);
    const c = themeColors(dark);
    const compactTopClearance = compactLayout ? 44 : 0;
    const isWidePage =
      route.kind === "settings" &&
      (route.section === "style-lab" || route.section === "token-usage" || route.section === "plugins");

    <view width="100%" height="100%" backgroundColor={c.surface}>
      {route.kind === "welcome" ? (
        <view flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0}>
          <MobileWelcomeSurface
            {...sharedStandaloneShellStore.buildWelcomeProps(dark, touch)}
            safeAreaTop={safeTop + compactTopClearance}
            safeAreaBottom={safeBottom}
          />
        </view>
      ) : route.kind === "settings" ? (
        <scroll flexGrow={1} flexBasis={0} minHeight={0} bounces={true} dismissKeyboardOnDrag={true}>
          <view
            width="100%"
            maxWidth={isWidePage ? 960 : 700}
            alignSelf="center"
            paddingLeft={Math.max(24, safeLeft + 24)}
            paddingRight={Math.max(24, safeRight + 24)}
            paddingTop={Math.max(28, safeTop + 20 + compactTopClearance)}
            paddingBottom={Math.max(36, safeBottom + 24, keyboard + 20)}
          >
            {this.renderSettings(route.section, dark, touch, compactLayout)}
          </view>
        </scroll>
      ) : null}
    </view>;
  }
}

/**
 * Pure native UIView Modal Host for Conversation Search in SCValdiRuntime JSCore.
 */
export class MobileNativeModalHost extends StatefulComponent<MobileNativeModalHostProps, { rev: number }> {
  state = { rev: 0 };
  private unsubscribeStore: (() => void) | null = null;

  onCreate(): void {
    this.unsubscribeStore = sharedStandaloneShellStore.subscribe(() => {
      this.setState({ rev: sharedStandaloneShellStore.getRevision() });
    });
  }

  onDestroy(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
  }

  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const searchProps = sharedStandaloneShellStore.buildSearchModalProps();
    if (!searchProps) return;
    const { dark, touch } = sharedStandaloneShellStore.buildStageState(false);
    const c = themeColors(dark);
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const keyboard = vm.keyboardHeight ?? 0;

    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      justifyContent="center"
      alignItems="center"
      paddingLeft={16}
      paddingRight={16}
      paddingTop={Math.max(20, safeTop + 12)}
      paddingBottom={Math.max(20, safeBottom + 12, keyboard + 12)}
    >
      <view
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        backgroundColor={c.overlay}
        onTap={() => {
          triggerHaptic("selection");
          sharedStandaloneShellStore.handleHostCommand({ type: "close-modals" });
        }}
        accessibilityNavigation="ignored"
      />
      <view width="100%" maxWidth={600}>
        <ConversationSearchSurface {...searchProps} dark={dark} touch={touch} onHaptic={vm.onHaptic} />
      </view>
    </view>;
  }
}

/**
 * Stationary persistent navigation chrome (matches Web's `.shell-chrome-host`).
 */
export class MobileNativeChromeHost extends StatefulComponent<MobileNativeChromeHostProps, { rev: number }> {
  state = { rev: 0 };
  private unsubscribeStore: (() => void) | null = null;

  onCreate(): void {
    this.unsubscribeStore = sharedStandaloneShellStore.subscribe(() => {
      this.setState({ rev: sharedStandaloneShellStore.getRevision() });
    });
  }

  onDestroy(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
  }

  onRender(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    const stageState = sharedStandaloneShellStore.buildStageState(false);
    const { dark, touch } = stageState;
    const c = themeColors(dark);
    const m = themeMetrics(touch);
    const sidebarOpen = Boolean(vm.sidebarOpen);
    const canGoBack = Boolean(vm.showBackButton) && sharedStandaloneShellStore.canGoBack;
    const sidebarLabel = sidebarOpen ? stageState.hideSidebarLabel : stageState.showSidebarLabel;
    const safeTop = vm.safeAreaTop ?? 0;
    const safeLeft = vm.safeAreaLeft ?? 0;
    const btnSize = touch ? 40 : 32;
    const leftInset = safeLeft + (touch ? 8 : 12);
    const topInset = safeTop + (touch ? 6 : 7);

    <view position="absolute" top={topInset} left={leftInset} flexDirection="row" alignItems="center" gap={4}>
      <view
        class="oc-ghost-button"
        accessibilityId="oc-native-chrome-sidebar-toggle"
        accessibilityLabel={sidebarLabel}
        accessibilityCategory="button"
        accessibilityStateSelected={sidebarOpen}
        onTap={() => {
          triggerHaptic("selection");
          vm.onToggleSidebar?.();
        }}
        width={btnSize}
        height={btnSize}
        borderRadius={m.radii.control}
        alignItems="center"
        justifyContent="center"
      >
        <Icon name={sidebarOpen ? "sidebar" : "sidebarCollapsed"} size={touch ? 19 : 17} color={c.muted} />
      </view>

      {canGoBack && (
        <view
          class="oc-ghost-button"
          accessibilityId="oc-native-chrome-back"
          accessibilityLabel={stageState.backLabel}
          accessibilityCategory="button"
          onTap={() => {
            triggerHaptic("selection");
            sharedStandaloneShellStore.navigateBack();
          }}
          width={btnSize}
          height={btnSize}
          borderRadius={m.radii.control}
          alignItems="center"
          justifyContent="center"
        >
          <Icon name="arrowLeft" size={touch ? 18 : 16} color={c.muted} />
        </view>
      )}
    </view>;
  }
}
