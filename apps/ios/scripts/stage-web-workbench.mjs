import { execFileSync } from "node:child_process";
import { cp, mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(iosRoot, "../..");
const mobileAssetsRoot = path.join(repoRoot, "apps/mobile/assets");
const webBundleDir = path.join(iosRoot, "WebBundle");
const iconSource = path.join(mobileAssetsRoot, "icon.png");
const iconDest = path.join(iosRoot, "OpenCraft/Assets.xcassets/AppIcon.appiconset/icon-1024.png");

const reuseBuilt = process.argv.includes("--reuse-built") || process.env.OPENCRAFT_REUSE_WEB_BUNDLE === "1";

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

const hasBuiltAssets =
  reuseBuilt &&
  (await exists(path.join(mobileAssetsRoot, "mobile-workbench.html"))) &&
  (await exists(path.join(mobileAssetsRoot, "mobile-resources.json"))) &&
  (await exists(path.join(mobileAssetsRoot, "mobile-resources")));

if (!hasBuiltAssets) {
  execFileSync(
    process.execPath,
    ["--import", "tsx", path.join(repoRoot, "apps/mobile/scripts/build-web-workbench.mts")],
    { cwd: repoRoot, stdio: "inherit" },
  );
}

await rm(webBundleDir, { recursive: true, force: true });
await mkdir(webBundleDir, { recursive: true });
await Promise.all([
  cp(path.join(mobileAssetsRoot, "mobile-workbench.html"), path.join(webBundleDir, "mobile-workbench.html")),
  cp(path.join(mobileAssetsRoot, "mobile-resources.json"), path.join(webBundleDir, "mobile-resources.json")),
  cp(path.join(mobileAssetsRoot, "mobile-resources"), path.join(webBundleDir, "mobile-resources"), { recursive: true }),
]);

await mkdir(path.dirname(iconDest), { recursive: true });
if (process.platform === "darwin") {
  execFileSync("/usr/bin/sips", ["-z", "1024", "1024", iconSource, "--out", iconDest], { stdio: "ignore" });
} else {
  await cp(iconSource, iconDest);
}

console.log(`Staged WebBundle and AppIcon into ${iosRoot}`);
