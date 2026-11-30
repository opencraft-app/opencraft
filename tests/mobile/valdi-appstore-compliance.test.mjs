import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("Valdi iOS manifest builds with App Store production flavor", () => {
  const manifest = JSON.parse(
    readFileSync(resolve(repoRoot, "apps/ios/scripts/valdi-manifest.json"), "utf8"),
  );
  assert.ok(
    Array.isArray(manifest.bazelFlags) && manifest.bazelFlags.includes("--snap_flavor=production"),
    "Expected valdi-manifest.json to pass --snap_flavor=production so snap::kIsAppstoreBuild omits private JSC symbols",
  );
  assert.ok(
    !manifest.bazelFlags.includes("--snap_flavor=platform_development"),
    "valdi-manifest.json must not use non-App-Store --snap_flavor=platform_development",
  );
});

test("OpenCraftValdi_ios apple_xcframework declares bundle version metadata", () => {
  const buildBazel = readFileSync(
    resolve(repoRoot, "packages/design-system-valdi/BUILD.bazel"),
    "utf8",
  );
  assert.match(buildBazel, /apple_bundle_version\s*\(/u);
  assert.match(buildBazel, /build_version\s*=\s*"1"/u);
  assert.match(buildBazel, /short_version_string\s*=\s*"1\.0"/u);
  assert.match(buildBazel, /version\s*=\s*":opencraft_valdi_version"/u);
});
