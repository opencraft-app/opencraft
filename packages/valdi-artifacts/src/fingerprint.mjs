import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_REPO_ROOT = resolve(packageRoot, "../..");
export const VALDI_ARTIFACT_METADATA_FILE = "opencraft-valdi-artifact.json";
export const VALDI_ARCHIVE_FILE = "OpenCraftValdi_ios.xcframework.zip";
export const VALDI_SHA256_FILE = "OpenCraftValdi.xcframework.sha256";
export const VALDI_ANDROID_AAR_FILE = "OpenCraftValdi_android.aar";
export const VALDI_ANDROID_SHA256_FILE = "OpenCraftValdi_android.aar.sha256";

export const VALDI_PLATFORM_SPECS = Object.freeze({
  ios: Object.freeze({
    platform: "ios",
    manifestRelPath: "apps/ios/scripts/valdi-manifest.json",
    fingerprintPrefix: "opencraft-valdi-ios-v1\n",
    workflow: "valdi-ios-native-artifacts.yml",
    artifactName: "opencraft-valdi-ios-xcframework",
    archiveFile: VALDI_ARCHIVE_FILE,
    sha256File: VALDI_SHA256_FILE,
  }),
  android: Object.freeze({
    platform: "android",
    manifestRelPath: "packages/valdi-artifacts/manifests/valdi-android-manifest.json",
    fingerprintPrefix: "opencraft-valdi-android-v1\n",
    workflow: "valdi-android-native-artifacts.yml",
    artifactName: "opencraft-valdi-android-aar",
    archiveFile: VALDI_ANDROID_AAR_FILE,
    sha256File: VALDI_ANDROID_SHA256_FILE,
  }),
});

export function getValdiPlatformSpec(platform = "ios") {
  const spec = VALDI_PLATFORM_SPECS[platform];
  if (!spec) throw new Error(`Unsupported Valdi platform: ${platform}`);
  return spec;
}

export function sha256Buffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath));
}

export function readValdiManifest(repoRoot = DEFAULT_REPO_ROOT, platform = "ios") {
  const spec = getValdiPlatformSpec(platform);
  const manifestPath = join(resolve(repoRoot), spec.manifestRelPath);
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}

export function gitBlobSha1(buffer) {
  const hash = createHash("sha1");
  hash.update(`blob ${buffer.byteLength}\0`);
  hash.update(buffer);
  return hash.digest("hex");
}

function toPosixPath(relPath) {
  return sep === "/" ? relPath : relPath.split(sep).join(posix.sep);
}

function walkInputEntry(repoRoot, entryRelPath, outMap) {
  const absPath = join(repoRoot, entryRelPath);
  const stat = statSync(absPath);
  if (stat.isFile()) {
    outMap.set(toPosixPath(relative(repoRoot, absPath)), gitBlobSha1(readFileSync(absPath)));
    return;
  }
  if (!stat.isDirectory()) return;
  const children = readdirSync(absPath).sort();
  for (const child of children) {
    if (child === ".DS_Store") continue;
    walkInputEntry(repoRoot, posix.join(entryRelPath, child), outMap);
  }
}

export function collectLocalValdiInputBlobs(repoRoot = DEFAULT_REPO_ROOT, platform = "ios") {
  const resolvedRoot = resolve(repoRoot);
  const manifest = readValdiManifest(resolvedRoot, platform);
  const blobs = new Map();
  for (const input of manifest.inputs) {
    walkInputEntry(resolvedRoot, input, blobs);
  }
  return Object.fromEntries([...blobs.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

function stripTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

export function collectTreeValdiInputBlobs(treeEntries, inputs) {
  const exactFiles = new Set(inputs);
  const dirPrefixes = inputs.map((input) => `${stripTrailingSlashes(input)}/`);
  const blobs = new Map();
  for (const item of treeEntries) {
    if (item?.type !== "blob" || typeof item.path !== "string" || typeof item.sha !== "string") continue;
    if (item.path.endsWith("/.DS_Store")) continue;
    if (exactFiles.has(item.path) || dirPrefixes.some((prefix) => item.path.startsWith(prefix))) {
      blobs.set(item.path, item.sha);
    }
  }
  return Object.fromEntries([...blobs.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function computeValdiFingerprintFromBlobs(blobMap, platform = "ios") {
  const spec = getValdiPlatformSpec(platform);
  const entries = Object.entries(blobMap).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    throw new Error("Valdi input blob map cannot be empty");
  }
  const hash = createHash("sha256");
  hash.update(spec.fingerprintPrefix);
  for (const [entryPath, blobSha] of entries) {
    hash.update(`${entryPath}:${blobSha}\n`);
  }
  return hash.digest("hex");
}

export function computeValdiInputFingerprint(repoRoot = DEFAULT_REPO_ROOT, platform = "ios") {
  const manifest = readValdiManifest(repoRoot, platform);
  const blobs = collectLocalValdiInputBlobs(repoRoot, platform);
  return {
    manifest,
    blobs,
    inputFingerprint: computeValdiFingerprintFromBlobs(blobs, platform),
  };
}

export function hasRequiredValdiSlices(vendorDir) {
  const deviceSlice = join(vendorDir, "OpenCraftValdi.xcframework/ios-arm64/OpenCraftValdi.framework");
  const simulatorSlice = join(vendorDir, "OpenCraftValdi.xcframework/ios-arm64-simulator/OpenCraftValdi.framework");
  const requiredInSlice = ["OpenCraftValdi", "opencraft_design_valdi.valdimodule", "valdi_core.valdimodule"];
  for (const sliceDir of [deviceSlice, simulatorSlice]) {
    for (const file of requiredInSlice) {
      const candidate = join(sliceDir, file);
      if (!existsSync(candidate) || statSync(candidate).size <= 0) return false;
    }
  }
  return true;
}

/**
 * Pure Node ZIP Central Directory parser so Android .aar archives can be verified
 * hermetically across macOS, Linux, and Windows without spawning external `unzip`.
 */
export function listZipEntryNames(buffer) {
  const minEocdSize = 22;
  if (!Buffer.isBuffer(buffer) || buffer.byteLength < minEocdSize) {
    throw new Error("Invalid ZIP archive: too small");
  }
  const maxCommentLength = 65535;
  const searchStart = Math.max(0, buffer.byteLength - minEocdSize - maxCommentLength);
  let eocdOffset = -1;
  for (let offset = buffer.byteLength - minEocdSize; offset >= searchStart; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive: missing End of Central Directory record");
  }
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buffer.byteLength) {
    throw new Error("Invalid ZIP archive: truncated Central Directory");
  }
  const names = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let index = 0; index < entryCount && cursor < cdEnd; index += 1) {
    if (cursor + 46 > buffer.byteLength || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid ZIP archive: malformed Central Directory header");
    }
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const headerEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > buffer.byteLength) {
      throw new Error("Invalid ZIP archive: truncated Central Directory entry");
    }
    names.push(buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8"));
    cursor = headerEnd;
  }
  return names;
}

export const REQUIRED_ANDROID_AAR_ENTRIES = Object.freeze([
  "AndroidManifest.xml",
  "classes.jar",
  "jni/arm64-v8a/libOpenCraftValdi.so",
  "jni/x86_64/libOpenCraftValdi.so",
  "assets/opencraft_design_valdi.valdimodule",
  "assets/valdi_core.valdimodule",
]);

export function hasRequiredAndroidValdiAarEntries(aarPath) {
  if (!existsSync(aarPath) || statSync(aarPath).size <= 0) return false;
  try {
    const entries = new Set(listZipEntryNames(readFileSync(aarPath)));
    return REQUIRED_ANDROID_AAR_ENTRIES.every((required) => entries.has(required));
  } catch {
    return false;
  }
}

function verifyMetadataRecord(vendorDir, expectedInputFingerprint, expectedArchiveSha256) {
  const metadataPath = join(vendorDir, VALDI_ARTIFACT_METADATA_FILE);
  if (!existsSync(metadataPath)) {
    return { valid: false, reason: "missing_metadata" };
  }
  try {
    const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
    if (metadata?.schemaVersion !== 1 || metadata?.inputFingerprint !== expectedInputFingerprint) {
      return { valid: false, reason: "fingerprint_mismatch", metadata };
    }
    if (typeof metadata?.archiveSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(metadata.archiveSha256)) {
      return { valid: false, reason: "invalid_archive_sha256", metadata };
    }
    if (expectedArchiveSha256 && metadata.archiveSha256 !== expectedArchiveSha256) {
      return { valid: false, reason: "archive_sha256_mismatch", metadata };
    }
    return { valid: true, metadata };
  } catch {
    return { valid: false, reason: "corrupt_metadata" };
  }
}

export function verifyValdiVendorDirectory(vendorDir, expectedInputFingerprint) {
  if (!hasRequiredValdiSlices(vendorDir)) {
    return { valid: false, reason: "missing_xcframework_slices" };
  }
  return verifyMetadataRecord(vendorDir, expectedInputFingerprint);
}

export function verifyAndroidValdiVendorDirectory(vendorDir, expectedInputFingerprint) {
  const aarPath = join(vendorDir, VALDI_ANDROID_AAR_FILE);
  if (!hasRequiredAndroidValdiAarEntries(aarPath)) {
    return { valid: false, reason: "missing_or_incomplete_aar" };
  }
  const actualSha = sha256File(aarPath);
  return verifyMetadataRecord(vendorDir, expectedInputFingerprint, actualSha);
}
