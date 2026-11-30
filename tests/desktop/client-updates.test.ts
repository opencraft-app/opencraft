import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DaemonJsonLineChannel,
  OPENCRAFT_DAEMON_BUILD_ID,
  OPENCRAFT_DAEMON_PROTOCOL_VERSION,
  type DaemonClientMessage,
} from "../../packages/daemon-ipc/src/index";
import { OpenCraftDaemonClientManager } from "../../apps/desktop/src/daemon-client";
import {
  RELEASE_CHANNEL_SCHEMA_VERSION,
  compareReleaseVersions,
  deriveAndroidVersionCode,
  evaluateReleaseAvailability,
  parseReleaseArchiveIndex,
  parseReleaseChannelDocument,
  type ClientUpdateState,
  type ReleaseChannelDocument,
} from "../../packages/app-host-protocol/src/client-updates";
import {
  MOBILE_CONTAINER_VERSION,
  isMobileContainerEvent,
  parseMobileContainerRequest,
} from "../../packages/client-product/src/mobile-container";
import { DesktopUpdateCoordinator, detectDesktopUpdateMode } from "../../apps/desktop/src/desktop-update-coordinator";
import { DesktopLifecycle } from "../../apps/desktop/src/desktop-lifecycle";
import { createDesktopLocaleRuntime } from "../../apps/desktop/src/desktop-locale";
import { evaluateDesktopQuit } from "../../apps/desktop/src/desktop-quit-guard";
import { buildDesktopTrayTemplate } from "../../apps/desktop/src/desktop-tray-model";
import { projectClientUpdateNotice } from "../../apps/workbench-web/src/runtime/client-update-store";
import { StreamingSha256 } from "../../apps/mobile/src/runtime/streaming-sha256";
import {
  artifactContentType,
  buildPlatformsMap,
  extractChangelogSection,
  selectUpdatedChannels,
  upsertReleaseArchiveIndex,
} from "../../scripts/cloudflare/publish-release-channel";
import {
  createEmptyReleaseArchiveIndex,
  parseHttpByteRange,
  renderReleasesPortalHtml,
} from "../../scripts/cloudflare/releases-portal-page";

test("release version ordering and Android versionCode derivation handle betas and stables", () => {
  assert.ok(compareReleaseVersions("0.3.0-beta.2", "0.3.0-beta.1") > 0);
  assert.ok(compareReleaseVersions("0.3.0", "0.3.0-beta.9") > 0);
  assert.ok(compareReleaseVersions("0.3.1-beta.1", "0.3.0") > 0);
  assert.equal(compareReleaseVersions("0.3.0", "v0.3.0"), 0);

  assert.equal(deriveAndroidVersionCode("0.3.0-beta.1"), 30001);
  assert.equal(deriveAndroidVersionCode("0.3.0"), 30099);
  assert.equal(deriveAndroidVersionCode("0.3.1-beta.1"), 30101);
});

test("evaluateReleaseAvailability enforces deterministic rollout on background checks and bypasses on manual checks", () => {
  const doc: ReleaseChannelDocument = {
    schemaVersion: RELEASE_CHANNEL_SCHEMA_VERSION,
    channel: "stable",
    tag: "v0.3.1",
    version: "0.3.1",
    commit: "a".repeat(40),
    publishedAt: "2026-11-30T12:00:00.000Z",
    androidVersionCode: 30199,
    rolloutPercent: 25,
    revokedVersions: [],
    notes: "Bug fixes",
    platforms: {},
  };

  assert.deepEqual(
    evaluateReleaseAvailability({
      document: doc,
      currentVersion: "0.3.0",
      manualCheck: false,
      rolloutBucket: 50,
    }),
    { updateAvailable: false, revoked: false, deferredByRollout: true, aheadOfChannel: false },
  );

  assert.deepEqual(
    evaluateReleaseAvailability({
      document: doc,
      currentVersion: "0.3.0",
      manualCheck: false,
      rolloutBucket: 10,
    }),
    { updateAvailable: true, revoked: false, deferredByRollout: false, aheadOfChannel: false },
  );

  assert.deepEqual(
    evaluateReleaseAvailability({
      document: doc,
      currentVersion: "0.3.0",
      manualCheck: true,
      rolloutBucket: 99,
    }),
    { updateAvailable: true, revoked: false, deferredByRollout: false, aheadOfChannel: false },
  );

  // Strict no-downgrade invariant: installed 0.3.2-beta.1 > channel 0.3.1!
  assert.deepEqual(
    evaluateReleaseAvailability({
      document: doc,
      currentVersion: "0.3.2-beta.1",
      manualCheck: true,
      rolloutBucket: 0,
    }),
    { updateAvailable: false, revoked: false, deferredByRollout: false, aheadOfChannel: true },
  );

  assert.deepEqual(
    evaluateReleaseAvailability({
      document: doc,
      currentVersion: "0.3.2-beta.1",
      currentAndroidVersionCode: 30201,
      manualCheck: true,
      rolloutBucket: 0,
    }),
    { updateAvailable: false, revoked: false, deferredByRollout: false, aheadOfChannel: true },
  );

  const revokedDoc: ReleaseChannelDocument = { ...doc, revokedVersions: ["0.3.1"] };
  assert.deepEqual(
    evaluateReleaseAvailability({
      document: revokedDoc,
      currentVersion: "0.3.0",
      manualCheck: true,
      rolloutBucket: 0,
    }),
    { updateAvailable: false, revoked: true, deferredByRollout: false, aheadOfChannel: false },
  );
});

test("selectUpdatedChannels promotes beta and stable channels safely while preserving revocations", () => {
  const existingStable: ReleaseChannelDocument = {
    schemaVersion: 1,
    channel: "stable",
    tag: "v0.3.0",
    version: "0.3.0",
    commit: "1".repeat(40),
    publishedAt: "2026-11-20T00:00:00.000Z",
    androidVersionCode: 30099,
    rolloutPercent: 100,
    revokedVersions: ["0.2.9"],
    notes: "0.3.0",
    platforms: {},
  };

  const betaCandidate = {
    schemaVersion: 1 as const,
    tag: "v0.3.1-beta.1",
    version: "0.3.1-beta.1",
    commit: "2".repeat(40),
    publishedAt: "2026-11-25T00:00:00.000Z",
    androidVersionCode: 30101,
    rolloutPercent: 100,
    revokedVersions: [],
    notes: "beta",
    platforms: {},
  };

  const afterBeta = selectUpdatedChannels({
    candidate: betaCandidate,
    existingStable,
    existingBeta: existingStable ? { ...existingStable, channel: "beta" } : null,
  });
  assert.equal(afterBeta.stable, null);
  assert.equal(afterBeta.beta?.version, "0.3.1-beta.1");
  assert.deepEqual(afterBeta.beta?.revokedVersions, ["0.2.9"]);

  const stableCandidate = {
    ...betaCandidate,
    tag: "v0.3.1",
    version: "0.3.1",
    androidVersionCode: 30199,
  };
  const afterStable = selectUpdatedChannels({
    candidate: stableCandidate,
    existingStable,
    existingBeta: afterBeta.beta,
    extraRevokedVersions: ["0.3.0"],
  });
  assert.equal(afterStable.stable?.version, "0.3.1");
  assert.equal(afterStable.beta?.version, "0.3.1");
  assert.deepEqual(afterStable.stable?.revokedVersions, ["0.2.9", "0.3.0"]);

  assert.equal(artifactContentType("OpenCraft-0.3.1-android-arm64.apk"), "application/vnd.android.package-archive");
  assert.equal(
    extractChangelogSection("# Changelog\n\n## v0.3.1\n- Fast updates\n\n## v0.3.0\n- Initial\n", "v0.3.1"),
    "- Fast updates",
  );
  const mapped = buildPlatformsMap({
    version: "0.3.1",
    tag: "v0.3.1",
    publicOrigin: "https://releases.opencraft.app",
    artifacts: [{ name: "OpenCraft-0.3.1-android-arm64.apk", sha256: "b".repeat(64), size: 1024 }],
  });
  assert.equal(
    mapped.platforms.androidArm64Apk?.url,
    "https://releases.opencraft.app/releases/v0.3.1/OpenCraft-0.3.1-android-arm64.apk",
  );
});

test("detectDesktopUpdateMode classifies macOS, Windows, and Linux installation capabilities", async () => {
  assert.deepEqual(
    await detectDesktopUpdateMode({
      platform: "darwin",
      isPackaged: true,
      isPreviewProduct: false,
      devWorktreeLabel: null,
      execPath: "/Applications/OpenCraft.app/Contents/MacOS/OpenCraft",
      checkWritable: async () => true,
      verifyMacCodeSignature: async () => true,
    }),
    { mode: "in-place", disabledReason: null },
  );

  assert.deepEqual(
    await detectDesktopUpdateMode({
      platform: "darwin",
      isPackaged: true,
      isPreviewProduct: false,
      devWorktreeLabel: null,
      execPath: "/Volumes/OpenCraft 0.3.0/OpenCraft.app/Contents/MacOS/OpenCraft",
      checkWritable: async () => false,
      verifyMacCodeSignature: async () => true,
    }),
    { mode: "manual-download", disabledReason: "read-only-volume" },
  );

  assert.deepEqual(
    await detectDesktopUpdateMode({
      platform: "darwin",
      isPackaged: true,
      isPreviewProduct: false,
      devWorktreeLabel: null,
      execPath: "/Applications/OpenCraft.app/Contents/MacOS/OpenCraft",
      checkWritable: async () => true,
      verifyMacCodeSignature: async () => false,
    }),
    { mode: "manual-download", disabledReason: "unsigned-preview" },
  );

  assert.deepEqual(
    await detectDesktopUpdateMode({
      platform: "win32",
      isPackaged: true,
      isPreviewProduct: false,
      devWorktreeLabel: null,
      execPath: "C:\\Users\\Alice\\AppData\\Local\\Programs\\OpenCraft\\OpenCraft.exe",
      checkFileExists: async (p) => p.endsWith("Uninstall OpenCraft.exe"),
    }),
    { mode: "in-place", disabledReason: null },
  );

  assert.deepEqual(
    await detectDesktopUpdateMode({
      platform: "linux",
      isPackaged: true,
      isPreviewProduct: false,
      devWorktreeLabel: null,
      execPath: "/tmp/.mount_OpenCr/usr/bin/opencraft",
      appImagePath: "/home/alice/Applications/OpenCraft.AppImage",
      checkWritable: async () => true,
    }),
    { mode: "in-place", disabledReason: null },
  );
});

test("DesktopUpdateCoordinator notifies without auto-downloading, verifies SHA-256 on manual download, and cleans up after upgrade", async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), "opencraft-update-test-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const zipPayload = randomBytes(128 * 1024);
  const zipSha256 = createHash("sha256").update(zipPayload).digest("hex");
  let corruptDownload = false;
  let revokeLatest = false;

  const server = createServer((req, res) => {
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/channels/stable.json") {
      const doc: ReleaseChannelDocument = {
        schemaVersion: 1,
        channel: "stable",
        tag: "v0.3.1",
        version: "0.3.1",
        commit: "c".repeat(40),
        publishedAt: "2026-11-30T15:00:00.000Z",
        androidVersionCode: 30199,
        rolloutPercent: 100,
        revokedVersions: revokeLatest ? ["0.3.1"] : [],
        notes: "Faster agent execution",
        platforms: {
          darwinUniversalZip: {
            name: "OpenCraft-0.3.1-mac-universal.zip",
            url: `${origin}/releases/v0.3.1/OpenCraft-0.3.1-mac-universal.zip`,
            sha256: zipSha256,
            size: zipPayload.byteLength,
          },
          darwinUniversalDmg: {
            name: "OpenCraft-0.3.1-universal.dmg",
            url: `${origin}/releases/v0.3.1/OpenCraft-0.3.1-universal.dmg`,
            sha256: zipSha256,
            size: zipPayload.byteLength,
          },
        },
      };
      parseReleaseChannelDocument(doc, { allowHttpLoopback: true });
      const body = JSON.stringify(doc);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body);
      return;
    }
    if (req.url === "/releases/v0.3.1/OpenCraft-0.3.1-mac-universal.zip") {
      const body = Buffer.from(zipPayload);
      if (corruptDownload) body[0] ^= 0xff;
      res.writeHead(200, {
        "content-type": "application/zip",
        "content-length": body.byteLength,
      });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const states: ClientUpdateState[] = [];
  let installedVersion: string | null = null;
  const updatesDir = join(tempRoot, "updates");

  const coordinator = new DesktopUpdateCoordinator({
    platform: "darwin",
    currentVersion: "0.3.0",
    updatesDirectory: updatesDir,
    mode: "in-place",
    disabledReason: null,
    releasesOrigin: origin,
    allowHttpLoopback: true,
    scheduleChecks: false,
    openExternalUrl: async () => {},
    applyStagedInstall: async (staged) => {
      installedVersion = staged.version;
      return "installed";
    },
    onChange: (s) => states.push(s),
  });

  await coordinator.initialize();
  t.after(() => coordinator.close());

  // 1. Background check transitions to `available` WITHOUT auto-downloading!
  const afterCheck = await coordinator.checkForUpdates({ manual: false });
  assert.equal(afterCheck.phase, "available");
  assert.equal(afterCheck.available?.version, "0.3.1");
  assert.equal((await readdir(join(updatesDir, "downloads"))).length, 0);

  // 2. Corrupted download fails SHA-256 verification and leaves downloads dir empty.
  corruptDownload = true;
  const afterCorrupt = await coordinator.downloadUpdate();
  assert.equal(afterCorrupt.phase, "error");
  assert.equal(afterCorrupt.errorCode, "checksum-mismatch");
  assert.equal((await readdir(join(updatesDir, "downloads"))).length, 0);

  // 3. Valid manual download verifies SHA-256 and enters `ready`.
  corruptDownload = false;
  const afterValid = await coordinator.downloadUpdate();
  assert.equal(afterValid.phase, "ready");
  assert.equal(afterValid.stagedVersion, "0.3.1");
  assert.deepEqual(await readdir(join(updatesDir, "downloads")), ["OpenCraft-0.3.1-mac-universal.zip"]);

  // 4. Install records `attemptedInstallVersion` and invokes platform handoff.
  await coordinator.installUpdate();
  assert.equal(installedVersion, "0.3.1");

  // 5. Next startup at v0.3.1 verifies upgrade succeeded and purges cached zip!
  const postUpgrade = new DesktopUpdateCoordinator({
    platform: "darwin",
    currentVersion: "0.3.1",
    updatesDirectory: updatesDir,
    mode: "in-place",
    disabledReason: null,
    releasesOrigin: origin,
    allowHttpLoopback: true,
    scheduleChecks: false,
    openExternalUrl: async () => {},
    applyStagedInstall: async () => "installed",
  });
  await postUpgrade.initialize();
  postUpgrade.close();
  assert.equal(postUpgrade.getState().lastInstallFailedVersion, null);
  assert.equal((await readdir(join(updatesDir, "downloads"))).length, 0);

  // 6. Revocation check purges an unapplied staged archive.
  const revokeTestDir = join(tempRoot, "updates-revoke");
  const revokeCoord = new DesktopUpdateCoordinator({
    platform: "darwin",
    currentVersion: "0.3.0",
    updatesDirectory: revokeTestDir,
    mode: "in-place",
    disabledReason: null,
    releasesOrigin: origin,
    allowHttpLoopback: true,
    scheduleChecks: false,
    openExternalUrl: async () => {},
    applyStagedInstall: async () => "installed",
  });
  await revokeCoord.initialize();
  t.after(() => revokeCoord.close());
  await revokeCoord.checkForUpdates({ manual: true });
  assert.equal((await revokeCoord.downloadUpdate()).phase, "ready");
  revokeLatest = true;
  const afterRevoke = await revokeCoord.checkForUpdates({ manual: true });
  assert.equal(afterRevoke.phase, "idle");
  assert.equal(afterRevoke.stagedVersion, null);
  assert.equal((await readdir(join(revokeTestDir, "downloads"))).length, 0);
});

test("update quit guard never hides to background when Remote Control is active and confirms active local tasks", async () => {
  const locale = createDesktopLocaleRuntime();

  // Remote Control active + saved "hide" behavior must NOT hide when source === "update"!
  const decisionIdle = await evaluateDesktopQuit({
    source: "update",
    relayEnrolled: true,
    activeTaskCount: 0,
    locale,
    readSavedBehavior: () => "hide",
    writeSavedBehavior: () => {},
    showDialog: async () => {
      throw new Error("Should not prompt when no local tasks are running");
    },
  });
  assert.equal(decisionIdle, "quit");

  // Active local task prompts [Cancel, Restart and Update].
  let promptedButtons: readonly string[] = [];
  const decisionBusyCancel = await evaluateDesktopQuit({
    source: "update",
    relayEnrolled: true,
    activeTaskCount: 2,
    locale,
    readSavedBehavior: () => "quit",
    writeSavedBehavior: () => {},
    showDialog: async (spec) => {
      promptedButtons = spec.buttons;
      return { response: 0, checkboxChecked: false };
    },
  });
  assert.equal(decisionBusyCancel, "cancel");
  assert.deepEqual(promptedButtons, ["Cancel", "Restart and Update"]);

  // Lifecycle `confirmAndStopForUpdate` runs `beforeStop` -> `stopRuntime` -> `destroyTray` -> `handoff` without `exit()`.
  const events: string[] = [];
  const lifecycle = new DesktopLifecycle({
    getWindow: () => null,
    createWindow: async () => {},
    showDock: async () => {},
    hideDock: () => {},
    confirmQuit: async (source) => {
      events.push(`confirm:${source}`);
      return "quit";
    },
    stopRuntime: async () => {
      events.push("stopRuntime");
    },
    destroyTray: () => {
      events.push("destroyTray");
    },
    exit: (code) => {
      events.push(`exit:${code}`);
    },
    reportError: () => {},
  });

  const outcome = await lifecycle.confirmAndStopForUpdate(
    () => {
      events.push("quitAndInstall");
    },
    {
      beforeStop: async () => {
        events.push("stageSquirrel");
      },
    },
  );
  assert.equal(outcome, "installed");
  assert.deepEqual(events, ["confirm:update", "stageSquirrel", "stopRuntime", "destroyTray", "quitAndInstall"]);

  // Tray template includes update entry when available or ready.
  const trayMenu = buildDesktopTrayTemplate(
    {
      open: () => {},
      quit: () => {},
      openUpdateSettings: () => {},
      installUpdate: () => {},
    },
    locale,
    { update: { phase: "ready", version: "0.3.1" } },
  );
  assert.ok(trayMenu.some((item) => item.label === "Restart to Update (v0.3.1)"));
});

test("Android StreamingSha256 matches Node crypto SHA-256 across chunk boundaries and mobile wire parser validates APK messages", () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 128, 300_000, 1_100_000]) {
    const payload = randomBytes(size);
    const expected = createHash("sha256").update(payload).digest("hex");
    const streaming = new StreamingSha256();
    let offset = 0;
    while (offset < payload.byteLength) {
      const step = Math.min(4099, payload.byteLength - offset);
      streaming.update(payload.subarray(offset, offset + step));
      offset += step;
    }
    assert.equal(streaming.digestHex(), expected, `SHA-256 mismatch for byteLength=${size}`);
  }

  const runtimeId = "runtime-abc-123";
  const downloadReq = parseMobileContainerRequest(
    JSON.stringify({
      version: MOBILE_CONTAINER_VERSION,
      runtimeId,
      type: "apk-update-download",
      requestId: "42",
      url: "https://releases.opencraft.app/releases/v0.3.1/OpenCraft-0.3.1-android-arm64.apk",
      sha256: "d".repeat(64),
      size: 62_000_000,
      fileName: "OpenCraft-0.3.1-android-arm64.apk",
    }),
    runtimeId,
  );
  assert.equal(downloadReq?.type, "apk-update-download");

  // Reject non-HTTPS APK URLs!
  const insecureReq = parseMobileContainerRequest(
    JSON.stringify({
      version: MOBILE_CONTAINER_VERSION,
      runtimeId,
      type: "apk-update-download",
      requestId: "43",
      url: "http://releases.opencraft.app/OpenCraft.apk",
      sha256: "d".repeat(64),
      size: 62_000_000,
      fileName: "OpenCraft.apk",
    }),
    runtimeId,
  );
  assert.equal(insecureReq, null);

  assert.equal(
    isMobileContainerEvent(
      {
        version: MOBILE_CONTAINER_VERSION,
        runtimeId,
        type: "apk-update-progress",
        requestId: "42",
        bytesDownloaded: 1024,
        totalBytes: 2048,
      },
      runtimeId,
    ),
    true,
  );

  // Notice projection respects dismissedVersion while always surfacing `ready` installs.
  const baseState: ClientUpdateState = {
    platform: "android",
    mode: "in-place",
    disabledReason: null,
    currentVersion: "0.3.0",
    channel: "stable",
    phase: "available",
    checkedAt: "2026-11-30T15:00:00Z",
    available: {
      version: "0.3.1",
      tag: "v0.3.1",
      publishedAt: "2026-11-30T15:00:00Z",
      notes: "",
      downloadArtifact: null,
      browserArtifact: {
        name: "OpenCraft-0.3.1-android-arm64.apk",
        url: "https://releases.opencraft.app/releases/v0.3.1/OpenCraft-0.3.1-android-arm64.apk",
        sha256: "e".repeat(64),
        size: 1000,
      },
    },
    progress: null,
    stagedVersion: null,
    lastInstallFailedVersion: null,
    dismissedVersion: "0.3.1",
    errorCode: null,
    errorMessage: null,
  };
  assert.equal(projectClientUpdateNotice(baseState).visible, false);
  assert.equal(projectClientUpdateNotice({ ...baseState, phase: "ready", stagedVersion: "0.3.1" }).visible, true);
});

test("Beta installs automatically graduate back to Stable on stable upgrade and never downgrade SQLite state when switching channels", async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), "opencraft-beta-graduation-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const zipPayload = Buffer.from("zip-archive-bytes");
  const zipSha = createHash("sha256").update(zipPayload).digest("hex");
  let stableVersion = "0.3.0";
  let betaVersion = "0.3.0";

  const server = createServer((req, res) => {
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const chan = pathname === "/channels/stable.json" ? "stable" : pathname === "/channels/beta.json" ? "beta" : null;
    if (chan) {
      const ver = chan === "stable" ? stableVersion : betaVersion;
      const doc: ReleaseChannelDocument = {
        schemaVersion: 1,
        channel: chan,
        tag: `v${ver}`,
        version: ver,
        commit: "f".repeat(40),
        publishedAt: "2026-11-30T16:00:00Z",
        androidVersionCode: deriveAndroidVersionCode(ver),
        rolloutPercent: 100,
        revokedVersions: [],
        notes: `Notes for ${ver}`,
        platforms: {
          darwinUniversalZip: {
            name: `OpenCraft-${ver}-mac-universal.zip`,
            url: `${origin}/releases/v${ver}/OpenCraft-${ver}-mac-universal.zip`,
            sha256: zipSha,
            size: zipPayload.byteLength,
          },
          darwinUniversalDmg: {
            name: `OpenCraft-${ver}-universal.dmg`,
            url: `${origin}/releases/v${ver}/OpenCraft-${ver}-universal.dmg`,
            sha256: zipSha,
            size: zipPayload.byteLength,
          },
        },
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(doc));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Case A: User installed `0.3.0-beta.4` DMG without touching channel settings.
  // They default to `beta`, see `0.3.0` on `beta.json`, and once upgraded to `0.3.0`
  // their channel automatically graduates back to `stable` (not permanently stuck on `beta`).
  const gradDir = join(tempRoot, "auto-graduate");
  const onBetaBuild = new DesktopUpdateCoordinator({
    platform: "darwin",
    currentVersion: "0.3.0-beta.4",
    updatesDirectory: gradDir,
    mode: "in-place",
    disabledReason: null,
    releasesOrigin: origin,
    allowHttpLoopback: true,
    scheduleChecks: false,
    openExternalUrl: async () => {},
    applyStagedInstall: async () => "installed",
  });
  await onBetaBuild.initialize();
  assert.equal(onBetaBuild.getState().channel, "beta");
  const sawCatchUp = await onBetaBuild.checkForUpdates({ manual: true });
  assert.equal(sawCatchUp.available?.version, "0.3.0");
  await onBetaBuild.invoke({ type: "dismiss", version: "0.3.0" });
  onBetaBuild.close();

  const afterStableUpgrade = new DesktopUpdateCoordinator({
    platform: "darwin",
    currentVersion: "0.3.0",
    updatesDirectory: gradDir,
    mode: "in-place",
    disabledReason: null,
    releasesOrigin: origin,
    allowHttpLoopback: true,
    scheduleChecks: false,
    openExternalUrl: async () => {},
    applyStagedInstall: async () => "installed",
  });
  await afterStableUpgrade.initialize();
  afterStableUpgrade.close();
  assert.equal(afterStableUpgrade.getState().channel, "stable");

  // Case B: User on `0.3.1-beta.1` manually switches channel to `stable` while Stable is at `0.3.0`.
  // Strictly NO downgrade is offered (`available: null`, `aheadOfChannelVersion: "0.3.0"`),
  // and once `stable.json` ships `0.3.1`, the user upgrades forward onto Stable!
  const noDowngradeDir = join(tempRoot, "no-downgrade");
  betaVersion = "0.3.1-beta.2";
  stableVersion = "0.3.0";
  const betaUser = new DesktopUpdateCoordinator({
    platform: "darwin",
    currentVersion: "0.3.1-beta.1",
    updatesDirectory: noDowngradeDir,
    mode: "in-place",
    disabledReason: null,
    releasesOrigin: origin,
    allowHttpLoopback: true,
    scheduleChecks: false,
    openExternalUrl: async () => {},
    applyStagedInstall: async () => "installed",
  });
  await betaUser.initialize();
  t.after(() => betaUser.close());
  const switchedToStable = await betaUser.invoke({ type: "set-channel", channel: "stable" });
  assert.equal(switchedToStable.channel, "stable");
  assert.equal(switchedToStable.phase, "idle");
  assert.equal(switchedToStable.available, null);
  assert.equal(switchedToStable.aheadOfChannelVersion, "0.3.0");

  stableVersion = "0.3.1";
  const caughtUpStable = await betaUser.checkForUpdates({ manual: true });
  assert.equal(caughtUpStable.phase, "available");
  assert.equal(caughtUpStable.available?.version, "0.3.1");
  assert.equal(caughtUpStable.aheadOfChannelVersion, null);
});

test("OpenCraftDaemonClientManager retires a running daemon from a previous binary fingerprint before adopting", async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), "opencraft-daemon-fp-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));

  const socketPath = join(tempRoot, "daemon.sock");
  const tokenPath = join(tempRoot, "daemon.token");
  const authToken = "t".repeat(48);
  await writeFile(tokenPath, `${authToken}\n`, { mode: 0o600 });

  const oldBundlePath = join(tempRoot, "old-daemon.cjs");
  const newBundlePath = join(tempRoot, "new-daemon.cjs");
  await writeFile(oldBundlePath, "// v0.3.0 daemon bundle\n");
  await writeFile(newBundlePath, "// v0.3.1 daemon bundle\n");
  const oldFp = createHash("sha256").update("// v0.3.0 daemon bundle\n").digest("hex");
  const newFp = createHash("sha256").update("// v0.3.1 daemon bundle\n").digest("hex");

  let activeFp = oldFp;
  let shutdownRequestedCount = 0;

  const mockDaemon = createNetServer((socket) => {
    const channel = new DaemonJsonLineChannel(socket);
    channel.subscribeMessage((msg) => {
      const parsed = msg as DaemonClientMessage;
      if (parsed.type === "daemon/hello") {
        channel.send({
          type: "daemon/ready",
          protocolVersion: OPENCRAFT_DAEMON_PROTOCOL_VERSION,
          buildId: OPENCRAFT_DAEMON_BUILD_ID,
          daemonFingerprint: activeFp,
          pid: process.pid,
          endpoint: socketPath,
        });
      } else if (parsed.type === "daemon/shutdown") {
        shutdownRequestedCount += 1;
        // Simulate old daemon retiring and new daemon coming up on the endpoint.
        activeFp = newFp;
        channel.send({ type: "daemon/shutting-down" });
        socket.end();
      }
    });
  });

  await new Promise<void>((r) => mockDaemon.listen(socketPath, () => r()));
  t.after(() => new Promise<void>((r) => mockDaemon.close(() => r())));

  const manager = await OpenCraftDaemonClientManager.open({
    endpoint: socketPath,
    tokenPath,
    runtimeDirectory: tempRoot,
    daemonEntry: newBundlePath,
    dshExecutable: process.execPath,
    dataDirectory: tempRoot,
    codexExecutable: process.execPath,
    codexDataDirectory: tempRoot,
    nativeCodexHomeDirectory: tempRoot,
    executable: process.execPath,
  });

  await manager.ensureStarted();
  assert.equal(shutdownRequestedCount, 1);
});

test("releases portal archive index orders versions newest-first, escapes seed JSON safely, and resolves HTTP byte ranges", () => {
  assert.deepEqual(parseHttpByteRange(null, 1000), { kind: "full" });
  assert.deepEqual(parseHttpByteRange("bytes=0-99", 1000), { kind: "partial", offset: 0, length: 100 });
  assert.deepEqual(parseHttpByteRange("bytes=900-", 1000), { kind: "partial", offset: 900, length: 100 });
  assert.deepEqual(parseHttpByteRange("bytes=-10", 1000), { kind: "partial", offset: 990, length: 10 });
  assert.deepEqual(parseHttpByteRange("bytes=1000-1010", 1000), { kind: "unsatisfiable" });
  assert.deepEqual(parseHttpByteRange("bytes=500-200", 1000), { kind: "unsatisfiable" });

  let archive = createEmptyReleaseArchiveIndex("2026-11-30T00:00:00.000Z");
  archive = upsertReleaseArchiveIndex({
    existing: archive,
    entry: {
      tag: "v0.2.0",
      version: "0.2.0",
      channel: "stable",
      commit: "1".repeat(40),
      publishedAt: "2026-11-23T04:44:41.000Z",
      androidVersionCode: 20099,
      revoked: false,
      notes: "Initial </script> & safe notes",
      manifestUrl: "https://releases.opencraft.app/releases/v0.2.0/release-manifest.json",
      platforms: {},
    },
    latestStableVersion: "0.2.0",
    latestBetaVersion: "0.2.0",
    revokedVersions: new Set(),
    updatedAt: "2026-11-30T01:00:00.000Z",
  });
  archive = upsertReleaseArchiveIndex({
    existing: archive,
    entry: {
      tag: "v0.3.0-beta.4",
      version: "0.3.0-beta.4",
      channel: "beta",
      commit: "2".repeat(40),
      publishedAt: "2026-11-30T02:00:00.000Z",
      androidVersionCode: 30004,
      revoked: false,
      notes: "Beta 4",
      manifestUrl: "https://releases.opencraft.app/releases/v0.3.0-beta.4/release-manifest.json",
      platforms: {},
    },
    latestStableVersion: "0.2.0",
    latestBetaVersion: "0.3.0-beta.4",
    revokedVersions: new Set(),
    updatedAt: "2026-11-30T02:00:00.000Z",
  });

  const parsed = parseReleaseArchiveIndex(archive);
  assert.deepEqual(
    parsed.releases.map((r) => r.tag),
    ["v0.3.0-beta.4", "v0.2.0"],
  );
  assert.equal(parsed.latestStableVersion, "0.2.0");
  assert.equal(parsed.latestBetaVersion, "0.3.0-beta.4");

  const html = renderReleasesPortalHtml(parsed);
  assert.ok(html.includes("OpenCraft Releases"));
  assert.ok(!html.includes("Initial </script>"), "Embedded script seed must escape </script> sequences");
  assert.ok(html.includes("Initial \\u003c/script\\u003e"));
});
