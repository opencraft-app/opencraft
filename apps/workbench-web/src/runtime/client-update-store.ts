import { useSyncExternalStore } from "react";
import {
  DEFAULT_RELEASES_ORIGIN,
  buildReleaseChannelUrl,
  defaultChannelForVersion,
  evaluateReleaseAvailability,
  isReleaseChannelName,
  parseReleaseChannelDocument,
  parseReleaseVersion,
  type ClientUpdateAvailableRelease,
  type ClientUpdateState,
  type DesktopUpdateAction,
  type ReleaseChannelName,
} from "@opencraft/app-host-protocol/client-updates";
import {
  isMobileContainerEvent,
  resolveMobileContainerTransport,
  type MobileContainerAppUpdateInfo,
} from "@opencraft/client-product/mobile-container";
import type { UiPreferencesRuntime } from "@opencraft/ui-preferences";
import { mobileContainer } from "./mobile-container";

interface DesktopUpdatesBridge {
  getState(): Promise<ClientUpdateState>;
  invoke(action: DesktopUpdateAction): Promise<ClientUpdateState>;
  onStateChanged(listener: (state: ClientUpdateState) => void): () => void;
}

function resolveDesktopUpdatesBridge(): DesktopUpdatesBridge | null {
  const desktop = (
    globalThis as typeof globalThis & {
      opencraftDesktop?: { readonly kind?: string; readonly updates?: DesktopUpdatesBridge };
    }
  ).opencraftDesktop;
  if (desktop?.kind !== "electron" || !desktop.updates) return null;
  return desktop.updates;
}

function resolveAndroidUpdateHost(): MobileContainerAppUpdateInfo | null {
  if (typeof window === "undefined") return null;
  const container = mobileContainer(window);
  if (!container?.appUpdate) return null;
  if (container.appUpdate.platform !== "android") return null;
  return container.appUpdate;
}

/**
 * Returns `true` when the current client is either Electron Desktop or a bundled
 * Android APK build eligible for software update notifications.
 * Returns `false` on iOS (managed by TestFlight / App Store) and regular Web tabs.
 */
export function hasClientAppUpdates(): boolean {
  if (resolveDesktopUpdatesBridge() !== null) return true;
  const android = resolveAndroidUpdateHost();
  if (!android) return false;
  return android.applicationId === "app.opencraft";
}

export interface ClientUpdateNoticeProjection {
  readonly visible: boolean;
  readonly updateAvailable: boolean;
  readonly readyToInstall: boolean;
  readonly latestVersion: string | null;
  readonly updating: boolean;
}

export function projectClientUpdateNotice(state: ClientUpdateState | null): ClientUpdateNoticeProjection {
  if (!state || state.mode === "disabled") {
    return {
      visible: false,
      updateAvailable: false,
      readyToInstall: false,
      latestVersion: null,
      updating: false,
    };
  }
  const latestVersion = state.available?.version ?? state.stagedVersion ?? null;
  const dismissed = Boolean(latestVersion && state.dismissedVersion === latestVersion);
  const readyToInstall = state.phase === "ready";
  const updating = state.phase === "downloading" || state.phase === "verifying" || state.phase === "installing";
  const updateAvailable = !readyToInstall && (state.phase === "available" || updating) && Boolean(latestVersion);
  const visible = readyToInstall || (updateAvailable && !dismissed);
  return {
    visible,
    updateAvailable: visible && !readyToInstall,
    readyToInstall,
    latestVersion,
    updating,
  };
}

export interface ClientUpdateRuntime {
  getSnapshot(): ClientUpdateState | null;
  subscribe(listener: () => void): () => void;
  invoke(action: DesktopUpdateAction): Promise<void>;
  attachPreferences(preferences: UiPreferencesRuntime): void;
}

const ANDROID_INITIAL_CHECK_DELAY_MS = 20_000;
const ANDROID_PERIODIC_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const ANDROID_RESUME_STALE_MS = 60 * 60 * 1_000;

function randomRolloutBucket(): number {
  const bytes = new Uint8Array(1);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
    return bytes[0]! % 100;
  }
  return Math.floor(Math.random() * 100);
}

class DesktopBackedClientUpdateRuntime implements ClientUpdateRuntime {
  private snapshot: ClientUpdateState | null = null;
  private readonly listeners = new Set<() => void>();
  private started = false;

  constructor(private readonly bridge: DesktopUpdatesBridge) {}

  private ensureStarted(): void {
    if (this.started) return;
    this.started = true;
    this.bridge.onStateChanged((next) => {
      this.snapshot = next;
      this.emit();
    });
    void this.bridge
      .getState()
      .then((initial) => {
        if (this.snapshot === null) {
          this.snapshot = initial;
          this.emit();
        }
      })
      .catch(() => undefined);
  }

  getSnapshot = (): ClientUpdateState | null => {
    this.ensureStarted();
    return this.snapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.ensureStarted();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async invoke(action: DesktopUpdateAction): Promise<void> {
    this.ensureStarted();
    const next = await this.bridge.invoke(action);
    this.snapshot = next;
    this.emit();
  }

  attachPreferences(_preferences: UiPreferencesRuntime): void {
    // Desktop Main owns persisted update preferences in its user-data directory.
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

class AndroidBackedClientUpdateRuntime implements ClientUpdateRuntime {
  private snapshot: ClientUpdateState;
  private readonly listeners = new Set<() => void>();
  private preferences: UiPreferencesRuntime | null = null;
  private explicitChannel: ReleaseChannelName | null = null;
  private rolloutBucket = randomRolloutBucket();
  private started = false;
  private checkedAtEpochMs = 0;
  private checkInFlight: Promise<void> | null = null;
  private activeDownloadRequestId: string | null = null;
  private nextRequestSeq = 1;

  constructor(private readonly hostInfo: MobileContainerAppUpdateInfo) {
    this.snapshot = {
      platform: "android",
      mode: hostInfo.inAppApkInstallSupported ? "in-place" : "manual-download",
      disabledReason: hostInfo.applicationId === "app.opencraft" ? null : "development",
      currentVersion: hostInfo.appVersion,
      channel: defaultChannelForVersion(hostInfo.appVersion),
      phase: "idle",
      checkedAt: null,
      available: null,
      progress: null,
      stagedVersion: null,
      aheadOfChannelVersion: null,
      lastInstallFailedVersion: null,
      dismissedVersion: null,
      errorCode: null,
      errorMessage: null,
    };
  }

  private ensureStarted(): void {
    if (this.started || typeof window === "undefined") return;
    this.started = true;

    const identity = mobileContainer(window);
    if (identity) {
      window.addEventListener("opencraft-mobile", (event: Event) => {
        const detail: unknown = (event as CustomEvent).detail;
        if (!isMobileContainerEvent(detail, identity.runtimeId)) return;
        if (detail.type === "apk-update-progress" && detail.requestId === this.activeDownloadRequestId) {
          this.snapshot = {
            ...this.snapshot,
            phase: "downloading",
            progress: {
              bytesDownloaded: detail.bytesDownloaded,
              totalBytes: detail.totalBytes,
            },
          };
          this.emit();
        } else if (detail.type === "apk-update-result" && detail.requestId === this.activeDownloadRequestId) {
          this.activeDownloadRequestId = null;
          if (detail.phase === "installing" || detail.phase === "downloaded") {
            this.snapshot = {
              ...this.snapshot,
              phase: "ready",
              stagedVersion: this.snapshot.available?.version ?? null,
              progress: null,
              errorCode: null,
              errorMessage: null,
            };
          } else if (detail.phase === "cancelled") {
            this.snapshot = {
              ...this.snapshot,
              phase: this.snapshot.available ? "available" : "idle",
              progress: null,
              errorCode: null,
              errorMessage: null,
            };
          } else {
            this.snapshot = {
              ...this.snapshot,
              phase: "error",
              progress: null,
              errorCode: detail.errorCode ?? "download-failed",
              errorMessage: detail.errorMessage ?? null,
            };
          }
          this.emit();
        }
      });
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - this.checkedAtEpochMs >= ANDROID_RESUME_STALE_MS) {
        void this.check({ manual: false });
      }
    });

    setTimeout(() => {
      void this.check({ manual: false });
    }, ANDROID_INITIAL_CHECK_DELAY_MS);

    setInterval(() => {
      void this.check({ manual: false });
    }, ANDROID_PERIODIC_INTERVAL_MS);
  }

  attachPreferences(preferences: UiPreferencesRuntime): void {
    if (this.preferences === preferences) return;
    this.preferences = preferences;
    const saved = preferences.get("updates.releasePreferences");
    let dirty = false;
    let nextBucket = this.rolloutBucket;
    if (typeof saved.rolloutBucket === "number") {
      nextBucket = saved.rolloutBucket;
    } else {
      dirty = true;
    }
    this.rolloutBucket = nextBucket;
    let nextExplicit: ReleaseChannelName | null =
      saved.explicitChannel && isReleaseChannelName(saved.explicitChannel) ? saved.explicitChannel : null;
    if (nextExplicit === "stable" && !this.hostInfo.appVersion.includes("-beta.")) {
      // User already caught up to a Stable APK; clear the temporary override.
      nextExplicit = null;
      dirty = true;
    }
    this.explicitChannel = nextExplicit;
    const nextChannel = nextExplicit ?? defaultChannelForVersion(this.hostInfo.appVersion);
    const nextDismissed =
      typeof saved.dismissedVersion === "string" && parseReleaseVersion(saved.dismissedVersion)
        ? saved.dismissedVersion
        : null;
    this.snapshot = {
      ...this.snapshot,
      channel: nextChannel,
      dismissedVersion: nextDismissed,
    };
    if (dirty) {
      void preferences
        .set("updates.releasePreferences", {
          ...saved,
          explicitChannel: nextExplicit,
          rolloutBucket: nextBucket,
        })
        .catch(() => undefined);
    }
    this.emit();
  }

  getSnapshot = (): ClientUpdateState | null => {
    this.ensureStarted();
    return this.snapshot;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.ensureStarted();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async invoke(action: DesktopUpdateAction): Promise<void> {
    this.ensureStarted();
    switch (action.type) {
      case "check":
        await this.check({ manual: Boolean(action.manual) });
        return;
      case "download":
        this.startApkDownload();
        return;
      case "cancel-download":
        this.cancelApkDownload();
        return;
      case "install":
        this.installStagedApk();
        return;
      case "open-browser-download":
        this.openBrowserApk();
        return;
      case "dismiss": {
        const dismissedVersion = action.version && parseReleaseVersion(action.version) ? action.version : null;
        this.snapshot = { ...this.snapshot, dismissedVersion };
        this.emit();
        if (this.preferences) {
          const prev = this.preferences.get("updates.releasePreferences");
          await this.preferences
            .set("updates.releasePreferences", { ...prev, dismissedVersion })
            .catch(() => undefined);
        }
        return;
      }
      case "set-channel": {
        if (!isReleaseChannelName(action.channel) || action.channel === this.snapshot.channel) return;
        this.cancelApkDownload();
        const defaultChan = defaultChannelForVersion(this.hostInfo.appVersion);
        this.explicitChannel =
          action.channel === defaultChan && !this.hostInfo.appVersion.includes("-beta.") ? null : action.channel;
        this.snapshot = {
          ...this.snapshot,
          channel: action.channel,
          phase: "idle",
          available: null,
          stagedVersion: null,
          aheadOfChannelVersion: null,
          progress: null,
          errorCode: null,
          errorMessage: null,
        };
        this.emit();
        if (this.preferences) {
          const prev = this.preferences.get("updates.releasePreferences");
          await this.preferences
            .set("updates.releasePreferences", { ...prev, explicitChannel: this.explicitChannel })
            .catch(() => undefined);
        }
        await this.check({ manual: true });
        return;
      }
    }
  }

  private async check({ manual }: { readonly manual: boolean }): Promise<void> {
    if (this.snapshot.phase === "downloading" || this.snapshot.phase === "installing") return;
    if (this.checkInFlight) return await this.checkInFlight;

    const run = (async () => {
      const prevAvailable = this.snapshot.available;
      if (this.snapshot.phase !== "ready") {
        this.snapshot = { ...this.snapshot, phase: "checking", errorCode: null, errorMessage: null };
        this.emit();
      }
      try {
        const baseChannelUrl = buildReleaseChannelUrl(this.snapshot.channel, DEFAULT_RELEASES_ORIGIN);
        const url = manual ? `${baseChannelUrl}?_=${Date.now()}` : baseChannelUrl;
        const response = await fetch(url, {
          headers: { accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        });
        const checkedAt = new Date().toISOString();
        this.checkedAtEpochMs = Date.now();

        if (response.status === 404) {
          this.snapshot = {
            ...this.snapshot,
            checkedAt,
            available: null,
            aheadOfChannelVersion: null,
            phase: "idle",
            errorCode: null,
            errorMessage: null,
          };
          this.emit();
          return;
        }
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const doc = parseReleaseChannelDocument(await response.json());
        const evaluation = evaluateReleaseAvailability({
          document: doc,
          currentVersion: this.hostInfo.appVersion,
          currentAndroidVersionCode: this.hostInfo.androidVersionCode,
          manualCheck: manual,
          rolloutBucket: this.rolloutBucket,
        });
        const aheadOfChannelVersion = evaluation.aheadOfChannel ? doc.version : null;
        const apk = doc.platforms.androidArm64Apk;
        if (!evaluation.updateAvailable || !apk) {
          this.snapshot = {
            ...this.snapshot,
            checkedAt,
            available: null,
            stagedVersion: null,
            aheadOfChannelVersion,
            phase: "idle",
            errorCode: null,
            errorMessage: null,
          };
          this.emit();
          return;
        }
        const available: ClientUpdateAvailableRelease = {
          version: doc.version,
          tag: doc.tag,
          publishedAt: doc.publishedAt,
          notes: doc.notes,
          downloadArtifact: this.snapshot.mode === "in-place" ? apk : null,
          browserArtifact: apk,
        };
        this.snapshot = {
          ...this.snapshot,
          checkedAt,
          available,
          aheadOfChannelVersion: null,
          phase: this.snapshot.stagedVersion === doc.version ? "ready" : "available",
          errorCode: null,
          errorMessage: null,
        };
        this.emit();
      } catch (err) {
        if (manual) {
          this.snapshot = {
            ...this.snapshot,
            available: prevAvailable,
            phase: "error",
            errorCode: "network",
            errorMessage: err instanceof Error ? err.message : String(err),
          };
        } else {
          this.snapshot = {
            ...this.snapshot,
            available: prevAvailable,
            phase: prevAvailable ? "available" : "idle",
          };
        }
        this.emit();
      } finally {
        this.checkInFlight = null;
      }
    })();

    this.checkInFlight = run;
    await run;
  }

  private startApkDownload(): void {
    const available = this.snapshot.available;
    if (!available) return;
    if (!available.downloadArtifact || this.snapshot.mode !== "in-place") {
      this.openBrowserApk();
      return;
    }
    const identity = mobileContainer(window);
    const transport = resolveMobileContainerTransport(window);
    if (!identity || !transport) {
      this.openBrowserApk();
      return;
    }
    const requestId = String(this.nextRequestSeq++);
    this.activeDownloadRequestId = requestId;
    this.snapshot = {
      ...this.snapshot,
      phase: "downloading",
      progress: { bytesDownloaded: 0, totalBytes: available.downloadArtifact.size },
      errorCode: null,
      errorMessage: null,
    };
    this.emit();
    transport.postMessage(
      JSON.stringify({
        ...identity,
        type: "apk-update-download",
        requestId,
        url: available.downloadArtifact.url,
        sha256: available.downloadArtifact.sha256,
        size: available.downloadArtifact.size,
        fileName: available.downloadArtifact.name,
      }),
    );
  }

  private cancelApkDownload(): void {
    const requestId = this.activeDownloadRequestId;
    if (!requestId) return;
    this.activeDownloadRequestId = null;
    const identity = mobileContainer(window);
    const transport = resolveMobileContainerTransport(window);
    if (identity && transport) {
      transport.postMessage(
        JSON.stringify({
          ...identity,
          type: "apk-update-cancel",
          requestId,
        }),
      );
    }
    this.snapshot = {
      ...this.snapshot,
      phase: this.snapshot.available ? "available" : "idle",
      progress: null,
    };
    this.emit();
  }

  private installStagedApk(): void {
    const artifact = this.snapshot.available?.downloadArtifact;
    const identity = mobileContainer(window);
    const transport = resolveMobileContainerTransport(window);
    if (!artifact || !identity || !transport) {
      this.openBrowserApk();
      return;
    }
    const requestId = String(this.nextRequestSeq++);
    this.activeDownloadRequestId = requestId;
    transport.postMessage(
      JSON.stringify({
        ...identity,
        type: "apk-update-install",
        requestId,
        fileName: artifact.name,
        sha256: artifact.sha256,
        size: artifact.size,
      }),
    );
  }

  private openBrowserApk(): void {
    const url = this.snapshot.available?.browserArtifact.url;
    if (!url) return;
    const identity = mobileContainer(window);
    const transport = resolveMobileContainerTransport(window);
    if (identity && transport) {
      transport.postMessage(JSON.stringify({ ...identity, type: "external", url }));
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

const noopRuntime: ClientUpdateRuntime = {
  getSnapshot: () => null,
  subscribe: () => () => {},
  invoke: async () => {},
  attachPreferences: () => {},
};

let singletonRuntime: ClientUpdateRuntime | null = null;

export function getClientUpdateRuntime(): ClientUpdateRuntime {
  if (singletonRuntime !== null) return singletonRuntime;
  const desktop = resolveDesktopUpdatesBridge();
  if (desktop) {
    singletonRuntime = new DesktopBackedClientUpdateRuntime(desktop);
    return singletonRuntime;
  }
  const android = resolveAndroidUpdateHost();
  if (android && android.applicationId === "app.opencraft") {
    singletonRuntime = new AndroidBackedClientUpdateRuntime(android);
    return singletonRuntime;
  }
  singletonRuntime = noopRuntime;
  return singletonRuntime;
}

export function useClientUpdateState(): ClientUpdateState | null {
  const runtime = getClientUpdateRuntime();
  return useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot);
}

export function useClientUpdateNotice(): ClientUpdateNoticeProjection {
  const state = useClientUpdateState();
  return projectClientUpdateNotice(state);
}
