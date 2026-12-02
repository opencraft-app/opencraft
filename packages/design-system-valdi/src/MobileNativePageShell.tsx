import { StatefulComponent } from "valdi_core/src/Component";
import { provideValdiEnvironment, resolveEnvironment } from "./Environment";
import { registerHapticHandler } from "./haptics";
import { ModelPickerSurface, type ModelPickerSurfaceProps } from "./ModelPickerSurface";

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
    provideValdiEnvironment(this, {
      touch: vm.touch ?? true,
      dark: Boolean(vm.dark),
    });
  }

  onRender(): void {
    const vm = this.viewModel;
    const { c } = resolveEnvironment(this);
    const safeTop = vm.safeAreaTop ?? 0;
    const safeBottom = vm.safeAreaBottom ?? 0;
    const keyboard = vm.keyboardHeight ?? 0;
    const isModelPicker = vm.page === "model-picker";
    const hasMultiMachineWell =
      isModelPicker && Boolean(vm.modelPickerProps && vm.modelPickerProps.machineTabs.length > 1 && vm.modelPickerProps.layer === "models");
    const topPad = isModelPicker ? (hasMultiMachineWell ? 0 : Math.max(16, safeTop)) : Math.max(14, safeTop + 6);
    const bottomPad = Math.max(16, safeBottom + 8, keyboard + 12);

    <view width="100%" height="100%" backgroundColor={c.surface}>
      <scroll flexGrow={1} flexBasis={0} minHeight={0} width="100%" bounces={true} dismissKeyboardOnDrag={true}>
        <view
          width="100%"
          maxWidth={isModelPicker ? 600 : 560}
          alignSelf="center"
          paddingLeft={isModelPicker ? 0 : 14}
          paddingRight={isModelPicker ? 0 : 14}
          paddingTop={topPad}
          paddingBottom={bottomPad}
        >
          {isModelPicker && vm.modelPickerProps && <ModelPickerSurface {...vm.modelPickerProps} />}
        </view>
      </scroll>
    </view>;
  }
}
