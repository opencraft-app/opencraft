export type ValdiPlatform = "ios" | "android";

export interface ValdiManifest {
  readonly schemaVersion: number;
  readonly valdiRepository: string;
  readonly valdiCommit: string;
  readonly bazelTarget: string;
  readonly bazelFlags: readonly string[];
  readonly inputs: readonly string[];
}

export interface ValdiPlatformSpec {
  readonly platform: ValdiPlatform;
  readonly manifestRelPath: string;
  readonly fingerprintPrefix: string;
  readonly workflow: string;
  readonly artifactName: string;
  readonly archiveFile: string;
  readonly sha256File: string;
}

export interface ValdiVerificationResult {
  readonly valid: boolean;
  readonly reason?: string;
  readonly metadata?: Record<string, unknown>;
}

export declare const DEFAULT_REPO_ROOT: string;
export declare const VALDI_ARTIFACT_METADATA_FILE: string;
export declare const VALDI_ARCHIVE_FILE: string;
export declare const VALDI_SHA256_FILE: string;
export declare const VALDI_ANDROID_AAR_FILE: string;
export declare const VALDI_ANDROID_SHA256_FILE: string;
export declare const VALDI_PLATFORM_SPECS: Readonly<Record<ValdiPlatform, ValdiPlatformSpec>>;
export declare const REQUIRED_ANDROID_AAR_ENTRIES: readonly string[];

export declare function getValdiPlatformSpec(platform?: ValdiPlatform): ValdiPlatformSpec;
export declare function sha256Buffer(buffer: Uint8Array): string;
export declare function sha256File(filePath: string): string;
export declare function readValdiManifest(repoRoot?: string, platform?: ValdiPlatform): ValdiManifest;
export declare function gitBlobSha1(buffer: Uint8Array): string;
export declare function collectLocalValdiInputBlobs(
  repoRoot?: string,
  platform?: ValdiPlatform,
): Record<string, string>;
export declare function collectTreeValdiInputBlobs(
  treeEntries: ReadonlyArray<{ readonly type?: string; readonly path?: string; readonly sha?: string }>,
  inputs: readonly string[],
): Record<string, string>;
export declare function computeValdiFingerprintFromBlobs(
  blobMap: Readonly<Record<string, string>>,
  platform?: ValdiPlatform,
): string;
export declare function computeValdiInputFingerprint(
  repoRoot?: string,
  platform?: ValdiPlatform,
): {
  readonly manifest: ValdiManifest;
  readonly blobs: Record<string, string>;
  readonly inputFingerprint: string;
};
export declare function hasRequiredValdiSlices(vendorDir: string): boolean;
export declare function listZipEntryNames(buffer: Buffer): string[];
export declare function hasRequiredAndroidValdiAarEntries(aarPath: string): boolean;
export declare function verifyValdiVendorDirectory(
  vendorDir: string,
  expectedInputFingerprint: string,
): ValdiVerificationResult;
export declare function verifyAndroidValdiVendorDirectory(
  vendorDir: string,
  expectedInputFingerprint: string,
): ValdiVerificationResult;
