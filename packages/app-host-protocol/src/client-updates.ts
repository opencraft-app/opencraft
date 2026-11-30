/**
 * Shared client software update wire contracts for Electron Desktop and
 * bundled Android APK installations, backed by Cloudflare R2 static channel
 * manifests (`https://releases.opencraft.app/channels/<channel>.json`).
 */

export const RELEASE_CHANNEL_SCHEMA_VERSION = 1 as const;
export const DEFAULT_RELEASES_ORIGIN = "https://releases.opencraft.app";

export type ReleaseChannelName = "stable" | "beta";

export interface ReleasePlatformArtifact {
  readonly name: string;
  readonly url: string;
  readonly sha256: string;
  readonly size: number;
}

export interface ReleaseChannelPlatforms {
  readonly darwinUniversalZip?: ReleasePlatformArtifact;
  readonly darwinUniversalDmg?: ReleasePlatformArtifact;
  readonly win32X64Setup?: ReleasePlatformArtifact;
  readonly win32X64Zip?: ReleasePlatformArtifact;
  readonly linuxX64AppImage?: ReleasePlatformArtifact;
  readonly androidArm64Apk?: ReleasePlatformArtifact;
}

export interface ReleaseChannelDocument {
  readonly schemaVersion: typeof RELEASE_CHANNEL_SCHEMA_VERSION;
  readonly channel: ReleaseChannelName;
  readonly tag: string;
  readonly version: string;
  readonly commit: string;
  readonly publishedAt: string;
  readonly androidVersionCode: number;
  readonly rolloutPercent: number;
  readonly revokedVersions: readonly string[];
  readonly notes: string;
  readonly platforms: ReleaseChannelPlatforms;
}

export interface ParsedReleaseVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly beta: number | null;
}

const RELEASE_VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-beta\.([1-9][0-9]*))?$/u;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const COMMIT_PATTERN = /^[a-f0-9]{40}$/u;
const ARTIFACT_NAME_PATTERN = /^[A-Za-z0-9._-]{1,160}$/u;
const PLATFORM_KEYS = [
  "darwinUniversalZip",
  "darwinUniversalDmg",
  "win32X64Setup",
  "win32X64Zip",
  "linuxX64AppImage",
  "androidArm64Apk",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isReleaseChannelName(value: unknown): value is ReleaseChannelName {
  return value === "stable" || value === "beta";
}

export function defaultChannelForVersion(version: string): ReleaseChannelName {
  return version.includes("-beta.") ? "beta" : "stable";
}

export function parseReleaseVersion(raw: string): ParsedReleaseVersion | null {
  const normalized = raw.startsWith("v") ? raw.slice(1) : raw;
  const match = RELEASE_VERSION_PATTERN.exec(normalized);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const beta = match[4] !== undefined ? Number(match[4]) : null;
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch) ||
    (beta !== null && !Number.isSafeInteger(beta))
  ) {
    return null;
  }
  return { major, minor, patch, beta };
}

/**
 * Compares two `X.Y.Z` or `X.Y.Z-beta.N` versions.
 * Returns `> 0` if `left > right`, `< 0` if `left < right`, `0` if equal.
 * Stable `X.Y.Z` is strictly newer than any `X.Y.Z-beta.N`.
 */
export function compareReleaseVersions(left: string, right: string): number {
  const a = parseReleaseVersion(left);
  const b = parseReleaseVersion(right);
  if (!a || !b) {
    throw new Error(`Invalid release version comparison: ${left} vs ${right}`);
  }
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.beta === null && b.beta === null) return 0;
  if (a.beta === null) return 1;
  if (b.beta === null) return -1;
  return a.beta - b.beta;
}

export function deriveAndroidVersionCode(version: string): number {
  const parsed = parseReleaseVersion(version);
  if (!parsed) throw new Error(`Invalid release version for Android versionCode: ${version}`);
  if (parsed.minor > 99 || parsed.patch > 99 || (parsed.beta !== null && parsed.beta > 98)) {
    throw new Error(`Release version exceeds Android versionCode slot bounds: ${version}`);
  }
  const code = parsed.major * 1_000_000 + parsed.minor * 10_000 + parsed.patch * 100 + (parsed.beta ?? 99);
  if (code < 1 || code > 2_100_000_000) {
    throw new Error(`Android versionCode out of range: ${code}`);
  }
  return code;
}

export function parseReleasePlatformArtifact(
  value: unknown,
  options?: { readonly allowHttpLoopback?: boolean },
): ReleasePlatformArtifact {
  if (!isRecord(value)) throw new Error("Invalid release platform artifact");
  const { name, url, sha256, size } = value;
  if (typeof name !== "string" || !ARTIFACT_NAME_PATTERN.test(name)) {
    throw new Error("Invalid release artifact name");
  }
  if (typeof url !== "string" || url.length > 2048) {
    throw new Error("Invalid release artifact URL");
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error("Invalid release artifact URL");
  }
  const isLoopback =
    parsedUrl.hostname === "127.0.0.1" || parsedUrl.hostname === "localhost" || parsedUrl.hostname === "[::1]";
  const validProtocol =
    parsedUrl.protocol === "https:" ||
    (Boolean(options?.allowHttpLoopback) && isLoopback && parsedUrl.protocol === "http:");
  if (!validProtocol || parsedUrl.username || parsedUrl.password) {
    throw new Error("Release artifact URL must use HTTPS without embedded credentials");
  }
  if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) {
    throw new Error("Invalid release artifact sha256");
  }
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) {
    throw new Error("Invalid release artifact size");
  }
  return { name, url: parsedUrl.href, sha256, size };
}

export function parseReleaseChannelDocument(
  value: unknown,
  options?: { readonly allowHttpLoopback?: boolean },
): ReleaseChannelDocument {
  if (!isRecord(value)) throw new Error("Invalid release channel document");
  if (value.schemaVersion !== RELEASE_CHANNEL_SCHEMA_VERSION) {
    throw new Error("Unsupported release channel schemaVersion");
  }
  if (!isReleaseChannelName(value.channel)) {
    throw new Error("Invalid release channel name");
  }
  if (typeof value.version !== "string" || !parseReleaseVersion(value.version)) {
    throw new Error("Invalid release channel version");
  }
  if (typeof value.tag !== "string" || value.tag !== `v${value.version}`) {
    throw new Error("Release channel tag does not match version");
  }
  if (value.channel === "stable" && value.version.includes("-beta.")) {
    throw new Error("Stable release channel cannot point to a beta version");
  }
  if (typeof value.commit !== "string" || !COMMIT_PATTERN.test(value.commit)) {
    throw new Error("Invalid release channel commit");
  }
  if (typeof value.publishedAt !== "string" || Number.isNaN(Date.parse(value.publishedAt))) {
    throw new Error("Invalid release channel publishedAt");
  }
  if (
    typeof value.androidVersionCode !== "number" ||
    !Number.isSafeInteger(value.androidVersionCode) ||
    value.androidVersionCode < 1 ||
    value.androidVersionCode > 2_100_000_000
  ) {
    throw new Error("Invalid release channel androidVersionCode");
  }
  const rolloutPercent = value.rolloutPercent === undefined ? 100 : value.rolloutPercent;
  if (
    typeof rolloutPercent !== "number" ||
    !Number.isSafeInteger(rolloutPercent) ||
    rolloutPercent < 0 ||
    rolloutPercent > 100
  ) {
    throw new Error("Invalid release channel rolloutPercent");
  }
  const rawRevoked = value.revokedVersions === undefined ? [] : value.revokedVersions;
  if (!Array.isArray(rawRevoked) || rawRevoked.length > 200) {
    throw new Error("Invalid release channel revokedVersions");
  }
  const revokedVersions = rawRevoked.map((item) => {
    if (typeof item !== "string" || !parseReleaseVersion(item)) {
      throw new Error("Invalid version in revokedVersions");
    }
    return item;
  });
  if (typeof value.notes !== "string" || value.notes.length > 65_536) {
    throw new Error("Invalid release channel notes");
  }
  if (!isRecord(value.platforms)) {
    throw new Error("Invalid release channel platforms");
  }
  const platforms: Partial<Record<(typeof PLATFORM_KEYS)[number], ReleasePlatformArtifact>> = {};
  for (const key of PLATFORM_KEYS) {
    const entry = value.platforms[key];
    if (entry !== undefined) {
      platforms[key] = parseReleasePlatformArtifact(entry, options);
    }
  }
  return {
    schemaVersion: RELEASE_CHANNEL_SCHEMA_VERSION,
    channel: value.channel,
    tag: value.tag,
    version: value.version,
    commit: value.commit,
    publishedAt: value.publishedAt,
    androidVersionCode: value.androidVersionCode,
    rolloutPercent,
    revokedVersions,
    notes: value.notes,
    platforms,
  };
}

export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function buildReleaseChannelUrl(
  channel: ReleaseChannelName,
  releasesOrigin: string = DEFAULT_RELEASES_ORIGIN,
): string {
  const base = trimTrailingSlashes(releasesOrigin);
  return `${base}/channels/${channel}.json`;
}

export function evaluateReleaseAvailability(input: {
  readonly document: ReleaseChannelDocument;
  readonly currentVersion: string;
  readonly currentAndroidVersionCode?: number | null;
  readonly manualCheck: boolean;
  readonly rolloutBucket: number;
}): {
  readonly updateAvailable: boolean;
  readonly revoked: boolean;
  readonly deferredByRollout: boolean;
  readonly aheadOfChannel: boolean;
} {
  const { document, currentVersion, currentAndroidVersionCode, manualCheck, rolloutBucket } = input;
  const cmp =
    typeof currentAndroidVersionCode === "number" && currentAndroidVersionCode > 0
      ? document.androidVersionCode - currentAndroidVersionCode
      : compareReleaseVersions(document.version, currentVersion);
  if (cmp < 0) {
    // Installed build (e.g. a newer beta with newer SQLite migrations) is ahead
    // of this channel's latest release. Never offer a downgrade!
    return { updateAvailable: false, revoked: false, deferredByRollout: false, aheadOfChannel: true };
  }
  const revoked = document.revokedVersions.includes(document.version);
  if (revoked) {
    return { updateAvailable: false, revoked: true, deferredByRollout: false, aheadOfChannel: false };
  }
  if (cmp === 0) {
    return { updateAvailable: false, revoked: false, deferredByRollout: false, aheadOfChannel: false };
  }
  const normalizedBucket = Math.max(0, Math.min(99, Math.floor(rolloutBucket)));
  if (!manualCheck && document.rolloutPercent < 100 && normalizedBucket >= document.rolloutPercent) {
    return { updateAvailable: false, revoked: false, deferredByRollout: true, aheadOfChannel: false };
  }
  return { updateAvailable: true, revoked: false, deferredByRollout: false, aheadOfChannel: false };
}

export type ClientUpdateMode = "in-place" | "manual-download" | "disabled";
export type ClientUpdatePhase =
  "idle" | "checking" | "available" | "downloading" | "verifying" | "ready" | "installing" | "error";

export type ClientUpdateErrorCode =
  "network" | "invalid-manifest" | "checksum-mismatch" | "download-failed" | "install-failed";

export interface ClientUpdateAvailableRelease {
  readonly version: string;
  readonly tag: string;
  readonly publishedAt: string;
  readonly notes: string;
  /** In-app downloadable installer (`.zip` / `.exe` / `.AppImage` / `.apk`) when `mode === "in-place"`. */
  readonly downloadArtifact: ReleasePlatformArtifact | null;
  /** Direct browser-downloadable installer (`.dmg` on macOS, `.exe` on Windows, `.AppImage` on Linux, `.apk` on Android). */
  readonly browserArtifact: ReleasePlatformArtifact;
}

export interface ClientUpdateProgress {
  readonly bytesDownloaded: number;
  readonly totalBytes: number;
}

export type ClientUpdateDisabledReason =
  "development" | "unsigned-preview" | "read-only-volume" | "unwritable-install" | "store-managed";

export interface ClientUpdateState {
  readonly platform: "darwin" | "win32" | "linux" | "android";
  readonly mode: ClientUpdateMode;
  readonly disabledReason: ClientUpdateDisabledReason | null;
  readonly currentVersion: string;
  readonly channel: ReleaseChannelName;
  readonly phase: ClientUpdatePhase;
  readonly checkedAt: string | null;
  readonly available: ClientUpdateAvailableRelease | null;
  readonly progress: ClientUpdateProgress | null;
  readonly stagedVersion: string | null;
  readonly aheadOfChannelVersion?: string | null;
  readonly lastInstallFailedVersion: string | null;
  readonly dismissedVersion: string | null;
  readonly errorCode: ClientUpdateErrorCode | null;
  readonly errorMessage: string | null;
}

export const RELEASE_ARCHIVE_SCHEMA_VERSION = 1 as const;

export interface ReleaseArchiveEntry {
  readonly tag: string;
  readonly version: string;
  readonly channel: ReleaseChannelName;
  readonly commit: string;
  readonly publishedAt: string;
  readonly androidVersionCode: number;
  readonly revoked: boolean;
  readonly notes: string;
  readonly manifestUrl: string;
  readonly platforms: ReleaseChannelPlatforms;
}

export interface ReleaseArchiveIndex {
  readonly schemaVersion: typeof RELEASE_ARCHIVE_SCHEMA_VERSION;
  readonly updatedAt: string;
  readonly latestStableVersion: string | null;
  readonly latestBetaVersion: string | null;
  readonly releases: readonly ReleaseArchiveEntry[];
}

export function parseReleaseArchiveIndex(
  value: unknown,
  options?: { readonly allowHttpLoopback?: boolean },
): ReleaseArchiveIndex {
  if (!isRecord(value)) throw new Error("Invalid release archive index");
  if (value.schemaVersion !== RELEASE_ARCHIVE_SCHEMA_VERSION) {
    throw new Error("Unsupported release archive schemaVersion");
  }
  if (typeof value.updatedAt !== "string" || Number.isNaN(Date.parse(value.updatedAt))) {
    throw new Error("Invalid release archive updatedAt");
  }
  const latestStableVersion =
    value.latestStableVersion === null || value.latestStableVersion === undefined
      ? null
      : typeof value.latestStableVersion === "string" && parseReleaseVersion(value.latestStableVersion)
        ? value.latestStableVersion
        : (() => {
            throw new Error("Invalid latestStableVersion in release archive");
          })();
  const latestBetaVersion =
    value.latestBetaVersion === null || value.latestBetaVersion === undefined
      ? null
      : typeof value.latestBetaVersion === "string" && parseReleaseVersion(value.latestBetaVersion)
        ? value.latestBetaVersion
        : (() => {
            throw new Error("Invalid latestBetaVersion in release archive");
          })();
  if (!Array.isArray(value.releases) || value.releases.length > 1000) {
    throw new Error("Invalid releases list in release archive");
  }
  const releases: ReleaseArchiveEntry[] = value.releases.map((item) => {
    if (!isRecord(item)) throw new Error("Invalid release archive entry");
    if (!isReleaseChannelName(item.channel)) throw new Error("Invalid release archive entry channel");
    if (typeof item.version !== "string" || !parseReleaseVersion(item.version)) {
      throw new Error("Invalid release archive entry version");
    }
    if (typeof item.tag !== "string" || item.tag !== `v${item.version}`) {
      throw new Error("Invalid release archive entry tag");
    }
    if (typeof item.commit !== "string" || !COMMIT_PATTERN.test(item.commit)) {
      throw new Error("Invalid release archive entry commit");
    }
    if (typeof item.publishedAt !== "string" || Number.isNaN(Date.parse(item.publishedAt))) {
      throw new Error("Invalid release archive entry publishedAt");
    }
    if (
      typeof item.androidVersionCode !== "number" ||
      !Number.isSafeInteger(item.androidVersionCode) ||
      item.androidVersionCode < 1
    ) {
      throw new Error("Invalid release archive entry androidVersionCode");
    }
    if (typeof item.revoked !== "boolean") {
      throw new Error("Invalid release archive entry revoked flag");
    }
    if (typeof item.notes !== "string" || item.notes.length > 65_536) {
      throw new Error("Invalid release archive entry notes");
    }
    if (typeof item.manifestUrl !== "string") {
      throw new Error("Invalid release archive entry manifestUrl");
    }
    let parsedManifestUrl: URL;
    try {
      parsedManifestUrl = new URL(item.manifestUrl);
    } catch {
      throw new Error("Invalid release archive entry manifestUrl");
    }
    const allowLoopback = Boolean(options?.allowHttpLoopback);
    const isLoopbackHttp =
      allowLoopback &&
      parsedManifestUrl.protocol === "http:" &&
      (parsedManifestUrl.hostname === "127.0.0.1" || parsedManifestUrl.hostname === "localhost");
    if (parsedManifestUrl.protocol !== "https:" && !isLoopbackHttp) {
      throw new Error("Release archive manifestUrl must use HTTPS");
    }
    if (!isRecord(item.platforms)) {
      throw new Error("Invalid release archive entry platforms");
    }
    const platforms: Partial<Record<(typeof PLATFORM_KEYS)[number], ReleasePlatformArtifact>> = {};
    for (const key of PLATFORM_KEYS) {
      const entry = item.platforms[key];
      if (entry !== undefined) {
        platforms[key] = parseReleasePlatformArtifact(entry, options);
      }
    }
    return {
      tag: item.tag,
      version: item.version,
      channel: item.channel,
      commit: item.commit,
      publishedAt: item.publishedAt,
      androidVersionCode: item.androidVersionCode,
      revoked: item.revoked,
      notes: item.notes,
      manifestUrl: parsedManifestUrl.href,
      platforms,
    };
  });
  return {
    schemaVersion: RELEASE_ARCHIVE_SCHEMA_VERSION,
    updatedAt: value.updatedAt,
    latestStableVersion,
    latestBetaVersion,
    releases,
  };
}

export type DesktopUpdateAction =
  | { readonly type: "check"; readonly manual?: boolean }
  | { readonly type: "download" }
  | { readonly type: "cancel-download" }
  | { readonly type: "install" }
  | { readonly type: "open-browser-download" }
  | { readonly type: "dismiss"; readonly version: string | null }
  | { readonly type: "set-channel"; readonly channel: ReleaseChannelName };
