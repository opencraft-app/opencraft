import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export async function computeInputFingerprint({ files, extra = {} }) {
  const hash = createHash("sha256");
  hash.update("opencraft-build-stamp-v1\0");
  hash.update(JSON.stringify(extra));
  hash.update("\0");

  const sorted = [...files].map((file) => resolve(file)).sort();
  for (const file of sorted) {
    hash.update(file);
    hash.update("\0");
    const content = await readFile(file);
    hash.update(String(content.byteLength));
    hash.update("\0");
    hash.update(content);
    hash.update("\0");
  }
  return hash.digest("hex");
}

export async function isBuildStampCurrent({ stampPath, fingerprint, requiredOutputs }) {
  if (process.env.OPENCRAFT_FORCE_REBUILD === "1") return false;
  try {
    const raw = JSON.parse(await readFile(stampPath, "utf8"));
    if (raw?.fingerprint !== fingerprint) return false;
    for (const output of requiredOutputs) {
      const info = await stat(output);
      if (!info.isFile() || info.size <= 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function writeBuildStamp({ stampPath, fingerprint }) {
  await mkdir(dirname(stampPath), { recursive: true });
  await writeFile(
    stampPath,
    `${JSON.stringify({ version: 1, fingerprint, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
}
