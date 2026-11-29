import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = resolve(scriptDir, "../../..");
export const VALDI_ARTIFACT_METADATA_FILE = "opencraft-valdi-artifact.json";
export const VALDI_ARCHIVE_FILE = "OpenCraftValdi_ios.xcframework.zip";
export const VALDI_SHA256_FILE = "OpenCraftValdi.xcframework.sha256";

export function readValdiManifest(repoRoot = DEFAULT_REPO_ROOT) {
  const manifestPath = join(resolve(repoRoot), "apps/ios/scripts/valdi-manifest.json");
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

export function collectLocalValdiInputBlobs(repoRoot = DEFAULT_REPO_ROOT) {
  const resolvedRoot = resolve(repoRoot);
  const manifest = readValdiManifest(resolvedRoot);
  const blobs = new Map();
  for (const input of manifest.inputs) {
    walkInputEntry(resolvedRoot, input, blobs);
  }
  return Object.fromEntries([...blobs.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function collectTreeValdiInputBlobs(treeEntries, inputs) {
  const exactFiles = new Set(inputs);
  const dirPrefixes = inputs.map((input) => `${input.replace(/\/+$/u, "")}/`);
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

export function computeValdiFingerprintFromBlobs(blobMap) {
  const entries = Object.entries(blobMap).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    throw new Error("Valdi input blob map cannot be empty");
  }
  const hash = createHash("sha256");
  hash.update("opencraft-valdi-ios-v1\n");
  for (const [path, blobSha] of entries) {
    hash.update(`${path}:${blobSha}\n`);
  }
  return hash.digest("hex");
}

export function computeValdiInputFingerprint(repoRoot = DEFAULT_REPO_ROOT) {
  const manifest = readValdiManifest(repoRoot);
  const blobs = collectLocalValdiInputBlobs(repoRoot);
  return {
    manifest,
    blobs,
    inputFingerprint: computeValdiFingerprintFromBlobs(blobs),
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

export function verifyValdiVendorDirectory(vendorDir, expectedInputFingerprint) {
  if (!hasRequiredValdiSlices(vendorDir)) {
    return { valid: false, reason: "missing_xcframework_slices" };
  }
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
    return { valid: true, metadata };
  } catch {
    return { valid: false, reason: "corrupt_metadata" };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { inputFingerprint } = computeValdiInputFingerprint();
  process.stdout.write(`${inputFingerprint}\n`);
}
