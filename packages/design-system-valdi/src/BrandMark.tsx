import { Component } from "valdi_core/src/Component";
import { systemSemiboldFont } from "valdi_core/src/SystemFont";
import { resolveEnvironment } from "./Environment";
import { Icon } from "./Icon";

export type BrandMarkProps = {
  readonly size?: number;
  readonly dark?: boolean;
  /** Optional custom product name; renders authentic OpenCraft `< / >` vector mark for default OpenCraft branding. */
  readonly productName?: string;
};

/**
 * Shared OpenCraft squircle brand mark (`opencraft-icon.svg` vector contour)
 * with downstream custom product initial fallback.
 */
export class BrandMark extends Component<BrandMarkProps> {
  onRender(): void {
    const size = this.viewModel.size ?? 52;
    const { dark, c } = resolveEnvironment(this);
    const rawName = (this.viewModel.productName ?? "OpenCraft").trim();
    const isOpenCraft = rawName.length === 0 || rawName.toLowerCase() === "opencraft";
    const radius = Math.round(size * 0.25);
    const tileBg = dark ? "#262628" : "#202020";

    <view
      width={size}
      height={size}
      borderRadius={radius}
      backgroundColor={tileBg}
      borderWidth={dark ? 0.5 : 0}
      borderColor={dark ? c.glassBorder : undefined}
      boxShadow={
        dark
          ? "complex 0 8 22 rgba(0, 0, 0, 0.36)"
          : "complex 0 6 18 rgba(24, 24, 28, 0.14)"
      }
      alignItems="center"
      justifyContent="center"
      accessibilityNavigation="ignored"
    >
      {isOpenCraft ? (
        <Icon name="brandOpenCraft" size={Math.round(size * 0.72)} color="#ffffff" />
      ) : (
        <label
          value={rawName.slice(0, 1).toUpperCase()}
          font={systemSemiboldFont(Math.round(size * 0.44))}
          color="#ffffff"
        />
      )}
    </view>;
  }
}
