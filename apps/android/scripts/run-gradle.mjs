#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const androidRoot = path.resolve(scriptDir, "..");
const wrapperPropsPath = path.join(androidRoot, "gradle/wrapper/gradle-wrapper.properties");

function parseProperties(raw) {
  const map = new Map();
  for (const line of raw.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/\\:/gu, ":");
    map.set(key, val);
  }
  return map;
}

const props = parseProperties(readFileSync(wrapperPropsPath, "utf8"));
const distributionUrl = props.get("distributionUrl");
const expectedSha256 = props.get("distributionSha256Sum")?.toLowerCase();
if (!distributionUrl || !expectedSha256 || !/^[a-f0-9]{64}$/u.test(expectedSha256)) {
  throw new Error("gradle-wrapper.properties must pin distributionUrl and 64-hex distributionSha256Sum");
}

const zipFileName = path.basename(new URL(distributionUrl).pathname);
const distName = zipFileName.replace(/\.zip$/iu, "");
const unpackedDirName = distName.replace(/-(?:bin|all)$/iu, "");
const gradleUserHome = process.env.GRADLE_USER_HOME
  ? path.resolve(process.env.GRADLE_USER_HOME)
  : path.join(homedir(), ".gradle");
const distSlotDir = path.join(gradleUserHome, "wrapper/dists", distName, expectedSha256.slice(0, 24));
const extractedGradleHome = path.join(distSlotDir, unpackedDirName);
const gradleBin = path.join(extractedGradleHome, "bin", process.platform === "win32" ? "gradle.bat" : "gradle");

if (!existsSync(gradleBin)) {
  console.log(`[gradle-runner] Downloading pinned ${zipFileName} (${expectedSha256.slice(0, 16)}...)...`);
  const response = await fetch(distributionUrl);
  if (!response.ok) {
    throw new Error(`Failed to download Gradle distribution (${response.status}): ${distributionUrl}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new Error(`Gradle distribution SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`);
  }

  const stageDir = `${distSlotDir}.tmp-${process.pid}-${Date.now()}`;
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  const zipPath = path.join(stageDir, zipFileName);
  writeFileSync(zipPath, bytes);

  const unzipRes = spawnSync("unzip", ["-q", zipPath, "-d", stageDir], { stdio: "inherit" });
  rmSync(zipPath, { force: true });
  if (unzipRes.status !== 0) {
    rmSync(stageDir, { recursive: true, force: true });
    process.exit(unzipRes.status ?? 1);
  }
  mkdirSync(path.dirname(distSlotDir), { recursive: true });
  rmSync(distSlotDir, { recursive: true, force: true });
  renameSync(stageDir, distSlotDir);
  if (process.platform !== "win32" && existsSync(gradleBin)) {
    chmodSync(gradleBin, 0o755);
  }
}

const result = spawnSync(gradleBin, process.argv.slice(2), {
  cwd: androidRoot,
  stdio: "inherit",
  env: process.env,
});
if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
