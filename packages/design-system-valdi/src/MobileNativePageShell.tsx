import { StatefulComponent } from "valdi_core/src/Component";
import { AppearanceSettingsSurface, type AppearanceSettingsProps } from "./AppearanceSettingsSurface";
import { ChatSettingsSurface, type ChatSettingsProps } from "./ChatSettingsSurface";
import { registerHapticHandler } from "./haptics";
import { MachinesSettingsSurface, type MachinesSettingsProps } from "./MachinesSettingsSurface";
import { ModelPickerSurface, type ModelPickerSurfaceProps } from "./ModelPickerSurface";
import { ServerConnectionSurface, type ServerConnectionProps } from "./ServerConnectionSurface";
import { SettingsGroup, SettingsPageHeader, SettingsRow } from "./SettingsGroup";
import { setValdiThemeColors, setValdiTouchDensity, themeColors, type ColorTokens } from "./tokens";

export type MobileNativePageKind =
  | "settings-hub"
  | "server-connection"
  | "appearance"
  | "chat"
  | "machines"
  | "model-picker";

export type MobileSettingsHubProps = {
  readonly title: string;
  readonly subtitle: string;
  readonly appGroupTitle: string;
  readonly connectTitle: string;
  readonly connectDetail?: string;
  readonly appearanceTitle: string;
  readonly appearanceDetail?: string;
  readonly chatTitle: string;
  readonly chatDetail?: string;
  readonly modelPickerTitle: string;
  readonly modelPickerDetail?: string;
  readonly workspaceGroupTitle: string;
  readonly machinesTitle: string;
  readonly machinesDetail?: string;
  readonly sourceTitle: string;
  readonly sourceDetail?: string;
  readonly workbenchTitle: string;
  readonly workbenchDetail?: string;
  readonly labGroupTitle: string;
  readonly galleryTitle: string;
  readonly galleryDetail?: string;
  readonly onNavigate: (destination: string) => void;
};

export type MobileNativePageShellProps = {
  readonly page: MobileNativePageKind;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly keyboardHeight?: number;
  readonly paletteColors?: Partial<ColorTokens>;
  readonly hubProps?: MobileSettingsHubProps;
  readonly serverProps?: ServerConnectionProps;
  readonly appearanceProps?: AppearanceSettingsProps;
  readonly chatProps?: ChatSettingsProps;
  readonly machinesProps?: MachinesSettingsProps;
  readonly modelPickerProps?: ModelPickerSurfaceProps;
  readonly onHaptic?: (style: string) => void;
};

/**
 * Native UIKit page container hosted inside SCValdiDefaultContainerViewController.
 * Provides a real UIScrollView (`<scroll>`), safe-area padding, live palette syncing,
 * and typed Valdi surface mounting with zero WKWebView involvement.
 */
export class MobileNativePageShell extends StatefulComponent<MobileNativePageShellProps, Record<string, never>> {
  state: Record<string, never> = {};

  onCreate(): void {
    this.syncEnvironment();
  }

  onViewModelUpdate(): void {
    this.syncEnvironment();
  }

  private syncEnvironment(): void {
    const vm = this.viewModel;
    registerHapticHandler(vm.onHaptic);
    setValdiTouchDensity(vm.touch !== false);
    if (vm.paletteColors) {
      setValdiThemeColors(vm.paletteColors as Partial<ColorTokens>, Boolean(vm.dark));
    }
  }

  private renderSettingsHub(hub: MobileSettingsHubProps, dark: boolean, touch: boolean): void {
    <view width="100%" gap={28}>
      <SettingsPageHeader title={hub.title} description={hub.subtitle} touch={touch} dark={dark} />

      <SettingsGroup title={hub.appGroupTitle} touch={touch} dark={dark}>
        <SettingsRow
          id="hub-row-connect"
          title={hub.connectTitle}
          accessibilityLabel={hub.connectTitle}
          detail={hub.connectDetail}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("server-connection")}
        />
        <SettingsRow
          id="hub-row-appearance"
          title={hub.appearanceTitle}
          accessibilityLabel={hub.appearanceTitle}
          detail={hub.appearanceDetail}
          divider={true}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("appearance")}
        />
        <SettingsRow
          id="hub-row-chat"
          title={hub.chatTitle}
          accessibilityLabel={hub.chatTitle}
          detail={hub.chatDetail}
          divider={true}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("chat")}
        />
        <SettingsRow
          id="hub-row-model-picker"
          title={hub.modelPickerTitle}
          accessibilityLabel={hub.modelPickerTitle}
          detail={hub.modelPickerDetail}
          divider={true}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("model-picker")}
        />
      </SettingsGroup>

      <SettingsGroup title={hub.workspaceGroupTitle} touch={touch} dark={dark}>
        <SettingsRow
          id="hub-row-machines"
          title={hub.machinesTitle}
          accessibilityLabel={hub.machinesTitle}
          detail={hub.machinesDetail}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("machines")}
        />
        <SettingsRow
          id="hub-row-source"
          title={hub.sourceTitle}
          accessibilityLabel={hub.sourceTitle}
          detail={hub.sourceDetail}
          divider={true}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("source-settings")}
        />
        <SettingsRow
          id="hub-row-workbench"
          title={hub.workbenchTitle}
          accessibilityLabel={hub.workbenchTitle}
          detail={hub.workbenchDetail}
          divider={true}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("workbench")}
        />
      </SettingsGroup>

      <SettingsGroup title={hub.labGroupTitle} touch={touch} dark={dark}>
        <SettingsRow
          id="hub-row-gallery"
          title={hub.galleryTitle}
          accessibilityLabel={hub.galleryTitle}
          detail={hub.galleryDetail}
          touch={touch}
          dark={dark}
          onSelect={() => hub.onNavigate("gallery")}
        />
      </SettingsGroup>
    </view>;
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const touch = vm.touch !== false;
    const c = themeColors(dark);
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const keyboard = vm.keyboardHeight ?? 0;
    const isSheet = vm.page === "model-picker";
    const topPad = isSheet ? Math.max(16, safeTop + 8) : safeTop + 20;
    const bottomPad = Math.max(32, safeBottom + 24, keyboard + 20);

    <view width="100%" height="100%" backgroundColor={c.canvas}>
      <scroll flexGrow={1} flexBasis={0} minHeight={0} bounces={true} dismissKeyboardOnDrag={true}>
        <view
          width="100%"
          maxWidth={isSheet ? 560 : 680}
          alignSelf="center"
          paddingLeft={isSheet ? 16 : 20}
          paddingRight={isSheet ? 16 : 20}
          paddingTop={topPad}
          paddingBottom={bottomPad}
        >
          {vm.page === "settings-hub" && vm.hubProps && this.renderSettingsHub(vm.hubProps, dark, touch)}
          {vm.page === "server-connection" && vm.serverProps && <ServerConnectionSurface {...vm.serverProps} />}
          {vm.page === "appearance" && vm.appearanceProps && <AppearanceSettingsSurface {...vm.appearanceProps} />}
          {vm.page === "chat" && vm.chatProps && <ChatSettingsSurface {...vm.chatProps} />}
          {vm.page === "machines" && vm.machinesProps && <MachinesSettingsSurface {...vm.machinesProps} />}
          {vm.page === "model-picker" && vm.modelPickerProps && <ModelPickerSurface {...vm.modelPickerProps} />}
        </view>
      </scroll>
    </view>;
  }
}
