import { StatefulComponent } from "valdi_core/src/Component";
import { registerHapticHandler } from "./haptics";
import { ModelPickerSurface, type ModelPickerSurfaceProps } from "./ModelPickerSurface";
import { setValdiTouchDensity, themeColors } from "./tokens";

export type MobileNativePageKind = "model-picker";

export type MobileNativePageShellProps = {
  readonly page: MobileNativePageKind;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly safeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly keyboardHeight?: number;
  readonly modelPickerProps?: ModelPickerSurfaceProps;
  readonly onHaptic?: (style: string) => void;
};

/**
 * Scrollable native UIKit sheet container for live-runtime Valdi surfaces
 * (such as Composer's real ModelPickerSurface inside UISheetPresentationController).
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
  }

  onRender(): void {
    const vm = this.viewModel;
    const dark = Boolean(vm.dark);
    const c = themeColors(dark);
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const keyboard = vm.keyboardHeight ?? 0;
    const topPad = Math.max(14, safeTop + 6);
    const bottomPad = Math.max(24, safeBottom + 16, keyboard + 16);

    <view width="100%" height="100%" backgroundColor={c.surface}>
      <scroll flexGrow={1} flexBasis={0} minHeight={0} bounces={true} dismissKeyboardOnDrag={true}>
        <view
          width="100%"
          maxWidth={560}
          alignSelf="center"
          paddingLeft={14}
          paddingRight={14}
          paddingTop={topPad}
          paddingBottom={bottomPad}
        >
          {vm.page === "model-picker" && vm.modelPickerProps && <ModelPickerSurface {...vm.modelPickerProps} />}
        </view>
      </scroll>
    </view>;
  }
}
