export interface SafeEdgeInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface SafeHeaderControlsInsets {
  /**
   * Additional leading width inside the top header band reserved for native
   * window controls (e.g. macOS Electron traffic lights `78px` when not
   * fullscreen, iPadOS 26 windowed `🔴🟡🟢` capsule via `UIViewLayoutRegion`,
   * or left-aligned Linux/RTL Window Controls Overlay buttons).
   */
  readonly left: number;
  /**
   * Additional trailing width inside the top header band reserved for native
   * window controls (e.g. Windows / Linux Electron & PWA `titleBarOverlay`
   * caption buttons `─ □ ✕`).
   */
  readonly right: number;
  /**
   * Vertical height of the top corner window-controls band when corner chrome
   * is present (e.g. `~52pt` on iPadOS 26 windowed mode, `38–46px` on desktop
   * titlebar overlays), used to keep stacked sidebar/content items clear of
   * corner controls without pushing the entire window down.
   */
  readonly top: number;
}

/**
 * Unified cross-host safe-area contract shared across:
 * 1. iPadOS 26 / iOS Native UIKit (`UIView.safeAreaInsets` + `UIViewLayoutRegion`)
 * 2. iPadOS 26 / iOS Hybrid `WKWebView` (`--safe-layout-inset-*` + `data-opencraft-safe-header-*`)
 * 3. Electron Desktop (`darwin` hiddenInset traffic lights + fullscreen toggle, `win32`/`linux` WCO)
 * 4. Pure Browser & Standalone PWA (`env(safe-area-inset-*)` + `navigator.windowControlsOverlay`)
 */
export interface WindowSafeArea {
  readonly edge: SafeEdgeInsets;
  readonly header: SafeHeaderControlsInsets;
}

export interface RawSafeAreaInput {
  readonly safeAreaTop?: number;
  readonly safeAreaRight?: number;
  readonly safeAreaBottom?: number;
  readonly safeAreaLeft?: number;
  readonly safeHeaderLeft?: number;
  readonly safeHeaderRight?: number;
  readonly safeHeaderTop?: number;
}

export const ZERO_WINDOW_SAFE_AREA: WindowSafeArea = {
  edge: { top: 0, right: 0, bottom: 0, left: 0 },
  header: { left: 0, right: 0, top: 0 },
};

function clampNonNegative(value: number | undefined, fallback: number): number {
  const resolved = value !== undefined ? value : fallback;
  return typeof resolved === "number" && Number.isFinite(resolved) && resolved > 0
    ? resolved
    : 0;
}

export function resolveWindowSafeArea(
  input?: RawSafeAreaInput | null,
  fallback: WindowSafeArea = ZERO_WINDOW_SAFE_AREA,
): WindowSafeArea {
  const edgeTop = clampNonNegative(input?.safeAreaTop, fallback.edge.top);
  const edgeRight = clampNonNegative(input?.safeAreaRight, fallback.edge.right);
  const edgeBottom = clampNonNegative(input?.safeAreaBottom, fallback.edge.bottom);
  const edgeLeft = clampNonNegative(input?.safeAreaLeft, fallback.edge.left);
  const headerLeft = clampNonNegative(input?.safeHeaderLeft, fallback.header.left);
  const headerRight = clampNonNegative(input?.safeHeaderRight, fallback.header.right);
  const headerTop = clampNonNegative(input?.safeHeaderTop, Math.max(fallback.header.top, edgeTop));

  return {
    edge: {
      top: edgeTop,
      right: edgeRight,
      bottom: edgeBottom,
      left: edgeLeft,
    },
    header: {
      left: headerLeft,
      right: headerRight,
      top: Math.max(edgeTop, headerTop),
    },
  };
}

export interface SplitShellSafeAreaOptions {
  readonly splitSidebarVisible: boolean;
  readonly sidebarWidth?: number;
  readonly baseHeaderInsetX?: number;
  readonly headerControlClearanceGap?: number;
  readonly headerControlButtonHeight?: number;
}

export interface SplitShellSafeAreaAllocation {
  readonly sidebarTopPad: number;
  readonly sidebarBottomPad: number;
  readonly sidebarHeaderLeftPad: number;
  readonly sidebarHeaderRightPad: number;
  readonly sidebarHeaderBottomPad: number;
  readonly sidebarBodyLeftPad: number;
  readonly stageSafeArea: WindowSafeArea;
  readonly drawerTopPad: number;
  readonly drawerBottomPad: number;
  readonly drawerHeaderLeftPad: number;
  readonly drawerHeaderBottomPad: number;
  readonly drawerBodyLeftPad: number;
}

/**
 * Pure geometric allocation of `WindowSafeArea` across a split-view shell
 * (persistent leading sidebar + elevated main stage + transient compact drawer).
 *
 * Leaf surfaces never branch on Electron, browser, or iPadOS host names:
 * - When `splitSidebarVisible` is true, the `sidebarWidth` rail absorbs `edge.left`
 *   and `header.left` (`🔴🟡🟢` on macOS Electron & iPadOS 26 windowed mode), while
 *   `stageSafeArea` retains `edge.right` and `header.right` (`─ □ ✕` on Windows/Linux).
 * - When `splitSidebarVisible` is false (collapsed sidebar or narrow window),
 *   `stageSafeArea` inherits `edge.left` and `header.left` so the stage's leading
 *   `[◫]` sidebar toggle shifts cleanly past the window controls on the same row.
 */
export function allocateSplitShellSafeArea(
  safeArea: WindowSafeArea,
  options: SplitShellSafeAreaOptions,
): SplitShellSafeAreaAllocation {
  const sidebarWidth = options.sidebarWidth ?? 288;
  const baseInsetX = options.baseHeaderInsetX ?? 12;
  const clearanceGap = options.headerControlClearanceGap ?? 6;
  const buttonHeight = options.headerControlButtonHeight ?? 42;

  const computeHeaderBandMetrics = (hasCornerControl: boolean) => {
    const naturalTopPad = Math.max(8, safeArea.edge.top + 6);
    const topPad =
      hasCornerControl && safeArea.header.top > safeArea.edge.top
        ? Math.max(naturalTopPad, Math.round((safeArea.header.top - buttonHeight) / 2))
        : naturalTopPad;
    const minBandHeight = hasCornerControl ? Math.max(0, safeArea.header.top + 2) : 0;
    const bottomPad = Math.max(6, minBandHeight - topPad - buttonHeight);
    return { topPad, bottomPad };
  };

  const hasLeadingControls = safeArea.header.left > 0;
  const leadingControlPad = hasLeadingControls
    ? Math.max(baseInsetX + safeArea.edge.left, safeArea.edge.left + safeArea.header.left + clearanceGap)
    : baseInsetX + safeArea.edge.left;

  const sidebarBand = computeHeaderBandMetrics(hasLeadingControls);
  const sidebarConsumedLeft = options.splitSidebarVisible ? sidebarWidth : 0;
  const remainingStageHeaderLeft = Math.max(
    0,
    safeArea.edge.left + safeArea.header.left - sidebarConsumedLeft,
  );
  const remainingStageEdgeLeft = options.splitSidebarVisible
    ? 0
    : safeArea.edge.left;

  return {
    sidebarTopPad: sidebarBand.topPad,
    sidebarBottomPad: Math.max(6, safeArea.edge.bottom + 2),
    sidebarHeaderLeftPad: leadingControlPad,
    sidebarHeaderRightPad: baseInsetX,
    sidebarHeaderBottomPad: sidebarBand.bottomPad,
    sidebarBodyLeftPad: safeArea.edge.left,
    stageSafeArea: {
      edge: {
        top: safeArea.edge.top,
        right: safeArea.edge.right,
        bottom: safeArea.edge.bottom,
        left: remainingStageEdgeLeft,
      },
      header: {
        left: Math.max(0, remainingStageHeaderLeft - remainingStageEdgeLeft),
        right: safeArea.header.right,
        top: safeArea.header.top,
      },
    },
    drawerTopPad: sidebarBand.topPad,
    drawerBottomPad: Math.max(6, safeArea.edge.bottom + 2),
    drawerHeaderLeftPad: leadingControlPad,
    drawerHeaderBottomPad: sidebarBand.bottomPad,
    drawerBodyLeftPad: safeArea.edge.left,
  };
}

/**
 * Computes padding for any top-of-stage header bar (chat header, settings/app
 * subpage header, welcome header) from its allocated `WindowSafeArea`.
 */
export function resolveStageHeaderPadding(
  safeArea: WindowSafeArea,
  options?: {
    readonly baseInsetX?: number;
    readonly baseTop?: number;
    readonly baseBottom?: number;
    readonly clearanceGap?: number;
    readonly buttonHeight?: number;
  },
): {
  readonly paddingTop: number;
  readonly paddingBottom: number;
  readonly paddingLeft: number;
  readonly paddingRight: number;
} {
  const baseX = options?.baseInsetX ?? 14;
  const baseTop = options?.baseTop ?? 8;
  const baseBottom = options?.baseBottom ?? 8;
  const gap = options?.clearanceGap ?? 6;
  const btnHeight = options?.buttonHeight ?? 42;

  const hasCornerIntrusion = safeArea.header.left > 0 || safeArea.header.right > 0;
  const naturalTop = Math.max(baseTop, safeArea.edge.top + 6);
  const paddingTop =
    hasCornerIntrusion && safeArea.header.top > safeArea.edge.top
      ? Math.max(naturalTop, Math.round((safeArea.header.top - btnHeight) / 2))
      : naturalTop;
  const minBand = hasCornerIntrusion ? Math.max(0, safeArea.header.top + 2) : 0;
  const paddingBottom = Math.max(baseBottom, minBand - paddingTop - btnHeight);

  const paddingLeft =
    safeArea.header.left > 0
      ? Math.max(baseX + safeArea.edge.left, safeArea.edge.left + safeArea.header.left + gap)
      : baseX + safeArea.edge.left;
  const paddingRight =
    safeArea.header.right > 0
      ? Math.max(baseX + safeArea.edge.right, safeArea.edge.right + safeArea.header.right + gap)
      : baseX + safeArea.edge.right;

  return {
    paddingTop,
    paddingBottom,
    paddingLeft,
    paddingRight,
  };
}
