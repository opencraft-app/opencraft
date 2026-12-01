import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../..");

export const PUBLISHED_ANDROID_APPLICATION_ID = "app.opencraft";
export const INTERNAL_ANDROID_APPLICATION_ID = "dev.opencraft.workbench";

export function readRetainedOpenSourceNotices(root = repoRoot) {
  const reactRuntimeNotice = JSON.parse(readFileSync(path.join(root, "packages/react-runtime/NOTICE.json"), "utf8"));
  return [reactRuntimeNotice];
}

export function resolveAndroidBuildConfig({ env = process.env, root = repoRoot, existingNotices = [] } = {}) {
  const rootPkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const productVersion = rootPkg.version;
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/u.test(productVersion ?? "")) {
    throw new Error(`Invalid product version in root package.json: ${productVersion}`);
  }

  const rawReleaseTag = env.OPENCRAFT_RELEASE_TAG?.trim() ?? "";
  const releaseVersion = /^v[0-9]+\.[0-9]+\.[0-9]+(?:-beta\.[1-9][0-9]*)?$/u.test(rawReleaseTag)
    ? rawReleaseTag.slice(1)
    : productVersion;

  const rawVersionCode = env.OPENCRAFT_ANDROID_VERSION_CODE;
  let versionCode = 1;
  if (rawVersionCode !== undefined) {
    if (!/^[1-9][0-9]{0,9}$/u.test(rawVersionCode) || Number(rawVersionCode) > 2_100_000_000) {
      throw new Error("OPENCRAFT_ANDROID_VERSION_CODE must be a positive integer no greater than 2100000000");
    }
    versionCode = Number(rawVersionCode);
  }

  const isProductionRelease = env.OPENCRAFT_ANDROID_RELEASE === "1";
  const applicationId = isProductionRelease ? PUBLISHED_ANDROID_APPLICATION_ID : INTERNAL_ANDROID_APPLICATION_ID;
  const directReleaseApk = isProductionRelease && env.OPENCRAFT_ANDROID_CHANNEL !== "play";
  const permissions = [
    "android.permission.INTERNET",
    "android.permission.RECORD_AUDIO",
    "android.permission.CAMERA",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.VIBRATE",
    ...(directReleaseApk ? ["android.permission.REQUEST_INSTALL_PACKAGES"] : []),
  ];

  return {
    name: "OpenCraft",
    applicationId,
    versionName: productVersion,
    releaseVersion,
    versionCode,
    isProductionRelease,
    directReleaseApk,
    permissions,
    openSourceNotices: [...existingNotices, ...readRetainedOpenSourceNotices(root)],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cfg = resolveAndroidBuildConfig();
  process.stdout.write(`${cfg.applicationId} ${cfg.versionCode} ${cfg.versionName}\n`);
}
