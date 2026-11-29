import { workbenchWindowMetrics } from "@opencraft/workbench-runtime/window-metrics";
import type { PrivateStorage } from "./private-storage.js";

export const MAIN_WINDOW_FRAME_STORAGE_KEY = "main-window-frame";
const SAVE_DEBOUNCE_MS = 400;
const MIN_REACHABLE_WIDTH = 120;
const MIN_REACHABLE_HEIGHT = 80;

export interface DisplayWorkArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PersistedWindowFrame {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly maximized: boolean;
}

export interface InitialWindowPlacement {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
  readonly maximized: boolean;
  /** True when saved coordinates were off-screen and dropped so the OS centers the window. */
  readonly usedDisplayFallback: boolean;
}

export interface TrackableDesktopWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isFullScreen(): boolean;
  isMaximized(): boolean;
  getNormalBounds(): DisplayWorkArea;
  on(
    event: "resize" | "move" | "maximize" | "unmaximize" | "close",
    listener: () => void,
  ): unknown;
  off(
    event: "resize" | "move" | "maximize" | "unmaximize" | "close",
    listener: () => void,
  ): unknown;
}

export interface DisplayScreenPort {
  getPrimaryDisplay(): { readonly id: number; readonly workArea: DisplayWorkArea };
  getAllDisplays(): readonly { readonly id: number; readonly workArea: DisplayWorkArea }[];
}

function roundFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function collectDisplayWorkAreas(screenPort: DisplayScreenPort): DisplayWorkArea[] {
  try {
    const primary = screenPort.getPrimaryDisplay();
    const others = screenPort.getAllDisplays().filter((display) => display.id !== primary.id);
    return [primary, ...others].map((display) => display.workArea);
  } catch {
    return [];
  }
}

export function parsePersistedWindowFrame(raw: string | null): PersistedWindowFrame | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const rawWidth = roundFinite(record.width);
  const rawHeight = roundFinite(record.height);
  if (rawWidth === null || rawHeight === null || rawWidth <= 0 || rawHeight <= 0) return null;

  const width = Math.max(workbenchWindowMetrics.minimumWidth, rawWidth);
  const height = Math.max(workbenchWindowMetrics.minimumHeight, rawHeight);
  const maximized = record.maximized === true;
  const x = roundFinite(record.x);
  const y = roundFinite(record.y);
  if (x !== null && y !== null) {
    return { x, y, width, height, maximized };
  }
  return { width, height, maximized };
}

export function resolveInitialWindowPlacement(
  saved: PersistedWindowFrame | null,
  workAreas: readonly DisplayWorkArea[],
): InitialWindowPlacement {
  const minWidth = workbenchWindowMetrics.minimumWidth;
  const minHeight = workbenchWindowMetrics.minimumHeight;
  const primary = workAreas[0];

  const desiredWidth = saved?.width ?? workbenchWindowMetrics.defaultWidth;
  const desiredHeight = saved?.height ?? workbenchWindowMetrics.defaultHeight;
  const maximized = saved?.maximized ?? false;

  if (!primary) {
    return {
      width: Math.max(minWidth, desiredWidth),
      height: Math.max(minHeight, desiredHeight),
      maximized,
      usedDisplayFallback: false,
    };
  }

  if (saved?.x !== undefined && saved.y !== undefined) {
    const requiredWidth = Math.min(MIN_REACHABLE_WIDTH, desiredWidth);
    const requiredHeight = Math.min(MIN_REACHABLE_HEIGHT, desiredHeight);
    let matchedWorkArea: DisplayWorkArea | null = null;
    let bestOverlap = 0;

    for (const area of workAreas) {
      const overlapWidth = Math.max(
        0,
        Math.min(saved.x + desiredWidth, area.x + area.width) - Math.max(saved.x, area.x),
      );
      const overlapHeight = Math.max(
        0,
        Math.min(saved.y + desiredHeight, area.y + area.height) - Math.max(saved.y, area.y),
      );
      const overlap = overlapWidth * overlapHeight;
      if (overlapWidth >= requiredWidth && overlapHeight >= requiredHeight && overlap > bestOverlap) {
        bestOverlap = overlap;
        matchedWorkArea = area;
      }
    }

    if (matchedWorkArea !== null) {
      const width = clamp(desiredWidth, minWidth, matchedWorkArea.width);
      const height = clamp(desiredHeight, minHeight, matchedWorkArea.height);
      const x = clamp(saved.x, matchedWorkArea.x, matchedWorkArea.x + matchedWorkArea.width - width);
      const y = clamp(saved.y, matchedWorkArea.y, matchedWorkArea.y + matchedWorkArea.height - height);
      return { x, y, width, height, maximized, usedDisplayFallback: false };
    }

    return {
      width: clamp(desiredWidth, minWidth, primary.width),
      height: clamp(desiredHeight, minHeight, primary.height),
      maximized,
      usedDisplayFallback: true,
    };
  }

  return {
    width: clamp(desiredWidth, minWidth, primary.width),
    height: clamp(desiredHeight, minHeight, primary.height),
    maximized,
    usedDisplayFallback: false,
  };
}

export function windowConstructorBounds(
  placement: Pick<InitialWindowPlacement, "x" | "y" | "width" | "height">,
): { x?: number; y?: number; width: number; height: number } {
  if (placement.x !== undefined && placement.y !== undefined) {
    return { x: placement.x, y: placement.y, width: placement.width, height: placement.height };
  }
  return { width: placement.width, height: placement.height };
}

function framesEqual(left: PersistedWindowFrame, right: PersistedWindowFrame): boolean {
  return (
    left.x === right.x
    && left.y === right.y
    && left.width === right.width
    && left.height === right.height
    && left.maximized === right.maximized
  );
}

export function readStoredMainWindowFrame(storage: PrivateStorage): PersistedWindowFrame | null {
  try {
    return parsePersistedWindowFrame(storage.read(MAIN_WINDOW_FRAME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export interface WindowFramePersistenceBinding {
  flush(): void;
  dispose(): void;
}

export function bindMainWindowFramePersistence(
  window: TrackableDesktopWindow,
  storage: PrivateStorage,
  options: {
    readonly debounceMs?: number;
    readonly preserveUntilUserChange?: boolean;
  } = {},
): WindowFramePersistenceBinding {
  const debounceMs = options.debounceMs ?? SAVE_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latestCaptured: PersistedWindowFrame | null = null;
  let lastWritten: PersistedWindowFrame | null = null;
  let unlocked = !options.preserveUntilUserChange;

  const captureCurrent = (): PersistedWindowFrame | null => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) {
      return latestCaptured;
    }
    const normal = window.getNormalBounds();
    const width = roundFinite(normal.width);
    const height = roundFinite(normal.height);
    const x = roundFinite(normal.x);
    const y = roundFinite(normal.y);
    if (width === null || height === null || width <= 0 || height <= 0) {
      return latestCaptured;
    }
    const next: PersistedWindowFrame = {
      ...(x !== null && y !== null ? { x, y } : {}),
      width: Math.max(workbenchWindowMetrics.minimumWidth, width),
      height: Math.max(workbenchWindowMetrics.minimumHeight, height),
      maximized: window.isMaximized(),
    };
    latestCaptured = next;
    return next;
  };

  const baseline = options.preserveUntilUserChange ? captureCurrent() : null;

  const unlockIfChanged = (candidate: PersistedWindowFrame | null): boolean => {
    if (unlocked) return candidate !== null;
    if (!candidate) return false;
    if (baseline && framesEqual(candidate, baseline)) return false;
    unlocked = true;
    return true;
  };

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const writeLatest = () => {
    if (!unlocked || !latestCaptured) return;
    if (lastWritten && framesEqual(latestCaptured, lastWritten)) return;
    try {
      storage.write(MAIN_WINDOW_FRAME_STORAGE_KEY, JSON.stringify(latestCaptured));
      lastWritten = latestCaptured;
    } catch (error) {
      console.warn("[opencraft window] Failed to record main window frame:", error);
    }
  };

  const onGeometryEvent = () => {
    const current = captureCurrent();
    if (!unlockIfChanged(current)) return;
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      writeLatest();
    }, debounceMs);
  };

  const onImmediateStateEvent = () => {
    const current = captureCurrent();
    if (!unlockIfChanged(current)) return;
    clearTimer();
    writeLatest();
  };

  const flush = () => {
    clearTimer();
    const current = captureCurrent();
    if (!unlockIfChanged(current)) return;
    writeLatest();
  };

  window.on("resize", onGeometryEvent);
  window.on("move", onGeometryEvent);
  window.on("maximize", onImmediateStateEvent);
  window.on("unmaximize", onImmediateStateEvent);
  window.on("close", flush);

  return {
    flush,
    dispose() {
      clearTimer();
      window.off("resize", onGeometryEvent);
      window.off("move", onGeometryEvent);
      window.off("maximize", onImmediateStateEvent);
      window.off("unmaximize", onImmediateStateEvent);
      window.off("close", flush);
    },
  };
}
