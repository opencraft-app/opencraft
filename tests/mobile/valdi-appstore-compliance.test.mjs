import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("Valdi iOS manifest builds with App Store production flavor", () => {
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, "apps/ios/scripts/valdi-manifest.json"), "utf8"));
  assert.ok(
    Array.isArray(manifest.bazelFlags) && manifest.bazelFlags.includes("--snap_flavor=production"),
    "Expected valdi-manifest.json to pass --snap_flavor=production so snap::kIsAppstoreBuild omits private JSC symbols",
  );
  assert.ok(
    !manifest.bazelFlags.includes("--snap_flavor=platform_development"),
    "valdi-manifest.json must not use non-App-Store --snap_flavor=platform_development",
  );
});

test("Valdi Android manifest builds with production flavor, QuickJS engine, and arm64+x86_64 JNI targets", () => {
  const manifest = JSON.parse(
    readFileSync(resolve(repoRoot, "packages/valdi-artifacts/manifests/valdi-android-manifest.json"), "utf8"),
  );
  assert.equal(manifest.bazelTarget, "//apps/opencraft_design_valdi:OpenCraftValdi_android");
  for (const requiredFlag of [
    "--snap_flavor=production",
    "--compilation_mode=opt",
    "--valdi_js_engine=quickjs",
    "--//bzl/valdi:js_bytecode_format=quickjs",
    "--define=client_repo_arm64=true",
    "--define=client_repo_x86_64=true",
    "--android_platforms=@snap_platforms//os:android_arm64,@snap_platforms//os:android_x86_64",
  ]) {
    assert.ok(manifest.bazelFlags.includes(requiredFlag), `Expected Android Valdi flag ${requiredFlag}`);
  }
});

test("OpenCraftValdi_ios and OpenCraftValdi_android targets are declared in BUILD.bazel", () => {
  const buildBazel = readFileSync(resolve(repoRoot, "packages/design-system-valdi/BUILD.bazel"), "utf8");
  assert.match(buildBazel, /apple_bundle_version\s*\(/u);
  assert.match(buildBazel, /build_version\s*=\s*"1"/u);
  assert.match(buildBazel, /short_version_string\s*=\s*"1\.0"/u);
  assert.match(buildBazel, /version\s*=\s*":opencraft_valdi_version"/u);
  assert.match(buildBazel, /valdi_android_aar\s*\(/u);
  assert.match(buildBazel, /name\s*=\s*"OpenCraftValdi_android"/u);
  assert.match(buildBazel, /so_name\s*=\s*"libOpenCraftValdi\.so"/u);
});
