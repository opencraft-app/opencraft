import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { androidVersionCode } from "../../scripts/release/android-version-code.mjs";
import {
  INTERNAL_ANDROID_APPLICATION_ID,
  PUBLISHED_ANDROID_APPLICATION_ID,
  resolveAndroidBuildConfig,
} from "../../apps/android/scripts/resolve-android-config.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const androidRoot = path.join(repoRoot, "apps/android");

test("Android Jetpack Compose project enforces mandatory OpenCraftValdi AAR, zero-copy WebBundle, and foldable continuity", () => {
  const settingsGradle = readFileSync(path.join(androidRoot, "settings.gradle.kts"), "utf8");
  const appGradle = readFileSync(path.join(androidRoot, "app/build.gradle.kts"), "utf8");
  const mainManifest = readFileSync(path.join(androidRoot, "app/src/main/AndroidManifest.xml"), "utf8");
  const directManifest = readFileSync(path.join(androidRoot, "app/src/directRelease/AndroidManifest.xml"), "utf8");
  assert.match(settingsGradle, /maven-central\.storage-download\.googleapis\.com\/maven2/u);
  const valdiBridge = readFileSync(
    path.join(androidRoot, "app/src/main/java/app/opencraft/host/ValdiBridge.kt"),
    "utf8",
  );
  const webViewHost = readFileSync(
    path.join(androidRoot, "app/src/main/java/app/opencraft/host/WorkbenchWebView.kt"),
    "utf8",
  );
  const protocolKt = readFileSync(
    path.join(androidRoot, "app/src/main/java/app/opencraft/host/MobileContainerProtocol.kt"),
    "utf8",
  );
  const apkUpdaterKt = readFileSync(
    path.join(androidRoot, "app/src/main/java/app/opencraft/host/AndroidApkUpdater.kt"),
    "utf8",
  );

  // Mandatory Valdi Fat AAR linking
  assert.match(appGradle, /Vendor\/OpenCraftValdi_android\.aar/u);
  assert.match(appGradle, /Mandatory OpenCraftValdi_android\.aar missing/u);
  assert.match(appGradle, /noCompress \+= listOf\("ocasset", "valdimodule"\)/u);
  assert.match(valdiBridge, /System\.loadLibrary\(NATIVE_LIB_NAME\)/u);
  assert.match(valdiBridge, /MobileNativeOverlay@opencraft_design_valdi\/src\/MobileNativeOverlay/u);
  assert.match(valdiBridge, /MobileNativePageShell@opencraft_design_valdi\/src\/MobileNativePageShell/u);
  assert.match(valdiBridge, /MobileNativeChatSurface@opencraft_design_valdi\/src\/MobileNativeChatSurface/u);
  assert.match(valdiBridge, /MobileNativeWorkbenchApp@opencraft_design_valdi\/src\/MobileNativeWorkbenchApp/u);
  assert.match(valdiBridge, /MobileNativeSidebarHost@opencraft_design_valdi\/src\/MobileNativeShell/u);
  assert.match(valdiBridge, /MobileNativeStageHost@opencraft_design_valdi\/src\/MobileNativeShell/u);
  assert.match(valdiBridge, /MobileNativeChromeHost@opencraft_design_valdi\/src\/MobileNativeShell/u);
  assert.match(valdiBridge, /MobileNativeModalHost@opencraft_design_valdi\/src\/MobileNativeShell/u);
  assert.match(protocolKt, /"native-chat-present"/u);
  assert.match(protocolKt, /"native-chat-action"/u);
  assert.match(protocolKt, /"switch-bundled-shell"/u);
  assert.match(protocolKt, /"pairing-banner-sync"/u);
  assert.match(webViewHost, /put\("valdiNativeShell", initialWebEngineQuery == null\)/u);
  assert.match(webViewHost, /__opencraftNativeShellPost/u);
  assert.match(webViewHost, /put\("valdiNativeChat", true\)/u);
  assert.match(webViewHost, /put\("valdiPureNativeShell", true\)/u);

  // Manifest Continuity, Deep Links, and Scoped Permissions
  assert.match(mainManifest, /android:scheme="opencraft"/u);
  assert.match(mainManifest, /\$\{applicationId\}\.apkupdate\.fileprovider/u);
  assert.match(mainManifest, /smallestScreenSize/u);
  assert.doesNotMatch(
    mainManifest,
    /REQUEST_INSTALL_PACKAGES/u,
    "Base manifest must not request package installation outside direct-release builds",
  );
  assert.match(directManifest, /android\.permission\.REQUEST_INSTALL_PACKAGES/u);

  // Zero-copy resource reader + Self-hosted isolation
  assert.match(webViewHost, /__opencraftNativeReadResource/u);
  assert.match(webViewHost, /opencraftMobileHost/u);
  assert.match(webViewHost, /WebBundle\/mobile-resources\/\$resourceId\.ocasset/u);
  assert.doesNotMatch(webViewHost, /ReactNativeWebView/u);

  // Cloud Relay QR parity & Streaming SHA-256 APK updater
  assert.match(protocolKt, /relaySharePathRegex/u);
  assert.match(protocolKt, /apk-update-download/u);
  assert.match(apkUpdaterKt, /MessageDigest\.getInstance\("SHA-256"\)/u);
  assert.match(apkUpdaterKt, /FileProvider\.getUriForFile/u);

  // Build scripts exist and verify Valdi AAR + apksigner
  for (const rel of [
    "scripts/run-gradle.mjs",
    "scripts/stage-web-workbench.mjs",
    "scripts/build-apk.sh",
    "scripts/build-release-apk.sh",
    "scripts/serve-android-release-apk.py",
  ]) {
    assert.equal(existsSync(path.join(androidRoot, rel)), true, `Expected ${rel} to exist`);
  }
  for (const scriptName of ["scripts/build-apk.sh", "scripts/build-release-apk.sh"]) {
    const scriptText = readFileSync(path.join(androidRoot, scriptName), "utf8");
    assert.match(scriptText, /build-valdi-android\.mjs"\s+--verify-only/u);
    assert.match(scriptText, /apksigner/u);
  }
});

test("resolveAndroidBuildConfig isolates internal vs production identities, versionCode, and MIT notices", () => {
  const internalCfg = resolveAndroidBuildConfig({ env: {}, existingNotices: [{ name: "Fixture", license: "MIT" }] });
  assert.equal(internalCfg.applicationId, INTERNAL_ANDROID_APPLICATION_ID);
  assert.equal(internalCfg.versionCode, 1);
  assert.equal(internalCfg.directReleaseApk, false);
  assert.equal(internalCfg.permissions.includes("android.permission.REQUEST_INSTALL_PACKAGES"), false);
  assert.equal(internalCfg.openSourceNotices.length, 2);

  const releaseCode = androidVersionCode("v0.3.0-beta.4");
  const releaseCfg = resolveAndroidBuildConfig({
    env: {
      OPENCRAFT_ANDROID_RELEASE: "1",
      OPENCRAFT_RELEASE_TAG: "v0.3.0-beta.4",
      OPENCRAFT_ANDROID_VERSION_CODE: String(releaseCode),
    },
  });
  assert.equal(releaseCfg.applicationId, PUBLISHED_ANDROID_APPLICATION_ID);
  assert.equal(releaseCfg.releaseVersion, "0.3.0-beta.4");
  assert.equal(releaseCfg.versionCode, releaseCode);
  assert.equal(releaseCfg.directReleaseApk, true);
  assert.equal(releaseCfg.permissions.includes("android.permission.REQUEST_INSTALL_PACKAGES"), true);

  const playCfg = resolveAndroidBuildConfig({
    env: {
      OPENCRAFT_ANDROID_RELEASE: "1",
      OPENCRAFT_ANDROID_CHANNEL: "play",
    },
  });
  assert.equal(playCfg.applicationId, PUBLISHED_ANDROID_APPLICATION_ID);
  assert.equal(playCfg.directReleaseApk, false);
  assert.equal(playCfg.permissions.includes("android.permission.REQUEST_INSTALL_PACKAGES"), false);

  for (const invalid of ["0", "-1", "1.5", "2100000001", ""]) {
    assert.throws(
      () => resolveAndroidBuildConfig({ env: { OPENCRAFT_ANDROID_VERSION_CODE: invalid } }),
      /OPENCRAFT_ANDROID_VERSION_CODE/u,
    );
  }
});

test("serve-android-release-apk.py exposes only the built APK file", () => {
  const script = path.join(androidRoot, "scripts/serve-android-release-apk.py");
  const python = `
import importlib.util
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

spec = importlib.util.spec_from_file_location("apk_server", ${JSON.stringify(script)})
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
with tempfile.TemporaryDirectory() as directory:
    module.APK = Path(directory) / "release.apk"
    module.DOWNLOAD_PATH = "/release.apk"
    module.APK.write_bytes(b"test-apk")
    server = ThreadingHTTPServer(("127.0.0.1", 0), module.ApkHandler)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        with urlopen(base + module.DOWNLOAD_PATH) as response:
            assert response.read() == b"test-apk"
        with urlopen(Request(base + module.DOWNLOAD_PATH, method="HEAD")) as response:
            assert response.headers["Content-Length"] == "8"
        try:
            urlopen(base + "/release-filing.txt")
            raise AssertionError("unlisted path was served")
        except HTTPError as error:
            assert error.code == 404
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
`;
  const result = spawnSync("python3", ["-c", python], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
