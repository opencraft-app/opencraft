import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  collectTreeValdiInputBlobs,
  computeValdiFingerprintFromBlobs,
  computeValdiInputFingerprint,
  gitBlobSha1,
  listZipEntryNames,
  REQUIRED_ANDROID_AAR_ENTRIES,
  VALDI_ANDROID_AAR_FILE,
  VALDI_ARTIFACT_METADATA_FILE,
  verifyAndroidValdiVendorDirectory,
} from "../../apps/ios/scripts/valdi-artifact-fingerprint.mjs";
import { parseInstallIosDeviceArgs } from "../../apps/ios/scripts/install-ios-device.mjs";
import {
  resolveValdiArtifactRun,
  VALDI_ANDROID_ARTIFACT_NAME,
  VALDI_ARTIFACT_NAME,
} from "../../scripts/ci/resolve-valdi-artifact-run.mjs";
import { parseDevDesktopArgs } from "../../scripts/dev/dev-desktop.mjs";
import { parseInstallMacPreviewArgs } from "../../scripts/dev/install-macos-preview.mjs";
import { allocateFreePort, resolveWorktreeDevEnvironment } from "../../scripts/dev/worktree-dev-env.mjs";
import {
  computeInputFingerprint,
  isBuildStampCurrent,
  writeBuildStamp,
} from "../../scripts/packaging/build-input-stamp.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("build-input-stamp detects input changes, missing outputs, and force rebuild", async () => {
  const dir = mkdtempSync(join(tmpdir(), "opencraft-stamp-test-"));
  try {
    const inputA = join(dir, "input-a.txt");
    const outputA = join(dir, "output.bin");
    const stampPath = join(dir, ".stamp.json");
    writeFileSync(inputA, "version-1\n");
    writeFileSync(outputA, "compiled-binary");

    const fp1 = await computeInputFingerprint({ files: [inputA], extra: { arch: "arm64" } });
    assert.equal(await isBuildStampCurrent({ stampPath, fingerprint: fp1, requiredOutputs: [outputA] }), false);

    await writeBuildStamp({ stampPath, fingerprint: fp1 });
    assert.equal(await isBuildStampCurrent({ stampPath, fingerprint: fp1, requiredOutputs: [outputA] }), true);

    const previousForce = process.env.OPENCRAFT_FORCE_REBUILD;
    process.env.OPENCRAFT_FORCE_REBUILD = "1";
    assert.equal(await isBuildStampCurrent({ stampPath, fingerprint: fp1, requiredOutputs: [outputA] }), false);
    if (previousForce === undefined) delete process.env.OPENCRAFT_FORCE_REBUILD;
    else process.env.OPENCRAFT_FORCE_REBUILD = previousForce;

    writeFileSync(inputA, "version-2\n");
    const fp2 = await computeInputFingerprint({ files: [inputA], extra: { arch: "arm64" } });
    assert.notEqual(fp1, fp2);
    assert.equal(await isBuildStampCurrent({ stampPath, fingerprint: fp2, requiredOutputs: [outputA] }), false);

    rmSync(outputA, { force: true });
    assert.equal(await isBuildStampCurrent({ stampPath, fingerprint: fp1, requiredOutputs: [outputA] }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("worktree-dev-env isolates userData and OPENCRAFT_HOME across worktrees and allocates ports", async () => {
  const envA = resolveWorktreeDevEnvironment({
    repoRoot: "/tmp/opencraft-wt-alpha",
    branchName: "feat/sidebar-polish",
  });
  const envB = resolveWorktreeDevEnvironment({
    repoRoot: "/tmp/opencraft-wt-beta",
    branchName: "feat/sidebar-polish",
  });

  assert.notEqual(envA.slug, envB.slug);
  assert.notEqual(envA.userDataDir, envB.userDataDir);
  assert.notEqual(envA.opencraftHomeDir, envB.opencraftHomeDir);
  assert.match(envA.slug, /^feat-sidebar-polish-[a-f0-9]{8}$/u);

  const deepEnv = resolveWorktreeDevEnvironment({
    repoRoot: `/Users/developer/${"deeply-nested-worktree-segment/".repeat(6)}branch-checkout`,
    branchName: "feature/very-long-branch-name-for-unix-domain-socket-check",
  });
  assert.ok(
    Buffer.byteLength(join(deepEnv.userDataDir, "opencraft-daemon.sock"), "utf8") <= 96,
    "daemon UNIX socket path must fit within macOS sun_path limit",
  );

  const port1 = await allocateFreePort("127.0.0.1");
  const port2 = await allocateFreePort("127.0.0.1");
  assert.ok(Number.isInteger(port1) && port1 > 0);
  assert.ok(Number.isInteger(port2) && port2 > 0);
});

test("valdi-artifact-fingerprint matches git hash-object and GitHub git/trees API", async () => {
  const sample = Buffer.from("hello valdi\n", "utf8");
  const gitExpected = execFileSync("git", ["hash-object", "--stdin"], {
    cwd: repoRoot,
    input: sample,
    encoding: "utf8",
  }).trim();
  assert.equal(gitBlobSha1(sample), gitExpected);

  const { manifest, blobs, inputFingerprint } = computeValdiInputFingerprint(repoRoot);
  const sampleEntry = Object.entries(blobs)[0];
  assert.ok(sampleEntry, "expected non-empty Valdi input blob map");
  const [sampleRelPath, sampleSha] = sampleEntry;
  const actualGitBlob = execFileSync("git", ["hash-object", sampleRelPath], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  assert.equal(sampleSha, actualGitBlob);

  const simulatedTree = [
    ...Object.entries(blobs).map(([path, sha]) => ({ path, type: "blob", sha })),
    { path: "apps/workbench-web/src/App.tsx", type: "blob", sha: "0000000000000000000000000000000000000000" },
  ];
  const filteredRemote = collectTreeValdiInputBlobs(simulatedTree, manifest.inputs);
  assert.deepEqual(filteredRemote, blobs);
  assert.equal(computeValdiFingerprintFromBlobs(filteredRemote), inputFingerprint);
});

test("resolveValdiArtifactRun skips expired or mismatched runs and returns newest matching run", async () => {
  const { manifest, blobs, inputFingerprint } = computeValdiInputFingerprint(repoRoot);
  const matchingTree = Object.entries(blobs).map(([path, sha]) => ({ path, type: "blob", sha }));
  const staleTree = matchingTree.map((item, idx) =>
    idx === 0 ? { ...item, sha: "ffffffffffffffffffffffffffffffffffffffff" } : item,
  );

  const fakeApi = async (url) => {
    if (url.includes("/actions/workflows/valdi-ios-native-artifacts.yml/runs")) {
      return {
        workflow_runs: [
          {
            id: 1003,
            conclusion: "success",
            head_branch: "main",
            head_sha: "sha_expired",
            head_repository: { full_name: "opencraft-app/opencraft" },
          },
          {
            id: 1002,
            conclusion: "success",
            head_branch: "main",
            head_sha: "sha_stale",
            head_repository: { full_name: "opencraft-app/opencraft" },
          },
          {
            id: 1001,
            conclusion: "success",
            head_branch: "feature-x",
            head_sha: "sha_match",
            head_repository: { full_name: "opencraft-app/opencraft" },
          },
        ],
      };
    }
    if (url.includes("/runs/1003/artifacts")) {
      return { artifacts: [{ name: VALDI_ARTIFACT_NAME, expired: true }] };
    }
    if (url.includes("/runs/1002/artifacts") || url.includes("/runs/1001/artifacts")) {
      return { artifacts: [{ name: VALDI_ARTIFACT_NAME, expired: false }] };
    }
    if (url.includes("/git/trees/sha_stale")) {
      return { truncated: false, tree: staleTree };
    }
    if (url.includes("/git/trees/sha_match")) {
      return { truncated: false, tree: matchingTree };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const resolvedId = await resolveValdiArtifactRun({
    repository: "opencraft-app/opencraft",
    defaultBranch: "main",
    currentBranch: "feature-x",
    localFingerprint: inputFingerprint,
    inputs: manifest.inputs,
    api: fakeApi,
  });
  assert.equal(resolvedId, 1001);
});

test("Android Valdi fingerprinting, ZIP Central Directory inspection, and run resolution work end-to-end", async () => {
  const { createHash } = await import("node:crypto");
  const { manifest, blobs, inputFingerprint } = computeValdiInputFingerprint(repoRoot, "android");
  assert.ok(inputFingerprint.length === 64);

  function buildStoredZip(entryNames) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const name of entryNames) {
      const nameBytes = Buffer.from(name, "utf8");
      const contentBytes = Buffer.from(`payload:${name}`, "utf8");
      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt32LE(contentBytes.length, 18);
      localHeader.writeUInt32LE(contentBytes.length, 22);
      localHeader.writeUInt16LE(nameBytes.length, 26);
      localParts.push(localHeader, nameBytes, contentBytes);

      const cdHeader = Buffer.alloc(46);
      cdHeader.writeUInt32LE(0x02014b50, 0);
      cdHeader.writeUInt16LE(20, 4);
      cdHeader.writeUInt16LE(20, 6);
      cdHeader.writeUInt32LE(contentBytes.length, 20);
      cdHeader.writeUInt32LE(contentBytes.length, 24);
      cdHeader.writeUInt16LE(nameBytes.length, 28);
      cdHeader.writeUInt32LE(offset, 42);
      centralParts.push(cdHeader, nameBytes);

      offset += localHeader.length + nameBytes.length + contentBytes.length;
    }
    const cdBuffer = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entryNames.length, 8);
    eocd.writeUInt16LE(entryNames.length, 10);
    eocd.writeUInt32LE(cdBuffer.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...localParts, cdBuffer, eocd]);
  }

  const dir = mkdtempSync(join(tmpdir(), "opencraft-valdi-aar-test-"));
  try {
    const validZip = buildStoredZip(REQUIRED_ANDROID_AAR_ENTRIES);
    assert.deepEqual(listZipEntryNames(validZip), [...REQUIRED_ANDROID_AAR_ENTRIES]);

    const aarPath = join(dir, VALDI_ANDROID_AAR_FILE);
    writeFileSync(aarPath, validZip);
    const aarSha = createHash("sha256").update(validZip).digest("hex");
    writeFileSync(
      join(dir, VALDI_ARTIFACT_METADATA_FILE),
      JSON.stringify({ schemaVersion: 1, inputFingerprint, archiveSha256: aarSha }),
      "utf8",
    );
    assert.equal(verifyAndroidValdiVendorDirectory(dir, inputFingerprint).valid, true);
    assert.equal(verifyAndroidValdiVendorDirectory(dir, "0".repeat(64)).reason, "fingerprint_mismatch");

    const incompleteZip = buildStoredZip(["AndroidManifest.xml", "classes.jar"]);
    writeFileSync(aarPath, incompleteZip);
    assert.equal(verifyAndroidValdiVendorDirectory(dir, inputFingerprint).reason, "missing_or_incomplete_aar");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const matchingTree = Object.entries(blobs).map(([entryPath, sha]) => ({ path: entryPath, type: "blob", sha }));
  const resolvedAndroidRunId = await resolveValdiArtifactRun({
    repository: "opencraft-app/opencraft",
    defaultBranch: "main",
    currentBranch: "feat/android-compose",
    localFingerprint: inputFingerprint,
    inputs: manifest.inputs,
    platform: "android",
    api: async (url) => {
      if (url.includes("/actions/workflows/valdi-android-native-artifacts.yml/runs")) {
        return {
          workflow_runs: [
            {
              id: 2042,
              conclusion: "success",
              head_branch: "main",
              head_sha: "sha_android_ok",
              head_repository: { full_name: "opencraft-app/opencraft" },
            },
          ],
        };
      }
      if (url.includes("/runs/2042/artifacts")) {
        return { artifacts: [{ name: VALDI_ANDROID_ARTIFACT_NAME, expired: false }] };
      }
      if (url.includes("/git/trees/sha_android_ok")) {
        return { truncated: false, tree: matchingTree };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  assert.equal(resolvedAndroidRunId, 2042);
});

test("CLI option parsers accept documented flags", () => {
  const macOpts = parseInstallMacPreviewArgs(["--relaunch", "--smoke", "--skip-build", "--x64", "--dest", "/tmp/apps"]);
  assert.equal(macOpts.relaunch, true);
  assert.equal(macOpts.smoke, true);
  assert.equal(macOpts.skipBuild, true);
  assert.equal(macOpts.arch, "x64");
  assert.equal(macOpts.destDir, "/tmp/apps");

  const devOpts = parseDevDesktopArgs(["--clean", "--port", "5199", "--cdp-port", "9399", "--smoke-ready"]);
  assert.equal(devOpts.cleanProfile, true);
  assert.equal(devOpts.vitePort, 5199);
  assert.equal(devOpts.cdpPort, 9399);
  assert.equal(devOpts.smokeExitAfterReady, true);

  const iosOpts = parseInstallIosDeviceArgs([
    "--device",
    "Skip iPhone",
    "--team-id",
    "ABCDE12345",
    "--release",
    "--no-launch",
  ]);
  assert.equal(iosOpts.device, "Skip iPhone");
  assert.equal(iosOpts.teamId, "ABCDE12345");
  assert.equal(iosOpts.configuration, "Release");
  assert.equal(iosOpts.launch, false);
});
