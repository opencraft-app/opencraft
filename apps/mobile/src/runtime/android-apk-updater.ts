import type { MobileContainerAppUpdateInfo } from "@opencraft/client-product/mobile-container";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Directory, File, Paths, type DownloadTask } from "expo-file-system";
import { Platform } from "react-native";
import { StreamingSha256 } from "./streaming-sha256";

export { StreamingSha256 };

const APK_MIME_TYPE = "application/vnd.android.package-archive";
const UPDATES_CACHE_SUBDIR = "opencraft-apk-updates";
const CHUNK_SIZE_BYTES = 256 * 1024;
const PROGRESS_THROTTLE_MS = 120;

export function resolveMobileAppUpdateInfo(): MobileContainerAppUpdateInfo | undefined {
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    return undefined;
  }
  const extra = (Constants.expoConfig?.extra ?? {}) as {
    releaseVersion?: unknown;
    androidVersionCode?: unknown;
    directReleaseApk?: unknown;
  };
  const appVersion =
    typeof extra.releaseVersion === "string" && extra.releaseVersion.length > 0
      ? extra.releaseVersion
      : (Constants.expoConfig?.version ?? "0.0.0");

  if (Platform.OS === "ios") {
    return {
      platform: "ios",
      applicationId: Constants.expoConfig?.ios?.bundleIdentifier ?? "app.opencraft",
      appVersion,
      androidVersionCode: null,
      inAppApkInstallSupported: false,
    };
  }

  const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
  const applicationId = Constants.expoConfig?.android?.package ?? "dev.opencraft.workbench";
  const rawVersionCode = extra.androidVersionCode ?? Constants.expoConfig?.android?.versionCode ?? null;
  const androidVersionCode =
    typeof rawVersionCode === "number" && Number.isSafeInteger(rawVersionCode) && rawVersionCode > 0
      ? rawVersionCode
      : null;
  const inAppApkInstallSupported = !isExpoGo && applicationId === "app.opencraft" && extra.directReleaseApk !== false;

  return {
    platform: "android",
    applicationId,
    appVersion,
    androidVersionCode,
    inAppApkInstallSupported,
  };
}

async function verifyLocalApkSha256(file: File, expectedSize: number, expectedSha256: string): Promise<boolean> {
  if (!file.exists || file.size !== expectedSize) {
    return false;
  }
  const hasher = new StreamingSha256();
  const handle = file.open();
  let readTotal = 0;
  try {
    while (readTotal < expectedSize) {
      const remaining = expectedSize - readTotal;
      const chunk = await handle.readBytes(Math.min(CHUNK_SIZE_BYTES, remaining));
      if (chunk.byteLength === 0) break;
      hasher.update(chunk);
      readTotal += chunk.byteLength;
    }
  } finally {
    handle.close();
  }
  if (readTotal !== expectedSize) return false;
  return hasher.digestHex() === expectedSha256.toLowerCase();
}

export class AndroidApkUpdateManager {
  private activeTask: { readonly requestId: string; readonly task: DownloadTask } | null = null;
  private disposed = false;

  private updatesDir(): Directory {
    return new Directory(Paths.cache, UPDATES_CACHE_SUBDIR);
  }

  dispose(): void {
    this.disposed = true;
    this.activeTask?.task.cancel();
    this.activeTask?.task.release();
    this.activeTask = null;
  }

  pruneOldDownloads(keepFileName?: string): void {
    if (Platform.OS !== "android") return;
    try {
      const dir = this.updatesDir();
      if (!dir.exists) return;
      for (const item of dir.list()) {
        if (keepFileName && (item.name === keepFileName || item.name === `${keepFileName}.part`)) {
          continue;
        }
        item.delete();
      }
    } catch {
      // Best-effort cache cleanup.
    }
  }

  cancel(requestId: string): void {
    if (this.activeTask && this.activeTask.requestId === requestId) {
      this.activeTask.task.cancel();
      this.activeTask.task.release();
      this.activeTask = null;
    }
  }

  async downloadAndInstall(input: {
    readonly requestId: string;
    readonly url: string;
    readonly sha256: string;
    readonly size: number;
    readonly fileName: string;
    readonly onProgress: (bytesDownloaded: number, totalBytes: number) => void;
  }): Promise<
    | { readonly phase: "installing" }
    | { readonly phase: "cancelled" }
    | {
        readonly phase: "error";
        readonly errorCode: "download-failed" | "checksum-mismatch" | "install-failed";
        readonly errorMessage: string;
      }
  > {
    if (Platform.OS !== "android") {
      return {
        phase: "error",
        errorCode: "install-failed",
        errorMessage: "APK installation is only supported on Android.",
      };
    }

    const dir = this.updatesDir();
    if (!dir.exists) {
      dir.create({ intermediates: true, idempotent: true });
    }
    const finalFile = new File(dir, input.fileName);
    const partFile = new File(dir, `${input.fileName}.part`);

    // Reuse an already-downloaded and verified APK in cache without re-downloading.
    if (await verifyLocalApkSha256(finalFile, input.size, input.sha256)) {
      return await this.launchPackageInstaller(finalFile);
    }

    if (partFile.exists) {
      try {
        partFile.delete();
      } catch {
        // Overwritten below via idempotent option.
      }
    }

    this.activeTask?.task.cancel();
    this.activeTask?.task.release();

    let lastProgressAt = 0;
    const task = File.createDownloadTask(input.url, partFile, {
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (this.disposed) return;
        const now = Date.now();
        if (now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
          lastProgressAt = now;
          input.onProgress(bytesWritten, totalBytes > 0 ? totalBytes : input.size);
        }
      },
    });
    this.activeTask = { requestId: input.requestId, task };

    try {
      const downloaded = await task.downloadAsync();
      if (this.disposed || downloaded === null || task.state === "cancelled") {
        if (partFile.exists) partFile.delete();
        return { phase: "cancelled" };
      }

      input.onProgress(input.size, input.size);
      const valid = await verifyLocalApkSha256(partFile, input.size, input.sha256);
      if (!valid) {
        if (partFile.exists) partFile.delete();
        return {
          phase: "error",
          errorCode: "checksum-mismatch",
          errorMessage: "Downloaded APK failed SHA-256 verification.",
        };
      }

      this.pruneOldDownloads(input.fileName);
      if (finalFile.exists) finalFile.delete();
      await Promise.resolve(partFile.move(finalFile));

      return await this.launchPackageInstaller(finalFile);
    } catch (err) {
      if (partFile.exists) {
        try {
          partFile.delete();
        } catch {
          // Ignore cleanup errors.
        }
      }
      if (this.disposed || task.state === "cancelled") {
        return { phase: "cancelled" };
      }
      return {
        phase: "error",
        errorCode: "download-failed",
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    } finally {
      task.release();
      if (this.activeTask?.task === task) {
        this.activeTask = null;
      }
    }
  }

  async installExisting(input: { readonly fileName: string; readonly sha256: string; readonly size: number }): Promise<
    | { readonly phase: "installing" }
    | {
        readonly phase: "error";
        readonly errorCode: "checksum-mismatch" | "install-failed";
        readonly errorMessage: string;
      }
  > {
    const finalFile = new File(this.updatesDir(), input.fileName);
    if (!(await verifyLocalApkSha256(finalFile, input.size, input.sha256))) {
      return {
        phase: "error",
        errorCode: "checksum-mismatch",
        errorMessage: "Cached APK is missing or failed SHA-256 verification.",
      };
    }
    return await this.launchPackageInstaller(finalFile);
  }

  private async launchPackageInstaller(
    apkFile: File,
  ): Promise<
    | { readonly phase: "installing" }
    | { readonly phase: "error"; readonly errorCode: "install-failed"; readonly errorMessage: string }
  > {
    try {
      await apkFile.preview({ mimeType: APK_MIME_TYPE });
      return { phase: "installing" };
    } catch (err) {
      return {
        phase: "error",
        errorCode: "install-failed",
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
