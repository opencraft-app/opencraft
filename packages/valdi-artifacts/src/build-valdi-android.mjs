import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeValdiInputFingerprint,
  DEFAULT_REPO_ROOT,
  hasRequiredAndroidValdiAarEntries,
  sha256File,
  VALDI_ANDROID_AAR_FILE,
  VALDI_ANDROID_SHA256_FILE,
  VALDI_ARTIFACT_METADATA_FILE,
  verifyAndroidValdiVendorDirectory,
} from "./fingerprint.mjs";
import { resolveValdiArtifactRun, VALDI_ANDROID_ARTIFACT_NAME } from "./resolve-run.mjs";

export async function runBuildValdiAndroidCli(argv = process.argv.slice(2)) {
  const repoRoot = DEFAULT_REPO_ROOT;
  const valdiPackage = join(repoRoot, "packages/design-system-valdi");
  const vendorDir = process.env.OPENCRAFT_VALDI_ANDROID_VENDOR_DIR
    ? resolve(process.env.OPENCRAFT_VALDI_ANDROID_VENDOR_DIR)
    : join(repoRoot, "apps/android/Vendor");

  const cliArgs = [...argv];
  const verifyOnly = cliArgs.includes("--verify-only");
  const forceRebuild = cliArgs.includes("--force") || process.env.OPENCRAFT_FORCE_VALDI_REBUILD === "1";
  const disableDiskCache = cliArgs.includes("--no-disk-cache");
  const extraBazelFlags = cliArgs.filter(
    (arg) => arg !== "--verify-only" && arg !== "--force" && arg !== "--no-disk-cache",
  );

  const { manifest, inputFingerprint } = computeValdiInputFingerprint(repoRoot, "android");
  const cacheRoot = process.env.OPENCRAFT_VALDI_ANDROID_CACHE_DIR
    ? resolve(process.env.OPENCRAFT_VALDI_ANDROID_CACHE_DIR)
    : join(homedir(), ".cache/opencraft/valdi-android");
  const cacheEntryDir = join(cacheRoot, inputFingerprint);
  const cachedAarPath = join(cacheEntryDir, VALDI_ANDROID_AAR_FILE);
  const cachedMetaPath = join(cacheEntryDir, VALDI_ARTIFACT_METADATA_FILE);

  function createArtifactMetadata(archiveSha256) {
    return {
      schemaVersion: 1,
      platform: "android",
      valdiCommit: manifest.valdiCommit,
      bazelTarget: manifest.bazelTarget,
      bazelFlags: manifest.bazelFlags,
      inputFingerprint,
      archiveSha256,
    };
  }

  function stageAarIntoVendor(aarPath, metadata) {
    if (!hasRequiredAndroidValdiAarEntries(aarPath)) {
      console.error(`Invalid or incomplete OpenCraftValdi_android.aar at ${aarPath}`);
      process.exit(1);
    }
    const stagingParent = resolve(vendorDir, "..");
    mkdirSync(stagingParent, { recursive: true });
    const stageVendor = join(stagingParent, `.Vendor-valdi-stage-${process.pid}-${Date.now()}`);
    rmSync(stageVendor, { recursive: true, force: true });
    mkdirSync(stageVendor, { recursive: true });
    cpSync(aarPath, join(stageVendor, VALDI_ANDROID_AAR_FILE));
    writeFileSync(
      join(stageVendor, VALDI_ANDROID_SHA256_FILE),
      `${metadata.archiveSha256}  ${VALDI_ANDROID_AAR_FILE}\n`,
      "utf8",
    );
    writeFileSync(join(stageVendor, VALDI_ARTIFACT_METADATA_FILE), `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
    rmSync(vendorDir, { recursive: true, force: true });
    renameSync(stageVendor, vendorDir);
  }

  function populateMachineCacheFromAar(aarPath, metadata) {
    const tempDir = `${cacheEntryDir}.tmp-${process.pid}-${Date.now()}`;
    rmSync(tempDir, { recursive: true, force: true });
    mkdirSync(tempDir, { recursive: true });
    cpSync(aarPath, join(tempDir, VALDI_ANDROID_AAR_FILE));
    writeFileSync(
      join(tempDir, VALDI_ANDROID_SHA256_FILE),
      `${metadata.archiveSha256}  ${VALDI_ANDROID_AAR_FILE}\n`,
      "utf8",
    );
    writeFileSync(join(tempDir, VALDI_ARTIFACT_METADATA_FILE), `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
    rmSync(cacheEntryDir, { recursive: true, force: true });
    mkdirSync(dirname(cacheEntryDir), { recursive: true });
    renameSync(tempDir, cacheEntryDir);
  }

  if (verifyOnly) {
    const check = verifyAndroidValdiVendorDirectory(vendorDir, inputFingerprint);
    if (!check.valid) {
      console.error(
        `[valdi-android] Vendor verification failed (${check.reason}). Expected fingerprint ${inputFingerprint}.`,
      );
      process.exit(1);
    }
    console.log(
      `[valdi-android] Verified ${vendorDir}/${VALDI_ANDROID_AAR_FILE} matches input fingerprint ${inputFingerprint}.`,
    );
    process.exit(0);
  }

  const prebuiltAar = process.env.OPENCRAFT_VALDI_AAR_PATH?.trim() || "";

  if (!forceRebuild && !prebuiltAar) {
    const vendorCheck = verifyAndroidValdiVendorDirectory(vendorDir, inputFingerprint);
    if (vendorCheck.valid) {
      console.log(
        `[valdi-android] Up-to-date ${VALDI_ANDROID_AAR_FILE} already in ${vendorDir} (fingerprint: ${inputFingerprint.slice(0, 16)}...)`,
      );
      process.exit(0);
    }

    if (existsSync(cachedAarPath) && existsSync(cachedMetaPath)) {
      try {
        const cachedMeta = JSON.parse(readFileSync(cachedMetaPath, "utf8"));
        const actualSha = sha256File(cachedAarPath);
        if (cachedMeta?.inputFingerprint === inputFingerprint && cachedMeta?.archiveSha256 === actualSha) {
          stageAarIntoVendor(cachedAarPath, cachedMeta);
          console.log(`[valdi-android] Restored ${VALDI_ANDROID_AAR_FILE} from local cache (${cacheEntryDir})`);
          process.exit(0);
        }
      } catch {
        // Ignore stale cache entry and rebuild/download.
      }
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
      const remoteOut = spawnSync("git", ["remote", "get-url", "origin"], {
        cwd: repoRoot,
        encoding: "utf8",
      });
      const match = (remoteOut.stdout || "").trim().match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/u);
      repository = match ? match[1] : "opencraft-app/opencraft";
    }
    const branchOut = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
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
        platform: "android",
      });
    } catch {
      return null;
    }

    const dlRoot = mkdtempSync(join(tmpdir(), "opencraft-valdi-android-gh-"));
    console.log(
      `[valdi-android] Downloading prebuilt ${VALDI_ANDROID_ARTIFACT_NAME} from ${repository} Actions run ${runId} (fingerprint: ${inputFingerprint.slice(0, 16)}...)...`,
    );
    const dl = spawnSync(
      "gh",
      ["run", "download", String(runId), "-R", repository, "-n", VALDI_ANDROID_ARTIFACT_NAME, "--dir", dlRoot],
      { cwd: repoRoot, stdio: "inherit" },
    );
    if (dl.status !== 0) {
      rmSync(dlRoot, { recursive: true, force: true });
      return null;
    }
    const aarCandidate = join(dlRoot, VALDI_ANDROID_AAR_FILE);
    const metaCandidate = join(dlRoot, VALDI_ARTIFACT_METADATA_FILE);
    if (!existsSync(aarCandidate) || !existsSync(metaCandidate)) {
      rmSync(dlRoot, { recursive: true, force: true });
      return null;
    }
    try {
      const meta = JSON.parse(readFileSync(metaCandidate, "utf8"));
      const actualSha = sha256File(aarCandidate);
      if (meta.inputFingerprint !== inputFingerprint || meta.archiveSha256 !== actualSha) {
        rmSync(dlRoot, { recursive: true, force: true });
        return null;
      }
      return { dlRoot, aarPath: aarCandidate };
    } catch {
      rmSync(dlRoot, { recursive: true, force: true });
      return null;
    }
  }

  let tempDownloadDir = null;
  let aarSourcePath = prebuiltAar;
  if (aarSourcePath) {
    if (!existsSync(aarSourcePath)) {
      console.error(`OPENCRAFT_VALDI_AAR_PATH does not exist: ${aarSourcePath}`);
      process.exit(1);
    }
  } else {
    const workspace = process.env.VALDI_WORKSPACE?.trim() || "";
    const bazel = process.env.VALDI_BAZEL?.trim() || "bazel";

    if (!workspace || !existsSync(join(workspace, "bzl/valdi/valdi_module.bzl"))) {
      const ghFetched = !forceRebuild ? await tryDownloadPrebuiltViaGhCli() : null;
      if (ghFetched) {
        tempDownloadDir = ghFetched.dlRoot;
        aarSourcePath = ghFetched.aarPath;
      } else {
        console.error(
          [
            `[valdi-android] Mandatory ${VALDI_ANDROID_AAR_FILE} missing for fingerprint ${inputFingerprint} (checked ${cacheEntryDir}).`,
            `Set VALDI_WORKSPACE to a Snapchat/Valdi checkout (pinned commit ${manifest.valdiCommit}), set OPENCRAFT_VALDI_AAR_PATH, or authenticate 'gh' CLI for artifact download.`,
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
      const defaultDiskCacheDir = join(homedir(), ".cache/opencraft/valdi-android-bazel-disk");
      if (!disableDiskCache && !hasExplicitDiskCache) {
        mkdirSync(defaultDiskCacheDir, { recursive: true });
      }

      const args = [
        "build",
        manifest.bazelTarget,
        ...manifest.bazelFlags,
        "--jobs=6",
        ...(!disableDiskCache && !hasExplicitDiskCache ? [`--disk_cache=${defaultDiskCacheDir}`] : []),
        ...extraBazelFlags,
      ];

      console.log(
        `[valdi-android] Building OpenCraftValdi_android in ${workspace} (fingerprint: ${inputFingerprint.slice(0, 16)}...)...`,
      );
      const buildResult = spawnSync(bazel, args, { cwd: workspace, stdio: "inherit" });
      if (buildResult.status !== 0) {
        process.exit(buildResult.status ?? 1);
      }

      aarSourcePath = join(workspace, "bazel-bin/apps/opencraft_design_valdi", VALDI_ANDROID_AAR_FILE);
      if (!existsSync(aarSourcePath)) {
        console.error(`Expected Android AAR at ${aarSourcePath}`);
        process.exit(1);
      }
    }
  }

  try {
    const digest = sha256File(aarSourcePath);
    const metadata = createArtifactMetadata(digest);
    stageAarIntoVendor(aarSourcePath, metadata);
    populateMachineCacheFromAar(aarSourcePath, metadata);
    console.log(`[valdi-android] Staged ${VALDI_ANDROID_AAR_FILE} into ${vendorDir} (sha256: ${digest})`);
  } finally {
    if (tempDownloadDir) {
      rmSync(tempDownloadDir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBuildValdiAndroidCli(process.argv.slice(2));
}
