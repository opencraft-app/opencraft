import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { TouchEventState } from "valdi_tsx/src/GestureEvents";
import { resolveEnvironment } from "./Environment";
import { triggerHaptic } from "./haptics";
import { Icon } from "./Icon";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

export type SelectMenuOption = {
  readonly id: string;
  readonly title: string;
  readonly disabled?: boolean;
};

export type SelectMenuProps = {
  id: string;
  label: string;
  triggerAccessibilityLabel?: string;
  value: string;
  options: readonly SelectMenuOption[];
  open?: boolean;
  disabled?: boolean;
  minWidth?: number;
  align?: "left" | "right";
  placement?: "auto" | "down" | "up";
  touch?: boolean;
  dark?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChange: (value: string) => void;
};

type State = {
  internalOpen: boolean;
  triggerPressing: boolean;
  pressingOptionId: string | null;
  entered: boolean;
  autoDropUp: boolean;
};

/**
 * Native-grade OpenCraft Valdi popover menu button (replaces browser `<select>`).
 * Supports automatic upward viewport collision flip, click-outside dismissal, and tactile press physics.
 */
export class SelectMenu extends StatefulComponent<SelectMenuProps, State> {
  state: State = {
    internalOpen: false,
    triggerPressing: false,
    pressingOptionId: null,
    entered: false,
    autoDropUp: false,
  };

  private isOpen(): boolean {
    return this.viewModel.open !== undefined ? this.viewModel.open : this.state.internalOpen;
  }

  onCreate(): void {
    if (this.isOpen()) {
      this.setState({ entered: true });
    }
  }

  onViewModelUpdate(prev?: Readonly<SelectMenuProps>): void {
    const wasOpen = prev?.open !== undefined ? prev.open : this.state.internalOpen;
    const nowOpen = this.isOpen();
    if (nowOpen && !wasOpen) {
      this.setState({ entered: false, pressingOptionId: null });
      this.animate({ duration: 0.15, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
        this.setState({ entered: true });
      });
    } else if (!nowOpen && wasOpen) {
      this.setState({ entered: false, pressingOptionId: null });
    }
  }

  private setOpen(next: boolean): void {
    if (this.viewModel.open === undefined) {
      if (next) {
        this.setState({ internalOpen: true, entered: false, pressingOptionId: null });
        this.animate({ duration: 0.15, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
          this.setState({ entered: true });
        });
      } else {
        this.setState({ internalOpen: false, entered: false, pressingOptionId: null });
      }
    }
    this.viewModel.onOpenChange?.(next);
  }

  onRender(): void {
    const {
      id,
      label,
      triggerAccessibilityLabel,
      value,
      options,
      disabled,
      minWidth = 148,
      align = "right",
      placement = "auto",
      onChange,
    } = this.viewModel;
    const { dark, c, m } = resolveEnvironment(this);
    const open = !disabled && this.isOpen();
    const selectedOption = options.find((opt) => opt.id === value) ?? options[0];
    const triggerHeight = m.touch ? 36 : 30;
    const optionFontSize = m.touch ? 14 : 13;
    const maxOptionUnits = options.reduce((max, option) => {
      let units = 0;
      for (let i = 0; i < option.title.length; i++) {
        units += option.title.charCodeAt(i) > 255 ? 1.85 : 1;
      }
      return Math.max(max, units);
    }, 0);
    const estimatedMenuWidth = Math.ceil(maxOptionUnits * (optionFontSize * 0.64) + 68);
    const menuWidth = Math.min(360, Math.max(minWidth, 176, estimatedMenuWidth));
    const glassClass = dark ? "oc-liquid-glass oc-dark" : "oc-liquid-glass";
    const dropUp = placement === "up" || (placement === "auto" && this.state.autoDropUp);
    const entered = this.state.entered || this.viewModel.open === true;

    <view
      zIndex={open ? 90 : 1}
      alignItems={!isWeb ? (align === "left" ? "flex-start" : "flex-end") : undefined}
      onViewportChanged={
        isWeb
          ? (_vp, frame) => {
              if (placement !== "auto") return;
              const estimatedMenuHeight = Math.min(320, options.length * (m.touch ? 40 : 34) + 16);
              const shouldFlip = frame.y > estimatedMenuHeight + 24 && frame.y > 380;
              if (shouldFlip !== this.state.autoDropUp) {
                this.setState({ autoDropUp: shouldFlip });
              }
            }
          : undefined
      }
    >
      <view
        class="oc-pill-button oc-select-trigger"
        accessibilityId={id}
        accessibilityLabel={triggerAccessibilityLabel ?? `${label}: ${selectedOption?.title ?? ""}`}
        accessibilityCategory="button"
        accessibilityStateDisabled={disabled}
        accessibilityStateSelected={open}
        onTouch={
          disabled
            ? undefined
            : (e) => {
                const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                if (down !== this.state.triggerPressing) {
                  this.setState({ triggerPressing: down });
                }
              }
        }
        onTap={
          disabled
            ? undefined
            : () => {
                triggerHaptic("selection");
                this.setOpen(!open);
              }
        }
        minWidth={minWidth}
        minHeight={triggerHeight}
        paddingLeft={12}
        paddingRight={10}
        paddingTop={4}
        paddingBottom={4}
        borderRadius={m.radii.control}
        backgroundColor={this.state.triggerPressing || open ? c.navCurrent : c.trackSubtle}
        borderWidth={0.5}
        borderColor={open ? c.accent : c.border}
        scaleX={this.state.triggerPressing && !disabled ? 0.98 : 1}
        scaleY={this.state.triggerPressing && !disabled ? 0.98 : 1}
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
        gap={8}
        opacity={disabled ? 0.5 : 1}
      >
        <label
          value={selectedOption?.title ?? ""}
          font={m.fonts.controlCompact}
          color={disabled ? c.disabled : c.ink}
          flexShrink={1}
          numberOfLines={1}
        />
        <Icon name={open ? "chevronUp" : "chevronDown"} size={13} color={c.muted} />
      </view>

      {isWeb && open && (
        <view
          position="absolute"
          top={-700}
          bottom={-700}
          left={-700}
          right={-700}
          zIndex={75}
          onTap={() => this.setOpen(false)}
          accessibilityNavigation="ignored"
        />
      )}

      {open && (
        <glass
          class={`${glassClass} oc-select-menu ui-choice-select__menu`}
          position={isWeb ? "absolute" : "relative"}
          top={isWeb ? (dropUp ? undefined : triggerHeight + 6) : undefined}
          bottom={isWeb ? (dropUp ? triggerHeight + 6 : undefined) : undefined}
          left={isWeb ? (align === "left" ? 0 : undefined) : undefined}
          right={isWeb ? (align === "right" ? 0 : undefined) : undefined}
          marginTop={isWeb ? undefined : 6}
          width={menuWidth}
          minWidth={menuWidth}
          zIndex={85}
          borderRadius={m.radii.card - 2}
          glassStyle="regular"
          backgroundColor={c.alert}
          glassTintColor={c.glassTint}
          borderWidth={0.5}
          borderColor={c.glassBorder}
          boxShadow={dark ? "complex 0 14 32 rgba(0, 0, 0, 0.44)" : "complex 0 10 26 rgba(24, 24, 28, 0.13)"}
          padding={4}
          gap={2}
          opacity={entered ? 1 : 0}
          scaleX={entered ? 1 : 0.96}
          scaleY={entered ? 1 : 0.96}
          slowClipping={true}
        >
          {options.forEach((option) => {
            const isSelected = option.id === value;
            const isDisabled = Boolean(option.disabled);
            const isPressing = this.state.pressingOptionId === option.id && !isDisabled;
            <view
              key={option.id}
              class="oc-settings-row"
              accessibilityId={`${id}-option-${option.id || "default"}`}
              accessibilityLabel={option.title}
              accessibilityCategory="button"
              accessibilityStateSelected={isSelected}
              accessibilityStateDisabled={isDisabled}
              onTouch={
                isDisabled
                  ? undefined
                  : (e) => {
                      const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                      if ((down ? option.id : null) !== this.state.pressingOptionId) {
                        this.setState({ pressingOptionId: down ? option.id : null });
                      }
                    }
              }
              onTap={
                isDisabled
                  ? undefined
                  : () => {
                      triggerHaptic("selection");
                      this.setOpen(false);
                      if (option.id !== value) onChange(option.id);
                    }
              }
              minHeight={m.touch ? 38 : 32}
              paddingLeft={10}
              paddingRight={10}
              paddingTop={6}
              paddingBottom={6}
              borderRadius={m.radii.control}
              backgroundColor={isPressing ? c.navCurrent : isSelected ? c.trackSoft : undefined}
              flexDirection="row"
              alignItems="center"
              justifyContent="space-between"
              gap={12}
            >
              <label
                value={option.title}
                font={isSelected ? m.fonts.control : m.fonts.body}
                color={isDisabled ? c.disabled : isSelected || isPressing ? c.ink : c.muted}
                flexShrink={1}
                numberOfLines={1}
              />
              <view
                width={16}
                height={16}
                alignItems="center"
                justifyContent="center"
                accessibilityNavigation="ignored"
              >
                {isSelected && <Icon name="check" size={14} color={c.accent} />}
              </view>
            </view>;
          })}
        </glass>
      )}
    </view>;
  }
}
