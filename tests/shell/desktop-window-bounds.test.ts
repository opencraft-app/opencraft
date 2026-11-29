import assert from "node:assert/strict";
import test from "node:test";
import { workbenchWindowMetrics } from "@opencraft/workbench-runtime/window-metrics";
import {
  MAIN_WINDOW_FRAME_STORAGE_KEY,
  bindMainWindowFramePersistence,
  collectDisplayWorkAreas,
  parsePersistedWindowFrame,
  resolveInitialWindowPlacement,
  windowConstructorBounds,
  type DisplayWorkArea,
  type TrackableDesktopWindow,
} from "../../apps/desktop/src/window-bounds";

function createMemoryPrivateStorage(initial: Record<string, string> = {}) {
  const entries = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    entries,
    writes,
    read(key: string) {
      return entries.get(key) ?? null;
    },
    write(key: string, value: string) {
      entries.set(key, value);
      writes.push(value);
    },
    remove(key: string) {
      entries.delete(key);
    },
  };
}

class FakeDesktopWindow implements TrackableDesktopWindow {
  bounds: DisplayWorkArea;
  maximized = false;
  minimized = false;
  fullScreen = false;
  destroyed = false;
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(initial: DisplayWorkArea) {
    this.bounds = { ...initial };
  }

  isDestroyed() {
    return this.destroyed;
  }
  isMinimized() {
    return this.minimized;
  }
  isFullScreen() {
    return this.fullScreen;
  }
  isMaximized() {
    return this.maximized;
  }
  getNormalBounds() {
    return { ...this.bounds };
  }
  on(event: "resize" | "move" | "maximize" | "unmaximize" | "close", listener: () => void) {
    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(event, bucket);
    }
    bucket.add(listener);
  }
  off(event: "resize" | "move" | "maximize" | "unmaximize" | "close", listener: () => void) {
    this.listeners.get(event)?.delete(listener);
  }
  emit(event: "resize" | "move" | "maximize" | "unmaximize" | "close") {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener();
  }
}

test("default window metrics are 1200x800 and shrink to fit smaller laptop work areas without hardcoding x/y", () => {
  assert.equal(workbenchWindowMetrics.defaultWidth, 1200);
  assert.equal(workbenchWindowMetrics.defaultHeight, 800);

  const roomy = resolveInitialWindowPlacement(null, [{ x: 0, y: 25, width: 1512, height: 920 }]);
  assert.deepEqual(roomy, {
    width: 1200,
    height: 800,
    maximized: false,
    usedDisplayFallback: false,
  });
  assert.deepEqual(windowConstructorBounds(roomy), { width: 1200, height: 800 });

  const compactWorkArea = resolveInitialWindowPlacement(null, [{ x: 0, y: 25, width: 1280, height: 740 }]);
  assert.deepEqual(compactWorkArea, {
    width: 1200,
    height: 740,
    maximized: false,
    usedDisplayFallback: false,
  });
});

test("collectDisplayWorkAreas places primary display first regardless of getAllDisplays order", () => {
  const areas = collectDisplayWorkAreas({
    getPrimaryDisplay: () => ({ id: 2, workArea: { x: 0, y: 25, width: 1440, height: 850 } }),
    getAllDisplays: () => [
      { id: 1, workArea: { x: -1920, y: 0, width: 1920, height: 1080 } },
      { id: 2, workArea: { x: 0, y: 25, width: 1440, height: 850 } },
    ],
  });
  assert.deepEqual(areas[0], { x: 0, y: 25, width: 1440, height: 850 });
  assert.equal(areas.length, 2);
});

test("saved window bounds clamp into matching secondary workArea and drop coordinates when monitor is unplugged", () => {
  const laptop: DisplayWorkArea = { x: 0, y: 25, width: 1440, height: 850 };
  const external: DisplayWorkArea = { x: 1440, y: 0, width: 2560, height: 1415 };

  const savedOnExternal = parsePersistedWindowFrame(
    JSON.stringify({ x: 1600, y: 80, width: 1320, height: 840, maximized: false }),
  );
  assert.ok(savedOnExternal);

  const restoredConnected = resolveInitialWindowPlacement(savedOnExternal, [laptop, external]);
  assert.deepEqual(restoredConnected, {
    x: 1600,
    y: 80,
    width: 1320,
    height: 840,
    maximized: false,
    usedDisplayFallback: false,
  });

  // Unplug external monitor: preserve preferred size (clamped to laptop workArea) and let OS center.
  const restoredUnplugged = resolveInitialWindowPlacement(savedOnExternal, [laptop]);
  assert.deepEqual(restoredUnplugged, {
    width: 1320,
    height: 840,
    maximized: false,
    usedDisplayFallback: true,
  });
  assert.deepEqual(windowConstructorBounds(restoredUnplugged), { width: 1320, height: 840 });

  // Partially protruding window clamps back inside Dock / menu bar workArea.
  const protruding = parsePersistedWindowFrame(
    JSON.stringify({ x: 400, y: 180, width: 1200, height: 800, maximized: true }),
  );
  const clamped = resolveInitialWindowPlacement(protruding, [laptop]);
  assert.deepEqual(clamped, {
    x: 240,
    y: 75,
    width: 1200,
    height: 800,
    maximized: true,
    usedDisplayFallback: false,
  });
});

test("parsePersistedWindowFrame tolerates corrupt input, partial coordinates, and undersized dimensions", () => {
  assert.equal(parsePersistedWindowFrame(null), null);
  assert.equal(parsePersistedWindowFrame("{broken"), null);
  assert.equal(parsePersistedWindowFrame(JSON.stringify({ width: -10, height: 800 })), null);

  const partial = parsePersistedWindowFrame(JSON.stringify({ x: 120, width: 200, height: 300 }));
  assert.deepEqual(partial, {
    width: workbenchWindowMetrics.minimumWidth,
    height: workbenchWindowMetrics.minimumHeight,
    maximized: false,
  });
});

test("bindMainWindowFramePersistence debounces moves, ignores minimized/fullscreen transients, and preserves unplugged monitor bounds until user moves", async () => {
  const externalSaved = JSON.stringify({ x: 2000, y: 100, width: 1260, height: 820, maximized: false });
  const storage = createMemoryPrivateStorage({ [MAIN_WINDOW_FRAME_STORAGE_KEY]: externalSaved });
  const fallbackWindow = new FakeDesktopWindow({ x: 90, y: 45, width: 1260, height: 820 });

  const fallbackBinding = bindMainWindowFramePersistence(fallbackWindow, storage, {
    debounceMs: 20,
    preserveUntilUserChange: true,
  });
  // Closing or flushing without moving keeps the external monitor coordinates intact.
  fallbackBinding.flush();
  assert.equal(storage.read(MAIN_WINDOW_FRAME_STORAGE_KEY), externalSaved);

  // Actual user move unlocks persistence and saves the new normal bounds.
  fallbackWindow.bounds = { x: 140, y: 60, width: 1200, height: 800 };
  fallbackWindow.emit("move");
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.deepEqual(parsePersistedWindowFrame(storage.read(MAIN_WINDOW_FRAME_STORAGE_KEY)), {
    x: 140,
    y: 60,
    width: 1200,
    height: 800,
    maximized: false,
  });

  // Minimized and fullscreen transient frames never overwrite the last normal bounds.
  fallbackWindow.minimized = true;
  fallbackWindow.bounds = { x: -32000, y: -32000, width: 160, height: 28 };
  fallbackWindow.emit("move");
  fallbackBinding.flush();
  assert.deepEqual(parsePersistedWindowFrame(storage.read(MAIN_WINDOW_FRAME_STORAGE_KEY)), {
    x: 140,
    y: 60,
    width: 1200,
    height: 800,
    maximized: false,
  });

  fallbackWindow.minimized = false;
  fallbackWindow.bounds = { x: 180, y: 72, width: 1240, height: 810 };
  fallbackWindow.maximized = true;
  fallbackWindow.emit("maximize");
  assert.deepEqual(parsePersistedWindowFrame(storage.read(MAIN_WINDOW_FRAME_STORAGE_KEY)), {
    x: 180,
    y: 72,
    width: 1240,
    height: 810,
    maximized: true,
  });

  fallbackBinding.dispose();
});
