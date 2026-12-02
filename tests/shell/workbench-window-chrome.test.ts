import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { workbenchWindowMetrics } from "@opencraft/workbench-runtime/window-metrics";

test("pane resize hit targets start below window navigation chrome", () => {
  const styles = readFileSync(new URL("../../apps/workbench-web/src/styles/app.scss", import.meta.url), "utf8");
  const hitTarget = styles.slice(styles.indexOf(".app-shell-left-panel__resize {"));
  const rule = hitTarget.slice(0, hitTarget.indexOf("> span"));
  assert.match(rule, /top: var\(--height-toolbar\)/);
});

test("Electron consumes the shared narrow-window geometry instead of a platform-local width", () => {
  const desktopMain = readFileSync(
    new URL("../../apps/desktop/src/main.ts", import.meta.url),
    "utf8",
  );
  assert.equal(workbenchWindowMetrics.minimumWidth, 352);
  assert.match(desktopMain, /@opencraft\/workbench-runtime\/window-metrics/u);
  assert.match(desktopMain, /minWidth:\s*workbenchWindowMetrics\.minimumWidth/u);
  assert.match(desktopMain, /minHeight:\s*workbenchWindowMetrics\.minimumHeight/u);
  assert.doesNotMatch(desktopMain, /minWidth:\s*760/u);
});

test("narrow route chrome keeps Skills tabs scrollable and compresses the Host selector", () => {
  const styles = readFileSync(
    new URL("../../apps/workbench-web/src/styles/app.scss", import.meta.url),
    "utf8",
  );
  const narrow = styles.slice(styles.indexOf("@media (max-width: 620px)"));
  assert.match(narrow, /\.app-shell-header__route \.lv-skills-route-toolbar/u);
  assert.match(narrow, /\.segmented-control[\s\S]*?overflow-x:\s*auto/u);
  assert.match(narrow, /\.app-shell-toolbar-select[\s\S]*?width:\s*44px/u);
  assert.match(narrow, /\.app-shell-toolbar-select__label[\s\S]*?display:\s*none/u);
});

import {
  applyWindowChromeDocumentAttributes,
  getHeaderStartMinimumWidth,
  getWindowChromePolicy,
  resolveWindowChrome,
} from "../../apps/workbench-web/src/window-chrome";

test("management modal preserves panel geometry while launchers follow conversation interaction ownership", () => {
  const app = readFileSync(new URL("../../apps/workbench-web/src/app.tsx", import.meta.url), "utf8");
  assert.match(app, /toolbarActions=\{conversationRouteOpen \? panelToolbarActions : \[\]\}/);
  assert.match(
    app,
    /const conversationSurfaceVisible = conversationRouteOpen\s+\|\| \(managementSettingsOpen && !standaloneManagementOpen\);/,
  );
  assert.match(app, /const conversationRightPanelAvailable = conversationSurfaceVisible\s+&& \(embedded === undefined \|\| \(draft === null && activeThreadId !== null\)\);/);
  assert.match(app, /rightPanelOpen=\{conversationRightPanelAvailable && presentedRightPanelOpen\}/);
});

test("renderer host identity is installed above body for the viewport contract", () => {
  const root = { dataset: {} as DOMStringMap };

  applyWindowChromeDocumentAttributes(root, {
    kind: "browser",
    platform: "darwin",
  });

  assert.equal(root.dataset.opencraftWindowType, "browser");
  assert.equal(root.dataset.opencraftPlatform, "darwin");
});

test("ordinary browsers do not inherit a macOS renderer safe area", () => {
  const snapshot = resolveWindowChrome({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    navigatorPlatform: "MacIntel",
    viewportWidth: 1440,
  });

  assert.deepEqual(snapshot, {
    kind: "browser",
    platform: "darwin",
    safeArea: { left: 0, right: 0 },
  });
  assert.equal(getHeaderStartMinimumWidth(snapshot), 44);
  assert.deepEqual(getWindowChromePolicy(snapshot).leadingNavigationActions, [
    "sidebar-toggle",
  ]);
  assert.equal(getHeaderStartMinimumWidth(snapshot, false), 76);
});

test("macOS Electron reserves the native traffic-light interaction space", () => {
  const snapshot = resolveWindowChrome({
    userAgent: "Mozilla/5.0 Electron/40.0.0",
    navigatorPlatform: "MacIntel",
    viewportWidth: 1440,
  });

  assert.equal(snapshot.kind, "electron");
  assert.equal(snapshot.platform, "darwin");
  assert.deepEqual(snapshot.safeArea, { left: 78, right: 0 });
  assert.equal(getHeaderStartMinimumWidth(snapshot), 122);
  assert.deepEqual(getWindowChromePolicy(snapshot).leadingNavigationActions, [
    "sidebar-toggle",
  ]);
  assert.equal(
    getHeaderStartMinimumWidth(snapshot, false),
    154,
    "the collapsed-sidebar Write action participates in first-paint rail geometry",
  );
});

test("persistent browser and Electron headers keep Write behind floating sidebars", () => {
  const header = readFileSync(
    new URL("../../apps/workbench-web/src/components/app-shell-header.tsx", import.meta.url),
    "utf8",
  );
  assert.match(header, /hostRole !== "persistent" \|\| sidebarDocked/u);
  assert.match(header, /action === "sidebar-toggle"[\s\S]*?"new-task" as const/u);
  // The shared rail resolves one descriptor for both its title and aria label;
  // preserving the action does not require a separately inlined JSX branch.
  assert.match(header, /"new-task": \{ id: "navigation\.newTask", defaultMessage: "Start new task" \}/u);
  assert.match(header, /const label = intl\.formatMessage\(labels\[action\]\)/u);
  assert.match(header, /aria-label=\{label\} title=\{label\}/u);
  assert.match(header, /data-app-shell-new-task-trigger=\{action === "new-task" \|\| undefined\}/u);
  assert.match(header, /onClick=\{action === "home" \|\| action === "new-task" \? onHome/u);
  assert.doesNotMatch(header, /data-app-shell-home-trigger|app-shell-wordmark|OpenCraft · Home/u);
});

test("native fullscreen atomically removes the macOS traffic-light safe area", () => {
  const snapshot = resolveWindowChrome({
    userAgent: "Mozilla/5.0 Electron/40.0.0",
    navigatorPlatform: "MacIntel",
    viewportWidth: 1440,
    fullscreenOverride: true,
    safeAreaOverride: { left: 92, right: 0 },
  });

  assert.deepEqual(snapshot.safeArea, { left: 0, right: 0 });
  assert.equal(getHeaderStartMinimumWidth(snapshot), 44);
});

test("Windows and Linux renderers have no implicit left safe area", () => {
  const windows = resolveWindowChrome({
    userAgent: "Mozilla/5.0 Electron/40.0.0",
    navigatorPlatform: "Win32",
    viewportWidth: 1440,
  });
  const linux = resolveWindowChrome({
    userAgent: "Mozilla/5.0 Electron/40.0.0",
    navigatorPlatform: "Linux x86_64",
    viewportWidth: 1440,
  });

  assert.deepEqual(windows.safeArea, { left: 0, right: 0 });
  assert.deepEqual(linux.safeArea, { left: 0, right: 0 });
});

test("Window Controls Overlay geometry wins over platform defaults", () => {
  const overlay = new EventTarget() as EventTarget & {
    visible: boolean;
    getTitlebarAreaRect(): DOMRect;
  };
  overlay.visible = true;
  overlay.getTitlebarAreaRect = () => ({ x: 72, width: 1268 }) as DOMRect;

  const snapshot = resolveWindowChrome({
    userAgent: "Mozilla/5.0 Electron/40.0.0",
    navigatorPlatform: "MacIntel",
    viewportWidth: 1440,
    overlay,
  });

  assert.deepEqual(snapshot.safeArea, { left: 72, right: 100 });
});

test("Electron preload can inject exact cross-platform window chrome insets", () => {
  const snapshot = resolveWindowChrome({
    userAgent: "Mozilla/5.0 Electron/40.0.0",
    navigatorPlatform: "Win32",
    viewportWidth: 1440,
    safeAreaOverride: { left: "0", right: "138" },
  });

  assert.deepEqual(snapshot, {
    kind: "electron",
    platform: "win32",
    safeArea: { left: 0, right: 138 },
  });
});

test("ordinary browsers ignore Electron preload-only inset attributes", () => {
  const snapshot = resolveWindowChrome({
    userAgent: "Mozilla/5.0",
    navigatorPlatform: "Linux x86_64",
    viewportWidth: 1440,
    safeAreaOverride: { left: 80, right: 120 },
  });

  assert.deepEqual(snapshot.safeArea, { left: 0, right: 0 });
});

test("macOS desktop uses a snapshot-safe focus-driven native surface", () => {
  const desktopMain = readFileSync(
    new URL("../../apps/desktop/src/main.ts", import.meta.url),
    "utf8",
  );
  const desktopPreload = readFileSync(
    new URL("../../apps/desktop/src/preload.ts", import.meta.url),
    "utf8",
  );
  const rendererMain = readFileSync(
    new URL("../../apps/workbench-web/src/main.tsx", import.meta.url),
    "utf8",
  );
  const clientRuntime = readFileSync(
    new URL("../../apps/workbench-web/src/runtime/client-runtime.ts", import.meta.url),
    "utf8",
  );
  const appStyles = readFileSync(
    new URL("../../apps/workbench-web/src/styles/app.scss", import.meta.url),
    "utf8",
  );
  const appShellHeader = readFileSync(
    new URL("../../apps/workbench-web/src/components/app-shell-header.tsx", import.meta.url),
    "utf8",
  );

  assert.match(desktopMain, /backgroundColor:\s*initialBackgroundColor/u);
  assert.doesNotMatch(desktopMain, /transparent:\s*false/u);
  assert.doesNotMatch(desktopMain, /isSystemBackdropSupported/u);
  assert.doesNotMatch(desktopMain, /opacity:\s*1/u);
  assert.doesNotMatch(desktopMain, /roundedCorners:\s*true/u);
  assert.doesNotMatch(desktopMain, /hasShadow:\s*true/u);
  assert.match(desktopMain, /vibrancy:\s*process\.platform === "darwin" \? "menu"/u);
  assert.doesNotMatch(desktopMain, /^\s*visualEffectState\s*:/mu);
  assert.match(desktopMain, /function applyWindowAppearance/u);
  assert.match(desktopMain, /nativeTheme\.themeSource = appearance\.themeSource/u);
  assert.match(desktopMain, /applyNativeWindowAppearance\(window, appearance, process\.platform\)/u);
  assert.doesNotMatch(desktopMain, /setWindowButtonVisibility/u);
  assert.match(desktopMain, /const APP_SHELL_HEADER_HEIGHT = 46/u);
  assert.match(desktopMain, /const MACOS_WINDOW_BUTTON_SIZE = 14/u);
  assert.match(desktopMain, /const MACOS_WINDOW_BUTTON_X = 16/u);
  assert.match(desktopMain, /function getMacWindowButtonPosition/u);
  assert.match(desktopMain, /trafficLightPosition:\s*process\.platform === "darwin"/u);
  assert.match(desktopMain, /acceptFirstMouse:\s*process\.platform === "darwin"/u);
  assert.match(desktopMain, /scrollBounce:\s*process\.platform === "darwin"/u);
  assert.match(desktopMain, /webContents\.setZoomLevel\(0\)/u);
  assert.match(desktopMain, /show:\s*true/u);
  assert.doesNotMatch(desktopMain, /once\("ready-to-show"/u);
  assert.match(desktopMain, /window\.on\("blur", refreshWindowAppearance\)/u);
  assert.match(desktopMain, /window\.on\("focus", refreshWindowAppearance\)/u);
  assert.match(desktopMain, /window\.on\("show", refreshWindowAppearance\)/u);
  assert.match(desktopMain, /window\.on\("hide", refreshWindowAppearance\)/u);
  assert.doesNotMatch(desktopMain, /window\.on\("minimize"/u);
  assert.match(
    desktopMain,
    /window\.once\("closed", \(\) => \{[\s\S]*?if \(mainWindow === window\) mainWindow = null;[\s\S]*?if \(mainWebContents === webContents\) mainWebContents = null;/u,
  );
  assert.doesNotMatch(
    desktopMain,
    /return \(\) => \{[\s\S]{0,900}?window\.webContents/u,
  );
  assert.match(desktopMain, /ipcMain\.on\("opencraft:set-window-appearance"/u);
  assert.match(desktopPreload, /setWindowAppearance/u);
  assert.match(desktopMain, /ipcMain\.on\("opencraft:get-window-fullscreen"/u);
  assert.match(desktopMain, /window\.on\("enter-full-screen", publishEnteredFullscreen\)/u);
  assert.match(desktopMain, /window\.on\("leave-full-screen", publishLeftFullscreen\)/u);
  assert.match(desktopPreload, /getWindowFullscreen/u);
  assert.match(desktopPreload, /onWindowFullscreenChanged/u);
  assert.match(rendererMain, /clientRuntime\.start\(\)/u);
  assert.match(clientRuntime, /data(?:set)?\.opencraftWindowFullscreen/u);
  assert.match(clientRuntime, /onWindowFullscreenChanged\?\.\(apply\)/u);
  assert.doesNotMatch(rendererMain, /electron-opaque/u);
  assert.doesNotMatch(appStyles, /electron-opaque/u);
  assert.doesNotMatch(appShellHeader, /traffic-light-snapshot/u);
  assert.doesNotMatch(appStyles, /traffic-light-snapshot/u);
});


test("window chrome projection settles without rewriting observed identity", () => {
  const writes: string[] = [];
  const dataset = new Proxy({} as DOMStringMap, {
    set(target, key, value) {
      writes.push(String(key));
      return Reflect.set(target, key, value);
    },
  });
  const root = { dataset };
  applyWindowChromeDocumentAttributes(root, { kind: "browser", platform: "darwin" });
  assert.deepEqual(writes, ["opencraftWindowType", "opencraftPlatform"]);
  writes.length = 0;
  // MutationObserver callbacks and repeated resize events must reach a fixed point.
  for (let index = 0; index < 20; index += 1) {
    applyWindowChromeDocumentAttributes(root, { kind: "browser", platform: "darwin" });
  }
  assert.deepEqual(writes, []);
  applyWindowChromeDocumentAttributes(root, { kind: "electron", platform: "darwin" });
  assert.deepEqual(writes, ["opencraftWindowType"]);
  writes.length = 0;
  applyWindowChromeDocumentAttributes(root, { kind: "electron", platform: "win32" });
  assert.deepEqual(writes, ["opencraftPlatform"]);
});

import {
  allocateSplitShellSafeArea,
  buildHollowCapsuleRingPath,
  parseIosMajorVersion,
  resolveStageHeaderPadding,
  resolveWindowSafeArea,
  shouldUseNativeIos26LiquidGlass,
} from "@opencraft/design-system-web/valdi";

test("Clear Liquid Glass uses native UIGlassEffect on iOS 26+ and self-drawn hollow specular bevel ring on Android & Web", () => {
  assert.equal(parseIosMajorVersion("26.1"), 26);
  assert.equal(parseIosMajorVersion("iOS 26.0"), 26);
  assert.equal(parseIosMajorVersion("18.4"), 18);
  assert.equal(parseIosMajorVersion("15"), 15);
  assert.equal(shouldUseNativeIos26LiquidGlass(true), false);

  const circleRing = buildHollowCapsuleRingPath(42, 42, 1.15);
  assert.ok(circleRing instanceof Float64Array);
  assert.equal(circleRing[0], 42);
  assert.equal(circleRing[1], 42);
  // Cached reuse across renders
  assert.equal(buildHollowCapsuleRingPath(42, 42, 1.15), circleRing);

  const capsuleRing = buildHollowCapsuleRingPath(120, 42, 1.15);
  assert.equal(capsuleRing[0], 120);
  assert.equal(capsuleRing[1], 42);
  // Must contain exactly 2 Close commands (opcode 7): outer CW contour + inner CCW contour
  let closeCount = 0;
  for (let i = 3; i < capsuleRing.length; ) {
    const op = capsuleRing[i];
    if (op === 1 || op === 2) i += 3;
    else if (op === 3) i += 5;
    else if (op === 4 || op === 5) i += 7;
    else if (op === 6) i += 6;
    else if (op === 7) {
      closeCount += 1;
      i += 1;
    } else {
      assert.fail(`Unexpected GeometricPath opcode: ${String(op)}`);
    }
  }
  assert.equal(closeCount, 2, "Hollow specular bevel ring must close outer CW and inner CCW contours");
});

test("trusted native mobile container (iPadOS 26 WKWebView) honors window-control safeAreaOverride while ordinary browser ignores it", () => {
  const ipadWindowed = resolveWindowChrome({
    userAgent: "Mozilla/5.0 (iPad; CPU OS 26_1 like Mac OS X) AppleWebKit/605.1.15",
    navigatorPlatform: "iPad",
    viewportWidth: 1180,
    safeAreaOverride: { left: "72", right: "0" },
    trustedHostChrome: true,
  });
  assert.deepEqual(ipadWindowed, {
    kind: "browser",
    platform: "linux",
    safeArea: { left: 72, right: 0 },
  });

  const ordinaryIpadSafari = resolveWindowChrome({
    userAgent: "Mozilla/5.0 (iPad; CPU OS 26_1 like Mac OS X) AppleWebKit/605.1.15",
    navigatorPlatform: "iPad",
    viewportWidth: 1180,
    safeAreaOverride: { left: "72", right: "0" },
    trustedHostChrome: false,
  });
  assert.deepEqual(ordinaryIpadSafari.safeArea, { left: 0, right: 0 });
});

test("unified WindowSafeArea allocates leading/trailing window controls consistently across iPadOS 26, Electron macOS/Win, and pure browser", () => {
  // 1. iPadOS 26 Windowed Mode (floating traffic-light capsule at top-left, edgeTop=0)
  const ipadWindowedSafe = resolveWindowSafeArea({
    safeAreaTop: 0,
    safeAreaBottom: 14,
    safeHeaderLeft: 72,
    safeHeaderRight: 0,
    safeHeaderTop: 50,
  });
  const ipadSplitExpanded = allocateSplitShellSafeArea(ipadWindowedSafe, {
    splitSidebarVisible: true,
    sidebarWidth: 288,
  });
  // Sidebar toggle shifts horizontally past traffic lights (72 + 6 = 78pt), stage header stays at base 16pt!
  assert.equal(ipadSplitExpanded.sidebarHeaderLeftPad, 78);
  assert.equal(ipadSplitExpanded.stageSafeArea.header.left, 0);
  assert.equal(resolveStageHeaderPadding(ipadSplitExpanded.stageSafeArea, { baseInsetX: 16 }).paddingLeft, 16);

  // When sidebar collapses on iPadOS 26 Windowed Mode, stage inherits header.left (72 + 6 = 78pt)!
  const ipadSplitCollapsed = allocateSplitShellSafeArea(ipadWindowedSafe, {
    splitSidebarVisible: false,
    sidebarWidth: 288,
  });
  assert.equal(ipadSplitCollapsed.stageSafeArea.header.left, 72);
  assert.equal(resolveStageHeaderPadding(ipadSplitCollapsed.stageSafeArea, { baseInsetX: 16 }).paddingLeft, 78);

  // 2. Electron macOS Windowed (left=78) vs Fullscreen (left=0)
  const electronMacWindowed = resolveWindowSafeArea({ safeHeaderLeft: 78, safeHeaderTop: 38 });
  const macExpanded = allocateSplitShellSafeArea(electronMacWindowed, { splitSidebarVisible: true });
  assert.equal(macExpanded.sidebarHeaderLeftPad, 84);
  assert.equal(macExpanded.stageSafeArea.header.left, 0);

  const electronMacFullscreen = resolveWindowSafeArea({ safeHeaderLeft: 0, safeHeaderTop: 0 });
  const macFullAlloc = allocateSplitShellSafeArea(electronMacFullscreen, { splitSidebarVisible: true });
  assert.equal(macFullAlloc.sidebarHeaderLeftPad, 12);

  // 3. Electron Windows / Linux WCO (right=138 caption buttons at top-right of main stage)
  const electronWinWco = resolveWindowSafeArea({ safeHeaderLeft: 0, safeHeaderRight: 138, safeHeaderTop: 46 });
  const winExpanded = allocateSplitShellSafeArea(electronWinWco, { splitSidebarVisible: true });
  assert.equal(winExpanded.sidebarHeaderLeftPad, 12);
  assert.equal(winExpanded.stageSafeArea.header.right, 138);
  assert.equal(resolveStageHeaderPadding(winExpanded.stageSafeArea, { baseInsetX: 12 }).paddingRight, 144);

  // 4. iPadOS Fullscreen (status bar top=24, home indicator bottom=20, no traffic lights)
  const ipadFullscreen = resolveWindowSafeArea({ safeAreaTop: 24, safeAreaBottom: 20 });
  const ipadFullAlloc = allocateSplitShellSafeArea(ipadFullscreen, { splitSidebarVisible: true });
  assert.equal(ipadFullAlloc.sidebarHeaderLeftPad, 12);
  assert.equal(ipadFullAlloc.sidebarTopPad, 30);
  assert.equal(ipadFullAlloc.sidebarBottomPad, 22);
});
