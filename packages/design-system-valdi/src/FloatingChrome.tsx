import { AnimationCurve } from "valdi_core/src/AnimationOptions";
import { Component, StatefulComponent } from "valdi_core/src/Component";
import { Device } from "valdi_core/src/Device";
import {
  GeometricPathBuilder,
  GeometricPathScaleType,
  type GeometricPath,
} from "valdi_core/src/GeometricPath";
import { TouchEventState, type TouchEvent } from "valdi_tsx/src/GestureEvents";
import { resolveEnvironment } from "./Environment";
import { triggerHaptic, type HapticStyle } from "./haptics";
import { Icon, type IconName } from "./Icon";

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";
const OCTANT_STEP = Math.PI / 4;
const OCTANT_CONTROL_SCALE = 1 / Math.cos(Math.PI / 8);
const ringPathCache = new Map<string, GeometricPath>();

export function parseIosMajorVersion(versionRaw: string | undefined | null): number {
  if (!versionRaw) return 0;
  const match = /(\d+)/.exec(versionRaw);
  if (!match) return 0;
  const parsed = parseInt(match[1]!, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns `true` only when Apple's native hardware-composited `UIGlassEffect`
 * (`SCValdiGlassView` on iOS/iPadOS 26+) is active.
 * On Android (`Device.isAndroid()`), Web (`isWeb`), and iOS < 26, floating
 * pills render our multi-layer self-drawn optical Clear Liquid Glass capsule.
 */
export function shouldUseNativeIos26LiquidGlass(forceSelfDrawn?: boolean): boolean {
  if (forceSelfDrawn || isWeb) return false;
  try {
    if (!Device.isIOS()) return false;
    return parseIosMajorVersion(Device.getSystemVersion()) >= 26;
  } catch {
    return false;
  }
}

function appendQuadArc(
  builder: GeometricPathBuilder,
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  stepAngle: number,
  segments: number,
): void {
  for (let i = 0; i < segments; i++) {
    const a0 = startAngle + i * stepAngle;
    const a1 = a0 + stepAngle;
    const am = (a0 + a1) * 0.5;
    const ctrlX = cx + radius * OCTANT_CONTROL_SCALE * Math.cos(am);
    const ctrlY = cy + radius * OCTANT_CONTROL_SCALE * Math.sin(am);
    const endX = cx + radius * Math.cos(a1);
    const endY = cy + radius * Math.sin(a1);
    builder.quadTo(ctrlX, ctrlY, endX, endY);
  }
}

function appendCapsuleContour(
  builder: GeometricPathBuilder,
  x0: number,
  y0: number,
  w: number,
  h: number,
  clockwise: boolean,
): void {
  if (w <= 0 || h <= 0) return;
  const r = Math.min(w, h) * 0.5;
  const lx = x0 + r;
  const rx = x0 + w - r;
  const ty = y0 + r;
  const by = y0 + h - r;

  if (clockwise) {
    builder.moveTo(lx, y0);
    if (rx > lx) builder.lineTo(rx, y0);
    appendQuadArc(builder, rx, ty, r, -Math.PI / 2, OCTANT_STEP, 2);
    if (by > ty) builder.lineTo(x0 + w, by);
    appendQuadArc(builder, rx, by, r, 0, OCTANT_STEP, 2);
    if (rx > lx) builder.lineTo(lx, y0 + h);
    appendQuadArc(builder, lx, by, r, Math.PI / 2, OCTANT_STEP, 2);
    if (by > ty) builder.lineTo(x0, ty);
    appendQuadArc(builder, lx, ty, r, Math.PI, OCTANT_STEP, 2);
    builder.close();
  } else {
    builder.moveTo(lx, y0);
    appendQuadArc(builder, lx, ty, r, -Math.PI / 2, -OCTANT_STEP, 2);
    if (by > ty) builder.lineTo(x0, by);
    appendQuadArc(builder, lx, by, r, -Math.PI, -OCTANT_STEP, 2);
    if (rx > lx) builder.lineTo(rx, y0 + h);
    appendQuadArc(builder, rx, by, r, Math.PI / 2, -OCTANT_STEP, 2);
    if (by > ty) builder.lineTo(x0 + w, ty);
    appendQuadArc(builder, rx, ty, r, 0, -OCTANT_STEP, 2);
    if (rx > lx) builder.lineTo(lx, y0);
    builder.close();
  }
}

/**
 * Builds a non-zero-winding hollow capsule bevel ring (`outerCW - innerCCW`)
 * rendered natively on Android (`com.snap.valdi.views.ShapeView` `Canvas.drawPath`
 * with anti-aliased `LinearGradient` shader) and iOS < 26 (`SCValdiShapeView`),
 * leaving the interior 100% transparent while painting a true 360° directional
 * specular Liquid Glass rim.
 */
export function buildHollowCapsuleRingPath(
  width: number,
  height: number,
  ringThickness = 1.15,
): GeometricPath {
  const safeW = Math.max(4, Math.round(width * 2) / 2);
  const safeH = Math.max(4, Math.round(height * 2) / 2);
  const safeT = Math.max(0.5, Math.min(ringThickness, Math.min(safeW, safeH) * 0.25));
  const key = `${safeW}x${safeH}:${safeT}`;
  const cached = ringPathCache.get(key);
  if (cached) return cached;

  const builder = new GeometricPathBuilder(safeW, safeH, GeometricPathScaleType.Fill);
  appendCapsuleContour(builder, 0, 0, safeW, safeH, true);
  appendCapsuleContour(builder, safeT, safeT, safeW - safeT * 2, safeH - safeT * 2, false);
  const built = builder.build();
  ringPathCache.set(key, built);
  return built;
}

export type EdgeFadeScrimProps = {
  readonly edge: "top" | "bottom";
  readonly dark?: boolean;
  readonly tone?: "canvas" | "surface";
  readonly height: number;
  readonly offset?: number;
};

function extractColorRgb(color: string | undefined, fallbackRgb: string): string {
  if (!color) return fallbackRgb;
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
        return `${r}, ${g}, ${b}`;
      }
    }
  }
  const rgbaMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgbaMatch) {
    return `${rgbaMatch[1]}, ${rgbaMatch[2]}, ${rgbaMatch[3]}`;
  }
  return fallbackRgb;
}

/**
 * Non-interactive atmospheric edge dissolve scrim for full-bleed scroll stages
 * where content passes behind floating `<glass>` navigation pills or Composer chrome.
 */
export class EdgeFadeScrim extends Component<EdgeFadeScrimProps> {
  onRender(): void {
    const { edge, tone = "canvas", height, offset = 0 } = this.viewModel;
    const { dark, c } = resolveEnvironment(this);
    const fallbackRgb = dark
      ? tone === "surface"
        ? "32, 32, 36"
        : "24, 24, 26"
      : tone === "surface"
        ? "255, 255, 255"
        : "247, 247, 249";
    const rgb = extractColorRgb(tone === "surface" ? c.surface : c.canvas, fallbackRgb);

    const gradient =
      edge === "top"
        ? `linear-gradient(rgba(${rgb}, 0.90) 0, rgba(${rgb}, 0.62) 0.56, rgba(${rgb}, 0) 1)`
        : `linear-gradient(rgba(${rgb}, 0) 0, rgba(${rgb}, 0.58) 0.48, rgba(${rgb}, 0.92) 1)`;

    <view
      position="absolute"
      left={0}
      right={0}
      top={edge === "top" ? offset : undefined}
      bottom={edge === "bottom" ? offset : undefined}
      height={height}
      background={gradient}
      touchEnabled={false}
      accessibilityNavigation="ignored"
    />;
  }
}

function renderSelfDrawnClearGlassLayers(
  width: number,
  height: number,
  dark: boolean,
  pressing: boolean,
): void {
  const radius = height / 2;
  const contactShadow = dark
    ? "0 3 10 rgba(0, 0, 0, 0.38)"
    : "0 2.5 9 rgba(15, 23, 42, 0.085)";
  const outerContour = dark
    ? "rgba(255, 255, 255, 0.10)"
    : "rgba(15, 23, 42, 0.055)";
  const bodySweepGradient = dark
    ? "linear-gradient(315deg, rgba(255, 255, 255, 0.16) 0%, rgba(255, 255, 255, 0.05) 36%, rgba(255, 255, 255, 0.018) 64%, rgba(255, 255, 255, 0.09) 100%)"
    : "linear-gradient(315deg, rgba(255, 255, 255, 0.44) 0%, rgba(255, 255, 255, 0.14) 34%, rgba(255, 255, 255, 0.055) 62%, rgba(255, 255, 255, 0.24) 100%)";
  const crownMeniscus = dark
    ? "linear-gradient(rgba(255, 255, 255, 0.11) 0%, rgba(255, 255, 255, 0) 100%)"
    : "linear-gradient(rgba(255, 255, 255, 0.30) 0%, rgba(255, 255, 255, 0) 100%)";
  const pressBloom = dark
    ? "radial-gradient(rgba(255, 255, 255, 0.22) 0%, rgba(255, 255, 255, 0.04) 70%, rgba(255, 255, 255, 0) 100%)"
    : "radial-gradient(rgba(255, 255, 255, 0.46) 0%, rgba(255, 255, 255, 0.08) 70%, rgba(255, 255, 255, 0) 100%)";
  const specularRimGradient = dark
    ? "linear-gradient(315deg, rgba(255, 255, 255, 0.38) 0%, rgba(255, 255, 255, 0.09) 44%, rgba(0, 0, 0, 0.28) 74%, rgba(255, 255, 255, 0.20) 100%)"
    : "linear-gradient(315deg, rgba(255, 255, 255, 0.94) 0%, rgba(255, 255, 255, 0.28) 44%, rgba(15, 23, 42, 0.075) 74%, rgba(255, 255, 255, 0.70) 100%)";
  const useLegacyIosBlur = !isWeb && Device.isIOS();

  {/* 1. Unclipped outer contact shadow (never combined with slowClipping) */}
  {!isWeb && (
    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      borderRadius={radius}
      backgroundColor="rgba(0, 0, 0, 0.004)"
      boxShadow={contactShadow}
      touchEnabled={false}
      accessibilityNavigation="ignored"
    />
  )}

  {/* 2. Clamped optical Clear Glass transmission + diagonal reflection + top meniscus */}
  <view
    class={isWeb ? (dark ? "oc-clear-liquid-glass oc-dark" : "oc-clear-liquid-glass") : undefined}
    position="absolute"
    top={0}
    left={0}
    right={0}
    bottom={0}
    borderRadius={radius}
    borderWidth={0.5}
    borderColor={outerContour}
    slowClipping={true}
    touchEnabled={false}
    accessibilityNavigation="ignored"
  >
    {useLegacyIosBlur && (
      <blur
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        blurStyle={dark ? "systemUltraThinMaterialDark" : "systemUltraThinMaterialLight"}
        touchEnabled={false}
      />
    )}
    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      background={bodySweepGradient}
      touchEnabled={false}
    />
    <view
      position="absolute"
      top={0}
      left={0}
      right={0}
      height={Math.round(height * 0.46)}
      background={crownMeniscus}
      touchEnabled={false}
    />
    {pressing && (
      <view
        position="absolute"
        top={0}
        left={0}
        right={0}
        bottom={0}
        background={pressBloom}
        touchEnabled={false}
      />
    )}
  </view>

  {/* 3. Native Android & pre-26 iOS hollow vector specular bevel ring (`ShapeView` / `SCValdiShapeView`) */}
  {!isWeb && (
    <shape
      position="absolute"
      top={0}
      left={0}
      right={0}
      bottom={0}
      path={buildHollowCapsuleRingPath(width, height, 1.15)}
      fillGradient={specularRimGradient}
      touchEnabled={false}
      accessibilityNavigation="ignored"
    />
  )}
}

export type GlassIconPillProps = {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly iconSize?: number;
  readonly size?: number;
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly forceSelfDrawn?: boolean;
  readonly haptic?: HapticStyle;
  readonly onPress: () => void;
};

type PillPressState = {
  pressing: boolean;
};

/**
 * Circular Clear Liquid Glass action button:
 * - iOS / iPadOS 26+: real Apple `UIGlassEffect(style: .clear)` (`interactive: true`)
 * - Android, Web, and iOS < 26: self-drawn multi-layer optical Clear Liquid Glass
 *   with a hollow vector `315deg` specular bevel ring, convex meniscus highlight,
 *   transparent interior transmission, and interactive touch lensing bloom.
 */
export class GlassIconPill extends StatefulComponent<GlassIconPillProps, PillPressState> {
  state: PillPressState = { pressing: false };

  private handleTouch = (event: TouchEvent): void => {
    const nextPressing = event.state === TouchEventState.Started || event.state === TouchEventState.Changed;
    if (nextPressing === this.state.pressing) return;
    this.animate({ duration: 0.12, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ pressing: nextPressing });
    });
  };

  onRender(): void {
    const vm = this.viewModel;
    const { dark, c, m } = resolveEnvironment(this);
    const size = vm.size ?? (m.touch ? 42 : 34);
    const iconSize = vm.iconSize ?? (m.touch ? 20 : 16.5);
    const pressing = this.state.pressing && !vm.disabled;

    if (shouldUseNativeIos26LiquidGlass(vm.forceSelfDrawn)) {
      <glass
        accessibilityId={vm.id}
        accessibilityLabel={vm.label}
        accessibilityCategory="button"
        accessibilityStateSelected={vm.selected}
        accessibilityStateDisabled={vm.disabled}
        onTouch={vm.disabled ? undefined : this.handleTouch}
        onTap={
          vm.disabled
            ? undefined
            : () => {
                triggerHaptic(vm.haptic ?? "light");
                vm.onPress();
              }
        }
        width={size}
        height={size}
        borderRadius="50%"
        glassStyle="clear"
        interactive={!vm.disabled}
        opacity={vm.disabled ? 0.45 : 1}
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
      >
        <Icon name={vm.icon} size={iconSize} color={vm.selected ? c.accent : c.ink} />
      </glass>;
      return;
    }

    <view
      accessibilityId={vm.id}
      accessibilityLabel={vm.label}
      accessibilityCategory="button"
      accessibilityStateSelected={vm.selected}
      accessibilityStateDisabled={vm.disabled}
      onTouch={vm.disabled ? undefined : this.handleTouch}
      onTap={
        vm.disabled
          ? undefined
          : () => {
              triggerHaptic(vm.haptic ?? "light");
              vm.onPress();
            }
      }
      width={size}
      height={size}
      position="relative"
      scaleX={pressing ? 1.04 : 1}
      scaleY={pressing ? 1.04 : 1}
      opacity={vm.disabled ? 0.45 : 1}
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
    >
      {renderSelfDrawnClearGlassLayers(size, size, dark, pressing)}
      <Icon name={vm.icon} size={iconSize} color={vm.selected ? c.accent : c.ink} />
    </view>;
  }
}

export type GlassActionGroupItem = {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly haptic?: HapticStyle;
  readonly onPress: () => void;
};

export type GlassActionGroupPillProps = {
  readonly id?: string;
  readonly items: readonly GlassActionGroupItem[];
  readonly dark?: boolean;
  readonly touch?: boolean;
  readonly height?: number;
  readonly iconSize?: number;
  readonly forceSelfDrawn?: boolean;
};

type GroupPressState = {
  pressingId: string | null;
};

/**
 * Multi-action Clear Liquid Glass capsule:
 * - iOS / iPadOS 26+: real Apple `UIGlassEffect(style: .clear)` (`interactive: true`)
 * - Android, Web, and iOS < 26: self-drawn optical Clear Liquid Glass capsule
 *   sharing the same hollow vector specular bevel ring & transparent transmission.
 */
export class GlassActionGroupPill extends StatefulComponent<GlassActionGroupPillProps, GroupPressState> {
  state: GroupPressState = { pressingId: null };

  private setPressingId(id: string | null): void {
    if (this.state.pressingId === id) return;
    this.animate({ duration: 0.12, curve: AnimationCurve.EaseOut, beginFromCurrentState: true }, () => {
      this.setState({ pressingId: id });
    });
  }

  private renderActionButtons(
    items: readonly GlassActionGroupItem[],
    innerBtnSize: number,
    iconSize: number,
  ): void {
    const { c } = resolveEnvironment(this);
    items.forEach((item) => {
      const pressing = this.state.pressingId === item.id && !item.disabled;
      <view
        key={item.id}
        accessibilityId={item.id}
        accessibilityLabel={item.label}
        accessibilityCategory="button"
        accessibilityStateSelected={item.selected}
        accessibilityStateDisabled={item.disabled}
        onTouch={
          item.disabled
            ? undefined
            : (e) => {
                const down = e.state === TouchEventState.Started || e.state === TouchEventState.Changed;
                this.setPressingId(down ? item.id : null);
              }
        }
        onTap={
          item.disabled
            ? undefined
            : () => {
                triggerHaptic(item.haptic ?? "light");
                item.onPress();
              }
        }
        width={innerBtnSize}
        height={innerBtnSize}
        borderRadius={innerBtnSize / 2}
        backgroundColor={pressing ? c.navCurrent : undefined}
        scaleX={pressing ? 0.92 : 1}
        scaleY={pressing ? 0.92 : 1}
        opacity={item.disabled ? 0.45 : 1}
        alignItems="center"
        justifyContent="center"
      >
        <Icon name={item.icon} size={iconSize} color={item.selected ? c.accent : c.ink} />
      </view>;
    });
  }

  onRender(): void {
    const vm = this.viewModel;
    const items = vm.items;
    if (items.length === 0) return;
    if (items.length === 1) {
      const only = items[0]!;
      <GlassIconPill
        id={only.id}
        label={only.label}
        icon={only.icon}
        iconSize={vm.iconSize}
        size={vm.height}
        dark={vm.dark}
        touch={vm.touch}
        selected={only.selected}
        disabled={only.disabled}
        forceSelfDrawn={vm.forceSelfDrawn}
        haptic={only.haptic}
        onPress={only.onPress}
      />;
      return;
    }

    const { dark, m } = resolveEnvironment(this);
    const pillHeight = vm.height ?? (m.touch ? 42 : 34);
    const innerBtnSize = Math.max(28, pillHeight - 6);
    const iconSize = vm.iconSize ?? (m.touch ? 20 : 16.5);
    const pillWidth = 8 + items.length * innerBtnSize + Math.max(0, items.length - 1) * 2;
    const anyPressing = this.state.pressingId !== null;

    if (shouldUseNativeIos26LiquidGlass(vm.forceSelfDrawn)) {
      <glass
        accessibilityId={vm.id}
        flexDirection="row"
        alignItems="center"
        height={pillHeight}
        paddingLeft={4}
        paddingRight={4}
        gap={2}
        borderRadius="50%"
        glassStyle="clear"
        interactive={true}
        flexShrink={0}
      >
        {this.renderActionButtons(items, innerBtnSize, iconSize)}
      </glass>;
      return;
    }

    <view
      accessibilityId={vm.id}
      position="relative"
      width={pillWidth}
      height={pillHeight}
      paddingLeft={4}
      paddingRight={4}
      gap={2}
      flexDirection="row"
      alignItems="center"
      scaleX={anyPressing ? 1.025 : 1}
      scaleY={anyPressing ? 1.025 : 1}
      flexShrink={0}
    >
      {renderSelfDrawnClearGlassLayers(pillWidth, pillHeight, dark, anyPressing)}
      {this.renderActionButtons(items, innerBtnSize, iconSize)}
    </view>;
  }
}
