import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { systemFont, systemMediumFont, systemSemiboldFont } from "valdi_core/src/SystemFont";
import { TouchEventState } from "valdi_tsx/src/GestureEvents";
import { resolveEnvironment } from "./Environment";
import { triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";
import { radii } from "./tokens";

export type PopoverMenuItem = {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly icon?: IconName;
  readonly selected?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly sectionHeading?: string;
};

export type PopoverMenuProps = {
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
};

type PopoverMenuState = {
  pressingId: string | null;
  entered: boolean;
};

/**
 * Shared viewport-safe adaptive context menu & choice popover.
 * - On touch (`presentation="sheet"` or `"auto"` in touch mode), presents a tactile bottom floating
 *   `<glass>` menu card with optional message preview snippet and full-screen click-outside scrim.
 * - In anchored mode, clamps horizontal coordinates and automatically flips upward when `anchorY`
 *   approaches the bottom of the viewport so menus never clip inside scroll containers.
 */
export class PopoverMenu extends StatefulComponent<PopoverMenuProps, PopoverMenuState> {
  state: PopoverMenuState = {
    pressingId: null,
    entered: false,
  };

  onCreate(): void {
    if (this.viewModel.open) {
      this.runEnterAnimation();
    }
  }

  onViewModelUpdate(prev?: Readonly<PopoverMenuProps>): void {
    if (this.viewModel.open && !prev?.open) {
      this.setState({ pressingId: null, entered: false });
      this.runEnterAnimation();
    } else if (!this.viewModel.open && prev?.open) {
      this.setState({ pressingId: null, entered: false });
    }
  }

  private runEnterAnimation(): void {
    this.animate({ duration: 0.18, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ entered: true });
    });
  }

  private setPressing(id: string | null): void {
    if (this.state.pressingId === id) return;
    this.setState({ pressingId: id });
  }

  private renderMenuRows(): void {
    const vm = this.viewModel;
    const { c, m } = resolveEnvironment(this);
    const rowMinHeight = m.touch ? 46 : 34;

    {
      vm.items.forEach((item, index) => {
        const pressing = this.state.pressingId === item.id && !item.disabled;
        const fg = item.destructive ? c.danger : c.ink;
        const showDivider = index > 0 && !item.sectionHeading;

        {
          item.sectionHeading && (
            <view paddingLeft={14} paddingRight={14} paddingTop={index === 0 ? 6 : 10} paddingBottom={4}>
              <label value={item.sectionHeading} font={systemSemiboldFont(11.5)} color={c.muted} numberOfLines={1} />
            </view>
          );
        }

        {
          showDivider && m.touch && <view height={0.5} marginLeft={14} marginRight={14} backgroundColor={c.border} />;
        }

        <view
          key={item.id}
          accessibilityId={`oc-popover-item-${item.id}`}
          accessibilityLabel={item.label}
          accessibilityCategory="button"
          accessibilityStateSelected={item.selected}
          accessibilityStateDisabled={item.disabled}
          onTouch={
            item.disabled
              ? undefined
              : (e) => {
                  const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                  this.setPressing(down ? item.id : null);
                }
          }
          onTap={
            item.disabled
              ? undefined
              : () => {
                  triggerHaptic(item.destructive ? "warning" : "selection");
                  vm.onSelect(item.id);
                }
          }
          minHeight={rowMinHeight}
          paddingLeft={14}
          paddingRight={14}
          paddingTop={m.touch ? 10 : 7}
          paddingBottom={m.touch ? 10 : 7}
          marginLeft={m.touch ? 0 : 4}
          marginRight={m.touch ? 0 : 4}
          borderRadius={m.touch ? 0 : 8}
          flexDirection="row"
          alignItems="center"
          justifyContent="space-between"
          gap={12}
          backgroundColor={pressing ? c.navCurrent : !m.touch && item.selected ? c.trackSoft : undefined}
          opacity={item.disabled ? 0.45 : 1}
        >
          <view flexDirection="row" alignItems="center" gap={11} flexGrow={1} flexShrink={1} minWidth={0}>
            {item.icon && <Icon name={item.icon} size={m.touch ? 18 : 15} color={fg} />}
            <view flexGrow={1} flexShrink={1} minWidth={0} gap={2}>
              <label
                value={item.label}
                font={m.touch ? systemMediumFont(16) : systemMediumFont(13.5)}
                color={fg}
                numberOfLines={1}
              />
              {item.subtitle && <label value={item.subtitle} font={systemFont(12)} color={c.muted} numberOfLines={2} />}
            </view>
          </view>
          {item.selected && <Icon name="check" size={m.touch ? 17 : 15} color={c.accent} />}
        </view>;
      });
    }
  }

  onRender(): void {
    const vm = this.viewModel;
    if (!vm.open || vm.items.length === 0) return;

    const { dark, c, m } = resolveEnvironment(this);
    const useSheet = vm.presentation === "sheet" || (vm.presentation !== "anchored" && m.touch);
    const entered = this.state.entered;

    if (useSheet) {
      const safeBottom = vm.safeAreaBottom ?? 0;
      const cancelPressing = this.state.pressingId === "__cancel__";

      <view
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        zIndex={120}
        justifyContent="flex-end"
        alignItems="center"
        paddingLeft={14}
        paddingRight={14}
        paddingBottom={Math.max(14, safeBottom + 8)}
        backgroundColor={entered ? c.overlay : "rgba(0, 0, 0, 0)"}
        onTap={() => {
          triggerHaptic("light");
          vm.onDismiss();
        }}
        accessibilityId="oc-popover-sheet-backdrop"
      >
        <view
          width="100%"
          maxWidth={420}
          gap={8}
          translationY={entered ? 0 : 28}
          opacity={entered ? 1 : 0}
          onTap={() => {}}
        >
          <glass
            width="100%"
            borderRadius={20}
            glassStyle="regular"
            backgroundColor={c.alert}
            glassTintColor={c.alert}
            borderWidth={0.5}
            borderColor={c.glassBorder}
            boxShadow={dark ? "complex 0 16 42 rgba(0, 0, 0, 0.50)" : "complex 0 12 34 rgba(24, 24, 28, 0.16)"}
            slowClipping={true}
            accessibilityId="oc-popover-sheet-card"
          >
            {(vm.title || vm.previewText) && (
              <view
                paddingLeft={16}
                paddingRight={16}
                paddingTop={13}
                paddingBottom={11}
                gap={3}
                borderWidth="0 0 0.5 0"
                borderColor={c.border}
              >
                {vm.title && (
                  <label value={vm.title} font={systemSemiboldFont(12.5)} color={c.muted} numberOfLines={1} />
                )}
                {vm.previewText && (
                  <label
                    value={vm.previewText}
                    font={systemFont(13.5)}
                    color={c.ink}
                    numberOfLines={2}
                    lineHeight={1.3}
                  />
                )}
              </view>
            )}
            <view paddingTop={4} paddingBottom={4}>
              {this.renderMenuRows()}
            </view>
          </glass>

          {vm.cancelLabel && (
            <glass
              accessibilityId="oc-popover-sheet-cancel"
              accessibilityLabel={vm.cancelLabel}
              accessibilityCategory="button"
              onTouch={(e) => {
                const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                this.setPressing(down ? "__cancel__" : null);
              }}
              onTap={() => {
                triggerHaptic("light");
                vm.onDismiss();
              }}
              width="100%"
              minHeight={50}
              borderRadius={radii.pill}
              glassStyle="regular"
              backgroundColor={cancelPressing ? c.recessed : c.alert}
              glassTintColor={c.alert}
              borderWidth={0.5}
              borderColor={c.glassBorder}
              scaleX={cancelPressing ? 0.98 : 1}
              scaleY={cancelPressing ? 0.98 : 1}
              alignItems="center"
              justifyContent="center"
            >
              <label value={vm.cancelLabel} font={systemSemiboldFont(16)} color={c.ink} />
            </glass>
          )}
        </view>
      </view>;
      return;
    }

    const vw = vm.viewportWidth ?? 390;
    const vh = vm.viewportHeight ?? 760;
    const ay = vm.anchorY ?? vh * 0.4;
    const ax = vm.anchorX ?? vw * 0.5;
    const flipUp = ay > vh * 0.56;
    const clampedLeft = Math.max(12, Math.min(vw - 252, ax - 110));

    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      zIndex={120}
      onTap={() => vm.onDismiss()}
      accessibilityId="oc-popover-anchored-backdrop"
    >
      <glass
        position="absolute"
        left={clampedLeft}
        top={flipUp ? undefined : Math.max(12, ay + 6)}
        bottom={flipUp ? Math.max(12, vh - ay + 6) : undefined}
        minWidth={220}
        maxWidth={280}
        borderRadius={14}
        glassStyle="regular"
        backgroundColor={c.alert}
        glassTintColor={c.alert}
        borderWidth={0.5}
        borderColor={c.glassBorder}
        boxShadow={dark ? "complex 0 14 36 rgba(0, 0, 0, 0.46)" : "complex 0 10 28 rgba(24, 24, 28, 0.14)"}
        paddingTop={4}
        paddingBottom={4}
        opacity={entered ? 1 : 0}
        scaleX={entered ? 1 : 0.96}
        scaleY={entered ? 1 : 0.96}
        onTap={() => {}}
        accessibilityId="oc-popover-anchored-card"
      >
        {this.renderMenuRows()}
      </glass>
    </view>;
  }
}
