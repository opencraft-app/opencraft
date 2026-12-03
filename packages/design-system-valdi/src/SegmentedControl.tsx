import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { StatefulComponent } from "valdi_core/src/Component";
import { systemFont, systemMediumFont } from "valdi_core/src/SystemFont";
import { TouchEventState } from "valdi_tsx/src/GestureEvents";
import { resolveEnvironment } from "./Environment";
import { triggerHaptic } from "./haptics";

type Option = { id: string; title: string; disabled?: boolean };
type Props = {
  id: string;
  label: string;
  value: string;
  options: readonly Option[];
  disabled?: boolean;
  compact?: boolean;
  touch?: boolean;
  dark?: boolean;
  onChange(value: string): void;
};
type State = {
  displayedIndex: number;
  trackInnerWidth: number;
  pressingIndex: number | null;
};

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

/**
 * Adaptive OpenCraft inset SegmentedControl (macOS 9px/7px rounded-rect + touch density)
 * with native CASpringAnimation thumb sliding and press-cancel safety.
 */
export class SegmentedControl extends StatefulComponent<Props, State> {
  state: State = {
    displayedIndex: 0,
    trackInnerWidth: 0,
    pressingIndex: null,
  };

  private resolveIndex(): number {
    return this.viewModel.options.findIndex((option) => option.id === this.viewModel.value);
  }

  onCreate(): void {
    this.setState({ displayedIndex: this.resolveIndex() });
  }

  onViewModelUpdate(previousViewModel?: Readonly<Props>): void {
    const nextIndex = this.resolveIndex();
    if (!previousViewModel) {
      if (nextIndex !== this.state.displayedIndex) {
        this.setState({ displayedIndex: nextIndex });
      }
      return;
    }
    if (previousViewModel.value !== this.viewModel.value && nextIndex !== this.state.displayedIndex) {
      this.animate({ stiffness: 380, damping: 32, beginFromCurrentState: true }, () => {
        this.setState({ displayedIndex: nextIndex });
      });
    }
  }

  private setPressingIndex(index: number | null): void {
    if (this.state.pressingIndex === index) return;
    this.animate({ duration: 0.1, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ pressingIndex: index });
    });
  }

  private selectOption(index: number, id: string): void {
    if (index >= 0 && index !== this.state.displayedIndex) {
      triggerHaptic("selection");
      this.animate({ stiffness: 380, damping: 32, beginFromCurrentState: true }, () => {
        this.setState({ displayedIndex: index, pressingIndex: null });
      });
    }
    this.viewModel.onChange(id);
  }

  onRender(): void {
    const { id, label, value, options, disabled, compact } = this.viewModel;
    const { dark, c, m } = resolveEnvironment(this);
    const displayedIndex = this.state.displayedIndex;
    const count = Math.max(1, options.length);
    const segmentWidthPct = options.length ? 100 / count : 0;
    const hasMeasuredWidth = !isWeb && this.state.trackInnerWidth > 4 && options.length > 0;
    const segmentWidthPx = hasMeasuredWidth ? this.state.trackInnerWidth / count : 0;
    const optionHeight = compact ? m.sizes.segmentCompactHeight : m.sizes.segmentHeight;
    const fontSize = m.touch ? (compact ? 13 : 13.5) : compact ? 12 : 12.5;
    const maxUnits = options.reduce((max, option) => {
      let units = 0;
      for (let i = 0; i < option.title.length; i++) {
        units += option.title.charCodeAt(i) > 255 ? 1.85 : 1;
      }
      return Math.max(max, units);
    }, 0);
    const minOptionWidth = Math.ceil(maxUnits * (fontSize * 0.62) + 26);
    const naturalTrackWidth = options.length * minOptionWidth + 6;
    const thumbPressing = this.state.pressingIndex === displayedIndex && !disabled;

    <view
      class="oc-segment-track"
      accessibilityId={id}
      accessibilityLabel={label}
      minWidth={naturalTrackWidth}
      maxWidth="100%"
      flexShrink={1}
      borderRadius={m.radii.segmentTrack}
      backgroundColor={c.trackSubtle}
      borderWidth={0.5}
      borderColor={c.border}
      padding={2.5}
      opacity={disabled ? 0.5 : 1}
    >
      <view
        class="oc-segment-options"
        flexDirection="row"
        width="100%"
        minWidth={0}
        flexShrink={1}
        onLayout={(frame) => {
          if (frame.width > 4 && Math.abs(frame.width - this.state.trackInnerWidth) > 0.5) {
            this.setState({ trackInnerWidth: frame.width });
          }
        }}
      >
        {displayedIndex >= 0 && (
          <view
            class="oc-segment-thumb"
            position="absolute"
            left={hasMeasuredWidth ? 0 : `${displayedIndex * segmentWidthPct}%`}
            width={hasMeasuredWidth ? segmentWidthPx : `${segmentWidthPct}%`}
            translationX={hasMeasuredWidth ? displayedIndex * segmentWidthPx : undefined}
            scaleX={thumbPressing ? 0.975 : 1}
            scaleY={thumbPressing ? 0.975 : 1}
            top={0}
            bottom={0}
            borderRadius={m.radii.segmentThumb}
            backgroundColor={c.segmentThumb}
            borderWidth={0.5}
            borderColor={c.border}
            boxShadow={dark ? "complex 0 1 3 rgba(0, 0, 0, 0.24)" : "complex 0 1 3 rgba(0, 0, 0, 0.08)"}
            accessibilityNavigation="ignored"
          />
        )}
        {options.forEach((option, index) => {
          const selected = option.id === value;
          const optionDisabled = disabled || option.disabled;
          const isPressingInactive = !selected && this.state.pressingIndex === index && !optionDisabled;
          <view
            key={option.id}
            class="oc-segment-option"
            accessibilityId={`${id}-${option.id}`}
            accessibilityLabel={option.title}
            accessibilityCategory="button"
            accessibilityStateSelected={selected}
            accessibilityStateDisabled={optionDisabled}
            onTouch={
              optionDisabled
                ? undefined
                : (e) => {
                    const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                    this.setPressingIndex(down ? index : null);
                  }
            }
            onTap={optionDisabled ? undefined : () => this.selectOption(index, option.id)}
            flexGrow={1}
            flexShrink={1}
            flexBasis={minOptionWidth}
            minWidth={0}
            minHeight={optionHeight}
            paddingLeft={8}
            paddingRight={8}
            paddingTop={2}
            paddingBottom={2}
            justifyContent="center"
            alignItems="center"
            borderRadius={m.radii.segmentThumb}
            backgroundColor={isPressingInactive ? c.trackSoft : undefined}
          >
            <label
              value={option.title}
              font={selected ? systemMediumFont(fontSize) : systemFont(fontSize)}
              color={optionDisabled ? c.disabled : selected || isPressingInactive ? c.ink : c.muted}
              textAlign="center"
              numberOfLines={1}
            />
          </view>;
        })}
      </view>
    </view>;
  }
}
