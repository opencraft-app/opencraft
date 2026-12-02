import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { TouchEventState, type TouchEvent } from "valdi_tsx/src/GestureEvents";
import { resolveEnvironment } from "./Environment";
import { triggerHaptic } from "./haptics";
import { Icon, type IconName } from "./Icon";

type Props = {
  id: string;
  title: string;
  accessibilityLabel?: string;
  variant?: "primary" | "secondary" | "quiet" | "ghost" | "danger";
  size?: "sm" | "md";
  leadingIcon?: IconName;
  trailingIcon?: IconName;
  justify?: "center" | "space-between";
  loading?: boolean;
  touch?: boolean;
  disabled?: boolean;
  dark?: boolean;
  onPress(): void;
};

type State = { pressing: boolean };

/**
 * Adaptive OpenCraft control button (macOS desktop compact + touch density)
 * with tactile micro-scale press feedback and touch-cancel safety.
 */
export class Button extends StatefulComponent<Props, State> {
  state: State = { pressing: false };

  private handleTouch = (event: TouchEvent): void => {
    const pressing = event.state === TouchEventState.Started || event.state === TouchEventState.Changed;
    if (this.state.pressing === pressing) return;
    this.animate({ duration: 0.11, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ pressing });
    });
  };

  onRender(): void {
    const {
      id,
      title,
      accessibilityLabel,
      variant = "primary",
      size = "md",
      leadingIcon,
      trailingIcon,
      justify = "center",
      loading = false,
      disabled,
      onPress,
    } = this.viewModel;
    const { c, m } = resolveEnvironment(this);
    const isDisabled = Boolean(disabled || loading);
    const pressing = this.state.pressing && !isDisabled;
    const isSmall = size === "sm";
    const isGhost = variant === "ghost";
    const minHeight = isSmall ? m.sizes.buttonSmHeight : m.sizes.buttonHeight;
    const padX = isGhost ? 8 : isSmall ? 11 : m.sizes.buttonPaddingX;
    const radius = isSmall ? m.radii.control - 1 : m.radii.control;
    const background = isGhost
      ? pressing
        ? c.trackSoft
        : undefined
      : variant === "primary"
        ? c.primaryButton
        : variant === "danger"
          ? c.dangerSurface
          : pressing
            ? c.navCurrent
            : c.trackSoft;
    const foreground = isGhost
      ? pressing
        ? c.ink
        : c.muted
      : variant === "primary"
        ? c.primaryButtonForeground
        : variant === "danger"
          ? c.danger
          : c.ink;
    const borderWidth = isGhost || variant === "primary" ? 0 : 0.5;
    const borderColor = variant === "danger" ? c.danger : c.border;

    <view
      class={isGhost ? "oc-ghost-button" : "oc-pill-button"}
      accessibilityId={id}
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityCategory="button"
      accessibilityStateDisabled={isDisabled}
      onTouch={isDisabled ? undefined : this.handleTouch}
      onTap={
        isDisabled
          ? undefined
          : () => {
              triggerHaptic(variant === "danger" ? "warning" : "light");
              onPress();
            }
      }
      minHeight={minHeight}
      paddingLeft={padX}
      paddingRight={padX}
      paddingTop={4}
      paddingBottom={4}
      flexDirection="row"
      justifyContent={justify}
      alignItems="center"
      gap={6}
      borderRadius={radius}
      borderWidth={borderWidth}
      borderColor={borderColor}
      scaleX={pressing ? 0.975 : 1}
      scaleY={pressing ? 0.975 : 1}
      opacity={isDisabled ? 0.48 : pressing ? 0.9 : 1}
      backgroundColor={background}
    >
      <layout flexDirection="row" alignItems="center" gap={6} flexShrink={1} minWidth={0}>
        {loading ? (
          <Icon name="refresh" size={isSmall ? 13 : 14} color={foreground} />
        ) : leadingIcon ? (
          <Icon name={leadingIcon} size={isSmall ? 13 : 14} color={foreground} />
        ) : null}
        <label
          value={title}
          color={foreground}
          font={isSmall ? m.fonts.controlCompact : m.fonts.control}
          textAlign={justify === "space-between" ? "left" : "center"}
          numberOfLines={0}
          flexShrink={1}
        />
      </layout>
      {trailingIcon && (
        <Icon name={trailingIcon} size={isSmall ? 13 : 14} color={variant === "primary" ? foreground : c.muted} />
      )}
    </view>;
  }
}
