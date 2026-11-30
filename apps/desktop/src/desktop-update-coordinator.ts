import { execFile, spawn } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { constants as fsConstants, createReadStream, createWriteStream } from "node:fs";
import { access, chmod, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_RELEASES_ORIGIN,
  buildReleaseChannelUrl,
  compareReleaseVersions,
  defaultChannelForVersion,
  evaluateReleaseAvailability,
  isReleaseChannelName,
  parseReleaseChannelDocument,
  parseReleasePlatformArtifact,
  parseReleaseVersion,
  trimTrailingSlashes,
  type ClientUpdateAvailableRelease,
  type ClientUpdateDisabledReason,
  type ClientUpdateErrorCode,
  type ClientUpdateMode,
  type ClientUpdatePhase,
  type ClientUpdateProgress,
  type ClientUpdateState,
  type DesktopUpdateAction,
  type ReleaseChannelDocument,
  type ReleaseChannelName,
  type ReleasePlatformArtifact,
} from "@opencraft/app-host-protocol/client-updates";

const execFileAsync = promisify(execFile);

const INITIAL_CHECK_DELAY_MS = 30_000;
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const PERIODIC_JITTER_MS = 15 * 60 * 1_000;
const RESUME_STALE_THRESHOLD_MS = 60 * 60 * 1_000;
const PROGRESS_EMIT_THROTTLE_MS = 120;

interface PersistedStagedRelease {
  readonly version: string;
  readonly tag: string;
  readonly publishedAt: string;
  readonly notes: string;
  readonly filePath: string;
  readonly artifact: ReleasePlatformArtifact;
  readonly browserArtifact: ReleasePlatformArtifact;
}

interface PersistedDesktopUpdateData {
  readonly schemaVersion: 1;
  /** Non-null ONLY when the user explicitly chose a channel in Settings; `null` follows `defaultChannelForVersion(currentVersion)` so beta installs automatically graduate back to `stable` upon upgrading to a stable release. */
  readonly explicitChannel?: ReleaseChannelName | null;
  readonly rolloutBucket: number;
  readonly dismissedVersion: string | null;
  readonly attemptedInstallVersion: string | null;
  readonly staged: PersistedStagedRelease | null;
}

export interface DesktopUpdateDetectionInput {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly isPreviewProduct: boolean;
  readonly devWorktreeLabel: string | null;
  readonly execPath: string;
  readonly appImagePath?: string;
  readonly feedOriginOverride?: string;
  readonly verifyMacCodeSignature?: (appBundlePath: string) => Promise<boolean>;
  readonly checkWritable?: (targetPath: string) => Promise<boolean>;
  readonly checkFileExists?: (targetPath: string) => Promise<boolean>;
}

export interface DesktopUpdateCoordinatorOptions {
  readonly platform: "darwin" | "win32" | "linux";
  readonly currentVersion: string;
  readonly updatesDirectory: string;
  readonly mode: ClientUpdateMode;
  readonly disabledReason: ClientUpdateDisabledReason | null;
  readonly releasesOrigin?: string;
  readonly allowHttpLoopback?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly openExternalUrl: (url: string) => Promise<void>;
  readonly applyStagedInstall: (staged: PersistedStagedRelease) => Promise<"installed" | "cancelled">;
  readonly onChange?: (state: ClientUpdateState) => void;
  readonly scheduleChecks?: boolean;
}

async function defaultCheckWritable(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function defaultCheckFileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveMacAppBundlePath(execPath: string): string | null {
  const normalized = execPath.replace(/\\/gu, "/");
  const marker = ".app/Contents/MacOS/";
  const idx = normalized.indexOf(marker);
  if (idx < 0) return null;
  return normalized.slice(0, idx + 4);
}

export async function defaultVerifyMacDeveloperId(appBundlePath: string): Promise<boolean> {
  try {
    const { stderr, stdout } = await execFileAsync("codesign", ["-dv", "--verbose=2", appBundlePath], {
      timeout: 8_000,
    });
    const combined = `${stdout}\n${stderr}`;
    const teamMatch = /^TeamIdentifier=([A-Z0-9]{10})$/mu.exec(combined);
    return Boolean(teamMatch);
  } catch {
    return false;
  }
}

export async function detectDesktopUpdateMode(input: DesktopUpdateDetectionInput): Promise<{
  readonly mode: ClientUpdateMode;
  readonly disabledReason: ClientUpdateDisabledReason | null;
}> {
  const checkWritable = input.checkWritable ?? defaultCheckWritable;
  const checkFileExists = input.checkFileExists ?? defaultCheckFileExists;
  const verifyMacCodeSignature = input.verifyMacCodeSignature ?? defaultVerifyMacDeveloperId;

  if (input.feedOriginOverride) {
    // Allow explicit local harness testing when OPENCRAFT_UPDATE_FEED_ORIGIN is supplied.
    if (!input.isPackaged) {
      return { mode: "manual-download", disabledReason: null };
    }
  } else {
    if (!input.isPackaged || input.devWorktreeLabel) {
      return { mode: "disabled", disabledReason: "development" };
    }
    if (input.isPreviewProduct) {
      return { mode: "disabled", disabledReason: "unsigned-preview" };
    }
  }

  if (input.platform === "darwin") {
    const bundlePath = resolveMacAppBundlePath(input.execPath);
    if (!bundlePath) {
      return { mode: "manual-download", disabledReason: "unwritable-install" };
    }
    if (bundlePath.startsWith("/Volumes/") || bundlePath.includes("/AppTranslocation/")) {
      return { mode: "manual-download", disabledReason: "read-only-volume" };
    }
    const parentWritable = await checkWritable(dirname(bundlePath));
    const appWritable = await checkWritable(bundlePath);
    if (!parentWritable || !appWritable) {
      return { mode: "manual-download", disabledReason: "unwritable-install" };
    }
    const developerIdSigned = await verifyMacCodeSignature(bundlePath);
    if (!developerIdSigned) {
      return { mode: "manual-download", disabledReason: "unsigned-preview" };
    }
    return { mode: "in-place", disabledReason: null };
  }

  if (input.platform === "win32") {
    const installDir = dirname(input.execPath);
    const hasNsisUninstaller = await checkFileExists(join(installDir, "Uninstall OpenCraft.exe"));
    return hasNsisUninstaller
      ? { mode: "in-place", disabledReason: null }
      : { mode: "manual-download", disabledReason: null };
  }

  if (input.platform === "linux") {
    const appImage = input.appImagePath?.trim();
    if (!appImage) {
      return { mode: "manual-download", disabledReason: "unwritable-install" };
    }
    const [fileWritable, dirWritable] = await Promise.all([checkWritable(appImage), checkWritable(dirname(appImage))]);
    return fileWritable && dirWritable
      ? { mode: "in-place", disabledReason: null }
      : { mode: "manual-download", disabledReason: "unwritable-install" };
  }

  return { mode: "disabled", disabledReason: "development" };
}

export function selectDesktopPlatformArtifacts(
  platform: "darwin" | "win32" | "linux",
  doc: ReleaseChannelDocument,
  mode: ClientUpdateMode,
): {
  readonly downloadArtifact: ReleasePlatformArtifact | null;
  readonly browserArtifact: ReleasePlatformArtifact;
} | null {
  if (platform === "darwin") {
    const browserArtifact = doc.platforms.darwinUniversalDmg ?? doc.platforms.darwinUniversalZip;
    if (!browserArtifact) return null;
    const downloadArtifact = mode === "in-place" ? (doc.platforms.darwinUniversalZip ?? null) : null;
    return { downloadArtifact, browserArtifact };
  }
  if (platform === "win32") {
    const browserArtifact = doc.platforms.win32X64Setup ?? doc.platforms.win32X64Zip;
    if (!browserArtifact) return null;
    const downloadArtifact = mode === "in-place" ? (doc.platforms.win32X64Setup ?? null) : null;
    return { downloadArtifact, browserArtifact };
  }
  const browserArtifact = doc.platforms.linuxX64AppImage;
  if (!browserArtifact) return null;
  const downloadArtifact = mode === "in-place" ? browserArtifact : null;
  return { downloadArtifact, browserArtifact };
}

async function computeLocalFileSha256(filePath: string): Promise<{ sha256: string; size: number } | null> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) return null;
    const hash = createHash("sha256");
    await new Promise<void>((resolvePromise, reject) => {
      const stream = createReadStream(filePath);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolvePromise());
    });
    return { sha256: hash.digest("hex"), size: fileStat.size };
  } catch {
    return null;
  }
}

export class DesktopUpdateCoordinator {
  private readonly stateFilePath: string;
  private readonly downloadsDir: string;
  private readonly releasesOrigin: string;
  private readonly fetchImpl: typeof fetch;
  private readonly allowHttpLoopback: boolean;

  private explicitChannel: ReleaseChannelName | null = null;
  private rolloutBucket = randomInt(0, 100);
  private dismissedVersion: string | null = null;
  private attemptedInstallVersion: string | null = null;
  private lastInstallFailedVersion: string | null = null;
  private aheadOfChannelVersion: string | null = null;
  private staged: PersistedStagedRelease | null = null;

  private phase: ClientUpdatePhase = "idle";
  private checkedAt: string | null = null;
  private checkedAtEpochMs = 0;
  private available: ClientUpdateAvailableRelease | null = null;
  private progress: ClientUpdateProgress | null = null;
  private errorCode: ClientUpdateErrorCode | null = null;
  private errorMessage: string | null = null;

  private checkPromise: Promise<ClientUpdateState> | null = null;
  private downloadAbort: AbortController | null = null;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(private readonly options: DesktopUpdateCoordinatorOptions) {
    this.stateFilePath = join(options.updatesDirectory, "update-state.json");
    this.downloadsDir = join(options.updatesDirectory, "downloads");
    this.releasesOrigin = trimTrailingSlashes(options.releasesOrigin ?? DEFAULT_RELEASES_ORIGIN);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.allowHttpLoopback = Boolean(options.allowHttpLoopback);
  }

  private effectiveChannel(): ReleaseChannelName {
    return this.explicitChannel ?? defaultChannelForVersion(this.options.currentVersion);
  }

  getState(): ClientUpdateState {
    return {
      platform: this.options.platform,
      mode: this.options.mode,
      disabledReason: this.options.disabledReason,
      currentVersion: this.options.currentVersion,
      channel: this.effectiveChannel(),
      phase: this.phase,
      checkedAt: this.checkedAt,
      available: this.available,
      progress: this.progress,
      stagedVersion: this.staged?.version ?? null,
      aheadOfChannelVersion: this.aheadOfChannelVersion,
      lastInstallFailedVersion: this.lastInstallFailedVersion,
      dismissedVersion: this.dismissedVersion,
      errorCode: this.errorCode,
      errorMessage: this.errorMessage,
    };
  }

  async initialize(): Promise<void> {
    await mkdir(this.downloadsDir, { recursive: true });
    await this.loadPersistedState();

    if (this.options.mode !== "disabled" && this.options.scheduleChecks !== false) {
      this.initialTimer = setTimeout(() => {
        this.initialTimer = null;
        if (!this.closed) void this.checkForUpdates({ manual: false });
      }, INITIAL_CHECK_DELAY_MS);
      this.initialTimer.unref?.();
      this.scheduleNextPeriodicCheck();
    }
    this.emit();
  }

  close(): void {
    this.closed = true;
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer);
      this.periodicTimer = null;
    }
    this.downloadAbort?.abort();
    this.downloadAbort = null;
  }

  notifySystemResume(): void {
    if (this.closed || this.options.mode === "disabled") return;
    if (Date.now() - this.checkedAtEpochMs >= RESUME_STALE_THRESHOLD_MS) {
      void this.checkForUpdates({ manual: false });
    }
  }

  async invoke(action: DesktopUpdateAction): Promise<ClientUpdateState> {
    switch (action.type) {
      case "check":
        return await this.checkForUpdates({ manual: Boolean(action.manual) });
      case "download":
        return await this.downloadUpdate();
      case "cancel-download":
        this.cancelDownload();
        return this.getState();
      case "install":
        return await this.installUpdate();
      case "open-browser-download":
        await this.openBrowserDownload();
        return this.getState();
      case "dismiss":
        this.dismissedVersion = action.version && parseReleaseVersion(action.version) ? action.version : null;
        await this.persistState();
        this.emit();
        return this.getState();
      case "set-channel":
        if (!isReleaseChannelName(action.channel)) {
          throw new Error("Invalid release channel");
        }
        if (this.effectiveChannel() !== action.channel || this.explicitChannel !== action.channel) {
          const defaultChan = defaultChannelForVersion(this.options.currentVersion);
          this.explicitChannel =
            action.channel === defaultChan && !this.options.currentVersion.includes("-beta.") ? null : action.channel;
          this.downloadAbort?.abort();
          this.downloadAbort = null;
          this.available = null;
          this.aheadOfChannelVersion = null;
          this.progress = null;
          this.errorCode = null;
          this.errorMessage = null;
          if (this.staged && action.channel === "stable" && this.staged.version.includes("-beta.")) {
            await this.clearStagedFiles();
            this.staged = null;
          }
          this.phase = this.staged ? "ready" : "idle";
          await this.persistState();
          this.emit();
          if (this.options.mode !== "disabled") {
            return await this.checkForUpdates({ manual: true });
          }
        }
        return this.getState();
    }
  }

  async checkForUpdates({ manual }: { readonly manual: boolean }): Promise<ClientUpdateState> {
    if (this.options.mode === "disabled" && !manual) {
      return this.getState();
    }
    if (this.phase === "downloading" || this.phase === "verifying" || this.phase === "installing") {
      return this.getState();
    }
    if (this.checkPromise) return await this.checkPromise;

    const run = (async (): Promise<ClientUpdateState> => {
      const previousAvailable = this.available;
      const hadReady = this.staged !== null;
      if (!hadReady) {
        this.phase = "checking";
      }
      this.errorCode = null;
      this.errorMessage = null;
      this.emit();

      try {
        const baseChannelUrl = buildReleaseChannelUrl(this.effectiveChannel(), this.releasesOrigin);
        const url = manual ? `${baseChannelUrl}?_=${Date.now()}` : baseChannelUrl;
        const response = await this.fetchImpl(url, {
          headers: { accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        });
        this.checkedAt = new Date().toISOString();
        this.checkedAtEpochMs = Date.now();

        if (response.status === 404) {
          // Channel not published yet on R2 — treat cleanly as up-to-date.
          this.aheadOfChannelVersion = null;
          if (!hadReady) {
            this.available = null;
            this.phase = "idle";
          }
          this.emit();
          return this.getState();
        }
        if (!response.ok) {
          throw Object.assign(new Error(`Update feed returned HTTP ${response.status}`), {
            updateErrorCode: "network" as const,
          });
        }

        let document: ReleaseChannelDocument;
        try {
          document = parseReleaseChannelDocument(await response.json(), {
            allowHttpLoopback: this.allowHttpLoopback,
          });
        } catch (err) {
          throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
            updateErrorCode: "invalid-manifest" as const,
          });
        }

        // Immediately purge any staged update whose version was revoked!
        if (this.staged && document.revokedVersions.includes(this.staged.version)) {
          await this.clearStagedFiles();
          this.staged = null;
          await this.persistState();
        }

        const evaluation = evaluateReleaseAvailability({
          document,
          currentVersion: this.options.currentVersion,
          manualCheck: manual,
          rolloutBucket: this.rolloutBucket,
        });

        this.aheadOfChannelVersion = evaluation.aheadOfChannel ? document.version : null;

        if (!evaluation.updateAvailable) {
          this.available = this.staged
            ? {
                version: this.staged.version,
                tag: this.staged.tag,
                publishedAt: this.staged.publishedAt,
                notes: this.staged.notes,
                downloadArtifact: this.staged.artifact,
                browserArtifact: this.staged.browserArtifact,
              }
            : null;
          this.phase = this.staged ? "ready" : "idle";
          this.emit();
          return this.getState();
        }

        const selected = selectDesktopPlatformArtifacts(this.options.platform, document, this.options.mode);
        if (!selected) {
          this.available = null;
          this.phase = this.staged ? "ready" : "idle";
          this.emit();
          return this.getState();
        }

        this.available = {
          version: document.version,
          tag: document.tag,
          publishedAt: document.publishedAt,
          notes: document.notes,
          downloadArtifact: selected.downloadArtifact,
          browserArtifact: selected.browserArtifact,
        };

        if (this.staged && this.staged.version === document.version) {
          this.phase = "ready";
        } else {
          this.phase = "available";
        }
        this.emit();
        return this.getState();
      } catch (err) {
        const code: ClientUpdateErrorCode =
          (err as { updateErrorCode?: ClientUpdateErrorCode })?.updateErrorCode ?? "network";
        this.available = previousAvailable;
        if (this.staged) {
          this.phase = "ready";
        } else if (manual) {
          this.phase = "error";
          this.errorCode = code;
          this.errorMessage = err instanceof Error ? err.message : String(err);
        } else {
          // Silent background check failures must not surface noisy errors.
          this.phase = previousAvailable ? "available" : "idle";
        }
        this.emit();
        return this.getState();
      } finally {
        this.checkPromise = null;
      }
    })();

    this.checkPromise = run;
    return await run;
  }

  async downloadUpdate(): Promise<ClientUpdateState> {
    if (this.phase === "downloading" || this.phase === "verifying" || this.phase === "installing") {
      return this.getState();
    }
    if (!this.available) {
      return this.getState();
    }
    const artifact = this.available.downloadArtifact;
    if (!artifact || this.options.mode !== "in-place") {
      await this.openBrowserDownload();
      return this.getState();
    }
    if (this.staged && this.staged.version === this.available.version) {
      const existingDigest = await computeLocalFileSha256(this.staged.filePath);
      if (existingDigest && existingDigest.sha256 === artifact.sha256 && existingDigest.size === artifact.size) {
        this.phase = "ready";
        this.emit();
        return this.getState();
      }
    }

    const targetCandidate = this.available;
    const controller = new AbortController();
    this.downloadAbort = controller;
    this.phase = "downloading";
    this.errorCode = null;
    this.errorMessage = null;
    this.progress = { bytesDownloaded: 0, totalBytes: artifact.size };
    this.emit();

    const safeFileName = basename(artifact.name);
    const partPath = join(this.downloadsDir, `${safeFileName}.part`);
    const finalPath = join(this.downloadsDir, safeFileName);

    try {
      await mkdir(this.downloadsDir, { recursive: true });
      await rm(partPath, { force: true });

      const response = await this.fetchImpl(artifact.url, {
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw Object.assign(new Error(`Download failed (HTTP ${response.status})`), {
          updateErrorCode: "download-failed" as const,
        });
      }

      const hash = createHash("sha256");
      const out = createWriteStream(partPath, { mode: 0o600 });
      let bytesDownloaded = 0;
      let lastProgressEmit = 0;

      try {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            bytesDownloaded += value.byteLength;
            if (bytesDownloaded > artifact.size) {
              throw Object.assign(new Error("Downloaded payload exceeded declared artifact size"), {
                updateErrorCode: "checksum-mismatch" as const,
              });
            }
            hash.update(value);
            if (!out.write(value)) {
              await new Promise<void>((resolveDrain, rejectDrain) => {
                out.once("drain", resolveDrain);
                out.once("error", rejectDrain);
              });
            }
            const now = Date.now();
            if (now - lastProgressEmit >= PROGRESS_EMIT_THROTTLE_MS) {
              lastProgressEmit = now;
              this.progress = { bytesDownloaded, totalBytes: artifact.size };
              this.emit();
            }
          }
        }
        await new Promise<void>((resolveFinish, rejectFinish) => {
          out.end(() => resolveFinish());
          out.once("error", rejectFinish);
        });
      } catch (streamErr) {
        out.destroy();
        throw streamErr;
      }

      this.phase = "verifying";
      this.progress = { bytesDownloaded, totalBytes: artifact.size };
      this.emit();

      const actualSha256 = hash.digest("hex");
      if (bytesDownloaded !== artifact.size || actualSha256 !== artifact.sha256) {
        await rm(partPath, { force: true });
        throw Object.assign(new Error("Downloaded installer failed SHA-256 verification"), {
          updateErrorCode: "checksum-mismatch" as const,
        });
      }

      await this.clearStagedFiles(safeFileName);
      await rename(partPath, finalPath);

      this.staged = {
        version: targetCandidate.version,
        tag: targetCandidate.tag,
        publishedAt: targetCandidate.publishedAt,
        notes: targetCandidate.notes,
        filePath: finalPath,
        artifact,
        browserArtifact: targetCandidate.browserArtifact,
      };
      this.progress = null;
      this.phase = "ready";
      await this.persistState();
      this.emit();
      return this.getState();
    } catch (err) {
      await rm(partPath, { force: true }).catch(() => undefined);
      this.progress = null;
      if (controller.signal.aborted) {
        this.phase = this.available ? "available" : "idle";
        this.errorCode = null;
        this.errorMessage = null;
      } else {
        this.phase = "error";
        this.errorCode = (err as { updateErrorCode?: ClientUpdateErrorCode })?.updateErrorCode ?? "download-failed";
        this.errorMessage = err instanceof Error ? err.message : String(err);
      }
      this.emit();
      return this.getState();
    } finally {
      if (this.downloadAbort === controller) {
        this.downloadAbort = null;
      }
    }
  }

  cancelDownload(): void {
    this.downloadAbort?.abort();
    this.downloadAbort = null;
  }

  async openBrowserDownload(): Promise<void> {
    const targetUrl = this.available?.browserArtifact.url ?? this.staged?.browserArtifact.url;
    if (!targetUrl) return;
    await this.options.openExternalUrl(targetUrl);
  }

  async installUpdate(): Promise<ClientUpdateState> {
    if (!this.staged || this.phase === "installing") {
      return this.getState();
    }
    const digest = await computeLocalFileSha256(this.staged.filePath);
    if (!digest || digest.sha256 !== this.staged.artifact.sha256 || digest.size !== this.staged.artifact.size) {
      await this.clearStagedFiles();
      this.staged = null;
      await this.persistState();
      this.phase = "error";
      this.errorCode = "checksum-mismatch";
      this.errorMessage = "Staged installer is missing or modified; please download the update again.";
      this.emit();
      return this.getState();
    }

    const candidateStaged = this.staged;
    this.phase = "installing";
    this.errorCode = null;
    this.errorMessage = null;
    this.attemptedInstallVersion = candidateStaged.version;
    await this.persistState();
    this.emit();

    try {
      const outcome = await this.options.applyStagedInstall(candidateStaged);
      if (outcome === "cancelled") {
        this.attemptedInstallVersion = null;
        this.phase = "ready";
        await this.persistState();
        this.emit();
      }
      return this.getState();
    } catch (err) {
      this.attemptedInstallVersion = null;
      this.lastInstallFailedVersion = candidateStaged.version;
      this.phase = "error";
      this.errorCode = "install-failed";
      this.errorMessage = err instanceof Error ? err.message : String(err);
      await this.persistState();
      this.emit();
      return this.getState();
    }
  }

  private scheduleNextPeriodicCheck(): void {
    if (this.closed) return;
    const jitter = randomInt(-PERIODIC_JITTER_MS, PERIODIC_JITTER_MS + 1);
    const delayMs = Math.max(60_000, PERIODIC_CHECK_INTERVAL_MS + jitter);
    this.periodicTimer = setTimeout(() => {
      this.periodicTimer = null;
      if (this.closed) return;
      void this.checkForUpdates({ manual: false }).finally(() => {
        this.scheduleNextPeriodicCheck();
      });
    }, delayMs);
    this.periodicTimer.unref?.();
  }

  private async loadPersistedState(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.stateFilePath, "utf8")) as Partial<PersistedDesktopUpdateData>;
      if (typeof raw.rolloutBucket === "number" && Number.isSafeInteger(raw.rolloutBucket)) {
        this.rolloutBucket = Math.max(0, Math.min(99, raw.rolloutBucket));
      }
      if (isReleaseChannelName(raw.explicitChannel)) {
        // If user previously opted out of beta (`explicitChannel === "stable"`) and has now
        // caught up to a stable release, clear the override cleanly.
        this.explicitChannel =
          raw.explicitChannel === "stable" && !this.options.currentVersion.includes("-beta.")
            ? null
            : raw.explicitChannel;
      }
      if (typeof raw.dismissedVersion === "string" && parseReleaseVersion(raw.dismissedVersion)) {
        if (compareReleaseVersions(raw.dismissedVersion, this.options.currentVersion) > 0) {
          this.dismissedVersion = raw.dismissedVersion;
        }
      }

      const attempted =
        typeof raw.attemptedInstallVersion === "string" && parseReleaseVersion(raw.attemptedInstallVersion)
          ? raw.attemptedInstallVersion
          : null;

      if (attempted !== null) {
        if (compareReleaseVersions(this.options.currentVersion, attempted) >= 0) {
          // Upgrade succeeded — purge cached installer artifacts.
          await this.clearStagedFiles();
          this.staged = null;
          this.attemptedInstallVersion = null;
          await this.persistState();
          return;
        }
        // Previous install attempt did not replace the running binary.
        this.lastInstallFailedVersion = attempted;
        this.attemptedInstallVersion = null;
      }

      if (raw.staged && typeof raw.staged === "object") {
        const stagedVersion = raw.staged.version;
        if (
          typeof stagedVersion === "string" &&
          parseReleaseVersion(stagedVersion) &&
          compareReleaseVersions(stagedVersion, this.options.currentVersion) > 0 &&
          typeof raw.staged.filePath === "string"
        ) {
          const artifact = parseReleasePlatformArtifact(raw.staged.artifact, {
            allowHttpLoopback: this.allowHttpLoopback,
          });
          const browserArtifact = parseReleasePlatformArtifact(raw.staged.browserArtifact, {
            allowHttpLoopback: this.allowHttpLoopback,
          });
          const digest = await computeLocalFileSha256(raw.staged.filePath);
          if (digest && digest.sha256 === artifact.sha256 && digest.size === artifact.size) {
            this.staged = {
              version: stagedVersion,
              tag: typeof raw.staged.tag === "string" ? raw.staged.tag : `v${stagedVersion}`,
              publishedAt:
                typeof raw.staged.publishedAt === "string" ? raw.staged.publishedAt : new Date().toISOString(),
              notes: typeof raw.staged.notes === "string" ? raw.staged.notes : "",
              filePath: raw.staged.filePath,
              artifact,
              browserArtifact,
            };
            this.available = {
              version: this.staged.version,
              tag: this.staged.tag,
              publishedAt: this.staged.publishedAt,
              notes: this.staged.notes,
              downloadArtifact: artifact,
              browserArtifact,
            };
            this.phase = this.options.mode === "in-place" ? "ready" : "available";
          } else {
            await this.clearStagedFiles();
          }
        } else {
          await this.clearStagedFiles();
        }
      }
      await this.persistState();
    } catch {
      await this.persistState();
    }
  }

  private persistState(): Promise<void> {
    const snapshot: PersistedDesktopUpdateData = {
      schemaVersion: 1,
      explicitChannel: this.explicitChannel,
      rolloutBucket: this.rolloutBucket,
      dismissedVersion: this.dismissedVersion,
      attemptedInstallVersion: this.attemptedInstallVersion,
      staged: this.staged,
    };
    const next = this.persistChain.then(async () => {
      try {
        await mkdir(this.options.updatesDirectory, { recursive: true });
        const tempPath = `${this.stateFilePath}.${process.pid}.tmp`;
        await writeFile(tempPath, JSON.stringify(snapshot, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
        await rename(tempPath, this.stateFilePath);
      } catch {
        // Non-fatal persistence error; in-memory projection remains valid.
      }
    });
    this.persistChain = next;
    return next;
  }

  private async clearStagedFiles(keepFileName?: string): Promise<void> {
    try {
      const entries = await readdir(this.downloadsDir);
      await Promise.all(
        entries
          .filter((entry) => entry !== keepFileName && entry !== `${keepFileName}.part`)
          .map((entry) => rm(join(this.downloadsDir, entry), { recursive: true, force: true })),
      );
    } catch {
      // Ignore missing downloads directory.
    }
  }

  private emit(): void {
    this.options.onChange?.(this.getState());
  }
}

/**
 * Serves a local verified `.zip` archive over an ephemeral `127.0.0.1` HTTP server
 * to Electron's native `Squirrel.Mac` (`autoUpdater`), waiting until `ShipIt` has
 * unpacked and verified the Developer ID signature before invoking `quitAndInstall()`.
 */
export async function stageMacSquirrelLoopbackUpdate(input: {
  readonly autoUpdater: Electron.AutoUpdater;
  readonly staged: PersistedStagedRelease;
}): Promise<void> {
  const { autoUpdater, staged } = input;
  const archiveName = encodeURIComponent(basename(staged.filePath));
  let server: Server | null = null;

  try {
    const feedOrigin = await new Promise<string>((resolveOrigin, rejectOrigin) => {
      server = createServer((req, res) => {
        if (req.url === "/feed.json") {
          const address = server?.address() as AddressInfo | null;
          const port = address?.port ?? 0;
          const body = JSON.stringify({
            url: `http://127.0.0.1:${port}/${archiveName}`,
            name: staged.tag,
            notes: staged.notes,
            pub_date: staged.publishedAt,
          });
          res.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "content-length": Buffer.byteLength(body),
          });
          res.end(body);
          return;
        }
        if (req.url === `/${archiveName}`) {
          res.writeHead(200, {
            "content-type": "application/zip",
            "content-length": staged.artifact.size,
          });
          createReadStream(staged.filePath).pipe(res);
          return;
        }
        res.writeHead(404);
        res.end();
      });
      server.once("error", rejectOrigin);
      server.listen(0, "127.0.0.1", () => {
        const address = server!.address() as AddressInfo;
        resolveOrigin(`http://127.0.0.1:${address.port}`);
      });
    });

    await new Promise<void>((resolveDownloaded, rejectDownloaded) => {
      const timeout = setTimeout(() => {
        cleanup();
        rejectDownloaded(new Error("Timed out staging update with Squirrel.Mac"));
      }, 90_000);

      const onDownloaded = () => {
        cleanup();
        resolveDownloaded();
      };
      const onNotAvailable = () => {
        cleanup();
        rejectDownloaded(new Error("Squirrel.Mac reported no update available from local feed"));
      };
      const onError = (err: Error) => {
        cleanup();
        rejectDownloaded(err);
      };
      const cleanup = () => {
        clearTimeout(timeout);
        autoUpdater.off("update-downloaded", onDownloaded);
        autoUpdater.off("update-not-available", onNotAvailable);
        autoUpdater.off("error", onError);
      };

      autoUpdater.on("update-downloaded", onDownloaded);
      autoUpdater.on("update-not-available", onNotAvailable);
      autoUpdater.on("error", onError);
      autoUpdater.setFeedURL({ url: `${feedOrigin}/feed.json` });
      autoUpdater.checkForUpdates();
    });
  } finally {
    if (server) {
      await new Promise<void>((r) => (server as Server).close(() => r()));
    }
  }
}

export async function applyLinuxAppImageReplacement(input: {
  readonly stagedFilePath: string;
  readonly targetAppImagePath: string;
}): Promise<void> {
  const target = resolve(input.targetAppImagePath);
  const tempTarget = `${target}.opencraft-update-${process.pid}`;
  await copyFile(input.stagedFilePath, tempTarget);
  await chmod(tempTarget, 0o755);
  await rename(tempTarget, target);
}

export function spawnDetachedExecutable(executable: string, args: readonly string[] = []): void {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [...args], {
    detached: true,
    stdio: "ignore",
    env,
  });
  child.unref();
}
