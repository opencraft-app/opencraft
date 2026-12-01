import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeValdiInputFingerprint,
  hasRequiredValdiSlices,
  VALDI_ARCHIVE_FILE,
  VALDI_ARTIFACT_METADATA_FILE,
  VALDI_SHA256_FILE,
  verifyValdiVendorDirectory,
} from "./valdi-artifact-fingerprint.mjs";
import { resolveValdiArtifactRun, VALDI_ARTIFACT_NAME } from "../../../scripts/ci/resolve-valdi-artifact-run.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const iosRoot = resolve(scriptDir, "..");
const repoRoot = resolve(iosRoot, "../..");
const valdiPackage = join(repoRoot, "packages/design-system-valdi");
const vendorDir = join(iosRoot, "Vendor");

const rawArgs = process.argv.slice(2);
const seedFromCurrentVendor = rawArgs.includes("--seed-from-current-vendor");
const verifyOnly = rawArgs.includes("--verify-only");
const forceRebuild = rawArgs.includes("--force") || process.env.OPENCRAFT_FORCE_REBUILD === "1";
const extraBazelFlags = rawArgs.filter(
  (arg) => arg !== "--seed-from-current-vendor" && arg !== "--verify-only" && arg !== "--force",
);

const { manifest, inputFingerprint } = computeValdiInputFingerprint(repoRoot);
const cacheBaseDir = process.env.OPENCRAFT_VALDI_CACHE_DIR?.trim()
  ? resolve(process.env.OPENCRAFT_VALDI_CACHE_DIR.trim())
  : join(homedir(), ".cache/opencraft/valdi-ios");
const cacheEntryDir = join(cacheBaseDir, inputFingerprint);
const cachedZipPath = join(cacheEntryDir, VALDI_ARCHIVE_FILE);
const cachedMetaPath = join(cacheEntryDir, VALDI_ARTIFACT_METADATA_FILE);
const cachedShaPath = join(cacheEntryDir, VALDI_SHA256_FILE);

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function createArtifactMetadata(archiveSha256) {
  return {
    schemaVersion: 1,
    valdiCommit: manifest.valdiCommit,
    bazelTarget: manifest.bazelTarget,
    bazelFlags: manifest.bazelFlags,
    inputFingerprint,
    archiveSha256,
    createdAt: new Date().toISOString(),
  };
}

function writeMetadataFiles(targetDir, metadata) {
  writeFileSync(join(targetDir, VALDI_SHA256_FILE), `${metadata.archiveSha256}  ${VALDI_ARCHIVE_FILE}\n`, "utf8");
  writeFileSync(join(targetDir, VALDI_ARTIFACT_METADATA_FILE), `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
}

function isCacheEntryValid() {
  if (!existsSync(cachedZipPath) || !existsSync(cachedMetaPath)) return null;
  try {
    const metadata = JSON.parse(readFileSync(cachedMetaPath, "utf8"));
    if (metadata?.schemaVersion !== 1 || metadata?.inputFingerprint !== inputFingerprint) return null;
    const actualSha = sha256File(cachedZipPath);
    if (actualSha !== metadata.archiveSha256) return null;
    return metadata;
  } catch {
    return null;
  }
}

function populateMachineCacheFromArchive(archivePath, metadata) {
  try {
    const stagingDir = `${cacheEntryDir}.staging.${process.pid}`;
    rmSync(stagingDir, { recursive: true, force: true });
    mkdirSync(stagingDir, { recursive: true });
    cpSync(archivePath, join(stagingDir, VALDI_ARCHIVE_FILE));
    writeMetadataFiles(stagingDir, metadata);
    rmSync(cacheEntryDir, { recursive: true, force: true });
    mkdirSync(cacheBaseDir, { recursive: true });
    renameSync(stagingDir, cacheEntryDir);
  } catch (error) {
    console.warn(`[valdi-ios] Warning: could not populate shared cache at ${cacheEntryDir}:`, error);
  }
}

function unpackArchiveToVendor(archivePath, metadata) {
  rmSync(vendorDir, { recursive: true, force: true });
  mkdirSync(vendorDir, { recursive: true });
  const unpack = spawnSync("ditto", ["-x", "-k", archivePath, vendorDir], { stdio: "inherit" });
  if (unpack.status !== 0) {
    process.exit(unpack.status ?? 1);
  }
  if (!hasRequiredValdiSlices(vendorDir)) {
    console.error(`[valdi-ios] Archive ${archivePath} did not produce valid ios-arm64 + ios-arm64-simulator slices.`);
    process.exit(1);
  }
  writeMetadataFiles(vendorDir, metadata);
}

if (verifyOnly) {
  const status = verifyValdiVendorDirectory(vendorDir, inputFingerprint);
  if (!status.valid) {
    console.error(
      `[valdi-ios] Vendor directory verification failed (${status.reason}); expected fingerprint ${inputFingerprint}`,
    );
    process.exit(1);
  }
  console.log(`[valdi-ios] Verified apps/ios/Vendor (fingerprint: ${inputFingerprint.slice(0, 16)}...)`);
  process.exit(0);
}

if (seedFromCurrentVendor) {
  if (!hasRequiredValdiSlices(vendorDir)) {
    console.error("[valdi-ios] Cannot --seed-from-current-vendor: apps/ios/Vendor slices are missing.");
    process.exit(1);
  }
  const stagingDir = `${cacheEntryDir}.seed.${process.pid}`;
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });
  const zipPath = join(stagingDir, VALDI_ARCHIVE_FILE);
  const pack = spawnSync(
    "ditto",
    ["-c", "-k", "--keepParent", join(vendorDir, "OpenCraftValdi.xcframework"), zipPath],
    { stdio: "inherit" },
  );
  if (pack.status !== 0) {
    rmSync(stagingDir, { recursive: true, force: true });
    process.exit(pack.status ?? 1);
  }
  const digest = sha256File(zipPath);
  const metadata = createArtifactMetadata(digest);
  writeMetadataFiles(stagingDir, metadata);
  writeMetadataFiles(vendorDir, metadata);
  rmSync(cacheEntryDir, { recursive: true, force: true });
  mkdirSync(cacheBaseDir, { recursive: true });
  renameSync(stagingDir, cacheEntryDir);
  console.log(`[valdi-ios] Seeded shared cache ${cacheEntryDir} (sha256: ${digest})`);
  process.exit(0);
}

const prebuiltZip = process.env.OPENCRAFT_VALDI_XCFRAMEWORK_ZIP
  ? resolve(process.env.OPENCRAFT_VALDI_XCFRAMEWORK_ZIP)
  : "";

if (!forceRebuild && !prebuiltZip) {
  const vendorCheck = verifyValdiVendorDirectory(vendorDir, inputFingerprint);
  if (vendorCheck.valid) {
    console.log(`[valdi-ios] OpenCraftValdi.xcframework already up to date (${inputFingerprint.slice(0, 16)}...)`);
    process.exit(0);
  }

  const cachedMeta = isCacheEntryValid();
  if (cachedMeta) {
    console.log(`[valdi-ios] Restoring OpenCraftValdi.xcframework from shared cache (${cacheEntryDir})...`);
    unpackArchiveToVendor(cachedZipPath, cachedMeta);
    console.log(`[valdi-ios] Restored OpenCraftValdi.xcframework (sha256: ${cachedMeta.archiveSha256})`);
    process.exit(0);
  }
}

async function tryDownloadPrebuiltViaGhCli() {
  if (process.env.GITHUB_ACTIONS === "true" || process.env.OPENCRAFT_VALDI_AUTO_DOWNLOAD === "0") {
    return null;
  }
  const ghCheck = spawnSync("gh", ["auth", "status"], { stdio: "ignore" });
  if (ghCheck.status !== 0) return null;

  let repository = process.env.OPENCRAFT_GITHUB_REPO?.trim() || "";
  if (!repository) {
    const remoteOut = spawnSync("git", ["remote", "get-url", "origin"], { cwd: repoRoot, encoding: "utf8" });
    const match = (remoteOut.stdout || "").trim().match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/u);
    repository = match ? match[1] : "opencraft-app/opencraft";
  }
  const branchOut = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  const currentBranch = (branchOut.stdout || "").trim();

  const ghApi = async (apiPath, { optional = false } = {}) => {
    const res = spawnSync("gh", ["api", apiPath], {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    if (res.status !== 0) {
      if (optional) return null;
      throw new Error((res.stderr || res.stdout || `gh api ${apiPath} failed`).trim());
    }
    return JSON.parse(res.stdout);
  };

  let runId;
  try {
    runId = await resolveValdiArtifactRun({
      repository,
      defaultBranch: "main",
      currentBranch: currentBranch && currentBranch !== "HEAD" ? currentBranch : undefined,
      localFingerprint: inputFingerprint,
      inputs: manifest.inputs,
      api: ghApi,
    });
  } catch {
    return null;
  }

  const dlRoot = mkdtempSync(join(tmpdir(), "opencraft-valdi-gh-"));
  console.log(
    `[valdi-ios] Downloading prebuilt ${VALDI_ARTIFACT_NAME} from ${repository} Actions run ${runId} (fingerprint: ${inputFingerprint.slice(0, 16)}...)...`,
  );
  const dl = spawnSync("gh", ["run", "download", String(runId), "-R", repository, "-n", VALDI_ARTIFACT_NAME, "--dir", dlRoot], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  if (dl.status !== 0) {
    rmSync(dlRoot, { recursive: true, force: true });
    return null;
  }
  const zipCandidate = join(dlRoot, VALDI_ARCHIVE_FILE);
  const metaCandidate = join(dlRoot, VALDI_ARTIFACT_METADATA_FILE);
  if (!existsSync(zipCandidate) || !existsSync(metaCandidate)) {
    rmSync(dlRoot, { recursive: true, force: true });
    return null;
  }
  try {
    const meta = JSON.parse(readFileSync(metaCandidate, "utf8"));
    const actualSha = sha256File(zipCandidate);
    if (meta.inputFingerprint !== inputFingerprint || meta.archiveSha256 !== actualSha) {
      rmSync(dlRoot, { recursive: true, force: true });
      return null;
    }
    return { dlRoot, zipPath: zipCandidate };
  } catch {
    rmSync(dlRoot, { recursive: true, force: true });
    return null;
  }
}

let tempDownloadDir = null;
let archive = prebuiltZip;
if (archive) {
  if (!existsSync(archive)) {
    console.error(`OPENCRAFT_VALDI_XCFRAMEWORK_ZIP not found at ${archive}`);
    process.exit(1);
  }
  const expectedMetaPath = join(dirname(archive), VALDI_ARTIFACT_METADATA_FILE);
  if (existsSync(expectedMetaPath)) {
    const prebuiltMeta = JSON.parse(readFileSync(expectedMetaPath, "utf8"));
    if (prebuiltMeta.inputFingerprint && prebuiltMeta.inputFingerprint !== inputFingerprint) {
      console.error(
        `[valdi-ios] Prebuilt archive inputFingerprint (${prebuiltMeta.inputFingerprint}) does not match checkout (${inputFingerprint}).`,
      );
      process.exit(1);
    }
  }
  console.log(`[valdi-ios] Using prebuilt OpenCraftValdi_ios archive: ${archive}`);
} else {
  const workspace = process.env.VALDI_WORKSPACE ? resolve(process.env.VALDI_WORKSPACE) : "";
  const bazel =
    process.env.VALDI_BAZEL ||
    (existsSync("/private/tmp/valdi-toolchain/bin/bazel") ? "/private/tmp/valdi-toolchain/bin/bazel" : "bazel");

  if (!workspace || !existsSync(join(workspace, "bzl/valdi/valdi_module.bzl"))) {
    const ghFetched = !forceRebuild ? await tryDownloadPrebuiltViaGhCli() : null;
    if (ghFetched) {
      tempDownloadDir = ghFetched.dlRoot;
      archive = ghFetched.zipPath;
    } else {
      console.error(
        [
          `[valdi-ios] Mandatory OpenCraftValdi.xcframework missing for fingerprint ${inputFingerprint} (checked ${cacheEntryDir}).`,
          `Set VALDI_WORKSPACE to a Snapchat/Valdi checkout (pinned commit ${manifest.valdiCommit}), set OPENCRAFT_VALDI_XCFRAMEWORK_ZIP, or authenticate 'gh' CLI for branch artifact download.`,
        ].join("\n"),
      );
      process.exit(1);
    }
  } else {
    const stageDir = join(workspace, "apps/opencraft_design_valdi");
    rmSync(stageDir, { recursive: true, force: true });
    mkdirSync(stageDir, { recursive: true });
    for (const entry of ["BUILD.bazel", "tsconfig.json", "src"]) {
      cpSync(join(valdiPackage, entry), join(stageDir, entry), { recursive: true });
    }

    const hasExplicitDiskCache = extraBazelFlags.some((flag) => flag.startsWith("--disk_cache"));
    const defaultDiskCacheDir = join(homedir(), ".cache/opencraft/valdi-bazel-disk");
    if (!hasExplicitDiskCache) {
      mkdirSync(defaultDiskCacheDir, { recursive: true });
    }

    const args = [
      "build",
      manifest.bazelTarget,
      ...manifest.bazelFlags,
      "--jobs=6",
      ...(!hasExplicitDiskCache ? [`--disk_cache=${defaultDiskCacheDir}`] : []),
      ...extraBazelFlags,
    ];

    console.log(
      `[valdi-ios] Building OpenCraftValdi_ios in ${workspace} (fingerprint: ${inputFingerprint.slice(0, 16)}...)...`,
    );
    const buildResult = spawnSync(bazel, args, { cwd: workspace, stdio: "inherit" });
    if (buildResult.status !== 0) {
      process.exit(buildResult.status ?? 1);
    }

    archive = join(workspace, "bazel-bin/apps/opencraft_design_valdi/OpenCraftValdi_ios.xcframework.zip");
    if (!existsSync(archive)) {
      console.error(`Expected xcframework zip at ${archive}`);
      process.exit(1);
    }
  }
}

try {
  const digest = sha256File(archive);
  const metadata = createArtifactMetadata(digest);
  unpackArchiveToVendor(archive, metadata);
  populateMachineCacheFromArchive(archive, metadata);
  void cachedShaPath;
  console.log(`[valdi-ios] Unpacked OpenCraftValdi.xcframework into ${vendorDir} (sha256: ${digest})`);
} finally {
  if (tempDownloadDir) {
    rmSync(tempDownloadDir, { recursive: true, force: true });
  }
}
