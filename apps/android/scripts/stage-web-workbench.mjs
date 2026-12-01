import { execFileSync } from "node:child_process";
import { cp, mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { resolveAndroidBuildConfig } from "./resolve-android-config.mjs";

const androidRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.resolve(androidRoot, "../..");
const packagedWorkbenchRoot = path.join(repoRoot, "packages/packaged-workbench");
const builtBundleRoot = path.join(packagedWorkbenchRoot, "dist/web-bundle");
const webBundleDir = path.join(androidRoot, "app/src/main/assets/WebBundle");
const iconSource = path.join(packagedWorkbenchRoot, "assets/icon-1024.png");
const iconDest = path.join(androidRoot, "app/src/main/res/drawable-nodpi/ic_launcher_artwork.png");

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
  (await exists(path.join(builtBundleRoot, "mobile-workbench.html"))) &&
  (await exists(path.join(builtBundleRoot, "mobile-resources.json"))) &&
  (await exists(path.join(builtBundleRoot, "mobile-resources")));

if (!hasBuiltAssets) {
  execFileSync(
    process.execPath,
    ["--import", "tsx", path.join(packagedWorkbenchRoot, "src/build-web-workbench.mts"), "--out-dir", builtBundleRoot],
    { cwd: repoRoot, stdio: "inherit" },
  );
}

const resolvedConfig = resolveAndroidBuildConfig({ root: repoRoot });

await rm(webBundleDir, { recursive: true, force: true });
await mkdir(webBundleDir, { recursive: true });
await Promise.all([
  cp(path.join(builtBundleRoot, "mobile-workbench.html"), path.join(webBundleDir, "mobile-workbench.html")),
  cp(path.join(builtBundleRoot, "mobile-resources.json"), path.join(webBundleDir, "mobile-resources.json")),
  cp(path.join(builtBundleRoot, "mobile-resources"), path.join(webBundleDir, "mobile-resources"), {
    recursive: true,
  }),
  writeFile(
    path.join(webBundleDir, "open-source-notices.json"),
    `${JSON.stringify(resolvedConfig.openSourceNotices, null, 2)}\n`,
    "utf8",
  ),
]);

await mkdir(path.dirname(iconDest), { recursive: true });
await sharp(iconSource).resize(512, 512).png().toFile(iconDest);

console.log(`Staged WebBundle, open-source notices, and adaptive launcher icon into ${androidRoot}`);
