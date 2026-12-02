import { StatefulComponent } from "valdi_core/src/Component";
import { systemSemiboldFont } from "valdi_core/src/SystemFont";
import { BrandMark } from "./BrandMark";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { SettingsGroup, SettingsRow } from "./SettingsGroup";
import { registerHapticHandler } from "./haptics";

export type MobileWelcomeProps = {
  dark?: boolean;
  touch?: boolean;
  standaloneOverlay?: boolean;
  safeAreaTop?: number;
  safeAreaRight?: number;
  safeAreaBottom?: number;
  safeAreaLeft?: number;
  safeHeaderTop?: number;
  themePreference?: "light" | "dark" | "system";
  hasSourceSettings?: boolean;
  brandLabel?: string;
  heroBadge?: string;
  title: string;
  subtitle: string;
  tabStart?: string;
  tabAppearance?: string;
  tabComponents?: string;
  connectGroupTitle: string;
  scanQrTitle?: string;
  connectServerTitle: string;
  connectServerDetail?: string;
  exploreOfflineTitle: string;
  exploreOfflineDetail?: string;
  sourceSettingsTitle: string;
  sourceSettingsDetail?: string;
  quickActionsBtn?: string;
  openStyleLabBtn?: string;
  appearanceModeTitle?: string;
  lightLabel?: string;
  darkLabel?: string;
  systemLabel?: string;
  physicsGroupTitle?: string;
  hapticsToggleTitle?: string;
  springSliderLabel?: string;
  bannerTitle?: string;
  bannerMessage?: string;
  cancelLabel?: string;
  onScanQr?: () => void;
  onConnect: () => void;
  onExplore: () => void;
  onOpenStyleLab?: () => void;
  onOpenSourceSettings?: () => void;
  onThemePreferenceChange?: (preference: "light" | "dark" | "system") => void;
  onHaptic?: (style: string) => void;
};

/**
 * Clean OpenCraft onboarding surface shared across native iOS/iPadOS (SCValdiView)
 * and browser Web (ValdiWebRenderer) when no server host is configured yet.
 */
export class MobileWelcomeSurface extends StatefulComponent<MobileWelcomeProps, Record<string, never>> {
  state: Record<string, never> = {};

  onCreate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    if (this.viewModel.safeAreaTop !== undefined) {
      provideValdiEnvironment(this, {
        touch: this.viewModel.touch ?? true,
        dark: Boolean(this.viewModel.dark),
      });
    }
  }

  onViewModelUpdate(): void {
    registerHapticHandler(this.viewModel.onHaptic);
    if (this.viewModel.safeAreaTop !== undefined) {
      provideValdiEnvironment(this, {
        touch: this.viewModel.touch ?? true,
        dark: Boolean(this.viewModel.dark),
      });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    const { touch, dark, safeArea, c, m } = resolveEnvironment(this);
    const topClearance = Math.max(safeArea.edge.top, safeArea.header.top);
    const brandName = vm.brandLabel ?? vm.heroBadge ?? "OpenCraft";

    const standaloneOverlay = vm.standaloneOverlay ?? (vm.safeAreaTop !== undefined);

    <view width="100%" height="100%" backgroundColor={standaloneOverlay ? c.canvas : undefined}>
      <scroll flexGrow={1} flexBasis={0} minHeight={0} bounces={true}>
        <view
          width="100%"
          maxWidth={500}
          alignSelf="center"
          paddingLeft={20 + safeArea.edge.left}
          paddingRight={20 + safeArea.edge.right}
          paddingTop={topClearance + 36}
          paddingBottom={safeArea.edge.bottom + 36}
          gap={26}
        >
          {/* OpenCraft Brand Header */}
          <view gap={14}>
            <view flexDirection="row" alignItems="center" gap={11}>
              <BrandMark size={38} dark={dark} productName={brandName} />
              <label value={brandName} font={systemSemiboldFont(16)} color={c.ink} />
            </view>
            <view gap={6}>
              <label
                value={vm.title}
                font={systemSemiboldFont(24)}
                color={c.ink}
                accessibilityCategory="header"
                numberOfLines={0}
              />
              <label value={vm.subtitle} font={m.fonts.pageSummary} color={c.muted} numberOfLines={3} />
            </view>
          </view>

          {/* Core Actions */}
          <SettingsGroup title={vm.connectGroupTitle} touch={touch} dark={dark}>
            {vm.scanQrTitle && vm.onScanQr && (
              <SettingsRow
                id="welcome-scan-qr-row"
                title={vm.scanQrTitle}
                leadingIcon="qrCode"
                accessibilityLabel={vm.scanQrTitle}
                touch={touch}
                dark={dark}
                onSelect={vm.onScanQr}
              />
            )}
            <SettingsRow
              id="welcome-connect-row"
              title={vm.connectServerTitle}
              leadingIcon="server"
              accessibilityLabel={vm.connectServerTitle}
              detail={vm.connectServerDetail}
              divider={Boolean(vm.scanQrTitle && vm.onScanQr)}
              touch={touch}
              dark={dark}
              onSelect={vm.onConnect}
            />
            <SettingsRow
              id="welcome-explore-row"
              title={vm.exploreOfflineTitle}
              leadingIcon="sparkle"
              accessibilityLabel={vm.exploreOfflineTitle}
              detail={vm.exploreOfflineDetail}
              divider={true}
              touch={touch}
              dark={dark}
              onSelect={vm.onExplore}
            />
            {vm.hasSourceSettings && vm.onOpenSourceSettings && (
              <SettingsRow
                id="welcome-source-row"
                title={vm.sourceSettingsTitle}
                leadingIcon="link"
                accessibilityLabel={vm.sourceSettingsTitle}
                detail={vm.sourceSettingsDetail}
                divider={true}
                touch={touch}
                dark={dark}
                onSelect={vm.onOpenSourceSettings}
              />
            )}
          </SettingsGroup>
        </view>
      </scroll>
    </view>;
  }
}
