import assert from "node:assert/strict";

import { existsSync, readFileSync, readdirSync } from "node:fs";

import test from "node:test";

import {
  desktopPreviewProduct,
  desktopProduct,
  resolveDesktopProduct,
} from "../../apps/desktop/src/product-identity.ts";

import { resolveAndroidBuildConfig } from "../../apps/android/scripts/resolve-android-config.mjs";
import { resolveWorkbenchProductId } from "../../apps/workbench-web/src/workbench-product.ts";

const root = new URL("../../", import.meta.url);

const read = (path: string) => readFileSync(new URL(path, root), "utf8");

const json = (path: string) => JSON.parse(read(path));

test("all workspace packages use the OpenCraft scope", () => {
  assert.equal(json("package.json").name, "opencraft");
  for (const group of ["apps", "packages", "plugins"]) {
    for (const entry of readdirSync(new URL(`${group}/`, root), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = `${group}/${entry.name}/package.json`;
      if (!existsSync(new URL(path, root))) continue;
      const manifest = json(path);
      assert.match(manifest.name, /^@opencraft\//u, path);
    }
  }
});

test("public hosts agree on OpenCraft branding and identity", () => {
  const electron = json("apps/desktop/package.json");
  const androidInternal = resolveAndroidBuildConfig({ env: {} });
  const androidRelease = resolveAndroidBuildConfig({ env: { OPENCRAFT_ANDROID_RELEASE: "1" } });
  const androidManifest = read("apps/android/app/src/main/AndroidManifest.xml");
  const iosInfoPlist = read("apps/ios/OpenCraft/Info.plist");
  const iosPbxproj = read("apps/ios/OpenCraft.xcodeproj/project.pbxproj");
  assert.equal(electron.build.productName, desktopProduct.displayName);
  assert.equal(desktopProduct.applicationId, "app.opencraft.desktop");
  assert.equal(electron.build.appId, desktopProduct.applicationId);
  assert.equal(
    electron.devDependencies.electron,
    json("package-lock.json").packages["node_modules/electron"].version,
  );
  assert.equal(androidInternal.name, desktopProduct.displayName);
  assert.match(androidManifest, /android:scheme="opencraft"/u);
  assert.equal(androidInternal.applicationId, "dev.opencraft.workbench");
  assert.equal(androidRelease.applicationId, "app.opencraft");
  assert.match(iosInfoPlist, /<string>OpenCraft<\/string>/u);
  assert.match(iosInfoPlist, /<string>opencraft<\/string>/u);
  assert.match(iosPbxproj, /PRODUCT_BUNDLE_IDENTIFIER = dev\.opencraft\.workbench;/u);
  assert.match(read("apps/workbench-web/index.html"), /<title>OpenCraft<\/title>/u);
  assert.equal(desktopProduct.profileDirectoryName, "OpenCraft");
  assert.deepEqual(desktopProduct.legacyProfileDirectoryNames, []);
  const main = read("apps/desktop/src/main.ts");
  assert.ok(main.indexOf("prepareDesktopDirectories") < main.indexOf("app.requestSingleInstanceLock()"));
  assert.ok(main.indexOf('appendSwitch("user-data-dir"') < main.indexOf("app.requestSingleInstanceLock()"));
  assert.ok(main.indexOf('app.setPath("userData"') < main.indexOf("app.requestSingleInstanceLock()"));
  assert.ok(main.indexOf("process.chdir(desktopPaths.runtimeDirectory)") < main.indexOf("app.requestSingleInstanceLock()"));
  assert.match(main, /getSwitchValue\("user-data-dir"\)/u);
  assert.match(main, /preparedDirectories\.status === "legacy-active"/u);
  assert.deepEqual(resolveDesktopProduct("OpenCraft"), desktopProduct);
  assert.deepEqual(resolveDesktopProduct("OpenCraft Preview"), desktopPreviewProduct);
  assert.equal(desktopPreviewProduct.applicationId, "app.opencraft.desktop.preview");
  assert.equal(desktopPreviewProduct.profileDirectoryName, "OpenCraft Preview");
  assert.deepEqual(desktopPreviewProduct.legacyProfileDirectoryNames, []);
  assert.match(main, /resolveDesktopProduct\(executableName\)/u);
});

test("web product identity is normalized once for product-owned policies", () => {
  assert.equal(resolveWorkbenchProductId(undefined), "opencraft");
  assert.equal(
    resolveWorkbenchProductId({ VITE_OPENCRAFT_PRODUCT_ID: " example-web " }),
    "example-web",
  );
});
