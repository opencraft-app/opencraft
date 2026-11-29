import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { startPackagedModules } from "../../apps/mobile/scripts/packaged-module-runtime.mjs";
import { packageModules } from "../../apps/mobile/scripts/packaged-modules.mjs";
import { readEdgeGestureHandoff } from "../../apps/workbench-web/src/runtime/edge-gesture-bridge";
import { bindPwaEdgeNavigation } from "../../apps/workbench-web/src/runtime/pwa-edge-navigation";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const iosRoot = path.join(repoRoot, "apps/ios");

test("Swift iOS project keeps public identity, iPad support, export compliance, and scoped camera/microphone usage descriptions", () => {
  const plist = readFileSync(path.join(iosRoot, "OpenCraft/Info.plist"), "utf8");
  const pbxproj = readFileSync(path.join(iosRoot, "OpenCraft.xcodeproj/project.pbxproj"), "utf8");

  assert.match(plist, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/u);
  assert.match(plist, /<key>UIApplicationSupportsMultipleScenes<\/key>\s*<true\/>/u);
  assert.match(plist, /<string>opencraft<\/string>/u);
  assert.match(plist, /<key>UISupportedInterfaceOrientations~ipad<\/key>/u);
  const usageKeys = [...plist.matchAll(/<key>(NS[A-Za-z]+UsageDescription)<\/key>/gu)].map((match) => match[1]).sort();
  assert.deepEqual(usageKeys, ["NSCameraUsageDescription", "NSMicrophoneUsageDescription"]);
  assert.match(pbxproj, /PRODUCT_BUNDLE_IDENTIFIER = dev\.opencraft\.workbench;/u);
  assert.match(pbxproj, /TARGETED_DEVICE_FAMILY = "1,2";/u);
  assert.match(pbxproj, /QRScannerSheet\.swift/u);
  assert.match(pbxproj, /ValdiOverlayView\.m/u);
  assert.equal(existsSync(path.join(iosRoot, "scripts/build-simulator.sh")), true);
  assert.equal(existsSync(path.join(iosRoot, "scripts/build-ipa.sh")), true);
  assert.equal(existsSync(path.join(iosRoot, "scripts/build-valdi-ios.mjs")), true);
  assert.equal(
    existsSync(path.join(repoRoot, "apps/mobile-native")),
    false,
    "duplicate mobile-native prototype must stay unified into apps/ios",
  );
});

test("compiled Valdi Web bundle exports ModelPickerSurface, MachinesSettingsSurface, and SidebarThreadsSurface", () => {
  const probe = `
    import assert from "node:assert/strict";
    globalThis.location = new URL("https://opencraft.local/");
    const valdi = await import(${JSON.stringify(path.join(repoRoot, "packages/design-system-web/vendor/valdi-web/valdi-web-bundle.mjs"))});
    assert.equal(typeof valdi.ModelPickerSurface, "function");
    assert.equal(typeof valdi.MachinesSettingsSurface, "function");
    assert.equal(typeof valdi.SidebarThreadsSurface, "function");
    assert.equal(typeof valdi.ServerConnectionSurface, "function");
    assert.equal(typeof valdi.WorkbenchSidebarSurface, "function");
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
});

test("packaged module runtime prefers direct WKScriptMessageHandlerWithReply promise reader when provided", () => {
  const { manifest, resources } = packageModules(
    [
      {
        fileName: "assets/main.js",
        code: 'import { answer } from "./dep.js"; globalThis.nativeResult = answer;',
        isEntry: true,
      },
      { fileName: "assets/dep.js", code: "export const answer = 99;", isEntry: false },
    ],
    [],
  );

  const script = `
    import assert from 'node:assert/strict';
    const resources = new Map(${JSON.stringify([...resources])});
    globalThis.window = globalThis;
    globalThis.opencraftMobile = { version: 1, runtimeId: 'swift-runtime' };
    const nativeReads = [];
    let legacyBridgeCalled = false;
    globalThis.Blob = class { constructor(parts) { this.text = parts.join(''); } };
    URL.createObjectURL = blob => 'data:text/javascript;base64,' + Buffer.from(blob.text).toString('base64');
    globalThis.ReactNativeWebView = { postMessage() { legacyBridgeCalled = true; } };
    globalThis.__opencraftNativeReadResource = async (runtimeId, resourceId) => {
      assert.equal(runtimeId, 'swift-runtime');
      nativeReads.push(resourceId);
      return resources.get(resourceId);
    };
    (${startPackagedModules.toString()})(${JSON.stringify(manifest)});
    for (let i = 0; i < 100 && globalThis.nativeResult !== 99; i++) {
      await new Promise(r => setTimeout(r, 5));
    }
    assert.equal(globalThis.nativeResult, 99);
    assert.equal(nativeReads.length, 2);
    assert.equal(legacyBridgeCalled, false);
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
});

test("screen-edge gesture bridge admits packaged mobile containers while leaving ordinary browser tabs native", () => {
  function makeMockDocument(options: { standalone?: boolean; container?: boolean }) {
    let listener: ((event: any) => void) | null = null;
    const view: Record<string, unknown> = {
      innerWidth: 834,
      navigator: { standalone: options.standalone },
      addEventListener(type: string, fn: (event: any) => void) {
        if (type === "touchstart") listener = fn;
      },
      removeEventListener(type: string, fn: (event: any) => void) {
        if (type === "touchstart" && listener === fn) listener = null;
      },
    };
    view.top = view;
    if (options.container) {
      view.opencraftMobile = { version: 1, runtimeId: "ios-container" };
      view.ReactNativeWebView = { postMessage() {} };
    }
    const doc = {
      defaultView: view,
      documentElement: { clientWidth: 834 },
    } as unknown as Document;
    return {
      doc,
      dispatchTouchStart(clientX: number) {
        let prevented = false;
        const event = {
          cancelable: true,
          touches: [{ clientX }],
          changedTouches: [{ clientX }],
          get defaultPrevented() {
            return prevented;
          },
          preventDefault() {
            prevented = true;
          },
        } as unknown as Event;
        listener?.(event);
        return { event, prevented };
      },
    };
  }

  const ordinary = makeMockDocument({});
  const disposeOrdinary = bindPwaEdgeNavigation(ordinary.doc);
  const ordinaryTouch = ordinary.dispatchTouchStart(10);
  assert.equal(ordinaryTouch.prevented, false);
  assert.equal(readEdgeGestureHandoff(ordinaryTouch.event), undefined);
  disposeOrdinary();

  const container = makeMockDocument({ container: true });
  const disposeContainer = bindPwaEdgeNavigation(container.doc);
  const leftEdge = container.dispatchTouchStart(12);
  assert.equal(leftEdge.prevented, true);
  assert.equal(readEdgeGestureHandoff(leftEdge.event), "left");

  const interior = container.dispatchTouchStart(120);
  assert.equal(interior.prevented, false);
  assert.equal(readEdgeGestureHandoff(interior.event), undefined);
  disposeContainer();
});
